'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const {wavDuration} = require('../speaking-kokoro-coaching');

test('The Python renderer keeps SGD samples to the exact 90-second boundary', () => {
  const fixture = path.join(__dirname, 'fixtures', 'kokoro-generator-boundary.py');
  execFileSync('python3', [fixture], {timeout:10000});
});

function pcmWav(frameBytes = 2) {
  const audio = Buffer.alloc(44 + frameBytes);
  audio.write('RIFF');
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(24000, 24);
  audio.writeUInt32LE(48000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(frameBytes, 40);
  return audio;
}

test('Only complete PCM frames with consistent WAV sizes and rates receive a duration', () => {
  assert.equal(wavDuration(pcmWav()), 1 / 24000);
  assert.throws(() => wavDuration(pcmWav(3)), /invalid recording/);
  const badFileSize = pcmWav();
  const badByteRate = pcmWav();
  const badBlockSize = pcmWav();
  badFileSize.writeUInt32LE(44, 4);
  badByteRate.writeUInt32LE(24000, 28);
  badBlockSize.writeUInt16LE(1, 32);
  for (const audio of [badFileSize, badByteRate, badBlockSize]) {
    assert.throws(() => wavDuration(audio), /invalid recording/);
  }
});
