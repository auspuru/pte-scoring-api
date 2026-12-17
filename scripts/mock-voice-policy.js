'use strict';
const assert = require('node:assert/strict');

const accents = {
  american: ['marin','cedar','coral','onyx','nova','echo','shimmer','ash'],
  british: ['sage','ballad'],
  australian: ['alloy','verse']
};
const kokoro = new Set([
  'af_heart','af_bella','af_nicole','af_sarah','af_sky','af_alloy','af_aoede','af_jessica','af_kore','af_nova','af_river',
  'am_adam','am_michael','am_echo','am_eric','am_fenrir','am_liam','am_onyx','am_puck','am_santa',
  'bf_alice','bf_emma','bf_isabella','bf_lily','bm_daniel','bm_fable','bm_george','bm_lewis'
]);
const key = row => row.paper + '/' + row.slot;
const hash = /^[a-f0-9]{64}$/;

// Replay approvals in publication order so short batches carry their rotation forward.
// A later repair supersedes an earlier selection, without changing saved attempts.
function verify(active, baseline, approvals) {
  const selections = new Map(baseline.map(row => [key(row), row]));
  const cycle = new Set(), known = new Map();
  let previous;
  for (const row of approvals) {
    const id = key(row), old = selections.get(id);
    assert(hash.test(row.sha256) && hash.test(row.textSha256), id+' invalid hashes');
    assert(row.listenedSha256 === row.sha256 && row.technicalChecksPassed === true, id+' missing audio review');
    const repair = old && old.textSha256 === row.textSha256;
    if (repair || row.reason === 'distortion') {
      assert(row.provider === 'openai', id+' repairs require approved OpenAI voices');
      if (old) assert(repair && old.sha256 !== row.sha256, id+' repair must preserve script and change audio');
    }
    assert(['openai','kokoro'].includes(row.provider), id+' unapproved provider');
    assert(typeof row.model === 'string' && row.model.trim(), id+' missing model');
    if (row.provider === 'openai') assert.equal(row.model,'gpt-4o-mini-tts',id+' unapproved model');
    const group = row.type === 'sgd';
    assert(Array.isArray(row.voices) && row.voices.length === (group ? 3 : 1), id+' invalid speaker count');
    if (group) {
      assert.equal(new Set(row.voices.map(v=>v.accent)).size,3,id+' requires three accents');
      assert(row.voices.some(v=>v.name===row.narrator),id+' use an approved group speaker for narration');
    }
    const identity = JSON.stringify([row.textSha256,row.provider,row.model,row.voices,row.narrator]);
    if (known.has(row.sha256)) assert.equal(known.get(row.sha256),identity,id+' conflicting audio metadata');
    known.set(row.sha256,identity);
    for (const {name,accent} of row.voices) {
      assert(Object.hasOwn(accents,accent) && typeof name==='string',id+' invalid accent or voice');
      if (row.provider === 'openai') assert(accents[accent].includes(name),id+' unapproved voice/accent');
      else assert(kokoro.has(name) && accent === (name[0]==='a'?'american':'british'),id+' invalid Kokoro voice');
      const voice = row.provider+'/'+name;
      assert(voice !== previous && !cycle.has(voice), id+' repeated voice before rotation');
      cycle.add(voice);
      if (cycle.size === 12) cycle.clear();
      previous = voice;
    }
    selections.set(id,row);
  }
  const seen = new Set();
  let priorPaper, lastVoice;
  const paperVoices = new Set();
  for (const row of active) {
    const id = key(row), expected = selections.get(id);
    assert(!seen.has(id),id+' duplicate slot');
    seen.add(id);
    if (row.paper !== priorPaper) {
      priorPaper = row.paper;
      paperVoices.clear();
      lastVoice = undefined;
    }
    assert(expected && ['sha256','textSha256','type'].every(k=>row[k]===expected[k]), id+' needs a matching voice approval');
    // Also check playback order, independent of the order repairs were logged.
    if (!expected.voices) continue;
    for (const {name} of expected.voices) {
      const voice = expected.provider+'/'+name;
      assert(voice !== lastVoice && !paperVoices.has(voice), id+' repeated voice in paper');
      paperVoices.add(voice);
      if (paperVoices.size === 12) paperVoices.clear();
      lastVoice = voice;
    }
  }
}
function checkSamples(samples, id) {
  assert(samples.length && samples.length % 4 === 0, id+' empty or truncated audio');
  let peak = 0;
  for (let i=0; i<samples.length; i+=4) {
    peak = Math.max(peak, Math.abs(samples.readFloatLE(i)));
  }
  assert(Number.isFinite(peak) && peak > 0 && peak < 1, id+' silent, invalid or clipped audio');
}

function checkRecording(file, id) {
  const samples = require('node:child_process').execFileSync('ffmpeg', [
    '-nostdin','-v','error','-xerror','-i',file,'-map','0:a:0','-f','f32le','pipe:1'
  ], { maxBuffer: 128 * 1024 * 1024, timeout: 60000 });
  checkSamples(samples, id);
}
module.exports = { verify, accents, checkRecording, checkSamples };
