'use strict';

const {createWindow}=require('./speaking-assessment-window');
const PRACTICE_WINDOW_MS=54000;
const incomplete='Some marks could not be assessed. Your recording and saved marks are available.';

// Time spent waiting for a worker or a retry counts against the same clock.
// A restarted worker must not issue another paid request for an expired job.
function practiceWindow(now,startedAt,limitMs=PRACTICE_WINDOW_MS){
  return createWindow({now,startedAt,limitMs});
}


// Saving is acknowledged separately from the potentially long assessment.
// The saved snapshot also lets polling/playback read while the grader works.
function createPracticeAssessment({ store, assess, needsRetry=()=>false, retryDelays=[1000,3000], now = Date.now }) {
  const jobs = new Map();
  const key = (uid, id) => uid + ':' + id;
  const missing = () => Object.assign(Error('Attempt not found.'), { status: 404 });
  function request(uid, id, options = {}) {
    const name = key(uid, id), existing = jobs.get(name);
    if (existing) return existing;
    const pending = store.update(uid, id, a => {
      if (!a) throw missing();
      a.assessment = { status: 'pending', startedAt: now(),...(options.background?{background:true}:{}) };
      return a;
    });
    const job = { pending, work: null };
    jobs.set(name, job);
    job.work = pending.then(async saved => {
      const window=practiceWindow(now,saved.assessment.startedAt);
      const workOptions={...options,window};
      let attempt = await assess(uid,id,workOptions);
      for (const delay of retryDelays) {
        if (!needsRetry(attempt,options)) break;
        if(now()+delay>=window.expiresAt)throw Error(incomplete);
        await new Promise(resolve=>setTimeout(resolve,delay));
        attempt = await assess(uid,id,workOptions);
      }
    }).then(() => store.update(uid, id, a => {
      if (!a) throw missing();
      a.assessment = { ...a.assessment, status: 'complete', finishedAt: now() };
      return a;
    })).catch(async error => {
      await store.update(uid, id, a => {
        if (!a) return a;
        a.assessment = { ...a.assessment, status: 'error', finishedAt: now(),
          error: error.status ? error.message : 'Assessment could not finish. Your response is saved; retry assessment.' };
        return a;
      }).catch(() => {});
      throw error;
    }).finally(() => { if (jobs.get(name) === job) jobs.delete(name); });
    // A background caller receives pending immediately; keep failures handled
    // while their durable error state remains available through GET.
    job.work.catch(() => {});
    return job;
  }
  async function get(uid, id) {
    const running = jobs.get(key(uid, id));
    if (running) return running.pending;
    return store.update(uid, id, a => {
      if (!a) throw missing();
      if (a.assessment?.status === 'pending' && now()-a.assessment.startedAt>=PRACTICE_WINDOW_MS+1000 && !(a.practiceJob?.leaseUntil>now())) {
        const job=a.practiceJob;
        if(job?.stage && job.stage!=='coaching')a.practiceReviewBlocked=true;
        const coachingOnly=job?.stage==='coaching'&&!job.refreshDescribeFeedback;
        a.assessment={...a.assessment,status:coachingOnly?'complete':'error',finishedAt:now(),...(coachingOnly?{}:{error:incomplete})};
        delete a.practiceJob;
      }
      return a;
    });
  }
  return { request, get, wait: () => Promise.allSettled([...jobs.values()].map(job => job.work)) };
}

// Current recording-based practice resumes from a private receipt on the attempt.
// Each provider stage commits its marks together with clearing its in-flight flag.
function createRecordingAssessment({store,scan,assess,needsRetry,eligible,now=Date.now,retryDelays=[1000,3000],leaseMs=300000,intervalMs=2000,limitMs=PRACTICE_WINDOW_MS}) {
  const running=new Map();
  const {randomUUID}=require('node:crypto');
  const {failure}=require('./mock-recovery-policy');
  let timer, scanning;
  const missing=()=>Object.assign(Error('Attempt not found.'),{status:404});
  const stale=()=>Error('Practice assessment lease lost.');
  function enqueue(attempt,owner,{refreshDescribeFeedback=false,force=false}={}){
    if(!eligible(attempt)||attempt.practiceJob||attempt.practiceReviewBlocked||(!force&&(attempt.assessment?.status==='complete'||attempt.assessment?.status==='error')))return attempt;
    attempt.assessment={status:'pending',startedAt:now(),background:true};
    attempt.practiceJob={owner,recordingHash:attempt.recording.hash,refreshDescribeFeedback,nextAt:0,retries:0};
    delete attempt.practiceReviewBlocked;
    return attempt;
  }
  function finish(a,error){
    a.assessment={...a.assessment,status:error?'error':'complete',finishedAt:now(),...(error?{error}:{})};
    delete a.practiceJob;
    return a;
  }
  function run(uid,id){
    const name=uid+':'+id;
    if(running.has(name))return running.get(name);
    const work=execute(uid,id).finally(()=>running.delete(name));
    running.set(name,work);
    return work;
  }
  async function execute(uid,id){
    const token=randomUUID();
    const claim=await store.update(uid,id,a=>{
      const job=a?.practiceJob;
      if(!job||job.owner!==uid||job.nextAt>now()||job.leaseUntil>now())return a;
      if(!eligible(a)||job.recordingHash!==a.recording.hash)return finish(a,'The saved recording changed. Reopen the answer to try again.');
      if(job.stage==='coaching'&&!job.refreshDescribeFeedback)return finish(a);
      if(job.stage||a.practiceReviewBlocked){
        a.practiceReviewBlocked=true;
        return finish(a,'A scoring request could not be confirmed. Your recording and saved marks are available.');
      }
      const {expiresAt}=practiceWindow(now,a.assessment?.startedAt,limitMs);
      if(now()>=expiresAt)return finish(a,incomplete);
      a.practiceJob={...job,token,leaseUntil:Math.min(now()+leaseMs,expiresAt+1000)};
      return a;
    });
    if(claim?.practiceJob?.token!==token)return claim;
    const window=practiceWindow(now,claim.assessment?.startedAt,limitMs);
    const own=a=>{
      if(a?.practiceJob?.token!==token||a.practiceJob.leaseUntil<=now()||a.recording?.hash!==a.practiceJob.recordingHash)throw stale();
      return a;
    };
    const save=change=>store.update(uid,id,a=>change(own(a)));
    const stage=async (name,call,accept,{optional=false}={})=>{
      await save(a=>{a.practiceJob.stage=name;a.practiceJob.leaseUntil=Math.min(now()+leaseMs,window.expiresAt+1000);return a;});
      let value,error;
      // Optional coaching must not hold up verified marks. Explicit coaching
      // refreshes can use their own full practice window.
      const budget=optional?practiceWindow(now,now(),Math.min(5000,window.expiresAt-now())):window;
      try{
        value=await budget.run(()=>call({timeoutMs:budget.remaining(),remainingTimeout:budget.remaining}),{provider:true});
      }catch(caught){error=caught;}
      return save(a=>{
        if(a.practiceJob.stage!==name)throw stale();
        const reported=Object.values(value?.deliveryReviewFailures||{}).find(issue=>issue.blocked||issue.uncertain);
        if(error||reported){
          const problem=reported||failure(error);
          if(!optional&&(problem.blocked||problem.uncertain))a.practiceReviewBlocked=true;
          if(problem.retryAfterMs)a.practiceJob.retryAfterMs=problem.retryAfterMs;
          console.warn('[speaking-practice-review]',JSON.stringify({stage:name,code:problem.code,uncertain:problem.uncertain}));
        }
        accept(a,value);
        delete a.practiceJob.stage;
        return a;
      });
    };
    try{
      const workOptions={refreshDescribeFeedback:claim.practiceJob.refreshDescribeFeedback};
      const current=await assess(claim,stage,save,workOptions);
      return await save(a=>{
        if(a.practiceReviewBlocked)return finish(a,'A scoring request could not be confirmed. Your recording and saved marks are available.');
        if(!needsRetry(current,workOptions))return finish(a);
        const delay=retryDelays[a.practiceJob.retries];
        const nextAt=now()+Math.max(delay??0,a.practiceJob.retryAfterMs||0);
        if(delay===undefined||nextAt>=window.expiresAt)return finish(a,incomplete);
        a.practiceJob={...a.practiceJob,token:null,leaseUntil:0,retries:a.practiceJob.retries+1,
          nextAt};
        delete a.practiceJob.retryAfterMs;
        return a;
      });
    }catch(error){
      if(error.status)return save(a=>finish(a,error.message));
      // A saved in-flight stage must survive an interrupted write, so a retry
      // cannot silently send the same paid call a second time.
      console.warn('[speaking-practice-jobs] Worker interrupted.');
      return store.get(uid,id);
    }
  }
  async function request(uid,id,options){
    return store.update(uid,id,a=>{
      if(!a)throw missing();
      return enqueue(a,uid,{refreshDescribeFeedback:options.refreshDescribeFeedback,force:!options.background||options.refreshDescribeFeedback||options.retryAssessment});
    });
  }
  async function sweep(){
    if(scanning)return scanning;
    scanning=(async()=>{
      if(running.size>=2)return;
      const due=await scan(now());
      let available=2-running.size;
      for(const {owner,id} of due){
        if(available<=0)break;
        if(running.has(owner+':'+id))continue;
        available--;
        run(owner,id).catch(()=>console.warn('[speaking-practice-jobs] Could not process queued answer.'));
      }
    })().finally(()=>{scanning=null;});
    return scanning;
  }
  function wake(){return sweep().catch(()=>console.warn('[speaking-practice-jobs] Queue will retry.'));}
  function start(){
    if(!timer){
      timer=setInterval(wake,intervalMs);
      timer.unref?.();
    }
    return wake();
  }
  async function wait(){await wake();await Promise.allSettled([...running.values()]);}
  function stop(){clearInterval(timer);timer=null;}
  return {enqueue,request,run,wake,start,wait,stop};
}

function practiceAssessmentQueue({pool,directory,initialise}){
  const fs=require('node:fs/promises'),path=require('node:path');
  const {createHash}=require('node:crypto');
  let ready;
  return async at=>{
    await initialise();
    if(pool){
      ready??=pool.query("CREATE INDEX IF NOT EXISTS speaking_lab_pending_practice_idx ON speaking_lab_attempts (updated_at) WHERE data ? 'practiceJob'").catch(error=>{ready=null;throw error;});
      await ready;
      return (await pool.query(`SELECT username AS owner,id FROM speaking_lab_attempts
        WHERE data ? 'practiceJob'
          AND (data #>> '{practiceJob,nextAt}')::bigint <= $1
          AND COALESCE((data #>> '{practiceJob,leaseUntil}')::bigint,0) <= $1
        ORDER BY updated_at LIMIT 16`,[at])).rows;
    }
    const rows=[];
    for(const entry of await fs.readdir(directory,{withFileTypes:true})){
      if(!entry.isDirectory()||!/^[a-f0-9]{64}$/.test(entry.name))continue;
      for(const name of await fs.readdir(path.join(directory,entry.name))){
        if(!/^[a-f0-9-]{36}\.json$/.test(name))continue;
        const a=await fs.readFile(path.join(directory,entry.name,name),'utf8').then(JSON.parse).catch(()=>null),job=a?.practiceJob;
        if(!job||job.nextAt>at||job.leaseUntil>at||typeof job.owner!=='string'||a.id+'.json'!==name)continue;
        if(createHash('sha256').update(job.owner).digest('hex')===entry.name)rows.push({owner:job.owner,id:a.id});
        if(rows.length>=16)return rows;
      }
    }
    return rows;
  };
}

module.exports = { createPracticeAssessment, createRecordingAssessment, practiceAssessmentQueue };

