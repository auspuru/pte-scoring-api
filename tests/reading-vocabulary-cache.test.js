'use strict';

const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sources = require('../scripts/reading-vocabulary-sources');
const { passageWords } = require('../public/contextual-vocabulary');
const { createProvider, createService, createStore, lookupInput } = require('../reading-vocabulary');

const id = 'pte:RFIB_045';
const revision = sources.get(id).passage;
const words = passageWords(revision);
const position = words.findIndex(([word]) => word === 'accounts');
const lookup = { id, revision, position };
const english = {
  context: 'Makes up this share of water use.',
  grammar: 'Verb phrase.',
  phrase: 'accounts for',
  senses: [{ meaning: 'Makes up part of a total.', example: 'Rent accounts for half of our costs.' }]
};
const spanish = {
  context: 'Representa esta parte del consumo de agua.',
  grammar: 'Expresión verbal.',
  senses: [{ meaning: 'Forma parte de un total.', example: 'El alquiler representa la mitad de nuestros gastos.' }]
};

async function directory(t) {
  const result = await mkdtemp(path.join(tmpdir(), 'reading-vocabulary-'));
  t.after(() => rm(result, { recursive: true, force: true }));
  return result;
}

test('shares concurrent results across students and persists definitions per occurrence and language', async t => {
  const folder = await directory(t);
  const calls = [];
  const generate = async (input, existing) => {
    calls.push(existing ? input.code : 'en');
    return existing ? spanish : english;
  };
  const makeService = () => createService({ store: createStore({ directory: folder }), generate });
  const service = makeService();
  const [first, second, third] = await Promise.all([
    service(lookup),
    service({ ...lookup, language: 'es' }),
    service({ ...lookup, language: 'ES' })
  ]);
  assert.equal(first.headword, 'accounts');
  assert.equal(first.phrase, 'accounts for');
  assert.deepEqual(second, third);
  assert.deepEqual(second.translation, spanish);
  assert.deepEqual(await makeService()({ ...lookup, language: 'es' }), second);
  assert.deepEqual(await makeService()({ ...lookup, language: 'en-AU' }), first);
  assert.deepEqual(calls, ['en', 'es']);
});

test('validates bank revision and exact occurrence before spending and never sends answer choices', async () => {
  const input = lookupInput(lookup);
  assert.match(input.context, /⟦accounts⟧ for/);
  assert.throws(() => lookupInput({ ...lookup, revision: revision + ' ' }), { status: 404 });
  assert.throws(() => lookupInput({ ...lookup, position: 99999 }), { status: 404 });
  assert.throws(() => lookupInput({ ...lookup, language: 'not a language' }), { status: 400 });
  const [first, second] = words.map(([word], position) => ({ word, position })).filter(w => w.word === 'water');
  assert.notEqual(lookupInput({ ...lookup, position: first.position }).key, lookupInput({ ...lookup, position: second.position }).key);
  const [segmentId, { passage }] = [...sources].find(([key, value]) => key.includes('/') && value.passage);
  const slash = segmentId.lastIndexOf('/');
  assert.doesNotThrow(() => lookupInput({ id: segmentId.slice(0, slash), segment: decodeURIComponent(segmentId.slice(slash + 1)), revision: passage, position: 0 }));
  const provider = createProvider({ apiKey: 'fake', request: async (_url, options) => {
    const { messages, response_format: format } = JSON.parse(options.body);
    assert.equal(format.type, 'json_schema');
    assert.equal(format.json_schema.strict, true);
    assert.deepEqual(format.json_schema.schema.properties.senses.items.required, ['meaning', 'example']);
    assert.match(messages[0].content, /JSON object/);
    const payload = JSON.parse(messages[1].content);
    if (payload.entry) {
      assert.match(messages[0].content, /specific meaning in context/);
      assert.deepEqual(format.json_schema.schema.required, ['context', 'grammar', 'senses', 'synonyms']);
      assert.deepEqual(payload, { language: 'Spanish', entry: english });
    } else {
      assert.deepEqual(format.json_schema.schema.required, ['context', 'grammar', 'senses', 'phrase']);
      assert.match(messages[0].content, /plain English/);
      assert.deepEqual(payload, { word: input.word, sentence: input.context });
    }
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload.entry ? spanish : english) } }] }) };
  } });
  assert.deepEqual(await provider(input), english);
  assert.deepEqual(await provider(lookupInput({ ...lookup, language: 'es' }), english), spanish);
});

test('persists the daily call cap and keeps English available when translation fails', async t => {
  const folder = await directory(t);
  const config = { dailyLimit: 1, now: () => new Date('2026-12-11T00:00:00Z') };
  const service = createService({ ...config, store: createStore({ directory: folder }), generate: async () => english });
  const result = await service({ ...lookup, language: 'es' });
  assert.equal(result.translationUnavailable, true);
  let calls = 0;
  const reopened = createService({ ...config, store: createStore({ directory: folder }), generate: async () => { calls++; } });
  assert.equal((await reopened(lookup)).context, english.context);
  await assert.rejects(reopened({ ...lookup, position: position + 1 }), { status: 429 });
  assert.equal(calls, 0);
});

test('rejects hidden choices in generated text and retries an uncached failure', async t => {
  const folder = await directory(t);
  const { hidden } = lookupInput(lookup);
  assert.ok(hidden.length);
  let calls = 0;
  const service = createService({ store: createStore({ directory: folder }), generate: async () =>
    ++calls === 1 ? { ...english, context: hidden[0] } : english
  });
  await assert.rejects(service(lookup), /hidden choice/);
  assert.equal((await service(lookup)).context, english.context);
  assert.equal(calls, 2);
});

test('the portal lookup route requires a session and serves a shared saved entry', async t => {
  const { fixture } = require('./helpers/auth-server');
  const f = await fixture(t);
  const endpoint = '/api/reading/vocabulary';
  assert.equal((await f.request(endpoint, lookup)).status, 401);
  const service = createService({
    store: createStore({ directory: path.join(f.directory, 'reading-vocabulary') }),
    generate: async () => english
  });
  await service(lookup);
  for (const username of ['reading-first', 'reading-second']) {
    const registration = await f.request('/api/test/seed-account', {
      username, email: username + '@example.test', password: 'Test-pass-123'
    });
    assert.equal(registration.body.success, true);
    const token = registration.body.token;
    assert.ok(token);
    const cached = await f.request(endpoint, lookup, token);
    assert.equal(cached.status, 200);
    assert.equal(cached.body.context, english.context);
    assert.equal((await f.request(endpoint, { ...lookup, revision: revision + ' ' }, token)).status, 404);
    assert.equal((await f.request(endpoint, { ...lookup, position: 0 }, token)).status, 503);
  }
});

test('Reading language preference is private to the signed-in account and persists across sessions', async t => {
  const { fixture } = require('./helpers/auth-server');
  const f = await fixture(t);
  const endpoint = '/api/reading/vocabulary/preference';
  assert.equal((await f.request(endpoint)).status, 401);
  assert.equal((await f.request(endpoint, { language: 'hi' })).status, 401);
  async function register(username) {
    const response = await f.request('/api/test/seed-account', {
      username, email: username + '@example.test', password: 'Test-pass-123'
    });
    assert.equal(response.body.success, true);
    return response.body.token;
  }
  const alice = await register('language-alice');
  const bob = await register('language-bob');
  const get = token => f.request(endpoint, undefined, token);
  assert.deepEqual((await get(alice)).body, { language: null });
  assert.equal((await f.request(endpoint, { language: 'invalid language' }, alice)).status, 400);
  assert.deepEqual((await f.request(endpoint, {
    language: 'zh-hant', username: 'language-bob'
  }, alice)).body, { language: 'zh-Hant' });
  assert.deepEqual((await get(bob)).body, { language: null });
  const login = await f.request('/api/auth/login', { username: 'language-alice', password: 'Test-pass-123' });
  assert.ok(login.body.token);
  assert.deepEqual((await get(login.body.token)).body, { language: 'zh-Hant' });
  assert.deepEqual((await f.request(endpoint, { language: 'en' }, login.body.token)).body, { language: 'en' });
  assert.deepEqual((await get(alice)).body, { language: 'en' });
});

test('SWT lookup uses the published passage, exact word occurrence and shared translation cache', async t => {
  const { fixture } = require('./helpers/auth-server');
  const f = await fixture(t);
  const passage = await f.request('/api/passages/18');
  assert.equal(passage.status, 200);
  const revision = passage.body.text;
  const positions = passageWords(revision).flatMap(([word], position) => word === 'benefits' ? [position] : []);
  assert.ok(positions.length >= 2);
  const calls = [];
  const service = createService({
    store: createStore({ directory: path.join(f.directory, 'reading-vocabulary') }),
    getSwtPassage: async id => id === 18 ? passage.body : null,
    generate: async (input, english) => {
      calls.push(input.context);
      return english ? {
        context: 'Resultados positivos.',
        grammar: 'Sustantivo plural.',
        senses: [{ meaning: 'Ventajas.', example: 'Caminar tiene varias ventajas.' }]
      } : {
        context: input.context.includes('health') ? 'Improvements to your health.' : 'Good things that result.',
        grammar: 'Plural noun.',
        phrase: '',
        senses: [{ meaning: 'Advantages.', example: 'Walking has several benefits.' }]
      };
    }
  });
  const body = { id: 18, revision, position: positions[0], language: 'es' };
  const first = await service(body, 'swt');
  assert.ok(first.translation);
  await service({ ...body, position: positions[1], language: 'en' }, 'swt');
  assert.equal(calls.length, 3);
  assert.notEqual(calls[0], calls[2]);
  assert.match(calls[0], /⟦benefits⟧/);
  const account = await f.request('/api/test/seed-account', {
    username: 'swt-vocabulary', email: 'swt-vocabulary@example.test', password: 'Test-pass-123'
  });
  const route = '/api/swt/vocabulary';
  assert.equal((await f.request(route, body)).status, 401);
  const auth = account.body.token;
  assert.ok(auth);
  const cached = await f.request(route, { ...body, id: '18', revision: revision.replace(/\s+/gu, ' ') }, auth);
  assert.equal(cached.status, 200);
  assert.deepEqual(cached.body, first);
  assert.equal((await f.request(route, { ...body, revision: revision + ' Edited.' }, auth)).status, 404);
  assert.equal((await f.request(route, { ...body, id: '18.5' }, auth)).status, 400);
  assert.equal((await f.request(route, { ...body, position: 10000 }, auth)).status, 404);
  assert.equal((await f.request('/api/reading/vocabulary', { ...body, id: '18' }, auth)).status, 404);
});

test('translated synonyms upgrade the language cache once and keep the old translation available', async t => {
  const { createHash } = require('node:crypto');
  const folder = await directory(t);
  const store = createStore({ directory: folder });
  const input = lookupInput({ ...lookup, language: 'es' });
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  await store.withLock(input.key, async database => {
    await database.put(digest([input.key, 'en']), { ...english, headword: 'accounts' });
    await database.put(digest([input.key, 'es']), spanish);
  });
  const body = { ...lookup, language: 'es' };
  const disabled = createService({ store, enabled: false, generate: async () => assert.fail('Provider disabled') });
  assert.deepEqual((await disabled(body)).translation, spanish);

  let calls = 0;
  const upgraded = createService({ store, generate: async (_input, existing) => {
    assert.ok(existing, 'English is reused');
    calls++;
    return { ...spanish, synonyms: [
      spanish.context, '  constituye  ', 'CONSTITUYE', input.hidden[0], '', 'equivale a', 'representa', 'otra opción'
    ] };
  } });
  const expected = { ...spanish, synonyms: ['constituye', 'equivale a', 'representa'] };
  assert.deepEqual((await upgraded(body)).translation, expected);
  assert.deepEqual((await disabled(body)).translation, expected);
  assert.equal(calls, 1);
});
