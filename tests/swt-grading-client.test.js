'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../public/index.js'), 'utf8');
function fn(name) {
  let start = source.indexOf('async function ' + name + '(');
  if (start < 0) start = source.indexOf('function ' + name + '(');
  assert(start >= 0);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const summary = 'Caffeine improves the memory of bees, which helps them remember flower scents and supports pollination and plant survival.';
const result = () => ({ trait_scores: { content: 4, form: 1, grammar: 2, vocabulary: 2 },
  overall_score: 90, raw_score: 9, word_count: 21, score_provisional: false,
  spelling_details: { errors: [], count: 0 } });
function harness() {
  const requests = [], saved = [], results = [], notices = [], loading = [], screens = [];
  const input = { value: summary }, button = {}, pane = { setAttribute() {}, removeAttribute() {} };
  const ctx = {
    AbortController, setTimeout, clearTimeout, API_URL: '', currentUserId: 'student', sessionToken: 'token',
    currentPassageId: 1, passages: [{ id: 1, title: 'Bees', text: 'The passage', keyElements: {} }, { id: 2, title: 'Next passage' }],
    swtGradingPending: false, swtResultSubmission: null, attempted: new Set(), lastSpellData: null,
    canonicalClientUserId: value => String(value).trim().toLowerCase(), countWords: text => text.trim().split(/\s+/).length,
    document: { getElementById: id => ({ summaryInput: input, scoreBtn: button, writeTabPane: pane })[id] || null },
    showLoading: value => loading.push(value), toast: text => notices.push(text),
    populatePassageDropdowns() {}, stopTimer() {},
    saveAttempt: async (...args) => saved.push(args), showResults: (...args) => results.push(args),
    showSwtScreen: screen => screens.push(screen),
    fetch: (url, options) => new Promise(resolve => requests.push({ url, options,
      reply: (data, status = 200) => resolve({ ok: status === 200, status, json: async () => data }),
      broken: () => resolve({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad JSON'); } }) }))
  };
  const recovery = require('../public/grading-request');
  ctx.GradingRequest = { request: (url, options, extra) => recovery.request(url, options,
    { ...extra, fetch: ctx.fetch, wait: async () => {} }) };
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('const swtPassageAt ='), source.indexOf('let swtResultPassage =')) + '\n' + ['requestSwtGrade', 'scoreSummary', 'retrySwtAssessment'].map(fn).join('\n'), ctx);
  return { ctx, requests, saved, results, notices, loading, screens, input, button };
}

test('SWT uses one request, prevents duplicate submissions and displays the returned score and spelling', async () => {
  const h = harness(); const pending = h.ctx.scoreSummary();
  await h.ctx.scoreSummary();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, '/api/grade');
  assert.equal(h.requests[0].options.headers['x-session-token'], 'token');
  h.requests[0].reply(result()); await pending;
  assert.equal(h.results[0][0].overall_score, 90);
  assert.deepEqual(h.results[0][2], { errors: [], count: 0 });
  assert.equal(h.saved.length, 1);
  assert.equal(h.ctx.swtGradingPending, false);
  assert.equal(h.loading.at(-1), false);
  assert.equal(h.button.disabled, false);
});

test('An expired SWT countdown submits the current partial response without starting a second assessment',async()=>{
  const h=harness();
  h.ctx.PracticeWritingWorkspace={swtDeadlineReached:()=>true,swtViewGeneration:()=>1,showLatestSwtFeedback(){}};
  h.input.value='A partial response';
  const pending=h.ctx.scoreSummary();
  await h.ctx.scoreSummary();
  assert.equal(h.requests.length,1);
  assert.equal(JSON.parse(h.requests[0].options.body).text,h.input.value);
  h.requests[0].reply(result());await pending;
  assert.equal(h.saved.length,1);
  h.input.value='';
  await h.ctx.scoreSummary();
  assert.equal(h.requests.length,1);
});

test('Provisional SWT scoring recovers before one final attempt is displayed and saved', async () => {
  const h = harness(); const pending = h.ctx.scoreSummary();
  h.requests[0].reply({ ...result(), score_provisional: true });
  for (let i = 0; i < 20 && h.requests.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.requests.length, 2); assert.equal(h.saved.length, 0); assert.equal(h.results.length, 0);
  assert.equal(h.requests[1].options.body, h.requests[0].options.body);
  assert.equal(h.requests[0].options.headers['x-session-token'], 'token');
  assert.equal(h.requests[1].options.headers['x-session-token'], 'token');
  assert.equal(h.button.disabled, true);
  h.requests[1].reply(result()); await pending;
  assert.equal(h.saved.length, 1); assert.equal(h.results.length, 1);
  assert.equal(h.results[0][0].score_provisional, false);
});

test('Rate limits stop promptly; repeated malformed JSON keeps the draft and restores submission', async () => {
  for (const broken of [false, true]) {
    const h = harness(); const pending = h.ctx.scoreSummary();
    if (broken) {
      h.requests[0].broken();
      for (let i = 0; i < 20 && h.requests.length < 2; i++) await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.requests.length, 2); h.requests[1].broken();
    }
    else h.requests[0].reply({ error: 'Too many scoring requests. Please wait a minute.' }, 429);
    await pending;
    assert.equal(h.input.value, summary);
    assert.equal(h.saved.length, 0); assert.equal(h.results.length, 0);
    assert.equal(h.ctx.swtGradingPending, false); assert.equal(h.button.disabled, false);
    assert.match(h.notices[0], broken ? /response is safe/ : /wait a minute/);
  }
});

test('An explicitly limited grading request remains abortable', async () => {
  const h = harness();
  const pending = h.ctx.requestSwtGrade({ text: summary }, 15);
  await assert.rejects(pending, /took too long.*summary is safe/);
  assert.equal(h.requests[0].options.signal.aborted, true);
});

test('An expired SWT session stops without retrying and preserves the response for sign-in', async () => {
  const h = harness(), text = h.input.value;
  const pending = h.ctx.scoreSummary();
  h.requests[0].reply({ error: 'Please sign in to your practice account.' }, 401);
  await pending;
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].options.headers['x-session-token'], 'token');
  assert.equal(h.input.value, text); assert.equal(h.saved.length, 0); assert.equal(h.results.length, 0);
  assert.match(h.notices[0], /sign in/); assert.equal(h.button.disabled, false);
});

test('SWT recovery cannot carry an outgoing response into a new account session', async () => {
  const h = harness(), pending = h.ctx.scoreSummary();
  h.ctx.currentUserId = 'other'; h.ctx.sessionToken = 'other-token';
  h.requests[0].reply({ error: 'Temporarily unavailable' }, 503);
  await pending;
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].options.headers['x-session-token'], 'token');
  assert.equal(h.saved.length, 0); assert.equal(h.results.length, 0); assert.equal(h.notices.length, 0);
});

test('Normal submission arms a watchdog and clears it after a reviewed result', async () => {
  const h = harness();
  let timers = 0;
  h.ctx.setTimeout = (_,ms) => { timers++;assert.equal(ms,130000);return 45; };
  h.ctx.clearTimeout = id=>{assert.equal(id,45);timers--;};
  const pending = h.ctx.scoreSummary();
  await Promise.resolve();
  assert.equal(timers, 1);
  assert.equal(h.ctx.swtGradingPending, true);
  assert.equal(h.button.disabled, true);
  assert.equal(h.results.length, 0);
  h.requests[0].reply(result());
  await pending;
  assert.equal(h.results.length, 1);
  assert.equal(h.ctx.swtGradingPending, false);
  assert.equal(timers,0);
});

test('Late SWT results stay with their original passage and cannot appear under another account', async () => {
  for (const switchAccount of [false, true]) {
    const h = harness(); const pending = h.ctx.scoreSummary();
    h.ctx.currentPassageId = 2;
    if (switchAccount) { h.ctx.currentUserId = 'other'; h.ctx.sessionToken = 'other-token'; }
    h.requests[0].reply(result()); await pending;
    assert.equal(h.results.length, 0); assert.equal(h.screens.length, 0);
    assert.equal(h.saved.length, switchAccount ? 0 : 1);
    if (!switchAccount) assert.equal(h.saved[0][0], 1);
  }
});

test('A browser storage failure cannot discard a completed SWT assessment', async () => {
  const h = harness(); h.ctx.saveAttempt = async () => { throw new Error('Storage full'); };
  const pending = h.ctx.scoreSummary(); h.requests[0].reply(result()); await pending;
  assert.equal(h.results[0][0].raw_score, 9);
  assert.equal(h.input.value, summary);
  assert.match(h.notices[0], /could not save/);
});

test('A completed SWT result still syncs to the account when device backup is unavailable',async()=>{
 const h=harness();let syncs=0;h.ctx.saveAttempt=async()=>{throw Error('All device stores unavailable');};h.ctx.flushSync=async()=>{syncs++;return true;};
 const pending=h.ctx.scoreSummary();h.requests[0].reply(result());await pending;
 assert.equal(syncs,1);assert.equal(h.results.length,1);assert.deepEqual(h.notices,[]);
});

test('SWT attempt saving waits for a recovery receipt and reports an unavailable backup',async()=>{
 const data={},ctx={AccountProgress:require('../public/account-progress'),attempted:new Set(),getPteStorageKey:s=>s,queueSync(){},LocalStore:{get:k=>data[k],set:(k,v)=>{data[k]=v;return false;}}};
 let finish;ctx.practiceStorage={flush:()=>new Promise(resolve=>finish=resolve)};vm.createContext(ctx);vm.runInContext(fn('saveAttempt'),ctx);
 const pending=ctx.saveAttempt(1,summary,result(),null);finish(false);await assert.rejects(pending,/backup could not be confirmed/);
 assert.equal(data.history[1][0].text,summary);assert.equal(data.scores[1].overall_score,90);
 const retry=ctx.saveAttempt(2,summary,result(),null);finish(true);await retry;assert.equal(data.history[2][0].text,summary);
});

test('Retry assessment resubmits the displayed response while preserving an edited draft', async () => {
  const h = harness(); h.ctx.swtResultSubmission = { passageId: 1, text: summary, ownerId: 'student', token: 'token' };
  h.input.value = 'A new unfinished draft.';
  const pending = h.ctx.retrySwtAssessment();
  assert.equal(JSON.parse(h.requests[0].options.body).text, summary);
  assert.equal(h.requests[0].options.headers['x-session-token'], 'token');
  h.requests[0].reply(result()); await pending;
  assert.equal(h.input.value, 'A new unfinished draft.');
  h.ctx.currentUserId = 'another-student';
  await h.ctx.retrySwtAssessment();
  assert.equal(h.requests.length, 1, 'The previous account cannot be resubmitted as another student');
});

test('Saving a completed attempt does not overwrite a newer draft for that passage', async () => {
  const store = { summaries: { 1: { text: 'A newer draft' } } };
  const ctx = { AccountProgress: require('../public/account-progress'), attempted: new Set(), getPteStorageKey: suffix => suffix, queueSync() {},
    LocalStore: { get: key => store[key], set: (key, value) => { store[key] = value; } } };
  vm.createContext(ctx); vm.runInContext(fn('saveAttempt'), ctx);
  await ctx.saveAttempt(1, summary, result(), null);
  assert.equal(store.summaries[1].text, 'A newer draft');
  assert.equal(store.scores[1].__text, summary);
  assert.equal(store.history[1][0].text, summary);
});

test('Confirmed device save lets feedback appear during account sync',async()=>{
 const h=harness();let finish;
 h.ctx.flushSync=()=>new Promise(resolve=>finish=resolve);
 const pending=h.ctx.scoreSummary();h.requests[0].reply(result());await pending;
 assert.equal(h.results.length,1);finish(true);
});

test('SWT submits the entire over-limit answer once and saves the returned zero', async () => {
  for (const count of [76,82]) {
    const h = harness();
    h.input.value = Array(count).fill('word').join(' ') + '.';
    const pending = h.ctx.scoreSummary();
    assert.equal(h.requests.length,1);
    assert.equal(JSON.parse(h.requests[0].options.body).text,h.input.value);
    assert.deepEqual(h.notices,[]);
    h.requests[0].reply({ ...result(), raw_score:0, max_raw_score:9, word_count:count,
      trait_scores:{form:0,content:0,vocabulary:0,grammar:0}, form_gate_triggered:true, item_score_90:1 });
    await pending;
    assert.equal(h.saved[0][1],h.input.value);
    assert.equal(h.results[0][0].raw_score,0);
  }
});

test('SWT follows a receipt without reposting or creating a second browser save',async()=>{
  const h=harness(), id='94aaeb62-6533-4bf3-9add-7ccc9c229a3c';
  h.ctx.crypto={randomUUID:()=>id};
  h.ctx.GradingRequest=require('../public/grading-request');
  h.ctx.setTimeout=(fn,ms)=>ms===1000 ? setImmediate(fn) : setTimeout(fn,ms);
  let refreshed=0;
  h.ctx.refreshPracticeHistory=async()=>{refreshed++;};
  const pending=h.ctx.scoreSummary();
  assert.equal(JSON.parse(h.requests[0].options.body).requestId,id);
  h.requests[0].reply({assessmentId:id},202);
  for(let i=0;i<10 && h.requests.length<2;i++) await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.requests[1].url,'/api/swt-assessments/'+id);
  assert.equal(h.requests[1].options.body,undefined);
  h.requests[1].reply({...result(),assessmentId:id,saved:true});
  await pending;
  assert.equal(h.results.length,1);
  assert.equal(h.saved.length,0);
  assert.equal(refreshed,1);
});

test('Background SWT recovery leaves the answer intact and releases the editor',async()=>{
  const h=harness();
  h.ctx.GradingRequest=require('../public/grading-request');
  let expire;
  h.ctx.setTimeout=(fn,ms)=>{if(ms===130000)expire=fn;};
  const pending=h.ctx.scoreSummary();
  h.requests[0].reply({assessmentId:'94aaeb62-6533-4bf3-9add-7ccc9c229a3c',recovering:true},202);
  await new Promise(resolve=>setImmediate(resolve));
  expire();
  await pending;
  assert.equal(h.input.value,summary);
  assert.equal(h.button.disabled,false);
  assert.equal(h.saved.length+h.results.length,0);
  assert.match(h.notices[0],/Saved responses/);
});

test('Admin view skips expiry polling while ordinary sessions still check',async()=>{
  let calls=0;
  const ctx={currentUserId:'student',sessionToken:'imp',sessionStorage:{getItem:()=> 'imp'},
    document:{hidden:false,getElementById:()=>({style:{}})},reminderShown:null,API_URL:'',
    fetch:async()=>{calls++;return {ok:false};}};
  vm.runInNewContext(fn('checkPortalExpiry'),ctx);
  await ctx.checkPortalExpiry();
  assert.equal(calls,0);
  ctx.sessionToken='ordinary';
  await ctx.checkPortalExpiry();
  assert.equal(calls,1);
});

test('A stalled foreground request releases the editor without creating another attempt',async()=>{
  const h=harness();
  let expire;
  h.ctx.setTimeout=fn=>{expire=fn;return 1;};
  h.ctx.clearTimeout=()=>{};
  const pending=h.ctx.scoreSummary();
  expire();
  await pending;
  assert.equal(h.button.disabled,false);
  assert.equal(h.ctx.swtGradingPending,false);
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].options.signal.aborted,true);
  assert.equal(h.saved.length,0);
  assert.equal(h.input.value,summary);
});

test('A held response stays discoverable without submitting the edited draft or replaying the grade',async()=>{
  const h=harness(), id='bacb207d-03b4-475e-a6cd-fcf6ca8b53f9';
  h.ctx.GradingRequest=require('../public/grading-request');
  let received,accepted;
  h.ctx.SwtRecovery={note:(payload,row)=>{received=[payload,row];},refresh:async()=>true};
  h.ctx.PracticeWritingWorkspace={swtDeadlineReached:()=>false,swtViewGeneration:()=>0,swtAccepted:(...a)=>{accepted=a;}};
  h.input.value='A different and newer draft.';
  const pending=h.ctx.scoreSummary({passageId:1,text:summary,retryId:id});
  const body=JSON.parse(h.requests[0].options.body);
  assert.equal(body.swtRecovery,true);
  assert.equal(body.retryId,id);
  assert.equal(body.text,summary);
  h.requests[0].reply({assessmentId:id,status:'held',retryable:true,preview:{estimate90:63}},422);
  await pending;
  assert.doesNotMatch(h.notices[0],/Provisional|63\/90/);
  assert.equal(received[1].status,'held');
  assert.deepEqual(accepted,[1,summary]);
  assert.equal(h.input.value,'A different and newer draft.');
  assert.equal(h.saved.length,0);
  assert.equal(h.requests.length,1);
  assert.equal(h.button.disabled,false);
});

test('Repeated incomplete SWT replies never render or save an interim grade',async()=>{
  const h=harness();
  const submitted=h.ctx.scoreSummary();
  h.requests[0].reply({...result(),score_provisional:true});
  for(let i=0;i<20 && h.requests.length<2;i++)await new Promise(resolve=>setImmediate(resolve));
  h.requests[1].reply({...result(),ai_feedback_degraded:true});
  await submitted;
  assert.equal(h.results.length+h.saved.length,0);
  assert.equal(h.input.value,summary);
  assert.equal(h.button.disabled,false);
  assert.doesNotMatch(h.notices.join(' '),/provisional|estimate|\/90/i);
});

test('Results Retry reopens an existing held receipt once with the same answer and request ID',async()=>{
  const h=harness(),id='bacb207d-03b4-475e-a6cd-fcf6ca8b53f9';
  h.ctx.GradingRequest=require("../public/grading-request");
  h.ctx.crypto={randomUUID:()=> '7709b9a7-0a27-4a88-8347-11b615bc8f50'};
  h.ctx.swtResultSubmission={passageId:1,text:summary,ownerId:'student',token:'token',retryAllowed:true};
  h.input.value='Newer draft';
  const submitted=h.ctx.retrySwtAssessment();
  const initial=JSON.parse(h.requests[0].options.body);
  assert.equal(initial.retryId,undefined);
  h.requests[0].reply({assessmentId:id,status:'held',retryable:true,reason:'transport'},422);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.requests.length,2);
  assert.deepEqual(JSON.parse(h.requests[1].options.body),{...initial,retryId:id});
  h.requests[1].reply(result());
  await submitted;
  assert.equal(h.results.length,1);
  assert.equal(h.input.value,'Newer draft');
});

test('A newly failed assessment poll never triggers an additional paid job',async()=>{
  const h=harness(),id='bacb207d-03b4-475e-a6cd-fcf6ca8b53f9';
  h.ctx.GradingRequest=require("../public/grading-request");
  h.ctx.setTimeout=(fn,ms)=>ms===1000?setImmediate(fn):setTimeout(fn,ms);
  const submitted=h.ctx.scoreSummary({passageId:1,text:summary});
  h.requests[0].reply({assessmentId:id,status:'pending'},202);
  for(let i=0;i<8&&h.requests.length<2;i++)await new Promise(resolve=>setImmediate(resolve));
  h.requests[1].reply({assessmentId:id,status:'held',retryable:true},422);
  await submitted;
  assert.equal(h.requests.length,2);
  assert.equal(h.requests[1].url,'/api/swt-assessments/'+id);
  assert.equal(h.saved.length,0);
});

test('Editor Submit reopens a retryable saved answer once and displays the committed result',async()=>{
  const h=harness(),id='bacb207d-03b4-475e-a6cd-fcf6ca8b53f9';
  h.ctx.GradingRequest=require('../public/grading-request');
  h.ctx.crypto={randomUUID:()=> '7709b9a7-0a27-4a88-8347-11b615bc8f50'};
  h.ctx.setTimeout=(fn,ms)=>ms===1000?setImmediate(fn):setTimeout(fn,ms);
  h.ctx.refreshPracticeHistory=async()=>true;
  const submitted=h.ctx.scoreSummary();
  const initial=JSON.parse(h.requests[0].options.body);
  h.requests[0].reply({assessmentId:id,status:'held',retryable:true},422);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.requests.length,2);
  assert.deepEqual(JSON.parse(h.requests[1].options.body),{...initial,retryId:id});
  h.requests[1].reply({assessmentId:id,status:'pending'},202);
  for(let i=0;i<8&&h.requests.length<3;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.requests[2].url,'/api/swt-assessments/'+id);
  h.requests[2].reply({...result(),assessmentId:id,saved:true});
  await submitted;
  assert.equal(h.results[0][0].overall_score,90);
  assert.equal(h.saved.length,0);
  assert.equal(h.requests.length,3);
});

for(const expired of [true,false])test('Editor preserves a held answer on '+(expired?'automatic expiry':'non-retryable failure'),async()=>{
  const h=harness();
  h.ctx.GradingRequest=require('../public/grading-request');
  h.ctx.PracticeWritingWorkspace={swtDeadlineReached:()=>expired,swtViewGeneration:()=>1};
  const submitted=h.ctx.scoreSummary();
  h.requests[0].reply({assessmentId:'bacb207d-03b4-475e-a6cd-fcf6ca8b53f9',status:'held',retryable:expired},422);
  await submitted;
  assert.equal(h.requests.length,1);
  assert.equal(h.input.value,summary);
  assert.equal(h.results.length,0);
});

for (const change of ['none','edit','account','passage','wrong receipt']) test('After 120s follow only the accepted SWT receipt, state change: '+change,async()=>{
  const h=harness(),id='94aaeb62-6533-4bf3-9add-7ccc9c229a3c';
  h.ctx.GradingRequest=require('../public/grading-request');
  let expire;
  h.ctx.setTimeout=(fn,ms)=>{if(ms===130000)expire=fn;};
  h.ctx.refreshPracticeHistory=async()=>true;
  const submitted=h.ctx.scoreSummary();
  h.requests[0].reply({assessmentId:id,status:'pending'},202);
  await new Promise(resolve=>setImmediate(resolve));
  expire();
  await submitted;
  assert.equal(h.button.disabled,false);
  assert.equal(h.requests[1].url,'/api/swt-assessments/'+id);
  assert.equal(h.requests[1].options.body,undefined);
  if(change==='edit') h.input.value='New answer';
  if(change==='account') h.ctx.sessionToken='different';
  if(change==='passage') h.ctx.currentPassageId=2;
  h.requests[1].reply({...result(),assessmentId:change==='wrong receipt'?'different':id,saved:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.results.length,change==='none'?1:0);
  assert.equal(h.requests.filter(r=>r.options.method==='POST').length,1);
  assert.equal(h.saved.length,0);
});
