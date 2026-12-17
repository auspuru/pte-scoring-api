'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {adjustment,reward,evaluate,shadow}=require('../speaking-intonation');
const azure=require('../speaking-delivery');
const continuous=require('../azure-continuous-delivery');
const words=Array.from({length:12},(_,i)=>({word:'example',start:i*.4,end:i*.4+.35}));
const profile={span:9.4,rows:words.map((_,i)=>i<8?[2,2]:[-1,-3])};
const result=()=>({deliveryEvidence:{sufficient:true,azureRecognizedFraction:.8,spokenWords:12},
  pronunciation:{score:5,raw:97},fluency:{score:3,raw:78}});
const V3B=require('../full-mock/intonation-aggregate').V3B;
test('pitch intervals include 10 and 11 in the neutral range',()=>{
  for(const [value,expected] of [[null,null],[NaN,null],[-1,null],[0,-2],[2.9,-2],[3,-1],[5,0],
    [6,2],[7,4],[8,6],[9,8],[9.9,8],[10,0],[11,0],[11.1,-2],[13,-2],[13.1,-4],[15,-4],[15.1,-6],[37,null]])
    assert.equal(adjustment(value),expected);
  assert.deepEqual([.75,.65,.55,.45,.35,.34].map(reward),[1,.9,.75,.5,.25,0]);
});
test('four missed targets and two hesitations retain full credit',()=>{
  const paused=words.map((w,i)=>{const delay=Math.floor(i/4)*1.3;return {...w,start:w.start+delay,end:w.end+delay};});
  const review=evaluate(paused,'',profile);
  assert.equal(review.hits,8);
  assert.equal(review.emphasis,1);
  assert.equal(review.bonus,8);
  assert.equal(evaluate(words,'',{span:9,rows:words.map((_,i)=>[i%2?5:-5,2])}).bonus,0);
});
test('all six tasks preserve native scores, cap proposals and skip unreliable evidence',async()=>{
  for(const type of ['ra','rs','di','rl','sgd','rts','asq']){
    const r=result();
    await shadow(r,{type},'',words,null,async()=>profile);
    const comparison=r.deliveryEvidence.intonationShadow;
    if(type!=='asq'){
      assert.equal(comparison.pronunciation.proposed,100);
      assert.equal(comparison.fluency.proposed,86);
    }else assert.equal(comparison,undefined);
    delete r.voiceReview;
    delete r.deliveryEvidence.intonationShadow;
    assert.deepEqual(r,result());
  }
  for(const measure of [async()=>null,async()=>{throw Error('offline');},async()=>({...profile,rows:words.map(()=>null)})]){
    const r=result();
    await shadow(r,{type:'rs'},'',words,null,measure);
    assert.deepEqual(r,result());
  }
  for(const evidence of [{sufficient:false},{azureRecognizedFraction:.49}]){
    const r=result();
    Object.assign(r.deliveryEvidence,evidence);
    await shadow(r,{type:'rs'},'',words,null,async()=>profile);
    assert.equal(r.deliveryEvidence.intonationShadow,undefined);
  }
});

test('real Praat agrees with replay pitch on both Azure paths and skips silence',
  {skip:process.env.PTE_TEST_INTONATION_AUDIO!=='1'},async t=>{
    const pcm=Buffer.alloc(16000*5*2);
    let phase=0;
    for(let i=0;i<pcm.length/2;i++){
      phase+=2*Math.PI*(165+35*Math.sin(2*Math.PI*i/16000))/16000;
      pcm.writeInt16LE(Math.round(8000*Math.sin(phase)),2*i);
    }
    const wav=azure.pcmWav(pcm);
    const praat=require('../speaking-praat');
    const [replay]=await praat.replayEvidence(wav,5);
    const pitch=replay.praat.pitchSpanSemitones;
    assert.ok(pitch>=6&&pitch<10);
    assert.equal(await praat.measure(azure.pcmWav(Buffer.alloc(pcm.length)),words,{profile:true}),null);
    const text=words.map(w=>w.word).join(' ');
    const question={type:'rs',text},bandPolicy=azure.PRONSCORE_PROSODY_VERSION;
    const options={question,bandPolicy,transcript:text,apiKey:'fake',endpoint:'https://speech.test',
      request:async()=>({ok:true,json:async()=>({Duration:5e7,NBest:[{
        PronunciationAssessment:{PronScore:80,AccuracyScore:85,ProsodyScore:75,FluencyScore:90},
        Words:words.map(w=>({Word:w.word,Offset:Math.round(w.start*1e7),Duration:35e5}))}]})})};
    const input={mime:'audio/wav',data:wav.toString('base64')};
    const before=process.env.PTE_INTONATION_SHADOW;
    t.after(()=>{if(before===undefined)delete process.env.PTE_INTONATION_SHADOW;else process.env.PTE_INTONATION_SHADOW=before;});
    process.env.PTE_INTONATION_SHADOW='0';
    const base=await azure.assessRecording(input,options);
    process.env.PTE_INTONATION_SHADOW='1';
    const reviewed=await azure.assessRecording(input,options);
    const native=await continuous.assessRecording(input,{question,bandPolicy,nativeFeedback:true,
      prepare:async()=>[wav],assess:async()=>[{words,accuracy:85,fluency:90,prosody:75,pronScore:80,duration:5e7,weight:5,transcript:text}]});
    for(const r of [reviewed,native]){
      assert.ok(r.deliveryEvidence.intonationShadow,'Praat/spaCy comparison unavailable or timed out');
      assert.equal(r.deliveryEvidence.intonationShadow.span,pitch);
    }
    assert.equal(reviewed.voiceReview.clips.length,words.length);
    process.env.PTE_INTONATION_SHADOW='0';
    const intonationPolicy=require('../speaking-intonation').VERSION;
    const scored=await azure.assessRecording(input,{...options,intonationPolicy});
    const mock=await continuous.assessRecording(input,{question,bandPolicy,intonationPolicy,nativeFeedback:true,
      prepare:async()=>[wav],assess:async()=>[{words,accuracy:85,fluency:90,prosody:75,pronScore:80,duration:5e7,weight:5,transcript:text}]});
    for(const item of [scored,mock]){
      assert.equal(item.pronunciation.intonation.base,80);
      assert.equal(item.pronunciation.intonation.proposed,82.5+item.deliveryEvidence.intonationShadow.bonus);
      assert.equal(item.fluency.intonation.proposed,82.5+item.deliveryEvidence.intonationShadow.bonus);
      assert.equal(require('../speaking-feedback-view').deliveryTrait(item.fluency).intonation,undefined);
    }
    delete reviewed.voiceReview;
    delete reviewed.deliveryEvidence.intonationShadow;
    assert.deepEqual(reviewed,base);
  });

test('spaCy word roles select targets and clause boundaries, with no double scoring',async()=>{
  const sample=words.map((w,i)=>({...w,word:i%2?'ships':'the',start:i,end:i+.3}));
  const signals={...profile,targets:words.map((_,i)=>i%2===1),boundaries:words.map(()=>true)};
  const review=evaluate(sample,'',signals);
  assert.equal(review.targets,6);
  assert.equal(review.phrasing,1);
  assert.ok(evaluate(sample,'',{...signals,boundaries:[]}).phrasing<1);
  const r=result();
  r.fluency.raw=1;
  const measure=async()=>({...signals,span:14});
  await shadow(r,{type:'rs'},'',sample,null,measure);
  await shadow(r,{type:'rs'},'',sample,null,measure);
  assert.equal(r.deliveryEvidence.intonationShadow.fluency.proposed,0);
  assert.equal(r.deliveryEvidence.intonationShadow.pronunciation.proposed,93);
  assert.equal(r.fluency.raw,1);
});

test('a busy worker skips the second comparison without blocking the primary score',async()=>{
  let finish;
  const first=shadow(result(),{type:'rs'},'',words,null,()=>new Promise(resolve=>{finish=resolve;}));
  const second=result();
  await shadow(second,{type:'rs'},'',words,null,async()=>profile);
  assert.deepEqual(second,result());
  finish(profile);
  await first;
});

test('an expired budget cannot turn a completed provider response into an error',()=>{
  const {hasTime}=require('../speaking-intonation');
  assert.equal(hasTime(Date.now()-8000,10000),false);
  assert.equal(hasTime(Date.now(),30000,()=>{throw Error('expired');}),false);
  assert.equal(hasTime(Date.now(),30000),true);
});
test('smooth timing without detectable prominence earns no bonus',()=>{
  assert.equal(evaluate(words,'',{span:9,rows:words.map(()=>[0,0])}).bonus,0);
});

test('smooth pitch with weak stress and repeated missed boundaries loses one point per trait',async()=>{
  const text='example example example. '.repeat(4);
  const weak={span:9.4,rows:words.map((_,i)=>[i<2?2:0,0])};
  const r=result();
  await shadow(r,{type:'ra',text},'',words,null,async()=>weak);
  const review=r.deliveryEvidence.intonationShadow;
  assert.equal(review.bonus,-1);
  assert.equal(review.pronunciation.proposed,96);
  assert.equal(review.fluency.proposed,77);
  assert.equal(evaluate(words,text,profile).bonus,8);
  for(const [span,expected] of [[10,0],[11,0],[12,-2],[14,-4]]){
    assert.equal(evaluate(words,text,{...weak,span}).bonus,expected);
  }
  const flat={span:8,rows:words.map(()=>[0,0])};
  assert.equal(evaluate(words,text.replaceAll('.',','),flat).bonus,0);
  assert.equal(evaluate(words,text.replace('.',''),flat).bonus,0);
  const long=words.concat(words.map(w=>({...w,start:w.start+4.8,end:w.end+4.8})));
  assert.equal(evaluate(long,'',{span:8,rows:flat.rows.concat(flat.rows)}).bonus,-1);
});

test('student coaching uses recorded cues and escapes transcript links without sharing scoring fields',async()=>{
  const r=result();
  const timed=words.map((w,i)=>({...w,word:i===0?'<script>':'library',errorType:i===0?'Mispronunciation':'None'}));
  await shadow(r,{type:'rs'},'',timed,null,async()=>profile);
  const trait=require('../speaking-feedback-view').deliveryTrait(r.fluency,{voiceReview:r.voiceReview});
  const render=require('../public/speaking-sample').deliveryFeedback;
  const html=render('Fluency',trait,{playerId:'speaking-playback'});
  assert.match(html,/Pitch and intonation/);
  assert.doesNotMatch(html,/semitones/);
  assert.match(html,/data-speaking-replay="speaking-playback" data-start="0" data-end="0.35"/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>|intonationShadow|bonus|proposed/);
  assert.doesNotMatch(render('Fluency',trait),/data-speaking-replay/);
  assert.doesNotMatch(render('Fluency',r.fluency),/Pitch and intonation/);
});

test('student API drops scoring details even from saved reviews and nested word cues',()=>{
  const {studentEvidence,studentVoiceReview}=require('../speaking-feedback-view');
  const privateData={bonus:8,proposed:90,weights:[.25],intonationShadow:{span:9},raw:82};
  const evidence=studentEvidence({...privateData,spokenWords:21,sufficient:true});
  assert.deepEqual(evidence,{spokenWords:21,sufficient:true});
  const clip={word:'rain',start:0,end:.3,cue:'stress'};
  const review=studentVoiceReview({...privateData,pitch:'9.4 semitones. Replay this phrase.',pronunciation:'Clear',fluency:'Connected',clips:[{...clip,...privateData}]});
  assert.deepEqual(review,{pitch:'Replay this phrase.',pronunciation:'Clear',fluency:'Connected',clips:[clip]});
});

test('saved 3B new Speaking Mocks convert adjusted raw values once, preserve old attempts and reject stale evidence',async()=>{
  const engine=require('../speaking-intonation'),report=require('../speaking-mock-report');
  const policy=require('../speaking-fluency').AZURE_CONTENT_V2;
  const band=azure.PRONSCORE_PROSODY_VERSION;
  const grade=()=>({...result(),deliveryVersion:band,deliveryProvider:'azure-speech-pronunciation',
    status:'assessed',recordingHash:'same',pronunciation:{score:3,raw:82,pronScore:82},
    fluency:{score:3,raw:81,measure:'prosody'}});
  const entries=[grade(),grade()];
  await Promise.all(entries.map(r=>engine.assess(r,{type:'rs'},'',words,null,V3B,()=>true,async()=>profile)));
  for(const r of entries){
    const score=version=>report.deliveryTraits({recording:{hash:'same'},azure:r},'azure',policy,band,report.MIDPOINT_DELIVERY_SCALE,version);
    assert.deepEqual(score(V3B),{pronunciation:4,fluency:4,missing:[],manualTraits:[]});
    assert.deepEqual(score(),{pronunciation:3,fluency:3,missing:[],manualTraits:[]});
    assert.equal(r.pronunciation.raw,82);
    r.pronunciation.intonation.base=78;
    assert.equal(score(V3B).pronunciation,3);
    r.recordingHash='other';
    assert.equal(score(V3B).missing.length,2);
  }
});

test('saved 3B holistic delivery blends all four metrics and only penalises repeated corroborated restarts once',async()=>{
  const engine=require('../speaking-intonation');
  const tokens='we can we can help our team we need we need more books please please please now prepare the library with new ideas in class today'.split(' ');
  const timed=tokens.map((word,i)=>({word,start:i*.4,end:i*.4+.32,errorType:'None',accuracy:90}));
  const signals={span:12,replaySpan:7,rows:tokens.map(()=>[2,2]),targets:tokens.map(()=>true),
    loud:tokens.map((_,i)=>i%2===0),boundaries:tokens.map((_,i)=>[6,16].includes(i)),quiet:[[2.2,2.5],[6.2,6.5]]};
  const r=result();
  r.pronunciation={score:3,pronScore:80,raw:80,accuracy:90};
  r.fluency={score:3,measure:'prosody',raw:76,acousticFluency:90};
  await engine.assess(r,{type:'sgd'},'',timed,null,V3B,()=>true,async()=>signals);
  assert.equal(engine.effectiveRaw(r.pronunciation,V3B),99);
  assert.equal(engine.effectiveRaw(r.fluency,V3B),97);
  assert.equal(r.deliveryEvidence.intonationShadow.holistic.consistent,true);
  engine.confirmRestarts(r,'we can we can help');
  assert.equal(r.fluency.intonation.restart,undefined);
  engine.confirmRestarts(r,tokens.join(' '));
  assert.equal(engine.effectiveRaw(r.fluency,V3B),66.4);
  assert.equal(engine.effectiveRaw(r.pronunciation,V3B),99);
  assert.equal(r.voiceReview.clips[0].cue,'restart');
  assert.match(r.voiceReview.fluency,/we can/);
  const once=structuredClone(r);
  engine.confirmRestarts(r,tokens.join(' '));
  assert.deepEqual(r,once);
  assert.equal(engine.effectiveRaw(r.fluency,engine.LEGACY),76);
  assert.equal(engine.effectiveRaw({...r.fluency,manualOverride:true},V3B),76);
});

test('a missing pitch track still blends provider scores without inventing a pitch adjustment',async()=>{
  const engine=require('../speaking-intonation'),r=result();
  r.pronunciation.accuracy=89;
  r.fluency.acousticFluency=92;
  r.fluency.measure='prosody';
  await engine.assess(r,{type:'rs'},'',words,null,engine.VERSION,()=>true,async()=>null);
  assert.equal(engine.effectiveRaw(r.fluency,engine.VERSION),85);
  assert.equal(engine.effectiveRaw(r.pronunciation,engine.VERSION),93);
  assert.equal(r.deliveryEvidence.intonationShadow.span,null);
  assert.match(r.voiceReview.pronunciation,/example/);
});

test('saved 3B strong pitch cannot buy a bonus through a continuous long answer',async()=>{
  const engine=require('../speaking-intonation');
  const timed=Array.from({length:30},(_,i)=>({word:'word'+i,start:i*.4,end:i*.4+.39}));
  const signals={span:9,rows:timed.map(()=>[2,2]),targets:timed.map(()=>true),
    loud:timed.map(()=>true),boundaries:timed.map((_,i)=>[8,16].includes(i)),quiet:[]};
  async function score(quiet){
    const r=result();
    await engine.assess(r,{type:'di'},'',timed,null,V3B,()=>true,async()=>({...signals,quiet}));
    return r.fluency.intonation.proposed;
  }
  assert.equal(await score([]),77);
  assert.equal(await score([[1,1.3]]),78);
  assert.equal(await score([[3,3.4],[6.2,6.6]]),94);
});

test('restart evidence from elsewhere cannot corroborate a local cluster',()=>{
  const engine=require('../speaking-intonation');
  const clips='one one one a two two two b three three three c we can we can d we should we should e f g h i'.split(' ')
    .map((word,i)=>({word,start:i<12?i*.4:i*5,end:(i<12?i*.4:i*5)+.3}));
  const r={voiceReview:{clips},deliveryEvidence:{intonationShadow:{holistic:{long:true}}},
    fluency:{intonation:{version:engine.VERSION,proposed:97}}};
  engine.confirmRestarts(r,'we can we can do this we should we should');
  assert.equal(r.fluency.intonation.proposed,97);
  assert.equal(r.voiceReview.fluency,undefined);
});

test('worker failure retries locally or withholds the mark, never substitutes an unadjusted score',async()=>{
  const engine=require('../speaking-intonation');
  const run=(r,budget,measure)=>engine.assess(r,{type:'ra'},'',words,null,engine.VERSION,budget,measure);
  const failed=result(),offline=async()=>{throw Error('local timeout');};
  await assert.rejects(run(failed,()=>false,offline),{code:'ACOUSTIC_RETRY'});
  await assert.rejects(run(failed,()=>true,offline),{code:'ACOUSTIC_RETRY'});
  assert.equal(failed.fluency.intonation,undefined);
  let calls=0;
  const recovered=result(),normal=result();
  await run(recovered,()=>true,async()=>++calls===1?offline():profile);
  await run(normal,()=>true,async()=>profile);
  assert.equal(calls,2);
  assert.deepEqual(recovered,normal);
});

async function boundaryCase({edit,placed=false,span=9,alternating=false}={}){
  const engine=require('../speaking-intonation');
  const timed=Array.from({length:30},(_,i)=>{
    const start=i*.4+.3*(placed?Number(i>=8)+Number(i>=16):Number(i>=25));
    return {word:'word'+i,start,end:start+.35};
  });
  const text=timed.map(({word},i)=>word+([7,15].includes(i)?'.':'')).join(' ');
  edit?.(timed);
  const signals={span,rows:timed.map((_,i)=>[alternating?(i%2?5:-5):2,2]),
    targets:timed.map(()=>true),loud:timed.map(()=>true),boundaries:timed.map(()=>false),
    quiet:placed?[[3.2,3.5],[6.7,7]]:[[10,10.3]]};
  const r=result();
  r.pronunciation.raw=r.fluency.raw=82;
  await engine.assess(r,{type:'ra',text},'',timed,null,V3B,()=>true,async()=>signals);
  return r;
}

test('saved 3B inferred punctuation helps coaching without changing calibrated scores',async()=>{
  for(const edit of [undefined,w=>w[3].word='different',w=>w.splice(7,1),w=>w.splice(8,1)]){
    const r=await boundaryCase({edit});
    assert.equal(r.fluency.intonation.proposed,edit?90:82);
    assert.equal(r.pronunciation.intonation.proposed,edit?90:82);
    assert.match(r.voiceReview.fluency,/take a short pause/);
    const good=await boundaryCase({edit,placed:true});
    assert.equal(good.fluency.intonation.proposed,edit?90:98);
  }
});

test('saved 3B calibrated phrasing credit remains independent of pitch penalties',async()=>{
  for(const [span,alternating,expected] of [[9,true,90],[12,true,88],[12,false,88]]){
    const r=await boundaryCase({span,alternating,placed:true});
    assert.equal(r.fluency.intonation.proposed,expected);
    assert.equal(r.pronunciation.intonation.proposed,expected);
    assert.equal(r.deliveryEvidence.intonationShadow.holistic.consistent,true);
  }
});

test('saved 3B calibrated pause matching evaluates each boundary independently',async()=>{
  const engine=require('../speaking-intonation');
  const r=result();
  const timed=Array.from({length:30},(_,i)=>({word:'item'+i,start:i*.2,end:i*.2+.17}));
  const signals={span:9,rows:timed.map(()=>[2,2]),targets:timed.map(()=>true),
    loud:timed.map(()=>true),boundaries:timed.map((_,i)=>[8,9,20].includes(i)),quiet:[[1.55,1.82]]};
  await engine.assess(r,{type:'di'},'',timed,null,V3B,()=>true,async()=>signals);
  assert.equal(r.fluency.intonation.proposed,94);
  assert.equal(r.deliveryEvidence.intonationShadow.holistic.consistent,true);
});

test('saved 3B task emphasis is additive once, independent of reference hints and frozen for v2',async()=>{
  const engine=require('../speaking-intonation');
  const old='holistic-delivery-v2';
  const ideas={targets:20,hits:11,strong:5,breaks:4,placed:2};
  async function run(type,policy,change={},source=''){
    const r=result();
    r.pronunciation.raw=r.fluency.raw=70;
    await engine.assess(r,{type,text:source,facts:[source]},'example',words,null,policy,()=>true,
      async(_wav,_words,options)=>{
        if(policy===old||['rs','ra'].includes(type))assert.equal(options.ideas,undefined);
        else assert.equal(options.ideas.task,type);
        return {...profile,ideas:{...ideas,...change}};
      });
    assert.equal(r.deliveryEvidence.intonationShadow.version,policy);
    return r;
  }
  for(const type of ['di','rl','sgd','rts','ra','rs']){
    const before=await run(type,old),after=await run(type,V3B);
    const hint=await run(type,V3B,{example:1,emphasized:false},'example');
    for(const key of ['pronunciation','fluency']){
      assert.equal(engine.effectiveRaw(after[key],V3B),
        engine.effectiveRaw(before[key],old)+(['ra','rs'].includes(type)?0:4));
      assert.deepEqual(after[key].intonation,hint[key].intonation);
      assert.equal(engine.effectiveRaw(before[key],V3B),70);
    }
    if(!['ra','rs'].includes(type))assert.match(hint.voiceReview.pitch,/Replay the phrase/);
  }
  const previous=await run('di',old);
  for(const change of [{hits:10},{strong:4},{placed:1},{breaks:1,placed:1},{targets:4,hits:4,strong:4}]){
    assert.equal((await run('di',V3B,change)).fluency.intonation.proposed,previous.fluency.intonation.proposed);
  }
});

test('source coaching and playback use a single consistent cue without changing marks',async()=>{
  const e=require('../speaking-intonation');
  const timed=words.map((w,i)=>({...w,word:i===0?'survey':'item'+i}));
  async function run(emphasized,span=7){
    const r=result();
    const signals={span,rows:timed.map((_,i)=>i<6?[0,0]:[2,2]),ideas:{example:0,emphasized}};
    await e.assess(r,{type:'di'},'',timed,null,e.VERSION,()=>true,async()=>signals);
    return r;
  }
  const weak=await run(false),strong=await run(true);
  for(const r of [weak,strong]){
    assert.equal(r.voiceReview.pitch.split('“survey”').length,2);
    assert.deepEqual(r.fluency.intonation,weak.fluency.intonation);
    assert.deepEqual(r.pronunciation.intonation,weak.pronunciation.intonation);
  }
  assert.match(weak.voiceReview.pitch,/Try bringing out/);
  assert.equal(weak.voiceReview.clips[0].cue,'suggest');
  assert.match(strong.voiceReview.pitch,/You brought out/);
  assert.equal(strong.voiceReview.clips[0].cue,'stress');
  assert.match((await run(false,12)).voiceReview.pitch,/smaller pitch change/);
});

async function delivery3C({policy,span=8,stops=[],loud=true,size=30,closing=false}={}){
  const engine=require('../speaking-intonation');
  const timed=Array.from({length:size},(_,i)=>({word:stops.includes(i)?'the':'topic'+i,start:i*.5,end:i*.5+.14}));
  if(closing)['thank','you','very','much'].forEach((word,i)=>timed[size-4+i].word=word);
  const signals={span,replaySpan:span,rows:timed.map(()=>[2,2]),targets:timed.map(()=>true),
    loud:timed.map(()=>loud),boundaries:timed.map((_,i)=>i===10||i===20),
    quiet:[9,19,...stops].map(i=>[i*.5+.15,i*.5+.49]),
    ideas:{targets:20,hits:11,strong:5,breaks:4,placed:2}};
  const r=result();
  r.pronunciation.raw=r.fluency.raw=70;
  await engine.assess(r,{type:'rts'},timed.map(w=>w.word).join(' '),timed,null,policy??engine.VERSION,()=>true,async()=>signals);
  return r.deliveryEvidence.intonationShadow;
}
test('3C takes one reward and ignores closing words while 3B remains additive',async()=>{
  assert.equal((await delivery3C({policy:V3B})).pronunciation.proposed,90);
  assert.equal((await delivery3C()).pronunciation.proposed,78);
  assert.equal((await delivery3C({loud:false})).pronunciation.proposed,74);
  assert.equal((await delivery3C({closing:true})).targets,26);
  assert.ok((await delivery3C({span:14})).pronunciation.proposed<=70);
});
test('3C discounts repeated internal breaks only on fluency and tolerates an isolated break',async()=>{
  assert.equal((await delivery3C({stops:[2]})).fluency.proposed,78);
  for(const [count,penalty] of [[2,0],[3,2],[5,4],[7,6],[10,8]]){
    const r=await delivery3C({size:100,stops:Array.from({length:count},(_,i)=>22+2*i)});
    assert.equal(r.holistic.pausePenalty??0,penalty);
    assert.equal(r.pronunciation.proposed,penalty?70:78);
    assert.equal(r.fluency.proposed,penalty?70-penalty:78);
  }
});
