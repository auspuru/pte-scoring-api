'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createRecovery, input, canReplaceLease } = require('../writing-lab-recovery');
const { installWritingLab } = require('../writing-lab');
const { hash } = require('../scoring-jobs');
const { packReading } = require('../public/account-progress');
const { POLICY, createReadingMockSwtRecovery } = require('../reading-mock-swt-recovery');
const report = require('../public/writing-lab-report');

function fixture(kind='mock',type='wfd',initial=null) {
  const row={id:randomUUID(),kind,status:'submitted',questions:[{type,text:'A short dictation.'}],
    answers:['A short dictation.'],completed:[{at:1}],results:[initial]};
  let at=100;
  const store={update:async(uid,id,change)=>change(row)};
  const worker=createRecovery({store,now:()=>at,isConfirmed:(a,i)=>a.results[i]&&!report.needsReview(a.results[i],a.questions[i])});
  const args=['synthetic',row.id,0];
  return {row,worker,store,args,claim:()=>worker.claim(...args),expire(){at=row.assessmentRecovery[0].expiresAt;}};
}

test('An interrupted local sectional mark has one replacement and a stale receipt cannot replace it',async()=>{
  for(const type of ['wfd','hcs']){
    const f=fixture('mock',type);
    const original=await f.claim();
    assert.equal(await f.claim(),undefined);
    f.expire();
    const replacement=await f.claim();
    assert.equal(replacement.replacedLease,original.lease);
    await assert.rejects(f.worker.save(...f.args,original,{total:0,maximum:3}));
    f.expire();
    assert.equal(await f.claim(),undefined);
  }
});

test('Reading can reclaim interrupted preparation only on identical evidence and never after provider dispatch',async()=>{
  const f=fixture('reading-swt','swt',{total:4,maximum:9,score_provisional:true});
  const first=await f.claim();
  f.expire();
  const {row}=f, at=row.assessmentRecovery[0].expiresAt;
  assert.equal(canReplaceLease(row,0,at),true);
  assert.ok(!canReplaceLease({...row,results:[{total:8,maximum:9}]},0,at));
  assert.ok(!canReplaceLease({...row,answers:['Changed']},0,at));
  assert.equal((await f.claim()).replacedLease,first.lease);
  const started=fixture('reading-swt','swt');
  const receipt=await started.claim();
  await started.worker.dispatchReading(...started.args,receipt);
  started.expire();
  assert.equal(await started.claim(),undefined);
  assert.equal(started.row.assessmentRecovery[0].status,'held');
  assert.equal(await started.claim(),undefined);
});

test('Storage retries use the same completed response even if the first write already committed',async()=>{
  const f=fixture();
  const old=input(f.row,0);
  f.row.answers[0]='Changed';
  await assert.rejects(f.worker.claim(...f.args,old));
  const receipt=await f.claim();
  let tries=0;
  f.store.update=async(uid,id,change)=>{
    tries++;
    if(tries===1)throw Error('database busy');
    const saved=change(f.row);
    if(tries===2)throw Error('acknowledgement lost');
    return saved;
  };
  const result={total:2,maximum:3};
  await f.worker.save(...f.args,receipt,result);
  assert.equal(tries,3);
  assert.equal(f.row.assessmentRecovery[0].status,'complete');
  assert.deepEqual(f.row.results[0],result);
  await f.worker.save(...f.args,receipt,{total:1,maximum:3});
  assert.deepEqual(f.row.results[0],result);
});

test('Reading sync wakes the same pending response and ignores changed or already scored answers',async()=>{
  const questions=[1,2].map(id=>({uid:'mixed:swt:'+id,passageId:id,type:'swt',passage:'Passage '+id}));
  const session={id:'reading-synthetic',completionPolicy:POLICY,done:true,index:1,questions,
    answers:{'mixed:swt:1':['A submitted summary of the passage.']},times:{},finishedAt:1000};
  let saved;
  const store={get:async()=>saved,update:async(owner,id,change)=>saved=change(null)};
  const calls=[];
  const api=createReadingMockSwtRecovery({store,now:()=>1000,getPassage:async id=>({id,text:'Passage '+id}),
    assessSubmitted:(owner,a)=>calls.push([owner,a.id])});
  const sync=()=>api.enqueue('synthetic',packReading({session}));
  await sync();
  await sync();
  assert.deepEqual(calls,[['synthetic',saved.id],['synthetic',saved.id]]);
  const original=session.answers['mixed:swt:1'][0];
  session.answers['mixed:swt:1'][0]='Different summary.';
  await sync();
  session.answers['mixed:swt:1'][0]=original;
  saved.results[0]={total:8,maximum:9};
  await sync();
  assert.equal(calls.length,2);
});

test('Sectional Writing resumes pre-dispatch work and retries publication without repeating the examiner',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'writing-examiner-recovery-'));
  let calls=0, publishing=false;
  const lab=installWritingLab(express(),{directory,verifyToken:()=>null,getAccount:async()=>({}),
    evaluateWritingV12:async a=>{
      calls++;
      assert.equal(a.writingV12Claim.replaceOnExpiry,false);
      publishing=true;
      return {version:'1.3',score90:77,items:[{index:0,quality90:78}]};
    }});
  t.after(async()=>{await lab.stop();await rm(directory,{recursive:true,force:true});});
  const original=lab.store.update;
  const seed=async variant=>{
    const a={id:randomUUID(),kind:'mock',module:'writing',testId:'synthetic-writing',status:'submitted',
      startedAt:Date.now(),finishedAt:Date.now(),questions:[{type:'swt',id:'q1',text:'Original passage.'}],
      answers:['Original response.'],completed:[{at:10}],results:[{total:7,maximum:9}],
      writingVersion:'1.3',writingV12Enabled:true};
    a.writingV12Claim={token:randomUUID(),expiresAt:Date.now()-1000,replaceOnExpiry:true,
      input:hash([a.id,a.testId,a.finishedAt,a.writingVersion,a.questions,a.answers,a.completed,a.results])};
    if(variant==='dispatched')a.writingV12Claim.dispatched=true;
    if(variant==='stale')a.answers[0]='Changed response.';
    if(variant==='legacy')delete a.writingV12Claim.replaceOnExpiry;
    if(variant==='held')a.writingV12Fallback=true;
    await original('synthetic',a.id,()=>a);
    return a.id;
  };
  const id=await seed('interrupted');
  const untouched=await Promise.all(['stale','dispatched','legacy','held'].map(seed));
  let writes=0;
  lab.store.update=async(uid,key,change)=>{
    if(key===id&&publishing&&++writes===1)throw Error('transient write failure');
    return original(uid,key,change);
  };
  for(let i=0;i<2;i++){await lab.recover();await lab.waitForJobs();}
  const scored=await lab.store.get('synthetic',id);
  assert.equal(calls,1);
  assert.equal(writes,2);
  assert.equal(scored.writingV12.score90,77);
  assert.deepEqual(scored.results,[{total:7,maximum:9}]);
  for(const key of untouched)assert.equal((await lab.store.get('synthetic',key)).writingV12,undefined);
});
