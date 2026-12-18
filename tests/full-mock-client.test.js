'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createHash } = require('node:crypto');
const express = require('express');
const { parseHTML } = require('linkedom');
const { IDBFactory } = require('fake-indexeddb');
const { loadPaper, questionForPlayer } = require('../full-mock/paper');
const session = require('../full-mock/session');
const { installFullMock } = require('../full-mock/api');
const { createController, createPendingStore, renderQuestion } = require('../public/full-mock-client');
const paper = loadPaper();
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(check,timeoutMs=30000) { const deadline = Date.now() + timeoutMs; do { if (await check()) return; await settle(); } while (Date.now() < deadline); assert.fail('Timed out waiting for the player'); }
const storage = () => { const values = new Map(); return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }; };

// A real DOM, IndexedDB transactions and authenticated HTTP routes; only browser
// hardware and scheduling are substituted. Hardware/mobile QA remains Phase 6.
async function fixture(t, type = 'intro', sectionTransitions = false,selectedPaper=paper) {
  const paper=selectedPaper,listening=paper.module==='listening';
  if(listening&&type==='intro')type='rs';
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'full-mock-client-')), app = express(); app.use(express.json());
  let now = 1000000, owner = 'alice', offline = false, closing = false, interceptor, deferStop = false, metadataReady = true;
  const service = installFullMock(app, { directory,...(listening?{variant:'listening',paper,papers:[paper],legacyAttempts:async()=>[{id:'legacy-id',title:'Earlier Listening',questionCount:15,status:'active'}]}:{}), verifyToken: token => ['alice', 'bob'].includes(token) ? token : null,
    getAccount: async () => ({ role: 'admin' }), now: () => now, sectionTransitions });
  const id = randomUUID();
  await service.store.create('alice', id, paper, (key, at) => session.create(key, paper, at, { preview: true, sectionTransitions }), now);
  if (type !== 'intro') await service.store.update('alice', id, state => { while (session.item(paper, state.index).question.type !== type) session.next(state, paper, { itemToken: state.current.token, skip: true }, now); return state; });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const { document } = parseHTML('<html><body><section id="fullMockPane"></section></body></html>');
  const intervals = new Map(), timeouts = new Map(), recorders = [], tracks = [], audio = [], requests = [], flights = new Set();
  let timerId = 0;
  class Recorder {
    static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
    constructor(stream, options) { this.stream = stream; this.mimeType = options?.mimeType || 'audio/webm'; this.state = 'inactive'; recorders.push(this); }
    start() { this.state = 'recording'; }
    emit(size = 100) { this.ondataavailable?.({ data: new Blob([Buffer.alloc(size, 1)], { type: this.mimeType }) }); }
    deliver(size = 100) { this.emit(size); this.onstop?.(); }
    stop() { this.state = 'inactive'; if (!deferStop) queueMicrotask(() => this.deliver()); }
  }
  class Audio {
    constructor() { this.readyState = metadataReady ? 1 : 0; this.currentTime = 0; this.plays = []; audio.push(this); }
    async play() { this.plays.push({ src: this.src, time: this.currentTime }); }
    pause() {} load() {} removeAttribute() { this.src = ''; }
  }
  class AudioContext {
    async resume() {} async close() {}
    createAnalyser() { return { fftSize: 512, getByteTimeDomainData: values => values.fill(140) }; }
    createMediaStreamSource() { return { connect() {} }; }
    createOscillator() { return { frequency: {}, connect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: {}, connect() {} }; }
  }
  const env = { document, indexedDB: new IDBFactory(), sessionStorage: storage(), localStorage: storage(), crypto: { randomUUID }, Blob, URL,
    MediaRecorder: Recorder, Audio, AudioContext, performance: { now: () => now }, confirm: () => true,
    navigator: { mediaDevices: { getUserMedia: async () => { const track = { readyState: 'live', stop() { this.readyState = 'ended'; } }; tracks.push(track); return { getTracks: () => [track], getAudioTracks: () => [track] }; } } },
    setInterval: fn => { const key = ++timerId; intervals.set(key, fn); return key; }, clearInterval: key => intervals.delete(key),
    setTimeout: (fn, delay) => { const key = ++timerId; timeouts.set(key, { fn, at: now + delay }); return key; }, clearTimeout: key => timeouts.delete(key),
    addEventListener() {}, PortalExamMode: { set() {}, prepare:async () => true },
    fetch: async (route, init = {}) => {
      requests.push({ route, init, owner }); if (offline || closing) throw Error('Offline');
      const send = async () => { const task = fetch(base + route, init); flights.add(task); try { return await task; } finally { flights.delete(task); } };
      return interceptor ? interceptor(route, init, send) : send();
    } };
  // Exercise the shared prep contract independently of its DOM rendering.
  env.IPTPrep = { mount(host, options) {
    host.append(options.micElement);
    env.preparation = options;
    return () => host.replaceChildren();
  }};
  env.sessionStorage.setItem('pte_session_token', owner);
  const pending = createPendingStore(env,listening?'listening':'full'), client = createController(env, { pending, getUserId: () => owner,...(listening?{kind:'listening'}:{}) });
  t.after(async () => { closing = true; client.reset(); await Promise.allSettled([...flights]); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 10 }); });
  const click = async selector => { const target = document.querySelector(selector); assert(target, 'Missing ' + selector); await document.getElementById('fullMockPane').onclick({ target }); };
  async function step(ms) { now += ms; for (const fn of [...intervals.values()]) fn(); for (const [key, value] of [...timeouts]) if (value.at <= now) { timeouts.delete(key); value.fn(); } await settle(); }
  async function resume() { await client.open({ attemptId: id }); await click('[data-fm="resume"]'); }
  return { id, env, document, client, pending, click, step, resume, recorders, tracks, audio, requests, service,
    playSample: () => { const sample = document.querySelector('#fm-sample audio'); assert(sample); sample.onplay(); sample.onended(); },
    state: async () => (await service.store.get('alice', id)).state,
    input: text => { const target = document.getElementById('fm-text'); target.value = text; document.getElementById('fullMockPane').oninput({ target }); },
    offline: value => { offline = value; }, intercept: value => { interceptor = value; }, defer: value => { deferStop = value; },
    metadata: value => { metadataReady = value; }, account: value => { owner = value; env.sessionStorage.setItem('pte_session_token', value); }, now: () => now };
}
test('Full Mock Pause retains a typed answer and resumes the same question after a long break',async t=>{
  const h=await fixture(t,'swt');await h.resume();h.input('A saved summary of the passage.');
  const before=await h.state(),token=before.current.token,index=before.index,endsAt=before.current.endsAt;
  await h.click('[data-fm="pause"]');const paused=await h.state();
  assert(paused.pause);assert.equal(paused.responses[index].draft[0],'A saved summary of the passage.');
  await h.step(3600000);assert.equal((await h.state()).index,index);
  await h.click('[data-fm="unpause"]');const resumed=await h.state();
  assert.equal(resumed.pause,undefined);assert.equal(resumed.current.token,token);
  assert.equal(resumed.current.endsAt,endsAt+3600000);
  assert.equal(h.document.getElementById('fm-text').value,'A saved summary of the passage.');
});
test('Full Mock blocks Pause during recording with an upload in flight',async t=>{
  const h=await fixture(t);await h.resume();
  await until(async()=> (await h.state()).responses[0].segments.length===1);
  const {token,responseAt}=(await h.state()).current;
  await h.step(responseAt-h.now());
  const recording=h.recorders.find(r=>r.state==='recording');assert(recording);
  let releaseUpload;
  h.intercept(async (_route,init,send)=>{
    if(init.method==='PUT'&&!releaseUpload)await new Promise(resolve=>{releaseUpload=resolve;});
    return send();
  });
  recording.emit();
  try {
    await until(()=>{if(!releaseUpload)void h.client.flush();return !!releaseUpload;});
    await h.click('[data-fm="pause"]');
    assert.equal(recording.state,'recording');
    const state=await h.state();
    assert(!state.pause);
    assert.equal(state.current.token,token);
    assert.equal(state.responses[0].segments.length,1);
  } finally { releaseUpload?.(); }
});

test('All 22 task forms render usable controls from the redacted player projection', () => {
  const seen = new Set();
  for (const candidate of paper.questions) {
    const q = questionForPlayer(candidate); if (seen.has(q.type)) continue; seen.add(q.type);
    const { document } = parseHTML('<div id="question">' + renderQuestion(q) + '</div>');
    assert(document.querySelector('input,textarea,select,button,meter'), q.type);
    assert.equal(document.querySelector('script'), null);
    assert.equal(q.answers, undefined); assert.equal(q.transcript, undefined); assert.equal(q.sample, undefined);
    if (q.type === 'reorder') assert.equal(document.querySelectorAll('[data-fm="down"]').length, q.items.length);
    if (q.type === 'lfi') assert(document.querySelector('[data-fm-answer]'));
    if (q.type === 'di') assert.equal(document.querySelector('img').getAttribute('width'), '730');
  }
  assert.equal(seen.size, 22);
  const { document } = parseHTML(renderQuestion({ type: 'swt', text: '<img src=x onerror=bad()>' }, ['</textarea><script>bad()</script>']));
  assert.equal(document.querySelector('script,img'), null);
});

test('Equipment check requires a recorded local sample and sound confirmation before starting', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  assert(!f.env.preparation.isVerified());
  const { intro, sections } = f.env.preparation;
  assert.equal(intro, true);
  assert.deepEqual(sections.map(s => Object.values(s.items).reduce((n, count) => n + count, 0)), [32, 3, 15, 15]);
  assert.equal(sections[2].seconds, paper.clockPolicy.readingSeconds);
  assert.equal(sections[3].seconds, paper.clockPolicy.sstSeconds + paper.clockPolicy.listeningAfterSstSeconds);
  assert.equal(await f.env.preparation.onStart(), false);
  assert.equal(f.requests.filter(r => r.init.method === 'POST').length, 0);
  await f.click('[data-fm="sample"]'); await f.step(9999); assert.equal(f.recorders[0].state, 'recording'); assert.equal(f.document.querySelector('#fm-sample audio'), null); await f.step(1); await until(() => f.document.querySelector('#fm-sample audio'));
  assert(f.document.getElementById('fm-heard').disabled);
  const sample = f.document.querySelector('#fm-sample audio'); sample.onplay();
  assert(f.document.getElementById('fm-heard').disabled, 'Confirmation waits for the complete sample playback');
  sample.onended();
  const target = f.document.getElementById('fm-heard'); target.checked = true; f.document.getElementById('fullMockPane').onchange({ target });
  assert(f.env.preparation.isVerified());
  await f.env.preparation.onStart(); assert.match(f.document.querySelector('.fm-exam-header').textContent, /Not scored/);
  assert.equal(f.requests.filter(row => /\/attempts$/.test(row.route) && row.init.method === 'POST').length, 1);
  assert.equal(f.requests.filter(row => row.init.method === 'PUT').length, 0, 'Equipment sample must stay local');
});
test('Choosing Mock 3 preserves other papers and rejects an old server returning Mock 2',async t=>{
  const f=await fixture(t),second=require('../full-mock/paper').loadPaper('full-mock-2'),savedId=randomUUID();
  const saved=await f.service.store.create('alice',savedId,second,(id,at)=>session.create(id,second,at,{preview:true}),f.now());
  f.env.sessionStorage.setItem('alice:full-mock:starting',savedId);
  f.env.sessionStorage.setItem('alice:full-mock:starting:full-mock-2',savedId);
  await f.client.open();await f.click('[data-fm="setup"][data-paper="full-mock-3"]');
  assert.match(f.env.preparation.title,/Full Mock 3/);
  await f.click('[data-fm="sample"]');await f.step(10000);await until(()=>f.document.querySelector('#fm-sample audio'));f.playSample();
  const heard=f.document.getElementById('fm-heard');heard.checked=true;f.document.getElementById('fullMockPane').onchange({target:heard});
  f.intercept((route,init,send)=>route==='/api/full-mocks/attempts'&&init.method==='POST'?new Response(JSON.stringify({id:savedId,paperId:second.id}),{headers:{'content-type':'application/json'}}):send());
  await f.env.preparation.onStart();assert.match(f.document.getElementById('fm-notice').textContent,/different mock/);
  assert(!f.requests.some(r=>r.route==='/api/full-mocks/attempts/'+savedId+'/claim'));
  f.intercept(null);await f.env.preparation.onStart();
  const selected=(await f.service.store.list('alice')).find(s=>s.paperId==='full-mock-3');assert(selected);assert.notEqual(selected.id,savedId);
  const starts=f.requests.filter(r=>r.route==='/api/full-mocks/attempts'&&r.init.method==='POST').map(r=>JSON.parse(r.init.body));
  assert.equal(starts[0].id,starts[1].id);assert.notEqual(starts[0].id,savedId);assert(starts.every(r=>r.paperId==='full-mock-3'));
  assert.deepEqual(await f.service.store.get('alice',savedId),saved);
});
test('Fullscreen is requested before an attempt starts, and cancelling it keeps the start button available', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  await f.click('[data-fm="sample"]'); await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio'));
  f.playSample();
  const target=f.document.getElementById('fm-heard');target.checked=true;f.document.getElementById('fullMockPane').onchange({target});
  let calls=0;f.env.PortalExamMode.prepare=async (owner,pane,options)=>{calls++;assert.equal(owner,'full-mock');assert.equal(options.immediate,true);assert.equal(f.requests.filter(r=>r.route==='/api/full-mocks/attempts'&&r.init.method==='POST').length,0);return false;};
  await f.env.preparation.onStart();assert.equal(calls,1);assert.equal(!f.env.preparation.isVerified(),false);
  assert.equal(f.requests.filter(r=>r.route==='/api/full-mocks/attempts'&&r.init.method==='POST').length,0);
});
test('Rerecording resets playback confirmation and requires sound in the new headset sample', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  await f.click('[data-fm="sample"]'); await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio')); f.playSample();
  const target = f.document.getElementById('fm-heard'); target.checked = true; f.document.getElementById('fullMockPane').onchange({ target });
  assert(f.env.preparation.isVerified());
  f.env.AudioContext.prototype.createAnalyser = () => ({ fftSize:512, getByteTimeDomainData: values => values.fill(128) });
  // The existing analyser belongs to the first microphone connection. Reconnect
  // to a silent device to ensure old microphone evidence cannot approve it.
  f.tracks[0].readyState = 'ended';
  await f.click('[data-fm="sample"]');
  assert.equal(target.checked, false); assert(target.disabled); assert(!f.env.preparation.isVerified());
  await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio')); f.playSample();
  target.checked = true; f.document.getElementById('fullMockPane').onchange({ target });
  assert(!f.env.preparation.isVerified());
  assert.match(f.document.getElementById('fm-notice').textContent, /No clear sound/);
  await f.env.preparation.onStart();
  assert.equal(f.requests.filter(r => r.route === '/api/full-mocks/attempts' && r.init.method === 'POST').length, 0);
});
test('A headset recording permission error can retry without starting the full mock', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  const access = f.env.navigator.mediaDevices.getUserMedia;
  f.env.navigator.mediaDevices.getUserMedia = async () => { throw Error('Microphone permission denied.'); };
  await f.click('[data-fm="sample"]'); assert.match(f.document.getElementById('fm-notice').textContent, /permission denied/);
  assert.equal(f.document.getElementById('fm-sample-button').disabled, false);
  assert(!f.env.preparation.isVerified());
  f.env.navigator.mediaDevices.getUserMedia = access;
  await f.click('[data-fm="sample"]'); await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio')); f.playSample();
  assert.equal(f.document.getElementById('fm-heard').disabled, false);
  assert.equal(f.requests.filter(r => r.init.method === 'PUT' || r.route === '/api/full-mocks/attempts' && r.init.method === 'POST').length, 0);
});
test('A failed headset sample playback cannot approve the equipment check', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  await f.click('[data-fm="sample"]'); await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio'));
  const playback = f.document.querySelector('#fm-sample audio'); playback.onplay(); playback.onerror();
  assert(f.document.getElementById('fm-heard').disabled); assert(!f.env.preparation.isVerified());
  assert.match(f.document.getElementById('fm-notice').textContent, /could not play/);
  await f.click('[data-fm="sample"]'); await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio')); f.playSample();
  assert.equal(f.document.getElementById('fm-heard').disabled, false);
});
test('Back cancels a headset recording, releases the microphone and ignores late sample events', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  f.defer(true); await f.click('[data-fm="sample"]'); const sample = f.recorders[0];
  await f.env.preparation.onCancel(); sample.deliver(); await settle();
  assert.equal(sample.state, 'inactive'); assert.equal(f.tracks[0].readyState, 'ended');
  assert.equal(f.document.querySelector('#fm-sample audio'), null); assert(f.document.querySelector('[data-fm="setup"]'));
  assert.equal(f.requests.filter(r => r.route === '/api/full-mocks/attempts' && r.init.method === 'POST').length, 0);
});
test('Changing headset confirmation during a pending start cannot create duplicate attempts', async t => {
  const f = await fixture(t); await f.client.open(); await f.click('[data-fm="setup"]');
  await f.click('[data-fm="sample"]'); await f.step(10000); await until(() => f.document.querySelector('#fm-sample audio')); f.playSample();
  const target = f.document.getElementById('fm-heard'); target.checked = true; f.document.getElementById('fullMockPane').onchange({ target });
  let release, starts = 0;
  f.env.PortalExamMode.prepare = async () => { starts++; return new Promise(resolve => { release = () => resolve(false); }); };
  const starting = f.env.preparation.onStart(); await until(() => release);
  assert(target.disabled); assert(f.document.getElementById('fm-sample-button').disabled);
  target.checked = true; f.document.getElementById('fullMockPane').onchange({ target });
  await f.env.preparation.onStart(); assert.equal(starts, 1);
  release(); await starting;
  assert(f.env.preparation.isVerified());
  assert.equal(f.requests.filter(r => r.route === '/api/full-mocks/attempts' && r.init.method === 'POST').length, 0);
});
test('The full mock displays the prompt lead-in and the task preparation countdown separately from the start tone', async t => {
  const f = await fixture(t, 'rl'); await f.resume();
  const initial = await f.state();
  assert.match(f.document.getElementById('fm-audio-status').textContent, /Audio begins in 0:03/);
  assert.match(f.document.getElementById('fm-record-status').textContent, /Audio begins in 0:03/);
  await f.step(initial.current.promptEndsAt - f.now());
  assert.equal(f.document.getElementById('fm-record-status').textContent, 'Preparation time: 0:10');
  assert.equal(f.document.getElementById('fm-time').textContent, '0:10');
  assert.equal(f.recorders.some(r => r.state === 'recording'), false);
  await f.step(9000); assert.equal(f.document.getElementById('fm-record-status').textContent, 'Preparation time: 0:01');
  assert.equal(f.recorders.some(r => r.state === 'recording'), false);
  await f.step(1000); assert.equal(f.document.getElementById('fm-record-status').textContent, 'Get ready');
  await f.step(300); assert.equal(f.document.getElementById('fm-record-status').textContent, 'Recording');
});
test('Next and Skip advance directly without confirmation, and double clicks cannot skip a question', async t => {
  const f=await fixture(t);f.env.confirm=()=>{throw Error('Unexpected confirmation');};await f.resume();
  await f.step((await f.state()).current.responseAt-f.now());
  let release;f.intercept(async(route,init,send)=>{if(route.endsWith('/next')&&!release){await new Promise(resolve=>{release=resolve;});}return send();});
  const moving=f.click('[data-fm="next"]');await until(()=>release);await f.click('[data-fm="next"]');
  assert.equal(f.requests.filter(r=>r.route.endsWith('/next')).length,1);release();await moving;
  assert.equal((await f.state()).index,1);assert(!/preview/i.test(f.document.querySelector('.fm-exam-header').textContent));
  await f.click('[data-fm="skip"]');assert.equal((await f.state()).index,2);
});
test('The final Next submits the full mock without a confirmation popup', async t => {
  const f=await fixture(t,'wfd');await f.service.store.update('alice',f.id,state=>{while(state.index<65)session.next(state,paper,{itemToken:state.current.token,skip:true},f.now());return state;});
  f.env.confirm=()=>{throw Error('Unexpected confirmation');};await f.resume();f.input('A saved final response.');await settle();
  await f.click('[data-fm="next"]');assert.equal((await f.state()).status,'submitted');
  assert.deepEqual((await f.state()).responses[65].answer,['A saved final response.']);
});
test('Fullscreen interruption before recording preserves its prepared segment without creating an empty replacement', async t => {
  const f=await fixture(t);let locked=false,options;
  f.env.PortalExamMode.isLocked=()=>locked;
  f.env.PortalExamMode.set=(owner,enabled,pane,value)=>{if(enabled&&value)options=value;};
  await f.resume();await until(async()=>(await f.state()).responses[0].segments.length===1);await settle();
  const original=(await f.state()).responses[0].segments[0].id;
  locked=true;options.onLock();await f.step(100);locked=false;options.onResume();await f.step(100);
  await f.step((await f.state()).current.responseAt-f.now());await until(()=>f.recorders.some(r=>r.state==='recording'));
  const segments=(await f.state()).responses[0].segments;assert.equal(segments.length,1);assert.equal(segments[0].id,original);
});

test('Typing offline survives refresh and Next seals the newest revision even with an older save in flight', async t => {
  const f = await fixture(t, 'swt'); await f.resume();
  const queuedDraft = async () => (await f.pending.list('alice:')).find(row => row.value.kind === 'draft')?.value.answer[0];
  f.offline(true); f.input('Recovered from this device.');
  await until(async () => await queuedDraft() === 'Recovered from this device.');
  f.client.reset(); f.offline(false); await f.resume();
  await until(() => f.document.getElementById('fm-text').value === 'Recovered from this device.');
  // Resume starts an asynchronous upload. Let it drain before blocking the next revision.
  await f.client.flush();
  await until(async () => await queuedDraft() === undefined);
  let release, oldDone = false;
  f.intercept(async (route, init, send) => {
    if (route.endsWith('/draft') && JSON.parse(init.body).answer[0] === 'An intermediate answer.' && !release) {
      await new Promise(resolve => { release = resolve; });
      const reply = await send(); oldDone = true; return reply;
    }
    return send();
  });
  f.input('An intermediate answer.');
  await until(async () => await queuedDraft() === 'An intermediate answer.');
  const sending = f.client.flush();
  await until(() => release);
  try {
    f.input('The exact final answer.');
    await until(async () => await queuedDraft() === 'The exact final answer.');
    await f.click('[data-fm="next"]');
  } finally { release(); }
  await sending; await until(() => oldDone);
  const state = await f.state(), response = state.responses.find(row => row.type === 'swt');
  assert.deepEqual(response.answer, ['The exact final answer.']); assert(response.sealed);
});

test('Next advances while queued recording uploads are stalled, then saves every original chunk', async t => {
  const f = await fixture(t); await f.resume();
  await until(async () => (await f.state()).responses[0].segments.length === 1);
  await f.step((await f.state()).current.responseAt - f.now());
  const recording = f.recorders.find(row => row.state === 'recording'); assert(recording);
  f.offline(true); recording.emit(600 * 1024); recording.stop();
  await until(async () => (await f.pending.list('alice:')).some(row => row.value.kind === 'finish'));
  await f.client.flush(); await settle();
  let release, blocked = false;
  f.intercept(async (route, init, send) => {
    if (init.method === 'PUT' && !blocked) { blocked = true; await new Promise(resolve => { release = resolve; }); }
    return send();
  });
  f.offline(false); const moving = f.click('[data-fm="next"]');
  try {
    await until(() => release);
    await until(async () => (await f.state()).index === 1);
    await moving;
    assert((await f.pending.list('alice:')).some(row => row.value.kind === 'chunk'));
    assert.equal((await f.state()).responses[0].status, 'media-pending');
  } finally { release?.(); }
  await moving;
  await until(async () => { await f.client.flush(); const token = (await f.state()).responses[0].token; return (await f.pending.list('alice:')).every(row => row.value.itemToken !== token); });
  const response = (await f.state()).responses[0];
  assert.equal(response.segments[0].chunkCount, 4); assert(response.segments[0].finished);
  assert.equal(response.status, 'saved');
});

test('Delayed recorder callbacks stay with the original owner and split large final blobs into bounded chunks', async t => {
  const f = await fixture(t); await f.resume(); await until(async () => (await f.state()).responses[0].segments.length === 1);
  await f.step((await f.state()).current.responseAt - f.now()); const recording = f.recorders.find(row => row.state === 'recording'); assert(recording);
  f.offline(true); f.defer(true); f.client.reset(); f.account('bob'); f.offline(false); await f.client.open();
  recording.deliver(600 * 1024);
  await until(async () => (await f.pending.list('alice:')).filter(row => row.value.kind === 'chunk').length === 3);
  assert.equal((await f.pending.list('bob:')).length, 0);
  await f.client.flush();
  assert.equal(f.requests.filter(row => row.owner === 'bob' && row.init.method === 'PUT').length, 0);
  f.client.reset(); f.account('alice'); await f.client.open(); await f.client.flush();
  await until(async () => (await f.pending.list('alice:')).length === 0);
  const segment = (await f.state()).responses[0].segments[0]; assert.equal(segment.chunkCount, 3); assert(segment.finished);
  assert(f.requests.filter(row => row.init.method === 'PUT').every(row => row.init.body.size <= 256 * 1024));
});

test('An offline first recording uploads as review evidence after its original deadline without resetting the timer', async t => {
  const f = await fixture(t); f.offline(false); await f.resume(); await until(async () => (await f.state()).responses[0].segments.length);
  const initial = await f.state(); f.offline(true);
  await f.step(initial.current.responseAt - f.now());
  const recorder = f.recorders.find(row => row.state === 'recording'); recorder.emit(); await settle();
  await f.step(initial.current.endsAt - f.now() + 1); await settle();
  f.offline(false); await f.client.flush();
  await until(async () => (await f.pending.list('alice:')).length === 0);
  const state = await f.state(); assert.equal(state.index, 1); assert.equal(state.current.enteredAt, initial.current.endsAt);
  assert(state.responses[0].segments[0].finished); assert.equal(state.responses[0].answer, null); assert.equal(state.responses[0].status, 'needs-review');
});

test('Next saves the displayed reorder arrangement even when no paragraph has moved', async t => {
  const f = await fixture(t, 'reorder'); await f.resume();
  const before = await f.state(), expected = [...f.document.querySelectorAll('[data-fm-box]')].map(node => node.dataset.fmBox);
  assert(expected.length > 1); assert.deepEqual(before.responses[before.index].draft, []);
  await f.click('[data-fm="next"]');
  const saved = await f.state();
  assert.equal(saved.index, before.index + 1);
  assert.deepEqual(saved.responses[before.index].answer, expected);
  assert.equal(saved.responses[before.index].sealed, true);
});

for (const action of ['end', 'expire']) test('Untouched reorder stays unanswered when the student does not press Next: ' + action, async t => {
  const f = await fixture(t, 'reorder'); await f.resume(); const before = await f.state();
  if (action === 'end') await f.click('[data-fm="end"]');
  else { await f.step(before.current.endsAt - f.now() + 1); await until(async () => (await f.state()).index !== before.index); }
  assert.deepEqual((await f.state()).responses[before.index].answer, []);
});

test('Storage quota failure keeps in-memory drafts available until the server acknowledges them', async t => {
  const f = await fixture(t, 'swt'); await f.resume(); const put = f.pending.put;
  f.pending.put = async () => { throw Error('Quota exceeded'); }; f.offline(true); f.input('Survives a full device.'); await settle();
  assert.match(f.document.getElementById('fm-notice').textContent, /Keep this tab open/);
  f.offline(false); await f.client.flush(); await f.click('[data-fm="next"]');
  assert.deepEqual((await f.state()).responses.find(row => row.type === 'swt').answer, ['Survives a full device.']); f.pending.put = put;
});

test('Slow prompt metadata seeks the current server offset, and expired playback cannot restart', async t => {
  const f = await fixture(t, 'asq'); await f.resume();
  await until(() => f.audio[0]?.src?.startsWith('blob:'));
  f.audio[0].readyState = 0;
  const initial = await f.state(); await f.step(initial.current.promptAt - f.now());
  await until(() => typeof f.audio[0].onloadedmetadata === 'function');
  await f.step(1000); f.audio[0].onloadedmetadata(); await settle();
  const plays = f.audio[0].plays.filter(row => row.time > 0); assert.equal(plays.length, 1); assert(plays[0].time >= 1);
  await f.step(initial.current.promptEndsAt - f.now() + 1); const before = f.audio[0].plays.length;
  await f.click('[data-fm="audio"]'); assert.equal(f.audio[0].plays.length, before);
});

test('A microphone interruption exposes a user-gesture reconnect and records into a separate segment', async t => {
  const f = await fixture(t); await f.resume(); await until(async () => (await f.state()).responses[0].segments.length);
  await f.step((await f.state()).current.responseAt - f.now());
  const first = f.recorders.find(row => row.state === 'recording'); first.emit(); await settle();
  const track = f.tracks[0]; track.readyState = 'ended'; track.onended();
  assert.equal(f.document.getElementById('fm-mic-resume').hidden, false);
  await f.step(200);
  assert.equal(f.document.getElementById('fm-record-status').textContent,'Reconnect your microphone');
  assert.equal(f.recorders.filter(r=>r.state==='recording').length,0);
  await f.click('[data-fm="mic"]'); await f.step(100); await f.step(100);
  await until(async () => { await f.client.flush(); return (await f.state()).responses[0].segments.length === 2; });
  await f.step(100); assert.equal(f.tracks.length, 2); assert(f.recorders.some(row => row !== first && row.state === 'recording'));
});

test('Skipping during preparation leaves no abandoned recording or permanently blocked save queue', async t => {
  const f = await fixture(t); await f.resume(); await f.click('[data-fm="skip"]');
  const token = (await f.state()).responses[0].token;
  await until(async () => { await f.client.flush(); return (await f.pending.list('alice:')).every(row => row.value.itemToken !== token); });
  const first = (await f.state()).responses[0]; assert.equal(first.reason, 'skipped'); assert.equal(first.status, 'unanswered');
});

test('A replaced page stops recording, retains its queued audio and leaves the original deadline intact', async t => {
  const f = await fixture(t); await f.resume(); await until(async () => (await f.state()).responses[0].segments.length);
  const initial = await f.state(); await f.step(initial.current.responseAt - f.now());
  assert(f.recorders.some(row => row.state === 'recording'));
  const key = 'alice:full-mock:' + f.id + ':control', previous = JSON.parse(f.env.sessionStorage.getItem(key));
  const response = await f.env.fetch('/api/full-mocks/attempts/' + f.id + '/claim', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': 'alice' },
    body: JSON.stringify({ pageId: randomUUID(), controlToken: randomUUID(), recoveryToken: randomUUID(), previousRecoveryToken: previous.recoveryToken }) });
  assert.equal(response.status, 200); await f.step(100);
  await until(() => /connection was replaced/.test(f.document.getElementById('fullMockPane').textContent));
  assert(f.recorders.every(row => row.state !== 'recording')); assert.equal((await f.state()).current.endsAt, initial.current.endsAt);
});

test('A lost claim acknowledgement can reconnect immediately using its persisted recovery secret', async t => {
  const f = await fixture(t); let lost = false;
  f.intercept(async (route, init, send) => { const reply = await send(); if (route.endsWith('/claim') && !lost) { lost = true; await reply.json(); throw Error('Lost reply'); } return reply; });
  const deadline = (await f.state()).current.endsAt; await f.resume();
  assert.match(f.document.getElementById('fm-notice').textContent, /Connection interrupted/);
  await f.click('[data-fm="resume"]');
  assert(f.document.querySelector('.fm-exam-header')); assert.equal((await f.state()).current.endsAt, deadline);
});

test('Delayed heartbeat acknowledgements cannot rewind the visible exam countdown', async t => {
  const f = await fixture(t, 'swt'); await f.resume(); let release, blocked = false, done = false;
  f.intercept(async (route, init, send) => {
    if (route.endsWith('/pulse') && !blocked) {
      blocked = true; const reply = await send(), data = await reply.json();
      await new Promise(resolve => { release = resolve; }); done = true;
      return new Response(JSON.stringify(data), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
    }
    return send();
  });
  await f.step(1000); await until(() => release); await f.step(10000);
  const before = f.document.getElementById('fm-time').textContent;
  release(); await until(() => done); await settle(); await f.step(0);
  assert.equal(f.document.getElementById('fm-time').textContent, before);
});

for (const action of ['skip','end']) test('Ticks during in-flight ' + action + ' cannot create another recording for the sealed question', async t => {
  const f = await fixture(t); await f.resume(); await until(async () => (await f.state()).responses[0].segments.length === 1);
  const original = (await f.state()).responses[0]; let release, held = false;
  f.intercept(async (route, init, send) => {
    if (route.endsWith(action === 'end' ? '/end' : '/next') && !held) { held = true; const reply = await send(); await new Promise(resolve => { release = resolve; }); return reply; }
    return send();
  });
  assert.equal(f.document.querySelector('.fm-exam-footer [data-fm="end"]'), null);
  const moving = f.click('[data-fm="' + action + '"]'); await until(() => release); await f.step(500); release(); await moving;
  await f.step(100); await f.client.flush();
  const declarations = f.requests.filter(row => row.route.endsWith('/segments')).map(row => JSON.parse(row.init.body)).filter(row => row.itemToken === original.token);
  assert(declarations.length); assert(declarations.every(row => row.segmentId === original.permit.id), 'A navigation tick created an undeclared late segment');
  assert.equal((await f.state()).index, action === 'end' ? 66 : 1);
  await until(async () => { await f.client.flush(); return (await f.pending.list('alice:')).filter(row => row.value.itemToken === original.token).length === 0; });
});

test('The portal route and lazy loader include the player with fresh immutable cache keys', async () => {
  const read = name => fs.readFile(path.join(__dirname, '..', name), 'utf8');
  const html = await read('public/index.html'), source = await read('public/index.js');
  const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 12);
  const client = await read('public/full-mock-client.js'), report = await read('public/full-mock-report.js'), css = await read('public/full-mock.css');
  assert(source.includes('full-mock-client.js?v=sha256-' + hash(client)));
  assert((await read('public/index.min.js')).includes('full-mock-client.js?v=sha256-' + hash(client)));
  assert(source.includes('full-mock-report.js?v=sha256-' + hash(report)));
  assert(source.indexOf("loadDeferredScript('/full-mock-report.js") < source.indexOf("loadDeferredScript('/full-mock-client.js"));
  assert(html.includes('full-mock.css?v=sha256-' + hash(css)));
  assert(html.includes('id="fullMockPane"'));
  assert.equal(require('../public/portal-workspace').routeFromHash('#/full-mock'), 'full-mock');
});

for (const final of [false, true]) test('A lost ' + (final ? 'submission' : 'Next') + ' acknowledgement recovers the saved server state without submitting twice', async t => {
  const f = await fixture(t, 'wfd');
  if (final) await f.service.store.update('alice', f.id, state => {
    while (state.index < 65) session.next(state, paper, {itemToken:state.current.token, skip:true}, f.now());
    return state;
  });
  await f.resume();
  const index = (await f.state()).index;
  f.input('This exact response must survive a lost acknowledgement.'); await settle();
  let lost = false;
  f.intercept(async (route, init, send) => {
    const reply = await send();
    if (route.endsWith('/next') && !lost) { lost = true; throw Error('Connection closed after the server accepted the answer'); }
    return reply;
  });
  await f.click('[data-fm="next"]');
  const saved = await f.state();
  assert.deepEqual(saved.responses[index].answer, ['This exact response must survive a lost acknowledgement.']);
  assert(saved.responses[index].sealed);
  await f.step(1500);
  await until(() => final ? !!f.document.getElementById('fm-report-overview') : f.document.getElementById('fm-text')?.value === '');
  assert.equal(f.requests.filter(r => r.route.endsWith('/next')).length, 1);
  assert.equal((await f.state()).status, final ? 'submitted' : 'active');
});

test('A failed answer save blocks Next and keeps the exact draft available for a deliberate retry', async t => {
  const f = await fixture(t, 'swt'); await f.resume();
  const index = (await f.state()).index;
  let fail = true;
  f.intercept(async (route, init, send) => {
    if (fail && route.endsWith('/draft')) throw Error('Temporary save failure');
    return send();
  });
  f.input('Retain my original answer during a failed save.'); await settle();
  await f.click('[data-fm="next"]');
  assert.equal((await f.state()).index, index);
  assert.equal(f.document.getElementById('fm-text').value, 'Retain my original answer during a failed save.');
  assert.equal(f.requests.filter(r => r.route.endsWith('/next')).length, 0);
  fail = false; await f.click('[data-fm="next"]');
  assert.equal((await f.state()).index, index + 1);
  assert.deepEqual((await f.state()).responses[index].answer, ['Retain my original answer during a failed save.']);
});

 test('Part instructions wait without starting clocks and Begin section starts preparation', async t => {
  const f = await fixture(t, 'intro', true); await f.resume();
  assert.match(f.document.querySelector('.fm-transition').textContent, /Speaking & Writing/);
  assert.equal(f.document.getElementById('fm-time'), null);
  await f.step(60000); const parked = await f.state();
  assert.equal(parked.current, null); assert.equal(parked.responses.length, 0);
  await f.click('[data-fm="begin-section"]'); const started = await f.state();
  assert.equal(started.current.enteredAt, f.now());
  assert.equal(started.current.responseAt - f.now(), 25300);
  assert.match(f.document.getElementById('fm-record-status').textContent, /Preparation/);
});
 test('Mock volume updates active audio, persists across questions and leaves deadlines unchanged', async t => {
  const f = await fixture(t, 'rs'); await f.resume(); const before = await f.state();
  const target = f.document.getElementById('fm-volume'); target.value = '0.35';
  f.document.getElementById('fullMockPane').oninput({target});
  assert.equal(f.env.localStorage.getItem('ipt-exam-volume'), '0.35');
  await f.step(3001); assert.equal(f.audio.at(-1).volume, 0.35);
  assert.equal((await f.state()).current.endsAt, before.current.endsAt);
  await f.click('[data-fm="skip"]'); assert.equal(f.document.getElementById('fm-volume').value, '0.35');
});

test('Integrated Listening player isolates requests and IndexedDB, starts the selected paper and retains legacy navigation',async t=>{
 const paper=require('../listening-mock/papers').registeredPapers()[2],h=await fixture(t,'rs',true,paper);
 await h.client.open({paperId:paper.id});assert.equal(h.env.preparation.title,paper.title);
 assert.equal(h.env.preparation.intro,false);
 assert.deepEqual(h.env.preparation.sections.map(s=>Object.values(s.items).reduce((a,b)=>a+b,0)),[19,15]);
 assert(h.requests.every(r=>r.route.startsWith('/api/listening-mocks/')));
 await h.pending.list('alice');const databases=await h.env.indexedDB.databases();assert(databases.some(d=>d.name==='ipt-listening-mock-v1'));assert(!databases.some(d=>d.name==='ipt-full-mock-v1'));
 await h.client.open({historyOnly:true});assert(h.document.getElementById('fullMockPane').textContent.includes('Earlier Listening'));
 let routed;h.env.switchSection=(route,options)=>{routed={route,options};};
 await h.click('[data-fm="legacy"]');assert.equal(routed.route,'listening-legacy-history');assert.equal(routed.options.labRequest.attemptId,'legacy-id');
 await h.resume();const state=await h.state();assert.equal(state.paperId,paper.id);assert.equal(state.index,1);assert(h.document.querySelector('.fm-transition').textContent.includes('OF 2'));
 assert.equal(h.document.querySelector(".fm-shell").dataset.mockLayout,"section");
 await h.click('[data-fm="begin-section"]');assert(h.document.querySelector('.fm-exam-meta').textContent.includes('Question 1 of 34'));
 assert.equal(h.document.querySelector(".fm-shell").dataset.mockLayout,"rs");
});

test('Listening history refreshes submitted scores read-only and stops once published', async () => {
  const { document } = parseHTML('<main id="fullMockPane"></main>');
  let next, delay, reads = [];
  const saved = {id:'saved',module:'listening',title:'Listening Sectional Mock 2',status:'submitted',durationSeconds:2958,ready:false};
  const env = { document, currentUserId:'student', clearInterval(){}, clearTimeout(){ next = null; },
    setTimeout(fn,ms){ next = fn; delay = ms; return 1; },
    async fetch(url, options) {
      const route = url.slice('/api/listening-mocks'.length);
      reads.push([options.method,route]);
      const data = route === '/catalog' ? {papers:[]} : route === '/legacy-attempts' ? [] :
        route === '/attempts' ? [{...saved},{...saved,id:'finished',ready:true,profiles:{listening:{status:'complete',practiceIndex:60}}},
          {...saved,id:'active',status:'active'}] :
        reads.length === 4 ? {...saved,assessmentStatus:'needs-attention'} :
        reads.length === 5 ? {...saved,ready:true,provisional:true,profiles:{listening:{status:'complete',practiceIndex:71}}} :
        {...saved,ready:true,excludedCount:2,profiles:{listening:{status:'complete',practiceIndex:76}}};
      return {ok:true,json:async()=>data};
    }};
  const controller = createController(env,{kind:'listening',pending:{}});
  await controller.open({historyOnly:true});
  const list = document.querySelector('#fm-history');
  assert.match(list.textContent,/Pending/);
  assert.equal(delay,5000);
  await next();
  assert.equal(delay,60000);
  const tick = next; next = null;
  await tick();
  assert.match(list.textContent,/Provisional/);
  assert.match(list.textContent,/71/);
  const finish = next; next = null;
  await finish();
  assert.doesNotMatch(list.textContent,/Provisional/);
  assert.match(list.textContent,/76/);
  assert.match(list.textContent,/Partial assessment/);
  assert.match(list.textContent,/60/);
  assert.match(list.textContent,/In progress/);
  assert.equal(next,null);
  assert.deepEqual(reads.slice(3),Array(3).fill(['GET','/attempts/saved/summary']));
  reads = [];
  await controller.open({historyOnly:true});
  const stale = next;
  controller.reset();
  await stale();
  assert.equal(reads.length,3);
});

test('Desktop layout defaults on, ignores obsolete opt-out and leaves reading questions alone', async t => {
  for (const [type, enabled, expected] of [['swt',false,'swt'],['swt',true,'swt'],['di',true,'di'],['dropdown',true,null],['wfd',true,'wfd']]) {
    const h = await fixture(t,type);
    h.env.localStorage = storage();
    if (!enabled) h.env.localStorage.setItem('ipt.mock.desktop','off');
    await h.resume();
    assert.equal(h.document.querySelector('.fm-shell').getAttribute('data-mock-layout'),expected);
  }
});

test('Preparation estimates and counts match every frozen Full and Listening paper', async () => {
  const client = await fs.readFile(require.resolve('../public/full-mock-client'),'utf8');
  assert(client.includes(require('../scripts/build-exam-preparation').build()), 'Run node scripts/build-exam-preparation.js');
});

test('Permission denial leaves a paused speaking item and its remaining time intact',async t=>{
  const h=await fixture(t);
  await h.resume();
  await h.click('[data-fm="pause"]');
  const before=await h.state();
  assert(before.pause);
  h.tracks.forEach(track=>track.stop());
  h.env.navigator.mediaDevices.getUserMedia=async()=>{throw Error('Microphone permission denied');};
  await h.step(60000);
  await h.click('[data-fm="unpause"]');
  const after=await h.state();
  assert.deepEqual(after.pause,before.pause);
  assert.equal(after.current.endsAt,before.current.endsAt);
  assert.match(h.document.querySelector('#fm-notice').textContent,/permission denied/);
});

test('Listening history tolerates unavailable earlier attempts and retries stale summaries without blocking other scores', async () => {
  const { document } = parseHTML('<main id="fullMockPane"></main>');
  const rows = ['first','second'].map(id => ({id,module:'listening',title:id,status:'submitted',durationSeconds:120,ready:false}));
  const scores = [], scored = (row,practiceIndex) => ({...row,ready:true,profiles:{listening:{status:'complete',practiceIndex}}});
  const replies = [scored(rows[1],88),scored(rows[1],72),{...scored(rows[0],89),status:'active'},scored(rows[0],65)];
  let next;
  const env = {document,currentUserId:'student',clearInterval(){},clearTimeout(){next = null;},
    setTimeout(fn){next = fn;return 1;},
    async fetch(url) {
      const route = url.slice('/api/listening-mocks'.length);
      if (route === '/legacy-attempts') return {ok:false,status:503,json:async()=>({error:'Not available'})};
      if (route === '/catalog') return {ok:true,json:async()=>({papers:[]})};
      if (route === '/attempts') return {ok:true,json:async()=>structuredClone(rows)};
      scores.push(route);
      return {ok:true,json:async()=>replies.shift()};
    }};
  const controller = createController(env,{kind:'listening',pending:{}});
  await controller.open({historyOnly:true});
  const history = document.querySelector('#fm-history');
  assert.match(document.querySelector('#fm-notice').textContent,/Earlier Listening attempts could not be loaded/);
  for (let i=0;i<4;i++) {
    const tick=next;next=null;await tick();
    assert.doesNotMatch(history.textContent,/88|89/);
    if (i>=1) assert.match(history.textContent,/72/);
  }
  assert.match(history.textContent,/65/);
  assert.deepEqual(scores,['first','second','first','first'].map(id=>'/attempts/'+id+'/summary'));
  assert.equal(next,null);
});

test('Listening history does not bypass an authorization failure on earlier attempts', async () => {
  for (const status of [401,403]) {
    const { document } = parseHTML('<main id="fullMockPane"></main>');
    const env = { document,currentUserId:'student',clearInterval(){},clearTimeout(){},setTimeout:assert.fail,
      async fetch(url) {
        if (url.endsWith('/legacy-attempts')) return {ok:false,status,json:async()=>{
          if (status===401) throw SyntaxError('Non-JSON sign-in response');
          return {error:'Forbidden'};
        }};
        return {ok:true,json:async()=>url.endsWith('/catalog')?{papers:[]}:[{id:'saved',title:'Private result',status:'submitted'}]};
      }};
    await createController(env,{kind:'listening',pending:{}}).open({historyOnly:true});
    assert.equal(document.querySelector('#fm-history'),null);
    assert.ok(document.querySelector('[data-fm="reload"]'));
    assert.doesNotMatch(document.querySelector('#fullMockPane').textContent,/Private result/);
  }
});
