'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const scorer = require('../speaking-fluency');
const VERSION = scorer.SECOND_REVIEW_VERSION;
const apply = (recording, azure, options) => scorer.apply(recording, azure, {policyVersion:VERSION, ...options});
const assessRecording = (recording, options) => scorer.assessRecording(recording, {policyVersion:VERSION, ...options});

const recording = {mime:'audio/wav',data:'YQ==',hash:'one'};
const question = {type:'rl',title:'Survey',text:'More answers do not guarantee a representative sample.'};
const azure = {pronunciation:{score:5,raw:97},fluency:{score:3,raw:86,acousticFluency:86,prosody:71},
  deliveryEvidence:{sufficient:true},deliveryVersion:'azure-test'};
const conditional = {score:4,reason:'The two ideas run together at the main transition.',coaching:'Separate the two ideas.',
  model:'test',durationSeconds:15,evidence:[{kind:'score-impact',phrase:'the survey and then',start:6,end:8,
    impact:'It takes extra effort to hear where the example begins.'}]};

test('only the published fluency trait changes and the Azure signal remains available', async () => {
  const out = await apply(recording,azure,{question,review:async()=>conditional});
  assert.strictEqual(out.pronunciation,azure.pronunciation);
  assert.deepEqual({...out,fluency:azure.fluency},azure);
  assert.equal(out.fluency.score,4);
  assert.equal(out.fluency.azureBand,3);
  assert.equal(out.fluency.acousticFluency,86);
  assert.equal(out.fluency.fluencyPolicy,VERSION);
  assert.deepEqual(out.fluency.evidence,conditional.evidence);
});

test('a failed or unsupported deduction keeps the original Azure band', async () => {
  for (const review of [async()=>null, async()=>{throw Error('unavailable');},
    async()=>({...conditional,evidence:[]}), async()=>({...conditional,evidence:[{...conditional.evidence[0],end:16}]})]) {
    assert.strictEqual(await apply(recording,azure,{question,review}),azure);
  }
  const insufficient={...azure,deliveryEvidence:{sufficient:false}};
  assert.strictEqual(await apply(recording,insufficient,{question,review:async()=>assert.fail()}),insufficient);
});

test('a recording-bound contextual score survives a retry and a different recording is reviewed', async () => {
  const original=await apply(recording,azure,{question,review:async()=>conditional});
  const previous={...original,recordingHash:recording.hash};
  const next=await apply(recording,azure,{question,previous,review:async()=>assert.fail()});
  assert.equal(next.fluency.score,4);
  const other=await apply({...recording,hash:'other'},azure,{question,previous,review:async()=>null});
  assert.strictEqual(other,azure);
});

test('the request uses the original audio and prompt, with no transcript or other trait scores', async () => {
  const result=await assessRecording(recording,{question,apiKey:'fake',model:'test',transcript:'private transcript',
    convert:async()=>({wav:Buffer.from('audio'),seconds:15}),
    request:async(url,options)=>{
      assert.match(url,/chat\/completions$/);
      const input=JSON.parse(options.body);
      assert.equal(input.store,false);
      assert.equal(input.messages[1].content[1].type,'input_audio');
      assert.match(input.messages[1].content[0].text,/representative sample/);
      assert.doesNotMatch(options.body,/private transcript/);
      return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{
        name:'record_contextual_fluency',arguments:JSON.stringify(conditional)
      }}]}}]})};
    }});
  assert.deepEqual(result,conditional);
});

test('Praat measurements are added to contextual replay evidence without changing the mark', async () => {
  const payload={...conditional,evidence:[{...conditional.evidence[0],praat:{pauseSeconds:1.9}}]};
  const responses=async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(payload)}}]})});
  const candidate=await assessRecording(recording,{question,apiKey:'fake',request:responses,
    convert:async()=>({wav:Buffer.from('audio'),seconds:15}),measure:async(wav,rows)=>{
      assert.equal(wav.toString(),'audio');
      assert.deepEqual(rows,conditional.evidence);
      return [{pauseSeconds:.65,pitchSpanSemitones:3.1,intensityDeltaDb:-2.5}];
    }});
  const out=await apply(recording,azure,{question,review:async()=>candidate});
  assert.equal(out.fluency.score,conditional.score);
  assert.deepEqual(out.fluency.evidence[0].praat,{pauseSeconds:.65,pitchSpanSemitones:3.1,intensityDeltaDb:-2.5});
  assert.strictEqual(out.pronunciation,azure.pronunciation);
});

test('legacy reviews and failed Praat measurements keep ordinary contextual feedback', async () => {
  const {LEGACY_VERSION}=require('../speaking-fluency');
  const args={question,apiKey:'fake',model:'test',convert:async()=>({wav:Buffer.from('audio'),seconds:15}),
    request:async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(conditional)}}]})})};
  let measured=0;
  const measure=async()=>{measured++;throw Error('measurement unavailable');};
  const legacy=await assessRecording(recording,{...args,policyVersion:LEGACY_VERSION,measure});
  assert.equal(measured,0);
  const out=await apply(recording,azure,{question,policyVersion:LEGACY_VERSION,review:async(_recording,opts)=>{
    assert.equal(opts.policyVersion,LEGACY_VERSION);
    return legacy;
  }});
  assert.equal(out.fluency.fluencyPolicy,LEGACY_VERSION);
  assert.deepEqual(out.fluency.evidence,conditional.evidence);
  assert.deepEqual(await assessRecording(recording,{...args,measure}),conditional);
  assert.equal(measured,1);
});

test('wave measurement rejects an unavailable executable and invalid values fail closed', async()=>{
  const praat=require('../speaking-praat');
  assert.equal(await praat.measure(Buffer.from('audio'),conditional.evidence,{python:'/missing/praat/python'}),null);
  const invalid=[{pauseSeconds:3,pitchSpanSemitones:-2,intensityDeltaDb:Infinity}];
  assert.deepEqual(praat.addMeasurements(conditional.evidence,invalid),conditional.evidence);
});

test('Praat replay coaching keeps only valid internal pauses and pitch, without any score-impact label',async()=>{
  const praat=require('../speaking-praat'),wav=Buffer.from('synthetic recording');
  const evidence=await praat.replayEvidence(wav,12,{measureAudio:async(audio,windows,options)=>{
    assert.equal(audio,wav);
    assert.deepEqual(windows.map(({start,end})=>[start,end]),[[0,12]]);
    assert.equal(options.scanPauses,true);
    return {measurements:[{pitchSpanSemitones:5.1}],pauses:[{start:0,end:2},{start:3,end:4},{start:6,end:6.5},{start:9,end:13}]};
  }});
  assert.deepEqual(evidence.map(({kind,start,end,praat})=>({kind,start,end,praat})),[
    {kind:'acoustic-observation',start:3,end:4,praat:{pauseSeconds:1}},
    {kind:'acoustic-observation',start:0,end:12,praat:{pitchSpanSemitones:5.1}}
  ]);
  assert.deepEqual(await praat.replayEvidence(wav,12,{measureAudio:async()=>{throw Error('missing');}}),[]);
});

test('the stricter Azure policy raises the top two bands and withholds high fluency based on a short fragment',async()=>{
  const delivery=require('../speaking-delivery');
  const band=(value,policy)=>delivery.band5(value,policy,{trait:'fluency',type:'rs'});
  assert.deepEqual([89,90,94,95].map(v=>band(v,delivery.STRICT_VERSION)),[3,4,4,5]);
  assert.deepEqual([89,90,94,95].map(v=>band(v,delivery.VERSION)),[4,4,5,5]);
  const audio={mime:'audio/wav',data:delivery.pcmWav(Buffer.alloc(32000*6)).toString('base64')};
  const assess=(recognized,score,bandPolicy=delivery.STRICT_VERSION)=>delivery.assessRecording(audio,{
    question:{type:'rs',text:'Please bring your reading notes.'},transcript:'Please bring your reading notes.',
    apiKey:'fixture',endpoint:'https://example.invalid/stt',bandPolicy,request:async()=>({ok:true,json:async()=>({
      Duration:recognized*1e7,NBest:[{PronunciationAssessment:{AccuracyScore:96,FluencyScore:score},Words:[]}]
    })})
  });
  const partial=await assess(1.2,100);
  assert.equal(partial.fluency.score,null);
  assert.equal(partial.pronunciation.score,4);
  assert.equal(partial.deliveryEvidence.fluencyCoverageHold,true);
  assert.equal((await assess(3,100)).fluency.score,5);
  assert.equal((await assess(1.2,86)).fluency.score,3);
  assert.equal((await assess(1.2,100,delivery.VERSION)).fluency.score,5);
});
test('Strict Azure delivery keeps independent raw traits and highlights recording cues for all speaking tasks',async t=>{
  const delivery=require('../speaking-delivery');
  const audio={mime:'audio/wav',data:delivery.pcmWav(Buffer.alloc(32000*13)).toString('base64')};
  const text='Please bring your reading notes because the class starts early and we need them to discuss the first chapter.';
  const praat=t.mock.method(require('../speaking-praat'),'replayEvidence',async()=>[]);
  const contextual=t.mock.fn(async()=>({score:1}));
  const request=t.mock.fn(async(url,{headers})=>{
    assert.equal(new URL(url).searchParams.get('language'),'en-US');
    assert.equal(JSON.parse(Buffer.from(headers['Pronunciation-Assessment'],'base64')).EnableProsodyAssessment,'True');
    const word=(text,offset,accuracy,errorType='None')=>({Word:text,Offset:offset*1e7,Duration:2500000,
      PronunciationAssessment:{AccuracyScore:accuracy,ErrorType:errorType}});
    return {ok:true,json:async()=>({Duration:120000000,NBest:[{
      PronunciationAssessment:{AccuracyScore:96.4,FluencyScore:91.1,ProsodyScore:81.6,PronScore:67},
      Words:[word('reading',1,68),word('notes',1.3,96),word('class',2.5,74,'Mispronunciation'),word('early',2.9,94)]
    }]})};
  });
  for(const type of ['ra','rs','di','rl','sgd','rts']){
    const result=await delivery.assessRecording(audio,{question:{type,text},transcript:text,apiKey:'fixture',
      endpoint:'https://example.invalid/stt',locale:'en-US',bandPolicy:delivery.STRICT_VERSION,acousticEvidence:true,request,reviewNaturalPauses:contextual});
    assert.equal(result.deliveryProvider,'azure-speech-pronunciation');
    assert.deepEqual([result.pronunciation.raw,result.fluency.raw,result.pronunciation.prosody],[96.4,91.1,81.6]);
    assert.deepEqual([result.pronunciation.score,result.fluency.score],[4,4]);
    assert.deepEqual(result.pronunciation.evidence.filter(row=>row.kind==='practice-cue').map(row=>row.phrase),['reading','class']);
    const cue=result.fluency.evidence.find(row=>row.kind==='practice-cue');
    assert.deepEqual([cue.phrase,cue.start,cue.end],['notes … class',1.3,2.75]);
  }
  assert.equal(request.mock.callCount(),6);
  assert.equal(contextual.mock.callCount(),0);
  assert.equal(praat.mock.callCount(),0);
});

test('Azure attaches optional Praat evidence while keeping both delivery marks',async t=>{
  const praat=require('../speaking-praat'),azureDelivery=require('../speaking-delivery');
  const wav=azureDelivery.pcmWav(Buffer.alloc(32000*7));
  const audio={mime:'audio/wav',data:wav.toString('base64')};
  const options={question:{type:'rl'},transcript:'The speaker explained the main idea using one detailed example from the lecture.',
    apiKey:'fake',endpoint:'https://example.invalid/stt',request:async()=>({ok:true,json:async()=>({
      Duration:70000000,NBest:[{PronunciationAssessment:{AccuracyScore:86,FluencyScore:82,ProsodyScore:78,PronScore:84},Words:[
        {Word:'main',Offset:10000000,Duration:2500000,PronunciationAssessment:{AccuracyScore:95}},
        {Word:'idea',Offset:13000000,Duration:2500000,PronunciationAssessment:{AccuracyScore:95}},
        {Word:'explained',Offset:16000000,Duration:3000000,PronunciationAssessment:{AccuracyScore:95}},
        {Word:'example',Offset:31500000,Duration:3500000,PronunciationAssessment:{AccuracyScore:60}}
      ]}]
    })})};
  const baseline=await azureDelivery.assessRecording(audio,options);
  const evidence=[{kind:'acoustic-observation',start:2,end:3,praat:{pauseSeconds:1}}];
  const called=t.mock.method(praat,'replayEvidence',async(wav,seconds)=>{
    assert(Buffer.isBuffer(wav));
    assert.equal(seconds,7);
    return evidence;
  });
  const withEvidence=await azureDelivery.assessRecording(audio,{...options,acousticEvidence:true});
  assert.equal(called.mock.callCount(),1);
  assert(Number.isInteger(baseline.fluency.score));
  assert.deepEqual({...withEvidence.pronunciation,evidence:undefined},{...baseline.pronunciation,evidence:undefined});
  assert.deepEqual({...withEvidence.fluency,evidence:undefined},{...baseline.fluency,evidence:undefined});
  assert.deepEqual(withEvidence.pronunciation.evidence.map(({kind,phrase,start,end})=>({kind,phrase,start,end})),[
    {kind:'strength',phrase:'explained',start:1.6,end:1.9},
    {kind:'practice-cue',phrase:'example',start:3.15,end:3.5}
  ]);
  assert.equal(withEvidence.fluency.evidence[0].phrase,'main idea explained');
  assert.equal(withEvidence.fluency.evidence[1].phrase,'explained … example');
  assert.match(withEvidence.fluency.evidence[1].observation,/main point/);
  assert(withEvidence.fluency.evidence.every(row=>row.kind!=='score-impact'));
});

const high = {score:5,reason:'Connected delivery.',coaching:'Keep that phrasing.',evidence:[]};
const pauseWindows=[{start:3,end:3.9},{start:9,end:10.05}];
const twoBreaks = {score:3,reason:'Two repeated interruptions impede understanding.',coaching:'Finish each thought.',
  evidence:[
    {kind:'score-impact',phrase:'the main concern is',start:2.7,end:4.15,impact:'The comparison stops before the listener hears what is being compared.'},
    {kind:'score-impact',phrase:'the second point was',start:8.7,end:10.3,impact:'The missing continuation forces the listener to reconstruct the point.'}
  ]};

async function replayTest({policyVersion=VERSION,initial=high,followup=twoBreaks,pauses=pauseWindows}={}){
  const requests=[],conversions=[],measurements=[];
  const result=await assessRecording(recording,{question,apiKey:'fake',model:'test',policyVersion,
    convert:async()=>{conversions.push(true);return {wav:Buffer.from('audio'),seconds:15};},
    measure:async(wav,evidence,{scanPauses}={})=>{
      assert.equal(wav.toString(),'audio');
      measurements.push({scanPauses,evidence});
      return scanPauses ? {measurements:evidence.map(()=>null),pauses} : evidence.map(()=>({pauseSeconds:.8}));
    },
    request:async(_url,options)=>{
      const body=JSON.parse(options.body);
      requests.push(body);
      const value=requests.length===1?initial:followup;
      if(value instanceof Error)throw value;
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
    }});
  return {result,requests,conversions,measurements};
}

test('Praat finds pauses even with no original replay evidence and confirms a lower score with one extra audio request', async()=>{
  const {result,requests,conversions,measurements}=await replayTest();
  assert.equal(requests.length,2);
  assert.equal(conversions.length,1);
  assert.equal(measurements.length,2);
  assert.deepEqual(measurements[1].evidence,twoBreaks.evidence);
  assert.equal(result.score,3);
  assert.deepEqual(result.secondReview,{initialScore:5,reviewedScore:3,applied:true});
  const input=JSON.parse(requests[1].messages[1].content[0].text);
  assert.deepEqual(input.acousticReviewIntervals,pauseWindows);
  assert.doesNotMatch(JSON.stringify(input),/initialScore|reviewedScore/);
  assert.equal(requests[1].messages[1].content[1].input_audio.data,requests[0].messages[1].content[1].input_audio.data);
  const published=await apply(recording,azure,{question,review:async()=>result});
  assert.equal(published.fluency.score,3);
  assert.equal(published.fluency.evidence[0].praat.pauseSeconds,.8);
  assert.deepEqual(published.fluency.secondReview,result.secondReview);
  assert.strictEqual(published.pronunciation,azure.pronunciation);
});

test('natural boundaries, an unavailable replay, and unsupported deductions keep the original mark', async()=>{
  const followups=[high,new Error('audio service unavailable'),
    {...twoBreaks,evidence:[{...twoBreaks.evidence[0],start:5,end:6},twoBreaks.evidence[1]]},
    {...twoBreaks,evidence:twoBreaks.evidence.slice(0,1)}];
  for(const followup of followups){
    const {result,requests,measurements}=await replayTest({followup});
    assert.equal(requests.length,2);
    assert.equal(measurements.length,1);
    assert.equal(result.score,5);
    assert.equal(result.secondReview.applied,false);
  }
});

test('fewer than two internal pauses, low original bands and frozen v2 use one assessment', async()=>{
  const {MEASUREMENTS_VERSION}=require('../speaking-fluency');
  for (const options of [{pauses:pauseWindows.slice(0,1)},{pauses:[{start:0,end:1},pauseWindows[1]]},
    {initial:twoBreaks},{policyVersion:MEASUREMENTS_VERSION,initial:conditional}]){
    const {requests,result}=await replayTest(options);
    assert.equal(requests.length,1);
    assert.equal(result.score,options.initial?.score??5);
    assert.equal(result.secondReview,undefined);
    if(options.policyVersion===MEASUREMENTS_VERSION)assert.deepEqual(result.measurements,[{pauseSeconds:.8}]);
  }
});

test('one confirmed disruption can lower a 5 to 4 and a second review cannot raise the original mark', async()=>{
  const local={...twoBreaks,score:4,evidence:twoBreaks.evidence.slice(0,1)};
  assert.equal((await replayTest({followup:local})).result.score,4);
  const {result,requests}=await replayTest({initial:local,followup:high});
  assert.equal(requests.length,2);
  assert.equal(result.score,4);
  assert.equal(result.secondReview.applied,false);
});

test('an Azure fluency deduction needs evidence of actual disruption in the whole recording', async t => {
  const delivery = require('../speaking-delivery');
  const wav = delivery.pcmWav(Buffer.alloc(32000 * 21));
  const audio = {mime:'audio/wav',data:wav.toString('base64')};
  const pause = {kind:'acoustic-observation',start:10.88,end:11.65,praat:{pauseSeconds:.77}};
  t.mock.method(require('../speaking-praat'),'replayEvidence',async()=>[pause]);
  const strength = {kind:'strength',phrase:'another classroom',start:10.3,end:11.7,
    observation:'The speaker finishes an idea, pauses and begins the request.',impact:'',event:'none',quickRecovery:false};
  const disruption = {kind:'score-impact',phrase:'the new classroom',start:5,end:6.2,
    observation:'Repeated attempts to complete the phrase.',impact:'The request breaks up and takes effort to follow.',
    event:'restart',quickRecovery:false};
  const top = {...high,evidence:[strength],sustainedDisruption:false};
  const recurring = {...twoBreaks,sustainedDisruption:false,evidence:[disruption,{...disruption,start:13,end:14.1}]};
  const sustained = {...recurring,evidence:[{...disruption,end:9,event:'disruption'}],sustainedDisruption:true};
  let reviews = 0;
  const run = (review, {bandPolicy=delivery.NATURAL_PAUSES_VERSION, fluency=86,recognizedSeconds=18}={}) => delivery.assessRecording(audio,{
    question:{type:'rts',text:'Call a classmate to find your new classroom.'},
    transcript:'The other students moved to another classroom. So I wanted to check where the new classroom is.',
    apiKey:'fake',endpoint:'https://example.invalid/stt',bandPolicy,acousticEvidence:true,
    request:async()=>({ok:true,json:async()=>({Duration:recognizedSeconds*1e7,NBest:[{PronunciationAssessment:{AccuracyScore:98,FluencyScore:fluency}}]})}),
    reviewNaturalPauses:(original,seconds,item)=>scorer.reviewNaturalPauses(original,seconds,item,{apiKey:'fake',request:async(url,options)=>{
      reviews++;
      const body=JSON.parse(options.body);
      assert.equal(body.messages[1].content[1].input_audio.data,audio.data);
      assert.match(body.messages[0].content,/Natural pauses at phrase or idea boundaries/);
      assert.doesNotMatch(body.messages[1].content[0].text,/Azure|86/);
      return {ok:review!==null,json:async()=>({choices:[{message:{content:JSON.stringify(review)}}]})};
    }})
  });
  const natural=await run(top);
  assert.equal(natural.pronunciation.score,5);
  assert.equal(natural.fluency.score,5);
  assert.equal(natural.fluency.azureBand,3);
  assert.equal(natural.fluency.raw,86);
  assert.deepEqual(natural.fluency.evidence,[strength,pause]);
  assert.equal((await run(recurring)).fluency.score,3);
  assert.equal((await run(sustained)).fluency.score,3);
  for(const candidate of [null,{...recurring,evidence:[{...disruption,quickRecovery:true}]},
    {...recurring,evidence:[disruption,{...disruption,start:5.5}]}]){
    const missing=await run(candidate);
    assert.equal(missing.pronunciation.score,5);
    assert.equal(missing.fluency.score,null);
    assert.deepEqual(missing.deliveryFailureTraits,['fluency']);
  }
  assert.equal((await run(null,{bandPolicy:delivery.STRICT_VERSION})).fluency.score,3);
  const noReview=await run(null,{fluency:98});
  assert.equal(noReview.fluency.score,null);
  assert.equal(noReview.pronunciation.score,5);
  assert.equal((await run(top,{fluency:98})).fluency.score,5);
  assert.equal((await run(recurring,{fluency:98})).fluency.score,3);
  const recoveredCoverage=await run(top,{fluency:98,recognizedSeconds:9});
  assert.equal(recoveredCoverage.fluency.score,5);
  assert.equal(recoveredCoverage.deliveryEvidence.azureRecognizedFraction,9/21);
  assert.equal(recoveredCoverage.deliveryEvidence.fluencyCoverageHold,undefined);
  assert.deepEqual(recoveredCoverage.deliveryFailureTraits,[]);
  assert.equal((await run(top,{fluency:null})).fluency.score,5);
  assert.equal((await run(top,{bandPolicy:delivery.STRICT_VERSION,fluency:98,recognizedSeconds:9})).fluency.score,null);
  assert.equal(reviews,13);
});

test('saved fluency retry reuses confirmed Azure marks without rerunning Azure', async () => {
  const delivery=require('../speaking-delivery');
  const wav=delivery.pcmWav(Buffer.alloc(32000*30));
  const recording={mime:'audio/wav',data:wav.toString('base64'),hash:'same-recording'};
  const cached={recordingHash:recording.hash,deliveryVersion:delivery.NATURAL_PAUSES_VERSION,
    deliveryEvidence:{sufficient:true,fluencyCoverageHold:true},deliveryFailureTraits:['fluency'],
    pronunciation:{score:5,raw:98},fluency:{score:null,raw:96},status:'assessed'};
  const options={question:{type:'ra'},reviewNaturalPauses:async(audio,seconds)=>{
    assert.equal(seconds,30);
    assert.deepEqual(delivery.pcmData(audio),delivery.pcmData(wav));
    return {...high,model:'fixture'};
  }};
  const result=await delivery.retryContextualFluency(recording,cached,options);
  assert.equal(result.fluency.score,5);
  assert.equal(result.fluency.azureBand,5);
  assert.deepEqual(result.pronunciation,cached.pronunciation);
  assert.equal(result.deliveryEvidence.fluencyCoverageHold,undefined);
  assert.equal(cached.fluency.score,null);
  assert.deepEqual(result.deliveryFailureTraits,[]);
  const unavailable=await delivery.retryContextualFluency(recording,cached,{...options,reviewNaturalPauses:async()=>null});
  assert.equal(unavailable.fluency.score,null);
  assert.equal(unavailable.deliveryEvidence.fluencyCoverageHold,true);
  assert.strictEqual(await delivery.retryContextualFluency({...recording,hash:'different'},cached,options),cached);
  const strict={...cached,deliveryVersion:delivery.STRICT_VERSION};
  assert.strictEqual(await delivery.retryContextualFluency(recording,strict,options),strict);
});

test('contextual review keeps a confirmed 5 when optional replay evidence is invalid', async () => {
  const result={score:5,reason:'The speaker phrases the sentences naturally.',
    evidence:[{kind:'strength',start:6.396,end:7.321,phrase:'pond'},
      {kind:'strength',start:20.5,end:21,phrase:'nutrients'}]};
  const request=async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(result)}}]})});
  const marked=await scorer.reviewNaturalPauses(Buffer.from('fixture'),20.94,{type:'ra'},{apiKey:'fixture',request});
  assert.equal(marked.score,5);
  assert.deepEqual(marked.evidence,[]);
  assert.match(marked.coaching,/natural phrases/);
});

test('an unsupported lower band is independently reviewed once, with no inferred score', async () => {
  let calls=0;
  const responses=[{score:4,reason:'Pause.',coaching:'Keep speaking.',evidence:[]},
    {score:5,reason:'Connected phrasing with a sentence boundary pause.',evidence:[]}];
  const request=async(_url,options)=>{
    const payload=JSON.parse(options.body);
    if(calls)assert.match(payload.messages[0].content,/Listen again independently/);
    const value=responses[calls++];
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
  };
  const grade=await scorer.reviewNaturalPauses(Buffer.from('fixture'),20.94,{type:'ra'},{apiKey:'fixture',request});
  assert.equal(calls,2);
  assert.equal(grade.score,5);
});

test('multiple measured gaps prompt a second listen for a contextual 5, with any deduction tied to audible evidence',async()=>{
  const gaps=[{start:2.681,end:3.769},{start:5.913,end:6.767},{start:7.535,end:8.495},{start:21.22,end:22.02}];
  const disruption={kind:'score-impact',event:'disruption',quickRecovery:false,
    observation:'The speaker stops before completing the phrase.',impact:'The noun phrase is split.',
    phrase:'oral history interview',start:2.45,end:4.01};
  const supported={score:3,reason:'Recurring stops inside phrases impair continuity.',coaching:'Keep each phrase connected.',
    sustainedDisruption:false,evidence:[disruption,{...disruption,phrase:'remembers an event',start:7.12,end:8.65}]};
  const top={score:5,reason:'Clear phrasing.',coaching:'Keep this rhythm.',evidence:[],sustainedDisruption:false};
  const wav=Buffer.from('fixture');
  for(const [followup,pauses,expected,calls] of [[supported,gaps,3,2],[top,gaps,5,2],
    [{...supported,evidence:[disruption]},gaps,5,2],[supported,gaps.slice(0,1),5,1]]){
    let requests=0;
    const result=await scorer.reviewNaturalPauses(wav,30.12,{type:'ra'},{apiKey:'fixture',
      measure:async(full,evidence,options)=>{
        assert.equal(full,wav);
        assert.deepEqual(evidence,[]);
        assert.equal(options.scanPauses,true);
        return {pauses};
      },request:async(_url,options)=>{
        const payload=JSON.parse(options.body);
        if(requests){
          assert.deepEqual(JSON.parse(payload.messages[1].content[0].text).acousticReviewIntervals,pauses);
          assert.match(payload.messages[0].content,/natural pause at an idea boundary/);
          assert.equal(payload.messages[1].content[1].input_audio.data,wav.toString('base64'));
        }
        const value=requests++?followup:top;
        return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
      }});
    assert.equal(requests,calls);
    assert.equal(result.score,expected);
    assert.equal(result.secondReview?.applied,calls===2?expected===3:undefined);
  }
});

test('contextual delivery reviews both traits independently and checks a proposed 4 against listener impact', async () => {
  const delivery=require('../speaking-delivery');
  const wav=delivery.pcmWav(Buffer.alloc(32000*20));
  const recording={mime:'audio/wav',data:wav.toString('base64')};
  const question={type:'ra',text:'An example includes enough separate words for an independent assessment of the original recorded reading sample.'};
  const pronunciation={status:'scored',score:5,pattern:'clear',overallImpact:'none',
    reason:'The sounds and stress are clear throughout.',nextStep:'Keep the clear stress on reading.',
    evidence:[{kind:'strength',phrase:'reading',start:8,end:9,observation:'Clear vowel and syllable stress.',impact:''}]};
  const disruption={kind:'score-impact',event:'disruption',quickRecovery:false,phrase:'an example',start:1,end:2,
    observation:'The phrase stops between words.',impact:'The listener has to wait to connect the words.'};
  const fluency={score:4,reason:'Mostly connected with some disruption.',coaching:'Join each phrase.',sustainedDisruption:false,
    evidence:[disruption,{...disruption,phrase:'recorded reading',start:6,end:7}]};
  const followup={...fluency,score:3,reason:'Repeated interruptions make adjacent phrases hard to follow.'};
  let calls=0;
  const out=await delivery.assessRecording(recording,{
    question,transcript:question.text+' Another phrase gives the required speech evidence.',
    bandPolicy:delivery.CONTEXTUAL_DELIVERY_VERSION,apiKey:'fixture',endpoint:'https://example.invalid',
    request:async()=>({ok:true,json:async()=>({Duration:190000000,NBest:[{AccuracyScore:85,FluencyScore:99}]})}),
    reviewNaturalPauses:(audio,seconds,q,opts)=>scorer.reviewNaturalPauses(audio,seconds,q,{...opts,apiKey:'fixture',measure:async()=>({pauses:[]}),
      request:async(_url,request)=>{
        const body=JSON.parse(request.body);
        assert.equal(body.messages[1].content[1].input_audio.data,recording.data);
        assert.equal(body.tool_choice.function.name,calls?'record_contextual_fluency':'record_contextual_delivery');
        const output=calls++?followup:{fluency,pronunciation};
        return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(output)}}]})};
      }})
  });
  assert.equal(calls,2);
  assert.deepEqual([out.pronunciation.score,out.fluency.score],[5,3]);
  assert.deepEqual([out.pronunciation.azureBand,out.fluency.azureBand],[3,5]);
  assert.equal(out.fluency.secondReview.applied,true);
  assert.equal(out.pronunciation.provider,'openai');

  const broken={...pronunciation,score:3,pattern:'recurring_difficulty',overallImpact:'noticeable'};
  const partial=await scorer.reviewNaturalPauses(wav,20,question,{apiKey:'fixture',includePronunciation:true,measure:async()=>null,
    request:async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({fluency:followup,pronunciation:broken})}}]})})});
  assert.equal(partial.score,3);
  assert.equal(partial.pronunciation,undefined);

  const cached={...out,recordingHash:'same',pronunciation:{...out.pronunciation,score:null},deliveryFailureTraits:['pronunciation']};
  const recovered=await delivery.retryContextualFluency({...recording,hash:'same'},cached,{question,
    reviewNaturalPauses:async(_audio,_duration,_question,opts)=>{
      assert.equal(opts.includePronunciation,true);
      assert.equal(opts.deliveryVersion,delivery.CONTEXTUAL_DELIVERY_VERSION);
      return {...fluency,pronunciation};
    }});
  assert.equal(recovered.pronunciation.score,5);
  assert.deepEqual(recovered.fluency,out.fluency);
});

test('Azure and Praat observations reach the whole-audio reviewer for every band and do not override heard evidence', async t => {
  const delivery=require('../speaking-delivery');
  const audio={mime:'audio/wav',data:delivery.pcmWav(Buffer.alloc(32000*20)).toString('base64')};
  const question={type:'ra',text:'This complete sentence has enough words for a verified audio assessment of both separately scored speaking delivery traits.'};
  const praat=[{kind:'acoustic-observation',start:3,end:4,praat:{pauseSeconds:1}},
    {kind:'acoustic-observation',start:0,end:20,praat:{pitchSpanSemitones:3.1}}];
  t.mock.method(require('../speaking-praat'),'replayEvidence',async(_wav,secs,options)=>{
    assert.equal(secs,20);assert.equal(options.maxPauses,4);return praat;
  });
  const issue=(start,end)=>({kind:'score-impact',phrase:'verified phrase',start,end,
    observation:'A recurring audible difficulty in this stretch.',impact:'The listener has trouble following or understanding this phrase.'});
  const run=async (band,flowImpact,bandPolicy=delivery.EVIDENCE_DELIVERY_VERSION)=>{
    const evidence=band===5?[]:[issue(2.7,4.3),issue(11,13)];
    const fluency={score:band,flowImpact,reason:'The band reflects the flow of the whole recording.',coaching:'Group each phrase.',
      sustainedDisruption:false,evidence:evidence.map(item=>({...item,event:'disruption',quickRecovery:false}))};
    const pronunciation={score:band,status:'scored',pattern:band===5?'clear':'recurring_difficulty',
      overallImpact:band===5?'none':band===1?'severe':band===2?'substantial':'noticeable',
      reason:'The band reflects intelligibility.',nextStep:'Practise this phrase at your normal pace.',
      evidence:band===5?[{kind:'strength',phrase:'complete',start:2,end:2.4,observation:'Clear sounds.',impact:''}]:evidence};
    return delivery.assessRecording(audio,{question,transcript:question.text,bandPolicy,
      apiKey:'fixture',endpoint:'https://example.invalid',request:async()=>({ok:true,json:async()=>({
        Duration:150000000,NBest:[{AccuracyScore:98,FluencyScore:98,ProsodyScore:88,Words:[
          {Word:'complete',Offset:20000000,Duration:4000000,AccuracyScore:65,ErrorType:'Mispronunciation'}
        ]}]
      })}),
      reviewNaturalPauses:(wav,seconds,item,opts)=>scorer.reviewNaturalPauses(wav,seconds,item,{
        ...opts,apiKey:'fixture',measure:async()=>({pauses:[]}),request:async(_url,options)=>{
          assert.equal(opts.deliveryVersion,bandPolicy);
          const body=JSON.parse(options.body);
          const input=JSON.parse(body.messages[1].content[0].text);
          assert.equal(body.messages[1].content[1].input_audio.data,audio.data);
          assert.equal(input.reviewEvidence.azure.recognizedFraction,.75);
          assert.deepEqual(input.reviewEvidence.azure.words,[{word:'complete',start:2,end:2.4,accuracy:65,errorType:'Mispronunciation'}]);
          assert.equal(input.reviewEvidence.praat[0].pauseSeconds,1);
          assert.equal(input.reviewEvidence.praat[1].pitchSpanSemitones,3.1);
          assert.match(body.messages[0].content,/Before scoring either trait, examine the available Azure word timings/);
          const value=body.tool_choice.function.name==='record_contextual_delivery'?{fluency,pronunciation}:fluency;
          return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
        }})
    });
  };
  for(const [index,impact] of ['pervasive','frequent','noticeable','limited','connected'].entries()){
    const band=index+1;
    const result=await run(band,impact);
    assert.equal(result.fluency.score,band);
    assert.equal(result.pronunciation.score,band);
    assert.equal(result.fluency.azureBand,5);
    assert.ok(result.fluency.evidence.some(item=>item.kind==='acoustic-observation'));
  }
  const v2=await run(4,'limited',delivery.EVIDENCE_DELIVERY_V2);
  assert.equal(v2.fluency.version,delivery.EVIDENCE_DELIVERY_V2);
  assert.equal(v2.pronunciation.version,delivery.EVIDENCE_DELIVERY_V2);
  const inconsistent=await run(1,'limited');
  assert.equal(inconsistent.fluency.score,null);
  assert.equal(inconsistent.pronunciation.score,1);
});

test('delivery v2 repairs invalid Pronunciation once while keeping the verified Fluency mark', async t => {
  const {EVIDENCE_DELIVERY_V2}=require('../speaking-delivery');
  const warn=t.mock.method(console,'warn',()=>{});
  const heard={kind:'strength',phrase:'opening hours',start:1,end:2,observation:'The stress is clear.',impact:''};
  const pronunciation={status:'scored',score:5,pattern:'clear',overallImpact:'none',
    reason:'The words are clear.',nextStep:'Keep the stress on opening.',evidence:[heard]};
  const fluency={score:5,reason:'The phrasing is connected.',coaching:'Keep this grouping.',sustainedDisruption:false,evidence:[]};
  const requests=[];
  const result=await scorer.reviewNaturalPauses(Buffer.from('fixture'),10,{type:'rs'},{
    apiKey:'fixture',deliveryVersion:EVIDENCE_DELIVERY_V2,includePronunciation:true,measure:async()=>({pauses:[]}),
    request:async(_url,options)=>{
      const body=JSON.parse(options.body);
      requests.push(body.tool_choice.function.name);
      const prompt=body.messages[0].content;
      assert.match(prompt,/Accept intelligible regional and national accents/);
      assert.match(prompt,/noise, clipping or insufficient speech/);
      assert.match(prompt,/Use strength for a success and refinement for optional polish/);
      assert.doesNotMatch(prompt,/judge Oral Fluency alone|grammar or pronunciation/);
      const value=requests.length===1 ? {fluency,pronunciation:{...pronunciation,evidence:[]}} : pronunciation;
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
    }
  });
  assert.deepEqual(requests,['record_contextual_delivery','record_contextual_pronunciation']);
  assert.equal(result.score,5);
  assert.equal(result.pronunciation.score,5);
  assert.equal(warn.mock.callCount(),1);
  assert.match(warn.mock.calls[0].arguments[1],/score-evidence/);
  assert.doesNotMatch(warn.mock.calls[0].arguments[1],/opening hours/);
});

test('contextual pronunciation review includes the published Pearson bands and rejects a lenient 4 rationale', async () => {
  const {EVIDENCE_DELIVERY_V2}=require('../speaking-delivery');
  const requests=[];
  const pronunciation={status:'scored',score:4,pattern:'recurring_difficulty',overallImpact:'noticeable',
    reason:'Repeated mispronunciations make several words harder to identify.',nextStep:'Repeat the flagged words and record them again.',
    evidence:[1,5].map(start=>({kind:'score-impact',phrase:'[unclear speech]',start,end:start+1,
      observation:'A recurring sound error makes the word unclear.',impact:'The listener needs context to identify the word.'}))};
  const fluency={score:5,reason:'The phrasing is connected.',coaching:'Keep the phrase grouping.',sustainedDisruption:false,evidence:[]};
  const result=await scorer.reviewNaturalPauses(Buffer.from('fixture'),10,{type:'rts'}, {
    apiKey:'fixture',deliveryVersion:EVIDENCE_DELIVERY_V2,includePronunciation:true,measure:async()=>({pauses:[]}),
    request:async(_url,options)=>{
      const body=JSON.parse(options.body); requests.push(body.messages[0].content);
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({fluency,pronunciation})}}]})};
    }
  });
  assert.equal(result.pronunciation.score,4);
  assert.match(requests[0],/All vowels and consonants are easily understood/);
  assert.match(requests[0],/All words are easily understood even if there are a few minor/);
  assert.match(requests[0],/If mispronunciations recur across several words or make more than a few words unclear, reassess at 3 or below/);
});

test('delivery v2 requires a blind, evidence-valid third judgment to change an initial Fluency 4', async () => {
  const {EVIDENCE_DELIVERY_V2}=require('../speaking-delivery');
  const first={score:4,reason:'Some interruptions break the phrasing.',coaching:'Keep each phrase together.',sustainedDisruption:false,
    evidence:[1,4].map(start=>({kind:'score-impact',event:'disruption',quickRecovery:false,phrase:'opening hours',start,end:start+1,
      observation:'The speaker stops before finishing the phrase.',impact:'The listener waits for the rest of the phrase.'}))};
  const lower={...first,score:3,reason:'Repeated interruptions make it hard to follow.'};
  const higher={...first,score:5,reason:'Phrasing stays connected.',evidence:[]};
  for(const [challenge,third,expected] of [[lower,lower,3],[higher,higher,5],[lower,higher,4],[higher,null,4]]) {
    const observed=[];
    const replies=[first,challenge,third];
    const result=await scorer.reviewNaturalPauses(Buffer.from('fixture'),10,{type:'rs'},{
      apiKey:'fixture',deliveryVersion:EVIDENCE_DELIVERY_V2,measure:async()=>({pauses:[]}),
      request:async(_url,options)=>{
        const body=JSON.parse(options.body);
        observed.push(body.messages);
        const value=replies.shift();
        return value===null ? {ok:false,status:503} : {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
      }
    });
    assert.equal(result.score,expected);
    assert.equal(result.secondReview.corroboratingScore,third?.score??null);
    assert.equal(observed.length,3);
    assert.match(observed[2][0].content,/Give an independent Fluency judgment/);
    assert.doesNotMatch(JSON.stringify(observed[2]),/Some interruptions break|Repeated interruptions make|Phrasing stays connected|acousticReviewIntervals/);
  }
});

test('delivery v2 logs a rejected Pronunciation repair and keeps a valid unassessed receipt without retry', async t => {
  const {EVIDENCE_DELIVERY_V2}=require('../speaking-delivery');
  const warn=t.mock.method(console,'warn',()=>{});
  const fluency={score:5,reason:'The phrases flow.',coaching:'Keep this phrasing.',sustainedDisruption:false,evidence:[]};
  const unassessed={status:'unassessed',score:null,pattern:'unassessable',overallImpact:'unassessable',
    reason:'Noise obscures the words.',nextStep:'Check microphone placement.',evidence:[]};
  const invalid={...unassessed,status:'scored',score:4};
  for (const [candidate,expectedCalls,expectedLogs] of [[invalid,2,2],[unassessed,1,0]]) {
    const logs=warn.mock.callCount();
    let calls=0;
    const result=await scorer.reviewNaturalPauses(Buffer.from('fixture'),10,{type:'rs'},{
      apiKey:'fixture',deliveryVersion:EVIDENCE_DELIVERY_V2,includePronunciation:true,measure:async()=>null,
      request:async()=>{
        const value=++calls===1 ? {fluency,pronunciation:candidate} : invalid;
        return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
      }
    });
    assert.equal(result.score,5);
    assert.equal(calls,expectedCalls);
    assert.equal(warn.mock.callCount()-logs,expectedLogs);
    assert.equal(result.pronunciation?.status,candidate.status==='unassessed'?'unassessed':undefined);
  }
});

test('Complete mock delivery can review a short spoken response without fabricating a mark',async()=>{
 const delivery=require('../speaking-delivery');
 const bytes=delivery.pcmWav(Buffer.alloc(16000));
 const recording={mime:'audio/wav',data:bytes.toString('base64'),hash:require('node:crypto').createHash('sha256').update(bytes).digest('hex')};
 const question={type:'rs',text:'Please close the library door.'};
 let calls=0;
 const options={question,transcript:'close the door',bandPolicy:delivery.EVIDENCE_DELIVERY_V2,
  apiKey:'fixture',endpoint:'https://example.invalid',contentIndependent:true,
  request:async()=>({ok:true,json:async()=>({Duration:5000000,NBest:[{AccuracyScore:91,FluencyScore:88}]})}),
  reviewNaturalPauses:async(_audio,_time,_q,_options)=>{calls++;return {
    score:3,reason:'The short phrase was broken.',coaching:'Connect the final words.',evidence:[],
    pronunciation:{score:4,reason:'The words remained intelligible.',evidence:[]}
  };}
 };
 const original=await delivery.assessRecording(recording,options);
 assert.equal(calls,0);assert.equal(original.deliveryEvidence.sufficient,false);
 const marked=await delivery.assessRecording(recording,{...options,reviewShortSpeech:true});
 assert.equal(calls,1);assert.equal(marked.deliveryEvidence.shortSpeechReview,true);
 assert.deepEqual([marked.pronunciation.score,marked.fluency.score],[4,3]);
 const resumed=await delivery.assessRecording(recording,{...options,reviewShortSpeech:true,
  previousReview:{...marked,recordingHash:recording.hash,fluency:{...marked.fluency,score:null}},
  request:async()=>assert.fail('Do not request Azure again for a saved review'),
  reviewNaturalPauses:async(_audio,_time,_q,{includePronunciation,includeFluency})=>{
    assert.equal(includePronunciation,false);assert.equal(includeFluency,true);
    return {score:3,reason:'The phrase was broken.',evidence:[]};
  }
 });
 assert.deepEqual(resumed.pronunciation,marked.pronunciation);
 assert.equal(resumed.fluency.score,3);
 const unavailable=await delivery.assessRecording(recording,{...options,reviewShortSpeech:true,reviewNaturalPauses:async()=>null});
 assert.equal(unavailable.deliveryEvidence.sufficient,false);
 assert.deepEqual([unavailable.pronunciation.score,unavailable.fluency.score],[null,null]);
});

test('shared delivery independently replays disputed Pronunciation 5s across all six tasks', async t => {
  const {EVIDENCE_DELIVERY_V3}=require('../speaking-delivery');
  t.mock.method(console,'warn',()=>{});
  const clear={status:'scored',score:5,pattern:'clear',overallImpact:'none',
    reason:'The words are clear.',nextStep:'Keep the clear stress.',
    evidence:[{kind:'strength',phrase:'opening hours',start:1,end:2,observation:'Clear stress.',impact:''}]};
  const difficult={...clear,score:4,pattern:'recurring_difficulty',overallImpact:'noticeable',
    reason:'Recurring vowel issues make isolated words harder to understand.',
    evidence:[1,5].map(start=>({kind:'score-impact',start,end:start+1,phrase:'opening',
      observation:'A vowel obscures the word.',impact:'The listener needs context to identify it.'}))};
  const fluency={score:5,flowImpact:'connected',reason:'The phrases flow.',coaching:'Keep grouping phrases.',
    sustainedDisruption:false,evidence:[]};
  for (const [type,replay,expected] of [
    ['ra',difficult,4],['rs',clear,5],['di',difficult,4],['rl',clear,5],['sgd',difficult,4],['rts',null,undefined]
  ]) {
    const calls=[];
    const result=await scorer.reviewNaturalPauses(Buffer.from('fixture'),10,{type},{
      apiKey:'fixture',deliveryVersion:EVIDENCE_DELIVERY_V3,includePronunciation:true,
      reviewEvidence:{azure:{accuracy:98,words:[{word:'opening',start:1,end:2,accuracy:65,errorType:'Mispronunciation'}]}},
      measure:async()=>({pauses:[{start:2,end:4}]}),
      request:async(_url,options)=>{
        const body=JSON.parse(options.body), name=body.tool_choice.function.name;
        calls.push(name);
        if(name==='record_contextual_pronunciation'){
          assert.match(body.messages[0].content,/independent pronunciation judgment/);
          if(!replay)return {ok:false,status:503};
        }else{
          assert.match(body.messages[0].content,/one or two seconds with no deduction/);
        }
        const value=name==='record_contextual_delivery'?{pronunciation:clear,fluency}
          :name==='record_contextual_pronunciation'?replay:fluency;
        return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
      }
    });
    assert.deepEqual(calls,['record_contextual_delivery','record_contextual_pronunciation','record_contextual_fluency'],type);
    assert.equal(result.pronunciation?.score,expected,type);
    assert.equal(result.score,5,type);
  }
});

test('shared Fluency replay can confirm recurring interruptions beyond a single acoustic lead',async()=>{
  const {EVIDENCE_DELIVERY_V3}=require('../speaking-delivery');
  const connected={score:5,reason:'The phrases flow.',coaching:'Keep grouping phrases.',sustainedDisruption:false,evidence:[]};
  const disrupted={...connected,score:3,reason:'Repeated interruptions leave parts of phrases hanging.',
    evidence:[1,6].map(start=>({kind:'score-impact',event:'restart',quickRecovery:false,start,end:start+.5,
      phrase:'opening hours',observation:'The speaker stops mid-phrase and starts again.',
      impact:'The listener has to wait for the rest of each phrase.'}))};
  const replies=[connected,disrupted,disrupted];
  const result=await scorer.reviewNaturalPauses(Buffer.from('fixture'),10,{type:'rts'},{
    apiKey:'fixture',deliveryVersion:EVIDENCE_DELIVERY_V3,measure:async()=>({pauses:[{start:2,end:4}]}),
    request:async()=>{
      const value=replies.shift();
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})};
    }
  });
  assert.equal(result.score,3);
  assert.equal(result.secondReview.corroboratingScore,3);
  assert.equal(replies.length,0);
});
