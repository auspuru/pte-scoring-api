'use strict';

const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const express = require('express');
const bank = require('../content/speaking-mocks');
const practice = require('../content/speaking-bank');
const scoring = require('../speaking-scoring');
const report = require('../speaking-mock-report');
const pearson = require('../speaking-pearson-content');
const fluency = require('../speaking-fluency');
const { installSpeakingMock } = require('../speaking-mock');

const papers = bank.papers.slice(6);
const order = ['intro', ...Array(7).fill('ra'), ...Array(12).fill('rs'), ...Array(6).fill('di'),
  'rl', 'rl', 'sgd', 'sgd', 'rts', 'rts'];
const publicDir = path.join(__dirname, '..', 'public');
const normalize = text => text?.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('expanded Speaking mocks use unique, intact bank items and the required sequence and lengths', async () => {
  const earlier = bank.papers.slice(0, 6).flatMap(paper => paper.questions.slice(1));
  const ids = new Set(earlier.flatMap(q => [q.id, q.sourceId].filter(Boolean)));
  const texts = new Set(earlier.map(q => normalize(q.text)).filter(Boolean));
  const assets = new Set(earlier.map(q => q.imageReference?.source?.sha256).filter(Boolean));
  const practiceById = new Map(practice.questions.map(q => [q.id, q]));
  let eggs = 0;
  assert.equal(papers.length, 4);
  for (const [index, paper] of papers.entries()) {
    assert.equal(paper.title, 'Speaking Mock ' + (index + 7));
    assert.deepEqual(paper.questions.map(q => q.type), order);
    assert.deepEqual(bank.reattemptQuestions({paperId:paper.id, questions:paper.questions}), paper.questions);
    for (const q of paper.questions.slice(1)) {
      const original = practiceById.get(q.id);
      assert(original, q.id);
      assert(!ids.has(q.id), q.id);
      ids.add(q.id);
      for (const key of ['text', 'sample', 'facts', 'imageUrl', 'imageReference']) {
        assert.deepEqual(q[key], original[key], q.id + ' ' + key);
      }
      if (q.text) {
        const text = normalize(q.text);
        assert(!texts.has(text), q.id);
        texts.add(text);
      }
      if (q.type === 'di') {
        const shown = bank.publicQuestion(q);
        const imageHash = digest(await fs.readFile(path.join(publicDir, shown.imageUrl)));
        assert.equal(imageHash, q.imageReference.source.sha256);
        assert(!assets.has(imageHash), q.id);
        assets.add(imageHash);
        const display = require('../di-image-display').manifest.entries[q.id];
        assert.equal(digest(await fs.readFile(path.join(publicDir, shown.displayImageUrl))), display.displaySha256);
        if (q.id === 'di-pred-3001426') eggs++;
      }
    }
    const lengths = paper.questions.filter(q => q.type === 'rs').map(q => {
      const words = q.text.trim().split(/\s+/u).length;
      assert.equal(scoring.tokens(q.text).length, words, q.id);
      return words;
    });
    assert.deepEqual(lengths, lengths.toSorted((first, second) => first - second));
    assert(lengths.slice(0, 8).every(words => words >= 6 && words <= 9));
    assert(lengths.slice(8, 11).every(words => words >= 10 && words <= 14));
    assert(lengths[11] >= 15 && lengths[11] <= 16);
    assert(paper.questions.reduce((seconds, q) => seconds + 3 + q.preparation + q.seconds
      + (q.audioSeconds || 0) + (q.startCueMs || 0) / 1000, 0) < paper.minutes * 60);
  }
  assert.equal(eggs, 1);
});

test('all four papers time, record, submit and save a 90/90 using the production report policy', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ipt-expanded-speaking-'));
  const app = express();
  app.use(express.json());
  let now = Date.now();
  const service = installSpeakingMock(app, {
    directory, now: () => now, verifyToken: token => /^synthetic-[0-3]$/.test(token) ? token : null,
    getAccount: async () => ({}), backgroundEnabled: false, azureAvailable: true,
    gradePearsonContent: async () => { throw Error('Unexpected provider call'); },
    gradeResponse: async (question, recording) => {
      const transcript = question.text || question.sample;
      const maximum = report.contentMaximum(question);
      const total = ['ra', 'rs'].includes(question.type) ? scoring.exact(question, transcript).total : maximum;
      const pronunciation = { score: 5, maximum: 5 };
      return {
        transcript,
        content: { version: pearson.SINGLE_REVIEW_VERSION, recordingHash: recording.hash, transcript, total, maximum,
          scoringMode: 'ai', contentReview: { marks: [total] } },
        azure: { status: 'assessed', deliveryProvider: 'azure-speech-pronunciation', recordingHash: recording.hash,
          pronunciation, fluency: { score: 5, maximum: 5 } },
      };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await service.stop();
    await service.waitForJobs();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, {recursive:true, force:true});
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/speaking-mocks';
  let owner;
  async function request(route, body) {
    const response = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {'x-session-token':owner, 'Content-Type':Buffer.isBuffer(body) ? 'audio/webm' : 'application/json'},
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, 200, route + ' ' + JSON.stringify(result));
    return result;
  }
  for (const [paperIndex, paper] of papers.entries()) {
    owner = 'synthetic-' + paperIndex;
    const id = randomUUID();
    const route = '/attempts/' + id;
    const started = await request('/attempts', {id, paperId:paper.id});
    assert.equal(started.questionCount, 31);
    assert.equal(started.deadline - started.startedAt, 2400000);
    for (const [index, question] of paper.questions.entries()) {
      let item = await request(route + '/begin', {index, timingVersion:2});
      assert.equal(item.question.id, question.id);
      assert.equal(item.timing.phase, 'instructions');
      if (question.audioSource) {
        assert.equal(item.timing.playbackDriven, true);
        assert.equal(item.timing.recordingAt, null);
        now = item.timing.audioAt + Math.round(question.audioSeconds * 1000);
        const played = await request(route + '/playback', {index});
        assert.equal(played.timing.prepAt, now);
        item = played;
      } else {
        assert.equal(item.timing.prepAt, item.timing.audioAt);
      }
      assert.equal(item.timing.cueAt - item.timing.prepAt, question.preparation * 1000);
      assert.equal(item.timing.endsAt - item.timing.recordingAt, question.seconds * 1000);
      now = item.timing.recordingAt + 500;
      const recorded = await request(route + '/recordings/' + index, Buffer.alloc(200, index + 1));
      assert.equal(recorded.timing.phase, 'completed');
      const next = await request(route + '/next', {index});
      assert.equal(next.index, index + 1);
    }
    await service.waitForJobs();
    const outcome = await request(route);
    const result = outcome.speakingReport.azure;
    assert.equal(outcome.status, 'submitted');
    assert.equal(result.assessedCount, 31);
    assert.equal(result.maximum, 90);
    assert.equal(result.overallScore, 90);
    const raw = result.questions.reduce((sum, question) => sum + question.total, 0);
    assert.equal(raw, result.questions.reduce((sum, question) => sum + question.maximum, 0));
    t.diagnostic(paper.title + ' ' + raw + ' native points, ' + result.overallScore + '/' + result.maximum);

    const saved = await service.store.get(owner, id);
    assert.equal(saved.assessmentProfile.fluencyPolicy, fluency.AZURE_CONTENT_VERSION);
    assert.deepEqual(saved.questions, paper.questions);
    assert(saved.responses.every(response => response.recording?.hash));
    const history = (await request('/attempts')).find(attempt => attempt.id === id);
    assert.equal(history.speakingReport.azure.overallScore, result.overallScore);
    for (const response of saved.responses.slice(1)) response.azure.fluency.score = 4;
    assert(report.summarize(saved).azure.overallScore < 90);
    for (const response of saved.responses.slice(1)) response.azure.fluency.score = 6;
    assert.equal(report.summarize(saved).azure.overallScore, null);
  }
});
