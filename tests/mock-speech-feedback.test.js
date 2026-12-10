'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { pitchVariation } = require('../public/mock-speech-feedback');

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
  assert.match(shown.textContent, /Possible monotonous speech/);
  assert.equal(compact.textContent,'Pitch variation: about 0.0 semitones');
});
