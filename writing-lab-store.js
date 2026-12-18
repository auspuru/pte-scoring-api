'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
function createStore(pool, directory, { table = 'writing_lab_attempts' } = {}) {
  if (!['writing_lab_attempts','speaking_lab_attempts','speaking_mock_attempts','speaking_coaching_audio'].includes(table)) throw Error('Invalid attempt table.');
  const namespace = table === 'writing_lab_attempts' ? 'writing-lab' : table==='speaking_mock_attempts'?'speaking-mock':table==='speaking_coaching_audio'?'speaking-coaching':'speaking-lab';
  const indexName = table === 'writing_lab_attempts' ? 'writing_lab_user_idx' : table==='speaking_mock_attempts'?'speaking_mock_user_idx':table==='speaking_coaching_audio'?'speaking_coaching_user_idx':'speaking_lab_user_idx';
  let ready;
  const locks = new Map();
  async function initialise() {
    if (!ready) ready = (async () => {
      if (pool) await pool.query(`CREATE TABLE IF NOT EXISTS ${table} (
        id UUID PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
        data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
        CREATE INDEX IF NOT EXISTS ${indexName} ON ${table}(username, updated_at DESC)`);
      else await fs.mkdir(directory, { recursive: true });
    })().catch(e => { ready = null; throw e; });
    return ready;
  }
  const folder = uid => path.join(directory, createHash('sha256').update(uid).digest('hex'));
  const mockResponses = "CASE WHEN jsonb_typeof(data->'responses') = 'array' THEN data->'responses' END";
  const mockResultsProjection = `jsonb_set(data, '{responses}', COALESCE((
        SELECT jsonb_agg(CASE WHEN jsonb_typeof(response->'recording') = 'object'
          THEN jsonb_set(response, '{recording}', (response->'recording') - 'data')
          ELSE response END ORDER BY position)
        FROM jsonb_array_elements(${mockResponses}) WITH ORDINALITY AS items(response, position)
      ), '[]'::jsonb))`;
  async function get(uid, id, { omitMockAudio = false } = {}) {
    await initialise();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw Object.assign(Error('Invalid attempt.'), { status: 400 });
    const projected = omitMockAudio && table === 'speaking_mock_attempts';
    if (pool) {
      // Result polling needs marks and recording metadata, not every base64 clip.
      // Project in PostgreSQL so the full audio never crosses the DB connection.
      const data = projected ? mockResultsProjection : 'data';
      return (await pool.query(`SELECT ${data} AS data FROM ${table} WHERE id=$1 AND username=$2`, [id, uid])).rows[0]?.data || null;
    }
    await locks.get(uid + ':' + id)?.catch(() => {});
    try {
      const value = JSON.parse(await fs.readFile(path.join(folder(uid), id + '.json'), 'utf8'));
      if (projected) for (const response of value.responses || []) if (response?.recording) delete response.recording.data;
      return value;
    } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }
  async function update(uid, id, fn) {
    await initialise();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw Object.assign(Error('Invalid attempt.'), { status: 400 });
    if (pool) {
      const perfStart = Date.now(), perf = { conflicts: 0, connectMs: 0, readMs: 0, writeMs: 0 };
      // Each statement autocommits. Release its connection before running a
      // transform that may wait for scoring providers or issue other queries.
      const query = async (metric, sql, params) => {
        const connectAt = Date.now();
        const client = await pool.connect();
        const queryAt = Date.now();
        perf.connectMs += queryAt - connectAt;
        try {
          return await client.query(sql, params);
        } finally {
          perf[metric] += Date.now() - queryAt;
          client.release();
        }
      };
      const maxAttempts = 4;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const { rows } = await query('readMs',
          `SELECT username, data, xmin::text AS version FROM ${table} WHERE id=$1`,
          [id]
        );

        if (!rows.length) {
          const phase = Date.now();
          const value = await fn(null);
          perf.transformMs = (perf.transformMs || 0) + (Date.now() - phase);
          if (!value) return value;

          const created = await query('writeMs',
            `INSERT INTO ${table}(id,username,data) VALUES($1,$2,$3)
             ON CONFLICT(id) DO NOTHING
             RETURNING xmin::text AS version`,
            [id, uid, JSON.stringify(value)]
          );
          if (created.rows.length) {
            perf.created = true;
            perf.attempts = attempt + 1;
            perf.totalMs = Date.now() - perfStart;
            if (perf.totalMs >= 300) console.info('[attempt-store-perf]', JSON.stringify({ namespace, ...perf }));
            return value;
          }
          perf.conflicts++;
          continue;
        }

        if (rows[0].username !== uid) throw Object.assign(Error('Attempt not found.'), { status: 404 });
        const version = String(rows[0].version || '');
        const beforeJson = JSON.stringify(rows[0].data);

        const phase = Date.now();
        const value = await fn(rows[0].data);
        perf.transformMs = (perf.transformMs || 0) + (Date.now() - phase);
        if (!value) return value;

        const nextJson = JSON.stringify(value);
        if (nextJson === beforeJson) {
          perf.attempts = attempt + 1;
          perf.totalMs = Date.now() - perfStart;
          if (perf.totalMs >= 300) console.info('[attempt-store-perf]', JSON.stringify({ namespace, ...perf }));
          return value;
        }

        const updated = await query('writeMs',
          `UPDATE ${table}
             SET data=$3, updated_at=NOW()
             WHERE id=$1 AND username=$2 AND xmin::text=$4
             RETURNING xmin::text AS version`,
          [id, uid, nextJson, version]
        );
        if (updated.rows.length) {
          perf.attempts = attempt + 1;
          perf.totalMs = Date.now() - perfStart;
          if (perf.totalMs >= 300) console.info('[attempt-store-perf]', JSON.stringify({ namespace, ...perf }));
          return value;
        }
        perf.conflicts++;
      }
      throw Object.assign(Error('Attempt changed while saving. Please retry.'), { status: 503 });
    }
    const key = uid + ':' + id, previous = locks.get(key) || Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      const dir = folder(uid), file = path.join(dir, id + '.json');
      let existing = null;
      try { existing = JSON.parse(await fs.readFile(file,'utf8')); } catch(e) { if (e.code !== 'ENOENT') throw e; }
      const value = await fn(existing);
      if (value) {
        await fs.mkdir(dir, { recursive: true });
        if(table==='writing_lab_attempts')await fs.writeFile(path.join(dir,'owner'),uid,{mode:0o600});
        const tmp = file + '.' + randomUUID() + '.tmp';
        await fs.writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
        await fs.rename(tmp, file);
      }
      return value;
    });
    locks.set(key, task);
    try { return await task; } finally { if (locks.get(key) === task) locks.delete(key); }
  }
  async function list(uid, { omitMockAudio = false } = {}) {
    await initialise();
    const projected=omitMockAudio&&table==='speaking_mock_attempts';
    if (pool) return (await pool.query(`SELECT ${projected?mockResultsProjection:table === 'speaking_lab_attempts' ? "data - 'recording'" : table==='speaking_mock_attempts'?"data - 'responses' - 'questions'":'data'} AS data FROM ${table} WHERE username=$1${table==='writing_lab_attempts'? " AND data->>'kind' IS DISTINCT FROM 'reading-swt'" : ''} ORDER BY updated_at DESC LIMIT ${table.startsWith('speaking_') ? 50 : 250}`, [uid])).rows.map(r => r.data);
    const dir = folder(uid), limit = table.startsWith('speaking_') ? 50 : 250;
    let files;
    try { files = await fs.readdir(dir); } catch(e) { if(e.code === 'ENOENT') return []; throw e; }
    // Match the PostgreSQL path's "most recently updated" semantics without
    // reading every JSON payload into memory. Stat metadata is cheap; only the
    // newest bounded set is parsed.
    const metadata = (await Promise.all(files.filter(f => f.endsWith('.json')).map(async file => {
      try {
        const stat = await fs.stat(path.join(dir, file));
        return { file, mtimeMs: stat.mtimeMs };
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    }))).filter(Boolean).sort((a,b) => b.mtimeMs-a.mtimeMs);
    const values=[];
    for(let start=0;start<metadata.length&&values.length<limit;start+=limit){
      const entries=await Promise.all(metadata.slice(start,start+limit).map(async({file})=>{
        try{return JSON.parse(await fs.readFile(path.join(dir,file),'utf8'));}
        catch(e){if(e.code==='ENOENT')return null;throw e;}
      }));
      values.push(...entries.filter(entry=>entry&&(table!=='writing_lab_attempts'||entry.kind!=='reading-swt')));
    }
    if(values.length>limit)values.length=limit;
    if(projected)for(const value of values)for(const response of value.responses||[])if(response?.recording)delete response.recording.data;
    return values;
  }
  async function submittedRecordings(uid,id){
    await initialise();
    if(pool)return(await pool.query(`SELECT data->'questions' AS questions, (
        SELECT jsonb_agg(response #>> '{recording,hash}' ORDER BY position)
        FROM jsonb_array_elements(${mockResponses}) WITH ORDINALITY AS items(response, position)
      ) AS hashes FROM ${table} WHERE id=$1 AND username=$2 AND data->>'status'='submitted'`,[id,uid])).rows[0]||null;
    const attempt=await get(uid,id);
    if(attempt?.status!=='submitted')return null;
    const hashes=Array.isArray(attempt.responses)?attempt.responses.map(response=>response?.recording?.hash):[];
    return {questions:attempt.questions,hashes};
  }
  async function getResponse(uid,id,index,{submittedOnly=false}={}){
    await initialise();if(!Number.isInteger(index)||index<0||index>100)throw Error('Invalid answer index.');
    if(!pool){const a=await get(uid,id);return a&&(!submittedOnly||a.status==='submitted')?{question:a.questions?.[index],response:a.responses?.[index],profile:a.assessmentProfile}:null;}
    const row=(await pool.query(`SELECT data->'questions'->($3::int) AS question,data->'responses'->($3::int) AS response,data->'assessmentProfile' AS profile FROM ${table} WHERE username=$1 AND id=$2${submittedOnly?" AND data->>'status'='submitted'":''}`,[uid,id,index])).rows[0];return row||null;
  }
  // Cursor scanning prevents a slow/held attempt from starving later mocks.
  async function scanForScoring(cursor='',limit=20,{since=0,includePrematureSpeaking=false}={}){
    await initialise();
    if(table==='writing_lab_attempts'){
      if(pool)return(await pool.query(`SELECT username,data FROM writing_lab_attempts WHERE id::text>$1
        AND NOT (data ? 'sectionRelease' OR data ? 'sstClosedAt') AND (
        (data->>'kind'='mock' AND data->>'status' IN ('active','submitted')
          AND (CASE WHEN jsonb_typeof(data->'startedAt')='number' THEN (data->>'startedAt')::numeric ELSE 0 END >= $3
            OR data->>'status'='submitted' AND data->'writingV12Claim' @> '{"replaceOnExpiry":true}'
            OR data->>'status'='submitted' AND EXISTS (
              SELECT 1 FROM jsonb_array_elements(data->'questions') WITH ORDINALITY AS q(question,position)
              LEFT JOIN LATERAL (SELECT data->'results'->((q.position-1)::int) AS result) r ON true
              WHERE jsonb_typeof(r.result) IS DISTINCT FROM 'object'
                OR r.result @> '{"score_provisional":true}' OR r.result @> '{"needs_semantic_review":true}'
                OR jsonb_typeof(r.result->'total') IS DISTINCT FROM 'number'
                OR (data->'assessmentRecovery'->((q.position-1)::text)->>'status') IN ('calling','retry_wait')
            )))
        OR (data->>'kind'='reading-swt' AND (
          jsonb_typeof(data->'results'->0) IS DISTINCT FROM 'object'
          OR data->'assessmentRecovery'->'0'->>'status' IN ('calling','retry_wait')
          OR (CASE WHEN jsonb_typeof(data->'startedAt')='number' THEN (data->>'startedAt')::numeric ELSE 0 END >= $3 AND
            (jsonb_typeof(data->'results'->0->'total') IS DISTINCT FROM 'number'
              OR jsonb_typeof(data->'results'->0->'maximum') IS DISTINCT FROM 'number'
              OR data->'results'->0->'total' < '0'::jsonb
              OR data->'results'->0->'total' > data->'results'->0->'maximum'
              OR data->'results'->0->'maximum' <> to_jsonb($4::int)))
          OR data->'results'->0 @> '{"score_provisional":true}'
          OR data->'results'->0 @> '{"needs_semantic_review":true}'
        ))
        OR (data->>'kind'='sst' AND data->>'status'='submitted' AND (
          jsonb_typeof(data->'results'->0) IS DISTINCT FROM 'object'
          OR data->'results'->0 @> '{"score_provisional":true}'
          OR data->'results'->0 @> '{"needs_semantic_review":true}'
          OR data->'results'->0 @> '{"sstCoveragePending":true}'
        ) AND (NOT (data ? 'practiceFeedback')
          OR COALESCE(data->'assessmentRecovery'->'0'->>'status','') NOT IN ('held','exhausted')))
      ) ORDER BY id LIMIT $2`,[cursor,limit,since,require('./public/writing-lab-report').maximumFor({type:'swt'})])).rows;
      const rows=[];for(const dir of await fs.readdir(directory,{withFileTypes:true})){if(!dir.isDirectory())continue;let uid;try{uid=await fs.readFile(path.join(directory,dir.name,'owner'),'utf8');}catch(e){if(e.code==='ENOENT')continue;throw e;}if(createHash('sha256').update(uid).digest('hex')!==dir.name)continue;for(const name of await fs.readdir(path.join(directory,dir.name))){if(!name.endsWith('.json')||name.slice(0,-5)<=cursor)continue;const a=JSON.parse(await fs.readFile(path.join(directory,dir.name,name),'utf8'));const result=a.results?.[0];
        if(a.sectionRelease||a.sstClosedAt)continue;
        const recoverableMock=a.kind==='mock'&&['active','submitted'].includes(a.status);
        const pendingSst=a.kind==='sst'&&a.status==='submitted'
          && (!result||result.score_provisional===true||result.needs_semantic_review===true||result.sstCoveragePending===true)
          && (!a.practiceFeedback || !['held','exhausted'].includes(a.assessmentRecovery?.[0]?.status));
        const unfinishedMock=recoverableMock&&a.status==='submitted'&&a.questions?.some((q,i)=>{
          const score=a.results?.[i];
          return !score || require('./public/writing-lab-report').needsReview(score,q);
        });
        if((recoverableMock&&(Number(a.startedAt||0)>=since||a.writingV12Claim?.replaceOnExpiry===true))||unfinishedMock||a.kind==='reading-swt'&&(!result||require('./public/writing-lab-report').needsReview(result,a.questions[0]))||pendingSst)rows.push({username:uid,data:a});}}
      return rows.sort((a,b)=>a.data.id.localeCompare(b.data.id)).slice(0,limit);
    }
    if(table!=='speaking_mock_attempts')return[];
    if(pool)return(await pool.query(`SELECT username,${mockResultsProjection} AS data FROM ${table}
      WHERE id::text>$1 AND data->>'status' IN ('active','submitted')
        AND (data->'assessmentProfile'->>'mode'='progressive-v1' OR data->'grading'->>'status' IN ('pending','processing'))
        AND (COALESCE(data->'assessment'->>'status','')<>'ready'
          OR ($3 AND data->>'status'='submitted' AND data->'assessmentProfile' ? 'completionPolicy'
            AND data->'assessment'->'recoveryFromPublication' IS DISTINCT FROM 'true'::jsonb
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(${mockResponses}) AS response WHERE
              response->'assessmentOutcome'->>'reason' IN ('assessment-unavailable','recording-unavailable','unintelligible-audio')
              OR (response->'assessmentOutcome'->>'reason'='available' AND response->'content' @? '$.total ? (@ > 0)'
                AND (response #>> '{azure,pronunciation,score}' IS NULL OR response #>> '{azure,fluency,score}' IS NULL))
            )))
      ORDER BY id LIMIT $2`,[cursor,limit,includePrematureSpeaking])).rows;
    const values=[];for(const dir of await fs.readdir(directory,{withFileTypes:true})){if(!dir.isDirectory())continue;for(const f of await fs.readdir(path.join(directory,dir.name))){if(!f.endsWith('.json')||f.slice(0,-5)<=cursor)continue;const a=JSON.parse(await fs.readFile(path.join(directory,dir.name,f),'utf8'));
      const promote=includePrematureSpeaking&&a.status==='submitted'&&a.assessment?.status==='ready'
        &&!a.assessment.recoveryFromPublication&&require('./speaking-mock-completion').active(a)
        &&!require('./speaking-mock-jobs').complete(a);
      if(a.assessmentProfile?.owner&&(a.grading?.status!=='complete'||promote))values.push({username:a.assessmentProfile.owner,data:a});
    }}
    return values.sort((a,b)=>a.data.id.localeCompare(b.data.id)).slice(0,limit);
  }
  async function deliveryQueue(){
    await initialise();if(table!=='speaking_mock_attempts')return [];
    if(pool)return(await pool.query(`SELECT username AS owner,data->>'id' AS id,op.key AS operation FROM speaking_mock_attempts
      CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(data->'deliveryReassessments')='object' THEN data->'deliveryReassessments' END) op
      WHERE data->>'status'='submitted' AND (
        (op.value->>'currentRules'='true' OR op.value->>'autoPublish'='true') AND op.value->>'status' IN ('queued','running','paused')
        OR op.value->>'autoPublish'='true' AND op.value->>'status' IN ('review','partial')
          AND COALESCE(op.value->>'autoPublishError','false')<>'true'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(op.value->'items')='array' THEN op.value->'items' END) item WHERE item->>'status'='complete')
      )
      ORDER BY updated_at LIMIT 100`)).rows;
    const rows=[];for(const dir of await fs.readdir(directory,{withFileTypes:true})){
      if(!dir.isDirectory()||!/^[a-f0-9]{64}$/.test(dir.name))continue;
      for(const name of await fs.readdir(path.join(directory,dir.name))){if(!name.endsWith('.json'))continue;const a=JSON.parse(await fs.readFile(path.join(directory,dir.name,name),'utf8'));
        if(a.status!=='submitted')continue;for(const [operation,op] of Object.entries(a.deliveryReassessments||{})){
          if(!op?.owner||createHash('sha256').update(op.owner).digest('hex')!==dir.name)continue;
          const processing=(op.autoPublish||op.currentRules)&&['queued','running','paused'].includes(op.status);
          const publishing=op.autoPublish&&['review','partial'].includes(op.status)&&!op.autoPublishError&&Array.isArray(op.items)&&op.items.some(item=>item?.status==='complete');
          if(processing||publishing)rows.push({owner:op.owner,id:a.id,operation});
        }
      }
    }return rows.slice(0,100);
  }
  return { update, get, list, initialise, getResponse, submittedRecordings, scanForScoring, deliveryQueue };
}
module.exports = { createStore };
