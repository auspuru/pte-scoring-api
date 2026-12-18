'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const papers=require('../listening-mock/papers'),session=require('../full-mock/session'),assessment=require('../full-mock/assessment'),adapters=require('../full-mock/adapters'),aggregation=require('../full-mock/aggregation'),reports=require('../full-mock/report');
const {digest}=require('../full-mock/paper'),{fixture}=require('./helpers/auth-server');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
test('All Listening papers retain their original fifteen questions and add the complete oral contribution block',()=>{
 const legacy=require('../content/listening-mocks').mocks;
 for(const paper of papers.registeredPapers()){
  assert.equal(paper.questions.length,34);assert.equal(paper.skipIntroduction,true);assert.equal(paper.questions[0].question.type,'rs');
  const old=legacy.find(p=>p.id===paper.id);
  assert.deepEqual(paper.questions.slice(19).map(c=>c.question.sourceQuestionId),old.questions.map(q=>q.id));
  for(const [i,q]of old.questions.entries())for(const key of ['text','passage','choices','answer','answers','sample','keyPoints'])if(q[key]!==undefined)assert.deepEqual(paper.questions[19+i].question[key],q[key]);
  assert.deepEqual(paper.questions.reduce((counts,c)=>(counts[c.question.type]=(counts[c.question.type]||0)+1,counts),{}),papers.COUNTS);
  const state=session.create(crypto.randomUUID(),paper,1000,{sectionTransitions:true}),view=session.present(state,paper,1000);
  assert.equal(view.scoredQuestionCount,34);assert.equal(view.completedCount,0);assert.equal(view.index,1);assert.equal(view.transition.partCount,2);assert(!view.transition.details.join(' ').includes('unscored'));
  session.beginSection(state,paper,state.transition.id,2000);assert.equal(state.responses[1].type,'rs');assert.equal(state.current.enteredAt,2000);
 }
});
test('Listening recordings have immutable matching bytes and valid neural audio',()=>{
 const checked=new Set();
 for(const paper of papers.registeredPapers())for(const candidate of paper.questions){
  const a=candidate.audio.entry;if(checked.has(a.audioSha256))continue;checked.add(a.audioSha256);
  const bytes=fs.readFileSync(path.join(__dirname,'..',candidate.audio.path));assert.equal(hash(bytes),a.audioSha256);assert.equal(bytes.length,a.bytes);
  assert.equal(require('../scripts/validate-writing-audio').inspectMp3(bytes).valid,true);
  assert(a.voice?.includes('Neural')||a.voices?.every(v=>v.includes('Neural')||/p\d+|ljspeech/.test(v))||/neural|piper/i.test(a.generator||''));
 }
});
function completed(paper){
 const snapshot=assessment.snapshot(assessment.claudeConfiguration(),undefined,paper),state=session.create(crypto.randomUUID(),paper,1000,{assessmentSnapshot:snapshot});
 state.status='submitted';state.submittedAt=2000;state.current=null;
 paper.questions.forEach((candidate,index)=>{
  const response={type:candidate.question.type,answer:['synthetic response'],draft:['synthetic response'],segments:[],sealed:true,status:'saved',reason:'next'};
  state.responses[index+1]=response;
  const maxima=adapters.maxima(candidate.question),total=Object.values(maxima).reduce((n,v)=>n+v,0);
  state.assessment.items[candidate.id]={status:'assessed',inputHash:aggregation.inputHash(response),snapshotHash:state.assessment.snapshotHash,result:{status:'assessed',version:adapters.VERSION,type:candidate.question.type,scores:{...maxima},maxima,total,maximum:total},stages:{}};
 });state.assessment.status='complete';return state;
}
test('Listening reports use the existing Listening profile and hold every missing assessment',()=>{
 const paper=papers.registeredPapers()[0],state=completed(paper),result=aggregation.aggregate(paper,state);
 assert.equal(result.ready,true);assert.equal(result.expectedCount,34);assert.equal(result.assessedCount,34);assert.deepEqual(Object.keys(result.profiles),['listening']);assert.equal(result.profiles.listening.practiceIndex,90);
 const report=reports.buildReport(paper,state,3000);assert.equal(report.items.length,34);assert.equal(report.groups.length,12);assert.equal(report.module,'listening');assert.equal(report.items[0].questionCount,34);
 assert(report.groups.every(g=>g.skills.length===1&&g.skills[0]==='listening'));
 const missing=paper.questions.find(c=>c.question.type==='sst');delete state.assessment.items[missing.id];
 const held=aggregation.aggregate(paper,state);assert.equal(held.ready,false);assert.equal(held.profiles.listening.practiceIndex,null);assert.equal(held.assessedCount,33);
 const deadline=state.submittedAt+20*60*1000;
 assert.equal(reports.summary(paper,state,deadline-1).ready,false);
 const legacy=reports.buildReport(paper,state,deadline);
 assert.equal(legacy.provisional,undefined);assert.equal(legacy.pendingCount,1);
 assert.equal(legacy.excludedCount,0);assert.equal(legacy.profiles.listening.practiceIndex,null);
 assert.equal(aggregation.aggregate(paper,state).ready,false);
 state.responses[1].answer=['changed'];assert.equal(aggregation.aggregate(paper,state).assessedCount,32);
 state.paperHash='0'.repeat(64);assert.throws(()=>aggregation.aggregate(paper,state),{status:503});
});
test('New Listening starts expose all three papers and retain separate readable earlier attempts',{timeout:30000},async t=>{
 const f=await fixture(t),created=(await f.request('/api/test/seed-account',{username:'listening-student',password:'Listening-pass-123',email:'listening-student@example.test'})).body;
 const token=created.token,catalog=await f.request('/api/listening-mocks/catalog',undefined,token);
 assert.equal(catalog.status,200);assert.equal(catalog.body.papers.length,3);assert(catalog.body.papers.every(p=>p.questionCount===34&&p.taskTypeCount===12));
 assert.equal((await f.request('/api/listening-mocks/attempts')).status,401);
 const lab=await f.request('/api/writing-lab/catalog');assert(lab.body.listeningMocks.every(p=>p.questionCount===34));
 const old=await f.request('/api/writing-lab/attempts',{id:crypto.randomUUID(),testId:'listening-mock-1'},token);assert.equal(old.status,200);assert.equal(old.body.questions.length,15);
 for(const paper of catalog.body.papers){
  const id=crypto.randomUUID(),start=await f.request('/api/listening-mocks/attempts',{id,paperId:paper.id,checks:{microphone:true,playback:true}},token);
  assert.equal(start.status,200);assert.equal(start.body.id,id);assert.equal(start.body.scoredQuestionCount,34);assert.equal(start.body.index,1);assert.equal(start.body.transition.title,'Speaking tasks');
 }
 const legacy=await f.request('/api/listening-mocks/legacy-attempts',undefined,token);assert.equal(legacy.body.length,1);assert.equal(legacy.body[0].questionCount,15);
 assert.equal((await f.request('/api/full-mocks/attempts',undefined,token)).body.length,0);
 const current=(await f.request('/api/listening-mocks/attempts',undefined,token)).body;assert.equal(current.length,3);assert(current.every(a=>a.expectedCount===34));
});

test('Listening honours the existing verified missing-recording exclusions and never trusts an arbitrary exclusion',()=>{
 const paper=papers.registeredPapers()[0],state=completed(paper),c=paper.questions[0],job=state.assessment.items[c.id];
 state.assessment.completionPolicy={version:aggregation.COMPLETION_POLICY,snapshotHash:state.assessment.snapshotHash};
 job.status='failed';job.reason='recording-missing';delete job.result;
 assert.equal(aggregation.aggregate(paper,state).ready,false);
 assert.equal(require('../full-mock/exclusions').releaseAvailable(state,paper,3000),true);
 const result=aggregation.aggregate(paper,state);assert.equal(result.ready,true);assert.equal(result.accountedCount,34);assert.equal(result.assessedCount,33);assert.equal(result.excludedCount,1);assert.equal(result.items[0].status,'excluded');assert.equal(result.profiles.listening.practiceIndex,90);
 state.assessment.exclusions[c.id].snapshotHash='invalid';assert.equal(aggregation.aggregate(paper,state).ready,false);
});

function interruptedSubmission(){
 const paper=papers.registeredPapers()[1];
 let state=completed(paper);
 state.assessment.status='needs-attention';
 state.assessment.completionPolicy={version:aggregation.ALL_QUESTIONS_POLICY,snapshotHash:state.assessment.snapshotHash};
 for(const number of [1,13]){
  const response=state.responses[number],id=paper.questions[number-1].id;
  response.segments=Array.from({length:number===1?2:1},()=>({id:crypto.randomUUID(),finished:true,chunkCount:1,chunks:{0:{stored:true}}}));
  state.assessment.items[id]={inputHash:aggregation.inputHash(response),snapshotHash:state.assessment.snapshotHash,
   status:number===1?'pending':'failed',reason:number===1?'interrupted-recording':'transcription-unavailable',
   stages:number===1?{}:{transcription:{status:'failed',uncertain:false,failureCode:'unintelligible_audio'}}};
 }
 Object.assign(state.assessment.items[paper.questions[0].id],{recordingInterruption:{
  version:require('../full-mock/exclusions').INTERRUPTED_VERSION,assemblyVersion:require('../full-mock/recording').VERSION,
  recordingHash:hash('synthetic'),seconds:2}});
 state.assessment.recovery={status:'held'};
 return {paper,state};
}
test('Listening instructor publication retains 32 marks and both recordings after explicit confirmation',async()=>{
 const review=require('../mock-result-review');
 let {paper,state}=interruptedSubmission();
 const before=digest([state.responses,state.assessment.items]);
 const store={get:async()=>({paper,state}),update:async(uid,id,fn)=>state=fn(structuredClone(state))};
 const plan=()=>review.fullPlan(state,paper,3000,'synthetic');
 const act=(action,confirmPublish)=>review.fullAction({store,uid:'synthetic',id:state.id,at:3000,validate(){},queue:assert.fail,
  body:{action,confirmPublish,evidenceHash:plan().evidenceHash,operation:'synthetic-'+action,note:'Two recordings could not be assessed.'}});
 assert.deepEqual(plan().questions.map(q=>q.code),['interrupted-recording','unintelligible_audio']);
 await act('analyse');
 assert.equal(aggregation.aggregate(paper,state).ready,false);
 await assert.rejects(act('publish',false),/Confirm publication/);
 await act('publish',true);
 const result=aggregation.aggregate(paper,state);
 assert.equal(result.ready,true);
 assert.equal(result.assessedCount,32);
 assert.equal(result.excludedCount,2);
 assert.equal(digest([state.responses,state.assessment.items]),before);
 assert.equal(reports.buildReport(paper,state,4000).items.filter(row=>row.status==='excluded').length,2);
});

test('Scoped Listening recovery accepts the previous release once and blocks changed evidence',async()=>{
 const {recover}=require('../listening-mock/review');
 const {paper,state}=interruptedSubmission();
 const now=Date.parse('2026-12-15T03:25:25Z');
 Object.assign(state,{id:'763d4881-7f24-432a-a745-ad43e2aa1cff',submittedAt:now,createdAt:now-2958000});
 const a=state.assessment;
 const pins=require('../content/full-mock/portal-enrolment-compatible-pins.json');
 const index=pins.findIndex(p=>p.previousFiles['full-mock/api.js']);
 assert(index>=0);
 a.snapshot=require('./helpers/sst-coaching-baseline').practiceReleaseBaseline(a.snapshot,pins[index]);
 a.snapshotHash=a.completionPolicy.snapshotHash=digest(a.snapshot);
 for(const job of Object.values(a.items))job.snapshotHash=a.snapshotHash;
 let saved=structuredClone(state);
 const store={get:async(uid,id)=>{
  assert.equal(uid,'parmeet');assert.equal(id,state.id);return {paper,state:structuredClone(saved)};
 },update:async(uid,id,fn)=>saved=await fn(structuredClone(saved))};
 const assessor=assessment.createEngine({store,paper,papers:[paper],providerConfiguration:assessment.claudeConfiguration(),adapters:{assess:assert.fail}});
 const run=()=>recover({store,assessor},now+600000);
 for(const change of [
  s=>s.createdAt-=2000,
  s=>s.assessment.items[paper.questions[12].id].stages.transcription.uncertain=true,
  s=>delete s.assessment.items[paper.questions[0].id].recordingInterruption,
  s=>s.assessment.lease={expiresAt:now+900000},
  s=>s.responses[2].answer=['changed']
 ]){
  saved=structuredClone(state);change(saved);
  const before=digest(saved);
  assert.equal(await run(),'blocked');assert.equal(digest(saved),before);
 }
 saved=structuredClone(state);
 assert.equal(await run(),'published');
 assert.equal(reports.summary(paper,saved).ready,true);
 assert.equal(digest(saved.responses),digest(state.responses));
 assert.equal(digest(saved.assessment.items),digest(state.assessment.items));
 const published=digest(saved);
 assert.equal(await run(),'already-published');assert.equal(digest(saved),published);
});

test('Listening admin API verifies staff, publishes separately and returns owner-only summaries',async t=>{
 const express=require('express'),app=express();app.use(express.json());
 const directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'listening-review-'));
 const {paper,state}=interruptedSubmission();
 let clock=state.submittedAt+1200000-1;
 const service=require('../full-mock/api').installFullMock(app,{directory,now:()=>clock,variant:'listening',paper,papers:[paper],
  verifyToken:token=>token,getAccount:async()=>({role:'student'}),
  requireAdmin:(req,res,next)=>req.headers['x-session-token']==='staff'?next():res.sendStatus(403),
  assessment:{providerConfiguration:assessment.claudeConfiguration(),adapters:{assess:assert.fail}}});
 const server=app.listen(0,'127.0.0.1');
 await require('node:events').once(server,'listening');
 t.after(async()=>{server.close();await service.stop();fs.rmSync(directory,{recursive:true,force:true});});
 await service.store.create('student',state.id,paper,()=>state,()=>1000);
 const admin='/api/admin/listening-mocks/student/'+state.id+'/scoring';
 const summary='/api/listening-mocks/attempts/'+state.id+'/summary';
 const call=(url,token,body)=>fetch('http://127.0.0.1:'+server.address().port+url,{
  headers:{'x-session-token':token,'content-type':'application/json'},method:body?'POST':'GET',body:JSON.stringify(body)});
 assert.equal((await call(admin,'student')).status,403);
 assert.equal((await call(admin+'/review','student',{})).status,403);
 assert.equal((await call(summary,'other')).status,404);
 assert.equal((await (await call(summary,'student')).json()).ready,false);
 clock++;
 const waiting=await (await call(summary,'student')).json();
 assert.equal(waiting.ready,false);assert.equal(waiting.pendingCount,2);assert.equal(waiting.provisional,undefined);
 const details=await (await call(admin,'staff')).json();
 assert.equal(details.assessedCount,32);
 const analyse=await call(admin+'/review','staff',{action:'analyse',operation:'analyse-test',evidenceHash:details.review.evidenceHash});
 assert.equal(analyse.status,200);
 const plan=(await analyse.json()).review;
 assert.equal(plan.canPublish,true);
 const body={action:'publish',operation:'publish-test',note:'Two recordings excluded after review.',evidenceHash:plan.evidenceHash};
 assert.equal((await call(admin+'/review','staff',body)).status,400);
 assert.equal((await call(admin+'/review','staff',{...body,confirmPublish:true})).status,200);
 const result=await (await call(summary,'student')).json();
 assert.equal(result.ready,true);assert.equal(result.assessedCount,32);assert.equal(result.excludedCount,2);
 assert(Number.isFinite(result.profiles.listening.practiceIndex));
 const report=await (await call(summary.replace('/summary','/report'),'student')).json();
 assert.equal(report.items.filter(item=>item.status==='excluded'&&item.exclusion?.note).length,2);
});

if(process.env.FULL_MOCK_TEST_DATABASE_URL)test('Two Listening workers publish one exact submission once in PostgreSQL',async t=>{
 const db=await require('./helpers/full-mock-systems').database(t);
 const {paper,state}=interruptedSubmission(),uid='parmeet',id='763d4881-7f24-432a-a745-ad43e2aa1cff';
 const now=Date.parse('2026-12-15T03:25:25Z');
 Object.assign(state,{id,submittedAt:now,createdAt:now-2958000});
 await db.first.query('INSERT INTO accounts(username) VALUES ($1)',[uid]);
 const stores=[db.first,db.pool()].map(pool=>require('../full-mock/store').createStore({pool,namespace:'listening_mock'}));
 await stores[0].create(uid,id,paper,()=>state,()=>now);
 const run=store=>require('../listening-mock/review').recover({store,assessor:assessment.createEngine({
  store,paper,papers:[paper],providerConfiguration:assessment.claudeConfiguration(),adapters:{assess:assert.fail}
 })},now+600000);
 assert.deepEqual((await Promise.all(stores.map(run))).sort(),['already-published','published']);
 const saved=await stores[1].get(uid,id);
 assert.equal(reports.summary(saved.paper,saved.state).ready,true);
 assert.equal(digest(saved.state.assessment.items),digest(state.assessment.items));
 assert.equal(digest(saved.state.responses),digest(state.responses));
});

test('Listening uses adjusted spoken scores on all papers and preserves content-only ASQ',()=>{
 const all=papers.registeredPapers(),delivery=require('../speaking-delivery');
 const engine=assessment.createEngine({store:{},paper:all[0],papers:all,prosodyDelivery:true});
 for(const paper of all){
  const snapshot=engine.snapshotFor(paper);
  assert.equal(snapshot.configuration.delivery.version,delivery.PRONSCORE_PROSODY_VERSION);
  assert(snapshot.scoringSources.files['speaking-intonation.js']);
  const state=completed(paper);
  state.assessment.snapshot=structuredClone(snapshot);
  state.assessment.snapshotHash=digest(snapshot);
  const eligible=paper.questions.filter(c=>['rs','rl','sgd'].includes(c.question.type));
  assert.equal(eligible.length,14);
  for(const c of paper.questions){
   const job=state.assessment.items[c.id];
   job.snapshotHash=state.assessment.snapshotHash;
   if(c.question.type==='asq')assert.deepEqual(job.result.maxima,{content:1});
  }
  const before=aggregation.aggregate(paper,state);
  for(const c of eligible){
   const job=state.assessment.items[c.id];
   job.result=adapters.result(c.question,{...job.result.scores,pronunciation:4.4,fluency:4.4});
  }
  const after=aggregation.aggregate(paper,state);
  assert(after.ready);
  assert(after.profiles.listening.practiceIndex<before.profiles.listening.practiceIndex);
  const version=require('../speaking-intonation').VERSION;
  assert.equal(snapshot.scoringSources.files['full-mock/intonation-aggregate.js'].version,version);
  for(const c of eligible){
   const long=c.question.type!=='rs';
   state.assessment.items[c.id].stages.delivery={status:'complete',intonationShadow:{version,
    holistic:{span:4,long,eligible:long,consistent:false,loud:1,targets:10}}};
  }
  const conservative=aggregation.aggregate(paper,state);
  assert(conservative.profiles.listening.practiceIndex<after.profiles.listening.practiceIndex);
  assert.deepEqual(conservative.groups,after.groups);
  assert.deepEqual(aggregation.aggregate(paper,state),conservative);
  for(const key of Object.keys(papers.COUNTS)){
   if(['rs','rl','sgd'].includes(key))assert(after.groups[key].earned<before.groups[key].earned);
   else assert.deepEqual(after.groups[key],before.groups[key]);
  }
 }
});

test('Listening history isolates unverified submissions without hiding scores, bypassing access or swallowing storage failures',async t=>{
 const app=require('express')(),paper=papers.registeredPapers()[0],valid=completed(paper);
 const directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'listening-history-'));
 const service=require('../full-mock/api').installFullMock(app,{directory,now:()=>3000,variant:'listening',paper,papers:[paper],
  verifyToken:token=>token,getAccount:async()=>({role:'student'})});
 const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
 t.after(async()=>{server.closeAllConnections();server.close();await service.stop();fs.rmSync(directory,{recursive:true,force:true});});
 const call=(suffix='',token='student')=>fetch('http://127.0.0.1:'+server.address().port+'/api/listening-mocks/attempts'+suffix,
  {headers:{'x-session-token':token}});
 const copy=()=>({...structuredClone(valid),id:crypto.randomUUID()});
 const badPaper=copy(),badSnapshot=copy(),hidden=copy(),held=copy(),missing=copy();
 badPaper.paperHash='incorrect';
 badSnapshot.assessment.snapshotHash='incorrect';
 hidden.preview=true;
 held.instructorReview={version:require('../mock-result-review').VERSION,status:'pending'};
 delete missing.assessment.snapshot;
 for(const s of [badPaper,badSnapshot,hidden,held,missing,valid])await service.store.create('student',s.id,paper,()=>s,1000);
 const result=await call();assert.equal(result.status,200);
 const history=await result.json(),row=a=>history.find(item=>item.id===a.id);
 assert.equal(history.length,5);assert.equal(row(hidden),undefined);
 assert.equal(row(held).ready,false);assert.equal(row(held).assessmentStatus,'awaiting-instructor');
 assert.deepEqual(row(valid),reports.summary(paper,valid,3000));
 assert.equal(row(valid).profiles.listening.practiceIndex,90);
 for(const s of [badPaper,badSnapshot,missing]){
  assert.equal(row(s).assessmentStatus,'version-mismatch');
  assert.equal(row(s).ready,false);assert.equal(row(s).profiles,undefined);
  assert.equal(row(s).durationSeconds,1);
  assert.equal((await call('/'+s.id+'/summary')).status,503);
  assert.equal((await call('/'+s.id+'/report')).status,503);
  assert.deepEqual((await service.store.get('student',s.id)).state,s);
 }
 assert.deepEqual(await (await call('','other')).json(),[]);
 assert.equal((await call('','')).status,401);
 service.store.get=async()=>{throw Object.assign(Error('Storage unavailable'),{status:503});};
 assert.equal((await call()).status,503);
});
