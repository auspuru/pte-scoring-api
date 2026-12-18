'use strict';
const {randomUUID,createHash}=require('node:crypto');
const history=require('./swt-practice-history');
const {failure}=require('./mock-recovery-policy');

const schema=`
CREATE TABLE IF NOT EXISTS swt_practice_jobs (
 id uuid PRIMARY KEY, owner_id text NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
 request_id uuid NOT NULL, fingerprint text NOT NULL, payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), due timestamptz DEFAULT now(),
 attempts int NOT NULL DEFAULT 0, lease uuid, reason text, result jsonb,
 UNIQUE(owner_id,request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS swt_active_answer ON swt_practice_jobs(owner_id,fingerprint) WHERE due IS NOT NULL;
CREATE INDEX IF NOT EXISTS swt_due ON swt_practice_jobs(due) WHERE due IS NOT NULL;`;

function retryDelay(error,attempt) {
  const reason=failure(error);
  const transient=error.code==='MOCK_CONTENT_CONNECTION' ||
    (!reason.blocked && (error.status===429 || error.status===408 || error.status>=500));
  const delay=[30000,120000,600000][attempt-1];
  return transient && delay ? Math.max(delay,reason.retryAfterMs||0) : null;
}

function respond(res,row) {
  res.set('Cache-Control','no-store');
  if(!row) return res.status(404).json({error:'Assessment unavailable.'});
  if(row.result) return res.json(row.result);
  if(!row.due) return res.status(422).json({error:'Your response was saved. Assessment needs review. No confirmed score was replaced.'});
  return res.status(202).json({assessmentId:row.id,recovering:!!row.reason});
}

function create(pool,grade,allowed) {
  async function submit(owner,requestId,payload) {
    const fingerprint=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const {rows}=await pool.query(`INSERT INTO swt_practice_jobs(id,owner_id,request_id,fingerprint,payload)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`,
      [randomUUID(),owner,requestId,fingerprint,payload]);
    if(rows.length) return rows[0];
    const existing=await pool.query(`SELECT * FROM swt_practice_jobs WHERE owner_id=$1 AND
      (request_id=$2 OR (fingerprint=$3 AND due IS NOT NULL)) ORDER BY (request_id=$2) DESC LIMIT 1`,
      [owner,requestId,fingerprint]);
    const job=existing.rows[0];
    return job?.fingerprint===fingerprint ? job : null;
  }
  async function status(owner,id) {
    return (await pool.query('SELECT id,due,reason,result FROM swt_practice_jobs WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
  }
  // A lease fences off a late worker. Commit history and receipt together.
  async function finish(job,result) {
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const lock=await client.query('SELECT id FROM swt_practice_jobs WHERE id=$1 AND lease=$2 FOR UPDATE',[job.id,job.lease]);
      if(lock.rows.length) {
        const {passageId,text}=job.payload;
        await client.query("INSERT INTO user_data(username,data) VALUES($1,'{}') ON CONFLICT DO NOTHING",[job.owner_id]);
        const user=(await client.query('SELECT data FROM user_data WHERE username=$1 FOR UPDATE',[job.owner_id])).rows[0].data;
        const previous=user.scores?.[passageId];
        const draft=user.summaries?.[passageId];
        const keep=Date.parse(previous?.assessmentSubmittedAt || previous?.__timestamp)>job.created_at.getTime() ||
          (result.practiceStandard?.status==='review' && previous && !previous.score_provisional && !previous.ai_feedback_degraded);
        const timestamp=history.record(user,passageId,text,{...result,assessmentSubmittedAt:job.created_at.toISOString()});
        if(keep) user.scores[passageId]=previous;
        if(draft && (keep || Date.parse(draft.timestamp)>job.created_at.getTime())) user.summaries[passageId]=draft;
        await client.query('UPDATE user_data SET data=$2,updated_at=now() WHERE username=$1',[job.owner_id,user]);
        await client.query('UPDATE global_stats SET total_attempts=total_attempts+1 WHERE id=1');
        await client.query('UPDATE swt_practice_jobs SET due=NULL,lease=NULL,reason=NULL,result=$3 WHERE id=$1 AND lease=$2',
          [job.id,job.lease,{...result,saved:true,saved_at:timestamp,assessmentId:job.id}]);
      }
      await client.query('COMMIT');
    } catch(error) {
      await client.query('ROLLBACK').catch(()=>{});
      throw error;
    } finally { client.release(); }
  }
  async function run() {
    const job=(await pool.query(`UPDATE swt_practice_jobs SET lease=$1,due=now()+interval '5 minutes',attempts=attempts+1
      WHERE id=(SELECT id FROM swt_practice_jobs WHERE due<=now() ORDER BY due FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`,[randomUUID()])).rows[0];
    if(!job) return false;
    let result;
    try {
      if(job.attempts>4 || !await allowed(job.owner_id)) throw Error('held');
      result=await grade(job.payload);
      if(!result?.trait_scores || result.score_provisional || result.ai_feedback_degraded) throw Error('review');
    } catch(error) {
      const delay=retryDelay(error,job.attempts);
      const reason=failure(error).code;
      await pool.query(`UPDATE swt_practice_jobs SET lease=NULL,reason=$3,due=$4 WHERE id=$1 AND lease=$2`,
        [job.id,job.lease,String(reason),delay ? new Date(Date.now()+delay) : null]);
      console.warn('[swt-recovery]',job.id,job.attempts,reason,delay||'held');
      return true;
    }
    await finish(job,result);
    return true;
  }
  const running=new Set();
  let stopping=false, pump, cleanup;
  function wake() {
    if(stopping || running.size>=4) return;
    const task=run().catch(()=>console.error('[swt-recovery] worker failed')).then(more=>{
      running.delete(task);
      if(more) wake();
    });
    running.add(task);
  }
  function start() {
    pump=setInterval(wake,3000).unref();
    cleanup=setInterval(()=>pool.query("DELETE FROM swt_practice_jobs WHERE result IS NOT NULL AND created_at<now()-interval '1 day'")
      .catch(()=>console.error('[swt-recovery] cleanup failed')),3600000).unref();
    wake();
  }
  async function stop() {
    stopping=true;
    clearInterval(pump);
    clearInterval(cleanup);
    // Respect the portal's 55s shutdown deadline. Unfinished leases expire.
    let timer;
    await Promise.race([Promise.allSettled([...running]),
      new Promise(resolve=>{timer=setTimeout(resolve,15000);})]);
    clearTimeout(timer);
  }
  return {submit,status,run,wake,start,stop};
}
module.exports={schema,create,respond,retryDelay};
