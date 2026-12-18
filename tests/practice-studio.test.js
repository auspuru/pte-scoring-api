'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const {createHash} = require('node:crypto');
const studio = require('../public/practice-studio'), catalogue = require('../public/practice-catalogue');
const workspace = require('../public/portal-workspace');
const source = fs.readFileSync(path.join(__dirname, '../public/index.js'), 'utf8');

test('Shared feedback separates date-free question context from the original question and scores', () => {
  const heading=studio.feedbackHeading({task:'Write From Dictation',number:87,date:'2026-12-01T18:00:00Z'});
  const question=studio.feedbackQuestion('<p>Listen to the original recording.</p>');
  const scores=studio.feedbackScore({mark:'0 / 13',estimate:'10 / 90',status:'Review <these words>'});
  assert.match(heading,/Write From Dictation · #87/);
  assert.doesNotMatch(heading,/2026|Brisbane|Task mark/);
  assert.match(question,/<h3>Original question<\/h3><p>Listen to the original recording.<\/p>/);
  assert.match(scores,/Task mark 0 \/ 13/);
  assert.equal((scores.match(/10 \/ 90/g)||[]).length,1);
  assert.match(scores,/Practice score 10 \/ 90/);
  assert.match(scores,/Review &lt;these words&gt;/);
  const pending=studio.feedbackScore({status:'Feedback pending'});
  assert.match(pending,/role="status">Feedback pending/);
  assert.doesNotMatch(pending,/Task mark|Practice score/);
});

test('PTE practice score labels use the same marks and pending states in visual and accessible text',()=>{
  const context={window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/pte-estimate-display.js'),'utf8'),context);
  const display=context.window.PteEstimateDisplay;
  const swt=display.render(70,85,{swtItem:true});
  assert.match(swt,/aria-label="Reading practice score: 70 out of 90"/);
  assert.match(swt,/aria-label="SWT item score: 85 out of 90"/);
  assert.match(swt,/Pearson determines official scores/);
  const missing=display.render(0,null);
  assert.match(missing,/aria-label="Reading practice score: 0 out of 90"/);
  assert.match(missing,/aria-label="Writing practice score: pending"/);
  assert.doesNotMatch(swt+missing,/estimat/i);
});

test('Task navigation uses the catalogue routes and identifies exactly one current task', () => {
  for (const group of catalogue.groups) for (const task of group.tasks) {
    const html = studio.navigation(group.id, task.route);
    assert.deepEqual([...html.matchAll(/data-studio-route="([^"]+)"/g)].map(m => m[1]), ['practice-hub', ...group.tasks.map(t => t.route)]);
    assert.equal([...html.matchAll(/aria-current="page"/g)].length, 1);
    assert(html.includes('data-studio-route="'+task.route+'" aria-current="page"'));
    assert(workspace.routes[task.route], task.route);
    assert.doesNotMatch(html, /data-studio-route="mock/);
  }
});

test('Delegated navigation reaches the actual portal dispatcher, including all speaking and reading lazy routes', async () => {
  const calls = [], nodes = new Map(), listeners = {};
  const doc = {querySelectorAll: () => [], addEventListener: (name, fn) => {listeners[name] = fn;}, getElementById: id => {
    if (!nodes.has(id)) nodes.set(id, {innerHTML:''}); return nodes.get(id);
  }};
  let active;
  const context = {speakingAccessUser:'pppp',speakingAccessEnabled:true,currentUserId:'pppp', PortalWorkspace: workspace, window:{}, document:doc, savePortalEssayDraft(){},
    portalWorkspace:{activate(route){active=route;return route;},current:()=>active},
    ensureReadingRuntimeLoaded:async()=>({open:request=>calls.push(['reading',request.libraryId])}),
    ensureSpeakingRuntimeLoaded:async()=>({open:type=>calls.push(['speaking',type])}),
    openPractice:()=>calls.push(['essay']), portalCatalogue:{openPractice:()=>calls.push(['hub'])}, toast(error){throw Error(error);}};
  vm.createContext(context);
  const start=source.indexOf('function switchSection('),end=source.indexOf('\n}\n',start);
  const helper=source.indexOf('function canUseSpeaking(');
  vm.runInContext(source.slice(helper,source.indexOf('\n',helper))+'\n'+source.slice(start,end+2),context);
  studio.install({document:doc,switchSection:route=>context.switchSection(route)});
  for (const group of catalogue.groups.filter(g=>g.id!=='listening')) for (const task of group.tasks) {
    const button={disabled:false,dataset:{studioRoute:task.route}};
    listeners.click({target:{closest:()=>button}});
    await new Promise(resolve=>setImmediate(resolve));
    if(group.id==='speaking') assert.deepEqual(calls.at(-1),['speaking',workspace.routes[task.route].speakingType]);
    else if(group.id==='reading') assert.deepEqual(calls.at(-1),['reading',task.type]);
    else if(task.route==='practice') assert.deepEqual(calls.at(-1),['essay']);
    else assert.equal(active,'swt');
  }
});

test('Recording locks disable task buttons; delegated clicks reject disabled and unknown routes', () => {
  const locked=studio.navigation('speaking','speaking-ra',{disabled:true});
  assert.equal([...locked.matchAll(/ disabled/g)].length,7);
  const calls=[],listeners={},node={dataset:{studioNavigation:'writing',studioActive:'swt'}};
  const doc={querySelectorAll:()=>[node],addEventListener:(name,fn)=>{listeners[name]=fn;}};
  const env={document:doc,switchSection:route=>calls.push(route)};
  studio.install(env); const listener=listeners.click; studio.install(env);
  assert.equal(listener,listeners.click);assert.match(node.innerHTML,/data-studio-route="swt" aria-current/);
  for(const button of [{disabled:true,dataset:{studioRoute:'speaking-rs'}},{disabled:false,dataset:{studioRoute:'invalid'}},{disabled:false,dataset:{studioRoute:'practice'}}]) listener({target:{closest:()=>button}});
  assert.deepEqual(calls,['practice']);
  assert.doesNotMatch(studio.heading('Writing','<img src=x>','A & B'),/<img/);
});

test('Task chooser starts collapsed and closes on selection or Escape without trapping focus', () => {
  const html = studio.navigation('reading', 'reading-dropdown');
  assert.match(html, /<details class="practice-studio-switcher"><summary>Change task<\/summary>/);
  const calls = [], listeners = {};
  let focused = false;
  const chooser = {open:true, querySelector: () => ({focus(){focused=true;}})};
  const button = {dataset:{studioRoute:'reading-wordbank'}, closest:()=>chooser};
  studio.install({document:{querySelectorAll:()=>[],addEventListener:(type,fn)=>{listeners[type]=fn;}},switchSection:route=>calls.push(route)});
  listeners.click({target:{closest:()=>button}});
  assert.equal(chooser.open,false); assert.deepEqual(calls,['reading-wordbank']);
  chooser.open=true;
  listeners.keydown({key:'Tab',target:{closest:()=>chooser}});
  assert.equal(chooser.open,true);
  listeners.keydown({key:'Escape',target:{closest:()=>chooser}});
  assert.equal(chooser.open,false); assert.equal(focused,true);
});

test('Essay optional panels preserve the saved response, word counter and scoring control outside disclosures', () => {
  const start=source.indexOf('function writeView()'), end=source.indexOf('\nfunction setQuestionSource(',start);
  const context={window:{PracticeStudio:studio},practiceState:{writeStep:2,essayText:'My saved response & example',questionText:'A < B',sampleBand:'8'},
    PRACTICE_TIMER_LIMIT_MIN:20,escapeHtml:s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;'),practiceSampleBand:v=>v};
  vm.createContext(context); vm.runInContext(source.slice(start,end),context);
  const html=context.writeView(), panels=[...html.matchAll(/<details\b[^>]*>[\s\S]*?<\/details>/g)].map(m=>m[0]);
  assert.equal(panels.length,2); assert(html.includes("ipt-writing-goals"));
  assert(panels.every(p=>!/<details[^>]*\bopen\b/.test(p)));
  assert(panels.some(p=>p.includes('id="practiceSampleBand"')));
  assert(panels.some(p=>p.includes('id="practiceTemplateOverlapGuidance"')));
  const main=panels.reduce((remaining,p)=>remaining.replace(p,''),html);
  assert.match(main,/id="practiceEssayInput"[^>]*>My saved response &amp; example<\/textarea>/);
  assert.match(main,/id="practiceWordCount"/); assert.match(main,/id="practiceSubmitBtn"/);
  assert.match(main,/A &lt; B/);
});

test('Shared UI and deferred practice runtimes are fingerprinted and loaded in dependency order', () => {
  const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
  for(const name of ['practice-studio.js','practice-studio.css','reading-practice.js','speaking-start-cue.js','speaking-images.js','speaking-practice.js','speaking-mock-client.js','speaking-mock.css','portal-calm.css']) {
    const hash=createHash('sha256').update(fs.readFileSync(path.join(__dirname,'../public',name))).digest('hex').slice(0,12);
    assert((name.startsWith('practice-studio')||name.endsWith('.css')?html:source).includes(name+'?v=sha256-'+hash),name+' must invalidate older immutable browser copies');
  }
  assert(html.indexOf('practice-catalogue.js?')<html.indexOf('practice-studio.js?'));
  assert(html.indexOf('practice-studio.js?')<html.indexOf('index.min.js?'));
});

test('Saved navigation preserves empty, stale and stable ordered selections',()=>{
 const {selectedQueue}=require('../public/practice-studio'),items=[{id:'a'},{id:'b'},{id:'c'}];
 for(const ids of [undefined,null,[],['b'],['removed']])assert.deepEqual(selectedQueue(items,ids,'a'),[]);
 assert.deepEqual(selectedQueue(items,['c','removed','a','c'],'a'),[]);
 assert.deepEqual(selectedQueue(items,['c','a','c'],'a').map(q=>q.id),['c','a']);
});

test('Shared practice dock and attempt history retain exact result actions and escape saved metadata',()=>{
 const toolbar=studio.questionToolbar({title:'Read <Aloud>',position:'Question 2 of 5',mode:'Timed practice',status:'In progress',actions:'<button data-native-action="next">Next</button>'});
 assert.match(toolbar,/Read &lt;Aloud&gt;/);assert.match(toolbar,/Question 2 of 5/);assert.match(toolbar,/data-native-action="next"/);
 const history=studio.attemptHistory([{id:'saved-1',label:'Attempt 1',date:'4 Nov',mode:'Timed',status:'<img src=x>',actions:'<button data-native-attempt="saved-1">Answer &amp; feedback</button>'}]);
 assert.match(history,/data-practice-attempt="saved-1"/);assert.match(history,/data-native-attempt="saved-1"/);assert.doesNotMatch(history,/<img|4 Nov|Brisbane/);assert.match(history,/Previous attempts/);
});

test('Shared SWT library renderer provides one accessible structure with escaped question metadata and separate actions',()=>{
 const studio=require('../public/practice-studio');
 const rows=studio.libraryRows([{id:'<unsafe>',number:7,title:'<script>',status:'Completed · 2 saved attempts',actions:'<button data-fresh="yes">Practise →</button><button data-resume="draft">Resume draft</button>'}]);
 assert.match(rows,/practice-library-number">#7<\/small>/);assert.match(rows,/data-question-key="&lt;unsafe&gt;"/);
 assert.equal(studio.matchesQuestionNumber("#7",7),true);assert.equal(studio.matchesQuestionNumber("#7",70),false);assert.equal(studio.matchesQuestionNumber("title",7),null);assert.match(rows,/<h3>&lt;script&gt;<\/h3>/);assert.doesNotMatch(rows,/<script>/);assert.match(rows,/role="group"/);assert.match(rows,/data-fresh/);assert.match(rows,/data-resume/);
 for(const skill of ['Speaking','Writing','Reading','Listening']){const html=studio.questionLibrary({skill,title:'Task',rows,search:'"<',total:1});assert.match(html,/practice-question-library/);assert.match(html,/Find a question/);assert.match(html,/Show<select/);assert.match(html,/value="&quot;&lt;"/);assert.match(html,/Not attempted/);assert.match(html,/Completed/);}
 assert.match(studio.libraryRows([]),/role="status"/);
});

test('Legacy embedded Listening uses the same versioned shared renderer and styles',()=>{
 const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'public/writing-lab.html'),'utf8');
 for(const file of ['practice-studio.js','practice-studio.css','listening-studio.js']){const hash=createHash('sha256').update(fs.readFileSync(path.join(root,'public',file))).digest('hex').slice(0,12);assert(html.includes('/'+file+'?v=sha256-'+hash),file);}
 assert(html.indexOf('/practice-studio.js?')<html.indexOf('/listening-studio.js?'));
});


test('Question list scores use the newest saved result, including zero and pending, without changing history',()=>{
 const attempts=[{id:'best',date:10,scores:{total:26}},{id:'recent',date:30,scores:{total:0}},{id:'middle',date:20,scores:{total:18}}],before=JSON.stringify(attempts);
 assert.equal(studio.latestWritingScore(attempts,'essay'),'Latest score: 0 / 26');
 assert.match(studio.latestWritingScore([...attempts,{date:40,score_provisional:true,scores:{total:26}}],'essay'),/^Latest attempt: Score pending/);
 assert.match(studio.latestWritingScore([{date:40,scores:{total:null}}],'essay'),/^Latest score unavailable/);
 assert.match(studio.latestWritingScore([{timestamp:20,trait_scores:{content:3,form:1,grammar:2,vocabulary:2},overall_score:80}],'swt'),/^Latest score: 8 \/ 9/);
 assert.match(studio.latestWritingScore([{timestamp:20,overall_score:70}],'swt'),/^Latest score: 70 \/ 90$/);
 assert.equal(studio.latestWritingScore([],'essay'),'');assert.equal(JSON.stringify(attempts),before);
 const html=studio.libraryRows([{id:'q',number:1,title:'Essay',latestScore:'Latest score: <unsafe>',actions:'<button>Practise</button>'}]);assert.match(html,/practice-library-score/);assert(!html.includes('<unsafe>'));
});
test('Essay attempt matching uses the actual prompt and retains legacy ID-only records without title collisions',()=>{
 const q={id:'seed_0',question:'Discuss libraries and digital learning.'},rows=[{id:'current',questionId:'seed_0',questionText:q.question},{id:'legacy',questionId:'old-seed',questionText:'Discuss libraries and  digital learning.'},{id:'id-only',questionId:'seed_0'},{id:'reused-id',questionId:'seed_0',questionText:'Discuss a different topic.'},{id:'same-title',questionTitle:'Same title',questionText:'Another question.'}];
 assert.deepEqual(studio.essayAttempts(q,rows).map(a=>a.id),['current','legacy','id-only']);
});


test('New only uses catalogue markers and dated releases in the Brisbane calendar', () => {
 const now=Date.parse('2026-11-23T14:01:00Z');
 assert.equal(studio.isNewQuestion({id:940519,badge:'NEW'},now),true);
 assert.equal(studio.isNewQuestion({id:'pred26-user-sst-01',badge:'NEW'},now),true);
 assert.equal(studio.isNewQuestion({id:940519,badge:''},now),false);
 assert.equal(studio.isNewQuestion({id:'rl-user-20261123-165'},now),true);
 assert.equal(studio.isNewQuestion({id:'rl-user-20261123-165'},now-86400000),false);
 assert.equal(studio.isNewQuestion({id:'di-user-2026111714'},now),true);
 assert.equal(studio.isNewQuestion({id:'di-pred-3000114'},now),true);
 assert.equal(studio.isNewQuestion({id:'di-pred-3000195'},now),false);
 assert.equal(studio.isNewQuestion({id:'di-ipt-di-20261106-01'},now),true);
 assert.equal(studio.isNewQuestion({id:'seed_35',addedOn:'2026-11-24'},now),true);
 assert.equal(studio.isNewQuestion({id:'seed_35',addedOn:'2026-11-11'},now),true);
 assert.equal(studio.isNewQuestion({id:'seed_35',addedOn:'2026-11-10'},now),false);
 assert.equal(studio.isNewQuestion({id:'seed_35',addedOn:'2026-11-25'},now),false);
 assert.equal(studio.isNewQuestion({id:'seed_35',addedOn:'2026-11-31'},now),false);
 assert.equal(studio.isNewQuestion({id:'RFIB_016'},now),false);
 assert.match(studio.questionLibrary({task:'swt'}),/role="switch" aria-checked="false" data-library-new-only>New only/);
 assert.match(studio.libraryRows([{id:940519,number:1,title:'Sample',badge:'NEW',actions:''}]),/data-question-new="true"/);
});
