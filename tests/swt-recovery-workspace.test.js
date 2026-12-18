'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {parseHTML}=require('linkedom');
const source=fs.readFileSync(require.resolve('../public/practice-writing-workspace.js'),'utf8');
const studio=require('../public/practice-studio');
const next=()=>new Promise(resolve=>setImmediate(resolve));
const response='A saved response about the workforce.';
const pending={passageId:7,assessmentId:'receipt-A',createdAt:'2026-12-16T00:00:00Z',text:response,status:'recovering'};

function workspace({rows=[],draft=response,clock,history=[],ready=async()=>{}}={}){
 const {document,window}=parseHTML(`<html><body><section id="swtPane">
 <section id="swtPracticeScreen" class="active"><div id="swtQuestionNavigation"></div><h2 id="swtReadHeading"></h2>
 <div id="timerState"></div><button id="timerToggle"></button><span id="timerDisplay"></span><textarea id="summaryInput"></textarea></section>
 <section id="swtResultsScreen"></section></section></body></html>`);
 const el=id=>document.getElementById(id),storage=new Map(),events=[],nav=[],retries=[],submits=[],opened=[];
 const passage={id:7,title:'Independent work',text:'Independent work changes over time.'};
 const progress={history:{7:history},summaries:{7:{text:draft}}};
 if(clock)storage.set('swt-response-clock:7',JSON.stringify(clock));
 const ctx={document,currentPassageId:1,currentUserId:'synthetic',sessionToken:'test',passages:[passage],Event:window.Event,
  SwtStudentFeedback:require('../public/swt-feedback'), PracticeStudio:studio, portalWorkspace:{current:()=> 'swt'},attempted:new Set(),swtPassageAt:i=>i===1?passage:null,
  getPteStorageKey:s=>s,sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
  addEventListener:window.addEventListener.bind(window),localAccountProgress:()=>progress,LocalStore:{get:()=>null},
  swtNavigationPositions:()=>[1], PortalQuestionNavigation:{update:data=>nav.push(data)}, openSavedSwtResponse:data=>opened.push(data),
  SwtRecovery:{outstanding:()=>rows,retry:async id=>{retries.push(id);},ready},
  showSwtScreen(id){for(const e of ['swtPracticeScreen','swtResultsScreen','swtQuestionLibrary'])el(e)?.classList.toggle('active',id===e);},
  loadPassage(){el('summaryInput').value=progress.summaries[7].text;},
  timerOn:false,timerSeconds:0,TIMER_START_SECONDS:600,startTimer:()=>events.push('start'),stopTimer:()=>events.push('stop'),
  scoreSummary:()=>submits.push(el('summaryInput').value), practiceStorage:{isDurable:()=>true},
  renderTimer(){},toast(){},backToEssayQuestions(){},navResultsPassage(){},startExamSimulator(){},renderPracticeMain(){},
  reattemptPractice(){},viewPracticeAttempt(){},moveEssayQuestion(){},startNewPractice(){}};
 ctx.window=ctx;
 vm.runInNewContext(source,ctx);
 ctx.loadPassage(1);
 return {el,rows,ctx,events,nav,opened,retries,submits,passage,progress,api:ctx.PracticeWritingWorkspace,
  clock:()=>JSON.parse(storage.get('swt-response-clock:7')),
  change:()=>window.dispatchEvent(new window.Event('pte:swt-recovery'))};
}

test('Outstanding SWT responses can be read and retried without replacing a different draft',async()=>{
 const h=workspace({draft:'My new draft',rows:[{...pending,text:'<b>Original</b>'},{...pending,passageId:9,text:'other question'}]});
 const history=h.el('swtPreviousAttempts');
 assert.match(history.textContent,/Retrying automatically/);
 assert.doesNotMatch(history.textContent,/other question|Submitted|Attempt 1/);
 assert.equal(history.querySelector('details p').textContent,'<b>Original</b>');
 assert.equal(history.querySelector('details b'),null);
 assert.equal(history.querySelector('[data-swt-retry]'),null);
 h.rows[0].status='held';h.change();
 assert.match(history.textContent,/Needs review/);
 assert.equal(history.querySelector('[data-swt-retry]'),null);
 h.rows[0].retryable=true;h.change();
 assert.match(history.textContent,/Retry available/);
 const button=history.querySelector('[data-swt-retry]');
 button.click();button.click();
 await next();
 assert.deepEqual(h.retries,['receipt-A']);
 assert.equal(h.el('summaryInput').value,'My new draft');
 assert.equal(h.progress.history[7].length,0);
 h.rows.length=0;
 button.click();
 h.change();
 assert.deepEqual(h.retries,['receipt-A']);
 assert.equal(history.querySelector('[data-swt-retry]'),null);
});

test('A reviewed result replaces the pending preview with the estimate from the saved marks',async()=>{
 const h=workspace({rows:[{...pending,preview:{estimate90:38}}]});
 const history=h.el('swtPreviousAttempts');
 assert.match(history.textContent,/Provisional 38\/90 · Retrying automatically/);
 h.rows.length=0;
 const saved={timestamp:pending.createdAt,assessmentId:pending.assessmentId,text:response,
  raw_score:6,trait_scores:{form:1,content:2,grammar:1,vocabulary:2},overall_score:null,
  practiceStandard:{status:'review'}};
 h.progress.history[7].push(saved);
 h.change();
 assert.match(history.textContent,/Provisional 63\/90 · Needs review/);
 assert.doesNotMatch(history.textContent,/38\/90/);
 await h.api.openSwtMenu();
 assert.match(h.el('swtQuestionRows').textContent,/Provisional 63\/90 · Needs review/);
 assert.equal(saved.overall_score,null);
 saved.source_identity={passage_sha256:'another-version'};
 h.change();
 assert.doesNotMatch(h.el('swtQuestionRows').textContent,/Provisional/);
});

test('A matching receipt stops the active SWT timer and clears its persisted deadline',()=>{
 const h=workspace({clock:{enabled:true,seconds:320,response:true,mode:'timed',endsAt:Date.now()+320000}});
 h.api.swtAccepted(7,'A previous answer');
 assert.equal(h.ctx.timerOn,true);
 h.api.swtAccepted(7,response);
 assert.equal(h.ctx.timerOn,false);
 assert.equal(h.api.swtRemainingSeconds(),null);
 assert.equal(h.api.swtDeadlineReached(),false);
 assert.equal(h.clock().enabled,false);
 assert.equal(h.clock().endsAt,undefined);
});

test('Expired deadlines wait for receipts on reload and never resubmit a saved response',async()=>{
 const clock={enabled:true,response:true,endsAt:Date.now()-20};
 let release;
 const h=workspace({clock,ready:()=>new Promise(resolve=>{release=resolve;})});
 await next();
 assert.equal(h.submits.length,0);
 h.rows.push(pending);
 release();
 await next();
 assert.equal(h.submits.length,0);
 assert.equal(h.clock().enabled,false);
 const untouched=workspace({clock});
 await next();
 assert.deepEqual(untouched.submits,[response]);
});

test('SWT feedback prefers the newest confirmed submission even if another review completed later',async()=>{
 const history=[
  {text:response,timestamp:'2026-12-19',practiceStandard:{status:'review'},overall_score:null},
  {text:'older submission',timestamp:'2026-12-18',assessmentSubmittedAt:'2026-12-14',overall_score:55},
  {text:response,timestamp:'2026-12-17',assessmentSubmittedAt:'2026-12-16',overall_score:74}
 ];
 const h=workspace({history});
 await h.api.openSwtMenu();
 const rows=h.el('swtQuestionRows');
 assert.match(rows.textContent,/74 \/ 90/);
 rows.querySelector('[data-swt-feedback]').click();
 await next();
 assert.equal(h.opened[0].timestamp,'2026-12-17');
 h.api.showLatestSwtFeedback(h.passage,response,true,'2026-12-20');
 assert.equal(h.nav.at(-1).attempt,'2026-12-20');
 assert.ok(h.el('swtResultsScreen').querySelector('[data-timestamp="2026-12-19"]'));
});

test('An existing receipt disarms an unexpired response clock on reload, without touching a different draft',()=>{
 const clock={enabled:true,response:true,endsAt:Date.now()+20000};
 const matching=workspace({clock,rows:[pending]});
 assert.equal(matching.events.includes('start'),false);
 assert.equal(matching.clock().enabled,false);
 const changed=workspace({clock,rows:[pending],draft:'Fresh response'});
 changed.change();
 assert.equal(changed.clock().enabled,true);
 assert.equal(changed.el('summaryInput').value,'Fresh response');
});

test('An account switch while waiting for history cancels auto submission',async()=>{
 let release;
 const h=workspace({clock:{enabled:true,response:true,endsAt:Date.now()-1000},ready:()=>new Promise(resolve=>{release=resolve;})});
 h.ctx.sessionToken='changed';
 release();
 await next();
 assert.equal(h.submits.length,0);
});
