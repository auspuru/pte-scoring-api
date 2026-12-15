'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createStore}=require('../writing-lab-store'),{createPracticeAssessment}=require('../speaking-practice-assessment');

test('Background assessment acknowledges the saved audio, deduplicates grading and serves reads while the grader holds a file lock',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'assessment-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=createStore(null,dir,{table:'speaking_lab_attempts'}),id=randomUUID();
 await store.update('alice',id,()=>({id,status:'draft',recording:{data:'saved audio'}}));
 let finish,started,calls=0;const working=new Promise(r=>started=r),gate=new Promise(r=>finish=r);
 const grader=createPracticeAssessment({store,assess:async(uid,id)=>{calls++;return store.update(uid,id,async a=>{started();await gate;a.status='submitted';a.result={total:3};return a;});}});
 const job=grader.request('alice',id),again=grader.request('alice',id);assert.equal(job,again);
 const pending=await job.pending;assert.equal(pending.recording.data,'saved audio');assert.equal(pending.assessment.status,'pending');await working;
 // A timeout is an assertion, not a simulated successful response.
 let timeout;try{const read=await Promise.race([grader.get('alice',id),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Read blocked on grading')),500);})]);assert.equal(read.assessment.status,'pending');}finally{clearTimeout(timeout);finish();}
 await assert.rejects(grader.get('bob',id),e=>e.status===404);await job.work;
 const complete=await grader.get('alice',id);assert.equal(complete.assessment.status,'complete');assert.equal(complete.result.total,3);assert.equal(calls,1);
});

test('Assessment failure retains audio and an interrupted stale job can be retried',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'assessment-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=createStore(null,dir,{table:'speaking_lab_attempts'}),id=randomUUID();
 await store.update('alice',id,()=>({id,status:'draft',recording:{data:'saved audio'},assessment:{status:'pending',startedAt:1}}));
 const grader=createPracticeAssessment({store,now:()=>700000,assess:async()=>{throw Error('private provider detail');}});
 const interrupted=await grader.get('alice',id);assert.equal(interrupted.assessment.status,'error');assert.equal(interrupted.recording.data,'saved audio');
 await assert.rejects(grader.request('alice',id).work);const failed=await grader.get('alice',id);
 assert.equal(failed.recording.data,'saved audio');assert.equal(failed.assessment.status,'error');assert.doesNotMatch(failed.assessment.error,/private/);
});

const pearson=require('../speaking-pearson-content');
const speakingFluency=require('../speaking-fluency');
const delivery=require('../speaking-delivery');

test('Azure aggregation retains explicit monotone evidence without deriving it from Prosody', () => {
 const chunk=types=>delivery.extractAssessment({NBest:[{
  PronunciationAssessment:{AccuracyScore:91,FluencyScore:93,ProsodyScore:73.1},
  Words:[{Word:'practice',PronunciationAssessment:types&&{Feedback:{Intonation:{ErrorTypes:types}}}}],
 }]});
 const flagged=chunk(['Monotone']),clear=chunk([]),unknown=chunk();
 for(const [chunks,monotone] of [[[flagged,unknown],true],[[clear,clear],false],[[clear,unknown],undefined]]){
  const result=delivery.aggregate(chunks,{bandPolicy:delivery.STRICT_VERSION});
  assert.equal(result.pronunciation.monotone,monotone);
  assert.equal(result.pronunciation.prosody,73.1);
  assert.equal(result.pronunciation.raw,91);
  assert.equal(result.fluency.raw,93);
 }
});

test('The practice pilot scores Prosody as Fluency and preserves the independent pronunciation signal', () => {
 const options={bandPolicy:delivery.PRACTICE_PROSODY_VERSION,questionType:'rs'};
 const chunk={accuracy:96.4,fluency:91.1,prosody:81.6,pronScore:89.2,monotone:true,duration:4e7,weight:4};
 const result=delivery.aggregate([chunk],options);
 assert.equal(result.pronunciation.raw,96.4);
 assert.deepEqual(result.azurePronunciationComparison,{pronunciationComposite:89.2,pronunciationAccuracy:96.4,prosody:81.6});
 assert.equal(result.pronunciation.monotone,true);
 assert.equal(result.fluency.raw,81.6);
 assert.equal(result.fluency.score,2);
 assert.equal(require('../speaking-feedback-view').deliveryTrait(result.fluency,{strictAzure:true}).score90,73.4);
 const partial=delivery.aggregate([chunk,{...chunk,prosody:null}],options);
 assert.equal(partial.pronunciation.score,4);
 assert.equal(partial.pronunciation.pronScore,89.2);
 assert.equal(partial.azurePronunciationComparison,undefined);
 assert.equal(delivery.aggregate([chunk,{...chunk,pronScore:null}],options).pronunciation.pronScore,null);
 assert.equal(partial.fluency.score,null);
 assert.deepEqual(partial.deliveryFailureTraits,['fluency']);
 assert.equal(delivery.aggregate([{...chunk,prosody:0}],options).fluency.score,0);
});

test('Pilot Fluency weights recognized speech and counts chunks with only Prosody', () => {
 const options={bandPolicy:delivery.PRACTICE_PROSODY_VERSION,questionType:'di'};
 const first={accuracy:98,fluency:99,prosody:80,duration:28e7,weight:28};
 const last={accuracy:null,fluency:null,prosody:100,duration:2e7,weight:28};
 const assessed=delivery.aggregate([first,last],options);
 assert.equal(assessed.fluency.raw,81.3);
 assert.equal(assessed.pronunciation.raw,98);
 assert.equal(delivery.aggregate([{...first,prosody:100},{...last,prosody:80}],options).fluency.raw,98.7);
 assert.equal(delivery.aggregate([first,{...last,duration:0}],options).fluency.score,null);
});

test('Pilot practice retries recover missing traits without replacing confirmed marks or evidence',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'prosody-retry-practice-'));
 const express=require('express'),app=express();app.use(express.json());
 const {questions}=require('../content/speaking-bank');
 const question=questions.find(q=>q.type==='rs');
 const assessed=(accuracy,prosody,duration,monotone=false)=>({
  RecognitionStatus:'Success',Duration:duration*1e7,NBest:[{
   PronunciationAssessment:{AccuracyScore:accuracy,FluencyScore:99,ProsodyScore:prosody,PronScore:accuracy===null?null:85},
   Words:[{Word:'students',Offset:1e7,Duration:3e6,PronunciationAssessment:{AccuracyScore:accuracy===94?97:63,Feedback:{Intonation:{ErrorTypes:monotone?['Monotone']:[]}}}},
    {Word:'lecture',Offset:14e6,Duration:4e6,PronunciationAssessment:{AccuracyScore:90}},
    {Word:'missing',Offset:2e7,Duration:3e6,PronunciationAssessment:{ErrorType:'Omission',AccuracyScore:0}}],
  }],
 });
 const cases=[
  {results:[assessed(98,undefined,4),assessed(94,80,4,true)],first:[82.4,undefined],final:[82.4,80.6],monotone:true,hold:false,fraction:1},
  {results:[assessed(null,80,1),assessed(98,80,1)],first:[undefined,undefined],final:[82.4,undefined],monotone:null,hold:true,fraction:.25},
  {results:[assessed(null,90,4,true),assessed(98,80,1)],first:[undefined,85.1],final:[82.4,85.1],monotone:true,hold:false,fraction:1},
  {results:[assessed(null,80,1),assessed(98,undefined,4)],first:[undefined,undefined],final:[82.4,undefined],monotone:null,hold:true,fraction:.25},
  {results:[assessed(null,80,1),assessed(98,90,4)],first:[undefined,undefined],final:[82.4,85.1],monotone:false,hold:false,fraction:1},
 ];
 const calls=cases.map(()=>0);
 let uncertainCalls=0;
 let contentCalls=0;
 const lab=require('../speaking-lab').installSpeakingLab(app,{
  directory,verifyToken:()=> 'alice',getAccount:async()=>({}),deliveryAssessmentAvailable:true,
  gradePearsonContent:async(q,recording,{singleReview})=>{
   contentCalls++;
   return {version:singleReview,recordingHash:recording.hash,total:2,maximum:3,transcript:q.text,
    scoringMode:'ai',contentStatus:'assessed',contentReview:{marks:[2]}};
  },
  assessDelivery:(recording,options)=>{
   const fixture=delivery.pcmData(Buffer.from(recording.data,'base64'))[0];
   assert.equal(options.bandPolicy,delivery.PRONSCORE_PROSODY_VERSION);
   return delivery.assessRecording(recording,{...options,apiKey:'test',endpoint:'https://fixture.invalid',
    request:async()=>{
     if(fixture===cases.length){
      uncertainCalls++;
      throw Error('Connection lost after the request might have started.');
     }
     return {ok:true,json:async()=>cases[fixture].results[calls[fixture]++]};
    }});
  },
 });
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{lab.stopPracticeAssessments();await lab.waitForAssessments();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port+'/api/speaking/attempts';
 const post=async(route,body,type='application/json')=>{
  const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':type},body:type==='application/json'?JSON.stringify(body):body});
  const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;
 };
 for(const type of ['ra','rs','di','rl','sgd','rts']){
  const id=randomUUID(),questionId=questions.find(q=>q.type===type).id;
  await post('',{id,questionId});
  assert.equal((await lab.store.get('alice',id)).deliveryBandPolicy,delivery.PRONSCORE_PROSODY_VERSION);
 }
 const savedDraftId=randomUUID();
 await post('',{id:savedDraftId,questionId:question.id});
 await lab.store.update('alice',savedDraftId,saved=>({...saved,deliveryBandPolicy:delivery.STRICT_VERSION}));
 await post('',{id:savedDraftId,questionId:question.id});
 assert.equal((await lab.store.get('alice',savedDraftId)).deliveryBandPolicy,delivery.STRICT_VERSION);
 const marks=result=>[result.pronunciation?.score90,result.fluency?.score90];
 for(const [index,scenario] of cases.entries()){
  const id=randomUUID();await post('',{id,questionId:question.id});
  await post('/'+id+'/recording',delivery.pcmWav(Buffer.alloc(4*16000*2,index)),'audio/wav');
  await lab.waitForAssessments();
  const first=await (await fetch(base+'/'+id)).json();
  assert.equal(first.assessment.status,'pending');
  assert.equal(first.reviewWords,undefined);
  assert.deepEqual(marks(first.result),scenario.first);
  await require('node:timers/promises').setTimeout(1100);
  await lab.waitForAssessments();
  const final=await (await fetch(base+'/'+id)).json();
  assert.equal(final.assessment.status,'complete');
  assert.equal(final.result.fluencyLabel,'Fluency');
  assert.deepEqual(final.reviewWords,[0,4].includes(index)?[
   {word:'students',start:1,end:1.3,flagged:true},{word:'lecture',start:1.4,end:1.8,flagged:false}
  ]:undefined);
  assert.equal(final.result.pronunciation?.practiceWords,undefined);
  assert.equal(final.result.total,2);
  assert.equal(final.result.azurePronunciationComparison,undefined);
  assert.equal(final.result.prosodyScore90,undefined);
  assert.deepEqual(marks(final.result),scenario.final);
  assert.equal(final.result.prosodyMonotone,scenario.monotone);
  assert.equal(Boolean(final.result.deliveryEvidence.fluencyCoverageHold),scenario.hold);
  assert.equal(final.result.deliveryEvidence.azureRecognizedFraction,scenario.fraction);
  const saved=await lab.store.get('alice',id);
  assert.equal(saved.deliveryBandPolicy,delivery.PRONSCORE_PROSODY_VERSION);
  assert.equal(saved.result.deliveryComparisons.azure.fluency.acousticFluency,99);
  assert.equal(final.result.fluency?.acousticFluency,undefined);
  assert.equal(final.result.pronunciation?.pronScore,undefined);
  if(index===0)assert.deepEqual(saved.result.deliveryComparisons.azure.azurePronunciationComparison,
    {pronunciationComposite:85,pronunciationAccuracy:94,prosody:80});
  const repeated=await post('/'+id+'/submit',{});
  assert.deepEqual(repeated.result,final.result);
  assert.equal(repeated.reviewWords,undefined);
  if(index===0){
   const review=async()=> (await (await fetch(base+'/'+id+'?review=1')).json()).reviewWords;
   await lab.store.update('alice',id,saved=>{
    const trait=saved.result.deliveryComparisons.azure.pronunciation;
    trait.practiceWords[0].accuracy=66;
    trait.practiceWords.push({word:'bad',start:-1,end:1,flagged:true},{word:'<script>',start:1,end:2,flagged:false});
    return saved;
   });
   assert.deepEqual(await review(),final.reviewWords);
   await lab.store.update('alice',id,saved=>{delete saved.result.deliveryComparisons.azure.pronunciation.practiceWords;return saved;});
   assert.deepEqual(await review(),final.reviewWords);
   await lab.store.update('alice',id,saved=>{saved.result.deliveryComparisons.azure.recordingHash='stale';return saved;});
   assert.equal(await review(),undefined);
  }
 }
 assert.deepEqual(calls,cases.map(()=>2));
 assert.equal(contentCalls,cases.length);
 const blockedId=randomUUID();
 await post('',{id:blockedId,questionId:question.id});
 await post('/'+blockedId+'/recording',delivery.pcmWav(Buffer.alloc(4*16000*2,cases.length)),'audio/wav');
 await lab.waitForAssessments();
 const blocked=await (await fetch(base+'/'+blockedId)).json();
 assert.equal(blocked.assessment.status,'error');
 assert.equal(blocked.assessment.retryBlocked,true);
 assert.equal(blocked.result.total,2);
 assert.deepEqual((await post('/'+blockedId+'/submit',{retryAssessment:true})).assessment,blocked.assessment);
 const history=await (await fetch(base)).json();
 assert.equal(history.find(a=>a.id===blockedId).assessment.retryBlocked,true);
 assert.equal(uncertainCalls,1);
});

test('Saved Speaking Practice attempts keep native Fluency and separate Prosody feedback', async t => {
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'strict-speaking-practice-'));
 const express=require('express'),app=express();app.use(express.json());
 const q=require('../content/speaking-bank').questions.find(q=>q.type==='rs');
 let contentCalls=0,azureCalls=0;
 const lab=require('../speaking-lab').installSpeakingLab(app,{
  directory,verifyToken:()=> 'alice',getAccount:async()=>({}),deliveryAssessmentAvailable:true,
  gradePearsonContent:async(question,recording,{singleReview})=>{
   contentCalls++;
   return {version:singleReview,recordingHash:recording.hash,total:2,maximum:3,transcript:question.text,
    scoringMode:'ai',contentStatus:'assessed',contentReview:{marks:[2]}};
  },
  assessDelivery:async(recording,{bandPolicy,locale,previousReview})=>{
   azureCalls++;
   assert.equal(bandPolicy,delivery.STRICT_VERSION);
   assert.equal(locale,'en-US');
   assert.equal(previousReview,undefined);
   const coverageHold=Buffer.from(recording.data,'base64')[0]===7;
   return {deliveryVersion:bandPolicy,deliveryProvider:'azure-speech-pronunciation',
    pronunciation:{score:4,raw:96.4,...(coverageHold?{}:{prosody:81.6,monotone:true})},
    fluency:{score:coverageHold?null:4,raw:coverageHold?100:91.1},deliveryEvidence:{sufficient:true,fluencyCoverageHold:coverageHold},
    ...(coverageHold?{deliveryFailureTraits:['fluency']}:{}),
   };
  }
 });
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{lab.stopPracticeAssessments();await lab.waitForAssessments();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port+'/api/speaking/attempts';
 const post=async(route,body,type='application/json')=>{
  const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':type},body:type==='application/json'?JSON.stringify(body):body});
  const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;
 };
 for(const [audio,expectedFluency,expectedProsody] of [[6,82,73.4],[7,undefined,null]]){
  const id=randomUUID();await post('',{id,questionId:q.id});
  await lab.store.update('alice',id,saved=>({...saved,deliveryBandPolicy:delivery.STRICT_VERSION}));
  const uploaded=await post('/'+id+'/recording',Buffer.alloc(200,audio),'audio/webm');
  assert.equal(uploaded.assessment.status,'pending');
  await lab.waitForAssessments();
  const {assessment,result}=await (await fetch(base+'/'+id)).json();
  assert.equal(assessment.status,'complete');
  assert.equal(result.total,2);
  assert.equal(result.deliveryScale,90);
  assert.equal(result.pronunciation.score90,86.8);
  assert.equal(result.fluency?.score90,expectedFluency);
  assert.equal(result.prosodyScore90,expectedProsody);
  assert.equal(result.prosodyMonotone,expectedProsody==null?null:true);
  assert.deepEqual((await post('/'+id+'/submit',{})).result,result);
 }
 const history=await (await fetch(base)).json();
 assert.equal(history.length,2);
 assert(history.every(attempt=>attempt.result.deliveryScale===90));
 assert.deepEqual([contentCalls,azureCalls],[2,2]);
});

for(const [contentVersion,fluencyPolicy,deliveryBandPolicy] of [
 [pearson.SINGLE_REVIEW_VERSION,speakingFluency.AZURE_CONTENT_VERSION,delivery.EVIDENCE_DELIVERY_VERSION],
 [pearson.SINGLE_REVIEW_VERSION,speakingFluency.AZURE_CONTENT_VERSION,delivery.EVIDENCE_DELIVERY_V2],
 [pearson.SINGLE_REVIEW_VERSION,speakingFluency.AZURE_CONTENT_VERSION,delivery.EVIDENCE_DELIVERY_V3],
 [pearson.SINGLE_REVIEW_V2,speakingFluency.AZURE_CONTENT_V2,delivery.EVIDENCE_DELIVERY_V2],
 [pearson.SINGLE_REVIEW_V3,speakingFluency.AZURE_CONTENT_V3,delivery.EVIDENCE_DELIVERY_V2]
]) test(`Speaking Practice reopens and retries a recording pinned to ${contentVersion} and ${deliveryBandPolicy}`,async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'assessment-api-')),express=require('express'),app=express();app.use(express.json());
 let release,calls=0;const gate=new Promise(r=>release=r),q=require('../content/speaking-bank').questions.find(q=>q.type==='ra');
 let azureCalls=0,fluencyRetries=0;
 const lab=require('../speaking-lab').installSpeakingLab(app,{directory:dir,verifyToken:t=>['alice','bob'].includes(t)?t:null,getAccount:async()=>({}),
  gradePearsonContent:async(question,recording,options)=>{calls++;assert.equal(options.singleReview,contentVersion);await gate;
   return {version:contentVersion,recordingHash:recording.hash,total:2,maximum:pearson.hasRubric(question.type)?require('../speaking-scoring').tokens(q.text).length:0,
    transcript:question.text,scoringMode:'ai',contentStatus:'assessed',contentReview:{marks:[2]}};
  },deliveryAssessmentAvailable:true,assessDelivery:async(recording,{transcript,bandPolicy,locale,question,previousReview} )=>{
   assert.equal(transcript,q.text);assert.equal(bandPolicy,deliveryBandPolicy);assert.equal(locale,undefined);
   if(previousReview){
    fluencyRetries++;assert.equal(question.id,q.id);assert.equal(recording.hash,previousReview.recordingHash);assert.equal(previousReview.deliveryVersion,deliveryBandPolicy);
    assert.equal(previousReview.deliveryEvidence.fluencyCoverageHold,true);
    return {...previousReview,fluency:{score:5},deliveryEvidence:{sufficient:true},deliveryFailureTraits:[]};
   }
   azureCalls++;
   if(azureCalls===1)throw Error('Synthetic Azure outage');
   return {deliveryVersion:deliveryBandPolicy,deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:4,pronScore:84.6},fluency:{score:null},
    deliveryEvidence:{sufficient:true,fluencyCoverageHold:true},deliveryFailureTraits:['fluency']};
  }});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 t.after(async()=>{release();lab.stopPracticeAssessments();await lab.waitForAssessments();await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port+'/api/speaking',id=randomUUID();
 const request=(route,body,user='alice',raw=false)=>fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'x-session-token':user,'Content-Type':raw?'audio/webm':'application/json'},body:body===undefined?undefined:raw?body:JSON.stringify(body),signal:AbortSignal.timeout(2000)});
 await request('/attempts',{id,questionId:q.id});
 await lab.store.update('alice',id,attempt=>({...attempt,fluencyPolicy,deliveryBandPolicy}));
 await request('/attempts/'+id+'/recording',Buffer.alloc(200,3),'alice',true);
 const review=await request('/attempts/'+id+'/submit',{background:true});assert.equal(review.status,202);assert.equal((await review.json()).assessment.status,'pending');
 const again=await request('/attempts/'+id+'/submit',{background:true});assert.equal(again.status,202);
 assert.equal((await (await request('/attempts/'+id)).json()).assessment.status,'pending');
 assert.equal((await (await request('/attempts/'+id+'/recording')).arrayBuffer()).byteLength,200);
 assert.equal((await request('/attempts/'+id+'/recording',undefined,'bob')).status,404);
 release();await lab.waitForAssessments();
 for(const retries of [1,2]){
  const pending=await lab.store.get('alice',id);
  assert.equal(pending.practiceJob.retries,retries);
  assert(pending.practiceJob.nextAt>0);
  await lab.store.update('alice',id,a=>{a.practiceJob.nextAt=0;return a;});
  await lab.waitForAssessments();
 }
 const done=await (await request('/attempts/'+id)).json();assert.equal(done.assessment.status,'complete');assert.equal(done.status,'submitted');
 const recovered=done;
 assert.deepEqual([recovered.result.total,recovered.result.pronunciation.score,recovered.result.fluency.score],[2,4,5]);
 assert.equal(recovered.result.pronunciation.pronScore,84.6);
 assert.equal(calls,1);assert.equal(azureCalls,2);assert.equal(fluencyRetries,1);
 await request('/attempts/'+id+'/submit',{background:true});await lab.waitForAssessments();
 const reopened=await (await request('/attempts/'+id)).json();
 assert.deepEqual(reopened.result,recovered.result);
 assert.equal(calls,1);assert.equal(azureCalls,2);assert.equal(fluencyRetries,1);
});

test('Speaking Practice submits an RTS transcript to the OpenAI content grader and saves its confirmed result', async t => {
 const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'speaking-openai-'));
 const express = require('express'), app = express();
 app.use(express.json());
 const transcript = 'Some pages are missing. Could I have a replacement please?';
 const providerRequests = [];
 const grader = require('../mock-content-assessment').createMockContentAssessment({
  apiKey:'test-key',
  fetch:async (url, options) => {
   const body = JSON.parse(options.body);
   providerRequests.push({url, body});
   return {ok:true, json:async () => ({status:'completed', output:[{
    type:'function_call', name:body.tool_choice.name, status:'completed',
    arguments:JSON.stringify({
     total:6, overview:'The problem and request are clear.', strengths:['A clear request.'], improvements:[],
     communicationAssessment:{
      level:'developed', form:'substantive', goalEvidence_span:[5,10], contextEvidence_span:[1,4],
      developmentEvidence_span:[5,10], ownWordingEvidence_span:[5,10], deductionEvidence_span:[],
      reason:'The problem and requested action are clear and relevant.'
     }
    })
   }]})};
  }
 });
 const lab = require('../speaking-lab').installSpeakingLab(app, {
  directory, verifyToken:token => token === 'alice' ? token : null, getAccount:async () => ({}),
  callModel:grader.speaking, deliveryAssessmentAvailable:false, azureComparisonAvailable:false
 });
 const server = app.listen(0, '127.0.0.1');
 await new Promise(resolve => server.once('listening', resolve));
 t.after(async () => {
  await lab.waitForAssessments();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await fs.rm(directory, {recursive:true, force:true});
 });
 const base = 'http://127.0.0.1:' + server.address().port + '/api/speaking/attempts';
 const id = randomUUID();
 async function post(route, body, expectedStatus = 200) {
  const response = await fetch(base + route, {
   method:'POST', headers:{'x-session-token':'alice', 'Content-Type':'application/json'},
   body:JSON.stringify(body), signal:AbortSignal.timeout(2000)
  });
  assert.equal(response.status, expectedStatus);
  return response.json();
 }
 await post('', {id, questionId:'rts-user-20261124-65'});
 await lab.store.update('alice',id,a=>({...a,fluencyPolicy:undefined}));
 await post('/' + id + '/transcript', {text:transcript, revision:0});
 const submitted = await post('/' + id + '/submit', {background:true}, 202);
 assert.equal(submitted.assessment.status, 'pending');
 await lab.waitForAssessments();
 const saved = await lab.store.get('alice', id);
 assert.equal(saved.assessment.status, 'complete');
 assert.equal(saved.result.contentStatus, 'assessed');
 assert.equal(saved.result.total, 6);
 assert.equal(saved.result.communicationAssessment.ownWordingEvidence, 'Could I have a replacement please?');
 assert.equal(saved.result.pronunciation, null);
 assert.equal(providerRequests.length, 1);
 assert.equal(providerRequests[0].url, 'https://api.openai.com/v1/responses');
 assert.equal(providerRequests[0].body.model, 'gpt-6.1-sol');
 assert.match(providerRequests[0].body.input[0].content, /Some pages are missing/);
});

test('RTS practice keeps usable acoustic evidence when contextual review misses either trait',()=>{
 const {present}=require('../speaking-lab');
 const question=require('../content/speaking-bank').questions.find(q=>q.id==='rts-user-20261124-65');
 const hash='saved-recording';
 for(const trait of ['pronunciation','fluency']){
  const other=trait==='fluency'?'pronunciation':'fluency';
  const azure={status:'assessed',recordingHash:hash,deliveryProvider:'azure-speech-pronunciation',
   deliveryVersion:delivery.EVIDENCE_DELIVERY_V2,deliveryEvidence:{sufficient:true,azureRecognizedFraction:.85},
   deliveryFailureTraits:[trait],[trait]:{score:null,raw:94},[other]:{score:5}};
  const attempt={id:randomUUID(),status:'submitted',questionId:question.id,questionSnapshot:question,
   fluencyPolicy:speakingFluency.AZURE_CONTENT_VERSION,recording:{hash,data:'AA==',mime:'audio/webm'},
   result:{version:pearson.SINGLE_REVIEW_VERSION,recordingHash:hash,total:3,maximum:6,
    scoringMode:'ai',contentReview:{marks:[3]},deliveryComparisons:{azure}}};
  const shown=present(attempt).result;
  assert.equal(shown[trait].score,4);
  assert.match(shown[trait].coaching,/Estimated from the saved recording/);
  assert.equal(shown[other].score,5);
  assert.equal(azure[trait].score,null);
  delete azure[trait].raw;
  assert.equal(present(attempt).result[trait],null);
  azure[trait].raw=94;
  if(trait==='fluency'){
   azure.deliveryEvidence.fluencyCoverageHold=true;
   assert.equal(present(attempt).result[trait],null);
   delete azure.deliveryEvidence.fluencyCoverageHold;
   azure.deliveryEvidence.azureRecognizedFraction=.2;
   assert.equal(present(attempt).result[trait],null);
  }
  azure.deliveryEvidence.sufficient=false;
  assert.equal(present(attempt).result[trait],null);
  azure.deliveryEvidence.sufficient=true;
  azure.recordingHash='different-recording';
  assert.equal(present(attempt).result[trait],null);
 }
});
