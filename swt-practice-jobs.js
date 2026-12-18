'use strict';
const {randomUUID,createHash}=require('node:crypto');
const history=require('./swt-practice-history');
const {failure}=require('./mock-recovery-policy');

// Existing installations may have multiple completed receipts for the same
// answer. Preserve them, but apply lifetime uniqueness to new submissions.
const schema=`
CREATE TABLE IF NOT EXISTS swt_practice_jobs (
 id uuid PRIMARY KEY, owner_id text NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
 request_id uuid NOT NULL, fingerprint text NOT NULL, payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), due timestamptz DEFAULT now(),
 attempts int NOT NULL DEFAULT 0, lease uuid, reason text, result jsonb,
 UNIQUE(owner_id,request_id)
);
ALTER TABLE swt_practice_jobs
 ADD COLUMN IF NOT EXISTS checkpoint jsonb,
 ADD COLUMN IF NOT EXISTS retry_started_at timestamptz,
 ADD COLUMN IF NOT EXISTS retry_ids uuid[] NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS dispatched boolean,
 ADD COLUMN IF NOT EXISTS canonical boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS swt_active_answer ON swt_practice_jobs(owner_id,fingerprint) WHERE due IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS swt_canonical_answer ON swt_practice_jobs(owner_id,fingerprint) WHERE canonical;
CREATE INDEX IF NOT EXISTS swt_due ON swt_practice_jobs(due) WHERE due IS NOT NULL;
CREATE INDEX IF NOT EXISTS swt_outstanding ON swt_practice_jobs(owner_id) WHERE result IS NULL;`;

// Start only fresh work, but give each admitted call its own grading window.
// Keep the original dispatch cutoff. Let a slow retry outlive the foreground UI.
const DISPATCH_WINDOW_MS=60000;
const PRACTICE_MS=54000;
const transient=new Set(['transport','throttled','service']);
function classify(error) {
  const {code,blocked}=failure(error);
  const status=Number(code);
  if(status===429) return blocked ? 'access' : 'throttled';
  if(status===401 || status===403 || code==='access') return 'access';
  if(status===404 || status===409 || code==='source') return 'source';
  if(status===408 || code==='MOCK_CONTENT_CONNECTION' ||
      ['TimeoutError','AbortError'].includes(error.name) ||
      ['ETIMEDOUT','ECONNRESET','UND_ERR_SOCKET','UND_ERR_BODY_TIMEOUT'].some(c=>c===code || c===error.cause?.code)) return 'transport';
  if(status>=500 && status<600) return 'service';
  return 'review';
}
function retryDelay(error,attempt) {
  const delay=[1000,3000,8000][attempt-1];
  return transient.has(classify(error)) && delay ? Math.max(delay,failure(error).retryAfterMs||0) : null;
}

// Never expose provider text, private identifiers or arbitrary legacy codes.
function state(row) {
  let reason=row.reason;
  if (!reason) reason=row.due ? 'pending' : 'review';
  if (!transient.has(reason) && !['pending','interrupted','access','source','saving','review'].includes(reason)) {
    reason=classify({code:reason});
  }
  const status=!row.due ? 'held' : reason==='pending' ? 'pending' : 'recovering';
  return {assessmentId:row.id,status,reason,recovering:status==='recovering',
    retryable:status==='held' && (transient.has(reason) || reason==='interrupted' || reason==='review')};
}
function respond(res,row) {
  res.set('Cache-Control','no-store');
  if(!row) return res.status(404).json({error:'Assessment unavailable.'});
  if(row.result) return res.json(row.result);
  if(!row.due) return res.status(422).json({...state(row),error:'Your response was saved. Assessment needs review. No confirmed score was replaced.'});
  return res.status(202).json(state(row));
}

function create(pool,grade,allowed) {
  async function submit(owner,requestId,input,{retryId}={}) {
    // Never source a preview from a submitted answer or feed it to the judge.
    const {preview:ignored,...payload}=input;
    // The payload contains only flat fields including the passage reference,
    // scoring policy and model version. Compare JSONB for pre-migration rows.
    const fingerprint=createHash('sha256').update(JSON.stringify(payload,Object.keys(payload).sort())).digest('hex');
    if(!retryId) {
      const {rows}=await pool.query(`INSERT INTO swt_practice_jobs(id,owner_id,request_id,fingerprint,payload,canonical)
        SELECT $1,$2,$3,$4,$5,true WHERE NOT EXISTS (
          SELECT 1 FROM swt_practice_jobs WHERE owner_id=$2 AND
          (fingerprint=$4 OR (NOT canonical AND payload=$5::jsonb) OR $3=ANY(retry_ids)))
        ON CONFLICT DO NOTHING RETURNING *`,[randomUUID(),owner,requestId,fingerprint,payload]);
      if(rows.length) return rows[0];
    }
    // A request ID reused with different evidence is an error, even when
    // a separate receipt exists for the supplied answer.
    let {rows:[job]}=await pool.query(`SELECT *,payload=$3::jsonb AS matches FROM swt_practice_jobs
      WHERE owner_id=$1 AND (request_id=$2 OR $2=ANY(retry_ids) OR fingerprint=$4 OR
        (NOT canonical AND payload=$3::jsonb))
      ORDER BY (payload<>$3::jsonb) DESC, (result IS NOT NULL) DESC,
               (due IS NOT NULL) DESC,created_at DESC,id LIMIT 1`,[owner,requestId,payload,fingerprint]);
    if(!job?.matches || (retryId && retryId!==job.id)) return null;
    // Older workers recorded an unresolved review as a successful receipt.
    // A new, owner-matched submission can recover that receipt once. Never
    // reset a published score, even if a stale client asks to retry it.
    if(job.result?.practiceStandard?.status==='review' && job.result.item_score_90==null &&
       job.result.overall_score==null && job.request_id!==requestId) {
      const reopened=await pool.query(`UPDATE swt_practice_jobs
        SET due=now(),retry_started_at=now(),result=NULL,reason=NULL,attempts=0,dispatched=false,
            retry_ids=array_append(retry_ids,$3::uuid)
        WHERE owner_id=$1 AND id=$2 AND result=$4::jsonb AND due IS NULL AND lease IS NULL
          AND checkpoint IS NULL AND NOT $3=ANY(retry_ids) RETURNING *`,
        [owner,job.id,requestId,job.result]);
      return reopened.rows[0] || status(owner,job.id);
    }
    if(!retryId || job.result || !state(job).retryable) return job;
    // Claim at most one manual cycle, even if a network retry arrives after
    // that cycle has already exhausted its own bounded retries.
    const retry=await pool.query(`UPDATE swt_practice_jobs
      SET due=now(),retry_started_at=now(),reason=NULL,attempts=0,dispatched=false,retry_ids=array_append(retry_ids,$3::uuid)
      WHERE owner_id=$1 AND id=$2 AND due IS NULL AND result IS NULL AND lease IS NULL
        AND request_id<>$3 AND NOT $3=ANY(retry_ids) AND reason=$4 RETURNING *`,
      [owner,retryId,requestId,job.reason]);
    return retry.rows[0] || status(owner,retryId);
  }
  async function status(owner,id) {
    return (await pool.query('SELECT id,due,reason,result FROM swt_practice_jobs WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
  }
  async function outstanding(owner) {
    // Avoid sorting historical answers on every sync. For legacy duplicate
    // rows, a finished receipt supersedes older holds on the same evidence.
    const {rows}=await pool.query(`SELECT * FROM (
      SELECT DISTINCT ON (payload) id,created_at,payload,due,reason
      FROM swt_practice_jobs j WHERE owner_id=$1 AND result IS NULL AND
        (canonical OR NOT EXISTS (SELECT 1 FROM swt_practice_jobs done
          WHERE done.owner_id=$1 AND done.result IS NOT NULL AND done.payload=j.payload))
      ORDER BY payload,(due IS NOT NULL) DESC,created_at DESC,id
    ) latest ORDER BY created_at DESC,id`,[owner]);
    return rows.map(row=>{
      const {passageId,text,version}=row.payload;
      const hash=version?.split(':').at(-2);
      return {...state(row),passageId,text,createdAt:row.created_at.toISOString(),
        ...(/^[0-9a-f]{64}$/.test(hash)?{passageHash:hash}:{})};
    });
  }
  // History, stats and the receipt must either all commit or all roll back.
  async function finish(job) {
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const lock=await client.query('SELECT checkpoint FROM swt_practice_jobs WHERE id=$1 AND lease=$2 FOR UPDATE',[job.id,job.lease]);
      const result=lock.rows[0]?.checkpoint;
      if(result) {
        const {passageId,text}=job.payload;
        await client.query("INSERT INTO user_data(username,data) VALUES($1,'{}') ON CONFLICT DO NOTHING",[job.owner_id]);
        const user=(await client.query('SELECT data FROM user_data WHERE username=$1 FOR UPDATE',[job.owner_id])).rows[0].data;
        const submittedAt=job.created_at.toISOString();
        const alreadyCounted=user.history?.[passageId]?.some(item=>item?.assessmentId===job.id);
        const timestamp=history.record(user,passageId,text,{...result,assessmentSubmittedAt:submittedAt,assessmentId:job.id});
        await client.query('UPDATE user_data SET data=$2,updated_at=now() WHERE username=$1',[job.owner_id,user]);
        if(!alreadyCounted) await client.query('UPDATE global_stats SET total_attempts=total_attempts+1 WHERE id=1');
        await client.query('UPDATE swt_practice_jobs SET due=NULL,lease=NULL,reason=NULL,checkpoint=NULL,result=$3 WHERE id=$1 AND lease=$2',
          [job.id,job.lease,{...result,saved:true,saved_at:timestamp,assessmentId:job.id}]);
      }
      await client.query('COMMIT');
    } catch(error) {
      await client.query('ROLLBACK').catch(()=>{});
      throw error;
    } finally { client.release(); }
  }
  async function defer(job,reason,delay) {
    const result=await pool.query(`UPDATE swt_practice_jobs SET lease=NULL,dispatched=false,reason=$3,
      due=CASE WHEN $4::integer IS NULL THEN NULL ELSE now()+$4*interval '1 millisecond' END
      WHERE id=$1 AND lease=$2 RETURNING id`,[job.id,job.lease,reason,delay]);
    if(result.rows.length) console.warn('[swt-recovery]',job.id,job.attempts,reason,delay||'held');
  }
  async function run() {
    const job=(await pool.query(`UPDATE swt_practice_jobs SET lease=$1,due=now()+interval '5 minutes',
      dispatched=(lease IS NOT NULL AND dispatched IS DISTINCT FROM false)
      WHERE id=(SELECT id FROM swt_practice_jobs WHERE due<=now() ORDER BY due FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`,[randomUUID()])).rows[0];
    if(!job) return false;
    if(!job.checkpoint) {
      // The provider may already have charged an interrupted worker. A missing
      // receipt after dispatch requires an explicit owner retry, never a replay.
      if(job.dispatched) {
        await defer(job,'interrupted',null);
        return true;
      }
      if(!await allowed(job.owner_id)) {
        await defer(job,'access',null);
        return true;
      }
      const until=(job.retry_started_at||job.created_at).getTime()+DISPATCH_WINDOW_MS;
      if(until<=Date.now()) {
        await defer(job,'transport',null);
        return true;
      }
      const claim=await pool.query(`UPDATE swt_practice_jobs SET dispatched=true,attempts=attempts+1
        WHERE id=$1 AND lease=$2 RETURNING attempts`,[job.id,job.lease]);
      if(!claim.rows.length) return true;
      job.attempts=claim.rows[0].attempts;
      let result,timer;
      try {
        // Do not repeat the initial 50s cutoff on an already slow request.
        // Leave four seconds for validation before the worker watchdog.
        const remaining=job.attempts===1 ? PRACTICE_MS : 104000;
        const timeout=()=>Object.assign(Error('Assessment timed out.'),{name:'TimeoutError'});
        if(Date.now()>=until) throw timeout();
        result=await Promise.race([grade(job.payload,remaining),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(timeout()),remaining);})]);
        if(!result?.trait_scores || result.score_provisional || result.ai_feedback_degraded ||
           result.practiceStandard?.status==='review' || !Number.isInteger(result.item_score_90) ||
           result.item_score_90<1 || result.item_score_90>90) throw Error('review');
      } catch(error) {
        const delay=retryDelay(error,job.attempts);
        await defer(job,classify(error),delay && Date.now()+delay<until ? delay : null);
        return true;
      } finally {clearTimeout(timer);}
      // Persist successful evidence before touching user_data. If the
      // connection fails during this write, retry only the idempotent write.
      const {preview:ignored,...assessment}=result;
      const save=()=>pool.query(`UPDATE swt_practice_jobs SET checkpoint=$3,dispatched=false,reason='saving'
        WHERE id=$1 AND lease=$2 RETURNING id`,[job.id,job.lease,assessment]);
      const saved=await save().catch(save);
      if(!saved.rows.length) return true;
    }
    try { await finish(job); }
    catch { await defer(job,'saving',2000); }
    return true;
  }
  const running=new Set();
  let stopping=false, pump;
  function wake() {
    if(stopping || running.size>=4) return;
    const task=run().catch(()=>console.error('[swt-recovery] worker failed')).then(more=>{
      running.delete(task);
      if(more) wake();
    });
    running.add(task);
  }
  function start() {
    pump=setInterval(wake,1000).unref();
    wake();
  }
  async function stop() {
    stopping=true;
    clearInterval(pump);
    // Respect the portal's 55s shutdown deadline. Unfinished leases expire.
    let timer;
    await Promise.race([Promise.allSettled([...running]),
      new Promise(resolve=>{timer=setTimeout(resolve,15000);})]);
    clearTimeout(timer);
  }
  return {submit,status,outstanding,run,wake,start,stop};
}
module.exports={schema,create,respond,retryDelay};
