'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = () => fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const client = () => fs.readFileSync(path.join(root, 'public', 'index.js'), 'utf8');

test('Reading runtime is deferred until a Reading-backed view is opened', () => {
  const markup = html();
  const js = client();
  for (const asset of [
    'reading-predictions-sep-2026.js',
    'reading-mock-tools.js',
    'reading-exam-player.js',
    'reading-session-timing.js',
    'reading-review.js',
    'reading-practice.js'
  ]) {
    assert.equal(markup.includes(asset), false, asset + ' should not be in startup HTML');
    assert.equal(js.includes(asset), true, asset + ' should remain available through the lazy loader');
  }
  assert.match(markup, /reading-fib-quality\.js/);
  assert.match(markup, /reading-fib-pattern-bank\.js/);
  assert.match(markup, /practice-catalogue\.js/);
  assert.match(js, /function ensureReadingRuntimeLoaded\(\)/);
  assert.match(js, /Preparing Reading practice/);
});

test('deferred Reading modules keep dependency order and failed loads are retryable', () => {
  const js = client();
  const ordered = [
    'reading-predictions-sep-2026.js',
    'reading-mock-tools.js',
    'reading-exam-player.js',
    'reading-session-timing.js',
    'reading-review.js',
    'reading-practice.js'
  ];
  let cursor = -1;
  for (const asset of ordered) {
    const next = js.indexOf(asset);
    assert(next > cursor, asset + ' should load after its dependencies');
    cursor = next;
  }
  assert.match(js, /script\._loadPromise = null;\s*script\.remove\(\);/);
  assert.match(js, /Reading practice could not load/);
  assert.match(js, /Progress history could not load/);
});

test('Reading question playback is fixed-only for new and saved prompts', async t => {
  const { createHash } = require('node:crypto');
  const vm = require('node:vm');
  const bank = require('../public/reading-bank.json');
  const original = require('../public/reading-mock-tools');
  const js = client();
  const install = js.indexOf('window.ReadingMockTools = staticReadingTools(');
  assert(install > 0 && install < js.indexOf('await loadDeferredScript(...modules.at(-1))'));
  const wrap = vm.runInNewContext(js.slice(js.indexOf('function staticReadingTools('),
    js.indexOf('function ensureReadingRuntimeLoaded(')) + '\nstaticReadingTools');
  const app = require('express')();
  require('../writing-lab-audio').installNarration(app, 'unused');
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>server.close());
  const response = await fetch('http://127.0.0.1:'+server.address().port+'/question-audio/catalogue.json');
  const tools = wrap(original,await response.json());
  const future = {id:'future',type:'hcs',audioText:'A new recording.'};
  assert.equal(wrap(original).audioPlayback(future).audioUrl,null);
  const later = wrap(original,[{id:future.id,text:future.audioText,url:'/question-audio/future.mp3'}]);
  assert.equal(later.audioPlayback(future).audioUrl,'/question-audio/future.mp3');
  assert.equal(later.audioPlayback({...future,audioText:'Different.'}).audioUrl,null);
  assert.equal(tools.createSpeaker, original.createSpeaker);
  for (const q of bank.audioQuestionBank) {
    const profile = tools.audioPlayback(q);
    assert.equal(profile.fixedAudio, true);
    if (profile.audioUrl) {
      const hash = createHash('sha256').update(q.audioText).digest('hex');
      assert.equal(profile.audioUrl, '/question-audio/' + q.id + '-' + hash + '.mp3');
    }
    assert.equal(tools.audioPlayback({ ...q, audioText:'changed' }).audioUrl, null);
  }
  assert.ok(tools.audioPlayback(bank.audioQuestionBank.find(q=>q.id==='hcs-urban-cooling')).audioUrl);
  for (const q of bank.practiceLibraries.flatMap(p=>p.questions).filter(q=>q.audioText)) {
    const approved = original.approvedQuestion(q);
    assert.equal(tools.audioPlayback(q).audioUrl, approved.audioUrl);
    const saved = {...approved, audioUrl:'/existing.mp3'};
    assert.deepEqual(tools.audioPlayback(saved), original.audioPlayback(saved));
  }
});

test('a stalled audio catalogue cannot block Reading startup', async () => {
  const js = client();
  const fn = js.slice(js.indexOf('async function readingRecordings()'),js.indexOf('function ensureReadingRuntimeLoaded()'));
  let cancelled = false;
  const read = require('node:vm').runInNewContext(fn+'\nreadingRecordings', {
    AbortController, setTimeout: callback => setTimeout(callback,1), clearTimeout,
    fetch: (_, {signal}) => new Promise((resolve,reject) => {
      signal.addEventListener('abort',()=>{ cancelled=true; reject(Error('timeout')); });
    })
  });
  assert.equal((await read()).length,0);
  assert.equal(cancelled,true);
});

test('cold Reading playback waits for preparation and ignores cancelled requests', async () => {
  const js = client();
  let finish;
  const starts = [];
  const wrap = require('node:vm').runInNewContext(js.slice(js.indexOf('function staticReadingTools('),
    js.indexOf('async function readingRecordings('))+'\nstaticReadingTools', {
    fetch: () => new Promise(resolve => { finish = resolve; }), AbortController, setTimeout, clearTimeout
  });
  const tools = wrap({approvedQuestion:q=>q, audioPlayback:q=>q,
    createSpeaker:()=>({cancel(){},play:key=>starts.push(key)})},
    [{id:'a',text:'script',url:'/question-audio/example.mp3',prepare:true}]);
  const options = tools.audioPlayback({id:'a',audioText:'script'});
  const player = tools.createSpeaker({},()=>{});
  const first = player.play('first','script',options);
  player.cancel();
  finish({ok:true});
  await first;
  const second = player.play('second','script',options);
  assert.deepEqual(starts,[]);
  finish({ok:true});
  await second;
  assert.deepEqual(starts,['second']);
});
