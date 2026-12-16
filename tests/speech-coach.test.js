'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {align,coach}=require('../public/speech-coach');
const {analyse,pitchVariation}=require('../public/mock-speech-feedback');

test('Preserves summary while providing the playback timeline, including silence',()=>{
  const samples=Float32Array.from({length:40000},(_,i)=>i>=32000?0:(.1+.06*Math.sin(i/500))*Math.sin(i*.15));
  const analysis=analyse(samples);
  assert.equal(analysis.semitones,pitchVariation(samples).semitones);
  assert.equal(analysis.duration,5);
  assert.ok(analysis.frames.some(f=>Number.isFinite(f.st)));
  assert.equal(analysis.frames.at(-1).st,null);
  assert.ok(analysis.frames.every(f=>Number.isFinite(f.db)));
  assert.equal(analyse(new Float32Array(8000)).semitones,null);
});

test('Only verified, unambiguous timings enable word replay',()=>{
  const rows=[{word:'very',start:.1,end:.35},{word:'useful',start:.4,end:.8,flagged:true},{word:'idea',start:4,end:5}];
  const words=align('Very, very useful idea.',rows,2,new Set(['useful']),new Set());
  assert.deepEqual(words.map(w=>w.start),[null,null,.4,null]);
  assert.equal(words[2].flagged,true);
  assert.equal(words[2].important,true);
  assert.equal(words[3].punctuation,'.');
});

test('Emphasis guidance requires relative loudness, timing and voiced evidence',()=>{
  const frames=Array.from({length:120},(_,i)=>({t:i/40,db:i<10?-32:-20,st:1}));
  const words=Array.from({length:6},(_,i)=>({start:i*.5,end:i*.5+(i?.4:.25),important:true}));
  const moments=coach({frames,semitones:2,duration:3},words);
  assert.equal(words[0].weak,true);
  assert.equal(words[1].weak,false);
  assert.equal(moments[0].start,0);
  const sparse=[{start:0,end:.2,important:true}];
  coach({frames,semitones:2,duration:3},sparse);
  assert.ok(!sparse[0].weak);
});

test('Reading hints favour phrase meaning and avoid connector words',()=>{
  const {emphasisWords}=require('../public/speaking-practice');
  const text='Textiles and works on paper may fade after prolonged exposure to bright light. Museum staff therefore limit the intensity and duration of lighting in certain galleries.';
  assert.deepEqual([...emphasisWords(text)],['fade','light','duration','galleries']);
});

test('Review keeps alternative stress, limits prompts and preserves saved evidence',()=>{
  const {focusReview,voiceReview}=require('../public/speaking-sample');
  const clips='Sales rose. Therefore prices fell. Costs increased. Sales declined. Demand doubled.'.split(' ')
    .map((word,i)=>({word,cue:i===0?'stress':'suggest',start:i,end:i+.8}));
  const source={pitch:'Try bringing out “Therefore” if it carries your main idea.',clips};
  const result=focusReview(source);
  assert.deepEqual(result.clips.filter(c=>c.cue==='suggest').map(c=>c.word),['fell.','increased.','declined.']);
  assert.equal(clips[1].cue,'suggest');
  assert.doesNotMatch(voiceReview(source,'speaking-playback','ra'),/bringing out “Therefore”/);
  const good=focusReview({clips:[{word:'Sales',cue:'stress'},{word:'rose.',cue:'stress'},{word:'Prices',cue:'suggest'}]});
  assert.equal(good.clips[2].cue,'plain');
});

test('Extended answers prioritise measured ideas within each task and retain replay times',()=>{
  const ui=require('../public/speaking-sample');
  for(const [type,text,word] of [
    ['di','The chart shows sales rose in Canada','rose'],
    ['di','The child stands beside the counter','beside'],
    ['rl','Treatment reduces pain in adults','reduces'],
    ['sgd','Another speaker disagrees about transport','disagrees'],
    ['rts','Could you replace the headphones please','replace']
  ]){
    const clips=text.split(' ').map((word,i)=>({word,start:i*.3,end:i*.3+.2,cue:'suggest'}));
    const review=ui.focusReview({clips},type);
    assert.deepEqual(review.clips.filter(c=>c.cue==='suggest'),clips.filter(c=>c.word===word));
    assert.equal(ui.phraseDrills(review,type)[0].ranges[0].word,word);
    assert.ok(clips.every(c=>c.cue==='suggest'));
  }
});

test('Practice, Speaking Mock and frozen Full Mock examples keep emphasis selective',()=>{
  const ui=require('../public/speaking-sample');
  const dir=require('node:path').resolve(__dirname,'../content/full-mock/papers');
  const questions=[...require('../content/speaking-bank').questions,
    ...require('../content/speaking-mocks').papers.flatMap(p=>p.questions),
    ...require('node:fs').readdirSync(dir).filter(f=>/^full-mock.*\.json$/.test(f))
      .flatMap(f=>require(dir+'/'+f).questions.map(row=>row.question))];
  for(const q of questions){
    if(!['ra','rs','di','rl','sgd','rts'].includes(q.type))continue;
    const text=['ra','rs'].includes(q.type)?q.text:q.sample;
    if(!text)continue;
    const clips=text.split(/\s+/).map(word=>({word,cue:'suggest'}));
    const selected=ui.focusReview({clips},q.type).clips.filter(c=>c.cue==='suggest');
    assert.ok(selected.length<=3,q.id);
    for(const c of selected)assert.doesNotMatch(c.word,/^(?:therefore|particularly|and|on|the|i|me|please|excuse)[,.!?]?$/i,q.id);
  }
});
