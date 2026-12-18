'use strict';
const test=require('node:test'),{randomUUID}=require('node:crypto'),{Pool}=require('pg'),{testDatabaseUrl}=require('./helpers/full-mock-systems'),{fixture}=require('./helpers/auth-server'),{acceptance}=require('./helpers/auth-acceptance-cases');
test('PostgreSQL admin scoring diagnostics show every question on an older Speaking Mock',{timeout:30000},async t=>{
 const assert=require('node:assert/strict'),{hash}=require('../scoring-jobs');
 const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL),schema='speaking_diagnostics_'+randomUUID().replaceAll('-','');
 const pool=new Pool({connectionString:base});await pool.query('CREATE SCHEMA '+schema);
 const connection=new URL(base);connection.searchParams.set('options','-c search_path='+schema);
 const portal=await fixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();}});
 const questions=require('../content/speaking-mocks').papers[0].questions;
 const index=questions.findIndex(q=>q.type==='di'),id=randomUUID(),username='older-speaking-student',recording={mime:'audio/webm',data:'b2xkLWF1ZGlv',hash:hash(Buffer.from('old-audio'))};
 const responses=questions.map(()=>({skipped:true,recording:null}));
 responses[index]={recording};
 const data={id,questions,responses,questionCount:27,status:'submitted',index:questions.length,finishedAt:10,grading:{status:'complete'},assessment:{status:'ready'}};
 await pool.query(`INSERT INTO ${schema}.accounts(username,password_hash) VALUES($1,$2)`,[username,'offline-fixture']);
 await pool.query(`INSERT INTO ${schema}.speaking_mock_attempts(id,username,data) VALUES($1,$2,$3)`,[id,username,data]);
 await pool.query(`INSERT INTO ${schema}.speaking_answer_jobs(id,owner,group_id,input_hash,data,status,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7)`,
  ['legacy-job',username,id,'legacy-input',{index,recordingHash:recording.hash,questionHash:hash(questions[index]),stages:{content:null}},'needs_attention',10]);
 const route=`/api/admin/speaking-mocks/${username}/${id}/scoring`;
 const diagnostics=await portal.request(route,undefined,null,true);
 assert.equal(diagnostics.status,200);
 assert.equal(diagnostics.body.questions.length,27);
 assert.deepEqual(diagnostics.body.questions.find(q=>q.index===index).missing,['content']);
 assert.equal(diagnostics.body.questions.find(q=>q.index===index).recording,true);
 assert.deepEqual(diagnostics.body.jobs[0].stages,{});
 assert.equal((await portal.request(route)).status,403);
 assert.equal((await portal.request(`/api/admin/speaking-mocks/different-student/${id}/scoring`,undefined,null,true)).status,404);
 const earlier={...data,submission:{version:1,state:'complete',missing:{}}};
 await pool.query(`UPDATE ${schema}.speaking_mock_attempts SET data=$2 WHERE id=$1`,[id,earlier]);
 const legacy=await portal.request(route,undefined,null,true);
 assert.equal(legacy.status,200);
 assert.equal(legacy.body.questions.length,27);
 assert.match(legacy.body.recoveryNotice,/saved scoring evidence is unavailable/);
 const recordingRoute=route.replace('/scoring','/recordings');
 const inventory=await portal.request(recordingRoute,undefined,null,true);
 assert.deepEqual(inventory.body,{owner:username,attemptId:id,recordings:[{index,number:index,type:'di'}]});
 const audio=await fetch(portal.base+recordingRoute+'/'+index,{headers:{'x-admin-key':'isolated-auth-test-admin'}});
 assert.equal(audio.status,200);
 assert.deepEqual(Buffer.from(await audio.arrayBuffer()),Buffer.from('old-audio'));
 assert.deepEqual((await pool.query(`SELECT data FROM ${schema}.speaking_mock_attempts WHERE id=$1`,[id])).rows[0].data,earlier);
});
test('PostgreSQL portal restart stays ready with a saved Speaking Mock null recording',{timeout:45000},async t=>{
 const assert=require('node:assert/strict');
 const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL);
 const schema='speaking_readiness_'+randomUUID().replaceAll('-','');
 const pool=new Pool({connectionString:base});
 await pool.query('CREATE SCHEMA '+schema);
 const connection=new URL(base);connection.searchParams.set('options','-c search_path='+schema);
 const databaseUrl=connection.toString();
 const id=randomUUID(),username='saved-speaking-student';
 const responses=[{recording:null},{recording:{hash:'saved-hash',mime:'audio/webm',data:'saved-audio'},content:{total:5}}];
 const attempt={id,status:'active',assessmentProfile:{mode:'progressive-v1',owner:username},
  questions:[{type:'intro'},{type:'intro'}],responses};
 try{
  await t.test('Seed a saved mock before restart',async t=>{
   await fixture(t,{databaseUrl});
   await pool.query(`INSERT INTO ${schema}.accounts(username,password_hash) VALUES($1,$2)`,[username,'offline-fixture']);
   await pool.query(`INSERT INTO ${schema}.speaking_mock_attempts(id,username,data) VALUES($1,$2,$3)`,[id,username,attempt]);
  });
  await t.test('Readiness and audio projection succeed after restart',async t=>{
   const f=await fixture(t,{databaseUrl});
   assert.deepEqual(await f.request('/api/ready'),{status:200,body:{ready:true,status:'ready'}});
   const readPool=new Pool({connectionString:databaseUrl});
   try{
    const store=require('../writing-lab-store').createStore(readPool,'/unused',{table:'speaking_mock_attempts'});
    const projected=await store.get(username,id,{omitMockAudio:true});
    assert.deepEqual(projected.responses,[responses[0],{recording:{hash:'saved-hash',mime:'audio/webm'},content:{total:5}}]);
    assert.deepEqual(await store.get(username,id),attempt);
   }finally{await readPool.end();}
  });
 }finally{
  await pool.query('DROP SCHEMA '+schema+' CASCADE');
  await pool.end();
 }
});
test('PostgreSQL email registration prevents concurrent duplicates and preserves legacy recovery',{timeout:30000},async t=>{
 const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL),schema='auth_emails_'+randomUUID().replaceAll('-',''),pool=new Pool({connectionString:base});await pool.query('CREATE SCHEMA '+schema);
 const connection=new URL(base);connection.searchParams.set('options','-c search_path='+schema);
 const f=await fixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();}});
 await require('./helpers/duplicate-accounts-cases').duplicateAccounts(t,f);
});
test('Both file-to-PostgreSQL account import paths retain scheduled and expired access dates',{timeout:60000},async t=>{
 const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
 for(const populated of [false,true])await t.test(populated?'Legacy account merge':'Initial JSON migration',async t=>{
  const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL),schema='auth_dates_'+randomUUID().replaceAll('-',''),pool=new Pool({connectionString:base});await pool.query('CREATE SCHEMA '+schema);
  if(populated){
   await pool.query('CREATE TABLE '+schema+'.accounts (username TEXT PRIMARY KEY,password_hash TEXT NOT NULL,secret_q TEXT,secret_a_hash TEXT,created_at TIMESTAMPTZ,last_login TIMESTAMPTZ,blocked BOOLEAN,role TEXT)');
   await pool.query('INSERT INTO '+schema+'.accounts(username,password_hash,blocked,role) VALUES($1,$2,false,$3)',['existing','synthetic-unused','user']);
  }
  const connection=new URL(base);connection.searchParams.set('options','-c search_path='+schema);
  const password='Migration-pass-123',baseAccount={passwordHash:createHash('sha256').update(password.toLowerCase()).digest('hex'),createdAt:new Date().toISOString(),blocked:false,role:'user',sessionVersion:3};
  const f=await fixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();},beforeStart:directory=>fs.writeFile(path.join(directory,'pte_data.json'),JSON.stringify({accounts:{expired:{...baseAccount,accessStartsOn:'2000-01-01',accessExpiresOn:'2000-01-02'},scheduled:{...baseAccount,accessStartsOn:'2099-01-01',accessExpiresOn:'2099-01-02'},unlimited:{...baseAccount}},users:{},global:{totalAttempts:0}}))});
  const users=(await f.request('/api/admin/users',undefined,null,true)).body;
  assert.equal((await pool.query('SELECT session_version FROM '+schema+'.accounts WHERE username=$1',['unlimited'])).rows[0].session_version,3,'JSON account imports preserve session revocations');
  assert.equal(users.find(u=>u.username==='expired').portalAccess.expiresOn,'2000-01-02');
  assert.equal(users.find(u=>u.username==='scheduled').portalAccess.startsOn,'2099-01-01');
  assert.equal((await f.request('/api/auth/login',{username:'expired',password})).body.code,'PORTAL_ACCESS_EXPIRED');
  assert.equal((await f.request('/api/auth/login',{username:'scheduled',password})).body.code,'PORTAL_ACCESS_SCHEDULED');
  assert.equal((await f.request('/api/auth/login',{username:'unlimited',password})).body.success,true);
 });
});
test('PostgreSQL real-server account, reset and private-media acceptance',{timeout:45000},async t=>{
 const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL),schema='auth_acceptance_'+randomUUID().replaceAll('-',''),pool=new Pool({connectionString:base});await pool.query('CREATE SCHEMA '+schema);
 const connection=new URL(base);connection.searchParams.set('options','-c search_path='+schema);
 const f=await fixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();}});await acceptance(t,f);
});

test('PostgreSQL SWT saves and sync retain reviewed marks without a zero or duplicate attempt',async t=>{
 const assert=require('node:assert/strict');
 const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL);
 const schema='swt_history_'+randomUUID().replaceAll('-','');
 const pool=new Pool({connectionString:base});
 await pool.query('CREATE SCHEMA '+schema);
 const connection=new URL(base);
 connection.searchParams.set('options','-c search_path='+schema);
 const f=await fixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{
  try{await pool.query('DROP SCHEMA '+schema+' CASCADE');}finally{await pool.end();}
 }});
 const username='swt-history-test';
 const registration=await f.request('/api/test/seed-account',{username,email:'swt@example.test',password:'Synthetic-pass-123'});
 const token=registration.body.token;
 assert.ok(token);
 const passageId=910108,summary='The survey measured the extent of independent work.';
 const save=async (text,scoreData)=>{
  const response=await f.request('/api/progress/'+username,{passageId,summary:text,scoreData},token);
  assert.equal(response.status,200);
  return response.body;
 };
 const confirmed=await save('Earlier response.',{overall_score:79,item_score_90:79});
 const grade={raw_score:8,overall_score:null,item_score_90:null,practice_version:'1.4',practiceStandard:{status:'review'}};
 const {timestamp,userStats}=await save(summary,grade);
 const expected={totalAttempts:2,averageScore:79};
 assert.deepEqual(userStats,expected);
 assert.ok(Number.isFinite(Date.parse(timestamp)));
 const sync=await f.request('/api/sync/'+username,{history:{[passageId]:[{...grade,text:summary,timestamp}]}},token);
 assert.equal(sync.status,200);
 assert.deepEqual(sync.body.stats,expected);
 const {data}= (await f.request('/api/sync/'+username,undefined,token)).body;
 assert.equal(data.history[passageId].length,2);
 assert.equal(data.history[passageId][0].raw_score,8);
 assert.equal(data.history[passageId][0].overall_score,null);
 assert.equal(data.scores[passageId].__timestamp,confirmed.timestamp);
 assert.equal(data.scores[passageId].item_score_90,79);
 assert.deepEqual(data.stats,expected);
});
