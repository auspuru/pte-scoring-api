'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../public/index.js'),'utf8');
const navigation=source.slice(source.indexOf('function saveEssayQuestionDraft('),source.indexOf('function renderPracticeMain()'));
test('Essay navigation restores separate drafts and blocks a move when saving fails',async()=>{
 const data={},ctx={essays:[{id:'a',question:'First question'},{id:'b',question:'Second question'}],practiceSubmissionPending:false,currentUserId:'alice',sessionToken:'alice-token',savePortalEssayDraft:()=>true,
 practiceState:{view:'write',questionSource:'library',selectedQuestionId:'a',essayText:'First draft',timerStartedAt:123},
 document:{getElementById:()=>null},stopLoadingMessages(){},startLoadingMessages(){},getPteStorageKey:k=>'alice:'+k,LocalStore:{get:k=>data[k]?JSON.parse(data[k]):null},safeLSSet:(k,v)=>{data[k]=v;return true;},stopPracticeTimer(){},renderPracticeMain(){},toast(){}};
 vm.createContext(ctx);vm.runInContext(navigation,ctx);
 data['alice:essay-question-drafts']=JSON.stringify({b:{view:'results',selectedQuestionId:'b',essayText:'Already marked',currentAttempt:{id:'saved'}}});
 await ctx.moveEssayQuestion(1);assert.equal(ctx.practiceState.selectedQuestionId,'b');assert.equal(ctx.practiceState.essayText,'');
 assert.equal(ctx.practiceState.view,'write');assert.equal(ctx.practiceState.currentAttempt,null);
 ctx.practiceState.essayText='Second draft';await ctx.moveEssayQuestion(-1);assert.equal(ctx.practiceState.essayText,'First draft');assert.equal(ctx.practiceState.timerStartedAt,123);
 ctx.safeLSSet=()=>false;await ctx.moveEssayQuestion(1);assert.equal(ctx.practiceState.selectedQuestionId,'a');assert.equal(ctx.practiceState.essayText,'First draft');
 ctx.safeLSSet=()=>true;ctx.practiceState.questionQueue=['a','retired','b'];
 assert.match(ctx.essayQuestionNavigation(),/moveEssayQuestion\(1\)" disabled/);
 await ctx.moveEssayQuestion(1);assert.equal(ctx.practiceState.selectedQuestionId,'a');
 ctx.practiceState.questionQueue=[];
 assert.match(ctx.essayQuestionNavigation(),/moveEssayQuestion\(1\)" disabled/);
});

test('SWT Back/Next respect attempted filters and stop at each filtered boundary',()=>{
 const script=source.slice(source.indexOf('function swtNavigationPositions('),source.indexOf('function switchWriteTab('));
 const disabled={},jumps=[];
 const ctx={passages:[{id:1},{id:2},{id:3},{id:4}],attempted:new Set([2,4]),activeFilter:'attempted',currentPassageId:2,
 document:{getElementById:id=>({toggleAttribute:(name,value)=>disabled[id]=value,focus(){}})},jumpToPassage:id=>{jumps.push(id);ctx.currentPassageId=id;}};
 vm.createContext(ctx);vm.runInContext(script,ctx);
 ctx.updateSwtPracticeNavigation();assert.equal(disabled.navPrev,true);assert.equal(disabled.navNext,false);
 ctx.nextPassage();assert.deepEqual(jumps,[4]);ctx.updateSwtPracticeNavigation();assert.equal(disabled.navNext,true);
 ctx.nextPassage();assert.deepEqual(jumps,[4]);ctx.prevPassage();assert.deepEqual(jumps,[4,2]);
 ctx.activeFilter='unattempted';ctx.currentPassageId=1;ctx.nextPassage();assert.equal(ctx.currentPassageId,3);
 ctx.activeFilter='attempted';ctx.attempted.clear();ctx.updateSwtPracticeNavigation();assert.equal(disabled.navPrev,true);assert.equal(disabled.navNext,true);
});

test('SWT priority passages use visual positions but save and grade by stable database ID', () => {
 const helper=source.slice(source.indexOf('const swtPassageAt ='),source.indexOf('let swtResultPassage ='));
 assert(helper.includes('swtPassageStorageId'));
 const context={passages:[{id:910498,title:'Origin of Species'},{id:910108,title:'Working Nine to Five'},{id:1,title:'Original first question'}],currentPassageId:1};
 vm.createContext(context);
 const ids=vm.runInContext(helper+'; [swtPassageAt(1).title,swtPassageStorageId(),swtPassageStorageId(2),swtPassageStorageId(3)]',context);
 assert.deepEqual([...ids],['Origin of Species',910498,910108,1]);
 assert.match(source,/const p = swtPassageAt\(id\);/);
 assert.match(source,/loadSwtHighlightExercise\(p\.id\);/);
 assert.match(source,/const passageId = p\?\.id;/);
 assert.match(source,/summaryInputEl\.value = \(summaries\[p\.id\]/);
 assert.match(source,/scores\[swtPassageStorageId\(\)\]/);
});

test('SWT waits for its recovery write and blocks navigation if no backup can be confirmed',async()=>{
 const start=source.indexOf('async function jumpToPassage('),end=source.indexOf('\nfunction jumpToResultsPassage',start),moves=[];
 let finish;const ctx={passages:[{},{}],currentUserId:'alice',sessionToken:'token',currentPassageId:1,getPteStorageKey:k=>k,practiceStorage:{isDurable:()=>false,flush:()=>new Promise(r=>finish=r)},loadPassage:id=>moves.push(id),document:{getElementById:()=>null},toast(){}};
 vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);
 const pending=ctx.jumpToPassage(2);await ctx.jumpToPassage(2);assert.deepEqual(moves,[]);finish(false);await pending;assert.deepEqual(moves,[]);
 const next=ctx.jumpToPassage(2);finish(true);await next;assert.deepEqual(moves,[2]);
 const stale=ctx.jumpToPassage(2);ctx.currentUserId='bob';finish(true);await stale;assert.deepEqual(moves,[2]);
});


test('Essay navigation leaves a pending review attached to its question and Back returns to its picker',async()=>{
 const data={},ctx={essays:[{id:'a',question:'First question'},{id:'b',question:'Second question'}],practiceSubmissionPending:true,currentUserId:'alice',sessionToken:'alice-token',savePortalEssayDraft:()=>true,
 practiceState:{view:'loading',questionSource:'library',selectedQuestionId:'a',essayText:'Saved answer',submissionId:'review-a'},
 submitPracticeEssay:Object.assign(()=>{},{jobs:new Map([['review-a',{}]])}),document:{getElementById:()=>null},
 getPteStorageKey:k=>k,LocalStore:{get:k=>data[k]?JSON.parse(data[k]):null},safeLSSet:(k,v)=>{data[k]=v;return true;},
 stopPracticeTimer(){},stopLoadingMessages(){},startLoadingMessages(){},renderPracticeMain(){},toast(){}};
 vm.createContext(ctx);vm.runInContext(navigation,ctx);
 assert.match(ctx.essayQuestionNavigation(),/Next/);await ctx.moveEssayQuestion(1);assert.equal(ctx.practiceState.selectedQuestionId,'b');
 await ctx.moveEssayQuestion(-1);assert.equal(ctx.practiceState.view,'loading');assert.equal(ctx.practiceState.essayText,'Saved answer');
 ctx.submitPracticeEssay.jobs.clear();await ctx.moveEssayQuestion(1);await ctx.moveEssayQuestion(-1);assert.equal(ctx.practiceState.view,'write');
 ctx.practiceState.view='results';ctx.backToEssayQuestions();assert.equal(ctx.practiceState.view,'write');assert.equal(ctx.practiceState.writeStep,1);
 assert.match(source,/onclick="backToEssayQuestions\(\)">← Back to essays/);
});

test('The full filtered queue keeps the displayed sort across legacy page boundaries and preserves zero results',()=>{
 const studio=require('../public/practice-studio');
 const bank=Array.from({length:30},(_,i)=>({id:'wfd-'+(i+1)}));
 const visible=['wfd-28','wfd-8','wfd-18'];
 const rendered=[...visible.map(questionKey=>({hidden:false,dataset:{questionKey}})),{hidden:true,dataset:{questionKey:'wfd-9'}}];
 const ids=studio.libraryQueue({querySelectorAll:()=>rendered},bank.map(question=>question.id));
 assert.deepEqual(studio.selectedQueue(bank,ids,'wfd-8').map(question=>question.id),visible);
 assert.deepEqual(studio.selectedQueue(bank,ids,'wfd-9'),[]);
 assert.deepEqual(studio.libraryQueue({querySelectorAll:()=>[],querySelector:()=>({})},ids),[]);
});

test('Essay expiry submits only the response that owned the queued timer callback',()=>{
 const script=source.slice(source.indexOf('function startPracticeTimerInterval('),source.indexOf('function getPracticeElapsedMs('));
 const pending=[],submitted=[];
 const state={view:'write',writeStep:2,selectedQuestionId:'a',questionText:'Original essay question',timerStartedAt:1,responseCountdown:true};
 const ctx={practiceState:state,currentUserId:'alice',sessionToken:'owner',PRACTICE_TIMER_LIMIT_MIN:1,Date:{now:()=>60001},
  document:{getElementById:()=>({classList:{toggle(){}}})},portalWorkspace:{current:()=>'practice'},formatTimerElapsed:String,
  setInterval:()=>1,clearInterval(){},queueMicrotask:callback=>pending.push(callback),
  updateSubmitBtnState(){},submitPracticeEssay:()=>submitted.push(state.selectedQuestionId)};
 vm.createContext(ctx);vm.runInContext(script,ctx);
 ctx.startPracticeTimerInterval();
 state.selectedQuestionId='b';state.questionText='Another essay question';state.timerStartedAt=2;
 pending.shift()();
 assert.deepEqual(submitted,[]);
 state.timerStartedAt=1;state.responseDeadlineHandled=false;
 ctx.startPracticeTimerInterval();ctx.startPracticeTimerInterval();
 assert.equal(pending.length,1);
 pending.shift()();
 assert.deepEqual(submitted,['b']);
});
