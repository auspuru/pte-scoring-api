'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {retryDelay,create,schema,respond}=require('../swt-practice-jobs');

test('SWT retry budget respects throttling and excludes billing, authentication and scoring disputes',()=>{
  assert.equal(retryDelay({status:429,retryAfterMs:75000},1),75000);
  assert.equal(retryDelay({status:429,providerCode:'insufficient_quota'},1),null);
  for(const status of [400,401,403,422]) assert.equal(retryDelay({status},1),null);
  assert.equal(retryDelay(Error('Unverified SWT practice assessment'),1),null);
  assert.equal(retryDelay({status:503},2),3000);
  assert.equal(retryDelay({name:'TimeoutError'},1),1000);
  assert.equal(retryDelay({name:'AbortError'},1),1000);
  assert.equal(retryDelay({cause:{code:'UND_ERR_SOCKET'}},1),1000);
  assert.equal(retryDelay({status:408},3),8000);
  assert.equal(retryDelay({code:'MOCK_CONTENT_CONNECTION',uncertain:true},4),null);
});

const preview={estimate90:73,raw:7.5,traits:{content:3,form:1,grammar:1.5,vocabulary:2}};
test('SWT receipts suppress interim scores, even for old rows',()=>{
  const receipt=value=>respond({set(){},status(){return this;},json(x){return x;}},{id:randomUUID(),due:new Date(),preview:value});
  const read=receipt({...preview,providerText:'private',traits:{...preview.traits,other:1}});
  assert.deepEqual(read.preview,undefined);
  for(const estimate90 of [0,91,10.5,NaN,'42']) assert.equal(receipt({...preview,estimate90}).preview,undefined);
  for(const raw of [-1,10,NaN,Infinity,'9']) assert.equal(receipt({...preview,raw}).preview,undefined);
  for(const [key,max] of Object.entries({content:4,form:1,grammar:2,vocabulary:2})){
    for(const value of [undefined,-0.1,NaN,Infinity,'1',max+0.1]) {
      assert.equal(receipt({...preview,traits:{...preview.traits,[key]:value}}).preview,undefined);
    }
  }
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
  const hash='b'.repeat(64);
  const payload={passageId:2,text:'test response',version:'policy:model:'+hash+':sample'};
  const response=row=>{
    let status;
    const data=respond({set(){},status(s){status=s;return this;},json(value){return value;}},row);
    return {status,data};
  };
  const req=randomUUID();
  const first=create(pool,async()=>{throw Object.assign(Error(),{code:'MOCK_CONTENT_CONNECTION',uncertain:true});},()=>true);
  const job=await first.submit('a',req,{...payload,preview:{...preview,estimate90:90}});
  assert.equal(response(job).data.preview,undefined);
  assert.deepEqual(job.payload,payload);
  const initial=await first.submit('a',randomUUID(),payload,{preview:{...preview,providerText:'private'}});
  assert.equal(initial.id,job.id);
  assert.equal(response(initial).status,202);
  assert.deepEqual(response(initial).data.preview,undefined);
  const replayed=await first.submit('a',randomUUID(),payload,{preview:{...preview,estimate90:1}});
  assert.equal(replayed.id,job.id);
  assert.deepEqual(replayed.preview,undefined);
  assert.equal(await first.submit('a',req,{...payload,text:'changed'}),null);
  assert.equal(await first.status('b',job.id),undefined);
  await first.run();
  assert.equal((await first.status('a',job.id)).reason,'transport');
  assert.deepEqual(await first.outstanding('b'),[]);
  const [recovering]=await first.outstanding('a');
  assert.equal(recovering.status,'recovering');
  assert.deepEqual(recovering.preview,undefined);
  assert.deepEqual(response(await first.status('a',job.id)).data.preview,undefined);
  assert.equal(recovering.passageHash,hash);
  assert.equal(recovering.text,payload.text);
  assert.equal(await first.run(),false);
  assert.equal((await db.query('SELECT * FROM user_data')).rows.length,0);
  await db.exec("UPDATE swt_practice_jobs SET due=now()");
  const result={raw_score:6,trait_scores:{content:2,form:1,grammar:1,vocabulary:2},overall_score:61,item_score_90:61};
  const second=create(pool,async()=>({...result,preview}),()=>true);
  await second.run();
  const saved=await second.submit('a',req,payload,{preview});
  assert.equal(saved.preview,undefined);
  assert.equal(response(saved).data.preview,undefined);
  assert.equal(saved.id,job.id);
  assert.deepEqual(saved.result,{...result,saved:true,saved_at:saved.result.saved_at,assessmentId:job.id});
  const profile=async()=>(await db.query('SELECT data FROM user_data')).rows[0].data;
  assert.equal(saved.result.saved_at,job.created_at.toISOString());
  assert.equal((await second.submit('a',randomUUID(),payload)).id,job.id);
  assert.deepEqual(await second.outstanding('a'),[]);
  const previous=(await profile()).scores[2];
  assert.equal(previous.preview,undefined);
  assert.equal((await profile()).history[2][0].preview,undefined);
  const provisional=create(pool,async()=>({...result,score_provisional:true}),()=>true);
  const unverified={...payload,text:'unverified'};
  const heldReview=await provisional.submit('a',randomUUID(),unverified,{preview});
  await provisional.run();
  assert.deepEqual((await profile()).scores[2],previous);
  const heldResponse=response(await provisional.status('a',heldReview.id));
  assert.equal(heldResponse.status,422);
  assert.deepEqual(heldResponse.data.preview,undefined);
  assert.deepEqual((await second.outstanding('a'))[0].preview,undefined);
  assert.equal(heldResponse.data.status,'held');
  assert.equal(heldResponse.data.reason,'review');
  assert.equal(heldResponse.data.retryable,true);
  assert.equal(heldResponse.data.assessmentId,heldReview.id);
  await second.submit('a',randomUUID(),unverified,{retryId:heldReview.id});
  assert.equal(await provisional.run(),true);
  assert.equal(await second.run(),false);
  assert.equal((await profile()).history[2].length,1);
  assert.equal((await db.query('SELECT total_attempts FROM global_stats')).rows[0].total_attempts,1);
  const blocked=create(pool,()=>assert.fail(),()=>false);
  const held=await blocked.submit('a',randomUUID(),{...payload,text:'blocked'},{preview:{...preview,raw:13}});
  assert.equal(held.preview,undefined);
  await blocked.run();
  assert.equal((await blocked.status('a',held.id)).due,null);
  // A lost lease after dispatch requires owner confirmation. No worker
  // automatically repeats an uncertain call or commits a stale response.
  let release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const late=create(pool,()=>new Promise(resolve=>{release=resolve;entered();}),()=>true);
  const leasePayload={...payload,text:'lease'};
  const active=await late.submit('a',randomUUID(),leasePayload);
  const pending=late.run();
  await started;
  await db.exec("UPDATE swt_practice_jobs SET due=now() WHERE lease IS NOT NULL");
  await second.run();
  assert.equal((await second.status('a',active.id)).reason,'interrupted');
  assert.equal((await profile()).history[2].length,1);
  assert.equal(await second.submit('b',randomUUID(),leasePayload,{retryId:active.id}),null);
  assert.equal(await second.submit('a',randomUUID(),payload,{retryId:active.id}),null);
  await second.submit('a',randomUUID(),leasePayload,{retryId:active.id});
  await second.run();
  release({...result,raw_score:1});
  await pending;
  assert.equal((await profile()).history[2].length,2);
  assert.equal((await profile()).scores[2].raw_score,6);
  const review=create(pool,async()=>({...result,practiceStandard:{status:'review'},item_score_90:null}),()=>true);
  await review.submit('a',randomUUID(),{...payload,text:'disputed'});
  await review.run();
  assert.equal((await profile()).scores[2].__text,'lease');
  const reused=await second.submit('a',randomUUID(),{...payload,text:'disputed'});
  assert.equal(reused.result,null);
  assert.equal(response(reused).data.retryable,true);
  assert.equal(await second.run(),false);

  await second.submit('a',randomUUID(),reused.payload,{retryId:reused.id});
  assert.equal(await second.run(),true);
  assert.equal((await second.status('a',reused.id)).result.item_score_90,61);
  const unavailable={...payload,text:'temporary failure'};
  const original=await first.submit('a',randomUUID(),unavailable);
  async function exhaust(){
    for(let i=0;i<4;i++){
      await db.query("UPDATE swt_practice_jobs SET due=now() WHERE id=$1 AND due IS NOT NULL",[original.id]);
      assert.equal(await first.run(),true);
    }
    const held=response(await first.status('a',original.id));
    assert.equal(held.data.retryable,true);
    assert.equal(held.data.reason,'transport');
  }
  await exhaust();
  const manual=randomUUID();
  await Promise.all([manual,randomUUID()].map(requestId=>first.submit('a',requestId,unavailable,{retryId:original.id})));
  await exhaust();
  const replay=await first.submit('a',manual,unavailable,{retryId:original.id});
  assert.equal(replay.due,null);

  // The grade checkpoint survives a failed profile write, and a new process
  // completes the receipt without making another provider request.
  let calls=0;
  const brokenPool={...pool,connect:async()=>({...pool,release(){},query(sql,args){
    if(sql.includes('UPDATE global_stats')) throw Error('database interrupted');
    return db.query(sql,args);
  }})};
  const checkpoint=create(brokenPool,async()=>{calls++;return result;},()=>true);
  const pendingSave=await checkpoint.submit('a',randomUUID(),{...payload,text:'save failure'});
  await checkpoint.run();
  assert.equal((await checkpoint.status('a',pendingSave.id)).reason,'saving');
  assert.equal((await profile()).history[2].length,3);
  await db.query("UPDATE swt_practice_jobs SET due=now() WHERE id=$1",[pendingSave.id]);
  const resumed=create(pool,async()=>{calls++;return result;},()=>true);
  await resumed.run();
  assert.equal(calls,1);
  assert.equal((await resumed.status('a',pendingSave.id)).result.raw_score,6);
  assert.equal((await profile()).history[2].length,4);

  // Older deployments used a different fingerprint and allowed duplicates.
  const legacy={...payload,text:'legacy grade'};
  for(let i=0;i<2;i++) await db.query(`INSERT INTO swt_practice_jobs(id,owner_id,request_id,fingerprint,payload,due,result)
    VALUES ($1,'a',$2,'legacy',$3,NULL,$4)`,[randomUUID(),randomUUID(),legacy,result]);
  await db.query(`INSERT INTO swt_practice_jobs(id,owner_id,request_id,fingerprint,payload,due,reason)
    VALUES ($1,'a',$2,'legacy',$3,NULL,'provider'),($4,'a',$5,'removed',$6,NULL,'409')`,
    [randomUUID(),randomUUID(),legacy,randomUUID(),randomUUID(),{...legacy,text:'removed'}]);
  await db.exec(schema);
  const pendingRows=await resumed.outstanding('a');
  assert.equal(pendingRows.some(r=>r.text===legacy.text),false);
  assert.equal(pendingRows.find(r=>r.text==='removed').reason,'source');
  assert.equal(pendingRows.find(r=>r.text==='removed').retryable,false);
  assert.deepEqual((await resumed.submit('a',randomUUID(),legacy)).result,result);
  assert.equal(await resumed.run(),false);
  // Simulate a 50s provider timeout plus backoff without sleeping.
  const slow=await first.submit('a',randomUUID(),{...payload,text:'slow provider'});
  await first.run();
  await db.query("UPDATE swt_practice_jobs SET created_at=now()-interval '52 seconds', due=now() WHERE id=$1",[slow.id]);
  let retryBudget;
  const recovered=create(pool,async(input,budget)=>{retryBudget=budget;return result;},()=>true);
  await recovered.run();
  assert.equal(retryBudget,124000, 'retry must outlast the original provider deadline');
  assert.equal((await recovered.status('a',slow.id)).result.item_score_90,61);
  // A stale job can be retried deliberately, without changing its history time.
  const stale=await first.submit('a',randomUUID(),{...payload,text:'slow queue'});
  await db.query("UPDATE swt_practice_jobs SET created_at=now()-interval '2 minutes' WHERE id=$1",[stale.id]);
  let budgets=[];
  const timed=create(pool,async(input,budget)=>{budgets.push(budget);return result;},()=>true);
  await timed.run();
  assert.deepEqual(budgets,[]);
  assert.equal(response(await timed.status('a',stale.id)).data.retryable,true);
  await timed.submit('a',randomUUID(),stale.payload,{retryId:stale.id});
  await timed.run();
  assert.ok(budgets.length===1 && budgets[0]>0 && budgets[0]<=120000);
  const count=async()=> (await db.query('SELECT total_attempts FROM global_stats')).rows[0].total_attempts;
  const before=await count();
  const legacyReview={practiceStandard:{status:'review'},item_score_90:null,overall_score:null};
  await db.query('UPDATE swt_practice_jobs SET result=$2 WHERE id=$1',[stale.id,legacyReview]);
  const regraded=await timed.submit('a',randomUUID(),stale.payload);
  assert.equal(regraded.id,stale.id);
  assert.equal(regraded.result,null);
  await timed.run();
  assert.equal((await timed.status('a',stale.id)).result.item_score_90,61);
  assert.equal(await count(),before);
  await db.exec("DELETE FROM accounts WHERE username='a'");
  assert.equal(await second.status('a',job.id),undefined);
});
