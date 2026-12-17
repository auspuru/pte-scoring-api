'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { papers, publicQuestion } = require('../content/speaking-mocks');
const { registeredPapers } = require('../full-mock/paper');
const inventory = require('../scripts/mock-audio-inventory');

const rows = inventory();
const hash = data => crypto.createHash('sha256').update(data).digest('hex');

test('sectional slots follow active playback order, including reused and versioned recordings', () => {
  const expected = [];
  for (const paper of papers) {
    const count = {};
    for (const q of paper.questions.filter(q => q.audioSource)) {
      const url = new URL(publicQuestion(q).audioUrl, 'https://example.test');
      const key = path.basename(url.pathname, '.mp3');
      const source = q.audioSource;
      const file = url.pathname.startsWith('/practice-audio/')
        ? require('../approved-audio').entries[key].file
        : 'content/' + source.folder + '-audio/' + (url.searchParams.get('prompt') || source.id) + '.mp3';
      count[q.type] = (count[q.type] || 0) + 1;
      expected.push({ paper: paper.id, slot: q.type + '-' + count[q.type], type: q.type,
        sha256: hash(fs.readFileSync(path.resolve(__dirname, '..', file))), textSha256: hash(q.text) });
    }
  }
  assert.deepEqual(rows.slice(0, expected.length), expected);
});

test('every active frozen Speaking slot matches the pinned audio and transcript, excluding Listening', () => {
  const expected = [];
  for (const paper of registeredPapers({ activeOnly: true })) {
    const count = {};
    for (const { question: q, audio } of paper.questions) {
      if (q.type === 'swt') break;
      if (!audio) continue;
      count[q.type] = (count[q.type] || 0) + 1;
      expected.push({ paper: paper.id, slot: q.type + '-' + count[q.type], type: q.type,
        sha256: audio.entry.audioSha256, textSha256: audio.entry.textSha256 });
    }
  }
  assert.deepEqual(rows.filter(row => row.paper.startsWith('full-mock-')), expected);
  assert.equal(new Set(rows.map(row => row.paper + '/' + row.slot)).size, rows.length);
});
