'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,content}=require('./helpers/speaking-reassessment-fixture');
const {hash}=require('../scoring-jobs');
const report=require('../speaking-mock-report');
const completion=require('../speaking-mock-completion');
const fluency=require('../speaking-fluency');
const {STRICT_VERSION}=require('../speaking-delivery');

test('Speaking diagnostics include older submitted questions without job receipts or a response list',async t=>{
 const f=await fixture(t,{policy:false});
 const initial=await f.store.update(f.owner,f.id,a=>{
  a.responses[f.index].content.total=0;
  return a;
 });
 const confirmed=await f.service.progressive.diagnostics(f.owner,f.id);
 assert.equal(confirmed.jobs.length,0);
 assert.equal(confirmed.questions.length,27);
 assert.equal(confirmed.questions.find(q=>q.index===f.index).content,0);
 assert.deepEqual(await f.store.get(f.owner,f.id),initial);
 await f.service.progressive.jobs.enqueue({id:'legacy-missing-stage',owner:f.owner,groupId:f.id,inputHash:'legacy-saved-input',
  data:{index:f.index,recordingHash:f.recording.hash,questionHash:hash(f.questions[f.index]),stages:{content:null}}});
 const partialStage=await f.service.progressive.diagnostics(f.owner,f.id);
 assert.equal(partialStage.questions.find(q=>q.index===f.index).content,0);
 assert.deepEqual(partialStage.jobs[0].stages,{});
 await f.store.update(f.owner,f.id,a=>{delete a.responses;return a;});
 const missing=await f.service.progressive.diagnostics(f.owner,f.id);
 assert.equal(missing.questions.length,27);
 assert(missing.questions.every(q=>q.content===null&&!q.recording));
 assert.equal(missing.ready,false);
 assert.match(missing.recoveryNotice,/unavailable/);
 assert.equal(await f.service.progressive.diagnostics('different-student',f.id),null);
});

test('Retained Speaking marks remain visible if the job history cannot be read',async t=>{
 const f=await fixture(t,{policy:false});
 const initial=await f.store.get(f.owner,f.id);
 f.service.progressive.jobs.list=async()=>{throw Error('Synthetic job read failure');};
 const saved=await f.service.progressive.diagnostics(f.owner,f.id);
 assert.equal(saved.questions.length,27);
 assert.equal(saved.questions.find(q=>q.index===f.index).content,initial.responses[f.index].content.total);
 assert.match(saved.recoveryNotice,/job details could not be loaded/);
 assert.equal(saved.review,undefined);
 assert.deepEqual(await f.store.get(f.owner,f.id),initial);
});

async function gradingFixture(t){
 const contentCalls=[],deliveryCalls=[];let transcriptions=0;
 const f=await fixture(t,{policy:false,
  transcribe:async(_recording,{timeoutMs})=>{assert.ok(timeoutMs>0&&timeoutMs<=600000);transcriptions++;return 'A verified synthetic transcript.';},
  gradePearsonContent:async(q,recording,options)=>{
   assert.ok(options.timeoutMs>0&&options.timeoutMs<=600000);
   contentCalls.push(q.id);
   assert.equal(options.singleReview,fluency.contentVersionFor(fluency.AZURE_CONTENT_V2));
   const result=content(q);
   return {...result,version:options.singleReview,recordingHash:recording.hash,
    transcript:'A verified synthetic transcript.',contentReview:{marks:[result.total]}};
  },
  assessAzure:async(_audio,options)=>{
   assert.ok(options.timeoutMs>0&&options.timeoutMs<=600000);
   deliveryCalls.push(options.question.id);
   assert.equal(options.bandPolicy,STRICT_VERSION);
   assert.equal(options.contentIndependent,true);
   return {deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:4},fluency:{score:3}};
  }});
 return {...f,contentCalls,deliveryCalls,transcriptions:()=>transcriptions};
}
const command=(view,operation)=>({operation,evidenceHash:view.evidenceHash,all:true,currentRules:true,confirmFresh:true});

test('Earlier Speaking submissions reassess every saved recording with the current mock scorer before publishing',async t=>{
 const f=await gradingFixture(t);
 const second=f.questions.findIndex((q,i)=>q.type==='di'&&i!==f.index);
 const skipped=f.questions.findIndex(q=>q.type==='rts');
 const before=await f.store.update(f.owner,f.id,a=>{
  a.responses[f.index].content.total=0;
  a.assessmentExclusions={[f.index]:{reason:'feedback-unavailable',authorizedBy:'administrator',attemptId:a.id,index:f.index,
   questionId:a.questions[f.index].id,operation:'earlier-exclusion',note:'Earlier assessment was unavailable.',excludedAt:2100,
   questionHash:hash(a.questions[f.index]),recordingHash:f.recording.hash}};
  delete a.responses[second].content;
  a.responses[skipped]={skipped:true};
  return a;
 });
 const review=f.service.deliveryReview,view=await review.inspect(f.owner,f.id),body=command(view,'current-rules-all');
 assert.equal(view.currentRules.questionCount,27);
 assert.equal(view.currentRules.availableCount,26);
 assert.equal(view.currentRules.skippedCount,1);
 await assert.rejects(review.send(f.owner,f.id,{...body,confirmFresh:false}),{status:400});
 await Promise.all([review.send(f.owner,f.id,body),review.send(f.owner,f.id,body)]);
 await review.drain();
 const proposal=(await review.inspect(f.owner,f.id)).operations[body.operation];
 assert.equal(proposal.status,'review');
 assert.equal(proposal.proposalReady,true);
 assert.equal(proposal.completedCount,27);
 assert.equal(proposal.items[f.index-1].result.content.score,6);
 const expected=f.questions.filter((q,i)=>i!==skipped&&!['intro','ra','rs'].includes(q.type)).map(q=>q.id);
 assert.deepEqual(f.contentCalls,expected);
 assert(f.deliveryCalls.includes(f.questions[f.index].id));
 assert(f.deliveryCalls.includes(f.questions[second].id));
 assert.equal(f.transcriptions(),f.questions.filter(q=>['ra','rs'].includes(q.type)).length);
 const pending=await f.store.get(f.owner,f.id);
 assert.deepEqual(pending.responses,before.responses);
 assert.deepEqual(pending.assessmentProfile,before.assessmentProfile);
 await assert.rejects(review.publish(f.owner,f.id,{operation:body.operation}),{status:400});
 await review.publish(f.owner,f.id,{operation:body.operation,confirmPublish:true});
 const after=await f.store.get(f.owner,f.id);
 assert.equal(completion.requiresComplete(after),true);
 assert.equal(after.assessmentProfile.fluencyPolicy,fluency.AZURE_CONTENT_V2);
 assert.equal(after.assessmentProfile.deliveryBandPolicy,STRICT_VERSION);
 assert.deepEqual(after.responses.map(r=>r.recording),before.responses.map(r=>r.recording));
 assert.deepEqual(after.deliveryReassessments[body.operation].original.profile,before.assessmentProfile);
 const summary=report.summarize(after).azure;
 assert.equal(summary.status,'assessed');
 assert.equal(summary.assessedCount,27);
 assert.equal(summary.excludedCount,0);
 assert.equal(summary.questions.find(row=>row.index===skipped).status,'unanswered');
});

test('Current Speaking reassessment keeps missing recordings visible and prevents partial publication',async t=>{
 const f=await gradingFixture(t);
 const before=await f.store.update(f.owner,f.id,a=>{
  a.assessmentProfile.fluencyPolicy=fluency.QUICK_RECOVERY_VERSION;
  a.responses[f.index]={};
  const retained=f.questions.findIndex((q,index)=>q.type==='rl'&&index!==f.index);
  for(let index=1;index<a.responses.length;index++)if(index!==retained&&index!==f.index)a.responses[index]={skipped:true};
  return a;
 });
 const review=f.service.deliveryReview,view=await review.inspect(f.owner,f.id),body=command(view,'current-rules-missing');
 assert(view.restriction);
 assert.equal(view.currentRules.availableCount,1);
 assert.equal(view.currentRules.unavailableCount,1);
 await review.send(f.owner,f.id,body);
 await review.drain();
 const proposal=(await review.inspect(f.owner,f.id)).operations[body.operation];
 assert.equal(proposal.status,'partial');
 assert.equal(proposal.proposalReady,false);
 assert.equal(proposal.items.find(item=>item.index===f.index).status,'failed');
 await assert.rejects(review.publish(f.owner,f.id,{operation:body.operation,confirmPublish:true,confirmPartial:true}),{status:409});
 assert.deepEqual((await f.store.get(f.owner,f.id)).responses,before.responses);
});

test('current reassessment recovers a transient delivery failure without resending confirmed Content',async t=>{
 let at=1000000,deliveryCalls=0,contentCalls=0,questionId;
 const f=await fixture(t,{policy:false,now:()=>at,
  transcribe:async()=> 'A verified synthetic transcript.',
  gradePearsonContent:async(q,recording,options)=>{
   const mark=content(q);
   if(q.id===questionId)contentCalls++;
   return {...mark,version:options.singleReview,recordingHash:recording.hash,
    transcript:'A verified synthetic transcript.',contentReview:{marks:[mark.total]}};
  },
  assessAzure:async(_audio,options)=>{
   if(options.question.id===questionId&&++deliveryCalls===1)throw Object.assign(Error('Temporary provider failure'),{status:503});
   return {deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:4},fluency:{score:3}};
  }});
 questionId=f.questions[f.index].id;
 const before=await f.store.get(f.owner,f.id),review=f.service.deliveryReview;
 const body=command(await review.inspect(f.owner,f.id),'automatic-azure-reassessment');
 await review.send(f.owner,f.id,body);
 await review.drain();
 let receipt=(await review.inspect(f.owner,f.id)).operations[body.operation];
 assert.equal(receipt.status,'paused');
 const queued=receipt.items.find(item=>item.questionId===questionId);
 assert.equal(queued.status,'queued');
 assert.match(queued.message,/Background recovery scheduled/);
 assert.equal(queued.confirmedProposal.content,6);
 at=queued.retryAt;
 await review.recover();
 await review.drain();
 receipt=(await review.inspect(f.owner,f.id)).operations[body.operation];
 assert.equal(receipt.status,'review');
 assert.equal(receipt.completedCount,27);
 assert.equal(deliveryCalls,2);
 assert.equal(contentCalls,1);
 assert.deepEqual((await f.store.get(f.owner,f.id)).responses,before.responses);
});
