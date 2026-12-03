'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { installSpeakingLab } = require('../speaking-lab');
const { database } = require('./helpers/full-mock-systems');

test('Timed RTS saves a recording while another Speaking assessment waits for its reviewer', { timeout:15000 }, async t => {
  const db = await database(t);
  const pool = db.pool({ max:1, connectionTimeoutMillis:1500 });
  const questionId = 'rts-original-20261024-07';
  const firstId = randomUUID(), nextId = randomUUID();
  const firstAudio = Buffer.alloc(200, 1), nextAudio = Buffer.alloc(250, 2);
  let started, release;
  const reviewing = new Promise(resolve => { started = resolve; });
  const reviewer = new Promise(resolve => { release = resolve; });
  let reviews = 0;

  const app = express();
  app.use(express.json());
  const lab = installSpeakingLab(app, {
    pool,
    verifyToken:token => ['alice','bob'].includes(token) ? token : null,
    getAccount:async () => ({}),
    deliveryAssessmentAvailable:false,
    azureComparisonAvailable:false,
    gradePearsonContent:async (question, recording, { singleReview }) => {
      assert.equal(question.id, questionId);
      if (++reviews === 1) {
        started();
        await reviewer;
      }
      return { version:singleReview, recordingHash:recording.hash, total:3, maximum:6,
        transcript:'Could you arrange a makeup session?', scoringMode:'ai', contentStatus:'assessed', contentReview:{marks:[3]} };
    }
  });
  const server = app.listen(0, '127.0.0.1');
  db.onClose(async () => {
    release();
    await lab.waitForAssessments();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/speaking/attempts`;
  async function request(route, token, body) {
    const raw = Buffer.isBuffer(body);
    return fetch(base + route, {
      method:body === undefined ? 'GET' : 'POST',
      headers:{'x-session-token':token, 'Content-Type':raw ? 'audio/webm' : 'application/json'},
      body:body === undefined || raw ? body : JSON.stringify(body),
      signal:AbortSignal.timeout(5000)
    });
  }

  for (const [id, user] of [[firstId,'alice'],[nextId,'bob']]) {
    const draft = await request('', user, { id, questionId, practiceMode:'timed' });
    assert.equal(draft.status, 200);
    assert.equal((await draft.json()).question.title, 'Missed safety training');
  }
  assert.equal((await request(`/${firstId}/recording`, 'alice', firstAudio)).status, 200);
  assert.equal((await request(`/${firstId}/submit`, 'alice', { background:true })).status, 202);
  await reviewing;

  const saved = await request(`/${nextId}/recording`, 'bob', nextAudio);
  const shown = await saved.json();
  assert.equal(saved.status, 200, shown.error);
  assert.deepEqual(shown.recording, { mime:'audio/webm', bytes:nextAudio.length });
  assert.equal((await request(`/${nextId}/recording`, 'bob', nextAudio)).status, 200);
  assert.equal((await request(`/${nextId}/recording`, 'alice')).status, 404);
  assert.equal((await request(`/${nextId}/submit`, 'bob', { background:true })).status, 202);

  release();
  await lab.waitForAssessments();
  assert.equal(reviews, 2);
  for (const [id, user, audio] of [[firstId,'alice',firstAudio],[nextId,'bob',nextAudio]]) {
    const result = await (await request(`/${id}`, user)).json();
    assert.equal(result.assessment.status, 'complete');
    assert.equal(result.result.total, 3);
    const playback = await request(`/${id}/recording`, user);
    assert.deepEqual(Buffer.from(await playback.arrayBuffer()), audio);
  }
});
