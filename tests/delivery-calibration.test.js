'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../speaking-intonation');
const {VERSION,adjustment,calibrate}=require('../full-mock/intonation-aggregate');
const {studentVoiceReview}=require('../speaking-feedback-view');
function review(type,extra={}) {
  return {version:VERSION,holistic:{span:7,eligible:true,long:true,consistent:false,targets:10,loud:3,
    calibration:{type,words:100,placed:9,breaks:20,run:5,accuracy:94,ending:90,pron:90,prosody:85,
      low:0,repeats:0,unclear:false,...extra}}};
}
const pair=overrides=>['di','rl'].map(t=>review(t,overrides));
test('2B bonus is gradual and continuous speech carries no extra penalty',()=>{
  assert.equal(engine.VERSION,VERSION);
  for (const [extra,amount] of [[{},5],[{run:6},4],[{placed:7},2],[{run:10,placed:1},0],
    [{accuracy:93.99},0],[{accuracy:null},0],[{run:null},0],[{placed:21},0]]) {
    assert.equal(adjustment(pair(extra),VERSION),amount-1);
  }
  assert.equal(adjustment(pair({}).map(r=>({...r,version:'holistic-delivery-v3'})),'holistic-delivery-v3'),-1);
  assert.equal(adjustment(pair({}).slice(1),VERSION),5);
});
test('repetition and weak articulation must coincide across extended tasks',()=>{
  const flags={accuracy:84,pron:84,prosody:79,ending:86,repeats:1,low:3};
  for(const patch of [{low:1},{repeats:0},{low:null},{repeats:NaN}])
    assert.equal(calibrate(pair({...flags,...patch}),VERSION).penalty,0);
  assert.equal(calibrate(pair(flags),VERSION).penalty,5);
  const all=[...pair(flags),review('rs',{...flags,pron:78})];
  assert.equal(calibrate(all,VERSION).penalty,7);
  assert.equal(calibrate(all.map(x=>({...x,version:'holistic-delivery-v3'})),VERSION).penalty,0);
  assert.equal(calibrate([review('rs',flags),review('ra',flags)],VERSION).penalty,0);
});
test('2B counts each RA gap once even without weak phoneme evidence',async()=>{
  const r=await assessed('ra',false);
  const row=r.deliveryEvidence.intonationShadow;
  assert.equal(row.readingGap,true);
  assert.equal(calibrate([row],VERSION).clarity,1);
  assert.equal(calibrate(Array(6).fill(row),VERSION).clarity,6);
  assert.equal(calibrate([review('ra',{unclear:true})],VERSION).clarity,0);
});
test('2B rounds the first pass before applying gated high and low adjustments',()=>{
  const score=(base,rows)=>Math.round(base+adjustment(rows,VERSION,base));
  assert.equal(score(81,pair({})),89);
  assert.equal(score(75.6,pair({})),82);
  assert.equal(score(80,[]),80);
  const weak={accuracy:84,pron:84,prosody:79,ending:86,repeats:1,low:3};
  assert.equal(score(60,[...pair(weak),review('rs',{...weak,pron:78})]),50);
  assert.equal(score(58,pair(weak)),52);
});
async function assessed(type,weak=true,policy=VERSION){
  const words='one two three four five six seven eight nine ten eleven twelve'.split(' ').map((word,i)=>({
    word,start:i*.5,end:i*.5+.3,accuracy:weak&&i<4?40:98,phonemeScores:[90,45]}));
  const r={deliveryEvidence:{sufficient:true,azureRecognizedFraction:1,spokenWords:12},
    pronunciation:{score:4,raw:90},fluency:{score:4,raw:89}};
  const profile={span:7,quiet:[[1.8,2.1]],rows:words.map(()=>[1,2])};
  await engine.assess(r,{type,text:'a truly different sentence five six seven eight nine ten eleven twelve'},'',words,null,policy,()=>true,async()=>profile);
  return r;
}
test('unmatched words need sound evidence and drills never disclose calibration',async()=>{
  const r=await assessed('ra');
  const c=r.deliveryEvidence.intonationShadow.holistic.calibration;
  assert.equal(c.unclear,true);
  assert.equal(c.ending,45);
  assert.equal(c.accuracy,67.5);
  assert.equal(c.run,3.7);
  assert.equal((await assessed('ra',false)).deliveryEvidence.intonationShadow.holistic.calibration.unclear,false);
  assert.equal((await assessed('ra',true,'holistic-delivery-v3')).deliveryEvidence.intonationShadow.holistic.calibration,undefined);
  const view=studentVoiceReview(r.voiceReview);
  assert.match(view.pronunciation,/last sound/);
  assert.doesNotMatch(JSON.stringify(view),/calibration|phonemeScores|67\.5/);
});
test('both provider schemas preserve missing final phoneme observations',()=>{
  const {extractAssessment}=require('../speaking-delivery');
  const result=extractAssessment({NBest:[{Words:[{Word:'sample',Phonemes:[{AccuracyScore:99},{PronunciationAssessment:{AccuracyScore:52}},{}]}]}]});
  assert.deepEqual(result.words[0].phonemeScores,[99,52,null]);
});
test('mock booklet uses the same safe drill text as the practice review',async()=>{
  const {project,definition}=require('../public/mock-booklet');
  const r=await assessed('rs');
  const voiceReview=studentVoiceReview(r.voiceReview);
  const record=project({labels:{rs:'Repeat Sentence'},speaking:[{question:{type:'rs'},content:{total:2},
    providers:{azure:{fluency:{voiceReview}}}}]});
  const pdf=JSON.stringify(definition({...record,title:'Speaking',score:'Speaking 75/90',skills:[],user:'Demo',at:'Today',status:'Completed'}));
  assert.match(pdf,/last sound/);
  assert.match(pdf,/whole sentence/);
  assert.doesNotMatch(pdf,/calibration|phonemeScores|holistic-delivery|67\.5/);
});
test('a confirmed restart ceiling prevents the response from also generating a repeat penalty',()=>{
  const tokens='my home my home our school our school their city their city one two three four five six seven eight nine ten eleven twelve'.split(' ');
  const clips=tokens.map((word,i)=>({word,start:i*.3,end:i*.3+.25}));
  const shadow=review('di',{low:12,repeats:3});
  shadow.holistic.calibration.words=tokens.length;
  const result={voiceReview:{clips},deliveryEvidence:{intonationShadow:shadow},fluency:{intonation:{version:VERSION,proposed:91}}};
  engine.confirmRestarts(result,tokens.join(' '));
  assert.equal(result.fluency.intonation.restart,true);
  assert.equal(shadow.holistic.calibration.repeats,0);
  assert.equal(calibrate([shadow,review('rl')],VERSION).penalty,0);
});
test('listening uses only integrated tasks and ignores a gated or excluded response',()=>{
  const {deliveryOffsets}=require('../full-mock/aggregation');
  const configured=require('../full-mock/profiles').SNAPSHOT;
  const rows=['di','rl','sgd','rs'].map(type=>({id:type,type,valid:true,result:{scores:{content:1}}}));
  const items=Object.fromEntries(rows.map(({id})=>[id,{stages:{delivery:{status:'complete',intonationShadow:review(id)}}}]));
  const state={assessment:{items,snapshot:{scoringSources:{files:{'full-mock/intonation-aggregate.js':{version:VERSION}}}}}};
  const listening=()=>deliveryOffsets(rows,state,configured,80,configured.profiles.listening);
  assert.equal(listening().rl,4/80);
  rows[1].result.scores.content=0;
  assert.equal(listening().rl,4/80);
  rows[2].valid=false;
  assert.equal(listening().rl,0);
});
test('untranscribed sound gets a timed check without changing the score or treating silence as speech',async()=>{
  const words=Array.from({length:28},(_,i)=>({word:'item'+i,start:i*.3+(i<12?0:3),end:i*.3+.2+(i<12?0:3),
    accuracy:95,phonemeScores:i===2||i===3?[56,68]:[95,99]}));
  async function run(quiet){
    const r={deliveryEvidence:{sufficient:true,spokenWords:28,azureRecognizedFraction:.9},
      pronunciation:{score:4,raw:90},fluency:{score:4,raw:85}};
    const profile={span:7,quiet,rows:words.map(()=>[2,1])};
    await engine.assess(r,{type:'sgd'},'',words,null,VERSION,()=>true,async()=>profile);
    return r;
  }
  const gap=await run([]),pause=await run([[3.5,6.6]]);
  assert.match(gap.voiceReview.fluency,/Replay 3.5–6.6s/);
  assert.doesNotMatch(pause.voiceReview.fluency,/transcript may have missed/);
  assert.match(gap.voiceReview.pronunciation,/highlighted sounds/);
  assert.equal(gap.voiceReview.clips[2].cue,'sound');
  assert.equal(gap.deliveryEvidence.intonationShadow.holistic.calibration.unclear,false);
});
test('REST keeps word granularity by default and can obtain final sound evidence in the same request',async()=>{
  const delivery=require('../speaking-delivery');
  const seen=[];
  const request=async(_,config)=>{
    seen.push(JSON.parse(Buffer.from(config.headers['Pronunciation-Assessment'],'base64')).Granularity);
    return {ok:true,json:async()=>({NBest:[{AccuracyScore:90,FluencyScore:90,Words:[{
      Word:'sample',AccuracyScore:97,Phonemes:[{AccuracyScore:92},{AccuracyScore:60}]
    }]}]})};
  };
  const options={apiKey:'synthetic',endpoint:'https://example.invalid',request};
  await delivery.azureAssess(Buffer.alloc(0),'sample',options);
  const r=await delivery.azureAssess(Buffer.alloc(0),'sample',{...options,phonemes:true});
  assert.deepEqual(seen,['Word','Phoneme']);
  assert.deepEqual(r.words[0].phonemeScores,[92,60]);
});
test('3B scales both penalties gradually and preserves the previous policy',()=>{
  const {PREVIOUS}=require('../full-mock/intonation-aggregate');
  const weak={words:400,accuracy:84,pron:84,prosody:79,ending:86,repeats:3,low:9};
  const rows=[...pair(weak),review('rs',{...weak,pron:78})];
  const previous=rows.map(r=>({...r,version:PREVIOUS}));
  assert.equal(calibrate(previous,PREVIOUS).penalty,0);
  assert.equal(calibrate(rows,VERSION).penalty,3.5);
  assert.equal(Math.round(54+adjustment(rows,VERSION,54)),49);
  for(const patch of [{low:6},{repeats:2}])
    assert.equal(calibrate(pair({...weak,...patch}),VERSION).penalty,0);
  assert.equal(calibrate(pair({...weak,low:12,repeats:3}),VERSION).penalty,2.5);
  assert.equal(calibrate(pair({...weak,low:9,repeats:4}),VERSION).penalty,2.5);
});
test('3B restricts only low-content pronunciation with measured weak sounds',()=>{
  const {responseRaw,PREVIOUS,midpoint}=require('../full-mock/intonation-aggregate');
  function check(type,accuracy,content=3,name='pronunciation',policy=VERSION,raw=96){
    const r={...review(type,{accuracy}),version:policy};
    return responseRaw(name,raw,policy,r,type,content);
  }
  for(const type of ['rs','di','rl','sgd','rts']){
    assert.equal(midpoint('pronunciation',check(type,85.99)),2);
    for(const score of [86,97,null,undefined,NaN,0,-1])assert.equal(check(type,score),96);
    assert.equal(check(type,85,4),96);
    assert.equal(check(type,85,3,'fluency'),96);
    assert.equal(check(type,85,3,'pronunciation',PREVIOUS),96);
    assert.equal(check(type,85,3,'pronunciation',VERSION,60),60);
  }
  assert.equal(check('ra',80),96);
});
