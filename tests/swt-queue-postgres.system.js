'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { testDatabaseUrl, database, until } = require('./helpers/full-mock-systems');
const { fixture } = require('./helpers/auth-server');
const jobs = require('../swt-practice-jobs');

// The prediction import runs asynchronously during fixture startup.
async function readSource(f) {
  let source;
  await until(async()=>{
    source=await f.request('/api/passages/910108');
    return source.status===200 && !!source.body.text;
  },'Synthetic test passage did not become available');
  assert.equal(source.body.id,910108);
  return source.body;
}

test('SWT preserves a held response across portal restarts and isolates it from other accounts', { timeout: 75000 }, async t => {
  const base = testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL);
  const schema = 'swt_recovery_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: base });
  await pool.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await pool.end(); }
  });
  const connection = new URL(base);
  connection.searchParams.set('options', '-c search_path=' + schema);
  const databaseUrl = connection.toString();
  const username = 'synthetic-swt-owner';
  const password = 'Synthetic-pass-123';
  const text = 'The survey measured the extent of independent work.';
  const route = '/api/swt-assessments';
  let assessmentId, payload, preview;
  await t.test('A provider-free server records the submission without publishing a fallback score', async t => {
    const f = await fixture(t, { databaseUrl });
    async function seed(name) {
      const account = await f.request('/api/test/seed-account', {username:name, email:name+'@example.test', password});
      assert.ok(account.body.token);
      return account.body.token;
    }
    const owner = await seed(username), other = await seed('synthetic-swt-other');
    const source = await readSource(f);
    payload = { type:'swt', passageId:source.id, prompt:source.text, text, userId:username, requestId:randomUUID(), swtRecovery:true };
    const accepted = await f.request('/api/grade', payload, owner);
    assert.equal(accepted.status, 202);
    preview=accepted.body.preview;
    assert.ok(Number.isInteger(preview.estimate90));
    assert.equal(preview.estimate90,require('../swt-scoring-policy').itemScore90(preview.traits.content,preview.raw));
    assert.equal(accepted.body.item_score_90,undefined);
    assessmentId = accepted.body.assessmentId;
    assert.ok(assessmentId);
    const read = () => f.request(route+'/'+assessmentId, undefined, owner);
    await until(async () => (await read()).status === 422, 'Job never entered review');
    assert.equal((await read()).body.status, 'held');
    assert.equal((await f.request('/api/grade', payload, other)).status, 403);
    const wrongOwnerRetry = {...payload, userId:'synthetic-swt-other', retryId:assessmentId, requestId:randomUUID()};
    assert.equal((await f.request('/api/grade', wrongOwnerRetry, other)).status, 409);
    assert.equal((await f.request(route)).status, 401);
    assert.equal((await f.request(route+'/'+assessmentId, undefined, other)).status, 404);
    assert.deepEqual((await f.request(route, undefined, other)).body.assessments, []);
    const {data} = (await f.request('/api/sync/'+username, undefined, owner)).body;
    assert.equal(data?.history?.[payload.passageId]?.length || 0, 0);
    assert.equal(data?.scores?.[payload.passageId], undefined);
  });
  await t.test('After a full process restart the student can find the original response without a receipt', async t => {
    const f = await fixture(t, {databaseUrl});
    const owner = (await f.request('/api/auth/login', {username, password})).body.token;
    assert.ok(owner);
    const list = await f.request(route, undefined, owner);
    assert.equal(list.status, 200);
    assert.equal(list.body.assessments.length, 1);
    const [row] = list.body.assessments;
    assert.equal(row.assessmentId, assessmentId);
    assert.equal(row.passageId, payload.passageId);
    assert.equal(row.text, text);
    assert.deepEqual(row.preview,preview);
    assert.equal(row.status, 'held');
    // Simulate a client without crypto.randomUUID. It must still use the queue.
    const replay = await f.request('/api/grade', {...payload, requestId:undefined}, owner);
    assert.equal(replay.status, 422);
    assert.equal(replay.body.assessmentId, assessmentId);
    const {rows} = await pool.query('SELECT attempts FROM '+schema+'.swt_practice_jobs');
    assert.deepEqual(rows, [{attempts:1}]);
  });
});

test('SWT concurrent PostgreSQL submissions and workers produce one result and one history record', {timeout:30000}, async t => {
  const {first,pool} = await database(t);
  await first.query(`CREATE TABLE user_data(username text PRIMARY KEY,data jsonb,updated_at timestamptz);
    CREATE TABLE global_stats(id int,total_attempts int);
    INSERT INTO global_stats VALUES(1,0);` + jobs.schema);
  const result = { raw_score:6, overall_score:61, item_score_90:61, trait_scores:{content:2,grammar:1,form:1,vocabulary:2} };
  const payload = {type:'swt', passageId:2, text:'Synthetic summary for concurrent submissions.', prompt:'Fixture passage.', version:'v1'};
  let calls=0;
  const grade=async () => { calls++; return result; };
  const workers = [first,pool(),pool()].map(db=>jobs.create(db,grade,()=>true));
  const submissions = await Promise.all(workers.map(worker=>worker.submit('alice',randomUUID(),payload)));
  const [receipt] = submissions;
  assert.ok(receipt.id);
  assert.ok(submissions.every(job=>job.id===receipt.id));
  assert.equal(await workers[0].status('bob',receipt.id), undefined);

  // A locked job cannot be picked up by another connection.
  const lock=await first.connect();
  try {
    await lock.query('BEGIN');
    await lock.query('SELECT id FROM swt_practice_jobs WHERE id=$1 FOR UPDATE',[receipt.id]);
    assert.equal(await workers[1].run(), false);
  } finally {
    await lock.query('ROLLBACK');
    lock.release();
  }
  const runs = await Promise.all(workers.map(worker=>worker.run()));
  assert.equal(runs.filter(Boolean).length,1);
  const replay = await workers[1].submit('alice',randomUUID(),payload);
  assert.equal(replay.id,receipt.id);
  assert.equal(replay.result.overall_score,61);
  assert.deepEqual(replay.result.trait_scores,result.trait_scores);
  assert.equal(await workers[2].run(),false);
  assert.equal(calls,1);
  assert.deepEqual(await workers[0].outstanding('alice'),[]);
  const {rows:[profile]}=await first.query("SELECT data FROM user_data WHERE username='alice'");
  assert.equal(profile.data.history[2].length,1);
  assert.equal(profile.data.history[2][0].assessmentId,receipt.id);
  assert.equal((await first.query('SELECT total_attempts FROM global_stats')).rows[0].total_attempts,1);
});

test('SWT PostgreSQL checkpoint resumes after a profile write rolls back without a second provider call', {timeout:30000}, async t => {
  const {first,pool} = await database(t);
  await first.query(`CREATE TABLE user_data(username text PRIMARY KEY,data jsonb,updated_at timestamptz);
    CREATE TABLE global_stats(id int,total_attempts int, CONSTRAINT test_outage CHECK (total_attempts=0));
    INSERT INTO global_stats VALUES(1,0);` + jobs.schema);
  let calls=0;
  const grade=async () => {
    calls++;
    return {raw_score:6,overall_score:61,item_score_90:61,trait_scores:{content:2,grammar:1,form:1,vocabulary:2}};
  };
  const worker = jobs.create(first,grade,()=>true);
  const job = await worker.submit('alice',randomUUID(),{type:'swt',passageId:3,text:'Save my answer even during a temporary database failure.',prompt:'Fixture passage.',version:'v1'});
  assert.equal(await worker.run(),true);
  assert.equal((await first.query('SELECT * FROM user_data')).rowCount,0);
  assert.equal((await worker.status('alice',job.id)).reason,'saving');
  assert.equal((await worker.outstanding('alice'))[0].status,'recovering');
  await first.query('ALTER TABLE global_stats DROP CONSTRAINT test_outage');
  await first.query('UPDATE swt_practice_jobs SET due=now() WHERE id=$1',[job.id]);
  const replacement = jobs.create(pool(),grade,()=>true);
  assert.equal(await replacement.run(),true);
  assert.equal(calls,1);
  assert.equal((await replacement.status('alice',job.id)).result.item_score_90,61);
  assert.equal((await first.query("SELECT data FROM user_data WHERE username='alice'")).rows[0].data.history[3].length,1);
  assert.equal((await first.query('SELECT total_attempts FROM global_stats')).rows[0].total_attempts,1);
});

test('SWT explicit retry publishes a saved checkpoint through the live portal and replays the exact result', {timeout:45000}, async t => {
  const base = testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL);
  const schema = 'swt_checkpoint_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({connectionString:base});
  await pool.query('CREATE SCHEMA '+schema);
  const connection = new URL(base);
  connection.searchParams.set('options','-c search_path='+schema);
  const f = await fixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{
    try { await pool.query('DROP SCHEMA '+schema+' CASCADE'); }
    finally { await pool.end(); }
  }});
  const username = 'synthetic-swt-retry';
  const token = (await f.request('/api/test/seed-account',{username,password:'Synthetic-pass-123',email:'retry@example.test'})).body.token;
  assert.ok(token);
  const passageId = 910108;
  const source = await readSource(f);
  const payload = {type:'swt',passageId,prompt:source.text,text:'The survey measured the extent of independent work.',userId:username,requestId:randomUUID(),swtRecovery:true};
  const initial = await f.request('/api/grade',payload,token);
  assert.equal(initial.status,202);
  const id = initial.body.assessmentId;
  const route = '/api/swt-assessments';
  const read = () => f.request(route+'/'+id,undefined,token);
  await until(async()=>(await read()).status===422,'Initial assessment did not reach a hold');
  const [original] = (await f.request(route,undefined,token)).body.assessments;
  assert.equal(original.passageId,passageId);

  // Simulate exhausted connection retries. No external provider is configured.
  const table = schema+'.swt_practice_jobs';
  await pool.query("UPDATE "+table+" SET reason='transport' WHERE id=$1",[id]);
  assert.equal((await read()).body.retryable,true);
  const retry = {...payload,requestId:randomUUID(),retryId:id};
  const accepted = await f.request('/api/grade',retry,token);
  assert.equal(accepted.status,202);
  assert.equal(accepted.body.assessmentId,id);
  // Wait for the provider-free worker to release its lease before seeding a
  // known verified checkpoint. Only the real server can publish that receipt.
  await until(async()=>(await read()).status===422,'Retry did not finish');
  const checkpoint = {raw_score:6,overall_score:61,item_score_90:61,trait_scores:{content:2,form:1,grammar:1,vocabulary:2},
    practiceStandard:{status:'ready',display:61},score_provisional:false,ai_feedback_degraded:false};
  const staged = await pool.query("UPDATE "+table+" SET checkpoint=$2, reason='saving', due=now() WHERE id=$1 AND lease IS NULL AND result IS NULL AND due IS NULL",[id,checkpoint]);
  assert.equal(staged.rowCount,1);
  await until(async()=>(await read()).status===200,'Saved assessment was not published');
  const expected = {...checkpoint,saved:true,saved_at:original.createdAt,assessmentId:id};
  assert.deepEqual((await read()).body,expected);
  assert.deepEqual((await f.request('/api/grade',retry,token)).body,expected);
  assert.deepEqual((await f.request('/api/grade',{...payload,requestId:randomUUID()},token)).body,expected);
  assert.deepEqual((await f.request(route,undefined,token)).body.assessments,[]);
  const {data} = (await f.request('/api/sync/'+username,undefined,token)).body;
  assert.equal(data.history[passageId].length,1);
  const [entry] = data.history[passageId];
  assert.equal(entry.text,payload.text);
  assert.equal(entry.timestamp,expected.saved_at);
  assert.equal(entry.assessmentId,id);
  assert.deepEqual(entry.trait_scores,checkpoint.trait_scores);
  assert.equal(data.scores[passageId].overall_score,61);
  assert.equal(data.scores[passageId].__timestamp,expected.saved_at);
  assert.deepEqual(data.stats,{totalAttempts:1,averageScore:61});
});
