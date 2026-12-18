'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {retryDelay,create,schema}=require('../swt-practice-jobs');

test('SWT retry budget respects throttling and excludes billing, authentication and scoring disputes',()=>{
  assert.equal(retryDelay({status:429,retryAfterMs:75000},1),75000);
  assert.equal(retryDelay({status:429,providerCode:'insufficient_quota'},1),null);
  for(const status of [400,401,403,422]) assert.equal(retryDelay({status},1),null);
  assert.equal(retryDelay(Error('Unverified SWT practice assessment'),1),null);
  assert.equal(retryDelay({status:503},2),120000);
  assert.equal(retryDelay({code:'MOCK_CONTENT_CONNECTION',uncertain:true},4),null);
});

// Optional embedded PostgreSQL for local integration runs. No production connection.
test('SWT jobs survive restarts, isolate owners and commit one unchanged result',async t=>{
  let PGlite;
  try { ({PGlite}=require('@electric-sql/pglite')); }
  catch(e) { if(e.code!=='MODULE_NOT_FOUND')throw e; return t.skip('requires @electric-sql/pglite'); }
  const db=new PGlite();
  t.after(()=>db.close());
  const pool={query:db.query.bind(db),connect:async()=>({...pool,release(){}})};
  await db.exec(`CREATE TABLE accounts(username text primary key);
    INSERT INTO accounts VALUES ('a'),('b');
    CREATE TABLE user_data(username text primary key,data jsonb,updated_at timestamptz);
    CREATE TABLE global_stats(id int,total_attempts int);
    INSERT INTO global_stats VALUES (1,0);`+schema);
  const payload={passageId:2,text:'test response',version:'test'};
  const req=randomUUID();
  const first=create(pool,async()=>{throw Object.assign(Error(),{code:'MOCK_CONTENT_CONNECTION',uncertain:true});},()=>true);
  const job=await first.submit('a',req,payload);
  assert.equal((await first.submit('a',randomUUID(),payload)).id,job.id);
  assert.equal(await first.submit('a',req,{...payload,text:'changed'}),null);
  assert.equal(await first.status('b',job.id),undefined);
  await first.run();
  assert.equal((await first.status('a',job.id)).reason,'MOCK_CONTENT_CONNECTION');
  assert.equal(await first.run(),false);
  assert.equal((await db.query('SELECT * FROM user_data')).rows.length,0);
  await db.exec("UPDATE swt_practice_jobs SET due=now()");
  const result={raw_score:6,trait_scores:{content:2,form:1,grammar:1,vocabulary:2},overall_score:61,item_score_90:61};
  const second=create(pool,async()=>result,()=>true);
  await second.run();
  const saved=await second.submit('a',req,payload);
  assert.equal(saved.id,job.id);
  assert.deepEqual(saved.result,{...result,saved:true,saved_at:saved.result.saved_at,assessmentId:job.id});
  const profile=async()=>(await db.query('SELECT data FROM user_data')).rows[0].data;
  const previous=(await profile()).scores[2];
  const provisional=create(pool,async()=>({...result,score_provisional:true}),()=>true);
  await provisional.submit('a',randomUUID(),payload);
  await provisional.run();
  assert.deepEqual((await profile()).scores[2],previous);
  assert.equal((await profile()).history[2].length,1);
  assert.equal((await db.query('SELECT total_attempts FROM global_stats')).rows[0].total_attempts,1);
  const blocked=create(pool,()=>assert.fail(),()=>false);
  const held=await blocked.submit('a',randomUUID(),payload);
  await blocked.run();
  assert.equal((await blocked.status('a',held.id)).due,null);
  // Simulate a worker losing its lease after a provider call. Only the
  // replacement may commit, even if the old worker returns successfully.
  let release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const late=create(pool,()=>new Promise(resolve=>{release=resolve;entered();}),()=>true);
  await late.submit('a',randomUUID(),{...payload,text:'lease'});
  const pending=late.run();
  await started;
  await db.exec("UPDATE swt_practice_jobs SET due=now() WHERE lease IS NOT NULL");
  await second.run();
  release({...result,raw_score:1});
  await pending;
  assert.equal((await profile()).history[2].length,2);
  assert.equal((await profile()).scores[2].raw_score,6);
  const review=create(pool,async()=>({...result,practiceStandard:{status:'review'},item_score_90:null}),()=>true);
  await review.submit('a',randomUUID(),{...payload,text:'disputed'});
  await review.run();
  assert.equal((await profile()).scores[2].__text,'lease');
  assert.equal((await profile()).history[2][0].overall_score,null);
  await db.exec("DELETE FROM accounts WHERE username='a'");
  assert.equal(await second.status('a',job.id),undefined);
});
