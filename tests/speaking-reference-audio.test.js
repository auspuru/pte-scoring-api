'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { present } = require('../speaking-lab');
const referenceAudio = require('../public/speaking-reference-audio');

const pilotIds = ['ra-1', 'rs-1'];
const assetDir = path.join(__dirname, '../public/assets/speaking-reference/kokoro-af-heart-v1');

test('Kokoro pilot references match the submitted question and every selectable word has a clip', () => {
  for (const questionId of pilotIds) {
    const { question } = present({ id: 'test', questionId, status: 'submitted', result: {} });
    const model = referenceAudio.renderModel(question);
    assert.match(model, /Kokoro reference · American English/);
    assert.match(model, /<audio id="speaking-reference-player" controls/);
    assert.ok(fs.statSync(path.join(assetDir, 'references', questionId + '.mp3')).size > 100);
    const wordButtons = referenceAudio.renderWords(question);
    const text = question.text || question.reference;
    const words = [...text.matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu)];
    const clips = [...wordButtons.matchAll(/ data-word="([^"]+)"/g)];
    assert.equal(clips.length, words.length);
    for (const [, word] of clips) assert.ok(fs.statSync(path.join(assetDir, 'words', word + '.mp3')).size > 100);
    assert.equal(referenceAudio.renderModel({ ...question, text: 'Updated question text.' }), '');
  }
});

test('the Kokoro Repeat Sentence reference stays unavailable before feedback', () => {
  const { question } = present({ id: 'test', questionId: 'rs-1', status: 'draft' });
  assert.equal(referenceAudio.renderModel(question), '');
  assert.equal(referenceAudio.renderWords(question), '');
});

test('playing another word replaces the previous selection and pauses passage audio', async () => {
  const players = [];
  class Audio {
    constructor(src) { this.src = src; players.push(this); }
    async play() { this.playing = true; }
    pause() { this.playing = false; }
  }
  const status = { textContent: '' };
  const player = referenceAudio.createPlayer({ Audio, document: { getElementById: () => status } });
  const first = { dataset: { word: 'urban' }, setAttribute(_, value) { this.selected = value; } };
  const second = { dataset: { word: 'parks' }, setAttribute(_, value) { this.selected = value; } };
  const model = { paused: false, pause() { this.paused = true; } };
  const host = { querySelectorAll: () => [model] };
  await player.play(first, host);
  await player.play(second, host);
  assert.equal(first.selected, 'false');
  assert.equal(second.selected, 'true');
  assert.equal(players[0].playing, false);
  assert.equal(players[1].playing, true);
  assert.equal(model.paused, true);
  player.stop();
  assert.equal(second.selected, 'false');
  assert.equal(players[1].playing, false);
});

test('individual Read Aloud samples cover the exact practice bank in both Kokoro accents', () => {
  const folder = path.join(__dirname, '../public/assets/ra-preview');
  const questions = require('../content/speaking-bank').questions.filter(q => q.type === 'ra');
  const passages = JSON.parse(fs.readFileSync(path.join(folder, 'passages.json'), 'utf8'));
  assert.deepEqual(passages, Object.fromEntries(questions.map(q => [q.id, q.text])));
  for (const {id} of questions) {
    for (const locale of ['en-us', 'en-gb']) {
      const file = path.join(folder, id + '-' + locale + '.mp3');
      const bytes = fs.readFileSync(file);
      assert.ok(bytes.length > 28000 && bytes.toString('ascii', 0, 3) === 'ID3', file);
    }
  }
});
