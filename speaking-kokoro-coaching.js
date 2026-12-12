'use strict';

const {execFile} = require('node:child_process');
const path = require('node:path');
const {createHash} = require('node:crypto');

const VERSION = 'kokoro-v1.0-af-heart-095-v1';
const TASKS = new Set(['di', 'rl', 'sgd', 'rts']);
const MAX_SECONDS = 120;
const SAMPLE_RATE = 24000;
const BYTES_PER_FRAME = 2;
const WAV_HEADER_BYTES = 44;
const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_FRAME;

function versionFor(question) {
  return question.type === 'sgd' ? VERSION + '-sgd-full-window' : VERSION;
}

function responseLimit(question) {
  return question.type === 'sgd' ? 90 : MAX_SECONDS;
}

function recordingHash(recording) {
  return recording.hash || createHash('sha256').update(recording.data,'base64').digest('hex');
}

function wavDuration(audio) {
  if (!Buffer.isBuffer(audio) || audio.length < WAV_HEADER_BYTES + BYTES_PER_FRAME
    || (audio.length - WAV_HEADER_BYTES) % BYTES_PER_FRAME !== 0
    || audio.toString('ascii', 0, 4) !== 'RIFF'
    || audio.readUInt32LE(4) !== audio.length - 8
    || audio.toString('ascii', 8, 16) !== 'WAVEfmt '
    || audio.readUInt32LE(16) !== 16
    || audio.readUInt16LE(20) !== 1
    || audio.readUInt16LE(22) !== 1
    || audio.readUInt32LE(24) !== SAMPLE_RATE
    || audio.readUInt32LE(28) !== BYTES_PER_SECOND
    || audio.readUInt16LE(32) !== BYTES_PER_FRAME
    || audio.readUInt16LE(34) !== BYTES_PER_FRAME * 8
    || audio.toString('ascii', 36, 40) !== 'data'
    || audio.readUInt32LE(40) !== audio.length - WAV_HEADER_BYTES) {
    throw new Error('Kokoro returned an invalid recording.');
  }
  return (audio.length - WAV_HEADER_BYTES) / BYTES_PER_SECOND;
}

function completeSegments(segments, duration) {
  if (!Array.isArray(segments)) return [];
  let priorEnd = 0;
  return segments.filter(segment => {
    if (!segment) return false;
    const {text,start,end} = segment;
    if (typeof text!=='string'||!text.trim()||!Number.isFinite(start)||!Number.isFinite(end)
      ||start<priorEnd||end<=start||end>duration) return false;
    priorEnd = end;
    return true;
  });
}

function createGenerator(env = process.env) {
  const {PTE_KOKORO_PYTHON: python, PTE_KOKORO_MODEL: model, PTE_KOKORO_VOICES: voices} = env;
  if (!python || !model || !voices) return null;
  return (text, maxSeconds, {fillLimit = false} = {}) => new Promise((resolve, reject) => {
    const script = path.join(__dirname, 'scripts', 'generate-kokoro-coaching.py');
    const child = execFile(python, [script, model, voices], {
      encoding: 'buffer', timeout: 420000, maxBuffer: MAX_SECONDS * BYTES_PER_SECOND + 1024,
    }, (error, stdout, stderr) => {
      if (error) return reject(error);
      const encoded = stderr.toString().split('\n').find(line => line.startsWith('COACHING_SEGMENTS='));
      let segments = [];
      try {
        if (encoded) segments = JSON.parse(encoded.slice('COACHING_SEGMENTS='.length));
      } catch {
        // The audio is still available if the optional coaching ranges are missing.
      }
      resolve({audio:stdout,segments});
    });
    child.stdin.on('error', reject);
    child.stdin.end(JSON.stringify({text, maxSeconds, fillLimit}));
  });
}

module.exports = {TASKS, versionFor, responseLimit, recordingHash, wavDuration, completeSegments, createGenerator};
