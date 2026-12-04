'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { fixture } = require('./helpers/auth-server');

test('Question reports are saved from authenticated students and visible only to administrators', { timeout: 30000 }, async t => {
  const { directory, request } = await fixture(t);
  const registration = await request('/api/auth/register', {
    username: 'question-reporter',
    password: 'Synthetic-pass-123',
    email: 'question-reporter@example.test'
  });
  assert.equal(registration.body.success, true);
  const token = registration.body.token;
  const submit = '/api/question-reports';
  const inbox = '/api/admin/question-reports';
  const report = {
    task: 'sst',
    questionId: 'sst-user-20261124-171',
    title: 'IT Development',
    context: 'Practice',
    message: 'Could you clarify the final sentence?\nI heard it differently.',
    username: 'client-cannot-set-reporter'
  };

  assert.equal((await request(submit, report)).status, 401);
  assert.equal((await request(inbox, undefined, token)).status, 403);
  assert.equal((await request(submit, { ...report, message: '   ' }, token)).status, 400);
  assert.equal((await request(submit, { ...report, message: 'x'.repeat(2001) }, token)).status, 400);
  assert.equal((await request(submit, { ...report, questionId: [] }, token)).status, 400);

  const submissions = await Promise.all([
    request(submit, report, token),
    request(submit, { ...report, questionId: 'mock-sst-2', context: 'Full Mock' }, token)
  ]);
  assert.deepEqual(submissions.map(response => response.status), [201, 201]);

  const first = await request(inbox, undefined, undefined, true);
  assert.equal(first.status, 200);
  assert.equal(first.body.nextBefore, null);
  assert.equal(first.body.reports.length, 2);
  const saved = first.body.reports.find(value => value.question_id === report.questionId);
  assert.equal(saved.username, 'question-reporter');
  assert.equal(saved.task, report.task);
  assert.equal(saved.title, report.title);
  assert.equal(saved.context, report.context);
  assert.equal(saved.message, report.message);
  assert.ok(Number.isFinite(Date.parse(saved.created_at)));

  const storage = path.join(directory, 'question-reports');
  assert.equal(JSON.parse(await fs.readFile(path.join(storage, saved.id + '.json'), 'utf8')).message, report.message);
  await Promise.all(Array.from({ length: 50 }, (_, i) => {
    const id = String(i + 1);
    return fs.writeFile(path.join(storage, id + '.json'), JSON.stringify({ ...saved, id }));
  }));
  const page = (await request(inbox, undefined, undefined, true)).body;
  assert.equal(page.reports.length, 50);
  assert.equal(page.nextBefore, '3');
  const older = (await request(inbox + '?before=' + page.nextBefore, undefined, undefined, true)).body;
  assert.deepEqual(older.reports.map(value => value.id), ['2', '1']);
  assert.equal(older.nextBefore, null);
  assert.equal((await request(inbox + '?before=invalid', undefined, undefined, true)).status, 400);
});
