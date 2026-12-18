'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {score,diagnostic,report,remaining,storageKey,totals}=require('../public/reading-practice');
const {compose,createSpeaker,scoreExtra}=require('../public/reading-mock-tools');
const bank=require('../public/reading-bank.json');
test('Every imported reading question retains a complete usable answer key',()=>{
 for(const set of bank.sets)for(const q of set.questions){
  const answers=q.type==='mcsa'?[q.answer]:q.answers;
  assert(answers.length);
  if(['dropdown','wordbank'].includes(q.type)){
   assert.equal([...q.passage.matchAll(/\[\[\d+\]\]/g)].length,answers.length);
   answers.forEach((a,i)=>assert((q.type==='dropdown'?q.options[i]:q.bank).includes(a)));
  }
  assert.equal(score(q,answers).earned,score(q,answers).possible);
  assert.equal(score(q,[]).earned,0);
 }
});
test('Multiple answers penalize wrong selections without negative totals or duplicate credit',()=>{
 const q={type:'mcma',answers:[0,2]};
 assert.equal(score(q,[0,1]).earned,0);
 assert.equal(score(q,[0,0,2]).earned,2);
 assert.equal(score(q,[1,3]).earned,0);
});
test('Reordering awards correct adjacent pairs rather than matching positions',()=>{
 assert.deepEqual(score({type:'reorder',answers:['A','B','C','D']},['C','D','A','B']),{earned:2,possible:3});
});
test('Diagnostic samples all five tasks with distinct stable question identities',()=>{
 const qs=diagnostic(bank.sets);assert.equal(qs.length,10);assert.equal(new Set(qs.map(q=>q.uid)).size,10);
 const rows=report(qs,{});assert.equal(rows.length,5);assert(rows.every(r=>r.count===2&&r.earned===0));
});
test('Timed sessions keep their original deadline on refresh; untimed sessions never expire',()=>{
 const session=JSON.parse(JSON.stringify({deadline:10000}));
 assert.equal(remaining(session,1000),9);assert.equal(remaining(session,12000),0);assert.equal(remaining({deadline:null},12000),null);
});
test('Reading storage is isolated by account and normalizes case',()=>{
 assert.equal(storageKey(' A@B.COM '),storageKey('a@b.com'));assert.notEqual(storageKey('a'),storageKey('b'));
});
const fs=require('node:fs'),vm=require('node:vm');
function client({booklet=false}={}){
 const values=new Map(), timers=[];
 const host={hidden:false,innerHTML:'',replaceChildren(){this.innerHTML='';},querySelector(selector){return {'#readingSet':{value:'v1'},'#readingType':{value:'dropdown'},'#readingTimed':{checked:false}}[selector]||null;},querySelectorAll(){return [];}};
 const ctx={MockReportUI:require('../public/mock-report-ui'),currentUserId:'first',document:{getElementById:()=>host,hidden:false},localStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},fetch:async()=>({ok:true,json:async()=>bank}),AbortSignal,Date,setInterval:fn=>{timers.push(fn);return timers.length;},clearInterval(){},setTimeout,clearTimeout,portalConfirm:async()=>true};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-fib-quality'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-fib-pattern-bank'),'utf8'),ctx);if(booklet)vm.runInContext(fs.readFileSync(require.resolve('../public/reading-prediction-practice-nov-2026'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/practice-catalogue'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/practice-studio'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-predictions-sep-2026'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-mock-tools'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-exam-player'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-session-timing'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-review'),'utf8'),ctx);vm.runInContext(fs.readFileSync(require.resolve('../public/reading-practice'),'utf8'),ctx);
 const click=dataset=>host.onclick({target:{closest:()=>({dataset,disabled:false,setAttribute(){}})}});
 return {ctx,host,values,timers,click};
}
test('November booklet Reading questions open, save a keyed answer and restore the draft',async()=>{
 const h=client({booklet:true});
 const q=require('../public/reading-prediction-practice-nov-2026').dropdown[0];
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 assert(h.host.innerHTML.includes(q.uid));
 await h.click({practiceUid:q.uid});
 h.host.onchange({target:{dataset:{answer:'0'},value:q.answers[0]}});
 assert.equal(snapshot(h).session.answers[q.uid][0],q.answers[0]);
 h.ctx.ReadingPractice.reset();
 await h.ctx.ReadingPractice.open();
 assert.equal(snapshot(h).session.answers[q.uid][0],q.answers[0]);
});
test('Reading UI saves an answer, restores it, and removes it when another account opens',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();h.click({start:'practice'});
 h.host.onchange({target:{dataset:{answer:'0'},value:'Calm'}});
 assert.match(h.values.get(storageKey('first')),/Calm/);
 h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();assert.match(h.host.innerHTML,/option selected value="Calm"/);
 h.ctx.currentUserId='second';await h.ctx.ReadingPractice.open();assert.doesNotMatch(h.host.innerHTML,/data-answer/);assert.doesNotMatch(h.host.innerHTML,/Continue mock/);
});
test('Reading UI completes an expired mock once and retains its review in history',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();h.click({start:'mock'});
 const key=storageKey('first'),saved=JSON.parse(h.values.get(key));saved.session.deadline=Date.now()-1000;h.values.set(key,JSON.stringify(saved));
 h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 assert.match(h.host.innerHTML,/Session complete/);let result=JSON.parse(h.values.get(key));assert.equal(result.history.length,1);assert.equal(result.session.done,true);
 h.timers.at(-1)();result=JSON.parse(h.values.get(key));assert.equal(result.history.length,1);
});
test('Reading mock Pause keeps the current question and saved answer until the student explicitly continues',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'mock'});
 const key=storageKey('first'),before=JSON.parse(h.values.get(key));assert(before.session.deadline>Date.now());
 await h.click({action:'exam-pause'});
 const paused=JSON.parse(h.values.get(key));assert.equal(paused.session.manualPause,true);assert.equal(paused.session.deadline,null);
 assert.match(h.host.innerHTML,/Continue mock/);
 await h.click({action:'exam-resume'});
 const resumed=JSON.parse(h.values.get(key));assert.equal(resumed.session.manualPause,undefined);
 assert(resumed.session.deadline>Date.now());assert.equal(resumed.session.index,before.session.index);
});
test('A question-bank response arriving after sign-out cannot restore the reading pane',async()=>{
 const h=client();let resolve;h.ctx.fetch=()=>new Promise(r=>resolve=r);
 const pending=h.ctx.ReadingPractice.open();h.ctx.currentUserId='';h.ctx.ReadingPractice.reset();resolve({ok:true,json:async()=>bank});await pending;
 assert.equal(h.host.innerHTML,'');assert.equal(h.values.size,0);
});
const swtPassage={id:901,title:'Shared resources',text:'Researchers examining shared resources found that clear responsibilities and fair access helped communities maintain them. '.repeat(3),keyElements:{what:'Clear responsibilities and fair access sustain shared resources.'},sampleResponse:'Clear responsibilities and fair access help communities sustain shared resources.'};
const secondSwtPassage={id:902,title:'Urban shade',text:'Urban researchers found that street trees reduced summer temperatures while improving pedestrian comfort. Long-term maintenance helped sustain these benefits across the city.',keyElements:{what:'Maintained street trees cool cities and improve pedestrian comfort.'},sampleResponse:'Well-maintained street trees cool cities while improving pedestrian comfort.'};
const swtPassages=[swtPassage,secondSwtPassage];
const confirmedGrade={raw_score:8,max_raw_score:9,trait_scores:{content:3,form:1,grammar:2,vocabulary:2}};
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('Full mixed mock adds SWT and highlight tasks; two fixed sectionals contain reading only',()=>{
 for(const set of bank.sets){
  const full=compose(bank,'full',set.id,swtPassages);
  assert.equal(full.minutes,55);assert.equal(full.questions.length,set.questions.length+6);
  assert.equal(full.questions.filter(q=>q.type==='swt').length,2);
  assert.equal(full.questions.filter(q=>q.type==='hcs').length,2);
  assert.equal(full.questions.filter(q=>q.type==='hiw').length,2);
  assert.equal(new Set(full.questions.map(q=>q.uid)).size,full.questions.length);
 }
 const integrated=bank.mockCatalogue.filter(m=>m.kind!=='reading-blanks').map(m=>({preset:m,result:compose(bank,m.id,m.setId,swtPassages)}));
 for(const {preset,result} of integrated){
  const set=bank.sets.find(s=>s.id===preset.setId),expected=20+set.minutes+bank.mixedMock.listeningMinutes;
  assert.equal(result.minutes,expected,preset.id+' must reserve time for SWT, Reading, HCS and HIW');
 }
 const sections=bank.sectionalMocks.map(m=>compose(bank,m.id,'v3'));
 assert.deepEqual(sections.map(s=>s.questions.length),[16,20]);
 assert.deepEqual(sections.map(s=>s.minutes),[25,30]);
 assert(sections.every(s=>s.questions.every(q=>!['swt','hcs','hiw'].includes(q.type))));
 assert(!sections[0].questions.some(q=>sections[1].questions.some(other=>other.uid===q.uid)));
 assert.throws(()=>compose(bank,'full','v1'),/SWT passage/);
});
test('HIW keys correspond exactly to transcript/audio differences',()=>{
 for(const q of bank.mixedMock.audioQuestions.filter(q=>q.type==='hiw')){
  const written=q.passage.split(/\s+/),spoken=q.audioText.split(/\s+/);
  assert(!q.cefrTarget);assert.equal(written.length,spoken.length);
  assert.deepEqual(written.flatMap((word,i)=>word===spoken[i]?[]:[i]),q.answers);
  for(const c of q.corrections){assert.equal(written[c.index],c.written);assert.equal(spoken[c.index],c.spoken);}
  assert.equal(score(q,q.answers).earned,6);
  assert.equal(score(q,[...q.answers,0]).earned,5);
  assert.equal(score(q,[0,1,2]).earned,0);
  assert.equal(score(q,[...q.answers,...q.answers]).earned,6);
 }
 for(const q of bank.mixedMock.audioQuestions.filter(q=>q.type==='hcs')){
  assert.equal(score(q,[q.answer]).earned,1);assert.equal(score(q,[(q.answer+1)%q.choices.length]).earned,0);
  assert(q.reasoning.correct);assert(q.reasoning.options);
 }
});
test('Provisional SWT and unanswered unplayed audio are excluded while saved HIW selections keep their score',()=>{
 const questions=compose(bank,'full','v1',swtPassages).questions;
 const swt=questions[0],hiw=questions.find(q=>q.type==='hiw');
 const s={questions,answers:{[swt.uid]:['A complete summary.'],[hiw.uid]:hiw.answers},assessments:{},audioStates:{}};
 const before=totals(s);assert.equal(before.pending,1);assert.equal(before.excluded,3);assert.equal(before.earned,6);
 s.assessments[swt.uid]={result:{...confirmedGrade,score_provisional:true}};assert.equal(totals(s).pending,1);
 s.assessments[swt.uid]={result:confirmedGrade};s.audioStates[hiw.uid]={status:'complete'};
 const after=totals(s);assert.equal(after.pending,0);assert.equal(after.excluded,3);assert.equal(after.earned,14);assert.equal(after.possible,before.possible+9);
});

test('The screenshot HIW answer earns 6/6 despite interrupted or missing playback metadata, including negative marking',()=>{
 const review=require('../public/reading-review'),q=bank.mixedMock.audioQuestions.find(q=>q.id==='hiw-evidence-c2');
 assert.deepEqual(q.answers,[12,17,31,48,86,114]);
 for(const status of [undefined,'playing','error']) {
  const audioState=status?{status,message:'Playback was interrupted.'}:undefined;
  const s={questions:[q],answers:{[q.uid]:q.answers},assessments:{},audioStates:{[q.uid]:audioState}};
  assert.equal(totals(s).earned,6);assert.equal(totals(s).possible,6);assert.equal(totals(s).excluded,0);
  assert.equal(review.models(s,score)[0].status,'correct');
  const html=review.question(q,q.answers,null,audioState,score(q,q.answers),0,1,'Highlight Incorrect Words');
  assert.match(html,/6\/6 points/);assert.match(html,/saved selections have been scored/);assert.doesNotMatch(html,/Audio item excluded/);
  s.answers[q.uid]=[...q.answers,0];assert.equal(totals(s).earned,5);assert.equal(totals(s).possible,6);
  s.answers[q.uid]=[];assert.equal(totals(s).excluded,1);assert.equal(totals(s).possible,0);
 }
});

test('Previously excluded HIW attempts recover their totals and practice summaries when saved results reopen',async()=>{
 const h=client(),q=bank.mixedMock.audioQuestions.find(q=>q.id==='hiw-evidence-c2'),now=Date.now();
 const completed={id:'saved-hiw-mock',mode:'full',name:'Saved mock',questions:[q],index:0,answers:{[q.uid]:q.answers},assessments:{},audioStates:{[q.uid]:{status:'error',message:'Playback was interrupted.'}},times:{},flags:[],checked:[],done:true,startedAt:now-60000,finishedAt:now-1000,earned:0,possible:0,percent:null,pending:0,excluded:1};
 const practice={...completed,id:'saved-hiw-practice',mode:'practice',practiceUid:q.uid};
 h.values.set(storageKey('first'),JSON.stringify({session:completed,history:[completed,practice],drafts:[],practiceResults:{[q.uid]:{earned:0,possible:0,percent:null,finishedAt:practice.finishedAt}}}));
 await h.ctx.ReadingPractice.open();
 const saved=snapshot(h);assert.equal(saved.session.earned,6);assert.equal(saved.session.possible,6);
 assert(saved.history.every(record=>record.earned===6&&record.possible===6&&record.excluded===0));
 assert.equal(saved.practiceResults[q.uid].earned,6);assert.equal(saved.practiceResults[q.uid].possible,6);
 assert.deepEqual(saved.session.answers[q.uid],q.answers);assert.equal(saved.session.audioStates[q.uid].status,'error');assert.match(h.host.innerHTML,/6\/6 points/);
});

test('A complete local SWT estimate counts in mixed Reading totals even without AI-only annotations',()=>{
 const q={type:'swt'};
 const result={raw_score:7,max_raw_score:9,score_provisional:false,ai_feedback_degraded:true,mode:'local',
  trait_scores:{content:2,form:1,grammar:2,vocabulary:2}};
 assert.deepEqual(scoreExtra(q,['A locally scored summary.'],{result}),{earned:7,possible:9});
 result.score_provisional=true;
 assert.equal(scoreExtra(q,['A locally scored summary.'],{result}).pending,true);
});

function finishSpeech(audio, first = audio.utterances.length - 1) {
 for(let i=first;i<audio.utterances.length;i++){audio.utterances[i].onstart();audio.utterances[i].onend();}
 return audio.utterances.length;
}
function speechHarness(){
 const utterances=[],timeouts=[],events=[];
 const env={SpeechSynthesisUtterance:class{constructor(text){this.text=text;}},speechSynthesis:{getVoices:()=>[{lang:'en-AU'}],speak:u=>utterances.push(u),cancel(){}},setTimeout:fn=>{timeouts.push(fn);return timeouts.length;},clearTimeout(){}};
 return {env,utterances,timeouts,events,speaker:createSpeaker(env,(...event)=>events.push(event))};
}
test('Audio completion requires playback to start; cancellation ignores late callbacks and allows recovery',()=>{
 const h=speechHarness();h.speaker.play('q1','first audio');const first=h.utterances[0];
 assert.equal(first.voice.lang,'en-AU');first.onend();assert.equal(h.events.at(-1)[1],'error');
 h.speaker.play('q1','first audio');const retry=h.utterances[1];retry.onstart();h.speaker.cancel();retry.onend();assert.equal(h.events.at(-1)[1],'error');
 h.speaker.play('q2','second audio');const second=h.utterances[2];second.onstart();first.onend();second.onend();
 assert.deepEqual(h.events.at(-1).slice(0,2),['q2','complete']);
 h.timeouts.forEach(fn=>fn());assert.equal(h.events.at(-1)[1],'complete');
 const events=[];createSpeaker({},(...event)=>events.push(event)).play('unsupported','test');assert.equal(events[0][1],'error');
});
test('Full mixed mock retries its sealed SWT after the catalogue changes without duplicating history',async()=>{
 const h=client();h.ctx.passages=swtPassages;let calls=0;
 await h.ctx.ReadingPractice.open();await h.click({start:'full'});
 assert.match(h.host.innerHTML,/readingSwtResponse/);
 const question=JSON.parse(h.values.get(storageKey('first'))).session.questions[0];
 h.ctx.requestSwtGrade=async (payload,_timeout,canRetry)=>{
  calls++;assert.equal(payload.prompt,question.passage);assert.equal(JSON.stringify(payload.keyPoints),JSON.stringify(question.keyPoints));
  assert.equal(payload.passageId,undefined);assert.equal(payload.userId,undefined);assert.equal(canRetry(),true);
  if(calls===1)throw Error('Temporarily unavailable');return confirmedGrade;
 };
 h.host.oninput({target:{dataset:{swtResponse:''},value:'Clear responsibilities and fair access help communities sustain shared resources.'}});
 h.click({action:'submit'});await flush();
 let saved=JSON.parse(h.values.get(storageKey('first')));const uid=saved.session.questions[0].uid;
 assert.equal(saved.session.assessments[uid].status,'error');assert.equal(saved.history.length,1);assert.equal(saved.history[0].pending,1);assert.match(h.host.innerHTML,/Temporarily unavailable/);
 h.ctx.passages=swtPassages.map(p=>p.id===question.passageId?{...p,text:p.text+' The expanded version adds another requirement.',keyElements:{what:'A new requirement applies.'}}:p);
 await h.click({action:'retry-swt'});saved=JSON.parse(h.values.get(storageKey('first')));
 assert.equal(calls,2);assert.equal(saved.session.assessments[uid].status,'complete');assert.equal(saved.history.length,1);assert.equal(saved.history[0].pending,0);assert.match(h.host.innerHTML,/8\/9 SWT points/);
});
test('A late SWT grade updates its completed history while another mock remains untouched',async()=>{
 const h=client();h.ctx.passages=swtPassages;let resolve,calls=0;
 h.ctx.requestSwtGrade=()=>{calls++;return new Promise(r=>resolve=r);};
 await h.ctx.ReadingPractice.open();await h.click({start:'full'});h.host.oninput({target:{dataset:{swtResponse:''},value:'A saved summary for assessment.'}});await h.click({action:'submit'});
 await h.click({action:'home'});await h.click({history:'0'});await h.click({action:'retry-swt'});assert.equal(calls,1);
 await h.click({action:'home'});await h.click({start:'sectional-1'});resolve(confirmedGrade);await flush();
 const saved=JSON.parse(h.values.get(storageKey('first')));assert.equal(saved.session.mode,'sectional-1');assert.equal(saved.session.done,false);assert.equal(saved.history.length,1);assert.equal(saved.history[0].pending,0);
});
test('A SWT grade arriving after an account switch cannot write to either account',async()=>{
 const h=client();h.ctx.passages=swtPassages;let resolve;
 h.ctx.requestSwtGrade=()=>new Promise(r=>resolve=r);
 await h.ctx.ReadingPractice.open();await h.click({start:'full'});h.host.oninput({target:{dataset:{swtResponse:''},value:'A saved summary for assessment.'}});await h.click({action:'submit'});
 const first=h.values.get(storageKey('first'));h.ctx.currentUserId='second';await h.ctx.ReadingPractice.open();const second=h.values.get(storageKey('second'));
 resolve(confirmedGrade);await flush();assert.equal(h.values.get(storageKey('first')),first);assert.equal(h.values.get(storageKey('second')),second);assert.doesNotMatch(h.host.innerHTML,/8\/9/);
});
test('HIW selection stays interactive during audio; leaving interrupts playback and reopening retains the answer',async()=>{
 const h=client(),audio=speechHarness();Object.assign(h.ctx,audio.env);h.ctx.passages=swtPassages;
 await h.ctx.ReadingPractice.open();await h.click({start:'full'});
 const saved=()=>JSON.parse(h.values.get(storageKey('first'))),index=saved().session.questions.findIndex(q=>q.type==='hiw');
 for(let i=0;i<index;i++){h.click({action:'exam-next'});h.click({action:'exam-confirm'});}
 const readyAt=saved().session.audioStates[saved().session.questions[index].uid].readyAt;h.ctx.Date=class extends Date { static now(){return readyAt;} };h.timers.at(-1)();const utterance=audio.utterances[0];utterance.onstart();
 const html=h.host.innerHTML;h.click({hiwWord:'4'});assert.equal(h.host.innerHTML,html);
 const q=saved().session.questions[index];assert.deepEqual(saved().session.answers[q.uid],[4]);
 h.ctx.ReadingPractice.leave();assert.equal(saved().session.audioStates[q.uid].status,'error');utterance.onend();assert.equal(saved().session.audioStates[q.uid].status,'error');
 await h.ctx.ReadingPractice.open();assert.match(h.host.innerHTML,/data-hiw-word="4"[^>]*aria-pressed="true"/);
 h.click({action:'play'});const completedCount=finishSpeech(audio,1);h.click({action:'play'});assert.equal(audio.utterances.length,completedCount);
 h.click({action:'submit'});assert.equal(saved().session.audioStates[q.uid].status,'complete');
});
const examPlayer=require('../public/reading-exam-player');
test('Every mock and diagnostic uses the same exam shell while practice keeps its review tools',async()=>{
 for(const mode of ['full','mock','sectional-1','sectional-2','diagnostic','practice']){
  const h=client();h.ctx.passages=swtPassages;await h.ctx.ReadingPractice.open();await h.click({start:mode});
  const isMock=mode!=='practice';assert.equal(h.host.innerHTML.includes('data-exam-player'),isMock);
  if(isMock){
   assert.match(h.host.innerHTML,/[Tt]ime remaining/);assert.match(h.host.innerHTML,/data-action="exam-next"/);
   assert.doesNotMatch(h.host.innerHTML,/data-question=|data-action="flag"|data-move="-1"|data-action="check"/);
   if(mode!=='diagnostic') assert.doesNotMatch(h.host.innerHTML,/data-action="exam-exit"/);
  }else assert.match(h.host.innerHTML,/data-action="check"/);
 }
});
test('Reading mocks enter shared exam isolation and release it for results and sign-out',async()=>{
 const h=client(),calls=[];h.ctx.window={PortalExamMode:{set:(owner,enabled)=>calls.push({owner,enabled})}};
 await h.ctx.ReadingPractice.open();await h.click({start:'sectional-1'});
 assert.deepEqual(calls.at(-1),{owner:'reading',enabled:true});
 const saved=()=>JSON.parse(h.values.get(storageKey('first')));
 while(!saved().session.done)h.click({action:'exam-next'});
 assert.equal(calls.at(-1).enabled,false);assert.match(h.host.innerHTML,/All answers &amp; feedback/);
 h.ctx.ReadingPractice.reset();assert.equal(calls.at(-1).enabled,false);
});
test('Exam Next skips unanswered parts and parks the remaining time on exit',async()=>{
 const h=client(),clock=clockFor(h);await h.ctx.ReadingPractice.open();await h.click({start:'sectional-1'});
 const saved=()=>JSON.parse(h.values.get(storageKey('first'))),deadline=saved().session.deadline;
 clock.add(30000);h.click({action:'exam-next'});assert.equal(saved().session.index,1);assert.deepEqual(saved().session.answers,{});
 h.click({question:'0'});h.click({move:'-1'});h.click({action:'check'});assert.equal(saved().session.index,1);assert.equal(saved().session.checked.length,0);
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});
 const parked=saved().session;assert.equal(parked.deadline,null);assert.equal(parked.pausedRemainingSeconds,Math.ceil((deadline-clock.now)/1000));assert.match(h.host.innerHTML,/Continue mock/);
 clock.add(5*60000);h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 const resumed=saved().session;assert.equal(resumed.index,1);assert.equal(resumed.deadline,clock.now+parked.pausedRemainingSeconds*1000);assert.match(h.host.innerHTML,/Question 2 of 16/);
});
test('Finish mock submits once and shows every question on one review page',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'sectional-2'});
 const saved=()=>JSON.parse(h.values.get(storageKey('first')));
 for(let i=0;i<saved().session.questions.length-1;i++){h.click({action:'exam-next'});h.click({action:'exam-confirm'});}
 assert.match(h.host.innerHTML,/Finish mock/);h.click({action:'exam-next'});assert.equal(saved().session.done,true);assert.equal(saved().history.length,1);assert.doesNotMatch(h.host.innerHTML,/data-exam-player/);
 assert.match(h.host.innerHTML,/Question 1 of 20/);assert.match(h.host.innerHTML,/Question 20 of 20/);assert.equal((h.host.innerHTML.match(/data-review-question=/g)||[]).length,20);
 assert.doesNotMatch(h.host.innerHTML,/data-question=|data-move=|data-action="exam-next"/);
 h.timers.at(-1)();assert.equal(saved().history.length,1);
});
test('The two reorder panels transfer, return and reorder selected paragraphs without duplicate answers',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'sectional-1'});
 const saved=()=>JSON.parse(h.values.get(storageKey('first'))),index=saved().session.questions.findIndex(q=>q.type==='reorder');
 for(let i=0;i<index;i++){h.click({action:'exam-next'});h.click({action:'exam-confirm'});}
 const q=saved().session.questions[index],first=q.items[0].key,second=q.items[1].key;
 assert.match(h.host.innerHTML,/Source paragraphs/);assert.match(h.host.innerHTML,/Paragraphs in your chosen order/);
 h.click({paragraph:first,panel:'source'});h.click({transfer:'target'});
 h.click({paragraph:second,panel:'source'});h.click({transfer:'target'});h.click({orderStep:'-1'});
 assert.deepEqual(saved().session.answers[q.uid],[second,first]);
 h.click({transfer:'source'});assert.deepEqual(saved().session.answers[q.uid],[first]);
 assert.deepEqual(examPlayer.moveParagraph(q,[first,second],first,'target'),[second,first]);
 assert.deepEqual(examPlayer.moveParagraph(q,[first],first,'target'),[first]);
});
test('Mock mode closes on exit, completion and sign-out without changing the stored theme',async()=>{
 const h=client(),classes=new Set(['dark']);h.ctx.document.body={classList:{toggle(name,on){on?classes.add(name):classes.delete(name);}}};
 await h.ctx.ReadingPractice.open();await h.click({start:'mock'});assert(classes.has('reading-exam-open'));
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});assert(!classes.has('reading-exam-open'));assert(classes.has('dark'));
 h.click({action:'resume'});assert(classes.has('reading-exam-open'));
 h.click({action:'submit'});assert(!classes.has('reading-exam-open'));
 await h.click({start:'sectional-1'});h.ctx.currentUserId='';h.ctx.ReadingPractice.reset();assert(!classes.has('reading-exam-open'));assert(classes.has('dark'));
});

test('Reading mock composition enforces Pearson timing, task counts, order, unique items and prompt limits',()=>{
 const {validateReading}=require('../public/reading-mock-tools');
 for(const set of bank.sets)assert.doesNotThrow(()=>validateReading(compose(bank,'mock',set.id).questions,set.minutes));
 const first=compose(bank,'sectional-1','v1'),second=compose(bank,'sectional-2','v1');
 assert.deepEqual(['dropdown','mcma','reorder','wordbank','mcsa'].map(type=>second.questions.filter(q=>q.type===type).length),[6,3,3,5,3]);
 assert.throws(()=>validateReading(first.questions,22),/section time/);
 assert.throws(()=>validateReading(first.questions,31),/section time/);
 assert.throws(()=>validateReading(first.questions.filter(q=>q.type!=='mcma'),25),/number/);
 assert.throws(()=>validateReading([...first.questions,first.questions[0]],25),/repeated/);
 assert.throws(()=>validateReading([...first.questions].reverse(),25),/task order/);
 const overlong=structuredClone(first.questions);overlong.find(q=>q.type==='wordbank').passage='word '.repeat(81);
 assert.throws(()=>validateReading(overlong,25),/word limit/);
 const broken=structuredClone(bank);broken.sectionalMocks[1].questionRefs[0].questionId=-1;
 assert.throws(()=>compose(broken,'sectional-2','v1'),/unavailable/);
});

test('An answer event after the deadline cannot change the response before the next timer tick',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'sectional-1'});
 const key=storageKey('first'),initial=JSON.parse(h.values.get(key)).session;
 h.ctx.Date=class extends Date { static now(){return initial.deadline+600000;} };
 h.host.onchange({target:{dataset:{answer:'0'},value:'late answer'}});
 const saved=JSON.parse(h.values.get(key));
 assert.equal(saved.session.done,true);assert.equal(saved.session.finishedAt,initial.deadline);
 assert.equal(saved.session.completionReason,'timeout');assert.deepEqual(saved.session.answers,{});
 assert(saved.session.times[initial.questions[0].uid]<=25*60000);
 assert.match(h.host.innerHTML,/Time is up/);
 h.timers.at(-1)();assert.equal(JSON.parse(h.values.get(key)).history.length,1);
});

test('Active actions enforce expiry while a parked session ignores time away until resume',async()=>{
 const active=client();await active.ctx.ReadingPractice.open();await active.click({start:'sectional-2'});
 const activeKey=storageKey('first'),initial=JSON.parse(active.values.get(activeKey)).session;
 active.ctx.Date=class extends Date { static now(){return initial.deadline+3600000;} };
 active.click({action:'exam-next'});let saved=JSON.parse(active.values.get(activeKey));
 assert.equal(saved.session.done,true);assert.equal(saved.session.finishedAt-initial.startedAt,30*60000);assert.equal(saved.history.length,1);

 const h=client(),clock=clockFor(h);await h.ctx.ReadingPractice.open();await h.click({start:'sectional-2'});
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});const parked=snapshot(h).session;
 assert.equal(parked.deadline,null);assert(Number.isFinite(parked.pausedRemainingSeconds));
 clock.add(60*60000);h.click({action:'resume'});saved=snapshot(h);
 assert.equal(saved.session.done,false);assert.equal(saved.history.length,0);assert.equal(saved.session.deadline,clock.now+parked.pausedRemainingSeconds*1000);
 assert.equal(remaining({deadline:0},1),0);
});

test('Existing saved sectionals retain their original questions and deadline after a preset update',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'sectional-2'});
 const key=storageKey('first'),old=JSON.parse(h.values.get(key));
 old.session.questions=bank.sets[1].questions.map(q=>({...q,uid:'v2:'+q.id}));
 old.session.formatVersion=2;old.session.deadline=old.session.startedAt+25*60000;
 h.values.set(key,JSON.stringify(old));h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 const saved=JSON.parse(h.values.get(key));assert.equal(saved.session.questions.length,15);assert.equal(saved.session.deadline,old.session.deadline);
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});assert.match(h.host.innerHTML,/Continue mock/);
});

test('Clicking a selected single answer again clears it without changing any other answers',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'sectional-1'});
 const key=storageKey('first'),saved=()=>JSON.parse(h.values.get(key));
 const index=saved().session.questions.findIndex(q=>q.type==='mcsa');
 for(let i=0;i<index;i++){h.click({action:'exam-next'});h.click({action:'exam-confirm'});}
 const uid=saved().session.questions[index].uid;
 h.host.querySelectorAll=()=>[{dataset:{choice:'0'}}];
 h.host.onchange({target:{dataset:{choice:'0'}}});assert.deepEqual(saved().session.answers[uid],[0]);
 let prevented=false;
 h.host.onclick({target:{dataset:{choice:'0'},matches:()=>true},preventDefault(){prevented=true;}});
 assert(prevented);assert.deepEqual(saved().session.answers[uid],[]);
});

test('Leaving during an asynchronous mixed-mock start prevents the late response replacing a new session',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();let resolve;
 h.ctx.fetch=()=>new Promise(r=>resolve=r);
 const pending=h.click({start:'full'});h.ctx.ReadingPractice.leave();
 await h.click({start:'sectional-1'});
 resolve({ok:true,json:async()=>swtPassages});await pending;
 const saved=JSON.parse(h.values.get(storageKey('first')));
 assert.equal(saved.session.mode,'sectional-1');assert.equal(saved.session.questions.length,16);
});

const timing=require('../public/reading-session-timing');
function clockFor(h){let now=Date.now();h.ctx.Date=class extends Date{static now(){return now;}};return {get now(){return now;},set(value){now=value;},add(ms){now+=ms;}};}
function nextQuestion(h){h.click({action:'exam-next'});h.click({action:'exam-confirm'});}
function snapshot(h){return JSON.parse(h.values.get(storageKey('first')));}
test('Protected Reading waits for fullscreen before starting, records departures and keeps its deadline while hidden',async()=>{
 const h=client(),clock=clockFor(h),listeners=new Map();let ready,options;
 h.ctx.document.addEventListener=(name,fn)=>listeners.set(name,fn);h.ctx.document.removeEventListener=name=>listeners.delete(name);
 h.ctx.window={PortalExamMode:{prepare:()=>new Promise(resolve=>ready=resolve),set:(owner,enabled,pane,value)=>{if(enabled)options=value;},isLocked:()=>false}};
 await h.ctx.ReadingPractice.open();const starting=h.click({start:'sectional-1'});
 assert.equal(JSON.parse(h.values.get(storageKey('first'))||'{}').session||null,null);
 clock.add(120000);ready(true);await starting;
 let s=snapshot(h).session;assert.equal(s.startedAt,clock.now);assert(s.integrity.protected);const deadline=s.deadline;
 options.onEvent({id:'departure-1',reason:'tab-hidden',at:clock.now});h.ctx.document.hidden=true;listeners.get('visibilitychange')();
 assert.equal(snapshot(h).session.deadline,deadline);assert.equal(snapshot(h).session.pausedRemainingSeconds,undefined);
 clock.add(120000);h.ctx.document.hidden=false;listeners.get('visibilitychange')();s=snapshot(h).session;
 assert.equal(s.deadline,deadline);assert.equal(s.integrity.events.length,1);
 h.ctx.ReadingPractice.leave();assert.equal(snapshot(h).session.deadline,deadline);
});

test('Cancelling protected Reading preflight leaves no new attempt, and individual practice skips protection',async()=>{
 const h=client();let preflights=0;
 h.ctx.window={PortalExamMode:{prepare:async()=>{preflights++;return false;},set(){}}};
 await h.ctx.ReadingPractice.open();await h.click({start:'sectional-1'});assert.equal(snapshot(h).session,null);
 await h.click({start:'practice'});assert.equal(snapshot(h).session.mode,'practice');assert.equal(snapshot(h).session.integrity,undefined);assert.equal(preflights,1);
});
async function mixedClient(withAudio=false){const h=client(),clock=clockFor(h);let audio;if(withAudio){audio=speechHarness();Object.assign(h.ctx,audio.env);}h.ctx.passages=swtPassages;await h.ctx.ReadingPractice.open();await h.click({start:'full'});return {h,clock,audio};}
function goToAudio(h){const index=snapshot(h).session.questions.findIndex(q=>q.type==='hcs');while(snapshot(h).session.index<index)nextQuestion(h);}

test('Mixed practice requires two distinct SWT passages and a complete non-overlapping timing plan',()=>{
 assert.throws(()=>compose(bank,'full','v1',[swtPassage]),/Two different SWT/);
 assert.throws(()=>compose(bank,'full','v1',[swtPassage,swtPassage]),/Two different SWT/);
 assert.throws(()=>compose(bank,'full','v1',[swtPassage,{...swtPassage,id:903}]),/Two different SWT/);
 const plan=compose(bank,'full','v1',swtPassages),s={questions:plan.questions};timing.initialise(s,plan.stages,1000);
 assert.deepEqual(s.stages.map(stage=>stage.minutes),[10,10,25,10]);
 assert.equal(s.deadline,601000);assert.equal(s.index,0);
 const broken=structuredClone(plan.stages);broken[1].first=0;
 assert.throws(()=>timing.initialise({questions:plan.questions},broken,1000),/timing plan/);
});

test('SWT expiry saves the first response and starts an independent second clock; early completion discards spare time',async()=>{
 const {h,clock}=await mixedClient();const first=snapshot(h).session;
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My first saved summary.'}});
 clock.set(first.deadline+1000);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'This late input must not enter either response.'}});
 let s=snapshot(h).session;assert.equal(s.stageIndex,1);assert.equal(s.index,1);assert.equal(s.done,false);
 assert.equal(s.answers[s.questions[0].uid][0],'My first saved summary.');assert.equal(s.answers[s.questions[1].uid],undefined);
 assert.equal(s.stages[0].finishedAt,first.deadline);assert.equal(s.deadline,first.deadline+10*60000);
 assert.match(h.host.innerHTML,/SWT 2 of 2/);assert.match(h.host.innerHTML,/time is up/);
 const deadline=s.deadline;h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();assert.equal(snapshot(h).session.deadline,deadline);
 clock.add(60000);h.host.oninput({target:{dataset:{swtResponse:''},value:'My second saved summary.'}});nextQuestion(h);
 s=snapshot(h).session;assert.equal(s.stageIndex,2);assert.equal(s.index,2);assert.equal(s.deadline,clock.now+25*60000);
 const readingDeadline=s.deadline;nextQuestion(h);assert.equal(snapshot(h).session.deadline,readingDeadline);
 h.click({question:'0'});assert.equal(snapshot(h).session.index,3);
});

test('Reading expiry skips remaining reading items and starts the shared HCS/HIW stage without accepting a late answer',async()=>{
 const {h,clock}=await mixedClient();nextQuestion(h);nextQuestion(h);
 const reading=snapshot(h).session;clock.set(reading.deadline+1000);
 h.host.onchange({target:{dataset:{answer:'0'},value:'late'}});
 const s=snapshot(h).session;assert.equal(s.stageIndex,3);assert.equal(s.questions[s.index].type,'hcs');
 assert.equal(s.deadline,reading.deadline+10*60000);assert.equal(s.answers[reading.questions[2].uid],undefined);
 assert.equal(s.audioStates[s.questions[s.index].uid].status,'countdown');
});

test('Leaving a mixed mock parks its stage even after a long absence',async()=>{
 const {h,clock,audio}=await mixedClient(true);
 h.ctx.ReadingPractice.leave();const parked=snapshot(h).session;
 assert.equal(parked.deadline,null);assert(Number.isFinite(parked.pausedRemainingSeconds));assert.equal(parked.stageIndex,0);
 clock.add(80*60000);h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 const saved=snapshot(h);assert.equal(saved.session.done,false);assert.equal(saved.history.length,0);assert.equal(saved.session.stageIndex,0);
 assert.equal(saved.session.deadline,clock.now+parked.pausedRemainingSeconds*1000);assert.equal(audio.utterances.length,0);
});

test('Both saved SWT responses use the existing grader independently and merge into one attempt',async()=>{
 const {h}=await mixedClient();const payloads=[];h.ctx.requestSwtGrade=async payload=>{payloads.push(payload);return confirmedGrade;};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'First response uses my original ideas.'}});nextQuestion(h);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'Second response uses different original ideas.'}});h.click({action:'submit'});await flush();
 const saved=snapshot(h);assert.equal(payloads.length,2);assert.equal(new Set(payloads.map(p=>p.prompt)).size,2);
 assert.equal(saved.history.length,1);assert.equal(saved.history[0].pending,0);
 assert(saved.session.questions.filter(q=>q.type==='swt').every(q=>saved.session.assessments[q.uid].result.raw_score===8));
});

test('Each HCS and HIW question counts down, autoplays once and shares the same listening deadline',async()=>{
 const {h,clock,audio}=await mixedClient(true);goToAudio(h);const deadline=snapshot(h).session.deadline;
 for(let i=0;i<4;i++){
  let s=snapshot(h).session,q=s.questions[s.index],item=s.audioStates[q.uid];assert.equal(item.status,'countdown');
  assert.equal(item.readyAt,clock.now+10000);const ready=item.readyAt;
  // A harmless re-render cannot reset the preparation interval or start a second player.
  h.click({action:'exam-exit'});h.click({action:'exam-stay'});assert.equal(snapshot(h).session.audioStates[q.uid].readyAt,ready);
  const first=audio.utterances.length;
  clock.set(ready-1);h.timers.at(-1)();assert.equal(audio.utterances.length,first);
  clock.set(ready);h.timers.at(-1)();assert.equal(audio.utterances.length,first+1);
  const utterance=audio.utterances[first];utterance.onstart();h.timers.at(-1)();assert.equal(audio.utterances.length,first+1);
  const completedCount=finishSpeech(audio,first);
  assert.equal(audio.utterances.slice(first).map(u=>u.text).join(' '),q.audioText);
  h.click({action:'play'});assert.equal(audio.utterances.length,completedCount);
  assert.equal(snapshot(h).session.audioStates[q.uid].status,'complete');assert.equal(snapshot(h).session.deadline,deadline);
  nextQuestion(h);
 }
 assert.equal(snapshot(h).session.done,true);
});

test('Blocked autoplay offers manual recovery and ignores delayed events from the blocked attempt',async()=>{
 const {h,clock,audio}=await mixedClient(true);goToAudio(h);let s=snapshot(h).session,q=s.questions[s.index];
 clock.set(s.audioStates[q.uid].readyAt);h.timers.at(-1)();const blocked=audio.utterances[0];blocked.onerror({error:'not-allowed'});
 assert.match(snapshot(h).session.audioStates[q.uid].message,/blocked autoplay.*Play audio/);
 h.timers.at(-1)();assert.equal(audio.utterances.length,1);
 h.click({action:'play'});const retry=audio.utterances[1];retry.onstart();blocked.onstart();blocked.onend();
 assert.equal(snapshot(h).session.audioStates[q.uid].status,'playing');retry.onend();
 assert.equal(snapshot(h).session.audioStates[q.uid].status,'complete');h.click({action:'play'});assert.equal(audio.utterances.length,2);
});

test('A speech engine that silently blocks startup offers recovery after eight seconds',()=>{
 const h=speechHarness();h.speaker.play('blocked','Text to hear.');h.timeouts[0]();
 assert.equal(h.events.at(-1)[1],'error');assert.match(h.events.at(-1)[2],/Play audio/);
 h.utterances[0].onstart();h.utterances[0].onend();assert.equal(h.events.at(-1)[1],'error');
 h.speaker.play('blocked','Text to hear.');h.utterances[1].onstart();h.utterances[1].onend();assert.equal(h.events.at(-1)[1],'complete');
});

test('Exiting during the countdown cancels autoplay and shifts the deadline by time spent away',async()=>{
 const {h,clock,audio}=await mixedClient(true);goToAudio(h);const s0=snapshot(h).session,q=s0.questions[s0.index],oldDeadline=s0.deadline;
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});const parked=snapshot(h).session;
 assert.equal(parked.deadline,null);assert(Number.isFinite(parked.pausedRemainingSeconds));
 clock.add(15000);h.timers.at(-1)();assert.equal(audio.utterances.length,0);
 h.click({action:'resume'});let resumed=snapshot(h).session;assert.equal(resumed.audioStates[q.uid].status,'error');assert.equal(resumed.deadline,clock.now+parked.pausedRemainingSeconds*1000);assert(resumed.deadline>oldDeadline);
 const resumedDeadline=resumed.deadline;h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();h.timers.at(-1)();assert.equal(audio.utterances.length,0);assert.equal(snapshot(h).session.deadline,resumedDeadline);
 h.click({action:'play'});assert.equal(audio.utterances.length,1);
 h.ctx.currentUserId='second';await h.ctx.ReadingPractice.open();audio.utterances[0].onstart();audio.utterances[0].onend();assert.doesNotMatch(h.host.innerHTML,/data-audio-status/);
});

test('A backgrounded page parks the timer, cancels pending audio, and resumes with the same remaining time',async()=>{
 const h=client(),clock=clockFor(h),audio=speechHarness(),listeners=new Map();Object.assign(h.ctx,audio.env);
 h.ctx.document.addEventListener=(name,fn)=>listeners.set(name,fn);h.ctx.document.removeEventListener=name=>listeners.delete(name);
 h.ctx.passages=swtPassages;await h.ctx.ReadingPractice.open();await h.click({start:'full'});goToAudio(h);
 let s=snapshot(h).session,q=s.questions[s.index];h.ctx.document.hidden=true;listeners.get('visibilitychange')();const parked=snapshot(h).session;
 assert.equal(parked.deadline,null);assert(Number.isFinite(parked.pausedRemainingSeconds));
 clock.add(12000);h.timers.at(-1)();assert.equal(audio.utterances.length,0);
 h.ctx.document.hidden=false;listeners.get('visibilitychange')();s=snapshot(h).session;
 assert.equal(s.done,false);assert.equal(s.deadline,clock.now+parked.pausedRemainingSeconds*1000);
 h.click({action:'play'});const utterance=audio.utterances[0];utterance.onstart();clock.set(s.deadline+1);utterance.onend();
 const saved=snapshot(h);assert.equal(saved.session.done,true);assert.notEqual(saved.session.audioStates[q.uid].status,'complete');assert.equal(saved.history.length,1);
});

test('Legacy mixed attempts keep their single timer and original SWT count on refresh',async()=>{
 const {h}=await mixedClient();const key=storageKey('first'),legacy=snapshot(h);
 legacy.session.questions.splice(1,1);delete legacy.session.stages;delete legacy.session.stageIndex;
 legacy.session.deadline=legacy.session.startedAt+45*60000;legacy.session.formatVersion=3;
 h.values.set(key,JSON.stringify(legacy));h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 assert.equal(snapshot(h).session.questions.filter(q=>q.type==='swt').length,1);assert.equal(snapshot(h).session.deadline,legacy.session.deadline);
});

test('Reading home parks the current stage and no audio can start until Resume',async()=>{
 const {h,clock,audio}=await mixedClient(true);nextQuestion(h);nextQuestion(h);
 const before=snapshot(h).session;h.click({action:'exam-exit'});h.click({action:'exam-confirm'});const parked=snapshot(h).session;
 assert.equal(parked.stageIndex,2);assert.equal(parked.deadline,null);assert(Number.isFinite(parked.pausedRemainingSeconds));
 clock.set(before.deadline+15*60000);h.timers.at(-1)();let s=snapshot(h).session;
 assert.equal(s.stageIndex,2);assert.equal(s.done,false);assert.equal(audio.utterances.length,0);assert.match(h.host.innerHTML,/Continue mock/);
 h.click({action:'resume'});s=snapshot(h).session;assert.equal(s.stageIndex,2);assert.equal(s.deadline,clock.now+parked.pausedRemainingSeconds*1000);assert.match(h.host.innerHTML,/data-exam-player/);
});

test('Reading home does not consume the parked clock or auto-complete a mock',async()=>{
 const {h,clock,audio}=await mixedClient(true);let calls=0;h.ctx.requestSwtGrade=async()=>{calls++;return confirmedGrade;};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My first saved response.'}});nextQuestion(h);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My second saved response.'}});
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});const parked=snapshot(h).session;
 clock.add(80*60000);h.timers.at(-1)();await flush();
 const saved=snapshot(h);assert.equal(saved.session.done,false);assert.equal(saved.history.length,0);assert.equal(saved.session.deadline,null);
 assert.equal(saved.session.pausedRemainingSeconds,parked.pausedRemainingSeconds);assert.equal(calls,1);assert.equal(audio.utterances.length,0);
 h.click({action:'resume'});assert.match(h.host.innerHTML,/data-exam-player/);
});

test('A parked prior mock and its SWT grade cannot cancel a newly requested mixed test',async()=>{
 const {h,clock}=await mixedClient();let calls=0;h.ctx.requestSwtGrade=async()=>{calls++;return confirmedGrade;};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My saved response.'}});nextQuestion(h);await flush();assert.equal(calls,1);
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});delete h.ctx.passages;
 let resolve;h.ctx.fetch=()=>new Promise(r=>resolve=r);const pending=h.click({start:'full'});
 clock.add(80*60000);h.timers.at(-1)();await flush();assert.equal(snapshot(h).history.length,0);
 resolve({ok:true,json:async()=>swtPassages});await pending;
 const next=snapshot(h).session;assert.equal(next.mode,'full');assert.equal(next.done,false);assert.equal(next.stageIndex,0);assert.equal(calls,1);
});

test('Resume restores the parked current stage even after a long delay',async()=>{
 const {h,clock}=await mixedClient();nextQuestion(h);nextQuestion(h);
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});const parked=snapshot(h).session;
 clock.add(80*60000);h.click({action:'resume'});
 const s=snapshot(h).session;assert.equal(s.done,false);assert.equal(s.stageIndex,2);assert.match(h.host.innerHTML,/data-exam-player/);
 assert.equal(s.deadline,clock.now+parked.pausedRemainingSeconds*1000);
});

test('The mock catalogue keeps six integrated mocks and exposes 15 Reading Practice mocks',async()=>{
 const h=client();h.ctx.passages=swtPassages;await h.ctx.ReadingPractice.open();
 const ids=require('../public/practice-catalogue').readingMocks(bank).map(m=>m.id);
 assert.equal(ids.length,21);assert.equal(new Set(ids).size,21);
 assert.equal(ids.filter(id=>id.startsWith('reading-practice-mock-')).length,15);
 assert.equal(ids.filter(id=>id.startsWith('sectional-mock-')).length,3);
 assert.doesNotMatch(h.host.innerHTML,/01 \/ PRACTISE|02 \/ DISCOVER|03 \/ CONNECT|Find my starting point|data-start="(?:full|practice|diagnostic)"|id="readingType"/);
 for(const id of ids){
  await h.ctx.ReadingPractice.open({mockId:id});const s=snapshot(h).session;
  assert.match(h.host.innerHTML,/data-exam-player/);
  if(id.startsWith('reading-practice-mock-')){
   assert.equal(s.questions.length,16);
   assert.deepEqual([...new Set(s.questions.map(q=>q.type))].sort(),['dropdown','mcma','mcsa','reorder','wordbank'].sort());
   assert.equal(s.deadline-s.startedAt,23*60000);
   assert.equal(s.stages,undefined);
   assert.match(h.host.innerHTML,/23:00/);
   continue;
  }
  assert.equal(s.questions.filter(q=>q.type==='swt').length,2);
  assert.deepEqual([...new Set(s.questions.map(q=>q.type))].sort(),['dropdown','hcs','hiw','mcma','mcsa','reorder','swt','wordbank'].sort());
  assert.equal(s.questions.filter(q=>q.type==='hcs').length,2);assert.equal(s.questions.filter(q=>q.type==='hiw').length,2);
 }
});
test('Three mock sets have distinct audio with accurate HIW keys and explanations',()=>{
 const forms=bank.mockCatalogue.filter(m=>m.family==='sectional'),seen=new Set();
 for(const form of forms){
  const plan=compose(bank,form.id,'ignored',swtPassages);
  assert.equal(plan.questions.length,22);
  for(const q of plan.questions.filter(q=>['hcs','hiw'].includes(q.type))){
   assert(!seen.has(q.id));seen.add(q.id);assert(q.reasoning.correct);
   if(q.type==='hcs'){assert(q.choices[q.answer]);assert.equal(Object.keys(q.reasoning.options).length,3);}
   else{
    const written=q.passage.split(/\s+/),spoken=q.audioText.split(/\s+/);assert(!q.cefrTarget);assert.equal(written.length,spoken.length);
    assert.deepEqual(written.flatMap((word,i)=>word===spoken[i]?[]:[i]),q.answers);assert.equal(q.answers.length,6);
    for(const c of q.corrections){assert.equal(written[c.index],c.written);assert.equal(spoken[c.index],c.spoken);}
   }
  }
 }
 assert.equal(seen.size,12);
});

test('Next saves a partial answer immediately, advances stage clocks and finishes without confirmation',async()=>{
 const {h,clock}=await mixedClient();let s=snapshot(h).session;
 h.host.oninput({target:{dataset:{swtResponse:''},value:'A saved but unfinished summary'}});
 clock.add(30000);h.click({action:'exam-next'});s=snapshot(h).session;
 assert.equal(s.index,1);assert.equal(s.stageIndex,1);assert.equal(s.deadline,clock.now+600000);
 assert.equal(s.answers[s.questions[0].uid][0],'A saved but unfinished summary');assert.doesNotMatch(h.host.innerHTML,/reading-exam-confirm/);
 h.click({action:'exam-next'});s=snapshot(h).session;
 const q=s.questions[s.index];h.host.onchange({target:{dataset:{answer:'0'},value:q.answers[0]}});
 h.click({action:'exam-next'});s=snapshot(h).session;assert.equal(s.answers[q.uid][0],q.answers[0]);assert.equal(s.index,3);
 while(!snapshot(h).session.done)h.click({action:'exam-next'});
 assert.match(h.host.innerHTML,/All answers &amp; feedback/);assert.doesNotMatch(h.host.innerHTML,/reading-exam-confirm|data-move=|data-question=/);
});

test('One-page review retries the correct SWT response even when another question was last visited',async()=>{
 const {h}=await mixedClient(true);let calls=[],complete=false;
 h.ctx.requestSwtGrade=async payload=>{calls.push(payload.prompt);if(!complete)throw Error('Temporary failure');return {...confirmedGrade,content_details:{notes:'Your main idea is accurate.'}};};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'First saved response.'}});nextQuestion(h);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'Second saved response.'}});
 while(!snapshot(h).session.done)h.click({action:'exam-next'});await flush();
 const s=snapshot(h).session;assert.equal(s.index,s.questions.length-1);
 assert.equal((h.host.innerHTML.match(/data-review-question=/g)||[]).length,s.questions.length);
 assert.match(h.host.innerHTML,/First saved response/);assert.match(h.host.innerHTML,/Second saved response/);assert.match(h.host.innerHTML,/Correct answer/);assert.match(h.host.innerHTML,/Correct highlights/);assert.match(h.host.innerHTML,/Correct order/);
 complete=true;await h.click({action:'retry-swt',reviewUid:s.questions[0].uid});
 assert.equal(calls.at(-1),s.questions[0].passage);assert.equal(snapshot(h).session.assessments[s.questions[0].uid].status,'complete');
 await h.click({action:'retry-all-swt'});assert.equal(snapshot(h).history[0].pending,0);assert.equal(calls.length,4);assert.match(h.host.innerHTML,/Your main idea is accurate/);
});

test('Review audio is selected by question identity and cannot change an excluded submitted result',async()=>{
 const {h,audio}=await mixedClient(true);while(!snapshot(h).session.done)h.click({action:'exam-next'});
 const before=snapshot(h),q=before.session.questions.find(q=>q.type==='hcs');
 h.click({action:'play',reviewUid:q.uid});assert.equal(audio.utterances.at(-1).text,q.audioText);
 audio.utterances.at(-1).onstart();audio.utterances.at(-1).onend();
 const after=snapshot(h);assert.deepEqual(after.session.audioStates,before.session.audioStates);assert.equal(after.history[0].excluded,before.history[0].excluded);
});

test('The complete review escapes student and model content and exposes feedback without collapsed questions',()=>{
 const review=require('../public/reading-review');
 const q={uid:'swt:1',type:'swt',passage:'<script>bad()</script>',sampleResponse:'A useful example.'};
 const result={...confirmedGrade,content_details:{notes:'<img src=x onerror=bad()>'},grammar_details:{grammar_annotations:[{phrase:'bad <word>',fix:'better',rationale:'Use a clear phrase.'}]}};
 const html=review.question(q,['<svg onload=bad()>'],{result},null,{earned:8,possible:9},0,2,'SWT');
 assert.doesNotMatch(html,/<script>|<img src=x|<svg|<details|data-question=/);assert.match(html,/&lt;svg/);assert.match(html,/A useful example/);assert.match(html,/Optional refinement/);
});

test('Reading blanks show submitted answers and corrections at their positions in the full passage',()=>{
 const review=require('../public/reading-review');
 const q={uid:'reef:1',type:'dropdown',passage:'She is on a [[1]] against the clock. They must [[2]] the samples.',answers:['mission','collect'],options:[['mission','work'],['collect','lose']],reasoning:{correct:'Use the meaning of the surrounding sentence.',blanks:[{answer:'mission',explanation:'Mission describes a specific task.',meaning:'A task or purpose.'},{answer:'collect',explanation:'Collect means to gather.'}],options:{work:'Work is too general.',lose:'Lose contradicts the purpose.'}}};
 const answer=['work','collect'],before=JSON.stringify({q,answer});
 const markup=review.question(q,answer,null,null,{earned:1,possible:2},0,1,'Dropdown blanks');
 assert.match(markup,/She is on a <span class="reading-inline-answer" data-correct="false">/);
 assert.match(markup,/reading-your-word">work<\/span>/);assert.match(markup,/data-review-blank="0"[^>]+>mission/);
 assert.match(markup,/<\/span> against the clock\. They must <span class="reading-inline-answer" data-correct="true">/);
 assert.match(markup,/data-review-blank="1"[^>]+>collect/);assert.match(markup,/<\/span> the samples\./);
 assert.doesNotMatch(markup,/reading-blank-review|data-review-context-content hidden|\[Blank \d+\]/);
 for(const text of [q.reasoning.correct,...q.reasoning.blanks.flatMap(b=>[b.explanation,b.meaning]).filter(Boolean),...Object.values(q.reasoning.options)])assert(markup.includes(text));
 assert.equal(JSON.stringify({q,answer}),before);
 const feedback=review.wordFeedback(q,0);
 for(const text of ['Correct answer:','mission','Explanation','Meaning','Wrong Options','Mission describes a specific task.','A task or purpose.','Work is too general.'])assert(feedback.includes(text));
 assert(!feedback.includes('Lose contradicts the purpose.'));
});

test('Inline unanswered blanks and word feedback escape content without changing the grading data',()=>{
 const review=require('../public/reading-review');
 const q={uid:'unsafe:"<',type:'wordbank',passage:'<script>bad()</script> [[1]] ends here.',answers:['<word>'],bank:['<word>','<other>'],reasoning:{correct:'Keep <meaning> intact.',blanks:[{explanation:'Use <word>.',meaning:'A <definition>.'}],options:{'<other>@1':'Avoid <other>.'}}};
 const before=JSON.stringify(q),markup=review.question(q,[],null,null,{earned:0,possible:1},0,1,'Wordbank'),feedback=review.wordFeedback(q,0);
 assert.match(markup,/Not answered/);assert.match(markup,/data-correct="false"/);
 assert.match(markup,/&lt;script&gt;/);assert.match(markup,/&lt;word&gt;/);assert.doesNotMatch(markup,/<script>|<word>/);
 assert.match(feedback,/&lt;definition&gt;/);assert.match(feedback,/Avoid &lt;other&gt;/);assert.doesNotMatch(feedback,/<definition>|<other>/);
 assert.equal(review.wordFeedback(q,-1),'');assert.equal(review.wordFeedback(q,2),'');assert.equal(review.wordFeedback(q,NaN),'');
 assert.equal(JSON.stringify(q),before);
});

test('Opening, switching and closing inline feedback keeps submitted answers, scores and history unchanged',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'practice'});await h.click({action:'submit'});
 const before=snapshot(h),q=before.session.questions[0];
 const panel={hidden:true,innerHTML:'',setAttribute(){}},status={textContent:''};
 const card={dataset:{reviewQuestion:encodeURIComponent(q.uid)},querySelector(selector){if(selector==='[data-review-blank-feedback]')return panel;if(selector==='[data-review-blank-feedback]:not([hidden])')return panel.hidden?null:panel;if(selector==='[data-review-blank-status]')return status;return null;},querySelectorAll:()=>buttons};
 const buttons=[0,1].map(i=>({dataset:{reviewBlank:String(i)},attributes:{'aria-expanded':'false'},getAttribute(key){return this.attributes[key];},setAttribute(key,value){this.attributes[key]=value;},focus(){this.focused=true;},closest(selector){return selector==='button'?this:card;}}));
 const click=button=>h.host.onclick({target:button});
 await click(buttons[0]);assert.equal(panel.hidden,false);assert.equal(buttons[0].getAttribute('aria-expanded'),'true');assert(panel.innerHTML.includes(q.answers[0]));
 await click(buttons[1]);assert.equal(buttons[0].getAttribute('aria-expanded'),'false');assert.equal(buttons[1].getAttribute('aria-expanded'),'true');assert(panel.innerHTML.includes(q.answers[1]));
 let prevented=false;h.host.onkeydown({key:'Escape',target:buttons[1],preventDefault(){prevented=true;}});
 assert.equal(panel.hidden,true);assert.equal(buttons[1].focused,true);assert(prevented);
 await click(buttons[0]);await click(buttons[0]);assert.equal(panel.hidden,true);
 await click(buttons[1]);await click({dataset:{reviewBlankClose:''},closest(selector){return selector==='button'?this:card;}});assert.equal(panel.hidden,true);
 assert.deepEqual(snapshot(h),before);
});

test('Integrated practice gives each SWT 10 minutes and Reading a shared 25 minutes, preserving pause',async()=>{
 const h=client(),clock=clockFor(h),audio=speechHarness();Object.assign(h.ctx,audio.env);h.ctx.passages=swtPassages;
 await h.ctx.ReadingPractice.open();await h.click({start:'practice-mock-1'});
 const initial=snapshot(h).session;assert.deepEqual(Array.from(initial.stages,s=>s.minutes),[10,10,25,10]);assert.equal(initial.deadline,initial.startedAt+10*60000);
 clock.add(2*60000);nextQuestion(h);assert.equal(snapshot(h).session.deadline,clock.now+10*60000);
 clock.add(2*60000);nextQuestion(h);assert.equal(snapshot(h).session.questions[2].type,'dropdown');assert.equal(snapshot(h).session.deadline,clock.now+25*60000);
 h.click({action:'exam-exit'});h.click({action:'exam-confirm'});const parked=snapshot(h).session;assert.equal(parked.deadline,null);assert.equal(parked.pausedRemainingSeconds,25*60);
 clock.add(60000);h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 let active=snapshot(h).session;assert.equal(active.deadline,clock.now+25*60000);assert.match(h.host.innerHTML,/25:00/);
 goToAudio(h);active=snapshot(h).session;const deadline=active.deadline;
 const readyAt=active.audioStates[active.questions[active.index].uid].readyAt;clock.set(readyAt);h.timers.at(-1)();const utterance=audio.utterances.at(-1);utterance.onstart();
 clock.set(deadline);h.timers.at(-1)();utterance.onend();
 const finished=snapshot(h);assert.equal(finished.session.done,true);assert.equal(finished.session.completionReason,'timeout');assert.equal(finished.session.finishedAt,deadline);assert.equal(finished.history.length,1);assert.equal(finished.history[0].excluded,0);
 h.timers.at(-1)();h.host.onchange({target:{dataset:{choice:'0'}}});h.host.oninput({target:{dataset:{swtResponse:''},value:'Too late'}});
 assert.deepEqual(snapshot(h),finished);assert.match(h.host.innerHTML,/submitted automatically/);
});

test('Saved untimed practice drafts retain their original format while new integrated mocks use individual and shared stages',async()=>{
 const h=client(),clock=clockFor(h);h.ctx.passages=swtPassages;await h.ctx.ReadingPractice.open();await h.click({start:'practice-mock-2'});
 const saved=snapshot(h);saved.session.deadline=null;delete saved.session.stages;delete saved.session.stageIndex;saved.session.formatVersion=5;h.values.set(storageKey('first'),JSON.stringify(saved));
 clock.add(60*60000);h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 assert.equal(snapshot(h).session.done,false);assert.equal(snapshot(h).session.deadline,null);assert.match(h.host.innerHTML,/Untimed practice/);
 h.click({action:'home'});assert.match(h.host.innerHTML,/previous untimed format/);
 await h.click({start:'practice-mock-2'});assert.equal(snapshot(h).session.deadline-clock.now,10*60000);
});

test('Switching task libraries parks a running mock until the student resumes it',async()=>{
 const h=client();h.ctx.passages=swtPassages;await h.ctx.ReadingPractice.open({mockId:'practice-mock-1'});
 const before=snapshot(h).session;
 await h.ctx.ReadingPractice.open({libraryId:'mcma'});const parked=snapshot(h).session;
 assert.match(h.host.innerHTML,/Reading Multiple Answers/);assert.doesNotMatch(h.host.innerHTML,/data-start=/);
 assert.equal(parked.id,before.id);assert.equal(parked.deadline,null);assert(Number.isFinite(parked.pausedRemainingSeconds));
 await h.ctx.ReadingPractice.open({history:true});assert.equal(snapshot(h).session.deadline,null);
 assert.match(h.host.innerHTML,/Reading mock attempts/);assert.match(h.host.innerHTML,/Continue mock/);
});

test('Feedback filters distinguish partial, blank, pending and excluded answers without changing their points',()=>{
 const review=require('../public/reading-review');
 const questions=[{uid:'partial',type:'dropdown',answers:['a','b']},{uid:'right',type:'mcsa',answer:0},{uid:'wrong',type:'mcsa',answer:0},{uid:'blank',type:'swt'},{uid:'pending',type:'swt'},{uid:'audio',type:'hcs',answer:0}];
 const session={questions,answers:{partial:['a'],right:[0],wrong:[1],blank:['   '],pending:['My response'],audio:[]},assessments:{},audioStates:{}};
 const before=JSON.stringify(session),points=totals(session),model=review.models(session,score);
 assert.deepEqual(model.map(item=>item.status),['review','correct','review','unanswered','pending','excluded']);
 const ids=(filter,type='all')=>model.filter(item=>review.matches(item,{filter,type})).map(item=>item.q.uid);
 assert.deepEqual(ids('review'),['partial','wrong','blank']);assert.deepEqual(ids('correct'),['right']);assert.deepEqual(ids('unassessed'),['pending','audio']);assert.deepEqual(ids('unanswered'),['blank']);assert.deepEqual(ids('review','swt'),['blank']);assert.deepEqual(ids('correct','hcs'),[]);
 assert.equal(JSON.stringify(session),before);assert.deepEqual(totals(session),points);
});

function mountReviewNodes(h,session){
 const node=(dataset={})=>({dataset,hidden:false,textContent:'',attributes:{},setAttribute(key,value){this.attributes[key]=value;}});
 const questions=new Map(session.questions.map(q=>[encodeURIComponent(q.uid),node()]));
 const filters=['all','review','correct','unanswered','unassessed'].map(value=>node({reviewFilter:value}));
 const types=[...new Set(session.questions.map(q=>q.type))].map(value=>node({reviewType:value}));
 const contexts=[node(),node()],counts=filters.map(button=>node({filterCount:button.dataset.reviewFilter}));
 const singles=Object.fromEntries(['context','task','reset','count','empty','overview','retry'].map(key=>['[data-review-'+key+']',node()]));
 const originalHTML=h.host.innerHTML;
 h.host.querySelector=selector=>selector==='[data-review-session="'+encodeURIComponent(session.id)+'"]'?node():singles[selector]||questions.get(selector.match(/^\[data-review-question="([^"]+)"\]$/)?.[1])||null;
 h.host.querySelectorAll=selector=>({'[data-review-filter]':filters,'[data-review-type]':types,'[data-review-context-content]':contexts,'[data-filter-count]':counts}[selector]||[]);
 return {questions,filters,types,contexts,counts,singles,originalHTML};
}

test('Feedback controls filter in place and keep passages visible without altering saved answers',async()=>{
 const {h}=await mixedClient();while(!snapshot(h).session.done)nextQuestion(h);
 const before=snapshot(h),nodes=mountReviewNodes(h,before.session);
 h.click({reviewFilter:'unanswered'});
 assert.equal([...nodes.questions.values()].filter(node=>!node.hidden).length,before.session.questions.length);
 assert.equal(nodes.filters.find(node=>node.dataset.reviewFilter==='unanswered').attributes['aria-pressed'],'true');
 h.host.onchange({target:{dataset:{reviewTask:''},value:'swt'}});
 assert.equal([...nodes.questions.values()].filter(node=>!node.hidden).length,2);assert.equal(nodes.singles['[data-review-task]'].value,'swt');assert.equal(nodes.counts.find(node=>node.dataset.filterCount==='all').textContent,'2');
 h.click({reviewFilter:'correct'});assert.equal(nodes.singles['[data-review-empty]'].hidden,false);assert.equal(nodes.singles['[data-review-reset]'].hidden,false);
 assert(nodes.contexts.every(node=>!node.hidden));assert.doesNotMatch(h.host.innerHTML,/data-review-context\s|Show passages|Hide passages/);
 h.click({reviewReset:''});assert([...nodes.questions.values()].every(node=>!node.hidden));assert.equal(nodes.singles['[data-review-empty]'].hidden,true);
 h.click({reviewType:'hcs'});assert.equal([...nodes.questions.values()].filter(node=>!node.hidden).length,2);
 h.click({reviewType:'hcs'});assert([...nodes.questions.values()].every(node=>!node.hidden));
 assert.equal(h.host.innerHTML,nodes.originalHTML);assert.deepEqual(snapshot(h),before);
});

test('A completed SWT assessment updates the review while preserving filters, source visibility and audio cards',async()=>{
 const {h}=await mixedClient(true);h.ctx.requestSwtGrade=async()=>{throw Error('Try again');};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My saved summary.'}});while(!snapshot(h).session.done)nextQuestion(h);await flush();
 const before=snapshot(h),nodes=mountReviewNodes(h,before.session),swt=before.session.questions[0];
 h.click({reviewFilter:'unassessed'});
 const pendingCount=[...nodes.questions.values()].filter(node=>!node.hidden).length;assert.equal(pendingCount,1);
 h.ctx.requestSwtGrade=async()=>confirmedGrade;await h.click({action:'retry-swt',reviewUid:swt.uid});
 assert.equal(h.host.innerHTML,nodes.originalHTML);assert.equal(nodes.filters.find(node=>node.dataset.reviewFilter==='unassessed').attributes['aria-pressed'],'true');
 assert.equal([...nodes.questions.values()].filter(node=>!node.hidden).length,0);assert(nodes.contexts.every(node=>!node.hidden));
 assert.match(nodes.questions.get(encodeURIComponent(swt.uid)).outerHTML,/8\/9 SWT points/);
 assert.match(nodes.singles['[data-review-overview]'].innerHTML,/0<\/strong> unassessed/);
 for(const q of before.session.questions.filter(q=>['hcs','hiw'].includes(q.type)))assert.equal(nodes.questions.get(encodeURIComponent(q.uid)).outerHTML,undefined);
 assert.deepEqual(snapshot(h).session.answers,before.session.answers);assert.equal(snapshot(h).history.length,1);assert.equal(snapshot(h).history[0].pending,0);
});

test('Sectional SWT assessment starts on Next and both grades are ready at finish without interrupting answers',async()=>{
 const h=client(),clock=clockFor(h),jobs=[];h.ctx.passages=swtPassages;
 h.ctx.requestSwtGrade=payload=>new Promise(resolve=>jobs.push({payload,resolve}));
 await h.ctx.ReadingPractice.open();await h.click({start:'sectional-mock-1'});
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My first submitted summary.'}});nextQuestion(h);
 assert.equal(jobs.length,1);assert.equal(jobs[0].payload.text,'My first submitted summary.');assert.equal(snapshot(h).session.index,1);assert.equal(snapshot(h).history.length,0);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'I am still writing the second summary.'}});const secondHTML=h.host.innerHTML,secondDeadline=snapshot(h).session.deadline;
 jobs[0].resolve(confirmedGrade);await flush();assert.equal(h.host.innerHTML,secondHTML);assert.equal(snapshot(h).session.deadline,secondDeadline);assert.equal(snapshot(h).session.answers[snapshot(h).session.questions[1].uid][0],'I am still writing the second summary.');
 nextQuestion(h);assert.equal(jobs.length,2);const readingHTML=h.host.innerHTML,readingDeadline=snapshot(h).session.deadline;
 jobs[1].resolve(confirmedGrade);await flush();assert.equal(h.host.innerHTML,readingHTML);assert.equal(snapshot(h).session.deadline,readingDeadline);assert.equal(snapshot(h).history.length,0);
 while(!snapshot(h).session.done)nextQuestion(h);
 assert.equal(jobs.length,2);assert.equal(snapshot(h).history.length,1);assert.equal(snapshot(h).history[0].pending,0);assert.equal((h.host.innerHTML.match(/8\/9 SWT points/g)||[]).length,2);
 assert.doesNotMatch(h.host.innerHTML,/SWT assessment pending|Retry pending SWT/);assert.equal(clock.now<readingDeadline,true);
});

test('SWT timeout starts background assessment and refresh recovers only the locked response',async()=>{
 const {h,clock}=await mixedClient(),jobs=[];h.ctx.requestSwtGrade=payload=>new Promise(resolve=>jobs.push({payload,resolve}));
 h.host.oninput({target:{dataset:{swtResponse:''},value:'A response submitted when time expires.'}});
 clock.set(snapshot(h).session.deadline);h.timers.at(-1)();assert.equal(jobs.length,1);assert.equal(snapshot(h).session.index,1);assert.equal(snapshot(h).history.length,0);
 const deadline=snapshot(h).session.deadline;h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 assert.equal(jobs.length,2);assert.equal(jobs[1].payload.text,jobs[0].payload.text);assert.equal(snapshot(h).session.deadline,deadline);
 jobs[0].resolve({...confirmedGrade,raw_score:1});await flush();assert.equal(snapshot(h).session.assessments[snapshot(h).session.questions[0].uid].status,'working');
 jobs[1].resolve(confirmedGrade);await flush();assert.equal(snapshot(h).session.assessments[snapshot(h).session.questions[0].uid].result.raw_score,8);assert.equal(snapshot(h).history.length,0);
 nextQuestion(h);assert.equal(jobs.length,2,'The blank second SWT must not be sent for assessment');
});

test('An unfinished mock background grade cannot create history or overwrite a replacement attempt',async()=>{
 const {h}=await mixedClient();let resolve;h.ctx.requestSwtGrade=()=>new Promise(r=>resolve=r);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'A submitted response in an abandoned mock.'}});nextQuestion(h);
 await h.click({start:'practice-mock-4'});const before=snapshot(h),html=h.host.innerHTML;
 resolve(confirmedGrade);await flush();assert.deepEqual(snapshot(h),before);assert.equal(h.host.innerHTML,html);assert.equal(snapshot(h).history.length,0);
});

test('Account switching discards in-flight background SWT writes',async()=>{
 const {h}=await mixedClient();let resolve;h.ctx.requestSwtGrade=()=>new Promise(r=>resolve=r);
 h.host.oninput({target:{dataset:{swtResponse:''},value:'Private submitted response.'}});nextQuestion(h);
 const first=h.values.get(storageKey('first'));h.ctx.currentUserId='second';await h.ctx.ReadingPractice.open();const second=h.values.get(storageKey('second'));
 resolve(confirmedGrade);await flush();assert.equal(h.values.get(storageKey('first')),first);assert.equal(h.values.get(storageKey('second')),second);assert.doesNotMatch(h.host.innerHTML,/Private submitted response/);
});

test('A background SWT failure preserves the answer and is retried once on final submission',async()=>{
 const {h}=await mixedClient();let calls=0;h.ctx.requestSwtGrade=async()=>{if(++calls===1)throw Error('Temporary connection failure');return confirmedGrade;};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'A saved summary for background assessment.'}});nextQuestion(h);await flush();
 assert.equal(calls,1);assert.equal(snapshot(h).history.length,0);assert.equal(snapshot(h).session.assessments[snapshot(h).session.questions[0].uid].status,'error');
 while(!snapshot(h).session.done)nextQuestion(h);await flush();assert.equal(calls,2);assert.equal(snapshot(h).history[0].pending,0);
 await h.click({action:'retry-swt',reviewUid:snapshot(h).session.questions[0].uid});assert.equal(calls,2,'Confirmed background grades must be reused');
});

test('Fast completion shows an honest pending result that updates as the background assessment finishes',async()=>{
 const {h}=await mixedClient();let resolve,calls=0;h.ctx.requestSwtGrade=()=>{calls++;return new Promise(r=>resolve=r);};
 h.host.oninput({target:{dataset:{swtResponse:''},value:'My submitted response.'}});nextQuestion(h);while(!snapshot(h).session.done)nextQuestion(h);
 assert.equal(calls,1);assert.equal(snapshot(h).history[0].pending,1);assert.match(h.host.innerHTML,/SWT assessment pending/);
 resolve(confirmedGrade);await flush();assert.equal(snapshot(h).history[0].pending,0);assert.match(h.host.innerHTML,/8\/9 SWT points/);
});

test('All imported mocks and practice questions have complete, usable answer keys and per-blank feedback',()=>{
 assert.equal(bank.importedSets.length,6);assert.equal(bank.sourceImports.commit,'439880edb0989697275809e9e82b00eb0c3176e9');
 const seen=new Set();
 for(const [i,set] of bank.importedSets.entries()){
  assert.equal(set.questions.length,20);assert.equal(set.questions.filter(q=>q.type==='dropdown').length,10);assert.equal(set.questions.filter(q=>q.type==='wordbank').length,10);assert.equal(set.questions.reduce((n,q)=>n+q.answers.length,0),[90,90,90,91,99,90][i]);
 }
 const questions=[...bank.importedSets.flatMap(s=>s.questions),...bank.practiceLibraries.filter(l=>l.id!=='hiw').flatMap(l=>l.questions)];
 assert.equal(questions.length,220);
 for(const q of questions){
  assert(!seen.has(q.uid));seen.add(q.uid);assert.equal(score(q,q.answers).earned,q.answers.length);assert.equal(score(q,[]).earned,0);
  assert.equal([...q.passage.matchAll(/\[\[\d+\]\]/g)].length,q.answers.length);assert.equal(q.reasoning.blanks.length,q.answers.length);
  q.answers.forEach((answer,i)=>{assert((q.options?.[i]||q.bank).includes(answer));assert.equal(q.reasoning.blanks[i].answer,answer);assert(q.reasoning.blanks[i].explanation);});
  if(q.type==='wordbank')assert.equal(new Set(q.answers).size,q.answers.length,'Each word can fill one blank');
 }
 assert.deepEqual(bank.practiceLibraries.map(l=>l.questions.length),[50,50,20]);
});

test('Twenty HIW recordings have exact word-position keys and meaning feedback',()=>{
 const questions=bank.practiceLibraries.find(l=>l.id==='hiw').questions;assert.equal(questions.length,20);assert.equal(new Set(questions.map(q=>q.title)).size,20);
 for(const q of questions){
  const spoken=q.audioText.split(/\s+/),written=q.passage.split(/\s+/);assert(!q.cefrTarget);assert(spoken.length>=110&&spoken.length<=150);assert.equal(spoken.length,written.length);
  assert.deepEqual(written.flatMap((word,i)=>word===spoken[i]?[]:[i]),q.answers);assert.equal(q.answers.length,6);assert.equal(score(q,q.answers).earned,6);
  for(const c of q.corrections){assert.equal(c.written,written[c.index]);assert.equal(c.spoken,spoken[c.index]);assert(c.explanation.length>25);}
 }
});

test('Reading Practice mock mirrors the Reading section with one 23-minute timer',async()=>{
 const h=client(),clock=clockFor(h);await h.ctx.ReadingPractice.open();
 h.ctx.fetch=async()=>{throw Error('Reading Practice mocks must not fetch SWT passages');};
 await h.click({start:'reading-practice-mock-1'});
 const initial=snapshot(h).session;
 assert.equal(initial.questions.length,16);
 assert.equal(initial.deadline-clock.now,23*60000);
 assert.match(h.host.innerHTML,/data-exam-player/);
 assert.deepEqual(initial.questions.map(q=>q.type),[
  ...Array(5).fill('dropdown'),...Array(2).fill('mcma'),...Array(2).fill('reorder'),...Array(5).fill('wordbank'),...Array(2).fill('mcsa')
 ]);
 assert.equal(initial.stages,undefined);
 assert.match(initial.name,/Reading Practice Mock 1/);
});
test('Practice draft and result links stay under their task, using original saved indices',async()=>{
 const h=client();await h.ctx.ReadingPractice.open({libraryId:'mcma'});
 const libraries=require('../public/practice-catalogue').readingLibraries(bank);
 const one=libraries.find(l=>l.id==='mcma').questions[0],two=libraries.find(l=>l.id==='mcsa').questions[0];
 await h.click({practiceUid:one.uid});const id=snapshot(h).session.id;
 await h.ctx.ReadingPractice.open({libraryId:'mcsa'});await h.click({practiceUid:two.uid});
 await h.ctx.ReadingPractice.open({libraryId:'mcma'});
 assert.match(h.host.innerHTML,/Saved question drafts/);assert.match(h.host.innerHTML,/data-draft="0"/);
 h.click({draft:'0'});assert.equal(snapshot(h).session.id,id);
 h.click({action:'submit'});await h.ctx.ReadingPractice.open({libraryId:'mcma'});
 assert.match(h.host.innerHTML,/Question attempts/);assert.match(h.host.innerHTML,/data-history="0"/);
 await h.ctx.ReadingPractice.open({history:true});
 assert.doesNotMatch(h.host.innerHTML,/data-history=/);assert.doesNotMatch(h.host.innerHTML,/data-draft=/);
 assert.doesNotMatch(h.host.innerHTML,/data-start=|data-browse-library=|mockFamily/);
});

test('Question practice supports a shared scrolling list, search, draft recovery, feedback and account-isolated progress',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();h.click({browseLibrary:'dropdown'});
 assert.equal((h.host.innerHTML.match(/data-practice-uid=/g)||[]).length,72);assert.match(h.host.innerHTML,/72 questions/);
 const listing={innerHTML:''},query=h.host.querySelector.bind(h.host);h.host.querySelector=s=>s==='[data-library-list]'?listing:query(s);
 assert.match(h.host.innerHTML,/pte:RFIB_017/);assert.match(h.host.innerHTML,/pte:RFIB_001/);
 h.host.oninput({target:{dataset:{librarySearch:''},value:'How Winds Form'}});assert.equal((listing.innerHTML.match(/data-practice-uid=/g)||[]).length,1);assert.match(listing.innerHTML,/pte:RFIB_001/);
 const q=bank.practiceLibraries[0].questions[0];await h.click({practiceUid:q.uid});assert.equal(snapshot(h).session.practiceUid,q.uid);assert.equal(snapshot(h).session.deadline,null);
 h.host.onchange({target:{dataset:{answer:'0'},value:q.answers[0]}});h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();assert.equal(snapshot(h).session.answers[q.uid][0],q.answers[0]);
 q.answers.forEach((value,i)=>h.host.onchange({target:{dataset:{answer:String(i)},value}}));h.click({action:'check'});assert.match(h.host.innerHTML,/Why each answer fits/);h.click({action:'submit'});
 assert.equal(snapshot(h).practiceResults[q.uid].earned,4);assert.match(h.host.innerHTML,/Your answer/);
 h.click({browseLibrary:'dropdown'});assert.match(h.host.innerHTML,/Completed · 1 submitted/);assert.match(h.host.innerHTML,/4\/4 points/);
 h.ctx.currentUserId='second';await h.ctx.ReadingPractice.open();h.click({browseLibrary:'dropdown'});assert.doesNotMatch(h.host.innerHTML,/points · Completed/);assert.equal(h.values.get(storageKey('first')).includes(q.uid),true);
});

test('New HIW practice autoplays its fixed recording and saves highlights with full feedback',async()=>{
 const h=client(),clock=clockFor(h),audio=speechHarness(),recordings=[];Object.assign(h.ctx,audio.env);h.ctx.Audio=class{constructor(url){this.url=url;recordings.push(this);}play(){return Promise.resolve();}pause(){}};
 await h.ctx.ReadingPractice.open();h.click({browseLibrary:'hiw'});assert.equal((h.host.innerHTML.match(/data-practice-uid=/g)||[]).length,20);
 const q=bank.practiceLibraries.find(l=>l.id==='hiw').questions[0];await h.click({practiceUid:q.uid});assert.match(h.host.innerHTML,/<h2>Standards and discretion<\/h2>/);
 clock.add(10000);h.timers.at(-1)();assert.equal(recordings.length,1);assert.equal(recordings[0].url,h.ctx.ReadingMockTools.approvedQuestion(q).audioUrl);assert.equal(audio.utterances.length,0);
 recordings[0].onplaying();q.answers.forEach(index=>h.click({hiwWord:String(index)}));recordings[0].onended();h.click({action:'submit'});
 assert.equal(snapshot(h).practiceResults[q.uid].earned,6);assert.equal(snapshot(h).history[0].excluded,0);assert.match(h.host.innerHTML,/Meaning in context/);assert.match(h.host.innerHTML,/Legitimacy depends on purposes/);
 const first=snapshot(h).session.id;await h.click({action:'retry-question'});
 assert.notEqual(snapshot(h).session.id,first);assert.match(h.host.innerHTML,/data-action="skip-audio"/);
 await h.click({action:'skip-audio'});assert.equal(snapshot(h).session.audioStates[q.uid].status,'skipped');
 clock.add(10000);h.timers.at(-1)();assert.equal(recordings.length,1);
 q.answers.forEach(index=>h.click({hiwWord:String(index)}));h.click({action:'submit'});
 assert.equal(snapshot(h).practiceResults[q.uid].earned,6);
});
test('Practice Back and Next traverse the task library and restore an answered draft',async()=>{
 const h=client();await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const questions=require('../public/practice-catalogue').readingLibraries(bank).find(l=>l.id==='dropdown').questions;
 await h.click({practiceUid:questions[0].uid});const first=snapshot(h).session.id;
 h.host.onchange({target:{dataset:{answer:'0'},value:questions[0].answers[0]}});
 await h.click({move:'1'});assert.equal(snapshot(h).session.practiceUid,questions[1].uid);
 await h.click({move:'-1'});assert.equal(snapshot(h).session.id,first);
 assert.equal(snapshot(h).session.answers[questions[0].uid][0],questions[0].answers[0]);
 assert.match(h.host.innerHTML,/data-move="-1" disabled/);
});


test('Reading results remain visible and completed practice keeps navigation', () => {
 const source=fs.readFileSync(require.resolve('../public/reading-practice'),'utf8');
 assert.match(source,/data-reading-recent-results/);
 assert.doesNotMatch(source,/recentResultsOpen/);
 assert.match(source,/Completed mocks/);
 assert.match(source,/reading-practice-dock/);
 assert.match(source,/Time mode: Untimed/);
 assert.match(source,/data-move="-1"/);
 assert.match(source,/reading-next-action/);
});

test('Every Reading and Listening question library supports Next and Back without losing the first attempt',async()=>{
 const libraries=require('../public/practice-catalogue').readingLibraries(bank);
 for(const library of libraries){
  if(library.questions.length<2)continue;
  const h=client();await h.ctx.ReadingPractice.open({libraryId:library.id});
  await h.click({practiceUid:library.questions[0].uid});const id=snapshot(h).session.id;
  await h.click({move:'1'});
  assert.equal(snapshot(h).session.practiceUid,library.questions[1].uid,library.id+' Next');
  await h.click({move:'-1'});
  assert.equal(snapshot(h).session.id,id,library.id+' Back restores the first attempt');
 }
});

test('Reorder practice uses Source/Target panels and supports transfer, ordering and return',async()=>{
 const h=client();await h.ctx.ReadingPractice.open({libraryId:'reorder'});
 const uid=h.host.innerHTML.match(/data-practice-uid="([^"]+)"/)[1];await h.click({practiceUid:uid});
 const q=snapshot(h).session.questions[0],keys=q.items.map(item=>item.key);
 assert.match(h.host.innerHTML,/<h3>Source<\/h3>/);assert.match(h.host.innerHTML,/<h3>Target<\/h3>/);
 await h.click({paragraph:keys[0],panel:'source'});await h.click({transfer:'target'});
 await h.click({paragraph:keys[1],panel:'source'});await h.click({transfer:'target'});
 assert.deepEqual(snapshot(h).session.answers[q.uid],keys.slice(0,2));
 await h.click({orderStep:'-1'});assert.deepEqual(snapshot(h).session.answers[q.uid],[keys[1],keys[0]]);
 await h.click({transfer:'source'});assert.deepEqual(snapshot(h).session.answers[q.uid],[keys[0]]);
 const previous=snapshot(h).session.id;await h.click({action:'retry-question'});assert.notEqual(snapshot(h).session.id,previous);assert.deepEqual(snapshot(h).session.answers[q.uid]||[],[]);assert.deepEqual(snapshot(h).drafts.find(a=>a.id===previous).answers[q.uid],[keys[0]]);
 assert.match(h.host.innerHTML,/Move paragraphs here/);
});

test('Reading library search keeps the question number, title and ID used by the answer workspace',async()=>{
 const h=client(),library=require('../public/practice-catalogue').readingLibraries(bank).find(l=>l.id==='dropdown');
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const target=library.questions[4],list={innerHTML:''},originalQuery=h.host.querySelector;
 h.host.querySelector=selector=>selector==='[data-library-list]'?list:originalQuery(selector);
 h.host.oninput({target:{dataset:{librarySearch:''},value:target.id}});
 assert.match(list.innerHTML,/Question 5/);
 assert(list.innerHTML.includes(target.id));
 assert(list.innerHTML.includes(target.title));
 await h.click({practiceUid:target.uid});
 assert.match(h.host.innerHTML,/#5 · Dropdown blanks/);
 assert.match(h.host.innerHTML,/Question 1 of 1/);
 assert.match(h.host.innerHTML,/reading-individual-layout/);
 assert.match(h.host.innerHTML,/data-studio-route="reading-dropdown" aria-current="page"/);
 h.host.onchange({target:{dataset:{answer:'0'},value:target.answers[0]}});
 await h.click({action:'check'});
 assert.equal(snapshot(h).session.answers[target.uid][0],target.answers[0]);
 await h.click({action:'submit'});
 assert.match(h.host.innerHTML,/Practice feedback/);
 assert.match(h.host.innerHTML,/data-studio-route="reading-dropdown" aria-current="page"/);
});

test('NAV-05/06: Reading retains the selected ordered queue, draft and list context across Next and refresh',async()=>{
 const h=client();await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const items=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions;
 const chosen=[items[7],items[17],items[27]];
 await h.click({practiceUid:chosen[0].uid});
 h.host.onchange({target:{dataset:{answer:'0'},value:chosen[0].answers[0]}});
 const saved=snapshot(h);saved.session.practiceContext={id:'dropdown',query:'retained search',page:2,queue:chosen.map(q=>q.uid),selectedUid:chosen[0].uid,scrollTop:430};
 h.values.set(storageKey('first'),JSON.stringify(saved));h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 await h.click({move:'1'});assert.equal(snapshot(h).session.practiceUid,chosen[1].uid);
 await h.click({move:'1'});assert.equal(snapshot(h).session.practiceUid,chosen[2].uid);
 const count=snapshot(h).drafts.length;await h.click({move:'1'});assert.equal(snapshot(h).drafts.length,count);
 await h.click({move:'-1'});await h.click({move:'-1'});
 assert.equal(snapshot(h).session.practiceUid,chosen[0].uid);assert.equal(snapshot(h).session.answers[chosen[0].uid][0],chosen[0].answers[0]);
 await h.click({action:'home'});assert.match(h.host.innerHTML,/value="retained search"/);
});
test('NAV-05: Entering a searched Reading list freezes exactly its matching IDs and disables both one-item boundaries',async()=>{
 const h=client();await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const items=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions,target=items[4];
 h.host.oninput({target:{dataset:{librarySearch:''},value:target.id}});await h.click({practiceUid:target.uid});
 assert.deepEqual([...snapshot(h).session.practiceContext.queue],Array.from(items.filter(q=>[q.title,q.topic,q.id].join(' ').toLowerCase().includes(target.id.toLowerCase())),q=>q.uid));
 assert.match(h.host.innerHTML,/data-move="-1" disabled/);assert.match(h.host.innerHTML,/data-move="1" disabled/);
});
test('NAV-09: A copied Reading question link opens a list without creating an attempt',async()=>{
 const h=client(),items=require('../public/practice-catalogue').readingLibraries(bank).find(l=>l.id==='dropdown').questions;
 await h.ctx.ReadingPractice.open({libraryId:'dropdown',practiceUid:items[4].uid,navigation:true});
 assert.equal(snapshot(h).session,null);assert.match(h.host.innerHTML,/Find a question/);
});

test('Reading saved responses with empty or stale context cannot jump into the bank',async()=>{
 for(const queue of [null,[],['unavailable']]){
  const h=client();await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
  const items=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions;
  await h.click({practiceUid:items[4].uid});
  const saved=snapshot(h);saved.session.practiceContext={id:'dropdown',queue};
  h.values.set(storageKey('first'),JSON.stringify(saved));h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open({attemptId:saved.session.id});
  await h.click({move:'1'});assert.equal(snapshot(h).session.practiceUid,items[4].uid);
  assert.match(h.host.innerHTML,/data-move="1" disabled/);
 }
});

test('Reading history highlights the newest completion, retains original indices and uses Brisbane dates',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'practice'});await h.click({action:'submit'});
 const base=snapshot(h).session,old={...base,id:'old-history',name:'Reading Practice Mock 5',finishedAt:Date.parse('2026-09-30T01:00:00Z')},latest={...base,id:'latest-history',name:'Integrated Reading & Listening Sectional Mock 1',finishedAt:Date.parse('2026-11-02T23:30:00Z')};
 const saved={session:old,history:[old,{...base,id:'question',practiceUid:'private-question'},latest],drafts:[{...base,id:'draft',done:false,name:'Reading Practice Mock 2',index:0}],practiceResults:{}};
 h.values.set(storageKey('first'),JSON.stringify(saved));h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open({history:true});
 const html=h.host.innerHTML;assert(html.indexOf('latest-history')<html.indexOf('old-history'));assert.match(html,/Latest completed mock/);assert.match(html,/3 Nov 2026/);assert.match(html,/AEST/);assert.match(html,/data-history="2"/);assert.doesNotMatch(html,/data-history="1"/);assert.match(html,/Continue mock/);assert.doesNotMatch(html,/Review result/);assert.doesNotMatch(html,/<details[^>]*data-reading-recent-results/);
 const before=snapshot(h);await h.click({history:'2'});assert.match(h.host.innerHTML,/Integrated Reading &amp; Listening Sectional Mock 1/);assert.deepEqual(snapshot(h).history,before.history);
 await h.click({action:'home'});await h.click({history:'0'});assert.match(h.host.innerHTML,/Reading Practice Mock 5/);
});

test('Reading restores reconciled account history when browser storage is unavailable and keeps owners isolated',async()=>{
 const h=client();await h.ctx.ReadingPractice.open();await h.click({start:'practice'});await h.click({action:'submit'});const saved=snapshot(h),original=JSON.stringify(saved.history);
 h.ctx.AccountProgress=require('../public/account-progress');
 h.ctx.localAccountProgress=uid=>({readingProgress:uid==='first'?saved:{}});
 h.ctx.LocalStore={set:()=>true};h.ctx.localStorage.getItem=()=>{throw Error('Synthetic blocked cache');};h.ctx.localStorage.setItem=()=>{throw Error('Synthetic blocked cache');};
 h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open({history:true});
 assert.match(h.host.innerHTML,/Completed mocks <span>\(1\)/);assert.match(h.host.innerHTML,/data-history="0"/);
 await h.click({history:'0'});assert.match(h.host.innerHTML,/Session complete/);assert.equal(JSON.stringify(saved.history),original);
 h.ctx.currentUserId='second';await h.ctx.ReadingPractice.open({history:true});assert.match(h.host.innerHTML,/No completed mocks yet/);assert.doesNotMatch(h.host.innerHTML,/data-history="0"/);
});

test('Reading answers use the shared durable practice adapter when native localStorage writes fail',async()=>{
 const h=client(),backups=new Map();h.ctx.LocalStore={set:(key,value)=>{backups.set(key,structuredClone(value));return true;}};
 h.ctx.localAccountProgress=uid=>({readingProgress:backups.get(storageKey(uid))||{}});h.ctx.localStorage.setItem=()=>{throw Error('Synthetic full cache');};
 await h.ctx.ReadingPractice.open();await h.click({start:'practice'});h.host.onchange({target:{dataset:{answer:'0'},value:'Calm'}});
 const saved=backups.get(storageKey('first'));assert(saved?.session);assert(JSON.stringify(saved.session.answers).includes('Calm'));
 h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();assert.match(h.host.innerHTML,/option selected value="Calm"/);
});

test('All five Reading menus start fresh, offer explicit Resume draft and retain earlier attempts',async()=>{
 for(const id of ['dropdown','mcma','reorder','wordbank','mcsa']){
  const h=client();await h.ctx.ReadingPractice.open({libraryId:id});const item=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id===id).questions[0];
  await h.click({practiceUid:item.uid});const first=snapshot(h).session.id;
  await h.click({action:'home'});assert.match(h.host.innerHTML,new RegExp('data-reading-resume="'+first+'"'));await h.click({readingResume:first});assert.equal(snapshot(h).session.id,first,id+' explicit Resume restores the attempt');await h.click({action:'home'});await h.click({practiceUid:item.uid});assert.notEqual(snapshot(h).session.id,first,id+' primary Practise opens a fresh attempt');assert.deepEqual(snapshot(h).session.answers,{});
  await h.click({action:'retry-question'});const fresh=snapshot(h).session.id;assert.notEqual(fresh,first);assert(snapshot(h).drafts.some(a=>a.id===first));assert.match(h.host.innerHTML,/Previous attempts/);assert.match(h.host.innerHTML,new RegExp('data-saved-practice-attempt="'+first+'"'));
  await h.click({savedPracticeAttempt:first});assert.equal(snapshot(h).session.id,first);assert(snapshot(h).drafts.some(a=>a.id===fresh));
 }
});
test('A completed Reading answer keeps its confirmed result when a fresh attempt opens',async()=>{
 const h=client();await h.ctx.ReadingPractice.open({libraryId:'dropdown'});const item=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions[0];await h.click({practiceUid:item.uid});
 const draftId=snapshot(h).session.id;await h.click({action:'retry-question'});
 item.answers.forEach((value,i)=>h.host.onchange({target:{dataset:{answer:String(i)},value}}));await h.click({action:'submit'});const result=snapshot(h).history[0],original=JSON.stringify(result.answers);assert.equal(result.earned,result.possible);
 assert.doesNotMatch(h.host.innerHTML,new RegExp('data-saved-practice-attempt="'+draftId+'"'));
 assert(snapshot(h).drafts.some(a=>a.id===draftId));
 await h.click({action:'retry-question'});const draft=snapshot(h).session.id;assert.notEqual(draft,result.id);assert.equal(JSON.stringify(snapshot(h).history.find(a=>a.id===result.id).answers),original);await h.click({savedPracticeAttempt:result.id});assert.equal(snapshot(h).session.id,draft);assert.match(h.host.innerHTML,new RegExp('data-review-session="'+result.id+'"'));assert.match(h.host.innerHTML,new RegExp('Task mark '+result.earned+'/'+result.possible+' points'));
});

test('Reading keeps the submission score when sync selects the active copy of a completed attempt',async()=>{
 const h=client(),progress=require('../public/account-progress');
 h.ctx.AccountProgress=progress;
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const q=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions[0];
 await h.click({practiceUid:q.uid});
 q.answers.forEach((value,i)=>h.host.onchange({target:{dataset:{answer:String(i)},value}}));
 await h.click({action:'submit'});
 const submitted=progress.unpackReading(snapshot(h));
 assert.equal(submitted.session.earned,q.answers.length);
 const remote={session:{...submitted.session,updatedAt:submitted.session.updatedAt+1}};
 await h.click({action:'retry-question'});
 const merged=progress.mergeReading(snapshot(h),remote);
 const prior=merged.history.find(a=>a.id===submitted.session.id);
 assert.equal(prior.earned,q.answers.length);
 assert.equal(prior.possible,q.answers.length);
});

test('Reading cards and exact feedback links leave a newer draft untouched across the selected queue',async()=>{
 const h=client(),clock=clockFor(h);
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const items=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions;
 const [first,next]=items;
 await h.click({practiceUid:first.uid});
 h.host.onchange({target:{dataset:{answer:'0'},value:first.answers[0]}});
 await h.click({action:'submit'});
 const older=snapshot(h).history[0].id;
 clock.add(1000);await h.click({action:'retry-question'});await h.click({action:'submit'});
 const latest=snapshot(h).history[0].id;
 clock.add(1000);await h.click({action:'retry-question'});
 const draft=snapshot(h).session.id;
 const records=snapshot(h);
 records.history.find(attempt=>attempt.id===older).questions[0].passage+=' Archived text <marker>.';
 h.values.set(storageKey('first'),JSON.stringify(records));
 h.ctx.ReadingPractice.reset();
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 assert.match(h.host.innerHTML,new RegExp('data-reading-review="'+latest+'"'));
 assert.match(h.host.innerHTML,new RegExp('data-reading-resume="'+draft+'"'));
 await h.click({readingReview:latest,readingReviewUid:first.uid});
 assert.match(h.host.innerHTML,/Practice feedback/);
 assert.doesNotMatch(h.host.innerHTML,/Exam results|data-timer|data-answer=/);
 assert.match(h.host.innerHTML,new RegExp('data-review-session="'+latest+'"'));
 await h.click({savedPracticeAttempt:older});
 assert.match(h.host.innerHTML,new RegExp('data-review-session="'+older+'"'));
 assert.match(h.host.innerHTML,/Task mark 1\//);
 const original=h.host.innerHTML.match(/<div class="reading-original-question">([\s\S]+?)<\/div>/)?.[1];
 assert.match(original,/Archived text &lt;marker&gt;/);
 assert.match(original,/\[Blank 1\]/);
 assert.doesNotMatch(original,/data-review-blank/);
 assert.match(h.host.innerHTML,/<h3>Original question<\/h3>.*<h3>Scores<\/h3>.*<h2>Feedback<\/h2>.*data-review-blank="0".*Other submissions/s);
 assert.doesNotMatch(h.host.innerHTML,/practice-feedback-date|Saved · Brisbane/);
 await h.click({move:'1'});
 const nextDraft=snapshot(h).session.id;
 assert.equal(snapshot(h).session.practiceUid,next.uid);
 assert.match(h.host.innerHTML,/data-answer=/);
 assert.doesNotMatch(h.host.innerHTML,/data-review-session=|No submitted response yet/);
 assert(snapshot(h).drafts.some(a=>a.id===draft));
 await h.click({move:'-1'});
 assert.equal(snapshot(h).session.id,draft);
 assert.deepEqual(snapshot(h).history,records.history);
 await h.click({move:'1'});
 assert.equal(snapshot(h).session.practiceUid,next.uid);
 assert.notEqual(snapshot(h).session.id,nextDraft);
 assert(snapshot(h).drafts.some(a=>a.id===nextDraft));
});

test('Reading starts blank from the list and Next even after the target has a submission',async()=>{
 const h=client();
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const [one,two]=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions;
 await h.click({practiceUid:two.uid});
 h.host.onchange({target:{dataset:{answer:'0'},value:two.answers[0]}});
 await h.click({action:'submit'});
 const original=snapshot(h).history[0];
 await h.click({action:'home'});
 assert(h.host.innerHTML.indexOf('data-practice-uid="'+two.uid+'"')<h.host.innerHTML.indexOf('data-reading-review="'+original.id+'"'));
 await h.click({practiceUid:two.uid});
 const listDraft=snapshot(h).session.id;
 assert.notEqual(listDraft,original.id);
 assert.deepEqual(snapshot(h).session.answers,{});
 await h.click({action:'home'});
 await h.click({practiceUid:one.uid});
 await h.click({move:'1'});
 const active=snapshot(h).session;
 assert.equal(active.practiceUid,two.uid);
 assert.notEqual(active.id,listDraft);
 assert.deepEqual(active.answers,{});
 assert.equal(active.done,false);
 await h.click({move:'-1'});
 await h.click({action:'submit'});
 await h.click({move:'1'});
 const fresh=snapshot(h).session;
 assert.equal(fresh.practiceUid,two.uid);
 assert.notEqual(fresh.id,active.id);
 assert.deepEqual(fresh.answers,{});
 assert.equal(fresh.done,false);
 assert.deepEqual(snapshot(h).history.find(a=>a.id===original.id),original);
 await h.click({savedPracticeAttempt:original.id});
 assert.match(h.host.innerHTML,new RegExp('data-review-session="'+original.id+'"'));
 assert.equal(snapshot(h).session.id,fresh.id);
});

test('Untimed Reading starts immediately and a legacy countdown draft resumes without expiring',async()=>{
 const h=client(),clock=clockFor(h);
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const q=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions[0];
 await h.click({practiceUid:q.uid});
 assert.doesNotMatch(h.host.innerHTML,/Start question|<fieldset disabled|<span data-timer>/);
 assert.equal(snapshot(h).session.deadline,null);
 h.host.onchange({target:{dataset:{answer:'0'},value:q.answers[0]}});
 const saved=snapshot(h);
 saved.session.practiceTiming={mode:'untimed',limitSeconds:120,awaitingStart:true};
 saved.session.deadline=clock.now-1000;
 saved.session.pausedRemainingSeconds=0;
 h.values.set(storageKey('first'),JSON.stringify(saved));
 h.ctx.ReadingPractice.reset();
 await h.ctx.ReadingPractice.open({attemptId:saved.session.id,practiceUid:q.uid});
 assert.doesNotMatch(h.host.innerHTML,/Start question|<fieldset disabled/);
 clock.add(600000);h.timers.at(-1)();
 assert.equal(snapshot(h).history.length,0);
 assert.equal(snapshot(h).session.deadline,null);
 assert.equal(snapshot(h).session.pausedRemainingSeconds,undefined);
 assert.equal(snapshot(h).session.answers[q.uid][0],q.answers[0]);
 await h.click({action:'submit'});
 const record=snapshot(h).history[0];
 assert.equal(record.completionReason,'submitted');
 assert.equal(record.answers[q.uid][0],q.answers[0]);
});

test('Timed Reading still starts its countdown and submits at the response deadline',async()=>{
 const h=client(),clock=clockFor(h);
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const q=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions[0];
 h.host.onchange({target:{hasAttribute:key=>key==='data-reading-library-timed',checked:true}});
 await h.click({practiceUid:q.uid});
 assert.doesNotMatch(h.host.innerHTML,/Start question|<fieldset disabled/);
 assert.equal(snapshot(h).session.deadline,clock.now+120000);
 h.host.onchange({target:{dataset:{answer:'0'},value:q.answers[0]}});
 clock.add(120000);
 h.timers.at(-1)();
 const record=snapshot(h).history[0];
 assert.equal(snapshot(h).history.length,1);
 assert.equal(record.completionReason,'timeout');
 assert.equal(record.answers[q.uid][0],q.answers[0]);
});
test('Reading retains a submitted response and retries saving the same result after a device write failure',async()=>{
 const h=client();
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const q=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions[0];
 await h.click({practiceUid:q.uid});
 h.host.onchange({target:{dataset:{answer:'0'},value:q.answers[0]}});
 const save=h.ctx.localStorage.setItem;
 h.ctx.localStorage.setItem=()=>{throw Error('Synthetic device failure');};
 await h.click({action:'submit'});
 assert.match(h.host.innerHTML,/Retry saving/);
 assert.match(h.host.innerHTML,/Task mark 1\//);
 h.ctx.localStorage.setItem=save;
 await h.click({action:'retry-save'});
 assert.doesNotMatch(h.host.innerHTML,/Retry saving/);
 const result=snapshot(h).history[0];
 assert.equal(snapshot(h).history.length,1);
 assert.equal(result.answers[q.uid][0],q.answers[0]);
});

test('Reading Resume draft uses the selected menu filter after practising another task',async()=>{
 const h=client(),libraries=h.ctx.PracticeCatalogue.readingLibraries(bank),first=libraries.find(l=>l.id==='dropdown').questions[0],other=libraries.find(l=>l.id==='mcma').questions[0];
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});await h.click({practiceUid:first.uid});const id=snapshot(h).session.id;
 await h.ctx.ReadingPractice.open({libraryId:'mcma'});await h.click({practiceUid:other.uid});await h.ctx.ReadingPractice.open({libraryId:'dropdown'});h.host.oninput({target:{dataset:{librarySearch:''},value:first.title}});
 await h.click({readingResume:id});assert.equal(snapshot(h).session.id,id);assert.deepEqual(snapshot(h).session.practiceContext.queue,[first.uid]);assert.match(h.host.innerHTML,/data-move="1" disabled/);
});

test('An authenticated mixed Reading submission polls the saved SWT job without a browser grading request', async()=>{
 const h=client(),clock=clockFor(h);
 const {hash}=require('../scoring-jobs');
 h.ctx.passages=swtPassages;h.ctx.sessionToken='fixture-session';h.ctx.TextEncoder=TextEncoder;h.ctx.crypto=require('node:crypto').webcrypto;
 h.ctx.AccountProgress=require('../public/account-progress');h.ctx.requestSwtGrade=()=>assert.fail('The browser does not request a paid grade.');
 let ready=false,polls=0;
 h.ctx.fetch=async url=>{
  if(!url.includes('/reading-mocks/'))return {ok:true,json:async()=>bank};
  polls++;
  const s=h.ctx.AccountProgress.unpackReading(snapshot(h)).session,q=s.questions[0];
  const input=hash({answer:s.answers[q.uid][0],passage:q.passage});
  return {ok:true,json:async()=>({status:'accepted',results:ready?[{uid:q.uid,input,result:confirmedGrade}]:[]})};
 };
 await h.ctx.ReadingPractice.open();await h.click({start:'full'});
 h.host.oninput({target:{dataset:{swtResponse:''},value:'A sealed summary for grading.'}});
 while(!h.ctx.AccountProgress.unpackReading(snapshot(h)).session.done)nextQuestion(h);
 await flush();
 assert.equal(polls,1);
 const waiting=h.ctx.AccountProgress.unpackReading(snapshot(h)).history[0];
 assert.equal(waiting.pending,1);assert.equal(waiting.percent,null);assert.equal(waiting.excluded,0);
 assert.match(h.host.innerHTML,/Assessment continues in the background/);
 assert.doesNotMatch(h.host.innerHTML,/Retry SWT assessment/);
 ready=true;clock.add(5000);h.timers.at(-1)();
 for (let i=0;i<10&&h.ctx.AccountProgress.unpackReading(snapshot(h)).history[0].pending;i++) await new Promise(resolve=>setTimeout(resolve,10));
 const complete=h.ctx.AccountProgress.unpackReading(snapshot(h)).history[0];
 assert.equal(complete.pending,0);
 assert.equal(complete.assessments[complete.questions[0].uid].result.raw_score,8);
 assert.match(h.host.innerHTML,/8\/9 SWT points/);
});

test('A Reading feedback link cannot open a question from a different task library',async()=>{
 const h=client(),libraries=require('../public/practice-catalogue').readingLibraries(bank);
 const target=libraries.find(l=>l.id==='reorder').questions[0];
 let notice;h.ctx.document.createElement=()=>({setAttribute(){}});h.host.prepend=node=>{notice=node.textContent;};
 await h.ctx.ReadingPractice.open({libraryId:'dropdown',practiceUid:target.uid,navigation:true,feedback:true});
 assert.equal(snapshot(h).session,null);
 assert.match(h.host.innerHTML,/Find a question/);
 assert.doesNotMatch(h.host.innerHTML,/No submitted response yet/);
 assert.equal(notice,'This question is unavailable in this task.');
});

test('Reading can start fresh, reattempt and move after IndexedDB saves when both storage areas are full',async()=>{
 const h=client(), key=storageKey('first');
 const full={getItem:()=>null,setItem(){throw Error('Quota exceeded');}};
 const storage=require('../public/practice-storage').create({local:full,session:full,database:new (require('fake-indexeddb').IDBFactory)()});
 await storage.ready;
 h.ctx.practiceStorage=storage;
 h.ctx.LocalStore={get:k=>JSON.parse(storage.getItem(k)),set(k,v){try{storage.setItem(k,JSON.stringify(v));return true;}catch{return false;}}};
 const read=()=>h.ctx.LocalStore.get(key);
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const [one,two]=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions;
 await h.click({practiceUid:one.uid});
 const first=read().session.id;
 h.host.onchange({target:{dataset:{answer:'0'},value:one.answers[0]}});
 await h.click({action:'home'});
 await h.click({practiceUid:one.uid});
 assert.notEqual(read().session.id,first);
 assert.equal(read().drafts.find(d=>d.id===first).answers[one.uid][0],one.answers[0]);
 const next=read().session.id;
 await h.click({action:'retry-question'});
 assert.notEqual(read().session.id,next);
 await h.click({action:'submit'});
 await h.click({move:'1'});
 assert.equal(read().session.practiceUid,two.uid);
 assert.equal(read().history.length,1);
 assert.deepEqual(read().session.answers,{});
 assert(await storage.flush([key]));
});

test('Reading reports a failed save and ignores a delayed backup after the account changes',async()=>{
 const h=client(),alerts=[];
 h.ctx.toast=message=>alerts.push(message);
 await h.ctx.ReadingPractice.open({libraryId:'dropdown'});
 const q=h.ctx.PracticeCatalogue.readingLibraries(bank).find(l=>l.id==='dropdown').questions[0];
 await h.click({practiceUid:q.uid});
 h.ctx.LocalStore={set:()=>false};
 h.ctx.practiceStorage={flush:async()=>false};
 await h.click({move:'1'});
 assert.match(alerts[0],/could not be saved/);
 const before=h.host.innerHTML;
 let done;
 h.ctx.practiceStorage.flush=()=>new Promise(resolve=>{done=resolve;});
 const pending=h.click({move:'1'});
 h.ctx.currentUserId='second';done(true);await pending;
 assert.equal(h.host.innerHTML,before);
});

test('Reading preparation uses composed questions and only starts the clock after Start Test and fullscreen',async()=>{
  const h=client(),clock=clockFor(h);
  let step,allow,cleaned=0;
  h.ctx.window={
    IPTPrep:{mount:(host,options)=>{step=options;return ()=>cleaned++;}},
    PortalExamMode:{prepare:()=>new Promise(resolve=>allow=resolve),set(){}}
  };
  await h.ctx.ReadingPractice.open();
  const starting=h.click({start:'reading-practice-mock-1'});
  assert.equal(step.audio,false);
  assert.equal(step.sections[0].seconds,23*60);
  assert.equal(Object.values(step.sections[0].items).reduce((a,b)=>a+b),16);
  assert.equal(allow,undefined);
  clock.add(3600000);
  step.onStart();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(cleaned,1);
  assert.equal(snapshot(h).session,null);
  clock.add(45000);
  allow(true);
  await starting;
  assert.equal(snapshot(h).session.startedAt,clock.now);
  assert.equal(snapshot(h).session.deadline,clock.now+23*60000);
});

test('Leaving integrated Reading preparation invalidates its pending launch',async()=>{
  const h=client();
  let step,protectedStarts=0;
  h.ctx.passages=swtPassages;
  h.ctx.window={
    IPTPrep:{mount:(host,options)=>{step=options;return ()=>{};}},
    PortalExamMode:{prepare:()=>{protectedStarts++;return true;},set(){}}
  };
  await h.ctx.ReadingPractice.open();
  const starting=h.click({start:'practice-mock-1'});
  assert.equal(step.audio,true);
  assert.equal(step.sections[0].items['Highlight Incorrect Words'],2);
  h.ctx.ReadingPractice.leave();
  step.onStart();
  await starting;
  assert.equal(protectedStarts,0);
  assert.equal(snapshot(h).session,null);
});

test('Mixed Reading publishes confirmed SWT and excludes only unresolved responses at 15 minutes, including when the job is absent', async()=>{
 const h=client(),clock=clockFor(h),{hash}=require('../scoring-jobs');
 Object.assign(h.ctx,{passages:swtPassages,sessionToken:'fixture-token',TextEncoder,crypto:require('node:crypto').webcrypto,AccountProgress:require('../public/account-progress')});
 const saved=()=>h.ctx.AccountProgress.unpackReading(snapshot(h));
 let polls=0,ready=false;
 h.ctx.fetch=async url=>{
  if(!url.includes('/reading-mocks/'))return {ok:true,json:async()=>bank};
  polls++;
  const s=saved().session,q=s.questions[0],input=hash({answer:s.answers[q.uid][0],passage:q.passage});
  return {ok:true,json:async()=>({status:'accepted',results:ready?[{uid:q.uid,input,result:confirmedGrade}]:[]})};
 };
 await h.ctx.ReadingPractice.open();await h.click({start:'full'});
 for(const value of ['A response graded before the cutoff.','A second summary without a receipt.']){
  h.host.oninput({target:{dataset:{swtResponse:''},value}});nextQuestion(h);
 }
 while(!saved().session.done)nextQuestion(h);
 await flush();
 const waiting=saved().history[0];
 assert.equal(waiting.pending,2);
 clock.set(waiting.finishedAt+15*60000-1);h.timers.at(-1)();await flush();
 assert.equal(saved().session.pending,2);
 ready=true;clock.add(1);h.timers.at(-1)();
 for(let i=0;i<30&&saved().session.pending;i++)await new Promise(resolve=>setTimeout(resolve,10));
 const released=saved().history[0];
 assert.equal(released.pending,0);
 assert.equal(released.excluded,1);
 assert.equal(released.earned,waiting.earned+8);
 assert.equal(released.possible,waiting.possible+9);
 assert.equal(released.percent,Math.round(released.earned/released.possible*100));
 assert.equal(released.assessments[released.questions[1].uid].status,'skipped');
 assert.equal(saved().session.percent,released.percent);
 assert.match(h.host.innerHTML,/A second summary without a receipt/);
 assert.match(h.host.innerHTML,/SWT skipped/);
 assert.match(h.host.innerHTML,/8\/9 SWT points/);
 assert.doesNotMatch(h.host.innerHTML,/Assessment continues in the background|Retry SWT|0\/9 SWT points|audio items excluded/);
 const count=polls;
 clock.add(60000);h.timers.at(-1)();await flush();
 assert.equal(polls,count);
 h.ctx.ReadingPractice.reset();await h.ctx.ReadingPractice.open();
 assert.equal(saved().history[0].percent,released.percent);
 assert.equal(saved().history[0].excluded,1);
 assert.equal(polls,count);
});

test('A blank Reading summary remains a zero and a delayed local SWT result cannot change a released report',async()=>{
 const {h,clock}=await mixedClient();
 let late;
 h.ctx.requestSwtGrade=()=>new Promise(resolve=>{late=resolve;});
 h.host.oninput({target:{dataset:{swtResponse:''},value:'An answer awaiting an examiner.'}});
 while(!snapshot(h).session.done)nextQuestion(h);
 const before=snapshot(h).history[0];
 assert.equal(before.pending,1);
 clock.set(before.finishedAt+15*60000);h.timers.at(-1)();await flush();
 const released=snapshot(h).history[0];
 assert.equal(released.excluded,1);
 assert.equal(released.possible,before.possible);
 assert.equal(released.pending,0);
 assert.deepEqual(scoreExtra(released.questions[1],[''],{status:'skipped',reason:'assessment-deadline'}),{earned:0,possible:9});
 late(confirmedGrade);await flush();
 assert.deepEqual(snapshot(h).history[0],released);
});

test('My Progress reads mixed SWT receipts once per submission without opening Reading, writing, or grading',async()=>{
 const h=client(),clock=clockFor(h),{hash}=require('../scoring-jobs');
 Object.assign(h.ctx,{sessionToken:'owner-token',TextEncoder,crypto:require('node:crypto').webcrypto,AccountProgress:require('../public/account-progress')});
 const questions=[{uid:'mixed:swt:1',type:'swt',passage:'Passage A'},{uid:'mixed:swt:2',type:'swt',passage:'Passage B'},{uid:'objective',type:'mcsa',answer:1}];
 const answers={'mixed:swt:1':['First summary.'],'mixed:swt:2':['Second summary.'],objective:[1]};
 const session={id:'mixed-one',completionPolicy:'complete-evidence-v1',done:true,finishedAt:clock.now,questions,answers,assessments:{},pending:2};
 const old={...session,id:'mixed-older',finishedAt:clock.now-15*60000};
 const practice={...session,id:'individual-1',practiceUid:'mixed:swt:1'};
 const active={...session,id:'draft-only',done:false};
 const reading={session,history:[session,old,practice,active],drafts:[active]};
 const before=JSON.stringify(reading),calls=[];
 h.ctx.fetch=async(url,options)=>{
   calls.push({url,options});
   const results=questions.slice(0,2).map((q,index)=>({uid:q.uid,input:hash({answer:index?'A different answer.':answers[q.uid][0],passage:q.passage}),result:confirmedGrade}));
   return {ok:true,json:async()=>({status:'accepted',results})};
 };
 const view=await h.ctx.ReadingPractice.refreshProgress(reading);
 assert.equal(calls.length,2);
 assert.ok(calls.every(({url,options})=>url.endsWith('/assessment?readOnly=1')&&!options.body&&(options.method||'GET')==='GET'&&options.headers['x-session-token']==='owner-token'));
 assert.equal(view.session.pending,1);
 assert.equal(view.history[0].pending,1);
 assert.equal(view.session.assessments['mixed:swt:1'].result.raw_score,8);
 assert.equal(view.session.assessments['mixed:swt:2'],undefined);
 assert.equal(view.history[1].pending,0);
 assert.equal(view.history[1].excluded,1);
 assert.equal(view.history[1].percent,90);
 assert.equal(view.history[2],practice);
 assert.equal(view.history[3],active);
 assert.equal(JSON.stringify(reading),before);
 assert.equal(h.values.size,0);
 assert.equal(h.host.innerHTML,'');
 const pending=h.ctx.ReadingPractice.refreshProgress(reading);
 h.ctx.currentUserId='second';
 assert.equal(await pending,reading);
});
