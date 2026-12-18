'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {loadPaper,digest}=require('../full-mock/paper');
const {createStore,hash}=require('../full-mock/store');
const {inputHash,ALL_QUESTIONS_POLICY}=require('../full-mock/aggregation');
const {createEngine}=require('../full-mock/assessment');
const {VERSION:assemblyVersion,wav}=require('../full-mock/recording');
const {summary,buildReport}=require('../full-mock/report');
const {INTERRUPTED_VERSION,releaseInterrupted}=require('../full-mock/exclusions');
const {make}=require('./helpers/full-mock-final-question');

const paper=loadPaper(),owner='synthetic-interruption';
function fixture(){
 const f=make(paper),a=f.state.assessment,response=f.state.responses[f.position],bytes=wav(Buffer.alloc(32000));
 a.completionPolicy={version:ALL_QUESTIONS_POLICY,snapshotHash:a.snapshotHash};
 a.items[f.selected.id]={status:'pending',reason:'recording-not-ready',snapshotHash:a.snapshotHash,stages:{}};
 response.segments=[true,false].map(finished=>({id:randomUUID(),mime:'audio/wav',finished,chunkCount:1,
  chunks:{0:{stored:finished,sha256:hash(bytes),bytes:bytes.length}}}));
 a.items[f.selected.id].inputHash=inputHash(response);
 return {...f,response,bytes};
}

test('A late durable receipt verifies the interrupted recording and automatically publishes exactly once',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ipt-interrupted-publication-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const store=createStore({directory}),{state,selected,position,response,bytes}=fixture();
 let now=3000,providerCalls=0;
 const makeEngine=()=>createEngine({store,paper,now:()=>now,adapters:{assess:async()=>{providerCalls++;throw Error('Provider should not be called');}}});
 const assessment=state.assessment,sourceSnapshot=assessment.snapshot.scoringSources;
 const compatibility=[
  require('../content/full-mock/practice-trait-evidence.json'),
  require('../content/full-mock/practice-lexical-review.json'),
  require('../content/full-mock/practice-recovery-low.json'),
  require('../content/full-mock/swt-long-retry.json'),
  require('../content/full-mock/swt-practice-recovery.json'),
  require('../content/full-mock/recording-pause.json'),
  require('../content/full-mock/two-retries.json'),
  ...require('../content/full-mock/portal-enrolment-compatible-pins.json'),
  require('../content/full-mock/practice-review-words-compatible-pins.json'),require('../content/full-mock/spoken-spelling-compatible-pins.json'),require('../content/full-mock/pronunciation-composite-compatible-pins.json'),
  ...require('../content/full-mock/reading-vocabulary-timing-compatible-pins.json'),
  ...require('../content/full-mock/kokoro-practice-compatible-pins.json'),
  require('../content/full-mock/rajdeep-publication-compatible-pins.json'),
  ...require('../content/full-mock/mock-pronscore-compatible-pins.json'),
  require('../content/full-mock/practice-score-privacy-compatible-pins.json'),
  require('../content/full-mock/mock-prosody-compatible-pins.json'),
  require('../content/full-mock/portal-audit-fixes-compatible-pins.json')
 ];
 for(const pins of compatibility){
  for(const [file,sha256] of Object.entries(pins.currentFiles))assert.equal(sourceSnapshot.files[file].sha256,sha256,file);
  for(const [file,entry] of Object.entries(pins.previousFiles))if(entry)sourceSnapshot.files[file]=entry;else delete sourceSnapshot.files[file];
  assert.equal(digest(sourceSnapshot),pins.previousDigest);
 }
 assessment.snapshotHash=digest(assessment.snapshot);
 assessment.completionPolicy.snapshotHash=assessment.snapshotHash;
 for(const job of Object.values(assessment.items))job.snapshotHash=assessment.snapshotHash;
 const initial=makeEngine();
 await store.create(owner,state.id,paper,()=>state,1000);
 await store.putChunk(owner,state.id,response.segments[0].id,0,'audio/wav',bytes);
 await initial.request(owner,state.id);await initial.drain();await initial.stop();
 const pending=await store.get(owner,state.id);
 assert.equal(pending.state.assessment.items[selected.id].reason,'recording-not-ready');
 assert.equal(buildReport(paper,pending.state,now).ready,false);
 assert.equal(pending.state.assessment.exclusions,undefined);
 const late=response.segments[1];
 await store.putChunk(owner,state.id,late.id,0,'audio/wav',bytes);
 await store.update(owner,state.id,next=>{
  const segment=next.responses[position].segments[1];
  segment.finished=true;segment.chunks[0].stored=true;
  return next;
 });
 const sealed=await store.get(owner,state.id),baseline=sealed.state;
 now=4000;
 const restart=makeEngine(),competing=makeEngine();
 t.after(()=>Promise.all([restart.stop(),competing.stop()]));
 await Promise.all([restart.recover(),competing.recover()]);
 await Promise.all([restart.drain(),competing.drain()]);
 const saved=(await store.get(owner,state.id)).state,report=buildReport(paper,saved,now);
 assert.equal(saved.assessment.status,'complete');
 assert.deepEqual([report.ready,report.assessedCount,report.pendingCount,report.excludedCount],[true,64,0,1]);
 assert.equal(saved.assessment.exclusions[selected.id].failureCode,'interrupted-recording');
 assert.equal(saved.assessment.items[selected.id].recordingInterruption.seconds,2);
 assert.equal(Object.keys(saved.assessment.exclusionOperations).length,1);
 assert.equal(providerCalls,0);
 assert.deepEqual(saved.responses,baseline.responses);
 assert.deepEqual(saved.assessment.snapshot,baseline.assessment.snapshot);
 for(const candidate of paper.questions)if(candidate!==selected)
  assert.deepEqual(saved.assessment.items[candidate.id],baseline.assessment.items[candidate.id]);
 const app=require('express')();
 const service=require('../full-mock/api').installFullMock(app,{directory,paper,now:()=>now,
  verifyToken:token=>[owner,'unrelated-student'].includes(token)?token:null,
  getAccount:async username=>({username,role:'student'}),canPreview:()=>true});
 const server=app.listen(0,'127.0.0.1');
 await require('node:events').once(server,'listening');
 t.after(async()=>{await service.stop();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const get=(route,username)=>fetch('http://127.0.0.1:'+server.address().port+'/api/full-mocks/attempts'+route,{headers:{'x-session-token':username}});
 const history=await (await get('',owner)).json();
 assert.equal(history.find(entry=>entry.id===state.id).ready,true);
 const studentReport=await (await get('/'+state.id+'/report',owner)).json();
 assert.deepEqual([studentReport.ready,studentReport.assessedCount,studentReport.excludedCount],[true,64,1]);
 assert.deepEqual(await (await get('','unrelated-student')).json(),[]);
 assert.equal((await get('/'+state.id+'/report','unrelated-student')).status,404);
 const evidence=digest(saved.assessment.exclusions);
 now=9000;await restart.recover();await restart.drain();
 assert.equal(digest((await store.get(owner,state.id)).state.assessment.exclusions),evidence);
});

test('Missing proof, partial grades and instructor holds cannot trigger automatic publication',()=>{
 const f=fixture(),a=f.state.assessment,job=a.items[f.selected.id],response=f.response;
 response.segments[1].finished=true;response.segments[1].chunks[0].stored=true;
 job.inputHash=inputHash(response);job.reason='interrupted-recording';
 assert.equal(releaseInterrupted(f.state,paper,3000),false);
 job.recordingInterruption={version:INTERRUPTED_VERSION,assemblyVersion,recordingHash:'a'.repeat(64),seconds:2};
 job.stages.content={status:'complete',value:{total:2}};
 assert.equal(releaseInterrupted(f.state,paper,3000),false);
 job.stages={};f.state.instructorReview={version:'instructor-mock-review-v1',status:'awaiting-publication'};
 assert.equal(releaseInterrupted(f.state,paper,3000),false);
 assert.equal(a.exclusions,undefined);
});

test('Ten minutes is measured from eligible work and only changes the progress projection',()=>{
 const {state,selected}=fixture(),job=state.assessment.items[selected.id],startedAt=20000;
 assert.equal(summary(paper,state,startedAt+900000).delayedCount,0);
 state.assessment.status='processing';
 job.assessmentStartedAt=startedAt;
 const before=digest(state);
 assert.equal(summary(paper,state,startedAt+599999).delayedCount,0);
 const result=buildReport(paper,state,startedAt+600000);
 assert.deepEqual([result.ready,result.pendingCount,result.delayedCount,result.excludedCount],[false,1,1,0]);
 assert.equal(result.profiles.overall.practiceIndex,null);
 const renderer=require('../public/full-mock-report');
 const {document}=require('linkedom').parseHTML(renderer.page(result));
 assert.match(document.querySelector('.fm-report-status').textContent,/64 assessed · 1 pending · 0 excluded/);
 assert.match(document.querySelector('#fm-report-overview > p[role=status]').textContent,/taking longer than expected/);
 assert.equal(digest(state),before);
});
