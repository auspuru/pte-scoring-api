'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {loadPaper,digest}=require('../full-mock/paper'),session=require('../full-mock/session'),assessment=require('../full-mock/assessment');
const adapters=require('../full-mock/adapters'),{aggregate,inputHash}=require('../full-mock/aggregation');
const {createSupport,evidenceHash}=require('../full-mock/exclusions'),{createStore,hash}=require('../full-mock/store');
const paper=loadPaper(),owner='synthetic-audio-review';
async function fixture(t,{historical=false,returnFull=false,delivery=false}={}){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'full-audio-review-')),store=createStore({directory}),id=randomUUID();
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const state=session.create(id,paper,1000,{preview:true});session.end(state,paper,2000);
  const snapshot=structuredClone(assessment.snapshot());
  if(historical)snapshot.scoringSources=historical==='instructor'?require('../content/full-mock/instructor-delivery-compatible-sources.json'):require('../content/full-mock/audio-exclusion-compatible-sources.json');
  state.assessment=assessment.stateFor(snapshot);state.assessment.status='needs-attention';
  state.assessment.recovery={status:'scheduled',retries:3,nextAt:9999999};
  const selected=delivery?[paper.questions[15]]:paper.questions.filter(candidate=>candidate.question.type==='asq').slice(0,3);
  if(delivery)assert.equal(selected[0].question.type,'rs');
  for(const [index,candidate] of paper.questions.entries()){
    const response=state.responses[index+1];
    if(selected.includes(candidate))response.segments=[{id:randomUUID(),mime:'audio/webm',finished:true,chunkCount:1,chunks:{0:{sha256:'a'.repeat(64),stored:true,bytes:123}}}];
    state.assessment.items[candidate.id]={status:selected.includes(candidate)?'failed':'assessed',inputHash:inputHash(response),snapshotHash:state.assessment.snapshotHash,
      ...(selected.includes(candidate)?(delivery?{result:{status:'failed',reason:'delivery-unavailable'},stages:{transcription:{status:'complete',value:'Synthetic retained transcript.'},content:{status:'complete',value:{total:2,maximum:3}},delivery:{status:'partial',attemptedRun:4,uncertain:false,traits:{pronunciation:{score:4}}}}}:{result:{status:'failed',reason:'transcription-unavailable'},stages:{transcription:{status:'failed',attemptedRun:4,uncertain:false,failureCode:'provider'}}})
        :{result:adapters.result(candidate.question,adapters.maxima(candidate.question)),stages:{content:{status:'complete',value:{total:1}}}})};
  }
  await store.create(owner,id,paper,()=>state,1000);
  let calls=0;
  const engine=assessment.createEngine({store,paper,now:()=>3000,adapters:{assess:async q=>{calls++;if(returnFull)return adapters.result(q,adapters.maxima(q));throw Error('No provider calls allowed.');}}});
  t.after(()=>engine.stop());
  const support=createSupport({store,validate:engine.validate,now:()=>3000});
  const body=()=>({operation:'staff:one-review',questionIds:selected.map(candidate=>candidate.id),evidenceHash:evidenceHash(state),note:delivery?'Excluded at instructor request because the delivery assessment could not be completed.':'Audio too quiet to assess; excluded at instructor request.',...(delivery?{confirmInstructorExclusion:true}:{confirmUnusableAudio:true})});
  return {store,id,state,selected,engine,support,body,calls:()=>calls};
}
test('Explicit silent ASQ review publishes 62 assessed + 3 exclusions, preserves every response, job and snapshot, and replays without provider work',async t=>{
  const f=await fixture(t,{historical:true}),before=await f.support.inspect(owner,f.id);
  assert.equal(before.assessedCount,62);assert.equal(before.questions.filter(row=>row.eligible).length,3);
  const done=await f.support.exclude(owner,f.id,f.body());assert.equal(done.ready,true);assert.equal(done.accountedFor,65);assert.equal(done.excludedCount,3);
  assert.equal(done.responsesHash,before.responsesHash);assert.equal(done.confirmedHash,before.confirmedHash);
  const saved=(await f.store.get(owner,f.id)).state;
  assert.deepEqual(saved.responses,f.state.responses);assert.deepEqual(saved.assessment.items,f.state.assessment.items);assert.deepEqual(saved.assessment.snapshot,f.state.assessment.snapshot);
  assert.equal(saved.assessment.recovery.status,'complete');assert.equal(saved.assessment.recovery.nextAt,undefined);
  const result=aggregate(paper,saved);assert.equal(result.groups.asq.possible,2);assert.equal(result.groups.asq.earned,2);
  assert(result.items.filter(row=>row.status==='excluded').every(row=>row.scores===undefined&&row.total===undefined));
  const report=require('../full-mock/report').buildReport(paper,saved);
  const alert=require('../mock-test-alert-sources').snapshot('full',saved,{paper});assert.equal(alert.ready,true);assert.equal(alert.pending,0);
  const renderer=require('../public/full-mock-report');
  assert.match(renderer.overview(report),/62 assessed · 3 excluded/);assert.match(renderer.review(report.items[23]),/Excluded from scoring/);
  assert.match(report.items[23].feedback.overview,/Audio too quiet/);assert.doesNotMatch(renderer.review(report.items[23]),/Assessment pending/);
  const again=await f.support.exclude(owner,f.id,f.body());assert.equal(again.ready,true);
  assert.deepEqual((await f.store.get(owner,f.id)).state,saved);
  await f.engine.request(owner,f.id,{retry:true});await f.engine.drain();assert.equal(f.calls(),0);
  await assert.rejects(f.support.exclude(owner,f.id,{...f.body(),note:'A different explanation is not the same operation.'}),{status:409});
});
test('Review rejects wrong ownership, stale evidence, active work, completed marks and unconfirmed exclusions',async t=>{
  const f=await fixture(t);
  await assert.rejects(f.support.inspect('another-student',f.id),{status:404});
  await assert.rejects(f.support.exclude(owner,f.id,{...f.body(),confirmUnusableAudio:false}),{status:400});
  await assert.rejects(f.support.exclude(owner,f.id,{...f.body(),evidenceHash:'b'.repeat(64)}),{status:409});
  await assert.rejects(f.support.exclude(owner,f.id,{...f.body(),questionIds:[paper.questions[0].id]}),{status:409});
  await f.store.update(owner,f.id,state=>{state.assessment.status='processing';return state;});
  await assert.rejects(f.support.exclude(owner,f.id,f.body()),{status:409});
  assert.deepEqual((await f.store.get(owner,f.id)).state.responses,f.state.responses);
});
test('A later missing-stage worker skips excluded audio and finishes only the other missing assessment',async t=>{
  const f=await fixture(t,{returnFull:true}),first=paper.questions[0];
  await f.store.update(owner,f.id,state=>{state.assessment.items[first.id]={...state.assessment.items[first.id],status:'failed',result:{status:'failed',reason:'content-unavailable'},stages:{}};return state;});
  const before=await f.support.inspect(owner,f.id);
  const partial=await f.support.exclude(owner,f.id,{...f.body(),evidenceHash:before.evidenceHash});assert.equal(partial.ready,false);
  const excluded=(await f.store.get(owner,f.id)).state.assessment.exclusions;
  await f.engine.request(owner,f.id,{retry:true});await f.engine.drain();
  assert.equal(f.calls(),1);const saved=(await f.store.get(owner,f.id)).state;
  assert.equal(aggregate(paper,saved).ready,true);assert.deepEqual(saved.assessment.exclusions,excluded);
  for(const candidate of f.selected)assert.deepEqual(saved.assessment.items[candidate.id],f.state.assessment.items[candidate.id]);
});
test('Uncertain requests, missing uploads and changed evidence never become an exclusion',async t=>{
  const f=await fixture(t),candidate=f.selected[0];
  await f.store.update(owner,f.id,state=>{state.assessment.items[candidate.id].stages.transcription.uncertain=true;return state;});
  let diagnostic=await f.support.inspect(owner,f.id);assert.equal(diagnostic.questions.find(row=>row.id===candidate.id).eligible,false);
  await assert.rejects(f.support.exclude(owner,f.id,{...f.body(),evidenceHash:diagnostic.evidenceHash}),{status:409});
  await f.store.update(owner,f.id,state=>{state.assessment.items[candidate.id].stages.transcription.uncertain=false;state.responses[24].segments[0].chunks[0].stored=false;return state;});
  diagnostic=await f.support.inspect(owner,f.id);assert.equal(diagnostic.questions.find(row=>row.id===candidate.id).eligible,false);
  const complete=await fixture(t);await complete.support.exclude(owner,complete.id,complete.body());
  await complete.store.update(owner,complete.id,state=>{state.responses[24].segments[0].chunks[0].sha256='c'.repeat(64);return state;});
  const altered=aggregate(paper,(await complete.store.get(owner,complete.id)).state);assert.equal(altered.ready,false);assert.equal(altered.items[23].status,'failed');
});
test('Full Mock review endpoints require admin authentication and preserve owner binding',async t=>{
  const f=await fixture(t),express=require('express'),app=express();app.use(express.json());
  // Use the same durable directory through a separate authenticated API instance.
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'full-audio-api-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const service=require('../full-mock/api').installFullMock(app,{directory,paper,assessment:{adapters:{assess:async()=>{throw Error('No provider work');}}},
    verifyToken:()=>null,getAccount:async()=>null,requireAdmin:(req,res,next)=>req.headers['x-admin-key']==='test-only-admin'?next():res.status(403).json({error:'Forbidden'})});
  const candidate=f.selected[0],savedResponse=f.state.responses[paper.questions.indexOf(candidate)+1],segment=savedResponse.segments[0];
  const bytes=require('../full-mock/recording').wav(Buffer.alloc(32000));
  segment.mime='audio/wav';segment.chunks={0:{sha256:hash(bytes),stored:true,bytes:bytes.length}};
  f.state.assessment.items[candidate.id].inputHash=inputHash(savedResponse);
  await service.store.create(owner,f.id,paper,()=>f.state,1000);t.after(()=>service.stop());
  await service.store.putChunk(owner,f.id,segment.id,0,segment.mime,bytes);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const base='http://127.0.0.1:'+server.address().port+'/api/admin/full-mocks/';
  assert.equal((await fetch(base+owner+'/'+f.id+'/scoring')).status,403);
  const headers={'x-admin-key':'test-only-admin','Content-Type':'application/json'};
  assert.equal((await fetch(base+'wrong/'+f.id+'/scoring',{headers})).status,404);
  const response=await fetch(base+owner+'/'+f.id+'/scoring',{headers});assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/);
  const diagnostic=await response.json();assert.equal(diagnostic.owner,owner);
  const audioPath=(candidateId,segmentId)=>f.id+'/scoring/recordings/'+encodeURIComponent(candidateId)+'/'+segmentId;
  const row=diagnostic.questions.find(row=>row.id===candidate.id);
  assert.deepEqual(row.recordings,[{id:segment.id,number:1,ready:true,expectedChunks:1,storedChunks:1}]);
  const audioUrl=base+owner+'/'+audioPath(row.id,segment.id);
  assert.equal((await fetch(audioUrl)).status,403);
  assert.equal((await fetch(base+'wrong/'+audioPath(row.id,segment.id),{headers})).status,404);
  assert.equal((await fetch(base+owner+'/'+audioPath(f.selected[1].id,segment.id),{headers})).status,404);
  const missing=diagnostic.questions.find(row=>row.id===f.selected[1].id);
  assert.equal((await fetch(base+owner+'/'+audioPath(missing.id,missing.recordings[0].id),{headers})).status,503);
  const audio=await fetch(audioUrl,{headers});
  assert.equal(audio.status,200);
  assert.equal(audio.headers.get('content-type'),'audio/wav');
  assert.equal(audio.headers.get('cache-control'),'no-store');
  assert.equal(audio.headers.get('x-content-type-options'),'nosniff');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()),bytes);
  const done=await fetch(base+owner+'/'+f.id+'/scoring/exclude-audio',{method:'POST',headers,body:JSON.stringify({...f.body(),evidenceHash:diagnostic.evidenceHash})});
  assert.equal(done.status,200);assert.equal((await done.json()).ready,true);
  const stillSaved=await fetch(audioUrl,{headers});assert.deepEqual(Buffer.from(await stillSaved.arrayBuffer()),bytes);
});
test('Instructor exclusion of the final failed Repeat Sentence publishes 64 assessed plus one exclusion without regrading or changing saved evidence',async t=>{
 const f=await fixture(t,{delivery:true,historical:'instructor'}),before=await f.support.inspect(owner,f.id),candidate=f.selected[0];
 assert.equal(before.assessedCount,64);assert.equal(before.questions.length,1);assert.equal(before.questions[0].deliveryEligible,true);assert.equal(before.questions[0].eligible,false);
 const done=await f.support.excludeDelivery(owner,f.id,f.body());assert.equal(done.ready,true);assert.equal(done.accountedFor,65);assert.equal(done.excludedCount,1);
 assert.equal(done.responsesHash,before.responsesHash);assert.equal(done.confirmedHash,before.confirmedHash);
 const saved=(await f.store.get(owner,f.id)).state;assert.deepEqual(saved.responses,f.state.responses);assert.deepEqual(saved.assessment.items,f.state.assessment.items);assert.deepEqual(saved.assessment.snapshot,f.state.assessment.snapshot);
 assert.equal(saved.assessment.recovery.status,'complete');assert.equal(saved.assessment.recovery.nextAt,undefined);
 const result=aggregate(paper,saved),rsCount=paper.questions.filter(q=>q.question.type==='rs').length;
 assert.equal(result.groups.rs.count,rsCount);assert.equal(result.groups.rs.excludedCount,1);assert.equal(result.groups.rs.possible,(rsCount-1)*13);
 const item=result.items.find(q=>q.id===candidate.id);assert.equal(item.status,'excluded');assert.equal(item.total,undefined);assert.equal(item.exclusion.reason,'instructor-delivery-exclusion');
 const report=require('../full-mock/report').buildReport(paper,saved),review=report.items[15];assert.equal(report.ready,true);assert.equal(review.assessment.label,'Excluded · instructor request');assert.match(review.feedback.overview,/delivery assessment could not be completed/);assert.doesNotMatch(review.assessment.label,/unusable audio/);
 assert.equal(require('../mock-test-alert-sources').snapshot('full',saved,{paper}).pending,0);
 assert.deepEqual(await f.support.excludeDelivery(owner,f.id,f.body()),done);assert.deepEqual((await f.store.get(owner,f.id)).state,saved);
 await f.engine.request(owner,f.id,{retry:true});await f.engine.drain();assert.equal(f.calls(),0);assert.deepEqual((await f.store.get(owner,f.id)).state.assessment.items,saved.assessment.items);
 await assert.rejects(f.support.excludeDelivery(owner,f.id,{...f.body(),note:'A changed operation cannot replace the instructor review.'}),{status:409});
 await f.store.update(owner,f.id,state=>{state.responses[16].segments[0].chunks[0].sha256='c'.repeat(64);return state;});assert.equal(aggregate(paper,(await f.store.get(owner,f.id)).state).ready,false);
});
test('Final RS exclusion rejects missing confirmation, wrong owner, stale evidence and the ASQ route',async t=>{
 const f=await fixture(t,{delivery:true});
 await assert.rejects(f.support.excludeDelivery(owner,f.id,{...f.body(),confirmInstructorExclusion:false}),{status:400});
 await assert.rejects(f.support.excludeDelivery('another-account',f.id,f.body()),{status:404});
 await assert.rejects(f.support.excludeDelivery(owner,f.id,{...f.body(),evidenceHash:'b'.repeat(64)}),{status:409});
 await assert.rejects(f.support.exclude(owner,f.id,{...f.body(),confirmUnusableAudio:true}),{status:409});
 const asq=await fixture(t);await assert.rejects(asq.support.excludeDelivery(owner,asq.id,{...asq.body(),questionIds:[asq.selected[0].id],confirmInstructorExclusion:true}),{status:409});
});
for(const condition of ['active','uncertain','blocked','upload-incomplete','transcript-missing','content-missing','another-missing','already-assessed'])test('Final RS exclusion preserves evidence and refuses '+condition,async t=>{
 const f=await fixture(t,{delivery:true}),candidate=f.selected[0];
 await f.store.update(owner,f.id,state=>{
  const job=state.assessment.items[candidate.id];
  if(condition==='active')state.assessment.status='processing';
  if(condition==='uncertain')job.stages.delivery.uncertain=true;
  if(condition==='blocked')job.stages.delivery.recoveryBlocked=true;
  if(condition==='upload-incomplete')state.responses[16].segments[0].chunks[0].stored=false;
  if(condition==='transcript-missing')job.stages.transcription.status='failed';
  if(condition==='content-missing')job.stages.content.status='failed';
  if(condition==='another-missing')state.assessment.items[paper.questions[0].id].status='failed';
  if(condition==='already-assessed'){job.status='assessed';job.result=adapters.result(candidate.question,adapters.maxima(candidate.question));}
  return state;
 });
 const before=(await f.store.get(owner,f.id)).state,d=await f.support.inspect(owner,f.id);
 await assert.rejects(f.support.excludeDelivery(owner,f.id,{...f.body(),evidenceHash:d.evidenceHash}),{status:409});assert.deepEqual((await f.store.get(owner,f.id)).state,before);
});
test('The final RS release endpoint is admin-only and binds the exact owner, attempt and evidence',async t=>{
 const f=await fixture(t,{delivery:true}),express=require('express'),app=express();app.use(express.json());
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'full-rs-api-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const service=require('../full-mock/api').installFullMock(app,{directory,paper,assessment:{adapters:{assess:async()=>{throw Error('No provider work');}}},verifyToken:()=>null,getAccount:async()=>null,requireAdmin:(req,res,next)=>req.headers['x-admin-key']==='test-only-admin'?next():res.status(403).json({error:'Forbidden'})});
 await service.store.create(owner,f.id,paper,()=>f.state,1000);t.after(()=>service.stop());
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const base='http://127.0.0.1:'+server.address().port+'/api/admin/full-mocks/',route=owner+'/'+f.id+'/scoring/exclude-delivery',headers={'x-admin-key':'test-only-admin','Content-Type':'application/json'};
 assert.equal((await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(f.body())})).status,403);
 assert.equal((await fetch(base+'wrong/'+f.id+'/scoring/exclude-delivery',{method:'POST',headers,body:JSON.stringify(f.body())})).status,404);
 const response=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(f.body())});assert.equal(response.status,200);const done=await response.json();assert.equal(done.ready,true);assert.equal(done.assessedCount,64);assert.equal(done.excludedCount,1);
});
test('Two-round analysis and manual publication endpoints require administrator auth and preserve the exact owner',async t=>{
 const f=await fixture(t,{delivery:true}),express=require('express'),app=express();app.use(express.json());
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'full-review-api-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const service=require('../full-mock/api').installFullMock(app,{directory,paper,now:()=>3000,assessment:{assemble:async()=>({status:'ready',recording:{}}),adapters:{assess:async()=>({status:'failed',reason:'delivery-unavailable'})}},verifyToken:()=>null,getAccount:async()=>null,requireAdmin:(req,res,next)=>req.headers['x-admin-key']==='test-only-admin'?next():res.status(403).json({error:'Forbidden'})});
 await service.store.create(owner,f.id,paper,()=>f.state,1000);t.after(()=>service.stop());
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const base='http://127.0.0.1:'+server.address().port+'/api/admin/full-mocks/',route=owner+'/'+f.id+'/scoring',headers={'x-admin-key':'test-only-admin','Content-Type':'application/json'};
 const post=(target,body,auth=headers)=>fetch(base+target,{method:'POST',headers:auth,body:JSON.stringify(body)});
 assert.equal((await post(route+'/review',{action:'analyse'}, {'Content-Type':'application/json'})).status,403);
 assert.equal((await post('wrong/'+f.id+'/scoring/review',{action:'analyse'})).status,404);
 let d=await(await fetch(base+route,{headers})).json();
 for(let n=1;n<=2;n++){const response=await post(route+'/review',{action:'analyse',operation:'review:api-round-'+n,evidenceHash:d.review.evidenceHash});assert.equal(response.status,200);await service.assessor.drain();d=await(await fetch(base+route,{headers})).json();assert.equal(d.ready,false);}
 assert.equal(d.review.canPublish,true);const body={action:'publish',operation:'review:api-publish',evidenceHash:d.review.evidenceHash,note:'Instructor analysed the remaining unavailable question and chose publication.',confirmPublish:true};
 assert.equal((await post(route+'/review',{...body,confirmPublish:false})).status,400);
 const response=await post(route+'/review',body);assert.equal(response.status,200);const result=await response.json();assert.equal(result.ready,true);assert.equal(result.assessedCount,64);assert.equal(result.excludedCount,1);
});

test('Selected assessed and pending recordings leave scoring together without deleting marks, changing audio or restarting work', async t=>{
  const f=await fixture(t);
  const [first,second]=f.selected;
  await f.store.update(owner,f.id,state=>{
    Object.assign(state.assessment.items[first.id],{status:'assessed',result:adapters.result(first.question,adapters.maxima(first.question))});
    state.assessment.items[second.id].status='pending';
    return state;
  });
  const before=await f.support.inspect(owner,f.id);
  assert.equal(before.recordingQuestions.filter(row=>row.recordingEligible).length,3);
  const body={...f.body(),mode:'selected-recordings',evidenceHash:before.evidenceHash,confirmInstructorExclusion:true};
  delete body.confirmUnusableAudio;
  await assert.rejects(f.support.exclude(owner,f.id,{...body,confirmInstructorExclusion:false}),{status:400});
  await assert.rejects(f.support.exclude(owner,f.id,{...body,evidenceHash:'0'.repeat(64)}),{status:409});
  await assert.rejects(f.support.exclude(owner,f.id,{...body,questionIds:[paper.questions[0].id]}),{status:409});
  await f.store.update(owner,f.id,state=>{state.assessment.lease={expiresAt:4000};return state;});
  await assert.rejects(f.support.exclude(owner,f.id,body),{status:409});
  await f.store.update(owner,f.id,state=>{delete state.assessment.lease;return state;});
  const after=await f.support.exclude(owner,f.id,body);
  assert.equal(after.ready,true);
  assert.deepEqual([after.assessedCount,after.excludedCount],[62,3]);
  assert.equal(after.confirmedHash,before.confirmedHash);
  assert.equal(after.responsesHash,before.responsesHash);
  assert.equal(after.recordingQuestions.every(row=>!row.recordingEligible),true);
  assert.equal((await f.support.exclude(owner,f.id,body)).evidenceHash,after.evidenceHash);
  await assert.rejects(f.support.exclude(owner,f.id,{...body,note:'Different reason here'}),{status:409});
  const {state}=await f.store.get(owner,f.id);
  const report=require('../full-mock/report').buildReport(paper,state);
  assert.equal(report.items.find(row=>row.id===first.id).exclusion.note,body.note);
  assert.equal(report.items.find(row=>row.id===first.id).assessment.label,'Excluded · instructor request');
  assert.equal(aggregate(paper,state).groups.asq.possible,(aggregate(paper,state).groups.asq.count-3)*state.assessment.items[first.id].result.maximum);
  assert.equal(f.calls(),0);
});

test('All 32 saved speaking answers can be selected from an already completed Full Mock', async t=>{
  const f=await fixture(t);
  await f.store.update(owner,f.id,state=>{
    for(const [i,q] of paper.questions.slice(0,32).entries()){
      const response=state.responses[i+1];
      response.segments=[{id:randomUUID(),mime:'audio/webm',finished:true,chunkCount:1,chunks:{0:{sha256:'b'.repeat(64),stored:true,bytes:123}}}];
      state.assessment.items[q.id]={status:'assessed',result:adapters.result(q.question,adapters.maxima(q.question)),
        inputHash:inputHash(response),snapshotHash:state.assessment.snapshotHash,stages:{}};
    }
    state.assessment.status='complete';
    return state;
  });
  const before=await f.support.inspect(owner,f.id);
  assert.equal(before.ready,true);
  const questionIds=before.recordingQuestions.filter(row=>row.recordingEligible).map(row=>row.id);
  assert.equal(questionIds.length,32);
  const after=await f.support.exclude(owner,f.id,{mode:'selected-recordings',operation:'staff:all-recordings',questionIds,
    evidenceHash:before.evidenceHash,note:'Instructor excluded these recordings.',confirmInstructorExclusion:true});
  assert.deepEqual([after.assessedCount,after.excludedCount,after.ready],[33,32,true]);
  assert.equal(after.confirmedHash,before.confirmedHash);
  assert.equal(after.responsesHash,before.responsesHash);
  const report=require('../full-mock/report').buildReport(paper,(await f.store.get(owner,f.id)).state);
  assert.equal(report.profiles.speaking.status,'unavailable');
  assert.equal(report.profiles.reading.status,'complete');
  const {state}=await f.store.get(owner,f.id);
  delete state.assessment.items[paper.questions.at(-1).id];
  const held=require('../full-mock/report').buildReport(paper,state,state.submittedAt+20*60*1000);
  assert.equal(held.provisional,undefined);
  assert.equal(held.ready,false);
  assert.equal(held.profiles.speaking.practiceIndex,null);
  assert.equal(f.calls(),0);
});
