'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const gpt=require('../gpt-speaking-delivery'),azure=require('../speaking-delivery'),bank=require('../content/speaking-bank');
const {installSpeakingLab}=require('../speaking-lab');
const transcript='The speaker explains that trees shade streets and absorb rainwater, so cities should maintain suitable species.';
const top=()=>({status:'scored',pattern:'clear',overallImpact:'none',score:5,reason:'The words and stress are clear overall.',nextStep:'Keep the useful emphasis on the next recording.',evidence:[{start:.1,end:.8,kind:'strength',phrase:'trees shade streets',observation:'The words are clear with useful stress.',impact:''}]});
const raw={pronunciation:top(),fluency:{status:'scored',pattern:'recurring_difficulty',overallImpact:'noticeable',score:4,reason:'Repeated mid-phrase restarts noticeably interrupt connected flow.',nextStep:'Join the two parts of this phrase, then record it once.',evidence:[{start:1,end:1.5,kind:'score-impact',phrase:'absorb rainwater',observation:'A restart breaks the phrase.',impact:'This noticeably disrupts connected flow.'},{start:4,end:4.8,kind:'score-impact',phrase:'suitable species',observation:'A second mid-phrase restart breaks the flow.',impact:'The repeated disruption makes the response harder to follow.'}]}};
function wav(seconds=8){const b=Buffer.alloc(44+32000*seconds);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(b.length-44,40);return b;}
const evidence=azure.deliveryEvidence({type:'rl'},transcript,8);
const gptResult=()=>gpt.normalize(raw,evidence);
const azureResult={deliveryVersion:azure.VERSION,deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:3,maximum:5},fluency:{score:3,maximum:5}};

test('GPT receives actual WAV audio, uses the confirmed model and makes one bounded request',async()=>{
  let calls=0;
  const result=await gpt.assessRecording({mime:'audio/webm',data:'saved'},{question:{type:'rl'},transcript,apiKey:'test-only',convert:async()=>({wav:wav(),seconds:8}),request:async(url,args)=>{
    calls++;assert.equal(url,'https://api.openai.com/v1/chat/completions');
    const body=JSON.parse(args.body);assert.equal(body.model,'gpt-audio-1.5');assert.deepEqual(body.modalities,['text']);assert.equal(body.store,false);
    assert.equal(body.tool_choice.function.name,'record_delivery_assessment');assert.equal(body.parallel_tool_calls,false);
    assert(!body.messages[1].content[0].text.includes(transcript),'Do not bias the acoustic review with transcript text.');
    assert.equal(body.response_format,undefined);assert.equal(body.messages[1].content[1].type,'input_audio');
    assert.equal(Buffer.from(body.messages[1].content[1].input_audio.data,'base64').length,wav().length);
    assert(args.signal);return {ok:true,json:async()=>({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{type:'function',function:{name:'record_delivery_assessment',arguments:JSON.stringify(raw)}}]}}]})};
  }});
  assert.equal(calls,1);assert.equal(result.pronunciation.score,5);assert.equal(result.fluency.score,4);
  assert.equal(result.deliveryProvider,'openai-gpt-audio');assert.equal(result.deliveryModel,'gpt-audio-1.5');
  assert.equal(result.pronunciation.accuracy,undefined,'Do not fabricate Azure-like acoustic percentages.');
});

test('Every speaking task sends the same no-deduction policy for harmless inaccuracies and recovered slips',async()=>{
  for(const type of gpt.TASKS){
    const spoken=transcript+' They also make local neighbourhoods healthier.';
    const value={pronunciation:{...top(),pattern:'minor_slips'},fluency:{...top(),pattern:'minor_slips'}};
    const result=await gpt.assessRecording({mime:'audio/wav',data:'saved'},{question:{type,text:spoken},transcript:spoken,apiKey:'test-only',convert:async()=>({wav:wav(20),seconds:20}),request:async(_,args)=>{
      const prompt=JSON.parse(args.body).messages[0].content;
      assert.equal(prompt,require('../delivery-rubric').instructions);
      for(const phrase of ['must not deduct marks','Repetition of a harmless sound variation','same rule applies to every speaking task','separate content assessment'])assert(prompt.includes(phrase));
      return {ok:true,json:async()=>({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{type:'function',function:{name:'record_delivery_assessment',arguments:JSON.stringify(value)}}]}}]})};
    }});
    assert.equal(result.pronunciation.score,5,type);assert.equal(result.fluency.score,5,type);
  }
});

test('Conversion preserves the complete response and parses ffmpeg WAV metadata',async()=>{
  const recording={mime:'audio/wav',data:wav().toString('base64')};
  const converted=await gpt.toWav(recording);
  assert.equal(converted.seconds,8);assert.equal(gpt.wavDuration(converted.wav),8);
  assert.throws(()=>gpt.wavDuration(Buffer.alloc(44)),/Invalid/);
});

test('Insufficient speech withholds GPT marks and avoids the paid provider call',async()=>{
  const result=await gpt.assessRecording({mime:'audio/wav',data:'saved'},{question:{type:'rl'},transcript:'Trees provide shade.',apiKey:'test-only',convert:async()=>({wav:wav(2),seconds:2}),request:async()=>{throw Error('Must not call');}});
  assert.equal(result.pronunciation.score,null);assert.equal(result.fluency.score,null);
  const unavailable={status:'unassessed',score:null,reason:'Clipping prevents a reliable judgment.',nextStep:'Record with less clipping.',evidence:[]};
  assert.equal(gpt.normalize({pronunciation:unavailable,fluency:unavailable},evidence).pronunciation.score,null);
});

test('Malformed GPT marks and provider failures remain failures without paid repair calls',async()=>{
  const partial=gpt.normalize({...raw,pronunciation:{score:90,coaching:'Clear.'}},evidence);
  assert.equal(partial.pronunciation.score,null);assert.equal(partial.fluency.score,4);
  let calls=0;
  await assert.rejects(gpt.assessRecording({mime:'audio/wav',data:'saved'},{apiKey:'test-only',question:{type:'sgd'},transcript,convert:async()=>({wav:wav(),seconds:8}),request:async()=>{calls++;return {ok:false,status:429};}}),/temporarily unavailable/);
  assert.equal(calls,1);assert.equal(gpt.applies({type:'rts'}),true);assert.equal(gpt.applies({type:'di'}),true);
});

async function harness(t,{failGpt=false,failAzure=false,existingAzure=false,reviewFluency,gradePearsonContent}={}){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'dual-delivery-')),app=require('express')();app.use(require('express').json());
  let primaryCalls=0,comparisonCalls=0,release;
  const gate=Promise.resolve();release=()=>{};
  const {store}=installSpeakingLab(app,{directory,verifyToken:v=>['alice','bob'].includes(v)?v:null,getAccount:async()=>({}),
    deliveryAssessmentAvailable:true,gptDeliveryAvailable:true,azureComparisonAvailable:true,reviewFluency,gradePearsonContent,
    transcribe:async()=>transcript,callModel:async()=>{throw Error('Existing content should be reused.');},
    assessGptDelivery:async()=>{primaryCalls++;if(failGpt)throw Error('OpenAI unavailable');return gptResult();},
    assessDelivery:async()=>{comparisonCalls++;await gate;if(failAzure)throw Error('Azure unavailable');return azureResult;}
  });
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{release();for(let n=0;n<10;n++)await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port+'/api/speaking';
  async function request(route,body,user='alice'){
    const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{'x-session-token':user,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
  }
  async function seed(type='rl'){
    const id=crypto.randomUUID(),q=bank.questions.find(q=>q.type===type);
    await store.update('alice',id,()=>({id,questionId:q.id,status:'submitted',startedAt:Date.now(),transcript,recording:{mime:'audio/wav',data:wav().toString('base64'),hash:'same-recording'},
      result:{scoringMode:'ai',total:6,maximum:6,strengths:[],improvements:[],overview:'Saved content.',...(existingAzure?azureResult:{pronunciation:null,fluency:null})}}));
    return id;
  }
  return {request,seed,release,store,calls:()=>({primaryCalls,comparisonCalls})};
}

for(const type of ['ra','rs','di','rl','sgd','rts'])test(`${type}: historical practice keeps its original Azure scoring`,async t=>{
  const h=await harness(t),id=await h.seed(type),catalog=(await h.request('/catalog')).body;
  assert.equal(catalog.deliveryProvider,'azure');assert.equal(catalog.deliveryVersions[type],azure.VERSION);
  const first=await h.request('/attempts/'+id+'/submit',{});assert.equal(first.status,200);
  assert.equal(first.body.result.pronunciation.score,3);assert.equal(first.body.result.fluency.score,3);assert.equal(first.body.result.deliveryProvider,'azure-speech-pronunciation');assert.equal(first.body.result.deliveryComparisons,undefined);
  await h.request('/attempts/'+id+'/submit',{});assert.deepEqual(h.calls(),{primaryCalls:0,comparisonCalls:1});assert.equal(first.body.result.total,6);
  assert.equal((await h.request('/attempts/'+id,undefined,'bob')).status,404);
});
for(const type of ['rl','rts'])test(`${type}: an existing Azure assessment is reused without either provider being called`,async t=>{
  const h=await harness(t,{existingAzure:true}),id=await h.seed(type),result=(await h.request('/attempts/'+id+'/submit',{})).body.result;
  assert.equal(result.pronunciation.score,3);assert.equal(result.deliveryComparisons,undefined);assert.deepEqual(h.calls(),{primaryCalls:0,comparisonCalls:0});
});
test('saved GPT snapshots are kept for audit while the existing Azure comparison becomes primary',async t=>{
  const h=await harness(t),id=await h.seed();await h.store.update('alice',id,a=>{a.result={...a.result,...gptResult(),deliveryComparisons:{gpt:{...gptResult(),status:'assessed'},azure:{...azureResult,status:'assessed',recordingHash:'same-recording'}}};return a;});
  const result=(await h.request('/attempts/'+id+'/submit',{})).body.result;assert.equal(result.pronunciation.score,3);assert.equal(result.deliveryComparisons,undefined);assert.deepEqual(h.calls(),{primaryCalls:0,comparisonCalls:0});assert.equal((await h.store.get('alice',id)).result.deliveryComparisons.gpt.pronunciation.score,5);
});
test('Azure failure keeps content and withholds speech marks without falling back to GPT',async t=>{
  const h=await harness(t,{failAzure:true}),id=await h.seed(),result=(await h.request('/attempts/'+id+'/submit',{})).body.result;
  assert.equal(result.pronunciation,null);assert.equal(result.fluency,null);assert.equal(result.total,6);assert.deepEqual(h.calls(),{primaryCalls:0,comparisonCalls:1});assert.match(result.deliveryStatus,/Azure/);
});

const strictContent=(_q,recording)=>({
  version:require('../speaking-pearson-content').VERSION,recordingHash:recording.hash,
  total:6,maximum:6,scoringMode:'ai',contentStatus:'assessed',overview:'The response explains the main idea.',
  transcript,strengths:[],improvements:[],pronunciation:{score:4,maximum:5},
  contentReview:{marks:[6,6],pronunciationMarks:[4,4]}
});
test('historical recording review publishes its verified traits and hides the review receipts', async t=>{
  let calls=0,contentCalls=0;
  const result={score:4,reason:'A local interruption obscures the contrast.',coaching:'Group the comparison.',sustainedDisruption:false,
    durationSeconds:12,evidence:[{kind:'score-impact',event:'disruption',quickRecovery:false,phrase:'the first example',start:4,end:5,
      observation:'You stop halfway through introducing the first example.',
      impact:'The listener has to wait to hear where the comparison begins.'}]};
  const h=await harness(t,{reviewFluency:async()=>{calls++;return result;},gradePearsonContent:(...args)=>{contentCalls++;return strictContent(...args);}});
  const q=bank.questions.find(q=>q.type==='rl'),id=crypto.randomUUID();
  assert.equal((await h.request('/attempts',{id,questionId:q.id})).status,200);
  await h.store.update('alice',id,a=>({...a,fluencyPolicy:require('../speaking-fluency').QUICK_RECOVERY_VERSION,transcript,recording:{mime:'audio/wav',data:wav().toString('base64'),hash:'same-recording'},
    result:{scoringMode:'ai',total:6,maximum:6,strengths:[],improvements:[],overview:'Saved content.'}}));
  const first=await h.request('/attempts/'+id+'/submit',{});
  assert.equal(first.status,200);
  assert.equal(first.body.result.total,6);
  assert.equal(first.body.result.pronunciation.score,4);
  assert.equal(first.body.result.fluency.score,4);
  assert.equal(first.body.result.quickRecovery,true);
  assert.deepEqual(first.body.result.fluency.evidence,result.evidence.map(({kind,phrase,start,end,impact,observation})=>({kind,phrase,start,end,impact,observation})));
  assert.equal(first.body.result.fluency.reason,result.reason);
  assert.equal(first.body.result.fluency.coaching,result.coaching);
  assert.equal(first.body.result.fluency.azureBand,undefined);
  assert.equal(first.body.result.contentReview,undefined);
  assert.deepEqual((await h.store.get('alice',id)).result.contentReview.marks,[6,6]);
  assert.equal((await h.request('/attempts/'+id+'/submit',{})).body.result.fluency.score,4);
  assert.equal(calls,1);
  assert.equal(contentCalls,1);
  assert.deepEqual(h.calls(),{primaryCalls:0,comparisonCalls:0});
});
test('historical recording review retains confirmed Pronunciation and retries only Fluency',async t=>{
  let calls=0;
  const h=await harness(t,{gradePearsonContent:strictContent,reviewFluency:async()=>{
    if (++calls===1) throw Object.assign(new Error('Synthetic reviewer deadline expired.'),{name:'TimeoutError'});
    return {score:5,reason:'The request is easy to follow.',coaching:'Keep the two options together.',
      sustainedDisruption:false,evidence:[],durationSeconds:12};
  }});
  const q=bank.questions.find(q=>q.type==='rl'),id=crypto.randomUUID(),url='/attempts/'+id;
  assert.equal((await h.request('/attempts',{id,questionId:q.id})).status,200);
  await h.store.update('alice',id,a=>({...a,fluencyPolicy:require('../speaking-fluency').QUICK_RECOVERY_VERSION,transcript,recording:{mime:'audio/wav',data:wav().toString('base64'),hash:'same-recording'},
    result:{scoringMode:'ai',total:6,maximum:6,strengths:[],improvements:[],overview:'Saved content.'}}));
  const attempt=await h.request(url+'/submit',{});
  assert.equal(attempt.status,200);
  assert.equal(attempt.body.result.quickRecovery,true);
  assert.equal(attempt.body.result.total,6);
  assert.equal(attempt.body.result.pronunciation.score,4);
  assert.equal(attempt.body.result.fluency?.score??null,null);
  assert.equal((await h.request(url+'/submit',{})).body.result.fluency.score,5);
  assert.equal((await h.store.get('alice',id)).recording.hash,'same-recording');
  assert.equal(calls,2);
  assert.deepEqual(h.calls(),{primaryCalls:0,comparisonCalls:0});
});
