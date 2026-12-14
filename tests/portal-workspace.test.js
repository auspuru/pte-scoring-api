'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { routes, routeFromHash, createController, createDraftStore } = require('../public/portal-workspace');

test('Feedback hashes preserve exact practice identities and owner-bound queues', () => {
  const {questionHash,requestFromHash}=require('../public/portal-workspace');
  const context={queue:['rs-1','rs-2'],filter:'done'};
  const hash=questionHash('speaking-rs',{question:'rs-1',attempt:'saved-a',mode:'timed',feedback:true});
  const state={practice:{hash,owner:'student',context}};
  assert.deepEqual(requestFromHash(hash,state,'student').speakingRequest,{
    navigation:true,library:false,context,attemptId:'saved-a',mode:'timed',questionId:'rs-1',feedback:true
  });
  assert.equal(requestFromHash(hash,state,'other').speakingRequest.context,undefined);
  const empty=questionHash('dictation',{question:'wfd-3',feedback:true});
  assert.equal(requestFromHash(empty).labRequest.feedback,true);
  assert.equal(requestFromHash(empty).labRequest.testId,'wfd-3');
  const mock=questionHash('writing-run',{attempt:'mock-a',feedback:true});
  assert.equal(requestFromHash(mock).labRequest.feedback,undefined);
});

// Lightweight state doubles exercise navigation without a browser or a layout engine.
function harness(hash = '') {
  const nodes = new Map(), events = {}, docEvents = {}, visited = [];
  function node(id) {
    const classes = new Set(), attrs = {}, handlers = {};
    const value = { id, hidden: false, children: [], style: {}, dataset: {}, attrs, handlers, textContent: '',
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name),
        toggle(name, force) { const on = force ?? !classes.has(name); if (on) classes.add(name); else classes.delete(name); return on; }
      },
      setAttribute: (key, val) => { attrs[key] = val; }, removeAttribute: key => delete attrs[key],
      addEventListener: (key, fn) => { handlers[key] = fn; },
      focus: () => { doc.activeElement = value; },
      appendChild(child) { child.parentElement = value; value.children.push(child); },
      querySelector: () => nodes.get('nav-dashboard'), contains: target => value.children.includes(target)
    };
    nodes.set(id, value); return value;
  }
  const doc = { getElementById: id => nodes.get(id), querySelector: () => nodes.get('container'),
    addEventListener: (key, fn) => { docEvents[key] = fn; } };
  doc.body = node('body'); node('container');
  Object.entries(routes).forEach(([key, route]) => { node(route.pane); node('nav-' + key); });
  ['pageTitle', 'pageEyebrow', 'pageContext', 'portalMenuToggle', 'portalMenuBackdrop', 'portalSidebar', 'essayTemplateBtn', 'exportBtn', 'nav-sst'].forEach(node);
  const win = { location: { hash }, addEventListener: (key, fn) => { events[key] = fn; }, setTimeout: fn => fn(),
    history: { pushState: (_, __, url) => { win.location.hash = url; visited.push(url); },
      replaceState: (_, __, url) => { win.location.hash = url; visited.splice(-1, 1, url); } } };
  let controller;
  controller = createController({ document: doc, window: win,
    onNavigate: (section, options) => controller.activate(section, options) });
  return { controller, nodes, doc, win, events, docEvents, visited };
}

test('Opening a question snapshots the owner-scoped list and restores its preferences on Back', () => {
  const h=harness('#/dictation?view=list'),entries=[],restored=[];
  h.win.currentUserId='student';
  const preferences={sort:true,revision:false,newOnly:true};
  h.win.PracticeLibraryActions={preferences:()=>preferences,restorePreferences:(task,value)=>{if(value)restored.push({task,value});}};
  h.win.history.pushState=(state,_,hash)=>{entries.push({state,hash});h.win.history.state=state;h.win.location.hash=hash;};
  h.win.history.replaceState=(state,_,hash)=>{entries[entries.length-1]={state,hash};h.win.history.state=state;h.win.location.hash=hash;};
  entries.push({hash:h.win.location.hash,state:null});
  h.controller.start();
  const nav=h.win.PortalQuestionNavigation;
  nav.update({library:true,context:{search:'sample',page:1}});
  const context={search:'sample',page:1,queue:['wfd-30','wfd-12'],scrollTop:400};
  nav.update({question:'wfd-30',attempt:'saved-30',feedback:true,context});
  assert.deepEqual(entries[0].state.practice.context,{...context,selectedId:'wfd-30',libraryPreferences:preferences});
  h.win.history.state=entries[0].state;
  h.win.location.hash=entries[0].hash;
  h.events.popstate();
  assert.deepEqual(restored.pop(),{task:'dictation',value:preferences});
});

test('A section URL opens the requested task after authentication, including on refresh', () => {
  const h = harness('#/essays');
  h.controller.activate('dashboard', { history: 'none' });
  assert.equal(h.win.location.hash, '#/essays');
  h.controller.start();
  assert.equal(h.controller.current(), 'practice');
  assert.equal(h.nodes.get('practiceScreen').hidden, false);
  assert.equal(h.nodes.get('practiceScreen').parentElement, h.nodes.get('container'));
  assert.equal(h.nodes.get('nav-practice-hub').attrs['aria-current'], 'page');
  assert.equal(h.nodes.get('pageTitle').textContent, 'Essay practice');
  assert.equal(h.nodes.get('pageEyebrow').textContent, 'Practice · Essays');
  assert.equal(h.nodes.get('pageContext').textContent, '');
});

test('Workspace titles identify the task without explanatory subtitles', () => {
  const h = harness(); h.controller.start();
  h.controller.activate('swt');
  assert.equal(h.nodes.get('pageEyebrow').textContent, 'Practice · SWT');
  assert.equal(h.nodes.get('pageContext').textContent, '');
  h.controller.activate('library');
  assert.equal(h.nodes.get('pageEyebrow').textContent, 'Review · Saved writing');
  assert.equal(h.nodes.get('pageContext').textContent, '');
});

test('Individual audio practice and mock runners share a persistent pane with distinct parent navigation', () => {
  const h = harness(); h.controller.start();
  h.controller.activate('spoken-text');
  assert.equal(h.nodes.get('writingLabScreen').hidden, false);
  assert(h.nodes.get('nav-practice-hub').classList.contains('active'));
  assert.equal(h.nodes.get('pageTitle').textContent, 'Summarise spoken text');
  h.controller.activate('writing-run');
  assert.equal(h.nodes.get('writingLabScreen').hidden, false);
  assert(h.nodes.get('nav-mock-tests').classList.contains('active'));
  assert(!h.nodes.get('nav-practice-hub').classList.contains('active'));
  assert.equal(h.nodes.get('pageTitle').textContent, 'Writing sectional mock');
  h.controller.activate('dictation');
  assert(h.nodes.get('nav-practice-hub').classList.contains('active'));
  assert(!h.nodes.get('nav-mock-tests').classList.contains('active'));
  h.controller.activate('writing-mocks');
  assert.equal(h.nodes.get('mockTestsPane').hidden, false);
  assert.equal(h.nodes.get('writingLabScreen').hidden, true);
});

test('The practice URL opens the hub while essay and legacy mock links retain their destinations', () => {
  assert.equal(routeFromHash(''),'dashboard');
  assert.equal(routeFromHash('#/practice'), 'practice-hub');
  assert.equal(routeFromHash('#/essays'), 'practice');
  assert.equal(routeFromHash('#/test-centre'), 'mock-tests');
  assert.equal(routeFromHash('#/writing-mocks'), 'writing-mocks');
});

test('Speaking routes remain addressable and retired Next Steps opens My Progress', () => {
  assert.equal(routeFromHash('#/speaking-ra'), 'speaking-ra');
  assert.equal(routeFromHash('#/next-steps'), 'progress');
  const h = harness(), opened = [];
  h.win.SpeakingPractice = { open: (...args) => opened.push(args), leave() {}, reset() {} };
  h.controller.start();
  h.controller.activate('speaking-ra', { speakingRequest: { questionId: 'ra-assigned' } });
  assert.equal(h.controller.current(), 'speaking-ra');
  assert.equal(h.nodes.get('speakingPane').hidden, false);
  assert.deepEqual(opened.at(-1), ['ra', 'ra-assigned']);
  assert.equal(h.nodes.get('nav-practice-hub').attrs['aria-current'], 'page');
  h.controller.activate('next-steps');
  assert.equal(h.controller.current(), 'progress');
  assert.equal(h.nodes.get('progressPane').hidden, false);
  assert.equal(h.nodes.get('nav-progress').attrs['aria-current'], 'page');
});

test('Every Reading and Listening library opens the requested type without starting a mock', () => {
  const h = harness(), opened = []; let left = 0;
  h.win.ReadingPractice = { open: request => opened.push(request), leave: () => left++ };
  h.controller.start();
  for (const [key, route] of Object.entries(routes).filter(([, r]) => r.readingLibrary)) {
    h.controller.activate(key);
    assert.equal(opened.at(-1).libraryId, route.readingLibrary);
    assert.equal(opened.at(-1).mockOnly, false);
    assert.equal(h.nodes.get('readingPane').hidden, false);
    assert.equal(h.nodes.get('nav-practice-hub').attrs['aria-current'], 'page');
  }
  assert.equal(left, 6);
  h.controller.activate('reading', { readingRequest: { mockId: 'practice-mock-4' } });
  assert.equal(opened.at(-1).mockId, 'practice-mock-4');
  assert.equal(opened.at(-1).mockOnly, true);
  assert.equal(h.nodes.get('nav-saved-results').attrs['aria-current'], 'page');
});

test('Switching sections preserves draft nodes, cursor position and scroll, with only one active pane', () => {
  const h = harness(); h.controller.start();
  const editor = { value: 'My unfinished essay', selectionStart: 12 };
  h.nodes.get('practiceScreen').appendChild(editor);
  h.nodes.get('practiceScreen').scrollTop = 140;
  h.controller.activate('practice'); h.controller.activate('vocab'); h.controller.activate('swt'); h.controller.activate('practice');
  assert.equal(h.nodes.get('practiceScreen').children[0], editor);
  assert.equal(editor.selectionStart, 12);
  assert.equal(h.nodes.get('practiceScreen').scrollTop, 140);
  assert.deepEqual(Object.values(routes).filter(route => !h.nodes.get(route.pane).hidden).map(route => route.pane), ['practiceScreen']);
  assert(h.doc.body.classList.contains('has-active-practice'));
  h.controller.activate('dashboard');
  assert(!h.doc.body.classList.contains('has-active-practice'));
});

test('Back and Forward restore the section without adding history entries or routing after sign-out', () => {
  const h = harness(); h.controller.start();
  h.controller.activate('swt'); h.controller.activate('practice');
  const historySize = h.visited.length;
  h.win.location.hash = '#/swt'; h.events.popstate(); h.events.hashchange();
  assert.equal(h.controller.current(), 'swt'); assert.equal(h.visited.length, historySize);
  h.win.location.hash = '#/essays'; h.events.popstate();
  assert.equal(h.controller.current(), 'practice');
  h.controller.reset(); h.win.location.hash = '#/vocabulary'; h.events.hashchange();
  assert.equal(h.controller.current(), null);
  assert.equal(routeFromHash('#/unexpected-route'), 'practice-hub');
});

test('Mobile navigation moves focus to the active item and Escape returns it to the menu button', () => {
  const h = harness(); h.controller.start();
  h.nodes.get('portalMenuToggle').handlers.click();
  assert(h.doc.body.classList.contains('portal-menu-open'));
  assert.equal(h.doc.activeElement, h.nodes.get('nav-dashboard'));
  h.docEvents.keydown({ key: 'Escape' });
  assert(!h.doc.body.classList.contains('portal-menu-open'));
  assert.equal(h.nodes.get('portalMenuToggle').attrs['aria-expanded'], 'false');
  assert.equal(h.doc.activeElement, h.nodes.get('portalMenuToggle'));
});

test('An active mock blocks portal routes, browser history and menu controls until submission', () => {
  const h=harness(); let active=false, left=0;
  h.win.PortalExamMode={isActive:()=>active,reset:()=>{active=false;}};
  h.win.ReadingPractice={open(){},leave(){left++;},reset(){}};
  h.controller.start(); h.controller.activate('reading'); active=true;
  assert.equal(h.controller.activate('spoken-text'),'reading');
  assert.equal(h.controller.current(),'reading'); assert.equal(left,0);
  assert.equal(h.nodes.get('readingPane').hidden,false); assert.equal(h.nodes.get('writingLabScreen').hidden,true);
  h.win.location.hash='#/essays'; h.events.popstate();
  assert.equal(h.win.location.hash,'#/reading'); assert.equal(h.controller.current(),'reading');
  h.nodes.get('portalMenuToggle').handlers.click(); assert(!h.doc.body.classList.contains('portal-menu-open'));
  active=false; h.controller.activate('progress'); assert.equal(h.controller.current(),'progress');
  active=true; h.controller.reset(); assert.equal(active,false);
});


function storage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) || null, setItem: (key, val) => values.set(key, val), removeItem: key => values.delete(key) };
}
const draft = { view: 'write', writeStep: 2, essayText: 'A response with meaningful progress.', questionText: 'Discuss the benefits of public transport.', questionTitle: 'Transport', questionSource: 'custom', sampleBand: '7', timerEnabled: true, timerStartedAt: 12345 };

test('Unsubmitted essays recover after a new session and never appear in another account', () => {
  const local = storage();
  assert(createDraftStore(local).write(' Student@Example.com ', draft));
  const nextSession = createDraftStore(local);
  assert.equal(nextSession.read('student@example.com').essayText, draft.essayText);
  assert.equal(nextSession.read('student@example.com').questionText, draft.questionText);
  assert.equal(nextSession.read('student@example.com').sampleBand, '7');
  assert.equal(nextSession.read('student@example.com').timerStartedAt, 12345);
  assert.equal(nextSession.read('another-student'), null);
  assert.equal(nextSession.write('', draft), false);
  assert.equal(nextSession.write('student@example.com', { ...draft, view: 'results' }), false);
  assert.equal(nextSession.read('student@example.com').essayText, draft.essayText);
  nextSession.remove('student@example.com');
  assert.equal(nextSession.read('student@example.com'), null);
});

test('Unavailable, malformed and older draft storage cannot crash the editor or claim a successful save', () => {
  const denied = createDraftStore({ getItem() { throw Error('Denied'); }, setItem() { throw Error('Full'); }, removeItem() { throw Error('Denied'); } });
  assert.equal(denied.read('student'), null); assert.equal(denied.write('student', draft), false);
  assert.doesNotThrow(() => denied.remove('student'));
  const local = storage(), store = createDraftStore(local);
  store.write('student', draft);
  const key = [...local.values.keys()][0];
  local.setItem(key, '{broken'); assert.equal(store.read('student'), null);
  local.setItem(key, JSON.stringify({ version: 0, essayText: 'old' })); assert.equal(store.read('student'), null);
  local.setItem(key, JSON.stringify({ version: 1, ...draft, writeStep: 500, sampleBand: '12', timerStartedAt: 'bad', questionTitle: {} }));
  assert.equal(store.read('student').writeStep, 1);
  assert.equal(store.read('student').sampleBand, '9');
  assert.equal(store.read('student').timerStartedAt, null);
  assert.equal(store.read('student').questionTitle, '');
});

const source = fs.readFileSync(path.join(__dirname, '../public/index.js'), 'utf8');
function fn(name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
test('The Home resume banner does not depend on the removed duplicate essay card', () => {
  const nodes = Object.fromEntries(['portalResume', 'portalResumeTitle', 'portalResumeDetail', 'portalPracticeResume'].map(id => [id, {}]));
  nodes.portalResumeButton = { firstChild: { textContent: '' } };
  const ctx = { document: { getElementById: id => nodes[id] }, portalResumeTarget: null };
  vm.createContext(ctx);
  vm.runInContext(fn('applyPortalResumeCandidate') + ';applyPortalResumeCandidate({engine:"essay",title:"Essay draft",detail:"Topic",subdetail:"2 words saved"});', ctx);
  assert.equal(nodes.portalResume.hidden, false);
  assert.match(nodes.portalResumeDetail.textContent, /Topic/);
  assert.equal(nodes.portalPracticeResume.hidden, false);
});
test('Returning to a running assessment or an existing editor does not reset or render over it', () => {
  for (const view of ['write', 'loading', 'results']) {
    let rendered = 0;
    const state = { view, essayText: 'Do not erase this', timerStartedAt: 42 };
    const ctx = { practiceState: state, practiceSubmissionPending: view === 'loading',
      savePortalEssayDraft() {}, refreshPracticeHistory() {}, portalWorkspace: { activate() {} },
      renderPracticeHistory() {}, updatePracticeStats() {},
      renderPracticeMain() { rendered++; }, document: { getElementById: () => ({ children: [{}] }) } };
    vm.createContext(ctx); vm.runInContext(fn('openPractice'), ctx); ctx.openPractice();
    assert.equal(ctx.practiceState.view, view); assert.equal(ctx.practiceState.essayText, state.essayText);
    assert.equal(ctx.practiceState.timerStartedAt, 42); assert.equal(rendered, 0);
  }
});

test('A save scheduled by one account cannot write its draft under the next account', () => {
  const calls = [], status = { dataset: {} };
  const ctx = { currentUserId: 'first', practiceState: { ...draft }, portalDraftTimer: 1, portalDraftRevision: 0,
    portalDraftStore: { write: (...args) => { calls.push(args); return true; } },
    clearTimeout() {}, document: { getElementById: () => status } };
  vm.createContext(ctx); vm.runInContext(fn('savePortalEssayDraft'), ctx);
  ctx.savePortalEssayDraft();
  ctx.currentUserId = ''; ctx.savePortalEssayDraft();
  ctx.currentUserId = 'second'; ctx.practiceState = { view: 'welcome', essayText: '' }; ctx.savePortalEssayDraft();
  assert.equal(calls.length, 1); assert.equal(calls[0][0], 'first');
  assert.equal(status.textContent, 'Draft saved on this device');
});


test('NAV-09: Exact question links round-trip stable IDs, mode and browser list context',()=>{
 const {questionHash,requestFromHash}=require('../public/portal-workspace');
 const hash=questionHash('reading-dropdown',{question:'v1:reading/8',attempt:'saved-a'}),context={queue:['v1:reading/8','v1:reading/18'],query:'Bird',page:2};
 const options=requestFromHash(hash,{practice:{hash,context}});
 assert.equal(options.readingRequest.practiceUid,'v1:reading/8');assert.equal(options.readingRequest.attemptId,'saved-a');assert.deepEqual(options.readingRequest.context,context);assert(options.readingRequest.navigation);
 const listening=requestFromHash(questionHash('spoken-text',{question:'sst-18',mode:'exam'}));
 assert.equal(listening.labRequest.testId,'sst-18');assert.equal(listening.labRequest.mode,'exam');
 assert.equal(requestFromHash('#/speaking-ra?question=ra-8').speakingRequest.questionId,'ra-8');
 assert.equal(requestFromHash('#/reading-dropdown?view=list').readingRequest.library,true);
 assert.equal(requestFromHash(hash,{practice:{hash:'another-account-route',context}}).readingRequest.context,undefined);
});
test('NAV-09: Back and Forward restore question changes inside the same task once, without creating a new attempt',()=>{
 const h=harness(),opened=[];h.win.ReadingPractice={open:r=>opened.push(r),leave(){}};h.controller.start();
 h.controller.activate('reading-dropdown');h.win.PortalQuestionNavigation.update({question:'8',attempt:'a8'});h.win.PortalQuestionNavigation.update({question:'18',attempt:'a18'});
 const before=opened.length;h.win.location.hash='#/reading-dropdown?question=8&attempt=a8';h.events.popstate();h.events.hashchange();
 assert.equal(opened.length,before+1);assert.equal(opened.at(-1).attemptId,'a8');assert(opened.at(-1).navigation);
 h.win.location.hash='#/reading-dropdown?question=18&attempt=a18';h.events.popstate();assert.equal(opened.at(-1).attemptId,'a18');
});


test('NAV-16: Browser list context cannot cross account boundaries',()=>{
 const {requestFromHash}=require('../public/portal-workspace'),hash='#/reading-dropdown?view=list',context={query:'Private saved search',queue:['8','18']},state={practice:{hash,owner:'alice',context}};
 assert.deepEqual(requestFromHash(hash,state,'alice').readingRequest.context,context);
 assert.equal(requestFromHash(hash,state,'bob').readingRequest.context,undefined);
});


test('Speaking deep links preserve timed and untimed modes without changing Listening modes',()=>{
 const {questionHash,requestFromHash}=require('../public/portal-workspace');
 for(const mode of ['timed','untimed'])assert.equal(requestFromHash(questionHash('speaking-rts',{question:'rts-1',mode})).speakingRequest.mode,mode);
 assert.equal(requestFromHash(questionHash('spoken-text',{question:'sst-1',mode:'practice'})).labRequest.mode,'practice');
});

test('Back during a protected practice set keeps the active attempt in the URL',()=>{
 const h=harness('#/practice-sets');
 h.controller.start();
 h.controller.activate('listening-practice-set');
 h.win.PortalQuestionNavigation.rememberPracticeSet('saved-dictation');
 const attemptHash=h.win.location.hash;
 h.win.PortalExamMode={isActive:()=>true};
 h.win.location.hash='#/practice-sets';
 h.events.popstate();
 assert.equal(h.controller.current(),'listening-practice-set');
 assert.equal(h.win.location.hash,attemptHash);
});

test('Legacy writing start links give way to the same editor without a Back loop',()=>{
 const {questionHash,requestFromHash}=require('../public/portal-workspace');
 for(const [section,question] of [['practice','essay/one'],['swt',123]]){
  const legacy=questionHash(section,{question,ready:true,mode:'untimed'});
  const h=harness(legacy);h.visited.push(legacy);h.controller.start();
  const route=requestFromHash(legacy);
  assert.equal((route.swtRequest||route.essayRequest).ready,true);
  const count=h.visited.length;
  h.win.PortalQuestionNavigation.update({question,mode:'untimed'});
  assert.equal(h.visited.length,count);
  assert.equal(h.win.location.hash,questionHash(section,{question,mode:'untimed'}));
  h.win.PortalQuestionNavigation.update({question:'another',mode:'untimed'});
  assert.equal(h.visited.length,count+1);
 }
});
