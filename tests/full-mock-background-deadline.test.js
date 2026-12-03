'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const { loadPaper }=require('../full-mock/paper');
const { createStore,hash }=require('../full-mock/store');
const { createEngine,stateFor }=require('../full-mock/assessment');
const { COMPLETION_POLICY }=require('../full-mock/aggregation');
const { createAdapters,result,maxima }=require('../full-mock/adapters');
const session=require('../full-mock/session');
const { confirmedRateLimitBaseline,savedFullMockReceiptBaseline }=require('./helpers/sst-coaching-baseline');

for (const [name,fail,priorSnapshot] of [
  ['Slow native review results reach the verified Full Mock report',false],
  ['A real provider error is retained as a failed stage',true],
  ['The retained Full Mock snapshot from before confirmed rate-limit recovery finishes through both native reviewers',false,confirmedRateLimitBaseline],
  ['The retained Full Mock snapshot from before saved-receipt publication finishes through both native reviewers',false,savedFullMockReceiptBaseline]
]) test(name,async t=>{
  const paper=loadPaper('full-mock-4'),directory=await fs.mkdtemp(path.join(os.tmpdir(),'full-mock-background-deadline-'));
  const store=createStore({directory}),owner='student',id=randomUUID();
  let at=1000,finishedAudio=false,finishedEssay=false;
  const bytes=Buffer.from('synthetic saved recording'),recording={mime:'audio/wav',data:bytes.toString('base64'),hash:hash(bytes)};
  const native=createAdapters({
    gradePearsonContent:async(q,a,options)=>{
      assert.equal(options.timeoutMs,240000);
      await new Promise(resolve=>setImmediate(resolve));at+=90000;finishedAudio=true;
      return {version:options.singleReview,recordingHash:a.hash,total:4,maximum:6,transcript:'The speakers compared two options.',contentReview:{marks:[4]}};
    },
    assessLegacyDelivery:async(_recording,options)=>{
      assert.equal(options.timeoutMs,240000);
      return {deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:4},fluency:{score:4}};
    },
    essayGrader:{grade:async(_question,_answer,_sample,options)=>{
      assert.equal(options.durableEssay,true);
      await new Promise(resolve=>setImmediate(resolve));at+=160000;
      if(fail)throw Object.assign(Error('Synthetic HTTP failure'),{status:503});
      finishedEssay=true;const scores={...maxima(paper.questions[34].question)};
      return {scoring_version:'synthetic-native',scores:{...scores,total:Object.values(scores).reduce((sum,value)=>sum+value,0)}};
    }}
  });
  const target=new Set([paper.questions[29].question.id,paper.questions[34].question.id]);
  const engine=createEngine({store,now:()=>at,assemble:async()=>({status:'ready',recording}),adapters:{
    assess:(q,response,options)=>target.has(q.id)?native.assess(q,response,options):result(q,maxima(q))
  }});
  t.after(async()=>{await engine.stop();await fs.rm(directory,{recursive:true,force:true});});
  await store.create(owner,id,paper,(key,when)=>session.create(key,paper,when,{preview:true}),at);
  await store.update(owner,id,state=>{
    session.end(state,paper,at);
    state.responses[30].segments=[{id:randomUUID(),mime:'audio/wav',finished:true,chunkCount:1,chunks:{0:{stored:true}}}];
    state.responses[35].answer=[paper.questions[34].question.sample];
    const current=engine.snapshotFor(paper);
    const assessment=state.assessment=stateFor(priorSnapshot?priorSnapshot(current):current);
    assessment.completionPolicy={version:COMPLETION_POLICY,snapshotHash:assessment.snapshotHash};
    return state;
  });
  await engine.request(owner,id);await engine.drain();
  const report=await engine.results(owner,id);
  assert.equal(finishedAudio,true);assert.equal(finishedEssay,!fail);
  assert.equal(report.assessedCount,fail?64:65);
  const {state}=await store.get(owner,id);
  if(fail)assert.deepEqual(state.assessment.items[paper.questions[34].id].stages.writing,{
    status:'failed',attemptedRun:1,uncertain:false,failureCode:503,recoveryBlocked:false
  });
  else assert.equal(report.ready,true);
});
