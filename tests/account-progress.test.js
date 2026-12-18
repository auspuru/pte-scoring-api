'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const P = require('../public/account-progress');
const essaySync = require('../essay-attempt-sync');
const bank = require('../public/reading-bank.json');
const clone = value => JSON.parse(JSON.stringify(value));
function databaseKeyOrder(value) {
  if (Array.isArray(value)) return value.map(databaseKeyOrder);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value)
    .sort((a,b)=>a.length-b.length || a.localeCompare(b)).map(key=>[key,databaseKeyOrder(value[key])]));
  return value;
}

test('JSON field order cannot turn unchanged account records into full-library uploads', () => {
  const profile=P.mergeProgress({}, {essays:Array.from({length:60},(_,i)=>({id:'essay-'+i,title:'Practice '+i,
    intro:'A saved essay paragraph. '.repeat(70)})),summaries:{1:{text:'A saved summary.',timestamp:100}},
    scores:{1:{overall_score:80,trait_scores:{content:4,form:1,grammar:2,vocabulary:2}}}});
  const database=databaseKeyOrder(profile),local=P.mergeProgress(database,{});
  assert(P.equal(database,local));
  assert.deepEqual(P.progressDelta(database,local),{});
  local.essays[20].intro='One actual paragraph edit.';
  const delta=P.progressDelta(database,local);
  assert.deepEqual(Object.keys(delta),['essays']);assert.equal(delta.essays.length,1);
  assert.equal(delta.essays[0].id,'essay-20');
  assert(Buffer.byteLength(JSON.stringify(delta))<1000);
});

test('order-independent equality still detects answer order, deletions and changed values', () => {
  assert(P.equal({score:0,data:{a:1,b:2}},{data:{b:2,a:1},score:0}));
  for(const [a,b] of [[[1,2],[2,1]],[{text:'a'},{text:'b'}],[{answer:0},{}],[null,undefined],[[],{}]])assert.equal(P.equal(a,b),false);
  assert(P.equal({optional:undefined},{}));
});
const q = { uid: 'test:q1', id: 'q1', type: 'dropdown', passage: 'One _____.', blanks: [['answer']], answers: ['answer'] };
function session(id = 'mock-a') {
  return { id, mode: 'mock', name: 'Practice mock test 1', questions: [q, { ...q, uid: 'test:q2' }], index: 0,
    startedAt: 1000, updatedAt: 1000, deadline: 1501000, answers: {}, assessments: {}, audioStates: {}, times: {}, checked: [], flags: [], done: false };
}

test('Reading interruption records survive packing and stale cloud merges without replacing answers',()=>{
  const a=session(),b=clone(a);
  a.answers[q.uid]=['answer'];b.answers[q.uid]=['answer'];
  a.integrity={protected:true,events:[{id:'one',reason:'window-blur',at:2000}]};
  b.integrity={protected:true,events:[{id:'two',reason:'tab-hidden',at:3000}]};b.updatedAt=4000;
  const merged=P.unpackReading(P.packReading(P.mergeReading({session:a},{session:b}))).session;
  assert.deepEqual(merged.integrity.events.map(event=>event.id),['one','two']);assert.deepEqual(merged.answers[q.uid],['answer']);
  const stale=P.mergeReading({session:merged},{session:session()}).session;
  assert.equal(stale.integrity.events.length,2);assert(stale.integrity.protected);
});

test('SWT merges every passage and keeps newer drafts, cleared text, scores and history', () => {
  const a = { attempted: [1], summaries: { 1: { text: 'new', timestamp: 300 } }, scores: { 1: { overall_score: 80, __timestamp: 300 } }, history: { 1: [{ text: 'new', timestamp: 300 }] } };
  const b = { attempted: [2], summaries: { 1: { text: 'old', timestamp: 100 }, 2: { text: 'other', timestamp: 200 } }, scores: { 1: { overall_score: 40, __timestamp: 100 } }, history: { 1: [{ text: 'old', timestamp: 100 }] } };
  const merged = P.mergeProgress(a, b);
  assert.deepEqual(merged.attempted, [1, 2]); assert.equal(merged.summaries[1].text, 'new'); assert.equal(merged.scores[1].overall_score, 80);
  assert.equal(merged.history[1].length, 2);
  assert.equal(P.mergeProgress(merged, { summaries: { 1: { text: '', timestamp: 400 } } }).summaries[1].text, '');
});

test('Vocabulary merges different words and attempts while an unmark survives stale sync', () => {
  const original = { read: { 'cat:a': 10 }, attempts: {} };
  const a = P.stampVocab({ read: {}, attempts: { 'cat:a': [{ sentence: 'First', ts: 20 }] } }, original, 20);
  const b = P.stampVocab({ read: { 'cat:a': 10, 'cat:b': 30 }, attempts: { 'cat:a': [{ sentence: 'Second', ts: 30 }] } }, original, 30);
  const merged = P.mergeVocab(a, b);
  assert.equal(merged.read['cat:a'], undefined); assert.equal(merged.read['cat:b'], 30); assert.equal(merged.attempts['cat:a'].length, 2);
  assert.deepEqual(P.mergeVocab(merged, original), merged);
  assert.deepEqual(P.mergeVocab(b, a), merged);
});

test('Library edits merge per paragraph and deleted topics cannot return from an old device', () => {
  const initial = [{ id: 'essay', intro: 'Original introduction', bp1: 'Original paragraph' }, { id: 'delete', intro: 'Remove' }];
  const a = P.stampLibrary([{ ...initial[0], intro: 'Phone introduction' }], initial, {}, 20);
  const b = P.stampLibrary([{ ...initial[0], bp1: 'Laptop paragraph' }, initial[1]], initial, {}, 30);
  const merged = P.mergeProgress(a, b);
  assert.equal(merged.essays.length, 1); assert.equal(merged.essays[0].intro, 'Phone introduction'); assert.equal(merged.essays[0].bp1, 'Laptop paragraph');
  assert.deepEqual(P.mergeProgress(merged, { essays: initial }).essays, merged.essays);
});

test('Removed essay drafts stay removed and unchanged navigation does not change their timestamp', () => {
  const values = new Map(), storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  const store = require('../public/portal-workspace').createDraftStore(storage);
  const draft = { view: 'write', essayText: 'My response', questionText: 'My question', timerStartedAt: 1234 };
  store.write('Student', draft); const before = store.read('student'); store.write('student', draft);
  assert.equal(store.read('student').updatedAt, before.updatedAt);
  store.remove('student'); const removed = JSON.parse([...values.values()][0]);
  assert.equal(P.mergeDraft(removed, before).deleted, true); assert.equal(store.read('student'), null);
});

test('Reading handoff merges different answers, locks Next and never extends a timer', () => {
  const original = { session: session() };
  const a = P.stampReading({ session: { ...session(), index: 1, answers: { 'test:q1': ['answer'] } } }, original, 2000);
  const b = P.stampReading({ session: { ...session(), deadline: 1900000, answers: { 'test:q1': ['wrong'], 'test:q2': ['answer'] } } }, original, 3000);
  const merged = P.mergeReading(a, b).session;
  assert.equal(merged.index, 1); assert.deepEqual(merged.answers['test:q1'], ['answer']); assert.deepEqual(merged.answers['test:q2'], ['answer']); assert.equal(merged.deadline, 1501000);
  const skipped = { ...session(), index: 1, updatedAt: 2000 };
  assert.deepEqual(P.mergeSession(skipped, b.session).answers['test:q1'], []);
});

test('Sectional handoff keeps the advanced stage and its original separate clock', () => {
  const a = { ...session(), stageIndex: 0, deadline: 11000, stages: [{ first: 0, last: 0, startedAt: 1000, deadline: 11000 }, { first: 1, last: 1 }] };
  const b = { ...clone(a), index: 1, stageIndex: 1, deadline: 16000, updatedAt: 6000 };
  b.stages[0].finishedAt = 6000; b.stages[1] = { ...b.stages[1], startedAt: 6000, deadline: 16000 };
  a.updatedAt = 10000;
  const merged = P.mergeSession(a, b);
  assert.equal(merged.stageIndex, 1); assert.equal(merged.deadline, 16000); assert.equal(merged.stages[1].startedAt, 6000);
});

test('Completed feedback and every saved result survive stale working assessments and repeated attempts', () => {
  const a = { ...session(), done: true, finishedAt: 5000, assessments: { 'test:q1': { status: 'complete', result: { feedback: 'Saved feedback' } } } };
  const b = { ...session(), updatedAt: 9000, assessments: { 'test:q1': { status: 'working' } } };
  const history = Array.from({ length: 80 }, (_, i) => ({ ...clone(a), id: 'history-' + i, finishedAt: 5000 + i }));
  const merged = P.mergeReading({ session: a, history }, { session: b });
  assert.equal(merged.history.length, 81); assert.equal(merged.session.done, true); assert.equal(merged.session.assessments['test:q1'].status, 'complete');
  const packed = P.packReading(merged);
  assert.equal(packed.questionPool.length, 2); assert.deepEqual(P.unpackReading(packed), merged);
  assert(JSON.stringify(packed).length < JSON.stringify(merged).length);
});

test('Concurrent different mocks remain resumable and library practice completion is additive', () => {
  const a = { session: session('phone'), sessionSelectedAt: 10, practiceResults: { 'dropdown:1': { earned: 3, finishedAt: 10 } } };
  const b = { session: session('laptop'), sessionSelectedAt: 20, practiceResults: { 'hiw:2': { earned: 6, finishedAt: 20 } } };
  const merged = P.mergeReading(a, b);
  assert.equal(merged.session.id, 'laptop'); assert.equal(merged.drafts[0].id, 'phone'); assert.equal(Object.keys(merged.practiceResults).length, 2);
});

test('Answer deltas preserve concurrent answers and fit the unload keepalive budget without repeating passages', () => {
  const large = { ...session(), questions: Array.from({ length: 30 }, (_, i) => ({ ...q, uid: 'q' + i, passage: 'A long passage. '.repeat(200) })) };
  const base = P.mergeProgress({}, { readingProgress: { session: large } });
  const phone = P.mergeProgress({}, { readingProgress: P.stampReading({ session: { ...large, answers: { q0: ['answer'] } } }, { session: large }, 2000) });
  const laptop = P.mergeProgress({}, { readingProgress: P.stampReading({ session: { ...large, answers: { q1: ['answer'] } } }, { session: large }, 3000) });
  const delta = P.progressDelta(base, phone);
  assert(Buffer.byteLength(JSON.stringify(delta)) < 4000);
  assert(!JSON.stringify(delta).includes('A long passage'));
  const merged = P.unpackReading(P.mergeProgress(laptop, delta).readingProgress);
  assert.deepEqual(merged.session.answers.q0, ['answer']); assert.deepEqual(merged.session.answers.q1, ['answer']);
});

const serverSource = fs.readFileSync(require.resolve('../server'), 'utf8');
function backend() {
  let data = { users: {}, global: { totalAttempts: 0 } };
  const context = { serialAccountMutation:require('../account-security').createSerialQueue(), SwtHistory: require('../swt-practice-history'), AccountProgress: P, canonicalUserId: essaySync.canonicalUserId, mergeDeleted: essaySync.mergeDeleted, mergeHistory: essaySync.mergeHistory,
    fs: { readFile: async () => JSON.stringify(data) }, STORAGE_FILE: 'test-only', safeWriteJSON: async (_, value) => { await Promise.resolve(); data = clone(value); } };
  vm.createContext(context);
  const start = serverSource.indexOf('const JsonStorage = {'), end = serverSource.indexOf('const StorageAPI =', start);
  vm.runInContext(serverSource.slice(start, end) + '\nthis.store = JsonStorage;', context);
  return context.store;
}

test('Actual server storage serializes simultaneous sync writes and preserves every progress area', async () => {
  const store = backend();
  await Promise.all([
    store.setUserData(' Student ', { readingProgress: { session: session('phone') }, vocabProgress: { read: { wordA: 10 } } }),
    store.setUserData('student', { readingProgress: { session: session('laptop') }, vocabProgress: { read: { wordB: 20 } }, essayDraft: { essayText: 'Draft', updatedAt: 20 } }),
    store.setUserData('other', { essayDraft: { essayText: 'Other account', updatedAt: 30 } })
  ]);
  const saved = await store.getUserData('STUDENT'), reading = P.unpackReading(saved.readingProgress);
  assert.equal(Object.keys(saved.vocabProgress.read).length, 2); assert.equal(reading.drafts.length, 1); assert.equal(saved.essayDraft.essayText, 'Draft');
  assert.equal((await store.getUserData('other')).essayDraft.essayText, 'Other account');
});

test('Postgres sync uses optimistic row versions instead of a four-round-trip lock transaction', () => {
  const start = serverSource.indexOf('async setUserData(userId, userData, options = {})', serverSource.indexOf('const PgStorage'));
  const end = serverSource.indexOf('\n  async getProgress(userId)', start);
  assert(start >= 0 && end > start);
  const source = serverSource.slice(start, end);
  assert.match(source, /SELECT data, xmin::text AS version FROM user_data WHERE username = \$1/);
  assert.match(source, /WHERE username = \$1 AND xmin::text = \$3/);
  assert.match(source, /RETURNING xmin::text AS version/);
  assert.match(source, /const maxAttempts = 4/);
  assert.match(source, /perf\.conflicts\+\+/);
  assert.match(source, /ON CONFLICT \(username\) DO NOTHING/);
  assert.doesNotMatch(source, /SELECT data FROM user_data WHERE username = \\$1 FOR UPDATE/);
  assert.doesNotMatch(source, /client\.query\('BEGIN'\)/);
  assert.doesNotMatch(source, /client\.query\('COMMIT'\)/);
});

test('Postgres sync builds a top-level patch for only the progress domains in the incoming delta', () => {
  const start = serverSource.indexOf('function postgresProgressPatch(');
  const end = serverSource.indexOf('\n\n// ─── POSTGRES STORAGE ADAPTER', start);
  assert(start >= 0 && end > start);
  const ctx = { AccountProgress: P };
  vm.createContext(ctx);
  vm.runInContext(serverSource.slice(start, end) + '\nthis.patch = postgresProgressPatch;', ctx);

  const merged = {
    attempted:[1], history:{1:[{timestamp:10}]}, summaries:{1:{text:'draft'}}, scores:{}, scratch:{}, stats:{totalAttempts:1},
    essays:[{id:'e1'}], essayLibraryDeleted:{}, vocabProgress:{read:{a:1}}, essayDraft:{essayText:'draft'},
    readingProgress:{version:2}, practiceHistory:[{id:'p1'}], practiceHistoryDeleted:[],
    email:'student@example.com', templates:{}, currentId:'e1', quotaUsed:{}, quotaDate:'2026-09-30', studyPlan:{updatedAt:5}
  };
  const readingOnly = ctx.patch({ readingProgress:{version:3,patches:[]} }, merged, {});
  assert.deepEqual(Object.keys(readingOnly), ['readingProgress']);
  const swt = ctx.patch({ summaries:{1:{text:'draft'}} }, merged, {});
  assert.deepEqual(Object.keys(swt).sort(), ['attempted','history','scores','scratch','stats','summaries'].sort());
  const practice = ctx.patch({ practiceHistory:[{id:'p1'}] }, merged, {});
  assert.deepEqual(Object.keys(practice).sort(), ['practiceHistory','practiceHistoryDeleted'].sort());

  const unchangedFull = ctx.patch({
    attempted:merged.attempted, history:merged.history, summaries:merged.summaries, scores:merged.scores,
    essays:merged.essays, vocabProgress:merged.vocabProgress, readingProgress:merged.readingProgress,
    practiceHistory:merged.practiceHistory, email:merged.email, templates:merged.templates,
    currentId:merged.currentId, quotaUsed:merged.quotaUsed, quotaDate:merged.quotaDate, studyPlan:merged.studyPlan
  }, merged, JSON.parse(JSON.stringify(merged)));
  assert.deepEqual(Object.keys(unchangedFull), []);

  const oneChanged = JSON.parse(JSON.stringify(merged));
  oneChanged.quotaUsed = { essay: 1 };
  const oneField = ctx.patch({ quotaUsed:{essay:1}, currentId:merged.currentId }, oneChanged, merged);
  assert.deepEqual(Object.keys(oneField), ['quotaUsed']);
  assert.match(serverSource, /SET data = data \|\| \$2::jsonb/);
  assert.match(serverSource, /JSON\.stringify\(patch\)/);
});

test('Background learning snapshots use a trailing debounce instead of running after every autosave', () => {
  assert.match(serverSource, /const LEARNING_REFRESH_DELAY_MS=5000/);
  assert.match(serverSource, /const existing=learningRefreshes\.get\(uid\);\s*if\(existing\)clearTimeout\(existing\)/s);
  assert.match(serverSource, /setTimeout\(\(\)=>\{[\s\S]*interventionLearning\.observeStudent\(uid\)[\s\S]*\},LEARNING_REFRESH_DELAY_MS\)/);
  assert.doesNotMatch(serverSource, /if\(!uid\|\|learningRefreshes\.has\(uid\)\)return/);
});

test('Compact sync responses echo only progress domains touched by the save', () => {
  const start = serverSource.indexOf('function compactSyncPushResponse(');
  const end = serverSource.indexOf('\n\n// ═══ SYNC ENDPOINTS', start);
  assert(start >= 0 && end > start);
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(serverSource.slice(start, end) + '\nthis.compact = compactSyncPushResponse;', ctx);

  const result = {
    success: true, stats: { totalAttempts: 4 }, passageCount: 2, attemptCount: 4,
    progress: {
      attempted:[1,2], history:{1:[{timestamp:1}]}, summaries:{1:{text:'new'}}, scores:{1:{overall_score:80}}, scratch:{},
      essays:[{id:'essay-1'}], essayLibraryDeleted:{}, vocabProgress:{read:{a:1}},
      essayDraft:{essayText:'draft'}, readingProgress:{version:2,history:[{id:'large'}]}
    },
    practiceHistory:[{id:'p1'}], practiceHistoryDeleted:['p0']
  };

  const quotaOnly = ctx.compact({ quotaUsed:{essay:1} }, result);
  assert.equal(quotaOnly.success, true);
  assert.equal(quotaOnly.progress, undefined);
  assert.equal(quotaOnly.practiceHistory, undefined);

  const swt = ctx.compact({ summaries:{1:{text:'new'}} }, result);
  assert.deepEqual(Object.keys(swt.progress).sort(), ['attempted','history','scores','scratch','summaries'].sort());
  assert.equal(swt.progress.readingProgress, undefined);

  const reading = ctx.compact({ readingProgress:{version:3,patches:[]} }, result);
  assert.deepEqual(Object.keys(reading.progress), ['readingProgress']);
  assert.equal(reading.practiceHistory, undefined);

  const practice = ctx.compact({ practiceHistory:[{id:'p1'}] }, result);
  assert.deepEqual(practice.practiceHistory, [{id:'p1'}]);
  assert.deepEqual(practice.practiceHistoryDeleted, ['p0']);
  assert.equal(practice.progress, undefined);
});

test('slow sync envelope diagnostics record only timing, byte size and compact mode', () => {
  assert.match(serverSource, /\[sync-http-perf\]/);
  assert.match(serverSource, /content-length/);
  assert.match(serverSource, /contentLength/);
  assert.match(serverSource, /compact:req\.headers\['x-sync-response'\]==='delta'/);
  assert.doesNotMatch(serverSource, /\[sync-http-perf\][^\n]*req\.body/);
});

test('practice account status cache is short-lived, minimal and invalidated by account writes', () => {
  assert.match(serverSource, /const PRACTICE_ACCOUNT_CACHE_TTL_MS = 5000/);
  assert.match(serverSource, /SELECT username, blocked, role, created_at, paid_portal, session_version, access_starts_on::text AS "accessStartsOn", access_expires_on::text AS "accessExpiresOn" FROM accounts WHERE username = \$1/);
  assert.match(serverSource, /practiceAccountCache\.set\(uid, \{ account, expiresAt: Date\.now\(\) \+ PRACTICE_ACCOUNT_CACHE_TTL_MS \}\)/);
  assert.match(serverSource, /invalidatePracticeAccount\(acct\.username\)/);
  assert.match(serverSource, /invalidatePracticeAccount\(uid\)/);
  assert.match(serverSource, /practiceAccountCache\.clear\(\)/);
  assert.doesNotMatch(serverSource, /practiceAccountCache\.set\([^\n]*passwordHash/);
});

test('slow practice account checks expose timing without logging account identifiers', () => {
  assert.match(serverSource, /async function getPracticeAccount\(uid,\{fresh=false\}=\{\}\)/);
  assert.match(serverSource, /\[practice-auth-perf\]/);
  assert.match(serverSource, /totalMs/);
  assert.match(serverSource, /backend: USE_POSTGRES \? 'postgres' : 'json'/);
  assert.doesNotMatch(serverSource, /\[practice-auth-perf\][^\n]*uid/);
  assert.match(serverSource, /getAccount: getPracticeAccount/);
});

test('slow account syncs expose optimistic retry timing without logging account identifiers', () => {
  assert.match(serverSource, /\[account-sync-perf\]/);
  assert.match(serverSource, /connectMs/);
  assert.match(serverSource, /readMs/);
  assert.match(serverSource, /writeMs/);
  assert.match(serverSource, /conflicts/);
  assert.match(serverSource, /mergeMs/);
  assert.match(serverSource, /responseBuildMs/);
  assert.doesNotMatch(serverSource, /\[account-sync-perf\][^\n]*userId/);
});

test('Postgres pool keeps one private connection warm without increasing the pool maximum', () => {
  assert.match(serverSource, /max:\s*10,\s*min:\s*1,\s*idleTimeoutMillis:\s*300000/);
  assert.match(serverSource, /keepAlive:\s*true,\s*keepAliveInitialDelayMillis:\s*10000/);
  assert.match(serverSource, /connectionTimeoutMillis:\s*10000/);
});

test('Railway Postgres prefers the private DATABASE_URL before the public TCP proxy', () => {
  assert.match(serverSource, /process\.env\.PGURL\s*\|\|\s*process\.env\.DATABASE_URL\s*\|\|\s*process\.env\.DATABASE_PUBLIC_URL/s);
  assert.match(serverSource, /process\.env\.DATABASE_URL \? 'DATABASE_URL'/);
  assert.match(serverSource, /process\.env\.DATABASE_PUBLIC_URL \? 'DATABASE_PUBLIC_URL'/);
});

test('Both sync and legacy progress routes require the matching active account token', async () => {
  for (const method of ['get', 'post']) for (const route of ['sync', 'progress']) assert(serverSource.includes(`app.${method}('/api/${route}/:userId', requireSyncAuth,`));
  const start = serverSource.indexOf('async function requireSyncAuth('), end = serverSource.indexOf('\n}', start) + 2;
  const ctx = { verifySessionToken: token => token === 'student-token' ? 'student' : null, verifyImpersonationToken: () => null, getPracticeAccount: async () => ({blocked:false}) };
  vm.createContext(ctx); vm.runInContext(serverSource.slice(start, end), ctx);
  for (const [token, userId, expected] of [['', 'student', 401], ['student-token', 'other', 403], ['student-token', 'STUDENT', 200]]) {
    let status = 200, passed = false;
    await ctx.requireSyncAuth({ headers: { 'x-session-token': token }, query: {}, params: { userId } }, { set(){return this;}, status: code => { status = code; return { json() {} }; } }, () => { passed = true; });
    assert.equal(status, expected); assert.equal(passed, expected === 200);
  }
});

const clientSource = fs.readFileSync(require.resolve('../public/index'), 'utf8');
function clientFunction(name) {
  let start = clientSource.indexOf('async function ' + name + '(');
  if (start < 0) start = clientSource.indexOf('function ' + name + '(');
  assert(start >= 0, name);
  return clientSource.slice(start, clientSource.indexOf('\n}', start) + 2);
}
function device(store, owner = 'student') {
  const values = new Map(), requests = [], statuses = [], timers = [], errors = [];
  let offline = false;
  const host = { hidden: false, innerHTML: '', replaceChildren() { this.innerHTML = ''; }, querySelector: () => null, querySelectorAll: () => [] };
  const ctx = { currentUserId: owner, sessionToken: owner + '-token', currentUser: { uid: owner }, userProfile: { vocabProgress: {}, practiceHistory: [], templates: {} },
    essays: [], currentId: null, attempted: new Set(), currentPassageId: 1, currentVocabCategory: null, practiceState: { view: 'welcome' }, practiceSubmissionPending: false, portalDraftRevision: 0,
    syncQueued: false, syncInFlight: null, syncInFlightSession: null, syncTimer: null, syncRetryCount: 0, SYNC_MAX_RETRIES: 2, lastSyncOk: true, offlineMode: false,
    practiceHistoryDeleted: [], practiceRefreshInFlight: null, lastPracticeRefreshAt: 0, API_URL: '', BAND6_TEMPLATE: '', BAND9_TEMPLATE: '',
    document: { visibilityState: 'visible', hidden: false, activeElement: null, getElementById: id => id === 'readingPane' ? host : null },
    localStorage: { getItem: k => values.get(k) || null, setItem: (k, v) => values.set(k, v) }, AbortSignal, Date,
    console: { error: (...args) => errors.push(args.map(String).join(' ')) }, setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, confirm: () => true,
    canonicalClientUserId: essaySync.canonicalUserId, mergePracticeHistoryClient: essaySync.mergeHistory, mergePracticeDeletedClient: essaySync.mergeDeleted,
    todayStamp: () => '2026-09-11', safeLSRemove() {}, cachePracticeHistory() {}, getCurrent: () => ctx.essays.find(e => e.id === ctx.currentId),
    setSync: (state, text) => { statuses.push([state, text]); ctx.ReadingPractice?.setSyncStatus(state, text); },
    fetch: async (url, options = {}) => {
      if (url.startsWith('reading-bank')) return { ok: true, json: async () => clone(bank) };
      requests.push({ url, options });
      if (offline) throw Error('Offline');
      const uid = decodeURIComponent(url.split('/').at(-1));
      if (options.headers?.['x-session-token'] !== uid + '-token') return { ok: false, status: 403, json: async () => ({}) };
      const result = options.method === 'POST' ? await store.setUserData(uid, JSON.parse(options.body)) : { success: true, data: await store.getUserData(uid) };
      return { ok: true, status: 200, json: async () => clone(result) };
    }
  };
  ctx.window = ctx;
  for (const name of ['renderList', 'loadCurrent', 'renderPreview', 'renderVocabMain', 'updateVocabProgressSummary', 'updatePortalResume', 'updateDashboard', 'renderPracticeHistory', 'updatePracticeStats', 'handleAuthExpired']) ctx[name] = () => {};
  ctx.LocalStore = { get: k => { try { return JSON.parse(values.get(k) || 'null'); } catch (_) { return null; } }, set: (k, v) => { values.set(k, JSON.stringify(v)); return true; } };
  ctx.getPracticeHistory = () => ctx.userProfile.practiceHistory;
  vm.createContext(ctx);
  ctx.PracticeStudio = require('../public/practice-studio');
  for (const name of ['account-progress', 'reading-mock-tools', 'reading-exam-player', 'reading-session-timing', 'reading-review', 'reading-practice']) vm.runInContext(fs.readFileSync(require.resolve('../public/' + name), 'utf8'), ctx);
  vm.runInContext('const accountProgressMemory = new Map(); const accountCloudSnapshot = new Map();\n' +
    ['fetchAccountProgress', 'localAccountProgress', 'cacheAccountProgress', 'captureAccountProgress', 'receiveAccountProgress', 'accountSyncPayload', 'queueSync', 'flushSync', 'flushSyncDirect', 'refreshPracticeHistory', 'resumeAccountSync'].map(clientFunction).join('\n'), ctx);
  const click = dataset => host.onclick({ target: { closest: () => ({ dataset, disabled: false, setAttribute() {} }) } });
  return { ctx, host, values, requests, statuses, timers, errors, click, offline(value) { offline = value; } };
}

test('a full browser cache still uploads the latest SWT draft and retains original account history', async () => {
  const store=backend(),browser=device(store),key='pte_student_summaries';
  const original={text:'Original assessed response',timestamp:100,overall_score:79};
  await store.setUserData('student',{history:{1:[original]},summaries:{1:{text:'Old draft',timestamp:100}},scores:{1:{overall_score:79,__timestamp:100}}});
  await browser.ctx.refreshPracticeHistory({force:true});
  const storage=require('../public/practice-storage').create({local:{getItem:k=>browser.values.get(k)||null,setItem(){throw Error('Full');}},session:{getItem(){return null;},setItem(){throw Error('Denied');}}});
  browser.ctx.practiceStorage=storage;
  browser.ctx.LocalStore={get:k=>JSON.parse(storage.getItem(k)||'null'),set:(k,v)=>{try{storage.setItem(k,JSON.stringify(v));return true;}catch{return false;}}};
  assert.equal(browser.ctx.LocalStore.set(key,{1:{text:'Latest exact unsynced draft',timestamp:Date.now()}}),false);
  browser.ctx.queueSync();
  assert.equal(await browser.ctx.flushSync(),true,browser.errors.join('\n'));
  const saved=await store.getUserData('student');
  assert.equal(saved.summaries[1].text,'Latest exact unsynced draft');
  assert.equal(saved.history[1][0].text,original.text);
  assert.equal(saved.scores[1].overall_score,79);
});

test('unchanged cloud refreshes do not rebuild editors, history or dashboard', async () => {
  const store=backend(),browser=device(store);
  await store.setUserData('student',{essays:[{id:'essay',intro:'Saved introduction'}]});
  await browser.ctx.refreshPracticeHistory({force:true});
  let redraws=0;
  for(const name of ['renderList','loadCurrent','renderPreview','updateDashboard','updatePortalResume','renderPracticeHistory','updatePracticeStats'])browser.ctx[name]=()=>redraws++;
  await browser.ctx.refreshPracticeHistory({force:true});
  assert.equal(redraws,0);
  await store.setUserData('student',{summaries:{1:{text:'A newer summary.',timestamp:Date.now()}}});
  let libraryRedraws=0;
  for(const name of ['renderList','loadCurrent','renderPreview'])browser.ctx[name]=()=>libraryRedraws++;
  await browser.ctx.refreshPracticeHistory({force:true});
  assert.equal(libraryRedraws,0);
  assert.equal(browser.ctx.localAccountProgress().summaries[1].text,'A newer summary.');
});

test('library typing checkpoints its edits without reading unrelated practice histories', async () => {
  const store = backend(), browser = device(store);
  browser.ctx.essays = [{ id: 'typed', intro: 'Locally protected paragraph' }];
  const read = browser.ctx.LocalStore.get;
  browser.ctx.LocalStore.get = key => {
    assert(!key.startsWith('ipt_reading_') && !key.endsWith('_history') && !key.endsWith('_scores'), 'Typing scanned unrelated histories');
    return read(key);
  };
  browser.ctx.queueSync();
  assert.equal(JSON.parse(browser.values.get('pte_student_essays'))[0].intro, 'Locally protected paragraph');
  browser.ctx.LocalStore.get = read;
  assert.equal(await browser.ctx.flushSync(), true, browser.errors.join('\n'));
  assert.equal((await store.getUserData('student')).essays[0].intro, 'Locally protected paragraph');
});

test('Opening reading with no current session still downloads and uploads cloud progress', async () => {
  const store = backend(), browser = device(store);
  await browser.ctx.ReadingPractice.open();
  await browser.ctx.practiceRefreshInFlight;
  await store.setUserData('student', { summaries: { 1: { text: 'Draft from another device', timestamp: 20 } } });

  assert.equal(await browser.ctx.refreshPracticeHistory({ force: true }), true);
  assert.equal(browser.ctx.localAccountProgress().summaries[1].text, 'Draft from another device');
  assert.equal(P.unpackReading(browser.ctx.localAccountProgress().readingProgress).session, null);
  assert.deepEqual(browser.statuses.at(-1), ['synced', 'Synced across devices']);

  browser.ctx.userProfile.vocabProgress = { read: { wordA: 30 } };
  browser.ctx.queueSync();
  assert.equal(await browser.ctx.flushSync(), true, browser.errors.join('\n'));
  assert.equal(browser.ctx.LocalStore.get('pte_student_syncPending'), false);
  assert.equal((await store.getUserData('student')).vocabProgress.read.wordA, 30);
  assert.equal(browser.ctx.syncQueued, false);
});

test('Client sync sends a compact progress delta instead of retransmitting Reading passages', async () => {
  const store = backend(), browser = device(store);
  const large = { ...session('large'),
    questions: Array.from({ length: 30 }, (_, i) => ({ ...q, uid: 'q' + i, passage: 'A long passage. '.repeat(200) })),
    answers: {}, times: {} };
  await store.setUserData('student', { readingProgress: P.packReading({ session: large, history: [], drafts: [], practiceResults: {} }) });
  assert.equal(await browser.ctx.refreshPracticeHistory({ force: true }), true);

  const before = P.unpackReading(browser.ctx.localAccountProgress().readingProgress);
  const after = clone(before);
  after.session.answers.q0 = ['answer'];
  after.session.times.q0 = 100;
  const stamped = P.stampReading(after, before, 9000);
  browser.values.set('ipt_reading_v1:student', JSON.stringify(P.packReading(stamped)));

  browser.ctx.queueSync();
  assert.equal(await browser.ctx.flushSync(), true, browser.errors.join('\n'));
  const request = browser.requests.filter(r => r.options.method === 'POST').at(-1);
  assert(request);
  const body = JSON.parse(request.options.body);
  assert.equal(body.readingProgress.version, 3);
  assert(!request.options.body.includes('A long passage'));
  assert(Buffer.byteLength(request.options.body) < 8000);

  const cloud = P.unpackReading((await store.getUserData('student')).readingProgress);
  assert.deepEqual(cloud.session.answers.q0, ['answer']);
});

test('Reading history can refresh without an active session or losing saved results', async () => {
  const store = backend(), browser = device(store);
  const completed = { ...session('finished'), done: true, finishedAt: 5000, answers: { 'test:q1': ['answer'] } };
  browser.values.set('ipt_reading_v1:student', JSON.stringify({ session: null, history: [completed], practiceResults: {} }));
  await browser.ctx.ReadingPractice.open();
  await browser.ctx.syncInFlight;
  await browser.ctx.practiceRefreshInFlight;

  assert.doesNotThrow(() => browser.ctx.ReadingPractice.receiveProgress({ session: null, history: [completed] }, 'student'));
  browser.ctx.queueSync();
  assert.equal(await browser.ctx.flushSync(), true, browser.errors.join('\n'));
  const cloud = P.unpackReading((await store.getUserData('student')).readingProgress);
  assert.equal(cloud.session, null);
  assert.equal(cloud.history.length, 1);
  assert.deepEqual(cloud.history[0].answers['test:q1'], ['answer']);
});

test('Two real client coordinators sync library practice answers, results, SWT, essays and vocabulary', async () => {
  const store = backend(), phone = device(store), laptop = device(store);
  await phone.ctx.ReadingPractice.open();
  const item = bank.practiceLibraries.find(l => l.id === 'dropdown').questions[0];
  await phone.click({ practiceUid: item.uid });
  await phone.click({ action: 'start-question' });
  phone.host.onchange({ target: { dataset: { answer: '0' }, value: item.answers[0] } });
  await phone.click({ action: 'submit' });
  phone.ctx.LocalStore.set('pte_student_summaries', { 1: { text: 'A phone SWT draft', timestamp: 20 } });
  phone.ctx.LocalStore.set('ipt_essay_draft_v1:student', { version: 1, essayText: 'Essay draft from my phone', questionText: 'A question', updatedAt: 20 });
  phone.ctx.essays = [{ id: 'topic', intro: 'Written on my phone' }];
  phone.ctx.userProfile.vocabProgress = { read: { wordA: 20 }, attempts: {} };
  phone.ctx.queueSync(); assert.equal(await phone.ctx.flushSync(), true);
  assert.equal(await laptop.ctx.refreshPracticeHistory({ force: true }), true);
  await laptop.ctx.ReadingPractice.open();
  const saved = P.unpackReading(laptop.ctx.localAccountProgress().readingProgress);
  assert.equal(saved.history.length, 1); assert.equal(saved.session.done, true); assert.equal(saved.practiceResults[item.uid].earned, 1);
  assert.deepEqual(saved.session.answers[item.uid], [item.answers[0]]); assert.match(laptop.host.innerHTML, /Practice feedback/);
  assert.equal(laptop.ctx.localAccountProgress().summaries[1].text, 'A phone SWT draft');
  assert.equal(laptop.ctx.localAccountProgress().essayDraft.essayText, 'Essay draft from my phone');
  assert.equal(laptop.ctx.essays[0].intro, 'Written on my phone'); assert.equal(laptop.ctx.userProfile.vocabProgress.read.wordA, 20);
});

test('Offline progress remains queued, survives reload and merges on reconnect without erasing another device', async () => {
  const store = backend(), phone = device(store), laptop = device(store);
  phone.ctx.userProfile.vocabProgress = { read: { phoneWord: 20 } };
  phone.offline(true); phone.ctx.queueSync(); assert.equal(await phone.ctx.flushSync(), false);
  assert.equal(phone.ctx.LocalStore.get('pte_student_syncPending'), true);
  laptop.ctx.userProfile.vocabProgress = { read: { laptopWord: 30 } }; laptop.ctx.queueSync(); assert.equal(await laptop.ctx.flushSync(), true);
  const reopened = device(store);
  for (const [k, v] of phone.values) reopened.values.set(k, v);
  reopened.ctx.userProfile.vocabProgress = reopened.ctx.localAccountProgress().vocabProgress;
  await reopened.ctx.resumeAccountSync();
  assert.equal(reopened.ctx.LocalStore.get('pte_student_syncPending'), false);
  const cloud = await store.getUserData('student'); assert.equal(cloud.vocabProgress.read.phoneWord, 20); assert.equal(cloud.vocabProgress.read.laptopWord, 30);
});

test('Local-only Reading records migrate on login and stay isolated when the account changes', async () => {
  const store = backend(), browser = device(store);
  browser.values.set('ipt_reading_v1:student', JSON.stringify({ session: session(), history: [], practiceResults: { 'hiw:old': { earned: 6, finishedAt: 2000 } } }));
  await browser.ctx.refreshPracticeHistory({ force: true }); browser.ctx.queueSync(); await browser.ctx.flushSync();
  assert.equal(P.unpackReading((await store.getUserData('student')).readingProgress).practiceResults['hiw:old'].earned, 6);
  browser.ctx.currentUserId = 'other'; browser.ctx.sessionToken = 'other-token'; browser.ctx.essays = []; browser.ctx.userProfile = { vocabProgress: {}, practiceHistory: [], templates: {} };
  await browser.ctx.refreshPracticeHistory({ force: true }); await browser.ctx.ReadingPractice.open();
  assert.equal(browser.ctx.localAccountProgress().readingProgress.session, null); assert.doesNotMatch(browser.host.innerHTML, /Continue session/);
});

test('Reviewed SWT attempts count once after grade and browser sync, without reducing the average', async () => {
  const store = backend();
  const pid = 910108;
  const response = 'The survey measured the extent of independent work.';
  const reviewed = { practice_version:'1.4', practiceStandard:{status:'review',display:null},
    raw_score:8, overall_score:null, item_score_90:null, band:null,
    trait_scores:{content:3,form:1,grammar:2,vocabulary:2} };
  const earlier=await store.saveProgress('student', pid, 'Earlier summary.', {overall_score:79});
  const receipt = await store.saveProgress('student', pid, response, reviewed);
  const expected = {totalAttempts:2,averageScore:79};
  assert.deepEqual(clone(receipt.userStats), expected);
  const saved = await store.getUserData('student');
  assert.equal(saved.scores[pid].__text, 'Earlier summary.');
  assert.equal(saved.scores[pid].__timestamp, earlier.timestamp);
  assert.equal(saved.history[pid][0].text,response);
  assert.equal(saved.history[pid][0].raw_score, 8);
  assert.equal(saved.summaries[pid].score, null);
  assert.equal(saved.history[pid][0].band, null);

  const local = {};
  const ctx = {AccountProgress:P,attempted:new Set(),getPteStorageKey:key=>key,queueSync(){},
    LocalStore:{get:key=>local[key],set:(key,value)=>{local[key]=value;}}};
  const script = fs.readFileSync(require.resolve('../public/index.js'), 'utf8');
  vm.runInNewContext(script.slice(script.indexOf('async function saveAttempt('),script.indexOf('function loadPreviousAnswer(')),ctx);
  const data = {...reviewed,saved:true,saved_at:receipt.timestamp};
  await ctx.saveAttempt(pid,response,data,null);
  await ctx.saveAttempt(pid,response,data,null);
  assert.equal(local.history[pid].length,1);
  assert.equal(local.history[pid][0].timestamp,receipt.timestamp);
  const synced = await store.setUserData('student',clone(local));
  assert.equal(synced.attemptCount,2);
  assert.deepEqual(clone(synced.stats),expected);
  assert.equal((await store.getUserData('student')).history[pid].length,2);
  assert.equal((await store.getUserData('student')).scores[pid].overall_score,79);
  assert.equal((await store.getUserData('other')).history[pid],undefined);

  const draft = {text:'A new draft in progress.',timestamp:new Date(Date.now()+1000).toISOString()};
  await store.setUserData('student',{summaries:{[pid]:draft}});
  await store.saveProgress('student',pid,response,{overall_score:77});
  const retried = await store.getUserData('student');
  assert.deepEqual(clone(retried.summaries[pid]),draft);
  assert.equal(retried.scores[pid].overall_score,77);
  assert.deepEqual(clone(retried.stats),{totalAttempts:3,averageScore:78});
});

test('SWT recovery uses submission order and protects a still-newer draft across devices', () => {
  const {record}=require('../swt-practice-history');
  const user={}, earlier='2026-01-01T01:00:00.000Z', later='2026-01-01T02:00:00.000Z';
  const answer={assessmentId:'later',assessmentSubmittedAt:later,overall_score:79};
  record(user,1,'Recent submission',answer);
  const draft={text:'Newest draft',timestamp:'2026-01-01T03:00:00.000Z'};
  user.summaries[1]=draft;
  const browser=clone(user);
  const delayed={assessmentId:'earlier',assessmentSubmittedAt:earlier,overall_score:45};
  assert.equal(record(user,1,'Delayed submission',delayed),earlier);
  record(user,1,'Delayed submission',delayed);
  const legacy={...user.history[1][1]};
  delete legacy.assessmentId;
  browser.history[1].push(legacy);
  browser.scores[1]={...delayed,__timestamp:'2026-01-01T05:00:00.000Z',__text:'Delayed submission'};
  for(const saved of [user,P.mergeSwt(user,browser),P.mergeSwt(browser,user)]) {
    assert.deepEqual(saved.history[1].map(row=>row.assessmentId),['later','earlier']);
    assert.equal(saved.scores[1].overall_score,79);
    assert.deepEqual(saved.summaries[1],draft);
  }
  assert.deepEqual(user.stats,{totalAttempts:2,averageScore:62});
});

test('Repeated reviews and provisional results keep ten confirmed attempts and the latest review', () => {
  const {record,stats}=require('../swt-practice-history');
  const user={};
  const add=(i,data)=>record(user,1,'Response '+i,{...data,assessmentSubmittedAt:new Date(i*1000).toISOString(),assessmentId:'id'+i});
  for(let i=0;i<10;i++) add(i,{overall_score:i*10});
  const confirmed=clone(user);
  for(let i=10;i<22;i++) add(i,{practiceStandard:{status:'review'},overall_score:null});
  for(let i=22;i<38;i++) add(i,{score_provisional:true,overall_score:5});
  const outdated=clone(user);
  outdated.scores[1]={__text:'Bad fallback',__timestamp:new Date(50000).toISOString(),ai_feedback_degraded:true,overall_score:88};
  for(const saved of [user,P.mergeSwt(confirmed,outdated),P.mergeSwt(outdated,confirmed)]) {
    assert.equal(saved.history[1].length,11);
    assert.equal(saved.history[1][0].assessmentId,'id21');
    assert.equal(saved.scores[1].__text,'Response 9');
    assert.equal(stats(saved.history).averageScore,confirmed.stats.averageScore);
    assert.deepEqual(saved.history[1].slice(1),confirmed.history[1]);
  }
  add(40,{overall_score:0});
  assert.equal(user.scores[1].overall_score,0);
  assert.equal(user.scores[1].__text,'Response 40');
  assert.equal(user.history[1].length,11);
  assert.equal(user.history[1].some(a=>a.assessmentId==='id0'),false);
});

test('Synchronization prefers confirmed feedback over a stale review for the same assessment',()=>{
  const result={assessmentId:'job1',text:'Answer',timestamp:'2026-01-01T01:00:00Z',overall_score:79};
  const stale={...result,overall_score:null,practiceStandard:{status:'review'},timestamp:'2026-01-01T02:00:00Z'};
  const old={history:{1:[stale]},scores:{1:{...stale,__text:stale.text,__timestamp:stale.timestamp}}};
  const current={history:{1:[result]}};
  for(const profile of [P.mergeSwt(old,current),P.mergeSwt(current,old)]) {
    assert.equal(profile.scores[1].overall_score,79);
    assert.deepEqual(profile.history[1],[result]);
  }
});
