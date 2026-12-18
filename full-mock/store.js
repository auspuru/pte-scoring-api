'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const fail = (message, status = 409) => Object.assign(Error(message), { status });
const hash = value => createHash('sha256').update(value).digest('hex');
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

// Filesystem revisions are claimed with an atomic hard link. Keeping old names
// (but pruning their payloads) prevents stale writers from claiming an old revision.
async function readVersion(directory) {
  let files;
  try { files = await fs.readdir(directory); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const names = files.filter(file => /^\d{12}\.json$/.test(file)).sort().reverse();
  for (const name of names.slice(0, 8)) {
    try { const bytes = await fs.readFile(path.join(directory, name), 'utf8'); if (bytes) return { revision: Number(name.slice(0, 12)), value: JSON.parse(bytes) }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return null;
}
async function claimVersion(directory, revision, value) {
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, String(revision).padStart(12, '0') + '.json');
  const temporary = path.join(directory, randomUUID() + '.tmp');
  await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  try { await fs.link(temporary, file); }
  catch (error) { if (error.code === 'EEXIST') return false; throw error; }
  finally { await fs.rm(temporary, { force: true }); }
  if (revision > 8) await fs.truncate(path.join(directory, String(revision - 8).padStart(12, '0') + '.json'), 0).catch(() => {});
  return true;
}
async function casFile(directory, transform) {
  for (let retry = 0; retry < 20; retry++) {
    const before = await readVersion(directory), original = JSON.stringify(before?.value ?? null);
    const next = await transform(before?.value ?? null);
    if (next === undefined || JSON.stringify(next) === original) return before?.value ?? null;
    if (await claimVersion(directory, (before?.revision || 0) + 1, next)) return next;
  }
  throw fail('This attempt is busy. Retry the saved action.', 503);
}
function createStore({ pool, directory, namespace = 'full_mock' }) {
  if (!['full_mock','listening_mock'].includes(namespace)) throw Error('Unsupported mock storage namespace.');
  if (pool && namespace !== 'full_mock') {
    // Only fixed internal SQL identifiers change. Owner IDs and payloads remain
    // bound parameters; the two engines never share attempts or audio chunks.
    const original = pool, scoped = sql => sql.replace(/\bfull_mock_/g,namespace+'_').replaceAll('full-mock-schema',namespace+'-schema');
    pool = {query:(sql,values)=>original.query(scoped(sql),values),connect:async()=>{
      const client=await original.connect();return {query:(sql,values)=>client.query(scoped(sql),values),release:()=>client.release()};
    }};
  }
  let ready;
  const ownerDirectory = uid => path.join(directory, hash(String(uid)));
  function attemptDirectory(uid, id) { if (!uuid(id)) throw fail('Invalid attempt.', 400); return pool ? null : path.join(ownerDirectory(uid), id); }
  async function initialise() {
    if (!ready) ready = (async () => {
      if (!pool) { await fs.mkdir(directory, { recursive: true, mode: 0o700 }); return; }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // IF NOT EXISTS does not serialize concurrent catalogue creation by
        // independent server processes. Keep startup DDL on one transaction.
        await client.query("SELECT pg_advisory_xact_lock(hashtext(current_schema()::text), hashtext('full-mock-schema'))");
        await client.query(`CREATE TABLE IF NOT EXISTS full_mock_attempts (
        id UUID PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
        paper JSONB NOT NULL, state JSONB NOT NULL, revision BIGINT NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
        CREATE UNIQUE INDEX IF NOT EXISTS full_mock_one_active_user_paper ON full_mock_attempts(username,(paper->>'id')) WHERE state->>'status'='active';
        DROP INDEX IF EXISTS full_mock_one_active_user;
        CREATE INDEX IF NOT EXISTS full_mock_user_updated ON full_mock_attempts(username,updated_at DESC);
        CREATE TABLE IF NOT EXISTS full_mock_audio_chunks (
        attempt_id UUID NOT NULL REFERENCES full_mock_attempts(id) ON DELETE CASCADE,
        segment_id UUID NOT NULL, sequence INTEGER NOT NULL, sha256 TEXT NOT NULL, mime TEXT NOT NULL,
        payload BYTEA NOT NULL, PRIMARY KEY(attempt_id,segment_id,sequence));`);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
      finally { client.release(); }
    })().catch(error => { ready = null; throw error; });
    return ready;
  }
  async function get(uid, id) {
    await initialise(); attemptDirectory(uid, id);
    if (pool) { const row = (await pool.query('SELECT paper,state FROM full_mock_attempts WHERE id=$1 AND username=$2', [id, uid])).rows[0]; return row || null; }
    const folder = attemptDirectory(uid, id), record = await readVersion(path.join(folder, 'state'));
    if (!record) return null;
    return { state: record.value, paper: JSON.parse(await fs.readFile(path.join(folder, 'paper.json'), 'utf8')) };
  }
  async function update(uid, id, transform) {
    await initialise(); attemptDirectory(uid, id);
    if (!pool) return casFile(path.join(attemptDirectory(uid, id), 'state'), state => {
      if (!state) throw fail('Attempt not found.', 404); return transform(state);
    });
    for (let retry = 0; retry < 20; retry++) {
      const row = (await pool.query('SELECT state,revision FROM full_mock_attempts WHERE id=$1 AND username=$2', [id, uid])).rows[0];
      if (!row) throw fail('Attempt not found.', 404);
      const original = JSON.stringify(row.state), state = await transform(row.state);
      if (state === undefined || JSON.stringify(state) === original) return row.state;
      const result = await pool.query('UPDATE full_mock_attempts SET state=$3,revision=revision+1,updated_at=NOW() WHERE id=$1 AND username=$2 AND revision=$4 RETURNING state', [id, uid, JSON.stringify(state), row.revision]);
      if (result.rows.length) return result.rows[0].state;
    }
    throw fail('This attempt is busy. Retry the saved action.', 503);
  }
  async function create(uid, id, paper, makeState, now) {
    await initialise(); attemptDirectory(uid, id);
    const samePaper = record => {
      if (record.paper.id !== paper.id) throw fail('This saved start belongs to a different mock. Return to Mock Tests and choose your paper again.', 409);
      return record;
    };
    const existing = await get(uid, id); if (existing) return samePaper(existing);
    if (pool) {
      const state = makeState(id, now);
      try { const row = (await pool.query('INSERT INTO full_mock_attempts(id,username,paper,state) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING paper,state', [id, uid, JSON.stringify(paper), JSON.stringify(state)])).rows[0]; if (row) return row; }
      catch (error) { if (error.code !== '23505') throw error; }
      const row = (await pool.query("SELECT paper,state FROM full_mock_attempts WHERE username=$1 AND (id=$2 OR (state->>'status'='active' AND paper->>'id'=$3)) ORDER BY (id=$2) DESC LIMIT 1", [uid, id, paper.id])).rows[0];
      if (!row) throw fail('Attempt not found.', 404); return samePaper(row);
    }
    const indexDirectory = path.join(ownerDirectory(uid), 'index');
    const index = await casFile(indexDirectory, async old => {
      old ||= { owner: uid, ids: [] };
      old.activeByPaper ||= {};
      if (old.active) {
        const folder = attemptDirectory(uid, old.active.id);
        const legacy = await readVersion(path.join(folder, 'state'));
        let paperId = legacy?.value.paperId;
        if (!paperId) {
          try { paperId = JSON.parse(await fs.readFile(path.join(folder, 'paper.json'), 'utf8')).id; }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        if (!paperId && old.active.paperHash === hash(JSON.stringify(paper))) paperId = paper.id;
        if (!paperId) throw fail('The pending saved paper is unavailable. Your attempt has not been replaced.', 503);
        old.activeByPaper[paperId] ||= { ...old.active, paperId };
        delete old.active;
      }
      const selected = old.activeByPaper[paper.id];
      if (selected) {
        const active = await readVersion(path.join(attemptDirectory(uid, selected.id), 'state'));
        if (!active || active.value.status === 'active') return old;
      }
      old.ids = [...new Set([...old.ids, id])];
      old.activeByPaper[paper.id] = { id, paperId: paper.id, createdAt: now, paperHash: hash(JSON.stringify(paper)) }; return old;
    });
    const active = index.activeByPaper[paper.id], folder = attemptDirectory(uid, active.id);
    if (active.paperHash && active.paperHash !== hash(JSON.stringify(paper)) && !await readVersion(path.join(folder, 'state'))) throw fail('The pending saved paper is unavailable. Your attempt has not been replaced.', 503);
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const paperFile = path.join(folder, 'paper.json'), temporary = paperFile + '.' + randomUUID() + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(paper), { flag: 'wx', mode: 0o600 });
    try { await fs.link(temporary, paperFile); } catch (error) { if (error.code !== 'EEXIST') throw error; } finally { await fs.rm(temporary, { force: true }); }
    await claimVersion(path.join(folder, 'state'), 1, makeState(active.id, active.createdAt));
    return samePaper(await get(uid, active.id));
  }
  async function list(uid) {
    await initialise();
    if (pool) return (await pool.query('SELECT state FROM full_mock_attempts WHERE username=$1 ORDER BY updated_at DESC LIMIT 100', [uid])).rows.map(row => row.state);
    const index = await readVersion(path.join(ownerDirectory(uid), 'index')); if (!index) return [];
    const values = await Promise.all(index.value.ids.slice(-100).map(id => readVersion(path.join(attemptDirectory(uid, id), 'state'))));
    return values.filter(Boolean).map(row => row.value).sort((a, b) => b.createdAt - a.createdAt);
  }
  async function active(at = Date.now()) {
    await initialise();
    if (pool) return (await pool.query("SELECT username,state->>'id' AS id FROM full_mock_attempts WHERE state->>'status'='active' AND (state->'current'->>'endsAt')::numeric<=$1 ORDER BY updated_at LIMIT 500", [at])).rows.map(row => ({ uid: row.username, id: row.id }));
    const rows = [];
    for (const dir of await fs.readdir(directory, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const index = await readVersion(path.join(directory, dir.name, 'index'));
      const active = index?.value.activeByPaper ? Object.values(index.value.activeByPaper) : index?.value.active ? [index.value.active] : [];
      for (const saved of active) {
        const current = await readVersion(path.join(directory, dir.name, saved.id, 'state'));
        if (current?.value.status === 'active' && current.value.current?.endsAt <= at) rows.push({ uid: index.value.owner, id: saved.id });
      }
    }
    return rows.slice(0, 500);
  }
  async function putChunk(uid, id, segment, sequence, mime, bytes) {
    if (!uuid(segment) || !Number.isInteger(sequence) || sequence < 0 || sequence > 255) throw fail('Invalid recording chunk.', 400);
    if (!await get(uid, id)) throw fail('Attempt not found.', 404);
    const sha256 = hash(bytes);
    if (pool) {
      await pool.query('INSERT INTO full_mock_audio_chunks(attempt_id,segment_id,sequence,sha256,mime,payload) SELECT id,$3,$4,$5,$6,$7 FROM full_mock_attempts WHERE id=$1 AND username=$2 ON CONFLICT DO NOTHING', [id, uid, segment, sequence, sha256, mime, bytes]);
      const row = (await pool.query('SELECT c.sha256,c.mime FROM full_mock_audio_chunks c JOIN full_mock_attempts a ON a.id=c.attempt_id WHERE a.id=$1 AND a.username=$2 AND c.segment_id=$3 AND c.sequence=$4', [id, uid, segment, sequence])).rows[0];
      if (!row || row.sha256 !== sha256 || row.mime !== mime) throw fail('A saved recording chunk cannot be replaced.');
    } else {
      const folder = path.join(attemptDirectory(uid, id), 'audio', segment); await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      const file = path.join(folder, sequence + '.json'), temporary = file + '.' + randomUUID() + '.tmp';
      const value = { sha256, mime, data: bytes.toString('base64') }; await fs.writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
      try { await fs.link(temporary, file); } catch (error) { if (error.code !== 'EEXIST') throw error; } finally { await fs.rm(temporary, { force: true }); }
      const saved = JSON.parse(await fs.readFile(file, 'utf8')); if (saved.sha256 !== sha256 || saved.mime !== mime) throw fail('A saved recording chunk cannot be replaced.');
    }
    return { sha256, bytes: bytes.length };
  }
  async function getChunk(uid, id, segment, sequence) {
    await initialise(); attemptDirectory(uid, id);
    if (!uuid(segment) || !Number.isInteger(sequence) || sequence < 0 || sequence > 255) throw fail('Invalid recording chunk.', 400);
    if (pool) {
      const row = (await pool.query('SELECT c.sha256,c.mime,c.payload FROM full_mock_audio_chunks c JOIN full_mock_attempts a ON a.id=c.attempt_id WHERE a.id=$1 AND a.username=$2 AND c.segment_id=$3 AND c.sequence=$4', [id, uid, segment, sequence])).rows[0];
      return row ? { sha256: row.sha256, mime: row.mime, bytes: row.payload } : null;
    }
    try { const row = JSON.parse(await fs.readFile(path.join(attemptDirectory(uid, id), 'audio', segment, sequence + '.json'), 'utf8')); return { sha256: row.sha256, mime: row.mime, bytes: Buffer.from(row.data, 'base64') }; }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function assessmentQueue(at = Date.now()) {
    await initialise();
    const {DEADLINE_VERSION, DEADLINE_MS, deadlineDue} = require('./exclusions');
    // A worker can stop after receipts are saved but before the upload handler wakes assessment.
    if (pool) return (await pool.query(`SELECT username,state->>'id' AS id,
      CASE WHEN deadline THEN 'deadline' WHEN state#>>'{assessment,status}'='complete' THEN 'recover-exclusions' ELSE state#>>'{assessment,status}' END AS status
      FROM full_mock_attempts
      CROSS JOIN LATERAL (SELECT (
        state#>>'{assessment,deadlinePolicy}'=$7 AND state#>>'{assessment,status}'<>'complete'
        AND state->'instructorReview' IS NULL AND state#>'{assessment,excludedRecovery}' IS NULL
        AND CASE WHEN jsonb_typeof(state->'submittedAt')='number' THEN (state->>'submittedAt')::numeric <= $8 ELSE false END
      ) IS TRUE AS deadline) AS timing
      WHERE state->>'status'='submitted' AND state#>'{assessment,deadlinePublication}' IS NULL AND (
        deadline OR (state#>>'{assessment,status}'='complete' AND (
          state#>>'{assessment,excludedRecovery}' IS NULL OR (
            state#>>'{assessment,excludedRecovery,status}'='no-eligible-questions'
            AND (state#>>'{assessment,excludedRecovery,version}') IS DISTINCT FROM $4))
          AND state->'instructorReview' IS NULL AND (paper->>'module') IS DISTINCT FROM 'listening'
          AND EXISTS (SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(state#>'{assessment,exclusions}')='object' THEN state#>'{assessment,exclusions}' ELSE '{}'::jsonb END) e
            WHERE e.value->>'version'=$3 AND e.value->>'reason'='assessment-unavailable')) OR
        state->'assessment'->>'status'='not-requested' OR
        (state->'assessment'->>'status'='processing' AND
          CASE WHEN jsonb_typeof(state#>'{assessment,lease,expiresAt}')='number' THEN (state#>>'{assessment,lease,expiresAt}')::numeric ELSE 0 END <= $1) OR (
          state->'assessment'->>'status'='needs-attention' AND (
            (state#>>'{assessment,recovery,status}'='scheduled' AND
              CASE WHEN jsonb_typeof(state#>'{assessment,recovery,nextAt}')='number' THEN (state#>>'{assessment,recovery,nextAt}')::numeric <= $1 ELSE false END)
            OR (state#>>'{assessment,recovery,status}'='exhausted' AND
              (state#>>'{assessment,recovery,finalQuestionReview,version}') IS DISTINCT FROM $2)
            OR (state#>>'{assessment,recovery,status}'='held'
              AND (state#>>'{assessment,deadlinePolicy}') IS DISTINCT FROM $7
              AND (state#>>'{assessment,unusableAudioReview}') IS DISTINCT FROM $5
              AND EXISTS (SELECT 1 FROM jsonb_each(state->'assessment'->'items') AS job
                WHERE job.value->>'status'='failed' AND job.value#>>'{stages,transcription,status}'='failed'
                  AND job.value#>'{stages,transcription,uncertain}'='false'::jsonb
                  AND job.value#>>'{stages,transcription,failureCode}' IN ('unintelligible_audio','quiet_audio')))
            OR (state#>>'{assessment,recovery,status}'='held'
              AND state#>>'{assessment,essayBudgetRecovery}' IS NULL
              AND state->'instructorReview' IS NULL
              AND EXISTS (SELECT 1 FROM jsonb_each(state->'assessment'->'items') AS job
                WHERE job.value->>'status'='failed'
                  AND job.value#>>'{stages,writing,failureCode}'='ESSAY_OPENAI_OUTPUT_LIMIT'
                  AND job.value#>>'{stages,writing,uncertain}'='false'))
            OR EXISTS (SELECT 1 FROM jsonb_each(state->'assessment'->'items') AS job
              WHERE job.value->>'status'='pending' AND job.value->>'reason'='late-recording')
            OR (NOT (state#>>'{instructorReview,version}' IS NOT DISTINCT FROM $6
                     AND state#>>'{instructorReview,status}' IS DISTINCT FROM 'published') AND EXISTS (
              SELECT 1
              FROM jsonb_array_elements(paper->'questions') WITH ORDINALITY AS question(value, position)
              CROSS JOIN LATERAL (
                SELECT count(*) > 0 AND bool_and(
                  segment->>'finished' IS NOT DISTINCT FROM 'true'
                  AND (SELECT count(*) FROM jsonb_each(segment->'chunks') AS chunk
                    WHERE chunk.value->>'stored' = 'true')::text = segment->>'chunkCount'
                ) AS complete
                FROM jsonb_array_elements(state->'responses'->(question.position::integer)->'segments') AS segments(segment)
                WHERE segment->>'cancelled' IS DISTINCT FROM 'true' AND segment->>'chunkCount' IS DISTINCT FROM '0'
              ) AS media
              WHERE state->'assessment'->'items'->(question.value->>'id')->>'status'='pending'
                AND state->'assessment'->'items'->(question.value->>'id')->>'reason'='recording-not-ready'
                AND media.complete
            )))))
      ORDER BY deadline DESC,(state->'assessment'->>'status'='processing') DESC,updated_at LIMIT 100`, [at,require('./exclusions').AUTOMATIC_VERSION,require('./exclusions').AVAILABLE_VERSION,require('./exclusions').EXCLUDED_RECOVERY_VERSION,require('./exclusions').UNCLEAR_AUDIO_VERSION,require('../mock-result-review').VERSION,DEADLINE_VERSION,at-DEADLINE_MS])).rows.map(row => ({ uid:row.username, id:row.id, status:row.status }));
    const rows = [];
    for (const dir of await fs.readdir(directory, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const index = await readVersion(path.join(directory, dir.name, 'index'));
      if (!index) continue;
      for (const id of index.value.ids.slice(-100)) {
        const saved = await readVersion(path.join(directory, dir.name, id, 'state'));
        const assessment = saved?.value.assessment;
        if (assessment?.deadlinePublication) continue;
        if (deadlineDue(saved?.value, at)) {
          rows.unshift({uid:index.value.owner,id,status:'deadline'});
          continue;
        }
        const unrequested = assessment?.status === 'not-requested';
        const processing = assessment?.status === 'processing' && !(assessment.lease?.expiresAt > at);
        const due = assessment?.recovery?.status === 'scheduled' && Number.isFinite(assessment.recovery.nextAt) && assessment.recovery.nextAt <= at;
        const lateMedia = Object.values(assessment?.items || {}).some(job => job.status === 'pending' && job.reason === 'late-recording');
        let completedMedia = false;
        if (assessment?.status === 'needs-attention' && !require('../mock-result-review').held(saved.value)
          && Object.values(assessment.items || {}).some(job => job.status === 'pending' && job.reason === 'recording-not-ready')) {
          const paper = JSON.parse(await fs.readFile(path.join(directory, dir.name, id, 'paper.json'), 'utf8'));
          const { retainedSegments, completeSegment } = require('./recording');
          completedMedia = paper.questions.some((question, position) => {
            const job = assessment.items[question.id];
            if (job?.status !== 'pending' || job.reason !== 'recording-not-ready') return false;
            const segments = retainedSegments(saved.value.responses[position + 1]);
            return segments.length > 0 && segments.every(completeSegment);
          });
        }
        const exhausted=assessment?.recovery?.status==='exhausted'&&assessment.recovery.finalQuestionReview?.version!==require('./exclusions').AUTOMATIC_VERSION;
        const essayBudget = assessment?.recovery?.status === 'held' && !assessment.essayBudgetRecovery
          && !saved.value.instructorReview && Object.values(assessment.items || {}).some(job =>
            job.status === 'failed' && job.stages?.writing?.failureCode === 'ESSAY_OPENAI_OUTPUT_LIMIT'
            && job.stages.writing.uncertain === false);
        const unclearAudio=assessment?.deadlinePolicy!==DEADLINE_VERSION && require('./exclusions').needsUnclearAudioReview(assessment);
        if (saved?.value.status === 'submitted' && (unrequested || processing || assessment?.status === 'needs-attention' && (due || lateMedia || completedMedia || exhausted || unclearAudio || essayBudget)))
          rows.push({ uid:index.value.owner, id, status:assessment.status });
        else if(saved?.value&&require('./exclusions').pendingExcludedRecovery(saved.value))
          rows.push({uid:index.value.owner,id,status:'recover-exclusions'});
      }
    }
    return rows.slice(0, 100);
  }
  async function deliveryQueue() {
    await initialise();
    if (pool) return (await pool.query(`SELECT username,state->>'id' AS id,op.key AS operation FROM full_mock_attempts
      CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(state->'deliveryReassessments')='object' THEN state->'deliveryReassessments' ELSE '{}'::jsonb END) op
      WHERE state->>'status'='submitted' AND op.value->>'batch'='true' AND (
        (op.value->>'autoPublish'='true' OR op.value->>'policy'='current') AND op.value->>'status' IN ('queued','running','paused')
        OR op.value->>'autoPublish'='true' AND op.value->>'status' IN ('review','partial')
          AND COALESCE(op.value->>'autoPublishError','false')<>'true'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(op.value->'items')='array' THEN op.value->'items' ELSE '[]'::jsonb END) item WHERE item->>'status'='complete')
      )
      ORDER BY updated_at LIMIT 100`)).rows.map(row=>({uid:row.username,id:row.id,operation:row.operation}));
    const rows=[];
    for(const dir of await fs.readdir(directory,{withFileTypes:true})){
      if(!dir.isDirectory())continue;const index=await readVersion(path.join(directory,dir.name,'index'));if(!index)continue;
      for(const id of index.value.ids.slice(-100)){
        const saved=await readVersion(path.join(directory,dir.name,id,'state'));if(saved?.value.status!=='submitted')continue;
        for(const [operation,op] of Object.entries(saved.value.deliveryReassessments||{})){
          if(!op?.batch)continue;
          const processing=(op.autoPublish||op.policy==='current')&&['queued','running','paused'].includes(op.status);
          const publishing=op.autoPublish&&['review','partial'].includes(op.status)&&!op.autoPublishError&&Array.isArray(op.items)&&op.items.some(item=>item?.status==='complete');
          if(processing||publishing)rows.push({uid:index.value.owner,id,operation});
        }
      }
    }
    return rows.slice(0,100);
  }
  return { initialise, create, get, update, list, active, putChunk, getChunk, assessmentQueue, deliveryQueue };
}
module.exports = { createStore, casFile, readVersion, hash, uuid, fail };
