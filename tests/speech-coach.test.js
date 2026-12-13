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
