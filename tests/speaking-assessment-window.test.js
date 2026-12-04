'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {WINDOW_MS,createWindow}=require('../speaking-assessment-window');
const {createJobs,stage}=require('../scoring-jobs');

test('all question stages draw from one claim deadline',async()=>{
  let now=1000;
  const window=createWindow({now:()=>now});
  assert.equal(await window.run(()=>window.remaining()),WINDOW_MS);
  now+=420000;
  assert.equal(await window.run(()=>window.remaining()),180000);
  now+=179999;
  assert.equal(window.remaining(),1);
  now++;
  let sent=false;
  await assert.rejects(window.run(()=>{sent=true;},{provider:true}),{code:'assessment_deadline',uncertain:false});
  assert.equal(sent,false);
});

test('a timed-out dispatched stage requires provider reconciliation',async()=>{
  const window=createWindow({limitMs:10});
  await assert.rejects(window.run(()=>new Promise(()=>{}),{provider:true}),{code:'assessment_deadline',uncertain:true});
});

test('competing claims and a restart preserve the in-flight provider receipt',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-window-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  let time=1000;
  const options={directory,table:'speaking_answer_jobs',now:()=>time};
  const first=createJobs(options),second=createJobs(options);
  await first.enqueue({id:'question',owner:'synthetic',groupId:'mock',inputHash:'frozen',data:{stages:{}}});
  const claimed=(await Promise.all([first.claim(),second.claim()])).filter(Boolean);
  assert.equal(claimed.length,1);
  const row=claimed[0];
  const data={stages:{azure:{status:'calling',attempts:1}}};
  time+=1000;
  await first.save(row,data);
  await first.heartbeat(row);
  assert.equal((await first.get('synthetic','question')).lease_until,row.lease_until);
  assert.equal(await second.claim(),null);

  time=row.lease_until+1;
  const recovered=await second.claim();
  await assert.rejects(first.save(row,data),/lease lost/i);
  const context={data:recovered.data,save:change=>{change(recovered.data);return second.save(recovered,recovered.data);}};
  await stage(context,'azure',()=>assert.fail('A provider request was duplicated'));
  assert.equal(recovered.data.stages.azure.failure,'uncertain_provider_outcome');
});

test('confirmed transient provider failures back off and preserve companion marks',async()=>{
  let time=1000,calls=0;
  const data={stages:{},patch:{pronunciation:{score:4}}};
  const ctx={data,async save(change){change(data);}};
  const run=()=>stage(ctx,'azure',async()=>{
    calls++;
    if(calls===1)throw Object.assign(Error('Busy'),{status:503});
    return {score:3};
  },{now:()=>time,accept:(state,mark)=>{state.patch.fluency=mark;}});
  await run();
  assert.equal(data.stages.azure.status,'retry_wait');
  await run();
  assert.equal(calls,1);
  time=data.stages.azure.nextAt;
  await run();
  assert.equal(data.stages.azure.status,'ready');
  assert.deepEqual(data.patch,{pronunciation:{score:4},fluency:{score:3}});
});
