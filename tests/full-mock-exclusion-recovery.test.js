'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const adapters = require('../full-mock/adapters');
const { paper, createEngine, full, fixture } = require('./helpers/full-mock-assessment-fixture');

test('A previously published Full Mock automatically recovers an excluded SGD and Essay while retaining the 63 verified marks',async t=>{
 const {COMPLETION_POLICY}=require('../full-mock/aggregation');
 const exclusions=require('../full-mock/exclusions');
 const targets=paper.questions.filter(row=>['sgd','essay'].includes(row.question.type))
  .filter((row,i,list)=>list.findIndex(other=>other.question.type===row.question.type)===i);
 const feedback={sgd:'Explain where the speakers disagreed.',essay:'Use a specific example to support your main claim.'};
 const failures={sgd:429,essay:'ESSAY_OUTPUT_FORMAT'};
 const recovered=q=>adapters.result(q,adapters.maxima(q),{native:{feedback:{content:feedback[q.type]}}});
 const calls=[];
 let at=1000;
 const f=await fixture(t,{now:()=>at,assemble:async()=>({status:'ready',recording:{mime:'audio/wav',data:'fixture'}}),
  adapters:{assess:async(q,_response,options)=>{
   assert.equal(options.requireCompleteResult,true);
   assert.equal(options.completionPolicy,COMPLETION_POLICY);
   assert.ok(targets.some(row=>row.question.id===q.id),'Verified questions must be reused');
   const stageName=q.type==='essay'?'writing':'content';
   assert.equal(options.previous[stageName].failureCode,failures[q.type]);
   calls.push(q.id);
   return q.type==='essay'
     ? {status:'failed',reason:'writing-unavailable',stages:options.previous}
     : recovered(q);
  }}});
 const previous=require('./helpers/sst-coaching-baseline').historicalRecoveryBaseline(f.engine.snapshot);
 await f.store.update('alice',f.id,state=>{
  state.assessment=require('../full-mock/assessment').stateFor(previous);
  const assessment=state.assessment;
  assessment.completionPolicy={version:COMPLETION_POLICY,snapshotHash:assessment.snapshotHash};
  for(const [i,candidate] of paper.questions.entries()){
   const response=state.responses[i+1],q=candidate.question;
   const target=targets.includes(candidate);
   if(target&&q.type==='sgd')response.segments=[{id:'saved-audio',mime:'audio/wav',finished:true,chunkCount:1,chunks:{0:{stored:true}}}];
   if(target&&q.type==='essay')response.answer=['The saved essay has material to assess.'];
   const failure=q.type==='essay'?'writing':'content';
   assessment.items[candidate.id]={status:target?'failed':'assessed',inputHash:require('../full-mock/aggregation').inputHash(response),snapshotHash:assessment.snapshotHash,
     ...(target?{reason:failure+'-unavailable',stages:{[failure]:{status:'failed',failureCode:failures[q.type],uncertain:false}}}:{result:full(q)})};
  }
  assert.equal(exclusions.releaseAvailable(state,paper,at),true);
  assessment.status='complete';
  assessment.excludedRecovery={status:'no-eligible-questions',snapshotHash:assessment.snapshotHash,at};
  return state;
 });
 const before=await f.state();
 assert.equal(exclusions.pendingExcludedRecovery(before),true);
 assert.deepEqual(exclusions.recoverableExcludedQuestions(before,paper),targets.map(q=>q.id));
 const unsafe=structuredClone(before),target=targets[0];
 const job=unsafe.assessment.items[target.id];
 Object.values(job.stages)[0].uncertain=true;
 delete unsafe.assessment.exclusions[target.id];
 assert.equal(exclusions.releaseAvailable(unsafe,paper,at),true);
 assert.equal(exclusions.recoverableExcludedQuestions(unsafe,paper).includes(target.id),false);
 const generic=structuredClone(before),genericJob=generic.assessment.items[target.id];
 genericJob.stages.content.failureCode='provider';
 delete generic.assessment.exclusions[target.id];
 assert.equal(exclusions.releaseAvailable(generic,paper,at),true);
 assert.equal(exclusions.recoverableExcludedQuestions(generic,paper).includes(target.id),false);
 assert.equal((await f.engine.results('alice',f.id)).assessedCount,63);
 await f.engine.recover();await f.engine.drain();
 const pending=await f.state(),pendingReport=await f.engine.results('alice',f.id);
 assert.equal(pendingReport.ready,false);
 assert.equal(pendingReport.assessedCount,64);
 assert.equal(pendingReport.excludedCount,0);
 assert.equal(pendingReport.profiles.overall.practiceIndexRange,null);
 assert.equal(pending.assessment.excludedRecovery.status,'reopened');
 assert.deepEqual(pending.assessment.excludedRecovery.priorExclusions,before.assessment.exclusions);
 assert.deepEqual(pending.assessment.snapshot,before.assessment.snapshot);
 await f.engine.stop();
 const restarted=createEngine({store:f.store,now:()=>at,adapters:{assess:async q=>{
  assert.equal(q.type,'essay');calls.push(q.id);return recovered(q);
 }}});
 f.engines.push(restarted);
 at=pending.assessment.recovery.nextAt;
 await restarted.recover();await restarted.drain();
 const after=await f.state(),final=require('../full-mock/report').buildReport(paper,after);
 assert.equal(final.ready,true);
 assert.equal(final.assessedCount,65);
 assert.equal(final.excludedCount,0);
 for(const target of targets){
  const item=final.items[paper.questions.indexOf(target)];
  assert.equal(item.feedback.criteria.find(criterion=>criterion.key==='content').feedback,feedback[item.type]);
 }
 assert.equal(after.assessment.excludedRecovery.status,'published');
 assert.equal(after.assessment.excludedRecovery.version,exclusions.EXCLUDED_RECOVERY_VERSION);
 assert.deepEqual(after.responses,before.responses);
 for(const [id,item] of Object.entries(before.assessment.items))if(item.status==='assessed')assert.deepEqual(after.assessment.items[id],item);
 await restarted.recover();await restarted.drain();
 assert.equal(calls.length,3);
});

for(const essayCompletes of [true,false])test('One approved independent Full Mock recovery '+(essayCompletes?'publishes both verified marks':'preserves the prior exclusion on an unconfirmed fresh outcome'),async t=>{
 const aggregation=require('../full-mock/aggregation'),exclusions=require('../full-mock/exclusions');
 const targets=['sgd','essay'].map(type=>paper.questions.find(row=>row.question.type===type));
 const f=await fixture(t),at=750000;
 const snapshot=require('./helpers/sst-coaching-baseline').independentRecoveryBaseline(f.engine.snapshot);
 await f.store.update('alice',f.id,state=>{
  const a=state.assessment=require('../full-mock/assessment').stateFor(snapshot);
  a.completionPolicy={version:aggregation.COMPLETION_POLICY,snapshotHash:a.snapshotHash};
  paper.questions.forEach((row,index)=>{
   const response=state.responses[index+1],type=row.question.type,target=targets.includes(row);
   if(target&&type==='sgd')response.segments=[{id:'saved-audio',mime:'audio/wav',finished:true,chunkCount:1,chunks:{0:{stored:true}}}];
   if(target&&type==='essay')response.answer=['The original essay.'];
   const receipt=type==='essay'?{failureCode:23,uncertain:true,recoveryBlocked:true}:{failureCode:'provider',uncertain:false};
   a.items[row.id]={inputHash:aggregation.inputHash(response),snapshotHash:a.snapshotHash,status:target?'failed':'assessed',
    ...(target?{reason:type==='essay'?'writing-unavailable':'content-unavailable',stages:{[type==='essay'?'writing':'content']:{status:'failed',...receipt}}}:{result:full(row.question)})};
  });
  assert.equal(exclusions.releaseAvailable(state,paper,1000),true);
  a.status='complete';a.excludedRecovery={version:exclusions.EXCLUDED_RECOVERY_VERSION,status:'no-eligible-questions',snapshotHash:a.snapshotHash,at:at-1};
  return state;
 });
 const before=await f.state(),calls=[];
 const config={operation:'independent-test-approval',owner:'alice',attempt:f.id,paper:paper.id,paperVersion:paper.version,
   questions:targets.map(row=>row.id),expiresAt:at+100000};
 const engineOptions={store:f.store,now:()=>at,independentRecovery:config,
  assemble:async()=>({status:'ready',recording:{mime:'audio/wav',data:'fixture'}}),adapters:{assess:async(q,response,options)=>{
   assert.deepEqual(options.previous,{});assert.match(options.independentRecoveryId,/^[a-f0-9]{64}$/);
   assert.equal((await f.engine.results('alice',f.id)).assessedCount,63);
   if(q.type==='essay'){assert.equal(options.durableEssay,true);assert.deepEqual(response.answer,['The original essay.']);}
   calls.push(q.type);
   if(q.type==='essay'&&!essayCompletes)throw Error('Synthetic original result did not return');
   return adapters.result(q,adapters.maxima(q),{native:{feedback:{content:'Reviewed from the saved answer.'}}});
  }}};
 const engines=[createEngine(engineOptions),createEngine(engineOptions)];f.engines.push(...engines);
 await Promise.all(engines.map(engine=>engine.recover()));await Promise.all(engines.map(engine=>engine.drain()));
 await Promise.all(engines.map(engine=>engine.recover()));await Promise.all(engines.map(engine=>engine.drain()));
 const after=await f.state(),report=require('../full-mock/report').buildReport(paper,after),operation=after.assessment.independentRecovery;
 assert.deepEqual(calls,['sgd','essay']);assert.deepEqual(after.responses,before.responses);
 assert.deepEqual(after.assessment.snapshot,before.assessment.snapshot);
 for(const [id,job] of Object.entries(before.assessment.items))if(job.status==='assessed')assert.deepEqual(after.assessment.items[id],job);
 assert.equal(report.ready,true);assert.equal(report.assessedCount,essayCompletes?65:64);
 assert.equal(operation.status,essayCompletes?'published':'partial');
 for(const target of targets){
  assert.deepEqual(operation.items[target.id].priorJob,before.assessment.items[target.id]);
  assert.deepEqual(operation.items[target.id].priorExclusion,before.assessment.exclusions[target.id]);
 }
 if(!essayCompletes){
  const id=targets[1].id;
  assert.equal(operation.items[id].status,'outcome-unconfirmed');
  assert.deepEqual(after.assessment.exclusions[id],before.assessment.exclusions[id]);
  assert.deepEqual(after.assessment.items[id],before.assessment.items[id]);
 }
});
