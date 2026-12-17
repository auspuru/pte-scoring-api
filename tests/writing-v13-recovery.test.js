'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const production=require('../writing-v13-recovery');
// Exercise the same pinned worker with synthetic identities in an isolated module.
const file=require.resolve('../writing-v13-recovery');
const source=require('node:fs').readFileSync(file,'utf8');
function run(f){
  const hash=require('node:crypto').createHash('sha256').update(f.uid+':'+f.id).digest('hex');
  const mod={exports:{}};
  require('node:vm').compileFunction(source.replace(/const target='[a-f0-9]{64}'/,"const target='"+hash+"'"),['module','require'])(mod,require('node:module').createRequire(file));
  return mod.exports.run(f);
}
const {predictionMocks,present}=require('../writing-lab');
const {maximumFor}=require('../public/writing-lab-report');
const {randomUUID}=require('node:crypto');
function fixture(){
  const {id:testId,title,questions}=structuredClone(predictionMocks[4]);
  const id=randomUUID(),uid='fixture';
  let row={id,testId,title,questions,status:'submitted',kind:'mock',module:'writing',
    finishedAt:Date.parse('2026-12-17T05:36:20Z'),writingVersion:'1.3',writingV12Enabled:true,
    writingV12Fallback:true,answers:questions.map(()=>''),results:questions.map(q=>({total:0,maximum:maximumFor(q),gated:true}))};
  const store={async update(u,i,fn){assert.equal(u,uid);assert.equal(i,id);row=fn(structuredClone(row));return structuredClone(row);},async get(){return row;}};
  const valid={version:'1.3',score90:10,items:questions.map((_,index)=>({index,quality90:0}))};
  return {store,uid,id,project:present,valid};
}
test('a competing scanner and restart share one claim and retain all marks',async()=>{
 const f=fixture(),before=structuredClone(await f.store.get());
 assert.equal(production.matches(f.uid,f.id),false);
 assert.equal(await production.run(f),'held');
 let calls=0;
 f.examiner=async a=>{calls++;assert.ok(!a.writingV12Fallback);return f.valid;};
 assert.deepEqual(await Promise.all([run(f),run(f)]),['published','held']);
 await run(f);assert.equal(calls,1);
 const after=await f.store.get();
 for(const key of ['questions','answers','results'])assert.deepEqual(after[key],before[key]);
 assert.equal(present(after).verificationRecovery,undefined);
});
test('reject stale input, failed verification, malformed items, wrong paper and active claims',async()=>{
 for(const mode of ['changed','failed','partial','paper','active','confirmed','date']){
  const f=fixture(),row=await f.store.get();
  if(mode==='paper')row.questions[0].text+='!';
  if(mode==='active')row.writingV12Claim={expiresAt:Date.now()+60000};
  if(mode==='confirmed')row.writingV12=f.valid;
  if(mode==='date')row.finishedAt=1;
  let calls=0;
  f.examiner=async()=>{
    calls++;
    if(mode==='changed')(await f.store.get()).answers[1]='changed';
    if(mode==='failed')throw Error('timeout');
    if(mode==='partial')f.valid.items.pop();
    return f.valid;
  };
  assert.equal(await run(f),'held');await run(f);
  assert.equal(calls,['changed','failed','partial'].includes(mode)?1:0);
  assert.equal((await f.store.get()).writingV12Fallback,true);
 }
});
