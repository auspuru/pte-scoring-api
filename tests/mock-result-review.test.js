'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const review=require('../mock-result-review'),{hash}=require('../scoring-jobs');
const report=require('../speaking-mock-report');
function speaking(){const questions=structuredClone(require('../content/speaking-mocks').papers[0].questions);return{id:randomUUID(),paperId:'speaking-mock-1',title:'Synthetic review',questions,questionCount:27,status:'submitted',index:28,startedAt:1000,finishedAt:2000,deadline:2000,grading:{status:'pending'},responses:questions.map((q,i)=>({recording:{hash:'audio-'+i,mime:'audio/webm',data:'SAVED_AUDIO'},transcript:'Retained exact spoken answer',transcriptionStatus:'assessed',content:{scoringMode:'ai',total:report.contentMaximum(q),maximum:report.contentMaximum(q)},azure:{status:'assessed',pronunciation:{score:4},fluency:{score:5}}}))};}
const command=(plan,action,operation)=>({mode:'instructor-review',action,operation,evidenceHash:plan.evidenceHash,...(action==='publish'?{note:'Published at instructor request after analysis; unavailable questions are excluded.',confirmPublish:true}:{})});
test('Historical Speaking review exclusions keep their receipts, notes and idempotency',()=>{
 const a=speaking();a.index=27;a.submission={version:1,state:'incomplete',reason:'deadline',pending:[],missing:[],unattempted:[27]};a.responses[27]={deadlineUnattempted:true,reason:'deadline-unattempted'};
 let p=review.speakingPlan(a,a,[],3000);const analysed=review.applySpeaking(a,a,[],command(p,'analyse','review:analysis-1'),3000);
 assert(review.held(analysed));assert.deepEqual(analysed.responses,a.responses);assert.equal(analysed.instructorReview.rounds.length,0);
 p=review.speakingPlan(analysed,analysed,[],3000);assert(p.canPublish);assert.equal(p.canRetry,false);
 assert.throws(()=>review.applySpeaking(analysed,analysed,[],{...command(p,'publish','review:publish-1'),confirmPublish:false},3000),{status:400});
 const body=command(p,'publish','review:publish-1'),published=review.applySpeaking(analysed,analysed,[],body,3000);
 assert.equal(require('../speaking-mock-submission').blocked(published),false);assert.equal(report.summarize(published).azure.excludedCount,1);assert.equal(report.summarize(published).azure.assessedCount,26);
 assert.deepEqual(published.responses,a.responses);assert.equal(review.publicationValid(published,'speaking'),true);
 assert.deepEqual(review.applySpeaking(published,published,[],body,4000),published);
 const changed=structuredClone(published);changed.responses[1].content.total--;assert.equal(review.publicationValid(changed,'speaking'),false);
});
test('An unresolved Speaking review withholds scores after two attempts and rejects publication',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-review-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const store=require('../writing-lab-store').createStore(null,directory,{table:'speaking_mock_attempts'}),a=speaking(),i=27;delete a.responses[i].azure.fluency;await store.update('owner',a.id,()=>a);
 let calls=0;const service=require('../speaking-mock-jobs').createMockJobs({directory,store,now:()=>3000,assessAzure:async()=>{calls++;throw Object.assign(Error('Synthetic temporary failure'),{status:503});}});t.after(()=>service.stop());
 await service.jobs.enqueue({id:'held-review-job',owner:'owner',groupId:a.id,inputHash:hash({recording:a.responses[i].recording.hash,question:a.questions[i]}),data:{index:i,recordingHash:a.responses[i].recording.hash,questionHash:hash(a.questions[i]),patch:{azure:a.responses[i].azure},stages:{azure:{status:'needs_attention',attempts:3,failure:503}}}});
 await service.wait();assert.equal(calls,0);
 let d=await service.diagnostics('owner',a.id);
 await assert.rejects(service.repair('another',a.id,command(d.review,'analyse','review:first-round')),{status:404});
 for(let n=1;n<=2;n++){
  const body=command(d.review,'analyse','review:round-'+n);await service.repair('owner',a.id,body);await service.wait();
  const copy=await store.get('owner',a.id);assert(review.held(copy));assert.equal(copy.assessment?.status==='ready',false);assert.equal(copy.responses[i].azure.pronunciation.score,4);
  await service.repair('owner',a.id,body);await service.wait();assert.equal(calls,n,'Replaying an operation does not add a provider call.');d=await service.diagnostics('owner',a.id);
 }
 assert.equal(d.review.retries,2);assert.equal(d.review.canRetry,false);assert.equal(d.review.canPublish,false);assert.equal(d.ready,false);
 assert.match(d.review.problem,/every response to be assessed or confirmed too quiet/);
 await service.repair('owner',a.id,command(d.review,'analyse','review:third-round'));await service.wait();assert.equal(calls,2);
 d=await service.diagnostics('owner',a.id);const publish=command(d.review,'publish','review:publish-two');
 await assert.rejects(service.repair('owner',a.id,publish),{status:409});
 const after=await service.diagnostics('owner',a.id);assert.equal(after.ready,false);assert.equal(after.assessedCount,26);assert.equal(after.excludedCount,0);assert.equal(calls,2);
 const saved=await store.get('owner',a.id);assert(review.held(saved));assert.deepEqual(saved.responses,a.responses);assert.deepEqual(saved.questions,a.questions);
 assert.equal(saved.assessmentExclusions,undefined);
});
test('A Speaking review publishes only after the missing mark is recovered and the instructor confirms',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-review-ready-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const store=require('../writing-lab-store').createStore(null,directory,{table:'speaking_mock_attempts'}),a=speaking(),i=27;
 delete a.responses[i].azure.fluency;
 await store.update('owner',a.id,()=>a);
 let calls=0;
 const service=require('../speaking-mock-jobs').createMockJobs({directory,store,now:()=>3000,assessAzure:async()=>{
  calls++;return {pronunciation:{score:1},fluency:{score:3}};
 }});
 t.after(()=>service.stop());
 await service.jobs.enqueue({id:'recoverable-review-job',owner:'owner',groupId:a.id,inputHash:hash({recording:a.responses[i].recording.hash,question:a.questions[i]}),
  data:{index:i,recordingHash:a.responses[i].recording.hash,questionHash:hash(a.questions[i]),patch:{azure:a.responses[i].azure},stages:{azure:{status:'needs_attention',attempts:3,failure:503}}}});
 await service.wait();
 const before=await service.diagnostics('owner',a.id);
 await service.repair('owner',a.id,command(before.review,'analyse','review:recover-round'));
 await service.wait();
 const recovered=await service.diagnostics('owner',a.id);
 assert.equal(calls,1);assert.equal(recovered.assessedCount,27);assert.equal(recovered.review.retries,1);assert.equal(recovered.review.canPublish,true);
 assert.equal(recovered.ready,false);assert.equal(recovered.review.questions.length,0);
 const body={...command(recovered.review,'publish','review:publish-recovered'),note:'The missing speaking assessment was recovered and all responses were verified.'};
 const published=await service.repair('owner',a.id,body);
 assert.equal(published.ready,true);assert.equal(published.assessedCount,27);assert.equal(published.excludedCount,0);
 await service.repair('owner',a.id,body);assert.equal(calls,1);
 const saved=await store.get('owner',a.id);
 assert.deepEqual(saved.questions,a.questions);assert.deepEqual(saved.responses.slice(0,i),a.responses.slice(0,i));
 assert.deepEqual(saved.responses[i].recording,a.responses[i].recording);assert.deepEqual(saved.responses[i].content,a.responses[i].content);
 assert.equal(saved.responses[i].azure.pronunciation.score,4);assert.equal(saved.responses[i].azure.fluency.score,3);
});
test('Two settled Speaking review rounds return confirmed Content validation gaps to background scoring',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-review-handoff-'));
 const store=require('../writing-lab-store').createStore(null,directory,{table:'speaking_mock_attempts'});
 const a=speaking(),i=8,q=a.questions[i],r=a.responses[i],owner='owner';
 delete r.content;
 let time=3000,calls=0;
 const mockJobs=require('../speaking-mock-jobs');
 const service=mockJobs.createMockJobs({directory,store,now:()=>time,gradeResponse:async()=>{
  calls++;return {content:{scoringMode:'ai',total:2,maximum:report.contentMaximum(q)}};
 }});
 t.after(async()=>{await service.stop();await fs.rm(directory,{recursive:true,force:true});});
 const id=mockJobs.identity(a,i),inputHash=hash({recording:r.recording.hash,question:q});
 const row={id,owner,group_id:a.id,status:'needs_attention',
  data:{index:i,questionHash:hash(q),recordingHash:r.recording.hash,patch:{},stages:{content:{status:'needs_attention',failure:'validation'}},repairs:[]}};
 let state=a;
 for(let n=1;n<=2;n++){
  const plan=review.speakingPlan(state,state,[row],time);
  state=review.applySpeaking(state,state,[row],command(plan,'analyse','review:validation-round-'+n),time);
  row.data.repairs.push({operation:state.instructorReview.rounds.at(-1).targets[0].operation});
 }
 await store.update(owner,a.id,()=>state);
 await service.jobs.enqueue({id,owner,groupId:a.id,inputHash,data:row.data});
 const claim=await service.jobs.claim();await service.jobs.save(claim,claim.data,{status:'needs_attention'});
 await service.ensure(owner,state);
 const handedOff=await store.get(owner,a.id);
 assert.equal(review.held(handedOff),false);
 assert.equal(Object.values(handedOff.instructorReviewHistory)[0].rounds.length,2);
 assert.equal((await service.diagnostics(owner,a.id)).ready,false);
 assert.deepEqual(handedOff.responses,state.responses);
 assert.equal(calls,0);
 time+=60001;
 await service.ensure(owner,handedOff);await service.wait();
 const saved=await store.get(owner,a.id);
 assert.equal(calls,1);
 assert.equal((await service.diagnostics(owner,a.id)).ready,true);
 assert.equal(saved.responses[i].content.total,2);
 assert.deepEqual(saved.responses[i].azure,r.azure);
 assert.deepEqual(saved.responses[i].recording,r.recording);
 assert.deepEqual(saved.responses.filter((_,index)=>index!==i),a.responses.filter((_,index)=>index!==i));
 assert.equal(report.summarize(saved).azure.excludedCount,0);
});
for(const interrupted of [false,true])test('Opening a reviewed report completes its settled or interrupted handoff ('+interrupted+')',async t=>{
 const express=require('express'),app=express();
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-report-handoff-'));
 const a=speaking(),i=8,q=a.questions[i],r=a.responses[i],owner='owner';
 const original=structuredClone(r.content);
 delete r.content;
 a.assessmentProfile={mode:'progressive-v1',owner};
 a.assessment={status:'processing',recoveryFromPublication:true};
 let calls=0;
 const lab=require('../speaking-mock').installSpeakingMock(app,{directory,backgroundEnabled:true,
  verifyToken:token=>token===owner?owner:null,getAccount:async()=>({username:owner}),
  gradeResponse:async()=>{calls++;return {content:original};}});
 const jobs=lab.progressive.jobs,id='historical-answer-job',inputHash=hash({recording:r.recording.hash,question:q});
 const row={id,owner,group_id:a.id,status:'needs_attention',
  data:{index:i,questionHash:hash(q),recordingHash:r.recording.hash,patch:{},
   stages:{content:{status:'needs_attention',failure:'validation'}},repairs:[]}};
 for(let n=1;n<=2;n++){
  const plan=review.speakingPlan(a,a,[row],3000);
  Object.assign(a,review.applySpeaking(a,a,[row],command(plan,'analyse','review:entry-round-'+n),3000));
  if(!interrupted||n===1)row.data.repairs.push({operation:a.instructorReview.rounds.at(-1).targets[0].operation});
 }
 if(!interrupted){row.status='ready';row.data.patch.content=original;row.data.stages.content={status:'ready'};}
 await lab.store.update(owner,a.id,()=>a);
 await jobs.enqueue({id,owner,groupId:a.id,inputHash,data:row.data});
 const claimed=await jobs.claim();await jobs.save(claimed,claimed.data,{status:row.status});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));await lab.stop();await fs.rm(directory,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts/'+a.id,headers={'x-session-token':owner};
 const initial=await(await fetch(url+'/status',{headers})).json();
 assert.equal(initial.ready,false);
 assert.equal(initial.accountedFor,interrupted?26:27);
 assert.equal(calls,0,'Status polling is read-only.');
 for(let n=0;n<20;n++){
  assert.equal((await fetch(url,{headers})).status,200);
  await lab.waitForJobs();
  if((await(await fetch(url+'/status',{headers})).json()).ready)break;
 }
 const saved=await lab.store.get(owner,a.id);
 assert.equal(saved.assessment.status,'ready');
 assert.equal(review.held(saved),false);
 assert.deepEqual(saved.responses[i].content,original);
 assert.deepEqual(saved.responses[i].azure,r.azure);
 assert.deepEqual(saved.responses[i].recording,r.recording);
 assert.equal(calls,interrupted?1:0);
});
test('A quiet recording confirmed during Speaking review keeps its quiet exclusion at publication',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-review-quiet-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const store=require('../writing-lab-store').createStore(null,directory,{table:'speaking_mock_attempts'});
 const a=speaking(),i=27,q=a.questions[i],recording=a.responses[i].recording;
 a.responses[i]={recording};
 a.assessmentProfile={completionPolicy:require('../speaking-mock-completion').policy(a.questions)};
 await store.update('owner',a.id,()=>a);
 let checks=0,transcriptions=0;
 const service=require('../speaking-mock-jobs').createMockJobs({directory,store,now:()=>3000,quietRecording:async()=>{checks++;return true;},
  transcribe:async()=>{transcriptions++;throw Error('Quiet audio should not be transcribed');}});
 t.after(()=>service.stop());
 await service.jobs.enqueue({id:'quiet-review-job',owner:'owner',groupId:a.id,inputHash:hash({recording:recording.hash,question:q}),
  data:{index:i,recordingHash:recording.hash,questionHash:hash(q),completionPolicy:a.assessmentProfile.completionPolicy,patch:{},
   stages:{transcription:{status:'needs_attention',attempts:3,failure:503}}}});
 const row=await service.jobs.claim();await service.jobs.save(row,row.data,{status:'needs_attention'});
 const before=await service.diagnostics('owner',a.id);assert.equal(before.review.canAnalyse,true);
 await service.repair('owner',a.id,command(before.review,'analyse','review:quiet-round'));await service.wait();
 const verified=await service.diagnostics('owner',a.id);assert.equal(verified.ready,false);assert.equal(verified.review.canPublish,true);
 const body={...command(verified.review,'publish','review:publish-quiet'),note:'All recordings were assessed or verified to be too quiet.'};
 const published=await service.repair('owner',a.id,body);
 assert.equal(published.ready,true);assert.equal(published.assessedCount,26);assert.equal(published.excludedCount,1);
 const saved=await store.get('owner',a.id),answer=report.summarize(saved).azure.questions[i-1];
 assert.equal(answer.exclusion.reason,'quiet-audio');assert.deepEqual(saved.instructorReview.publication.questionIds,[]);
 assert.deepEqual(saved.responses[i].recording,recording);assert.equal(checks,1);assert.equal(transcriptions,0);
});
test('Speaking rejects active work, stale inputs, premature publication and loss of an entire task',()=>{
 const a=speaking();delete a.responses[27].azure;const row={id:'held',status:'needs_attention',data:{index:27,recordingHash:a.responses[27].recording.hash,questionHash:hash(a.questions[27]),stages:{azure:{status:'needs_attention',failure:503}}}};
 let p=review.speakingPlan(a,a,[row],3000),b=review.applySpeaking(a,a,[row],command(p,'analyse','review:guarded-start'),3000);
 p=review.speakingPlan(b,b,[row],3000);assert.equal(p.canPublish,false);assert.throws(()=>review.applySpeaking(b,b,[row],command(p,'publish','review:too-early'),3000));
 const c=structuredClone(b);c.responses[1].recording.hash='different';assert.equal(review.speakingPlan(c,c,[row],3000).canPublish,false);
 const active=speaking();active.status='active';delete active.responses[27].azure;p=review.speakingPlan(active,active,[row],3000);assert.equal(p.canAnalyse,false);
 const sole=speaking();sole.responses[26]={};sole.responses[27]={};p=review.speakingPlan(sole,sole,[],3000);assert.match(p.problem,/whole task/);
});
test('Protected provider failures are not repeated or mislabelled as two retries, and multiple unavailable questions remain explicit',()=>{
 const a=speaking();delete a.responses[26].azure;delete a.responses[27].azure;
 for(const code of [401,'invalid_api_key','insufficient_quota','uncertain_provider_outcome']){
  const rows=[26,27].map(i=>({id:'held-'+i,status:'needs_attention',data:{index:i,recordingHash:a.responses[i].recording.hash,questionHash:hash(a.questions[i]),stages:{azure:{status:'needs_attention',failure:code}}}}));
  let p=review.speakingPlan(a,a,rows,3000);assert(p.questions.every(q=>!q.retryable));const next=review.applySpeaking(a,a,rows,command(p,'analyse','review:protected-analysis'),3000);p=review.speakingPlan(next,next,rows,3000);assert.equal(p.retries,0);
  // Both RTS items would remove a complete task, so the original native
  // task-coverage rule must keep this case held instead.
  assert.match(p.problem,/whole task/);assert.equal(p.canPublish,false);
 }
});
test('Speaking remote DI retries use the retained receipt and a distinct idempotent operation for each of the two rounds',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-remote-review-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const store=require('../writing-lab-store').createStore(null,directory,{table:'speaking_mock_attempts'}),a=speaking(),i=a.questions.findIndex(q=>q.type==='di');delete a.responses[i].content;await store.update('owner',a.id,()=>a);
 const operations=[];const service=require('../speaking-mock-jobs').createMockJobs({directory,store,now:()=>3000,academyClient:{poll:async()=>({status:'failed',failures:[{stage:'content',code:503,retryable:true}]}),retry:async(receipt,body)=>{assert.equal(receipt.id,'retained-remote');operations.push(body.operation);}}});t.after(()=>service.stop());
 await service.jobs.enqueue({id:'remote-review-job',owner:'owner',groupId:a.id,inputHash:hash({recording:a.responses[i].recording.hash,question:a.questions[i]}),data:{index:i,recordingHash:a.responses[i].recording.hash,questionHash:hash(a.questions[i]),patch:{},remote:{id:'retained-remote'},remoteFailures:[{stage:'content',code:503,retryable:true}],stages:{academy:{status:'needs_attention'}}}});await service.wait();
 for(let n=1;n<=2;n++){const d=await service.diagnostics('owner',a.id);await service.repair('owner',a.id,command(d.review,'analyse','review:remote-round-'+n));await service.wait();}
 assert.equal(operations.length,2);assert.equal(new Set(operations).size,2);assert.equal((await service.diagnostics('owner',a.id)).review.canRetry,false);
});
async function fullFixture(t,{recover=false,owner="owner",id=randomUUID(),paperId,failedNumbers}={}){
 const {loadPaper}=require('../full-mock/paper'),session=require('../full-mock/session'),assessment=require('../full-mock/assessment'),adapters=require('../full-mock/adapters'),{inputHash}=require('../full-mock/aggregation');
 const paper=loadPaper(paperId),directory=await fs.mkdtemp(path.join(os.tmpdir(),'full-review-')),store=require('../full-mock/store').createStore({directory});t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const state=session.create(id,paper,1000,{preview:true});session.end(state,paper,2000);state.assessment=assessment.stateFor(assessment.snapshot(undefined,undefined,paper));state.assessment.status='needs-attention';
 const index=paper.questions.findIndex(q=>q.question.type==='rs'),selected=paper.questions[index];
 for(const [i,q]of paper.questions.entries()){const r=state.responses[i+1],failed=failedNumbers?failedNumbers.includes(i+1):i===index;if(failed)r.segments=[{id:randomUUID(),mime:'audio/webm',finished:true,chunkCount:1,chunks:{0:{stored:true,sha256:'a'.repeat(64),bytes:100}}}];
  state.assessment.items[q.id]={status:failed?'failed':'assessed',inputHash:inputHash(r),snapshotHash:state.assessment.snapshotHash,...(failed?{result:{status:'failed',reason:'delivery-unavailable'},stages:{transcription:{status:'complete',value:'Retained transcript'},content:{status:'complete',value:{total:3}},delivery:{status:'partial',uncertain:false,traits:{pronunciation:{score:4}}}}}:{result:adapters.result(q.question,adapters.maxima(q.question)),stages:{}})};
 }
 await store.create(owner,state.id,paper,()=>state,1000);let calls=0;
 const makeEngine=()=>assessment.createEngine({store,paper,now:()=>3000,assemble:async()=>({status:'ready',recording:{}}),adapters:{assess:async(q,r,options)=>{calls++;return recover?adapters.result(q,adapters.maxima(q),{stages:options.previous}):{status:'failed',reason:'delivery-unavailable',stages:options.previous};}}});const engine=makeEngine();t.after(()=>engine.stop());
 return{paper,store,state,index,selected,engine,makeEngine,calls:()=>calls};
}
test('Full Mock retries twice, survives controller recreation and publishes only with an explicit final POST',async t=>{
 const f=await fullFixture(t);t.after(()=>f.engine.stop());const plan=async()=>{const r=await f.store.get('owner',f.state.id);return review.fullPlan(r.state,r.paper,3000);};
 for(let n=1;n<=2;n++){const p=await plan(),body=command(p,'analyse','review:full-round-'+n);await f.engine.review('owner',f.state.id,body);await f.engine.drain();assert.equal(f.calls(),n);await f.engine.review('owner',f.state.id,body);await f.engine.drain();assert.equal(f.calls(),n);assert.equal((await f.engine.results('owner',f.state.id)).ready,false);if(n===1){await f.engine.stop();f.engine=f.makeEngine();}}
 const p=await plan();assert.equal(p.retries,2);assert(p.canPublish);assert.equal(p.canRetry,false);await f.engine.recover();await f.engine.drain();assert.equal(f.calls(),2);
 await assert.rejects(f.engine.request('owner',f.state.id,{retry:true}),{status:409});
 await assert.rejects(f.engine.review('another',f.state.id,command(p,'publish','review:full-pub')),{status:404});
 const body=command(p,'publish','review:full-pub');await f.engine.review('owner',f.state.id,body);await f.engine.review('owner',f.state.id,body);
 const record=await f.store.get('owner',f.state.id),result=await f.engine.results('owner',f.state.id);assert(result.ready);assert.equal(result.assessedCount,64);assert.equal(result.excludedCount,1);assert.equal(f.calls(),2);
 assert.deepEqual(record.state.responses,f.state.responses);assert.deepEqual(review.confirmed(record.state,'full'),review.confirmed(f.state,'full'));assert.equal(record.state.assessment.snapshotHash,f.state.assessment.snapshotHash);
});
test('Recovered Full Mock scores remain withheld until Publish results, without an unnecessary second retry',async t=>{
 const f=await fullFixture(t,{recover:true}),p=review.fullPlan(f.state,f.paper,3000);await f.engine.review('owner',f.state.id,command(p,'analyse','review:recover-one'));await f.engine.drain();
 let r=await f.store.get('owner',f.state.id),plan=review.fullPlan(r.state,r.paper,3000);assert.equal(f.calls(),1);assert.equal(plan.questions.length,0);assert(plan.canPublish);
 const result=await f.engine.results('owner',f.state.id);assert.equal(result.ready,false);assert.equal(result.profiles.overall.practiceIndexRange,null);
 const summary=require('../full-mock/report').summary(r.paper,r.state);assert.equal(summary.ready,false);assert.equal(summary.assessmentStatus,'awaiting-instructor');
 await f.engine.review('owner',f.state.id,command(plan,'publish','review:recovered-publish'));assert.equal((await f.engine.results('owner',f.state.id)).ready,true);assert.equal(f.calls(),1);
});

test('Full Mock Q15 interrupted recording can be excluded after five existing transcription exclusions',async t=>{
 const f=await fullFixture(t),aggregation=require('../full-mock/aggregation');
 const exclusions=require('../full-mock/exclusions'),{digest}=require('../full-mock/paper');
 const adapters=require('../full-mock/adapters'),{wav}=require('../full-mock/recording');
 const numbers=[16,24,25,26,27],candidate=f.paper.questions[14],owner='owner',id=f.state.id;
 const bytes=wav(Buffer.alloc(32000)),sha256=require('../full-mock/store').hash(bytes);
 const segments=[1,2].map(()=>({id:randomUUID(),mime:'audio/wav',finished:true,chunkCount:1,chunks:{0:{stored:true,sha256,bytes:bytes.length}}}));
 for(const segment of segments)await f.store.putChunk(owner,id,segment.id,0,segment.mime,bytes);
 const before=await f.store.update(owner,id,state=>{
  const a=state.assessment;
  a.completionPolicy={version:aggregation.COMPLETION_POLICY,snapshotHash:a.snapshotHash};
  a.items[f.selected.id]={status:'assessed',inputHash:aggregation.inputHash(state.responses[f.index+1]),snapshotHash:a.snapshotHash,result:adapters.result(f.selected.question,adapters.maxima(f.selected.question))};
  for(const number of numbers){
   const q=f.paper.questions[number-1];
   state.responses[number].segments=[{...segments[0],id:randomUUID()}];
   a.items[q.id]={status:'failed',reason:'transcription-unavailable',inputHash:aggregation.inputHash(state.responses[number]),snapshotHash:a.snapshotHash,
    stages:{transcription:{status:'failed',failureCode:'unintelligible_audio',uncertain:false}}};
  }
  assert(exclusions.releaseAvailable(state,f.paper,2500));
  state.responses[15].segments=segments;
  a.items[candidate.id]={status:'pending',reason:'interrupted-recording',inputHash:aggregation.inputHash(state.responses[15]),snapshotHash:a.snapshotHash,stages:{}};
  return state;
 });
 const view=()=>exclusions.createSupport({store:f.store,validate:f.engine.validate,now:()=>3000}).inspect(owner,id);
 let d=await view();assert.deepEqual([d.assessedCount,d.excludedCount,d.accountedFor],[59,5,64]);
 assert.deepEqual(d.review.questions.map(q=>[q.number,q.status,q.code,q.retryable]),[[15,'unrecoverable','interrupted-recording',false]]);
 const response=before.responses[15];
 const retained=await require('../full-mock/recording').assemble(owner,id,candidate.question,response,{getChunk:f.store.getChunk});
 assert.equal(retained.reason,'interrupted-recording');assert.equal(retained.recording.seconds,2);
 await f.engine.review(owner,id,command(d.review,'analyse','review:interrupted'));
 d=await view();assert.equal(d.review.retries,0);assert.equal(d.review.canPublish,true);
 const body=command(d.review,'publish','review:interrupted-publish');
 await assert.rejects(f.engine.review(owner,id,{...body,confirmPublish:false}),{status:400});
 await Promise.all([f.engine.review(owner,id,body),f.engine.review(owner,id,body)]);
 const saved=(await f.store.get(owner,id)).state,result=await f.engine.results(owner,id);
 assert.deepEqual([result.ready,result.assessedCount,result.excludedCount,result.accountedCount],[true,59,6,65]);
 assert.equal(result.items[14].exclusion.reason,'instructor-review-unavailable');
 assert.equal(saved.assessment.exclusions[candidate.id].failureCode,'interrupted-recording');
 assert.deepEqual(saved.responses,before.responses);
 assert.deepEqual(saved.assessment.items,before.assessment.items);
 for(const number of numbers){const key=f.paper.questions[number-1].id;assert.deepEqual(saved.assessment.exclusions[key],before.assessment.exclusions[key]);}
 assert.equal(result.groups.rs.possible,8*adapters.result(candidate.question,adapters.maxima(candidate.question)).maximum);
 const report=require('../full-mock/report').buildReport(f.paper,saved);
 assert.equal(report.ready,true);
 assert.equal(Object.values(result.profiles).length,5);
 assert(Object.values(result.profiles).every(profile=>profile.status==='complete'&&Number.isFinite(profile.practiceIndexRange.low)));
 assert.equal(f.calls(),0);
});

test('Full Mock review distinguishes incomplete uploads, recoverable interruptions and provider failures',async t=>{
 const f=await fullFixture(t),a=f.state,q=f.selected,r=a.responses[f.index+1],job=a.assessment.items[q.id];
 const classify=()=>review.fullPlan(a,f.paper,3000);
 job.status='pending';job.result=null;job.reason='interrupted-recording';job.stages={};
 assert.equal(classify().questions[0].status,'retryable','A verified single remaining container can use normal assembly');
 r.segments[0].chunks={};job.inputHash=require('../full-mock/aggregation').inputHash(r);
 assert.equal(classify().questions[0].code,'recording-not-ready');
 assert.equal(classify().canAnalyse,false);
 r.segments[0].chunks={0:{stored:true}};job.inputHash=require('../full-mock/aggregation').inputHash(r);
 job.status='failed';job.reason='transcription-unavailable';job.stages={transcription:{status:'failed',uncertain:false,failureCode:503}};
 assert.equal(classify().questions[0].status,'retryable');
 assert.match(classify().questions[0].reason,/503/);
 job.stages.transcription.failureCode='unintelligible_audio';
 assert.equal(classify().questions[0].status,'unrecoverable');
});

test('Only the authorized Rajdeep attempt can publish the listed delivery exclusions while recovery is scheduled',async t=>{
 const owner='rajdeep',id='d75fd16e-17b3-4777-8845-42a7952fe035';
 const f=await fullFixture(t,{owner,id,paperId:'full-mock-4',failedNumbers:[5,8]});
 const aggregation=require('../full-mock/aggregation');
 const pins=require('../content/full-mock/rajdeep-publication-compatible-pins.json');
 const {digest}=require('../full-mock/paper');
 await f.store.update(owner,id,a=>{
  const renewalPins=require('../content/full-mock/portal-renewal-compatible-pins.json');
  const sources=a.assessment.snapshot.scoringSources;
  for(const release of [renewalPins,pins]){
   for(const [file,sha256] of Object.entries(release.currentFiles))assert.equal(sources.files[file].sha256,sha256,file);
   Object.assign(sources.files,release.previousFiles);
   assert.equal(digest(sources),release.previousDigest);
  }
  a.assessment.snapshotHash=digest(a.assessment.snapshot);
  for(const job of Object.values(a.assessment.items))job.snapshotHash=a.assessment.snapshotHash;
  a.assessment.completionPolicy={version:aggregation.ALL_QUESTIONS_POLICY,snapshotHash:a.assessment.snapshotHash};
  a.assessment.recovery={status:'scheduled',nextAt:10000};
  return a;
 });
 const {state,paper}=await f.store.get(owner,id);
 const plan=review.fullPlan(state,paper,3000,owner);
 assert.equal(plan.publishWithExclusions,true);
 assert.deepEqual(plan.questions.map(row=>row.number),[5,8]);
 assert.match(require('../public/admin-result-review').render({review:plan}),/Publish with exclusions/);
 assert.equal(review.fullPlan(state,paper,3000,'another').canPublish,false);
 assert.equal(review.fullPlan({...state,id:randomUUID()},paper,3000,owner).canPublish,false);
 const busy=structuredClone(state);
 busy.assessment.lease={expiresAt:4000};
 assert.equal(review.fullPlan(busy,paper,3000,owner).canPublish,false);
 const changed=structuredClone(state);
 changed.assessment.items[paper.questions[8].id].status='failed';
 assert.equal(review.fullPlan(changed,paper,3000,owner).canPublish,false);
 const body=command(plan,'publish','review:rajdeep-publication');
 await assert.rejects(f.engine.review(owner,id,{...body,confirmPublish:false}),{status:400});
 await assert.rejects(f.engine.review(owner,id,{...body,evidenceHash:'stale'}),{status:409});
 assert.equal((await f.engine.results(owner,id)).ready,false);
 await f.engine.review(owner,id,body);
 await f.engine.review(owner,id,body);
 const {state:published}=await f.store.get(owner,id);
 assert.deepEqual(published.responses,state.responses);
 assert.deepEqual(published.assessment.items,state.assessment.items);
 assert.equal(published.assessment.snapshotHash,state.assessment.snapshotHash);
 assert.equal(published.assessment.recovery.status,'complete');
 const result=await f.engine.results(owner,id);
 assert.equal(result.ready,true);
 assert.equal(result.excludedCount,2);
 assert.ok(result.profiles.overall.practiceIndexRange);
 assert.equal(f.calls(),0);
});
