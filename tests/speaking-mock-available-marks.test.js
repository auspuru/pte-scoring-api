'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),express=require('express');
const completion=require('../speaking-mock-completion'),report=require('../speaking-mock-report'),{hash}=require('../scoring-jobs'),{installSpeakingMock,present}=require('../speaking-mock');
const {fixture,content,raw}=require('./helpers/speaking-reassessment-fixture');
test('automatic Content validation retries use the saved audio and the original agreement rule',async t=>{
 const f=await fixture(t),q=f.questions.find(q=>q.type==='rs'),{reviewPearsonContent}=require('../speaking-mock-jobs');
 const bytes=Buffer.from(f.recording.data,'base64'),assess=require('../speaking-pearson-content');
 const text=q.text,grade=(question,recording,options)=>assess.grade(question,recording,{
  ...options,convert:async()=>({wav:bytes,seconds:5}),fixtureReply:respond(options?.validationRetry===true)
 });
 const respond=repaired=>async(options)=>{
  const body=JSON.parse(options.body);
  assert.equal(options.wav,bytes);
  assert.equal(body.messages[1].content[0].type,'text');
  const content={transcript:text,total:3,quote:repaired?text:'invented phrase',overview:'Confirmed synthetic evidence.',improvement:'Use a steady pace.'};
  return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({content,pronunciation:null})}}]})};
 };
 assert.equal(await reviewPearsonContent(q,f.recording,grade),null);
 const fixed=await reviewPearsonContent(q,f.recording,grade,{validationRetry:true});
 assert(assess.confirmed(fixed,f.recording));
 assert.deepEqual(fixed.contentReview.marks,[3,3]);
 const jobs=f.service.progressive.jobs;
 await jobs.enqueue({id:'synthetic-validation-job',owner:f.owner,groupId:f.id,inputHash:'saved-input',data:{stages:{content:{status:'needs_attention',failure:'validation'}}}});
 const row=await jobs.claim();
 await jobs.save(row,row.data,{status:'needs_attention'});
 const retried=await jobs.retry(f.owner,row.id,{stages:['content'],operation:'automatic:0'});
 assert.equal(retried.data.stages.content.validationRetry,true);
});
test('An older Speaking Mock publishes current bands after explicit Azure reassessment',async t=>{
 const delivery=require('../speaking-delivery'),assessed={version:'synthetic-continuous',pronunciation:{score:5,raw:94},fluency:{score:5,raw:90}};
 const f=await fixture(t,{deliveryReassessment:{assess:async()=>assessed,rebandCurrent:true,gradeContent:async q=>content(q)}});
 const before=await f.store.get(f.owner,f.id),view=await f.service.deliveryReview.inspect(f.owner,f.id);
 const body={operation:'delivery:current-bands',questionIds:[f.questions[f.index].id],evidenceHash:view.evidenceHash,autoPublish:true};
 await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const proposal=(await f.service.deliveryReview.inspect(f.owner,f.id)).operations[body.operation];
 assert.equal(proposal.status,'published');assert.equal(proposal.items[0].result.bandPolicy,delivery.VERSION);
 assert.deepEqual([proposal.items[0].result.pronunciation.score,proposal.items[0].result.fluency.score],[4,4]);
 const after=await f.store.get(f.owner,f.id);
 assert.equal(after.assessmentProfile.deliveryPolicy,undefined);
 assert.deepEqual([after.responses[f.index].azure.pronunciation.score,after.responses[f.index].azure.fluency.score],[4,4]);
 assert.deepEqual(after.responses[f.index+1],before.responses[f.index+1]);
});
test('A published Speaking Mock can correct a later Azure reading from archived original raw scores',async t=>{
 const delivery=require('../speaking-delivery');let azureCalls=0;
 const f=await fixture(t,{deliveryReassessment:{providerConfiguration:()=>({ready:false,message:'Azure unavailable.'}),assess:async()=>{azureCalls++;throw Error('Do not remeasure saved audio');}}});
 const ra=f.questions.findIndex(q=>q.type==='ra'),rs=f.questions.findIndex(q=>q.type==='rs');
 await f.store.update(f.owner,f.id,a=>{
  const items=[f.index,ra,rs].map(index=>{
   const r=a.responses[index],original=structuredClone(r),raw=index===f.index?[40,55]:[94,89];
   original.azure.pronunciation={score:index===f.index?1:5,raw:raw[0]};
   original.azure.fluency={score:index===f.index?1:4,raw:raw[1]};
   r.azure.pronunciation={score:5,raw:95};r.azure.fluency={score:5,raw:95};
   return {index,previous:require('../speaking-mock-reassessment').metadata(original)};
  });
  a.deliveryReassessments={'delivery:prior-batch':{operation:'delivery:prior-batch',status:'published',at:100,items}};
  return a;
 });
 const view=await f.service.deliveryReview.inspect(f.owner,f.id),question=view.questions.find(q=>q.index===f.index);
 assert.equal(question.savedRawAvailable,true);assert.equal(question.blocked,false);
 const body={operation:'delivery:correct-original-raw',questionIds:[f.index,ra,rs].map(index=>view.questions.find(q=>q.index===index).id),evidenceHash:view.evidenceHash,autoPublish:true};
 await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const after=await f.store.get(f.owner,f.id),op=after.deliveryReassessments[body.operation];
 assert.equal(op.status,'published');assert.equal(azureCalls,0);
 assert.equal(op.items[0].result.bandPolicy,delivery.VERSION);
 assert.deepEqual([after.responses[f.index].azure.pronunciation.raw,after.responses[f.index].azure.fluency.raw],[40,55]);
 assert.deepEqual([after.responses[f.index].azure.pronunciation.score,after.responses[f.index].azure.fluency.score],[1,1]);
 for(const index of [ra,rs])assert.deepEqual([after.responses[index].azure.pronunciation.score,after.responses[index].azure.fluency.score],[4,4]);
});
test('Explicit retries get a fresh ten-minute assessment window and stop after confirmation',async t=>{
 let calls=0;
 const f=await fixture(t,{deliveryReassessment:{assess:async(_recording,{timeoutMs})=>{
  assert.ok(timeoutMs>0&&timeoutMs<=600000);
  if(++calls<3)throw Object.assign(Error('Synthetic provider timeout'),{uncertain:true});
  return raw;
 },gradeContent:async q=>content(q)}});
 const review=f.service.deliveryReview,view=await review.inspect(f.owner,f.id),q=f.questions[f.index];
 const before=await f.store.get(f.owner,f.id);
 const first={operation:'delivery:first-attempt',questionIds:[q.id],evidenceHash:view.evidenceHash,autoPublish:true};
 await review.send(f.owner,f.id,first);await review.drain();
 let saved=await review.inspect(f.owner,f.id);
 assert.equal(saved.operations[first.operation].status,'partial');
 assert.equal(saved.retryableCount,1);
 assert.match(require('../public/admin-azure-reassessment').render({},saved),/data-delivery-retry-unconfirmed/);
 assert.deepEqual((await f.store.get(f.owner,f.id)).responses,before.responses);

 const retry={operation:'delivery:second-attempt',retryUnconfirmed:true,evidenceHash:saved.evidenceHash,autoPublish:true};
 await review.send(f.owner,f.id,retry);await review.drain();
 await review.send(f.owner,f.id,retry);await review.drain();
 assert.equal(calls,2);

 await review.send(f.owner,f.id,{...retry,operation:'delivery:third-attempt'});await review.drain();
 saved=await review.inspect(f.owner,f.id);
 assert.equal(calls,3);
 assert.equal(saved.operations['delivery:third-attempt'].status,'published');
 assert.equal(saved.retryableCount,0);
 await assert.rejects(review.send(f.owner,f.id,{...retry,evidenceHash:saved.evidenceHash,operation:'delivery:fourth-attempt'}),/no confirmation-pending/);
});
test('Speaking mock publication waits for missing delivery marks after an uncertain request',async t=>{
 const f=await fixture(t);await f.store.update(f.owner,f.id,a=>{a.responses[f.index].azure={status:'unavailable'};a.assessment.status='processing';a.grading.status='pending';return a;});
 const before=await f.store.get(f.owner,f.id);await f.service.progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const a=await f.store.get(f.owner,f.id),r=report.summarize(a).azure,row=r.questions.find(q=>q.index===f.index);
 assert.equal(a.assessment.status,'processing');assert.equal(r.status,'pending');assert.equal(r.overallScore,null);assert.equal(r.excludedCount,0);assert.equal(row.content,6);assert.equal(row.maximum,16);assert.equal(row.pronunciation,null);assert.equal(row.fluency,null);assert.deepEqual(row.missing,['pronunciation','fluency']);
 assert.equal((await f.service.progressive.jobs.list(f.owner,f.id))[0].data.stages.azure.failure,'uncertain_provider_outcome');
 const copy=structuredClone(a),view=present(a,3000,{completeOnly:true});assert.equal(view.resultsReady,false);assert.equal(view.speakingReport,null);assert.equal(view.responses,undefined);assert.deepEqual(a,copy);
});
test('Pending delivery retains the independently confirmed Azure companion trait',async t=>{
 const f=await fixture(t);await f.store.update(f.owner,f.id,a=>{const r=a.responses[f.index];r.azure={status:'assessed',recordingHash:r.recording.hash,pronunciation:{score:4},fluency:{status:'unavailable'}};r.assessmentOutcome=completion.receipt(a.questions[f.index],r,'available',1234);return a;});
 const a=await f.store.get(f.owner,f.id),row=report.summarize(a).azure.questions.find(q=>q.index===f.index);assert.equal(row.pronunciation,4);assert.equal(row.fluency,null);assert.equal(row.maximum,16);assert.equal(row.total,null);assert.deepEqual(row.missing,['fluency']);
});
for(const missing of ['pronunciation','fluency'])test('Speaking recovery reuses Azure evidence for a missing '+missing+' review',async t=>{
 const delivery=require('../speaking-delivery'),fluency=require('../speaking-fluency');
 const version=fluency.contentVersionFor(fluency.AZURE_CONTENT_V2),band=delivery.EVIDENCE_DELIVERY_V3;
 const transcript='The original response is available for both independent assessments.';
 const companion=missing==='pronunciation'?'fluency':'pronunciation';
 const wav=delivery.pcmWav(Buffer.alloc(32000*5)),recording={mime:'audio/wav',data:wav.toString('base64'),hash:hash(wav)};
 const reviewed={score:4,reason:'Confirmed synthetic delivery evidence.',evidence:[]};
 let azureCalls=0,at=1000000;
 const reviewCalls=[];
 const f=await fixture(t,{now:()=>at,assessNativeAzure:null,assessAzure:(audio,options)=>delivery.assessRecording(audio,{
  ...options,apiKey:'synthetic-only',endpoint:'https://synthetic.invalid/recognition',
  request:async()=>{
   azureCalls++;
   return {ok:true,json:async()=>({Duration:50000000,NBest:[{AccuracyScore:89,FluencyScore:87}]})};
  },
  reviewNaturalPauses:async(_wav,_seconds,_question,{includePronunciation,includeFluency,reviewEvidence})=>{
   assert.equal(reviewEvidence.azure.accuracy,89);
   reviewCalls.push([includePronunciation,includeFluency]);
   if(includePronunciation&&includeFluency)return missing==='pronunciation'?reviewed:{pronunciation:reviewed};
   return missing==='pronunciation'?{pronunciation:{...reviewed,score:3}}:{...reviewed,score:3};
  }
 })});
 const index=f.questions.findIndex(q=>q.type==='rs');
 const before=await f.store.update(f.owner,f.id,a=>{
  Object.assign(a.assessmentProfile,{fluencyPolicy:fluency.AZURE_CONTENT_V2,deliveryBandPolicy:band,
   completionPolicy:completion.policy(a.questions)});
  a.assessment.status='processing';a.grading.status='pending';
  for(const [i,q] of a.questions.entries()){
   if(q.type==='intro')continue;
   const r=a.responses[i];
   if(i===index)r.recording=recording;
   const mark=content(q);
   r.transcript=transcript;
   r.content={...mark,version,transcript,recordingHash:r.recording.hash,contentReview:{marks:[mark.total]}};
   r.azure={...r.azure,deliveryProvider:'azure-speech-pronunciation'};
   if(i===index)delete r.azure;
  }
  return a;
 });
 const progressive=f.service.progressive;
 await progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const [job]=await progressive.jobs.list(f.owner,f.id);
 assert.equal(job.data.stages.azure.failure,'validation');
 const partial=job.data.patch.azure;
 assert.equal(partial[companion].score,4);
 assert.equal(partial[missing].score,null);
 assert.deepEqual(job.data.stages.azure.detail.traits,[missing]);
 at=Number(job.updated_at)+60000;
 await progressive.recover();await f.service.waitForJobs();
 const saved=await f.store.get(f.owner,f.id);
 assert.equal(azureCalls,1);
 assert.deepEqual(reviewCalls,[[true,true],[missing==='pronunciation',missing==='fluency']]);
 assert.deepEqual(saved.responses[index].azure[companion],partial[companion]);
 assert.equal(saved.responses[index].azure[missing].score,3);
 assert.deepEqual(saved.responses[index].recording,before.responses[index].recording);
 assert.deepEqual(saved.responses[index].content,before.responses[index].content);
 assert.deepEqual(saved.responses.filter((_,i)=>i!==index),before.responses.filter((_,i)=>i!==index));
 assert.equal(report.summarize(saved).azure.assessedCount,27);
 assert.equal(saved.assessment.status,'ready');
});
test('Native Azure retries missing prosody once and preserves confirmed pronunciation',async t=>{
 const {PRACTICE_PROSODY_VERSION}=require('../speaking-delivery');
 const {AZURE_CONTENT_VERSION}=require('../speaking-fluency');
 const {SINGLE_REVIEW_VERSION}=require('../speaking-pearson-content');
 let calls=0;
 const f=await fixture(t,{assessNativeAzure:async(recording,options)=>{
  assert.equal(recording.hash,f.recording.hash);
  assert.equal(options.bandPolicy,PRACTICE_PROSODY_VERSION);
  assert.equal(options.nativeFeedback,true);
  return {deliveryVersion:PRACTICE_PROSODY_VERSION,deliveryProvider:'azure-speech-pronunciation',
    pronunciation:{score:4,raw:++calls===1?80:84},fluency:{score:calls===1?null:4,raw:calls===1?null:86,measure:'prosody'}};
 }});
 const before=await f.store.update(f.owner,f.id,a=>{
  Object.assign(a.assessmentProfile,{fluencyPolicy:AZURE_CONTENT_VERSION,deliveryBandPolicy:PRACTICE_PROSODY_VERSION,nativeAzureFeedback:true});
  a.assessment.status='processing';a.grading.status='processing';
  for(const [i,q] of a.questions.entries()){
   if(q.type==='intro')continue;
   const r=a.responses[i],mark=content(q);
   r.content={...mark,version:SINGLE_REVIEW_VERSION,transcript:r.transcript,recordingHash:r.recording.hash,contentReview:{marks:[mark.total]}};
   r.azure={...r.azure,deliveryVersion:PRACTICE_PROSODY_VERSION,deliveryProvider:'azure-speech-pronunciation',
     pronunciation:{score:4,raw:80},fluency:{score:4,raw:86,measure:'prosody'}};
   if(i===f.index)delete r.azure;
  }
  return a;
 });
 await f.service.progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const [held]=await f.service.progressive.jobs.list(f.owner,f.id);
 assert.equal(calls,1);
 assert.deepEqual(held.data.stages.azure.detail.traits,['fluency']);
 assert.equal(held.data.patch.azure.pronunciation.raw,80);
 await f.service.progressive.recover();await f.service.waitForJobs();
 const saved=await f.store.get(f.owner,f.id);
 const result=report.questionResult(saved,saved.questions[f.index],saved.responses[f.index],f.index,'azure');
 assert.equal(result.pronunciation,80/20);
 assert.equal(result.fluency,86/20);
 assert.equal(result.status,'scored');
 assert.equal(calls,2);
 await f.service.progressive.recover();await f.service.waitForJobs();
 assert.equal(calls,2);
});
test('New Speaking results wait for verified delivery without replacing a mark',async t=>{
 let at=1000000,calls=0;
 const f=await fixture(t,{now:()=>at,assessAzure:async()=>{
  if(++calls===1)throw Object.assign(Error('Temporarily unavailable'),{status:503});
  return {pronunciation:{score:2},fluency:{score:3}};
 }});
 const before=await f.store.update(f.owner,f.id,a=>{
  a.assessmentProfile.completionPolicy=completion.requiredPolicy(a.questions);
  a.assessment.status='processing';a.grading.status='pending';
  a.responses[f.index].azure.pronunciation.score=4;delete a.responses[f.index].azure.fluency;
  return a;
 });
 await f.service.progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const pending=await f.store.get(f.owner,f.id),[job]=await f.service.progressive.jobs.list(f.owner,f.id);
 assert.equal(job.status,'retry_wait');assert.equal(job.data.stages.azure.failure,503);
 report.closePending(pending,pending.finishedAt+completion.REPORT_WAIT_MS-1);
 assert.equal(report.summarize(pending).azure.assessedCount,26);
 assert.equal(report.summarize(pending).azure.status,'pending');
 assert.equal(report.summarize(pending).azure.overallScore,null);
 assert.equal(present(pending).speakingReport,null);
 assert.equal(pending.assessmentExclusions,undefined);
 assert.equal(pending.responses[f.index].azure.pronunciation.score,4);
 at=job.run_after;await f.service.progressive.recover();await f.service.waitForJobs();
 const saved=await f.store.get(f.owner,f.id),summary=report.summarize(saved).azure;
 assert.equal(calls,2);assert.equal(saved.assessment.status,'ready');assert.equal(summary.status,'assessed');
 assert.equal(summary.excludedCount,0);assert.equal(summary.assessedCount,27);
 assert.equal(saved.responses[f.index].azure.pronunciation.score,4);
 assert.equal(saved.responses[f.index].azure.fluency.score,3);
 assert.deepEqual(saved.responses[f.index].content,before.responses[f.index].content);
});
for(const reason of ['quiet-audio','unintelligible-audio'])test('New Speaking results count confirmed '+reason+' as excluded without awarding marks',async t=>{
 const f=await fixture(t,{quietRecording:async()=>reason==='quiet-audio',transcribe:async()=>'',
  assessAzure:async()=>assert.fail('A verified empty answer needs no delivery review')});
 const before=await f.store.update(f.owner,f.id,a=>{
  a.assessmentProfile.completionPolicy=completion.requiredPolicy(a.questions);
  a.assessment.status='processing';a.grading.status='pending';
  a.responses[f.index]={recording:a.responses[f.index].recording};return a;
 });
 await f.service.progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const saved=await f.store.get(f.owner,f.id),summary=report.summarize(saved).azure;
 const row=summary.questions.find(row=>row.index===f.index);
 assert.equal(saved.assessment.status,'ready');assert.equal(saved.responses[f.index].assessmentOutcome.reason,reason);
 assert.equal(summary.excludedCount,1);assert.equal(summary.assessedCount,26);
 assert.equal(row.total,null);
 const excluded=present(saved).responses[f.index];
 assert.equal(excluded.exclusion.reason,reason);
 assert.equal(excluded.content,null);
 assert.equal(excluded.providers.azure,null);
});
test('New Speaking results retry unreadable audio and never turn a preparation failure into a mark',async t=>{
 let at=1000000,probes=0;
 const f=await fixture(t,{now:()=>at,quietRecording:async()=>{
  if(++probes===1)throw Error('Temporary audio preparation failure');
  return true;
 },transcribe:async()=>assert.fail('Only verified quiet audio was received')});
 const before=await f.store.update(f.owner,f.id,a=>{
  a.assessmentProfile.completionPolicy=completion.requiredPolicy(a.questions);
  a.assessment.status='processing';a.grading.status='pending';
  a.responses[f.index]={recording:a.responses[f.index].recording};return a;
 });
 await f.service.progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const pending=await f.store.get(f.owner,f.id),[job]=await f.service.progressive.jobs.list(f.owner,f.id);
 assert.equal(job.status,'retry_wait');assert.equal(job.data.stages.recording.status,'retry_wait');
 assert.equal(pending.responses[f.index].assessmentOutcome,undefined);
 assert.equal(report.summarize(pending).azure.questions.find(q=>q.index===f.index).total,null);
 at=job.run_after;await f.service.progressive.recover();await f.service.waitForJobs();
 const saved=await f.store.get(f.owner,f.id),summary=report.summarize(saved).azure;
 assert.equal(probes,2);assert.equal(summary.status,'assessed');assert.equal(summary.excludedCount,1);
 const quiet=summary.questions.find(q=>q.index===f.index);
 assert.equal(quiet.exclusion.reason,'quiet-audio');
 assert.equal(quiet.total,null);
});
for(const type of ['ra','rs'])test('New Speaking '+type+' content uses blind transcription and exact scoring without a semantic review',async t=>{
 let calls=0,heard;
 const f=await fixture(t,{transcribe:async(...args)=>{
  assert.deepEqual(args[0],f.recording);assert.ok(args[1].timeoutMs>0&&args[1].timeoutMs<=600000);calls++;return heard;
 },gradePearsonContent:async()=>assert.fail('Exact wording does not need a semantic review'),
  assessAzure:async(_audio,{transcript})=>{
   assert.equal(transcript,heard);
   return {deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:4},fluency:{score:3}};
  }});
 const index=f.questions.findIndex(q=>q.type===type),question=f.questions[index];
 heard=question.text.trim().split(/\s+/).slice(0,-1).join(' ');
 const before=await f.store.update(f.owner,f.id,a=>{
  a.assessmentProfile.completionPolicy=completion.requiredPolicy(a.questions);
  a.assessmentProfile.fluencyPolicy=require('../speaking-fluency').AZURE_CONTENT_V2;
  a.assessment.status='processing';a.grading.status='pending';
  a.responses=a.questions.map(()=>({skipped:true}));a.responses[index]={recording:f.recording};return a;
 });
 await f.service.progressive.ensure(f.owner,before);await f.service.waitForJobs();
 const saved=await f.store.get(f.owner,f.id),summary=report.summarize(saved).azure,content=saved.responses[index].content;
 assert.equal(calls,1);assert.equal(summary.status,'assessed');assert.equal(summary.excludedCount,0);
 assert.equal(content.total,require('../speaking-scoring').exact(question,heard).total);
 assert(content.total<content.maximum);assert.equal(content.contentReview.method,'blind-transcript-exact');
 assert.equal(saved.responses[index].azure.fluency.score,3);
});
for(const kind of ['missing','quiet','unreadable'])test('Speaking '+kind+' recordings respect the quiet-only exclusion rule',async t=>{
 let calls=0;const f=await fixture(t,{quietRecording:async()=>{if(kind==='unreadable')throw Error('Decode failed');return true;},transcribe:async()=>{calls++;return 'Should not be transcribed';}});
 await f.store.update(f.owner,f.id,a=>{const r=a.responses[f.index];delete r.content;delete r.transcript;delete r.transcriptionStatus;delete r.azure;if(kind==='missing')delete r.recording;a.assessment.status='processing';a.grading.status='pending';return a;});
 await f.service.progressive.ensure(f.owner,await f.store.get(f.owner,f.id));await f.service.waitForJobs();const a=await f.store.get(f.owner,f.id),r=report.summarize(a).azure,row=r.questions.find(row=>row.index===f.index);
 assert.equal(row.total,null);assert.equal(calls,0);
 if(kind==='quiet'){
  assert.equal(r.status,'assessed');assert.equal(r.excludedCount,1);assert.match(row.exclusion.note,/too quiet/);
  assert.equal(present(a).responses[f.index].exclusion.reason,'quiet-audio');
 }else{
  assert.equal(r.status,'pending');assert.equal(r.excludedCount,0);assert.equal(row.exclusion,undefined);
  assert.equal(present(a).resultsReady,false);assert.equal(present(a).responses,undefined);
 }
});
test('An old Speaking attempt retains its pending-delivery behavior',async t=>{
 const f=await fixture(t,{policy:false});await f.store.update(f.owner,f.id,a=>{a.responses[f.index].azure={status:'unavailable'};a.assessment.status='processing';return a;});
 await f.service.progressive.ensure(f.owner,await f.store.get(f.owner,f.id));await f.service.waitForJobs();const a=await f.store.get(f.owner,f.id);
 assert.equal(report.summarize(a).azure.status,'pending');assert.notEqual(a.assessment.status,'ready');
});
test('A Speaking attempt with every recording missing stays pending with 27 unassessed questions',async t=>{
 const f=await fixture(t);await f.store.update(f.owner,f.id,a=>{a.responses=a.questions.map(()=>({}));a.assessment.status='processing';a.grading.status='pending';return a;});await f.service.progressive.ensure(f.owner,await f.store.get(f.owner,f.id));await f.service.waitForJobs();
 const a=await f.store.get(f.owner,f.id),r=report.summarize(a).azure;assert.equal(a.assessment.status,'processing');assert.equal(r.status,'pending');assert.equal(r.overallScore,null);assert.equal(r.excludedCount,0);assert.equal(r.missingQuestions.length,27);
});
test('All 27 Speaking recordings can be resent and published with student-visible changes',async t=>{
 let calls=0;const f=await fixture(t,{policy:false,deliveryReassessment:{assess:async recording=>{calls++;assert.equal(recording.data,f.recording.data);return raw;},gradeContent:async q=>content(q)}});
 const before=await f.store.get(f.owner,f.id),v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:whole-speaking',all:true,evidenceHash:v.evidenceHash,autoPublish:true};
 await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();const a=await f.store.get(f.owner,f.id),op=a.deliveryReassessments[body.operation];
 assert.equal(calls,27);assert.equal(op.status,'published');assert.equal(report.summarize(a).azure.excludedCount,0);assert.equal(op.items.length,27);
 for(let i=1;i<a.questions.length;i++){assert.deepEqual(a.responses[i].recording,before.responses[i].recording);assert.deepEqual(a.responses[i].content,before.responses[i].content);assert.equal(a.responses[i].azure.pronunciation.score,4);}
 const view=present(a);assert.equal(view.scoreChanges[0].changes.length,27);assert.match(require('../public/speaking-mock-client').scoreUpdates(view.scoreChanges),/2\/5 → 4\/5/);
 assert.deepEqual((await f.service.progressive.hydrate(f.owner,a)).responses,a.responses);
 await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();assert.equal(calls,27);await assert.rejects(f.service.deliveryReview.inspect('other-account',f.id),/not found/);
});
test('Competing Speaking controllers send a selected recording once and reject an operation reused for another selection',async t=>{
 let calls=0,finish;const f=await fixture(t,{deliveryReassessment:{assess:async()=>{calls++;return new Promise(resolve=>{finish=resolve;});}}}),view=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:competing-speaking',questionIds:[f.questions[f.index].id],evidenceHash:view.evidenceHash,autoPublish:true};
 await f.service.deliveryReview.send(f.owner,f.id,body);while(!finish)await new Promise(resolve=>setImmediate(resolve));
 const other=require('../speaking-mock-reassessment').create({store:f.store,jobStore:f.service.progressive.jobs,assess:async()=>{calls++;throw Error('No repeated provider call');}});
 await other.send(f.owner,f.id,body);assert.equal(calls,1);finish(raw);await f.service.deliveryReview.drain();await other.drain();
 const a=await f.store.get(f.owner,f.id);assert.equal(a.deliveryReassessments[body.operation].status,'published');assert.equal(calls,1);
 await assert.rejects(other.send(f.owner,f.id,{...body,questionIds:[f.questions[1].id]}),/another selection/);
});
test('A previously excluded Speaking recording is included after its confirmed reassessment',async t=>{
 const f=await fixture(t,{policy:false});await f.store.update(f.owner,f.id,a=>{const q=a.questions[f.index];a.assessmentExclusions={[f.index]:{reason:'feedback-unavailable',authorizedBy:'administrator',attemptId:a.id,index:f.index,questionId:q.id,questionHash:hash(q),recordingHash:a.responses[f.index].recording.hash,operation:'review:old-exclusion',note:'Earlier unavailable feedback excluded by the instructor.',excludedAt:1234}};return a;});
 const before=await f.store.get(f.owner,f.id);assert.equal(report.summarize(before).azure.excludedCount,1);const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:restore-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};
 await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();const a=await f.store.get(f.owner,f.id);
 assert.equal(a.deliveryReassessments[body.operation].status,'published');assert.equal(report.summarize(a).azure.excludedCount,0);assert.deepEqual(a.assessmentExclusions,before.assessmentExclusions);assert.equal(completion.replacement(a,f.index),true);
});
test('A confirmed replacement content proposal stays private while Azure delivery is uncertain',async t=>{
 const f=await fixture(t,{deliveryReassessment:{assess:async()=>{throw Object.assign(Error('timeout'),{uncertain:true});},gradeContent:async q=>content(q)}});
 await f.store.update(f.owner,f.id,a=>{const r=a.responses[f.index];delete r.content;delete r.azure;r.assessmentOutcome=completion.receipt(a.questions[f.index],r,'assessment-unavailable',1234);return a;});
 const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:restore-content',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const a=await f.store.get(f.owner,f.id),r=report.summarize(a).azure.questions.find(row=>row.index===f.index);assert.equal(a.deliveryReassessments[body.operation].status,'review');assert.equal(a.deliveryReassessments[body.operation].items[0].proposed.content.total,6);assert.equal(r.total,null);assert.equal(r.pronunciation,null);assert.equal(r.maximum,16);assert.equal(present(a).speakingReport,null);
 assert.equal((await f.service.deliveryReview.inspect(f.owner,f.id)).questions.find(q=>q.index===f.index).blocked,true);
});

test('An unavailable Azure configuration cannot publish a content-only Speaking report',async t=>{
 let calls=0;const f=await fixture(t,{deliveryReassessment:{providerConfiguration:()=>({ready:false,message:'Azure unavailable.'}),assess:async()=>{calls++;throw Error('No provider call expected');}}});
 await f.store.update(f.owner,f.id,a=>{const r=a.responses[f.index];delete r.azure;r.assessmentOutcome=completion.receipt(a.questions[f.index],r,'assessment-unavailable',1234);return a;});
 const v=await f.service.deliveryReview.inspect(f.owner,f.id);assert.equal(v.questions.find(q=>q.index===f.index).blocked,false);
 const body={operation:'delivery:unconfigured-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const a=await f.store.get(f.owner,f.id);assert.equal(calls,0);assert.equal(a.deliveryReassessments[body.operation].status,'review');assert.equal(report.summarize(a).azure.questions.find(q=>q.index===f.index).status,'pending');assert.equal(present(a).resultsReady,false);
});
test('Changed Speaking evidence prevents publication and tampered audio never reaches Azure',async t=>{
 let calls=0;const f=await fixture(t,{deliveryReassessment:{assess:async()=>{calls++;return raw;}}});
 await f.store.update(f.owner,f.id,a=>{a.responses[f.index].recording.data=Buffer.from('tampered').toString('base64');return a;});const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:tampered-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const a=await f.store.get(f.owner,f.id);assert.equal(calls,0);assert.equal(a.deliveryReassessments[body.operation].items[0].status,'failed');assert.equal(a.responses[f.index].azure.pronunciation.score,2);
});

test('Speaking reassessment preserves the published instructor ledger and unrelated exclusions',async t=>{
 const f=await fixture(t,{policy:false}),review=require('../mock-result-review'),other=f.questions.findIndex(q=>q.type==='rs');
 await f.store.update(f.owner,f.id,a=>{
  for(const i of [f.index,other])delete a.responses[i].azure;
  const plan=review.speakingPlan(a,a,[],1234);a.instructorReview={version:review.VERSION,status:'published',inputsHash:plan.inputsHash,confirmed:review.confirmed(a,'speaking'),rounds:[]};
  a.assessmentExclusions=Object.fromEntries([f.index,other].map(i=>[i,{reason:'instructor-review-unavailable',operation:'review:published',note:'Earlier unavailable delivery excluded at instructor request.',attemptId:a.id,index:i,questionId:a.questions[i].id,questionHash:hash(a.questions[i]),responseHash:hash(require('../speaking-mock-reassessment').metadata(a.responses[i]))}]));
  a.instructorReview.publication={operation:'review:published',questionIds:[a.questions[f.index].id,a.questions[other].id],exclusionsHash:hash(a.assessmentExclusions)};return a;
 });
 const before=await f.store.get(f.owner,f.id);assert.equal(review.publicationValid(before,'speaking'),true);assert.equal(report.summarize(before).azure.excludedCount,2);
 const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:instructor-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const a=await f.store.get(f.owner,f.id);assert.equal(a.deliveryReassessments[body.operation].status,'published');assert.equal(review.publicationValid(a,'speaking'),true);assert.equal(report.summarize(a).azure.excludedCount,1);assert.deepEqual(a.assessmentExclusions,before.assessmentExclusions);assert.deepEqual(a.instructorReview.publication,before.instructorReview.publication);
 assert.deepEqual(a.deliveryReassessments[body.operation].instructorReviewAmendment.beforeConfirmed,before.instructorReview.confirmed);
});

test('Speaking provider receipts survive controller restart and old job patches cannot restore earlier scores',async t=>{
 let calls=0;const f=await fixture(t,{deliveryReassessment:{assess:async()=>{calls++;return raw;}}}),v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:resume-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash};
 await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();assert.equal((await f.store.deliveryQueue()).length,0);
 const old=await f.store.get(f.owner,f.id),r=old.responses[f.index];await f.service.progressive.jobs.enqueue({id:'old-synthetic-job',owner:f.owner,groupId:f.id,inputHash:hash({q:f.questions[f.index],r:r.recording.hash}),data:{index:f.index,questionHash:hash(f.questions[f.index]),recordingHash:r.recording.hash,patch:{azure:r.azure},stages:{}}});
 const row=await f.service.progressive.jobs.claim();await f.service.progressive.jobs.save(row,row.data,{status:'ready'});
 await f.store.update(f.owner,f.id,a=>{a.deliveryReassessments[body.operation].autoPublish=true;return a;});
 const restarted=require('../speaking-mock-reassessment').create({store:f.store,jobStore:f.service.progressive.jobs,assess:async()=>{throw Error('Do not repeat the provider request');}});await restarted.recover();await restarted.drain();
 const a=await f.store.get(f.owner,f.id);assert.equal(a.deliveryReassessments[body.operation].status,'published');assert.equal(calls,1);assert.equal((await f.service.progressive.hydrate(f.owner,a)).responses[f.index].azure.pronunciation.score,4);
});

test('A late recording is assessed and included before a withheld report becomes ready',async t=>{
 const f=await fixture(t);await f.store.update(f.owner,f.id,a=>{a.responses[f.index]={skipped:true};a.assessment.status='processing';a.grading.status='pending';return a;});
 await f.service.progressive.ensure(f.owner,await f.store.get(f.owner,f.id));await f.service.waitForJobs();
 await f.store.update(f.owner,f.id,a=>{a.responses[f.index].recording=structuredClone(f.recording);return a;});
 const before=await f.store.get(f.owner,f.id);assert.equal(report.summarize(before).azure.status,'pending');assert.equal(report.summarize(before).azure.excludedCount,0);
 const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:late-speaking-audio',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const a=await f.store.get(f.owner,f.id);assert.equal(a.deliveryReassessments[body.operation].status,'published');assert.equal(report.summarize(a).azure.excludedCount,0);assert.equal(present(a).scoreChanges[0].changes[0].traits[0].trait,'Content');
});

test('Speaking admin routes require authentication and the student only sees their own changed scores',async t=>{
 const requireAdmin=(req,res,next)=>req.headers['x-admin-key']==='isolated-test'?next():res.sendStatus(403),f=await fixture(t,{requireAdmin});
 const server=f.app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port,route='/api/admin/speaking-mocks/'+f.owner+'/'+f.id+'/scoring/delivery',headers={'x-admin-key':'isolated-test'};
 assert.equal((await fetch(base+route)).status,403);assert.equal((await fetch(base+route,{headers})).status,200);assert.equal((await fetch(base+route.replace(f.owner,'other-user'),{headers})).status,404);
 const v=await (await fetch(base+route,{headers})).json(),body={operation:'delivery:http-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};
 assert.equal((await fetch(base+route+'/send',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)})).status,200);await f.service.deliveryReview.drain();
 const own=await fetch(base+'/api/speaking-mocks/attempts/'+f.id,{headers:{'x-session-token':f.owner}});assert.equal(own.status,200);const student=await own.json();assert.equal(student.scoreChanges[0].changes.length,1);assert.equal(JSON.stringify(student).includes('recording.data'),false);assert.equal(student.deliveryReassessments,undefined);
 assert.equal((await fetch(base+'/api/speaking-mocks/attempts/'+f.id,{headers:{'x-session-token':'other-user'}})).status,401);
});

test('An earlier pending Speaking recording retains its content and remains private when Azure is unavailable',async t=>{
 let contentCalls=0;const f=await fixture(t,{policy:false,deliveryReassessment:{gradeContent:async()=>{contentCalls++;throw Error('Reuse saved content');},assess:async()=>{throw Object.assign(Error('Azure timeout'),{uncertain:true});}}});
 await f.store.update(f.owner,f.id,a=>{delete a.responses[f.index].azure;a.assessment.status='needs-attention';a.grading.status='pending';return a;});
 const before=await f.store.get(f.owner,f.id);assert.equal(report.summarize(before).azure.status,'pending');const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:earlier-speaking',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await assert.rejects(f.service.deliveryReview.send(f.owner,f.id,{...body,autoPublish:false}),/current admin/);assert.deepEqual(await f.store.get(f.owner,f.id),before);await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();
 const after=await f.store.get(f.owner,f.id),op=after.deliveryReassessments[body.operation],row=report.summarize(after).azure.questions.find(q=>q.index===f.index);assert.equal(op.status,'review');assert.equal(row.status,'pending');assert.equal(row.content,6);assert.equal(row.pronunciation,null);assert.equal(contentCalls,0);assert.equal(present(after).resultsReady,false);
 assert.deepEqual(op.earlierPublication.responses,before.responses.map(require('../speaking-mock-reassessment').metadata));assert.deepEqual(after.responses[f.index].recording,before.responses[f.index].recording);assert.equal(op.earlierPublication.profiles.speaking.practiceIndex,null);
});

test('Earlier Speaking job receipts are reused instead of buying another content assessment',async t=>{
 let contentCalls=0;const f=await fixture(t,{policy:false,deliveryReassessment:{gradeContent:async()=>{contentCalls++;throw Error('Reuse the confirmed job');},assess:async()=>raw}});
 await f.store.update(f.owner,f.id,a=>{delete a.responses[f.index].content;delete a.responses[f.index].azure;a.assessment.status='needs-attention';a.grading.status='pending';return a;});
 await f.service.progressive.jobs.enqueue({id:'saved-earlier-content',owner:f.owner,groupId:f.id,inputHash:hash({id:f.id,index:f.index}),data:{index:f.index,recordingHash:f.recording.hash,questionHash:hash(f.questions[f.index]),patch:{content:content(f.questions[f.index])},stages:{content:{status:'ready'},azure:{status:'needs_attention',failure:503}}}});
 const job=await f.service.progressive.jobs.claim();await f.service.progressive.jobs.save(job,job.data,{status:'needs_attention'});
 const v=await f.service.deliveryReview.inspect(f.owner,f.id),body={operation:'delivery:reuse-earlier-job',questionIds:[f.questions[f.index].id],evidenceHash:v.evidenceHash,autoPublish:true};await f.service.deliveryReview.send(f.owner,f.id,body);await f.service.deliveryReview.drain();const a=await f.store.get(f.owner,f.id);
 assert.equal(a.deliveryReassessments[body.operation].status,'published');assert.equal(contentCalls,0);assert.equal(a.responses[f.index].content.total,6);assert.equal(a.responses[f.index].azure.pronunciation.score,4);assert.equal(present(a).scoreChanges[0].changes[0].traits[0].trait,'Content');
});

test('contextual delivery retains confirmed fluency when the pronunciation follow-up loses its receipt',async()=>{
 const fluency=require('../speaking-fluency'),delivery=require('../speaking-delivery');
 const tools=[];
 const reply={fluency:{score:5,flowImpact:'connected',reason:'The speech stays connected.',evidence:[]},
  pronunciation:{score:2,overallImpact:'limited'}};
 const result=await fluency.reviewNaturalPauses(delivery.pcmWav(Buffer.alloc(160000)),5,{type:'ra',text:'Synthetic reference.'},{
  includePronunciation:true,strictReviewErrors:true,
  deliveryVersion:delivery.EVIDENCE_DELIVERY_V3,reviewEvidence:{azure:{accuracy:99,words:[]}},measure:async()=>({pauses:[]}),
  fixtureReply:async(options)=>{
   const name=JSON.parse(options.body).tool_choice.function.name;
   tools.push(name);
   if(tools.length===2)throw new TypeError('Synthetic disconnected request');
   return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{name,arguments:JSON.stringify(reply)}}]}}]})};
  }
 });
 assert.deepEqual(tools,['record_contextual_delivery','record_contextual_pronunciation']);
 assert.equal(result.score,5);
 assert.equal(result.pronunciation,undefined);
 assert.equal(result.failures.pronunciation.uncertain,true);
});

test('Speaking sweep closes overdue submissions once and ignores late worker marks after restart',async t=>{
 let at=1000000,calls=0;
 const f=await fixture(t,{now:()=>at,assessAzure:async()=>{calls++;throw Error('Unexpected provider call');}});
 const {index,owner,id,service,store,questions}=f,worker=service.progressive;
 const saved=await store.update(owner,id,a=>{
  a.assessmentProfile.completionPolicy=completion.requiredPolicy(questions);
  delete a.responses[index].azure.fluency;
  a.assessment.status='processing';a.grading.status='pending';
  return a;
 });
 at=saved.finishedAt+completion.REPORT_WAIT_MS-30000;
 const jobId=require('../speaking-mock-jobs').identity(saved,index);
 await worker.jobs.enqueue({id:jobId,owner,groupId:id,inputHash:hash(id),data:{index,recordingHash:f.recording.hash,
  questionHash:hash(questions[index]),patch:{},stages:{azure:{status:'calling'}}}});
 const job=await worker.jobs.claim();
 assert.equal(job.id,jobId);
 await worker.publish(owner,id);
 assert.equal((await store.get(owner,id)).assessment.status,'processing');
 at+=30000;
 await Promise.all([worker.recover(),worker.publish(owner,id)]);
 const published=await store.get(owner,id),result=report.summarize(published).azure;
 assert.equal(result.status,'assessed');assert.equal(result.excludedCount,1);
 assert.equal(result.questions.find(item=>item.index===index).total,null);
 assert.equal(published.assessment.publishedAt,at);
 assert.deepEqual(published.responses[index].content,saved.responses[index].content);
 assert.deepEqual(published.responses[index].azure,saved.responses[index].azure);
 assert.deepEqual(published.responses[index].recording,saved.responses[index].recording);
 at+=5000;
 job.data.patch.azure={status:'assessed',recordingHash:f.recording.hash,pronunciation:{score:5},fluency:{score:5}};
 await worker.jobs.save(job,job.data,{status:'ready'});
 const restarted=require('../speaking-mock-jobs').createMockJobs({directory:f.directory,store,now:()=>at,assessAzure:async()=>{calls++;}});
 t.after(()=>restarted.stop());
 await restarted.publish(owner,id);
 await restarted.recover();
 await assert.rejects(restarted.repair(owner,id,{jobId,stage:'azure',operation:'late'}),/excluded/);
 assert.deepEqual((await restarted.hydrate(owner,published)).responses,published.responses);
 assert.deepEqual(await store.get(owner,id),published);
 assert.equal(calls,0);
});
