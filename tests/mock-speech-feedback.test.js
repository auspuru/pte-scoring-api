'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { pitchVariation, pitchSummary, pitchFrame } = require('../public/mock-speech-feedback');

function voicedClip(seconds, variation) {
  const rate = 8000;
  let phase = 0;
  return Float32Array.from({length:seconds * rate}, (_, i) => {
    const t = i / rate;
    phase += 2 * Math.PI * (155 + variation * Math.sin(t * 5)) / rate;
    const envelope = .035 + .03 * Math.sin(t * 24);
    return envelope * (Math.sin(phase) + .3 * Math.sin(2 * phase));
  });
}

test('Measures limited and varied pitch and withholds a finding without enough voiced audio', () => {
  assert.deepEqual(pitchVariation(voicedClip(5, 0)), {semitones:0, limitedVariation:true});
  const varied = pitchVariation(voicedClip(5, 38));
  assert.equal(varied.limitedVariation, false);
  assert(varied.semitones > 5);
  assert.equal(pitchVariation(voicedClip(1, 0)), null);
  assert.equal(pitchVariation(new Float32Array(8000 * 5)), null);
  assert.equal(pitchVariation(Float32Array.from({length:8000 * 5}, (_, i) => .05 * Math.sin(i * .12))), null);
  let seed = 42;
  const noise = Float32Array.from({length:8000 * 5}, () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return .1 * (seed / 2**32 - .5);
  });
  assert.equal(pitchVariation(noise), null);
});

test('Feedback reuses the decoded saved recording and leaves a detached report untouched', async () => {
  let decodeCount = 0;
  const root = {
    document:{currentScript:{src:'/mock-speech-feedback.js?v=sha256-test'}},
    setTimeout, clearTimeout,
    OfflineAudioContext:class {
      async decodeAudioData() {
        decodeCount++;
        return {duration:5, getChannelData:() => voicedClip(5, 0)};
      }
    },
    Worker:class {
      constructor(url) { assert.equal(url, root.document.currentScript.src); }
      postMessage(samples) { this.onmessage({data:pitchVariation(samples)}); }
      terminate() {}
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/mock-speech-feedback'), 'utf8'), {self:root});
  const blob = new Blob(['saved response']), removed = {isConnected:false}, shown = {isConnected:true};
  const compact={isConnected:true};
  await Promise.all([root.MockSpeechFeedback.show(blob, removed), root.MockSpeechFeedback.show(blob, shown), root.MockSpeechFeedback.show(blob, compact, {compact:true})]);
  assert.equal(decodeCount, 1);
  assert.equal(removed.textContent, undefined);
  assert.match(shown.textContent, /Try stressing the key words/);
  assert.equal(compact.textContent,shown.textContent);
  assert.match(compact.textContent,/0.0 semitones · Practice target 5–10 semitones/);
});

test('Live pitch uses voiced 50 ms frames and leaves gaps in silence', () => {
  assert(Math.abs(pitchFrame(voicedClip(.05, 0)) - 155) < 1);
  assert.equal(pitchFrame(new Float32Array(400)), null);
  assert.equal(pitchFrame(new Float32Array(400).fill(NaN)), null);
  assert.equal(pitchFrame(voicedClip(.04, 0)), null);
});

test('10th to 90th percentile span is independent of baseline, with inclusive coaching bounds', () => {
  for (const baseline of [110, 220]) {
    for (const shift of [4, 5, 10, 11]) {
      let phase = 0;
      const samples = Float32Array.from({length:40000}, (_, i) => {
        const pitch = baseline * (i < 8000 ? 2 ** (shift / 12) : 1);
        phase += 2 * Math.PI * pitch / 8000;
        return (.08 + .04 * Math.sin(i / 500)) * Math.sin(phase);
      });
      const result = pitchVariation(samples);
      assert.equal(result.semitones, shift);
      assert.match(pitchSummary(result),/Practice target 5–10 semitones/);
      assert.match(pitchSummary(result), shift < 5 ? /Try stressing/ : shift > 10 ? /can be natural/ : /Within/);
    }
  }
});

test('Live microphone sampling preserves pitch across common device rates',()=>{
  const {pitchSamples}=require('../public/speaking-practice');
  for(const rate of [44100,48000,96000]){
    const input=Float32Array.from({length:8192},(_,i)=>.15*Math.sin(2*Math.PI*220*i/rate));
    assert.ok(Math.abs(pitchFrame(pitchSamples(input,rate,new Float32Array(400)))-220)<1);
  }
});

test('Short low and high excursions outside the middle 80% do not inflate pitch variation',()=>{
  let phase=0;
  const samples=Float32Array.from({length:40000},(_,i)=>{
    const hz=i<3200?120:i>=36800?240:165;
    phase+=2*Math.PI*hz/8000;
    return (.08+.04*Math.sin(i/500))*Math.sin(phase);
  });
  assert.deepEqual(pitchVariation(samples),{semitones:0,limitedVariation:true});
});
