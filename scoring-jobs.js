'use strict';
// Small, durable work records. Audio stays in the owning application's store.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const hash=value=>crypto.createHash('sha256').update(Buffer.isBuffer(value)||typeof value==='string'?value:JSON.stringify(canonical(value))).digest('hex');
const fileLocks=new Map();
function createJobs({pool,directory,table,now=Date.now}={}){
  if(!['speaking_answer_jobs','speaking_kokoro_jobs','academy_di_jobs','speaking_mock_alert_jobs','admin_alert_test_jobs','academy_azure_jobs','mock_admin_event_jobs','mock_test_watch_jobs'].includes(table))throw Error('Invalid job namespace.');
  const speaking=table==='speaking_answer_jobs';
  const fixedLeaseMs=require('./speaking-assessment-window').WINDOW_MS+60000;
  const renew=(row,time)=>speaking?Number(row.lease_until):time+180000;
  const fileKey=pool?null:path.resolve(directory);
  let ready;
  const file=id=>path.join(directory,hash(id)+'.json');
  async function initialise(){return ready||=Promise.resolve().then(async()=>{
    if(pool)await pool.query(`CREATE TABLE IF NOT EXISTS ${table}(id TEXT PRIMARY KEY,owner TEXT NOT NULL ${table.startsWith('speaking_')?'REFERENCES accounts(username) ON DELETE CASCADE':''},group_id TEXT NOT NULL,input_hash TEXT NOT NULL,data JSONB NOT NULL,status TEXT NOT NULL DEFAULT 'pending',run_after BIGINT NOT NULL DEFAULT 0,lease_token TEXT,lease_until BIGINT NOT NULL DEFAULT 0,updated_at BIGINT NOT NULL);
      CREATE INDEX IF NOT EXISTS ${table}_due ON ${table}(status,run_after);
      CREATE INDEX IF NOT EXISTS ${table}_group ON ${table}(owner,group_id)`);
    else await fs.mkdir(directory,{recursive:true});
  }).catch(e=>{ready=null;throw e;});}
  async function serial(fn){
    const task=(fileLocks.get(fileKey)||Promise.resolve()).catch(()=>{}).then(fn);
    fileLocks.set(fileKey,task);
    try{return await task;}finally{if(fileLocks.get(fileKey)===task)fileLocks.delete(fileKey);}
  }
  async function readFile(id){try{return JSON.parse(await fs.readFile(file(id),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
  async function write(row){const target=file(row.id),tmp=target+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(tmp,JSON.stringify(row),{mode:0o600});await fs.rename(tmp,target);return row;}
  async function enqueue({id,owner,groupId,inputHash,data}){
    await initialise();let row;
    if(pool){await pool.query(`INSERT INTO ${table}(id,owner,group_id,input_hash,data,updated_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,[id,owner,groupId,inputHash,JSON.stringify(data),now()]);row=await get(owner,id);}
    else row=await serial(async()=>{const old=await readFile(id);return old||write({id,owner,group_id:groupId,input_hash:inputHash,data,status:'pending',run_after:0,lease_until:0,updated_at:now()});});
    if(!row||row.owner!==owner||row.input_hash!==inputHash)throw Object.assign(Error('Job identity was reused with different input.'),{status:409});return row;
  }
  async function get(owner,id,{omitComparisonAudio=false}={}){
    await initialise();
    const omitAudio=table==='speaking_kokoro_jobs'&&omitComparisonAudio;
    const columns=omitAudio?"id,owner,group_id,input_hash,status,data #- '{result,audio}' AS data":'*';
    const row=pool?(await pool.query(`SELECT ${columns} FROM ${table} WHERE id=$1 AND owner=$2`,[id,owner])).rows[0]:await readFile(id);
    if(row?.owner!==owner)return null;
    if(omitAudio&&!pool&&row.data.result)delete row.data.result.audio;
    return row;
  }
  async function enqueueComparison({id,owner,groupId,inputHash,data}) {
    if(table!=='speaking_kokoro_jobs')throw Error('Invalid comparison namespace.');
    await initialise();
    const time=now();
    if(pool){
      await pool.query(`INSERT INTO ${table}(id,owner,group_id,input_hash,data,updated_at)
        VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(id) DO UPDATE SET input_hash=EXCLUDED.input_hash,
          data=jsonb_build_object('result',${table}.data->'result') || EXCLUDED.data,
          status='pending',run_after=0,lease_token=NULL,lease_until=0,updated_at=EXCLUDED.updated_at
        WHERE ${table}.owner=EXCLUDED.owner AND ${table}.group_id=EXCLUDED.group_id
          AND (${table}.status='failed' OR (${table}.status='ready' AND ${table}.input_hash<>EXCLUDED.input_hash))`,
      [id,owner,groupId,inputHash,JSON.stringify(data),time]);
      return get(owner,id,{omitComparisonAudio:true});
    }
    return serial(async()=>{
      const old=await readFile(id);
      if(old&&(old.owner!==owner||old.group_id!==groupId))return null;
      if(old&&old.status!=='failed'&&(old.status!=='ready'||old.input_hash===inputHash))return old;
      return write({id,owner,group_id:groupId,input_hash:inputHash,data:{result:old?.data.result,...data},
        status:'pending',run_after:0,lease_until:0,updated_at:time});
    });
  }
  async function list(owner,groupId){await initialise();if(pool)return(await pool.query(`SELECT * FROM ${table} WHERE owner=$1 AND group_id=$2 ORDER BY id`,[owner,groupId])).rows;
    await fileLocks.get(fileKey)?.catch(()=>{});const rows=await Promise.all((await fs.readdir(directory)).filter(f=>f.endsWith('.json')).map(async f=>JSON.parse(await fs.readFile(path.join(directory,f),'utf8'))));return rows.filter(r=>r.owner===owner&&r.group_id===groupId);}
  async function claim(){await initialise();const token=crypto.randomUUID(),time=now();
    if(pool)return(await pool.query(`WITH due AS (SELECT id FROM ${table} WHERE (status IN ('pending','retry_wait') AND run_after <= $1) OR (status='running' AND lease_until < $1) ORDER BY run_after,updated_at LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE ${table} j SET status='running',lease_token=$2,lease_until=$3,updated_at=$1 FROM due WHERE j.id=due.id RETURNING j.*`,[time,token,time+(speaking?fixedLeaseMs:180000)])).rows[0]||null;
    return serial(async()=>{for(const name of await fs.readdir(directory)){if(!name.endsWith('.json'))continue;const r=JSON.parse(await fs.readFile(path.join(directory,name),'utf8'));if((['pending','retry_wait'].includes(r.status)&&r.run_after<=time)||(r.status==='running'&&r.lease_until<time))return write({...r,status:'running',lease_token:token,lease_until:time+(speaking?fixedLeaseMs:180000),updated_at:time});}return null;});
  }
  async function save(row,data,{status='running',runAfter=0}={}){const time=now();
    if(pool){const r=await pool.query(`UPDATE ${table} SET data=$3,status=$4,run_after=$5,lease_until=$6,updated_at=$7 WHERE id=$1 AND lease_token=$2 AND status='running' AND ($8::boolean=false OR lease_until >= $7) RETURNING id`,[row.id,row.lease_token,JSON.stringify(data),status,runAfter,renew(row,time),time,speaking]);if(!r.rows.length)throw Error('Job lease lost.');}
    else await serial(async()=>{const r=await readFile(row.id);if(r.lease_token!==row.lease_token||r.status!=='running'||speaking&&r.lease_until<time)throw Error('Job lease lost.');await write({...r,data,status,run_after:runAfter,lease_until:renew(r,time),updated_at:time});});
  }
  async function heartbeat(row){if(speaking)return;if(pool)await pool.query(`UPDATE ${table} SET lease_until=$3 WHERE id=$1 AND lease_token=$2 AND status='running'`,[row.id,row.lease_token,now()+180000]);else await serial(async()=>{const r=await readFile(row.id);if(r?.lease_token===row.lease_token&&r.status==='running')await write({...r,lease_until:now()+180000});});}
  async function retry(owner,id,{stages,operation,acknowledgeUncertain=false,instructorRetry=false}={}){
    if(!Array.isArray(stages)||!stages.length||stages.length>6||stages.some(s=>typeof s!=='string'||!/^[a-z]{1,24}$/.test(s))||typeof operation!=='string'||!/^[a-zA-Z0-9:_-]{1,120}$/.test(operation))throw Object.assign(Error('Invalid repair scope.'),{status:400});
    const change=row=>{if(!row||row.owner!==owner)throw Object.assign(Error('Job not found.'),{status:404});if(row.data.repairs?.some(r=>r.operation===operation))return null;if(row.status!=='needs_attention')throw Object.assign(Error('This job is not held for repair.'),{status:409});
      const data=structuredClone(row.data);if(instructorRetry)data.instructorRetry=true;
      for(const name of stages){
        const prior=data.stages?.[name];
        if(prior?.status!=='needs_attention')throw Object.assign(Error('Only held stages can be repaired.'),{status:409});
        if(prior.failure==='uncertain_provider_outcome'&&!acknowledgeUncertain)throw Object.assign(Error('Inspect provider usage and acknowledge the uncertain call before retrying.'),{status:409});
        const validationRetry=table==='speaking_answer_jobs'&&name==='content'&&prior.failure==='validation'&&operation.startsWith('automatic:');
        data.stages[name]={status:'pending',attempts:0,...(validationRetry?{validationRetry:true}:{})};
      }
      data.repairs=[...(data.repairs||[]).slice(-19),{operation,stages,at:now(),acknowledgeUncertain:!!acknowledgeUncertain}];return data;};
    if(pool){const row=await get(owner,id),data=change(row);if(!data)return row;const result=await pool.query(`UPDATE ${table} SET data=$3,status='pending',run_after=0,lease_token=NULL,lease_until=0,updated_at=$4 WHERE id=$1 AND owner=$2 AND status='needs_attention' AND lease_token IS NOT DISTINCT FROM $5 RETURNING id`,[id,owner,JSON.stringify(data),now(),row.lease_token]);if(!result.rows.length)throw Object.assign(Error('Job changed during repair.'),{status:409});return get(owner,id);}
    return serial(async()=>{const row=await readFile(id),data=change(row);return data?write({...row,data,status:'pending',run_after:0,lease_until:0,lease_token:null,updated_at:now()}):row;});
  }
  // Reclassify an old Speaking job that was closed with incomplete marks.
  // Keep every stage receipt and let the usual recovery policy decide retries.
  async function reopenSpeakingJob(row,{status,runAfter=0}){
    if(table!=='speaking_answer_jobs'||row.status!=='ready'||!['needs_attention','retry_wait'].includes(status))throw Error('Invalid Speaking assessment recovery.');
    if(pool){
      await pool.query(`UPDATE ${table} SET status=$3,run_after=$4,lease_token=NULL,lease_until=0,updated_at=$5
        WHERE id=$1 AND owner=$2 AND status='ready' AND data=$6::jsonb AND updated_at=$7 AND lease_token IS NOT DISTINCT FROM $8`,
      [row.id,row.owner,status,runAfter,now(),JSON.stringify(row.data),row.updated_at,row.lease_token??null]);
      return;
    }
    await serial(async()=>{
      const current=await readFile(row.id);
      if(current?.owner===row.owner&&current.status==='ready'&&current.updated_at===row.updated_at&&current.lease_token===row.lease_token&&hash(current.data)===hash(row.data))
        await write({...current,status,run_after:runAfter,lease_until:0,lease_token:null,updated_at:now()});
    });
  }
  async function retire(owner,id,names){
    if(!Array.isArray(names)||names.some(name=>!['gpt','academy'].includes(name)))throw Error('Invalid retired stages.');
    const change=row=>{if(!row||row.owner!==owner||row.status==='running')return null;const data=structuredClone(row.data);let changed=false;
      for(const name of names)if(data.stages?.[name]&&data.stages[name].status!=='retired'){data.stages[name]={...data.stages[name],status:'retired',retiredAt:now(),retirement:'azure-only-v1'};changed=true;}
      if(!changed)return null;const held=Object.values(data.stages||{}).some(s=>s.status==='needs_attention');return{data,status:row.status==='ready'?'ready':held?'needs_attention':'pending'};};
    await initialise();if(pool){const row=await get(owner,id),next=change(row);if(next)await pool.query(`UPDATE ${table} SET data=$3,status=$4,run_after=0,updated_at=$5 WHERE id=$1 AND owner=$2 AND status=$6 AND updated_at=$7 AND lease_token IS NOT DISTINCT FROM $8`,[id,owner,JSON.stringify(next.data),next.status,now(),row.status,row.updated_at,row.lease_token]);}
    else await serial(async()=>{const row=await readFile(id),next=change(row);if(next)await write({...row,...next,run_after:0,updated_at:now()});});
  }
  async function exclude(owner,id,exclusion){
    if(!exclusion||exclusion.username!==owner||exclusion.reason!=='feedback-unavailable'||exclusion.authorizedBy!=='administrator'||!Number.isInteger(exclusion.index)||exclusion.index<0||typeof exclusion.note!=='string'||!exclusion.note.trim()||exclusion.note.length>500||typeof exclusion.operation!=='string'||!/^[a-zA-Z0-9:_-]{1,100}$/.test(exclusion.operation))throw Object.assign(Error('Invalid exclusion scope.'),{status:400});
    const change=row=>{
      if(!row||row.owner!==owner||row.group_id!==exclusion.attemptId||row.data.index!==exclusion.index||row.data.questionHash!==exclusion.questionHash||row.data.recordingHash!==exclusion.recordingHash)throw Object.assign(Error('Exclusion input changed.'),{status:409});
      if(row.data.assessmentExclusion){if(hash(row.data.assessmentExclusion)!==hash(exclusion))throw Object.assign(Error('This answer has a different exclusion receipt.'),{status:409});return null;}
      if(row.status!=='needs_attention')throw Object.assign(Error('Only a held assessment can be excluded.'),{status:409});
      return {...structuredClone(row.data),assessmentExclusion:structuredClone(exclusion)};
    };
    await initialise();
    if(pool){const row=await get(owner,id),data=change(row);if(!data)return row;
      const result=await pool.query(`UPDATE ${table} SET data=$3,status='ready',run_after=0,lease_token=NULL,lease_until=0,updated_at=$4 WHERE id=$1 AND owner=$2 AND status='needs_attention' AND updated_at=$5 AND lease_token IS NOT DISTINCT FROM $6 RETURNING id`,[id,owner,JSON.stringify(data),now(),row.updated_at,row.lease_token]);
      if(!result.rows.length)throw Object.assign(Error('Assessment changed during exclusion.'),{status:409});return get(owner,id);
    }
    return serial(async()=>{const row=await readFile(id),data=change(row);return data?write({...row,data,status:'ready',run_after:0,lease_token:null,lease_until:0,updated_at:now()}):row;});
  }
  return{initialise,enqueue,enqueueComparison,get,list,claim,save,heartbeat,retry,reopenSpeakingJob,retire,exclude};
}
function createWorker({store,run,onSettled=async()=>{},concurrency=2,intervalMs=2000,now=Date.now}={}){
  const active=new Set();let timer,stopped=false,pumping;
  async function execute(row){let data=structuredClone(row.data),writes=Promise.resolve();
    const ctx={row,get data(){return data;},save(fn){writes=writes.then(async()=>{fn(data);await store.save(row,data);});return writes;}};
    const heartbeat=setInterval(()=>store.heartbeat(row).catch(()=>{}),30000);heartbeat.unref?.();
    try{const final=await run(ctx);await writes;await store.save(row,data,final||{status:'ready'});if(final?.status==='needs_attention')console.warn('[scoring-job]',JSON.stringify({id:row.id,status:'needs_attention',failures:Object.entries(data.stages||{}).filter(([,s])=>s.status==='needs_attention').map(([stage,s])=>({stage,code:s.failure}))}));}
    catch(error){await writes.catch(()=>{});await store.save(row,data,{status:'retry_wait',runAfter:now()+30000}).catch(()=>{});console.warn('[scoring-job]',JSON.stringify({id:row.id,code:'worker_interrupted'}));}
    finally{clearInterval(heartbeat);await onSettled(row).catch(()=>{});}
  }
  async function wake(){if(stopped)return;if(pumping)return pumping;
    pumping=(async()=>{while(!stopped&&active.size<concurrency){const row=await store.claim();if(!row)break;const task=execute(row);active.add(task);task.finally(()=>{active.delete(task);if(!stopped)setImmediate(()=>wake().catch(()=>{}));});}})().finally(()=>{pumping=null;});return pumping;
  }
  function start(){stopped=false;if(!timer){timer=setInterval(()=>wake().catch(()=>console.warn('[scoring-job] queue temporarily unavailable')),intervalMs);timer.unref?.();}return wake();}
  async function wait(){for(let n=0;n<100;n++){await wake();if(!active.size)return;await Promise.allSettled([...active]);}}
  async function stop(){stopped=true;clearInterval(timer);await pumping;await Promise.allSettled([...active]);}
  return{wake,start,wait,stop};
}
// Record the paid-call boundary before sending. An expired in-flight call is
// held for staff investigation, rather than silently charging for it twice.
async function stage(ctx,name,call,{valid=()=>true,accept=()=>{},validationDetail=()=>undefined,resultFailure=()=>null,strictFailures=false,now=Date.now,maxAttempts=3,retryDelay=attempt=>Math.min(120000,15000*2**(attempt-1))}={}){
  const state=ctx.data.stages?.[name];if(state?.status==='ready')return state.value;
  if(state?.status==='calling'){await ctx.save(d=>{d.stages[name]={...state,status:'needs_attention',failure:'uncertain_provider_outcome'};});return;}
  if(state?.status==='needs_attention'||state?.nextAt>now())return;
  const attempts=(state?.attempts||0)+1;
  const startedAt=now(),elapsed=()=>Math.max(0,now()-startedAt);
  await ctx.save(d=>{d.stages||={};d.stages[name]={status:'calling',attempts,startedAt};});
  let value,error,returned=false;
  try{value=await call();returned=true;error=resultFailure(value);}
  catch(caught){error=caught;}
  const durationMs=elapsed();
  if(!error){
    await ctx.save(d=>{accept(d,value);const ready=valid(value,d);
      d.stages[name]={status:ready?'ready':attempts>=maxAttempts?'needs_attention':'retry_wait',attempts,durationMs,...(ready?{value}:{failure:'validation',detail:validationDetail(value,d),nextAt:now()+15000*attempts})};});
    return value;
  }
  const issue=require('./mock-recovery-policy').failure(error);
  const code=issue.uncertain?'uncertain_provider_outcome':strictFailures?issue.code:error.httpStatus||error.providerStatus||error.status||'provider';
  const terminal=issue.blocked||attempts>=maxAttempts||strictFailures&&['assessment_deadline','AZURE_RECOGNITION'].includes(code);
  const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_:-]{1,80}$/.test(v)?v:undefined;
  const detail={...(safe(issue.providerCode||error.code)?{code:issue.providerCode||error.code}:{}),...(safe(error.recognitionStatus)?{recognitionStatus:error.recognitionStatus}:{}),...(safe(error.audioValidationCode)?{validation:error.audioValidationCode}:{}),
    ...(error.traits?{traits:error.traits}:{})};
  await ctx.save(d=>{
    if(returned)accept(d,value);
    d.stages[name]={status:terminal?'needs_attention':'retry_wait',attempts,durationMs,failure:code,...(Object.keys(detail).length?{detail}:{}),nextAt:now()+Math.max(retryDelay(attempts),issue.retryAfterMs||0)};
  });
}
function disposition(data,ready,now=Date.now){if(ready)return{status:'ready'};const values=Object.values(data.stages||{});if(values.some(s=>s.status==='needs_attention'))return{status:'needs_attention'};const scheduled=values.filter(s=>s.status==='retry_wait').map(s=>s.nextAt||now()+5000);if(values.some(s=>s.status==='waiting'))scheduled.push(now()+5000);return{status:'retry_wait',runAfter:Math.max(now()+2000,scheduled.length?Math.min(...scheduled):now()+5000)};}
module.exports={createJobs,createWorker,stage,disposition,hash};
