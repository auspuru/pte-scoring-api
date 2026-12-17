'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sectional = require('../content/speaking-mocks');
const { registeredPapers } = require('../full-mock/paper');
const approved = require('../approved-audio');
const rts = require('../rts-prompts');

const root = path.resolve(__dirname, '..');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const spoken = new Set(['rs', 'rl', 'sgd', 'rts', 'asq']);

function sectionalFile(q) {
  // Match publicQuestion and the /speaking-mock-audio route. The same ID
  // can have a historical MP3 alongside a newer immutable playback key.
  if (!q.audioSource) throw Error('Missing sectional prompt: ' + q.id);
  if (approved.publicAudio(q)) return approved.fileFor(q.audioKey).file;
  if (rts.audioEntry(q)) return rts.requestedAudio(q.id, q.promptAudioKey).file;
  const source = sectional.audioQuestions.find(item => item.id === q.id).audioSource;
  if (source.folder === 'approved') return path.join(root, 'content/speaking-audio', q.id + '.mp3');
  if (!['writing', 'speaking'].includes(source.folder)) throw Error('Unknown audio source: ' + q.id);
  return path.join(root, 'content', source.folder + '-audio', source.id + '.mp3');
}

module.exports = function mockAudioInventory(inspect) {
  const rows = [];
  function addPaper(paper, full) {
    const counts = new Map();
    for (const item of paper.questions) {
      const q = full ? item.question : item;
      if (!spoken.has(q.type) || (q.type === 'rts' && q.audioPrompt === false && !full && !q.audioSource)) continue;
      const ordinal = (counts.get(q.type) || 0) + 1;
      counts.set(q.type, ordinal);
      const file = full ? path.resolve(root, item.audio.path) : sectionalFile(q);
      const bytes = fs.readFileSync(file);
      if (!bytes.length || !q.text?.trim()) throw Error('Empty Speaking prompt: ' + q.id);
      const row = { paper: paper.id, slot: q.type + '-' + ordinal, type: q.type,
        sha256: hash(bytes), textSha256: hash(q.text) };
      if (inspect) inspect(row, file);
      rows.push(row);
    }
  }
  for (const paper of sectional.papers) addPaper(paper, false);
  for (const paper of registeredPapers({ activeOnly: true })) addPaper(paper, true);
  return rows;
};
