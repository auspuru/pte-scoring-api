'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const bank=require('../content/speaking-mocks'),{installSpeakingMock,timing}=require('../speaking-mock'),whole=require('../speaking-mock-overall');
const gpt=require('../gpt-speaking-delivery'),express=require('express');
const top=()=>({status:'scored',pattern:'minor_slips',overallImpact:'none',score:5,reason:'Clear, connected delivery across the recordings, with isolated harmless slips.',nextStep:'Keep the natural phrasing.',evidence:[{recording:1,start:1,end:2,kind:'strength',phrase:'clear phrasing',observation:'The phrase is readily understood.',impact:''}]});
const raw=()=>({assessable:true,overallScore:90,summary:'Generally clear and connected speech throughout the mock.',pronunciation:top(),fluency:top()});

test('The speaking paper has full task counts, an unscored introduction and only existing verified audio',async()=>{
  assert.equal(bank.papers.length,10);
  for(const [index,p] of bank.papers.entries()){
  const expanded=index>=6, count=expanded?31:27;
  assert.equal(p.questionCount,count);assert.equal(p.questions.length,count+1);
  assert.deepEqual(Object.fromEntries(Object.keys(require('../content/speaking-bank').types).map(type=>[type,p.questions.filter(q=>q.type===type).length])),{ra:expanded?7:6,rs:expanded?12:10,di:expanded?6:5,rl:2,sgd:2,rts:2});
  assert.equal(new Set(p.questions.map(q=>q.id)).size,count+1);
  for(const q of p.questions){
    assert(q.instruction);assert(q.seconds>0);
    if(q.type==='ra')assert(q.text.split(/\s+/u).length<=60);
    if(q.imageUrl)assert((await fs.stat(path.join(__dirname,'..','public',q.imageUrl))).size>100);
    if(q.type==='di'){assert.match(q.imageUrl,/^\/assets\/(di-predictions-\d{8}|speaking-mocks-20261110|speaking-mock-4-20261111|speaking-mock-5-20261111)\//);assert(q.predictionSource?.sourceId||q.contentOrigin?.sourceId);assert(q.sample);assert(q.facts?.length);assert.equal(bank.publicQuestion(q).imageUrl,q.imageUrl);}
    if(q.audioSource){const file=q.audioSource.folder==='approved'?require('../approved-audio').fileFor(q.audioSource.id).file:path.join(__dirname,'..','content',q.audioSource.folder==='speaking'?'speaking-audio':'writing-audio',q.audioSource.id+'.mp3');assert((await fs.stat(file)).size>100);}
    const shown=bank.publicQuestion(q);assert.equal(shown.facts,undefined);assert.equal(shown.reference,undefined);assert.equal(shown.sample,undefined);
    if(['rs','rl','sgd'].includes(q.type))assert.equal(shown.text,undefined);
  }
  }
  for(const type of ['ra','rs','di']){const items=bank.papers.flatMap(p=>p.questions.filter(q=>q.type===type));assert.equal(new Set(items.map(q=>q.id)).size,items.length);}
  assert(bank.catalogue().every(p=>!p.questions));
  for(const type of ['ra','rs','di','rl','sgd','rts'])assert(gpt.applies({type}));
});

test('Overall review sends every original audio clip without question marks, transcripts or metadata',async()=>{
  let calls=0;
  const recordings=Array.from({length:27},(_,i)=>({mime:'audio/webm',data:'audio-'+i,hash:'hash-'+i,individualScore:i===0?0:90,feedback:'DO_NOT_SEND',questionText:'DO_NOT_SEND',transcript:'DO_NOT_SEND'}));
  const result=await whole.assess(recordings,{apiKey:'test-only',expectedCount:27,convert:async r=>({data:Buffer.from(r.data).toString('base64'),seconds:8}),request:async(url,args)=>{
    calls++;const body=JSON.parse(args.body),content=body.messages[1].content;
    assert.equal(content.filter(c=>c.type==='input_audio').length,27);assert.equal(body.store,false);assert.equal(body.model,gpt.MODEL);
    assert(!args.body.includes('DO_NOT_SEND'));assert(!args.body.includes('individualScore'));assert.match(body.messages[0].content,/Do not average/);
    return {ok:true,json:async()=>({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{function:{name:'record_mock_delivery',arguments:JSON.stringify(raw())}}]}}]})};
  }});
  assert.equal(calls,1);assert.equal(result.overallScore,90,'One zero individual mark cannot lower an independently assessed whole-test score.');assert.equal(result.pronunciation.score,5);
});

test('One weak answer cannot substantiate a recurring whole-test difficulty',()=>{
  const value=raw();value.overallScore=75;value.fluency={...top(),score:4,pattern:'recurring_difficulty',overallImpact:'noticeable',evidence:[
    {...top().evidence[0],kind:'score-impact',impact:'The flow is interrupted.'},
    {...top().evidence[0],start:4,end:5,kind:'score-impact',impact:'The flow is interrupted again.'}
  ]};
  assert.throws(()=>whole.normalize(value,[8,8,8]),/single answer/);
  value.fluency.evidence[1].recording=2;assert.equal(whole.normalize(value,[8,8,8]).fluency.score,4);
  value.fluency.evidence[1].end=9;assert.throws(()=>whole.normalize(value,[8,8,8]),/Unsupported/);
});

test('A clear independent whole-test review cannot claim a lower overall band with no score-impact evidence',()=>{
  const value=raw();value.overallScore=75;
  assert.throws(()=>whole.normalize(value,[8,8,8]),{validationIssue:'overall_band_conflict'});
  for(const score of [85,88,90]){value.overallScore=score;assert.equal(whole.normalize(value,[8,8,8]).overallScore,score);}
  assert(whole.PROMPT.startsWith(require('../delivery-rubric').instructions));
  assert.match(whole.PROMPT,/must not lower either trait or the overall band/);
});

test('Whole-test timestamps remain local and numeric strings cannot corrupt offsets',()=>{
 const value=raw();value.pronunciation.evidence[0]={...top().evidence[0],recording:2,start:'1',end:'2'};
 const result=whole.normalize(value,[8,8,8]);assert.equal(result.pronunciation.score,5);assert.equal(result.pronunciation.evidence[0].start,1);assert.equal(result.pronunciation.evidence[0].end,2);
 value.pronunciation.evidence[0].end=99;
 assert.throws(()=>whole.normalize(value,[8,8,8]),error=>{assert.deepEqual(error.evidenceIssue,{trait:'pronunciation',recording:2,start:1,end:99,durationSeconds:8,reason:'timestamp_range'});return true;});
});

test('Overall review labels every clip and permits one evidence-only repair without individual marks',async()=>{
 let calls=0;const recordings=Array.from({length:8},(_,i)=>({data:'clip-'+i,individualScore:90,transcript:'PRIVATE_TRANSCRIPT'}));
 const result=await whole.assess(recordings,{apiKey:'test-only',convert:async r=>({data:r.data,seconds:8}),request:async(_,args)=>{
   calls++;const body=JSON.parse(args.body),content=body.messages[1].content;
   assert.equal(content.filter(c=>c.type==='input_audio').length,8);
   const labels=content.filter(c=>c.type==='text'&&c.text.includes('start_of_this_recording'));assert.equal(labels.length,8);
   assert.deepEqual(labels.map(c=>JSON.parse(c.text).recording),[1,2,3,4,5,6,7,8]);assert(!args.body.includes('PRIVATE_TRANSCRIPT'));assert(!args.body.includes('individualScore'));
   if(calls===2){assert.match(content.at(-1).text,/timestamp_range/);assert.match(content.at(-1).text,/No prior score is supplied/);assert(!content.at(-1).text.includes('overallScore'));}
   const value=raw();if(calls===1)value.pronunciation.evidence[0].end=99;
   return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{tool_calls:[{function:{name:'record_mock_delivery',arguments:JSON.stringify(value)}}]}}]})};
 }});
 assert.equal(result.overallScore,90);assert.equal(result.providerCalls,2);assert.equal(calls,2);
});

test('Unrepaired overall evidence fails closed after two calls and provider errors never trigger a paid retry',async()=>{
 let calls=0;
 await assert.rejects(whole.assess(Array.from({length:8},()=>({data:'clip'})),{apiKey:'test-only',convert:async()=>({data:'clip',seconds:8}),request:async()=>{
   calls++;const value=raw();value.pronunciation.evidence[0].end=99;return {ok:true,json:async()=>({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{function:{name:'record_mock_delivery',arguments:JSON.stringify(value)}}]}}]})};
 }}),{code:'WHOLE_VALIDATION'});assert.equal(calls,2);
 calls=0;await assert.rejects(whole.assess(Array.from({length:8},()=>({data:'clip'})),{apiKey:'test-only',convert:async()=>({data:'clip',seconds:8}),request:async()=>{calls++;return {ok:false,status:429,json:async()=>({error:{code:'insufficient_quota'}})};}}),{providerStatus:429});assert.equal(calls,1);
});

test('Complete audio tool calls and JSON replies with finish_reason stop retain the validated overall score',()=>{
 const durations=[8,8,8],call={type:'function',function:{name:'record_mock_delivery',arguments:JSON.stringify(raw())}};
 for(const choice of [
   {finish_reason:'tool_calls',message:{tool_calls:[call]}},
   {finish_reason:'stop',message:{tool_calls:[call]}},
   {finish_reason:'stop',message:{content:'```json\n'+JSON.stringify(raw())+'\n```'}}
 ])assert.equal(whole.parseReview(choice,durations).overallScore,90);
 assert.throws(()=>whole.parseReview({finish_reason:'length',message:{tool_calls:[call]}},durations),{code:'WHOLE_TRUNCATED'});
 assert.throws(()=>whole.parseReview({finish_reason:'stop',message:{tool_calls:[{...call,function:{...call.function,name:'wrong_function'}}]}},durations),{code:'WHOLE_INCOMPLETE'});
 const invalid=raw();invalid.pronunciation.evidence[0].end=99;
 assert.throws(()=>whole.parseReview({finish_reason:'stop',message:{content:JSON.stringify(invalid)}},durations),{code:'WHOLE_VALIDATION'});
});

test('Overall provider failures retain safe request details while redacting credentials and audio',async()=>{
 await assert.rejects(whole.assess(Array.from({length:8},()=>({data:'test'})),{apiKey:'test-only',convert:async()=>({data:'test',seconds:8}),request:async()=>({ok:false,status:400,json:async()=>({error:{code:'invalid_request',param:'tools[0]',message:'Invalid request sk-secret-key '+ 'a'.repeat(100)}})})}),error=>{
   const info=whole.diagnostic(error);assert.equal(info.providerStatus,400);assert.equal(info.providerCode,'invalid_request');assert.equal(info.providerParam,'tools[0]');
   assert(!JSON.stringify(info).includes('sk-secret-key'));assert(!JSON.stringify(info).includes('a'.repeat(100)));return true;
 });
});

test('Missing recording evidence withholds an overall score without paid calls',async()=>{
  const result=await whole.assess([{data:'one'}],{expectedCount:27,apiKey:'test',request:()=>{throw Error('Must not call');}});
  assert.equal(result.status,'unassessed');assert.equal(result.overallScore,null);
});

test('Full speaking mock persists recordings, isolates accounts, locks responses and grades independently',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-mock-')),app=express();app.use(express.json());let now=1000000,itemCalls=0,overallCalls=0;
  const {store,waitForJobs}=installSpeakingMock(app,{directory,verifyToken:token=>['alice','bob'].includes(token)?token:null,getAccount:async()=>({}),now:()=>now,gptAvailable:true,azureAvailable:true,
    gradeResponse:async(q,recording)=>{itemCalls++;return {transcript:'Saved student speech.',content:{scoringMode:'ai',total:itemCalls===1?0:require('../speaking-mock-report').contentMaximum(q),maximum:require('../speaking-mock-report').contentMaximum(q)},gpt:{status:'assessed',pronunciation:{score:5},fluency:{score:5}},azure:{status:'assessed',pronunciation:{score:4},fluency:{score:4,fluencyPolicy:require('../speaking-fluency').QUICK_RECOVERY_VERSION}}};},
    assessOverall:async(recordings,options)=>{overallCalls++;assert.equal(recordings.length,27);assert.equal(options.expectedCount,27);assert(recordings.every(r=>Object.keys(r).sort().join(',')==='data,hash,mime'));return {status:'assessed',overallScore:90};}});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port+'/api/speaking-mocks';
  async function request(route,body,user='alice',binary=false){const r=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'x-session-token':user,'Content-Type':binary?'audio/webm':'application/json'},body:body===undefined?undefined:binary?body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
  const id=crypto.randomUUID();let a=(await request('/attempts',{id,paperId:'speaking-mock-1',results:[{overallScore:90}]})).body;
  assert.equal(a.overall,null);assert.equal(a.responses,undefined);assert.equal(a.question.type,'intro');assert.equal(a.deadline-a.startedAt,40*60000);
  assert.equal((await store.get('alice',id)).assessmentProfile.deliveryPolicy,require('../speaking-delivery').VERSION);
  assert.equal((await store.get('alice',id)).assessmentProfile.deliveryBandPolicy,require('../speaking-delivery').STRICT_VERSION);
  assert.equal((await store.get('alice',id)).assessmentProfile.fluencyPolicy,require('../speaking-fluency').SECOND_REVIEW_VERSION);
  assert.equal((await store.get('alice',id)).assessmentProfile.rtsContentPolicyVersion,require('../situation-content-policy-developed').VERSION);
  await store.update('alice',id,value=>{value.deadline=value.startedAt+36*60000;return value;});
  assert.equal((await request('/attempts',{id,paperId:'speaking-mock-1'})).body.deadline-a.startedAt,36*60000,'An existing attempt retains its original clock.');
  assert.equal((await request('/attempts/'+id,undefined,'bob')).status,404);assert.equal((await request('/attempts/'+id,undefined,'')).status,401);
  assert.equal((await request('/attempts/'+id+'/recordings/0',Buffer.alloc(200,1),'alice',true)).status,409);
  assert.equal((await request('/attempts/'+id+'/reattempt',{id:crypto.randomUUID()})).status,409);
  for(let index=0;index<a.totalItems;index++){
    a=(await request('/attempts/'+id+'/begin',{index})).body;now=a.timing.recordingAt+500;
    const data=Buffer.alloc(200,index+1);
    a=(await request('/attempts/'+id+'/recordings/'+index,data,'alice',true)).body;assert.equal(a.timing.phase,'completed');
    assert.equal((await request('/attempts/'+id+'/recordings/'+index,data,'alice',true)).status,200);
    assert.equal((await request('/attempts/'+id+'/recordings/'+index,Buffer.alloc(200,99),'alice',true)).status,409);
    a=(await request('/attempts/'+id+'/next',{index,overallScore:90})).body;
  }
  assert.equal(a.status,'submitted');await waitForJobs();
  a=(await request('/attempts/'+id)).body;assert.equal(a.overall,null);assert.equal(a.speakingReport.azure.assessedCount,27);assert(a.speakingReport.azure.overallScore<90);assert.equal(a.grading.status,'complete');assert.equal(itemCalls,27);assert.equal(overallCalls,0);
  assert.equal(a.responses.filter(r=>r.question.type!=='intro').length,27);assert.equal(a.responses[0].content,null);assert.equal(a.responses[1].content.total,0);
  assert.equal(a.responses[1].providers.azure.pronunciation.score,4);assert.equal(a.responses[1].providers.gpt,undefined);
  await request('/attempts/'+id+'/retry',{});await waitForJobs();assert.equal(overallCalls,0,'Task-weighted totals never request a separate whole-audio judgment.');assert.equal(itemCalls,27,'Successful individual assessments are reused.');
  assert.equal((await request('/attempts/'+id+'/recordings/2',Buffer.alloc(200,99),'alice',true)).status,409);
  const saved=await store.update('alice',id,value=>{value.questions[1].title='The exact saved question';
    delete value.assessmentProfile.rtsContentPolicyVersion;
    const old=require('../content/di-user-predictions.json').find(q=>q.id==='di-pred-3000186'),image=value.questions.find(q=>q.id===old.id);
    image.facts=structuredClone(old.facts);image.visual=structuredClone(old.visual);image.sample=old.sample;delete image.imageReference;delete image.optionalFactIndices;return value;});assert(saved.responses.every(r=>r.recording.hash));
  const before=JSON.stringify(saved),newId=crypto.randomUUID();now+=10000;
  assert.equal((await request('/attempts/'+id+'/reattempt',{id:newId},'bob')).status,404);
  assert.equal((await request('/attempts/'+id+'/reattempt',{id})).status,409);
  assert.equal((await request('/attempts/'+id+'/reattempt',{})).status,400);
  const fresh=(await request('/attempts/'+id+'/reattempt',{id:newId,overallScore:90})).body;
  assert.equal(fresh.id,newId);assert.equal(fresh.reattemptOf,id);assert.equal(fresh.status,'active');assert.equal(fresh.index,0);assert.equal(fresh.overall,null);
  assert.equal(fresh.deadline-fresh.startedAt,40*60000);assert.equal(saved.deadline-saved.startedAt,36*60000);assert(fresh.startedAt>saved.startedAt);
  const copy=await store.update('alice',newId,value=>value);assert.deepEqual(copy.questions,bank.reattemptQuestions(saved));assert.deepEqual(copy.responses,[]);assert.equal(copy.grading,undefined);
  assert.equal(copy.assessmentProfile.rtsContentPolicyVersion,require('../situation-content-policy-developed').VERSION);
  assert(copy.questions.find(q=>q.id==='di-pred-3000186').imageReference);assert.equal(saved.questions.find(q=>q.id==='di-pred-3000186').imageReference,undefined);
  assert.equal((await request('/attempts/'+id+'/reattempt',{id:newId})).body.id,newId,'Network retries reuse the same new attempt.');
  assert.equal(JSON.stringify(await store.update('alice',id,value=>value)),before,'Reattempting preserves the prior recordings and result.');
  assert.equal(itemCalls,27);assert.equal(overallCalls,0);
  for(const paper of bank.papers.slice(1)){const created=(await request('/attempts',{id:crypto.randomUUID(),paperId:paper.id})).body;assert.equal(created.paperId,paper.id);assert.equal(created.questionCount,paper.questionCount);assert.equal(created.deadline-created.startedAt,40*60000);}

});

test('The mock clock follows preparation, saved audio, response time and completion',()=>{
  const q=bank.papers[0].questions.find(q=>q.type==='rl'),a={questions:[q],responses:[],index:0,status:'active',questionStartedAt:1000};
  const start=timing(a,1000);assert.equal(start.phase,'instructions');assert.equal(timing(a,start.audioAt+1).phase,'listening');assert.equal(timing(a,start.prepAt+1).phase,'preparing');assert.equal(timing(a,start.recordingAt+1).phase,'recording');assert.equal(timing(a,start.endsAt+1).phase,'expired');
  a.responses[0]={recording:{}};assert.equal(timing(a,start.endsAt+1).phase,'completed');
});
test('Repeat Sentence reserves its beep interval before the full response window',()=>{
  const q=bank.papers[0].questions.find(q=>q.type==='rs'),a={questions:[q],responses:[],index:0,status:'active',questionStartedAt:1000};
  const t=timing(a,1000);assert.equal(t.recordingAt-t.prepAt,300);assert.equal(t.endsAt-t.recordingAt,15000);assert.equal(timing(a,t.cueAt+1).phase,'cue');
  const legacy=structuredClone(a);delete legacy.questions[0].startCueMs;assert.equal(timing(legacy,1000).recordingAt,t.prepAt,'Already-started legacy snapshots retain their clock.');
});
test('Playback-driven timing waits for the actual audio end before preparation, without changing legacy clocks',()=>{
 const q=bank.papers[0].questions.find(q=>q.type==='rl'),a={questions:[q],responses:[],index:0,status:'active',questionStartedAt:1000,questionTimingVersion:2};
 const waiting=timing(a,200000);assert.equal(waiting.phase,'listening');assert.equal(waiting.recordingAt,null);assert.equal(waiting.endsAt,null);
 a.promptFinishedAt=200000;const ready=timing(a,200001);assert.equal(ready.phase,'preparing');assert.equal(ready.recordingAt,210000);assert.equal(ready.endsAt,250000);
 const legacy={...a};delete legacy.questionTimingVersion;assert.equal(timing(legacy,200001).phase,'expired');
});
test('Prompt-end receipts enforce account, active question, minimum duration and idempotence before accepting recordings',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-playback-')),app=express();app.use(express.json());let now=1000000;
 const lab=installSpeakingMock(app,{directory,verifyToken:t=>['alice','bob'].includes(t)?t:null,getAccount:async()=>({}),now:()=>now});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(async()=>{await lab.waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const id=crypto.randomUUID(),q=bank.papers[0].questions.find(q=>q.type==='rl');await lab.store.update('alice',id,()=>({id,questions:[q],responses:[],index:0,status:'active',startedAt:now,deadline:now+600000,questionCount:1}));
 const request=async(route,body,user='alice',raw=false)=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts/'+id+route,{method:'POST',headers:{'x-session-token':user,'Content-Type':raw?'audio/webm':'application/json'},body:raw?body:JSON.stringify(body)});return{status:response.status,body:await response.json()};};
 await request('/begin',{index:0,timingVersion:2});assert.equal((await request('/playback',{index:0})).status,409);
 now+=3000+q.audioSeconds*1000+5000;assert.equal((await request('/recordings/0',Buffer.alloc(200),'alice',true)).status,409);
 assert.equal((await request('/playback',{index:0},'bob')).status,404);assert.equal((await request('/playback',{index:1})).status,409);
 const first=await request('/playback',{index:0});assert.equal(first.status,200);assert.equal(first.body.timing.phase,'preparing');assert.equal(first.body.serverNow,now);
 now+=1000;assert.equal((await request('/playback',{index:0})).body.timing.recordingAt,first.body.timing.recordingAt);
 assert.equal((await request('/recordings/0',Buffer.alloc(200),'alice',true)).status,409);now=first.body.timing.recordingAt+1;
 assert.equal((await request('/recordings/0',Buffer.alloc(200),'alice',true)).status,200);
});
test('Only a reattempt can skip prompt audio and its full recording window starts after preparation',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-skip-audio-')),app=express();app.use(express.json());let now=1000000;
 const lab=installSpeakingMock(app,{directory,verifyToken:t=>t==='alice'?'alice':null,getAccount:async()=>({}),now:()=>now});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(async()=>{await lab.waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const q=bank.papers[0].questions.find(q=>q.type==='rl'),id=crypto.randomUUID();
 await lab.store.update('alice',id,()=>({id,questions:[q],responses:[],index:0,status:'active',startedAt:now,deadline:now+600000,questionCount:1}));
 const request=async(route,body)=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts/'+id+route,{method:'POST',headers:{'x-session-token':'alice','Content-Type':'application/json'},body:JSON.stringify(body)});return{status:response.status,body:await response.json()};};
 await request('/begin',{index:0,timingVersion:2});
 assert.equal((await request('/skip-audio',{index:0})).status,409);
 await lab.store.update('alice',id,a=>{a.reattemptOf=crypto.randomUUID();return a;});
 assert.equal((await request('/skip-audio',{index:1})).status,409);
 const skipped=await request('/skip-audio',{index:0});assert.equal(skipped.status,200);
 assert.equal(skipped.body.timing.phase,'preparing');assert.equal(skipped.body.timing.recordingAt,now+q.preparation*1000);
 now+=1000;assert.equal((await request('/skip-audio',{index:0})).body.timing.recordingAt,skipped.body.timing.recordingAt);
});
test('all mock DI placements use source-verified original images and reattempts replace legacy photos without editing saved work',()=>{
 const fs=require('node:fs'),path=require('node:path'),manifest=require('../content/di-reference-manifest.json');
 for(const paper of bank.papers)for(const q of paper.questions.filter(q=>q.type==='di')){
  assert(bank.suppliedMockImage(q));assert.notEqual(q.imageCategory,'photo');assert(q.predictionSource?.suppliedFile||q.contentOrigin?.sourceUrl);
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../public',q.imageUrl))).digest('hex'),manifest.entries[q.id].source.sha256);
 }
 const original={paperId:'speaking-mock-2',questions:structuredClone(bank.papers[1].questions),responses:[{recording:{hash:'saved-audio'}}]};
 const index=original.questions.findLastIndex(q=>q.type==='di');original.questions[index]=structuredClone(require('../content/speaking-bank').questions.find(q=>q.id==='di-pred-3000125'));
 const before=JSON.stringify(original),fresh=bank.reattemptQuestions(original);assert.equal(fresh[index].id,'di-pred-3000137');assert(bank.suppliedMockImage(fresh[index]));assert.equal(JSON.stringify(original),before);
 original.questions[index]={id:'older-generated-image',type:'di',visual:{kind:'bar'},facts:['Old placeholder.']};assert(bank.suppliedMockImage(bank.reattemptQuestions(original)[index]));
});

test('Default assessment persists successful stages and retries only a failed audio provider',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-mock-retry-')),app=express();app.use(express.json());
  let transcripts=0,gptCalls=0,azureCalls=0,overallCalls=0;
  const lab=installSpeakingMock(app,{directory,verifyToken:()=> 'alice',getAccount:async()=>({}),gptAvailable:true,azureAvailable:true,
    transcribe:async()=>{transcripts++;return bank.papers[0].questions[1].text;},
    assessGpt:async()=>{if(++gptCalls===1)throw Error('Temporary provider failure');return {pronunciation:{score:5},fluency:{score:5}};},
    assessAzure:async()=>{azureCalls++;return {pronunciation:{score:4},fluency:{score:4}};},
    assessOverall:async()=>{overallCalls++;return {status:'assessed',overallScore:85};}});
  const id=crypto.randomUUID();await lab.store.update('alice',id,()=>({id,paperId:'speaking-mock-1',title:'Saved paper',status:'submitted',index:28,startedAt:1,deadline:2,questionCount:27,
    questions:structuredClone(bank.papers[0].questions),responses:[null,...[1,2].map(n=>({recording:{mime:'audio/webm',data:Buffer.alloc(200,n).toString('base64'),hash:String(n)}}))],grading:{status:'pending'},integrity:{events:[]}}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await lab.waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts/'+id;
  await fetch(url);await lab.waitForJobs();let saved=await lab.store.update('alice',id,a=>a);
  assert.equal(saved.grading.status,'complete');assert.equal(saved.responses[1].gpt,undefined);assert.equal(saved.responses[1].azure.status,'assessed');assert(saved.responses[1].content);
  assert.deepEqual([transcripts,gptCalls,azureCalls,overallCalls],[2,0,2,0]);
  await fetch(url+'/retry',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});await lab.waitForJobs();saved=await lab.store.update('alice',id,a=>a);
  assert.equal(saved.responses[1].gpt,undefined);assert.deepEqual([transcripts,gptCalls,azureCalls,overallCalls],[2,0,2,0]);
});

test('The local Speaking mock review keeps the pinned v3 policy and its historical Azure fallback',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-mock-local-fluency-')),app=express();
 const {SECOND_REVIEW_VERSION}=require('../speaking-fluency');
 const baseline={status:'assessed',pronunciation:{score:4,raw:87},fluency:{score:4,raw:89}};
 const lab=installSpeakingMock(app,{directory,verifyToken:()=> 'alice',getAccount:async()=>({}),azureAvailable:true,
  assessAzure:async()=>baseline,reviewFluency:async recording=>{
   if(recording.hash==='unavailable')throw Error('Review unavailable');
   return {score:5,reason:'Connected phrasing.',coaching:'',evidence:[],durationSeconds:8,model:'test'};
  }});
 const id=crypto.randomUUID();
 const questions=[{type:'di',id:'one',facts:['One.']},{type:'di',id:'two',facts:['Two.']}];
 const responses=['assessed','unavailable'].map(hash=>({recording:{mime:'audio/webm',data:'test',hash},
  content:{total:6,maximum:6,scoringMode:'ai',contentStatus:'assessed',
   contentPolicyVersion:require('../describe-image-academy').VERSION},transcript:'A clear comparison.'}));
 await lab.store.update('alice',id,()=>({id,paperId:'speaking-mock-1',title:'Saved paper',status:'submitted',questionCount:2,
  questions,responses,index:2,grading:{status:'pending'},assessmentProfile:{fluencyPolicy:SECOND_REVIEW_VERSION}}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{await lab.waitForJobs();await lab.stop();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts/'+id);
 assert.equal(result.status,200);await lab.waitForJobs();
 const saved=await lab.store.get('alice',id);
 assert.equal(saved.responses[0].azure.fluency.score,5);
 assert.equal(saved.responses[0].azure.fluency.raw,89);
 assert.deepEqual(saved.responses[0].azure.pronunciation,baseline.pronunciation);
 assert.deepEqual(saved.responses[1].azure.fluency,baseline.fluency);
});

test('retired GPT whole-mock recovery is rejected before any provider request',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'retired-whole-')),app=express();let calls=0;
 const lab=installSpeakingMock(app,{directory,assessOverall:async()=>{calls++;},getAccount:async()=>({}),verifyToken:()=> 'mahabir1'});
 t.after(async()=>{await lab.stop();await fs.rm(directory,{recursive:true,force:true});});
 await assert.rejects(lab.recoverOverall({provider:'gpt',username:'mahabir1',attemptId:crypto.randomUUID(),operation:'retired-test'}),{status:410});assert.equal(calls,0);
});
test('the default whole-audio recovery uses Azure and preserves archived GPT marks',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'azure-whole-')),app=express();let calls=0;
 const native={status:'assessed',pronunciation:{raw:88,score:4},fluency:{raw:80,score:3},recordingCount:1};
 const lab=installSpeakingMock(app,{directory,getAccount:async()=>({}),verifyToken:()=> 'mahabir1',azureAvailable:true,azureOverallAvailable:true,assessOverall:async()=>{throw Error('No GPT audio');},assessAzureOverall:async recordings=>{calls++;assert.equal(recordings.length,1);return native;}});
 t.after(async()=>{await lab.waitForJobs();await lab.stop();await fs.rm(directory,{recursive:true,force:true});});
 const id=crypto.randomUUID(),archived={status:'assessed',overallScore:90};await lab.store.update('mahabir1',id,()=>({id,status:'submitted',questionCount:1,index:1,startedAt:1,questions:[{type:'di'}],responses:[{recording:{mime:'audio/webm',hash:'saved',data:'private'},content:{total:6,maximum:6,scoringMode:'ai'}}],overall:archived,grading:{status:'complete'}}));
 const request={username:'mahabir1',attemptId:id,operation:'azure-default-test'},result=await lab.recoverOverall(request);assert.equal(result.status,'complete');assert.equal(result.pronunciation,88);assert.equal(calls,1);assert.deepEqual((await lab.store.get('mahabir1',id)).overall,archived);await lab.recoverOverall(request);assert.equal(calls,1);
});

test('Admin recording playback serves only verified audio from the selected submitted attempt',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-admin-audio-')),app=express();
 const {store}=installSpeakingMock(app,{directory,requireAdmin:(req,res,next)=>req.headers['x-test-admin']==='yes'?next():res.sendStatus(403)});
 const id=crypto.randomUUID(),active=crypto.randomUUID(),bytes=Buffer.from('synthetic audio');
 const recording={mime:'audio/webm',data:bytes.toString('base64'),hash:crypto.createHash('sha256').update(bytes).digest('hex')};
 const attempt={id,status:'submitted',questions:[{type:'intro'},{type:'ra'},{type:'rs'},{type:'di'}],
  responses:[{recording},{recording},null,{recording:{...recording,data:'AAAA'}}]};
 await store.update('alice',id,()=>attempt);
 await store.update('alice',active,()=>({...attempt,id:active,status:'active'}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port+'/api/admin/speaking-mocks';
 const get=path=>fetch(base+path,{headers:{'x-test-admin':'yes'}});
 const route='/alice/'+id+'/recordings';
 assert.equal((await fetch(base+route+'/1')).status,403);
 assert.equal((await get('/bob/'+id+'/recordings/1')).status,404);
 assert.equal((await get('/alice/'+active+'/recordings/1')).status,404);
 assert.equal((await get(route+'/0')).status,404);
 assert.equal((await get(route+'/2')).status,404);
 assert.equal((await get(route+'/3')).status,409);
 const list=await (await get(route)).json();
 assert.deepEqual(list,{owner:'alice',attemptId:id,recordings:[{index:1,number:1,type:'ra'},{index:3,number:3,type:'di'}]});
 const response=await get(route+'/1');
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.equal(response.headers.get('content-type'),'audio/webm');
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
});
