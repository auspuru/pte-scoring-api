/* Approved individual Writing workspace. Native assessment and reports stay in index.js. */
(function(env){
 'use strict';
 const doc=env.document,studio=env.PracticeStudio;if(!doc||!studio||!doc.getElementById('swtPane'))return;
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const native={loadPassage,renderPracticeMain,showSwtScreen,backToEssayQuestions,navResultsPassage,startExamSimulator,reattemptPractice,viewPracticeAttempt,moveEssayQuestion,startNewPractice};
 let owner='',ownerToken='',swtSearch='',swtScroll=0,swtQueue=null,leaving=false,swtMenuGeneration=0,swtStatus='all',essayStatus='all',freshEssaySelection=null,writingSelection=0,movingFeedback=false;
 let swtTimed=false,swtResponseClock=false,swtResponseMode='',swtEndsAt=null,essayLibraryTimed=null;
 let writingFeedback=null;
 const clocks=new Map();
 function scope(){if(owner!==currentUserId||ownerToken!==sessionToken){owner=currentUserId;ownerToken=sessionToken;writingSelection++;swtSearch='';swtScroll=0;swtQueue=null;swtStatus='all';swtTimed=false;swtResponseClock=false;swtResponseMode='';swtEndsAt=null;essayLibraryTimed=null;essayStatus='all';freshEssaySelection=null;writingFeedback=null;clocks.clear();}}
 function currentSwt(){return swtPassageAt(currentPassageId);}
 function readSwtClock(p){
  const id=String(p.id);
  if(clocks.has(id))return clocks.get(id);
  try{return JSON.parse(env.sessionStorage.getItem(getPteStorageKey('swt-response-clock:'+id))||'null');}catch{return null;}
 }
 function writeSwtClock(p,clock){
  const id=String(p.id);
  clocks.set(id,clock);
  try{env.sessionStorage.setItem(getPteStorageKey('swt-response-clock:'+id),JSON.stringify(clock));}catch{/* In-memory fallback. */}
 }
 function outstanding(id){
  return (env.SwtRecovery?.outstanding()||[]).filter(row=>String(row.passageId)===String(id));
 }
 function acceptedText(id,text){
  return !!text && outstanding(id).some(row=>row.text?.trim()===text.trim());
 }
 function swtAccepted(passageId,text){
  scope();
  const current=String(currentSwt()?.id)===String(passageId);
  const draft=current?doc.getElementById('summaryInput')?.value:localAccountProgress().summaries?.[passageId]?.text;
  // A late receipt for an earlier submission must not stop a different response.
  if((draft||'').trim()!==text.trim())return;
  const idle={enabled:false,seconds:TIMER_START_SECONDS};
  writeSwtClock({id:passageId},idle);
  if(current)restoreSwtClock(idle);
 }
 async function submitExpiredSwt(p){
  const uid=currentUserId,token=sessionToken,ticket=writingSelection,text=doc.getElementById('summaryInput')?.value||'';
  try{await env.SwtRecovery?.ready();}catch{
   if(uid===currentUserId&&token===sessionToken&&ticket===writingSelection)toast('Could not check the saved assessment. Please check your response before submitting.',true);
   return;
  }
  if(uid!==currentUserId||token!==sessionToken||ticket!==writingSelection||p.id!==currentSwt()?.id||
     !swtDeadlineReached()||text!==doc.getElementById('summaryInput')?.value)return;
  if(acceptedText(p.id,text))return swtAccepted(p.id,text);
  scoreSummary();
 }
 function restoreSwtClock(clock){
  stopTimer();
  swtResponseClock=!!clock.response;swtResponseMode=clock.mode||'';
  timerOn=clock.enabled;timerSeconds=Number.isFinite(clock.endsAt)?Math.max(0,Math.ceil((clock.endsAt-Date.now())/1000)):clock.seconds;
  swtEndsAt=swtResponseClock&&timerOn&&timerSeconds>0?(clock.endsAt??Date.now()+timerSeconds*1000):null;
  const p=currentSwt();
  if(p&&swtResponseClock&&Number.isFinite(clock.endsAt)){
   const text=doc.getElementById('summaryInput')?.value;
   if(acceptedText(p.id,text))return swtAccepted(p.id,text);
  }
  if(p&&swtResponseClock)writeSwtClock(p,{enabled:timerOn,seconds:timerSeconds,response:true,mode:swtResponseMode,endsAt:swtEndsAt});
  doc.getElementById('timerState').textContent=swtResponseClock?'Response time remaining':timerOn?'Timer on':'Timer off';
  const toggle=doc.getElementById('timerToggle'),display=doc.getElementById('timerDisplay');
  toggle.disabled=swtResponseClock;
  toggle.setAttribute('aria-pressed',String(timerOn));
  toggle.setAttribute('aria-label',timerOn?'Turn off the timer':'Turn on the 10-minute timer');
  display.classList.toggle('expired',timerOn&&timerSeconds===0);
  if(timerOn&&timerSeconds>0)startTimer();
  else if(timerOn){
   renderTimer();
   if(p&&swtResponseClock&&Number.isFinite(clock.endsAt)){
    void submitExpiredSwt(p);
   }
  }
  else{display.textContent='—';display.classList.remove('warning');}
 }
 function rememberSwt(){
  scope();const p=currentSwt();if(!p)return;
  writeSwtClock(p,{enabled:timerOn,seconds:timerSeconds,response:swtResponseClock,mode:swtResponseMode});
  swtEndsAt=null;stopTimer();
 }
 function swtRemainingSeconds(){
  return swtResponseClock&&Number.isFinite(swtEndsAt)?Math.max(0,Math.ceil((swtEndsAt-Date.now())/1000)):null;
 }
 async function saveSwtBeforeLeave(){
  if(leaving)return false;
  leaving=true;
  const uid=currentUserId,token=sessionToken,p=currentSwt();
  const deadline=swtEndsAt;
  rememberSwt();
  try{
   const keys=['summaries','scratch','scratchUpdatedAt'].map(getPteStorageKey);
   if(keys.some(k=>!practiceStorage.isDurable(k))&&!await practiceStorage.flush(keys)){
    if(uid===currentUserId&&token===sessionToken&&p?.id===currentSwt()?.id&&portalWorkspace?.current()==='swt'){
     const clock=p&&readSwtClock(p);
     if(clock)restoreSwtClock({...clock,endsAt:deadline});
     toast('Could not save your response. Keep this question open and retry.',true);
    }
    return false;
   }
   return uid===currentUserId&&token===sessionToken;
  }finally{leaving=false;}
 }
 function newestFirst(rows){return [...rows].sort((a,b)=>new Date(b.date??b.timestamp)-new Date(a.date??a.timestamp));}
 function swtNewest(rows){
  const time=a=>Date.parse(a.assessmentSubmittedAt||a.timestamp||a.createdAt)||0;
  return [...rows].sort((a,b)=>time(b)-time(a));
 }
 function swtHistory(id=currentSwt()?.id){return swtNewest(localAccountProgress().history?.[id]||[]);}
 function swtUnconfirmed(a){return a.score_provisional||a.ai_feedback_degraded||a.practiceStandard?.status==='review';}
 function defaultFeedback(rows){
  return rows.find(a=>env.AccountProgress?.confirmedSwt?.(a)??(!swtUnconfirmed(a)&&Number.isFinite(a.item_score_90??a.overall_score)))||rows[0];
 }
 function swtPosition(id){return passages.findIndex(p=>Number(p.id)===Number(id))+1;}
 function swtPositions(){
  if(Array.isArray(swtQueue)){
   const positions=swtQueue.map(swtPosition);
   return positions.includes(currentPassageId)&&positions.every(Boolean)?positions:[];
  }
  return swtNavigationPositions();
 }
 function reviewStatus(attempt,passage){
  const hash=attempt.source_identity?.passage_sha256;
  const estimate=hash&&hash!==passage?.passageHash?null:env.SwtStudentFeedback?.practiceEstimate?.(attempt);
  return Number.isInteger(estimate)?'Provisional '+estimate+'/90 · Needs review':'Needs review';
 }
 function recoveryStatus(row){
  const estimate=row.preview?.estimate90;
  const label=Number.isInteger(estimate)&&estimate>=1&&estimate<=90?'Provisional '+estimate+'/90 · ':'';
  if(row.status==='held')return label+(row.retryable?'Retry available':'Needs review');
  if(row.reason==='saving')return label+'Saving feedback';
  return label+(row.status==='recovering'?'Retrying automatically':'Awaiting assessment');
 }
 function historyHtml(kind,rows,openId,passageId){
  const swt=kind==='swt';
  const passage=swt?passages.find(p=>String(p.id)===String(passageId)):null;
  const saved=rows.flatMap((a,i)=>{
   const id=swt?a.timestamp:a.id;
   if(id==null||String(id)===String(openId))return [];
   return [{id,label:'Attempt '+(rows.length-i),mode:swt?'Saved practice':a.elapsedMs!=null?'Timed practice':'Untimed practice',
    status:swt&&swtUnconfirmed(a)?reviewStatus(a,passage):'Submitted',timestamp:a.timestamp,assessmentSubmittedAt:a.assessmentSubmittedAt,
    actions:swt?'<button type="button" class="portal-button" data-writing-result="swt" data-timestamp="'+esc(a.timestamp)+'">View feedback</button>':'<button type="button" class="portal-button" data-writing-result="essay" data-attempt="'+esc(a.id)+'">View feedback</button>'}];
  });
  const pending=swt?outstanding(passageId).map(row=>({
   id:row.assessmentId,label:'Saved response',mode:'Practice',status:recoveryStatus(row),createdAt:row.createdAt,
   actions:'<details><summary class="portal-button">View response</summary><p style="white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;max-width:36ch">'+esc(row.text)+'</p></details>'
    +(row.status==='held'&&row.retryable?'<button type="button" class="portal-button" data-swt-retry="'+esc(row.assessmentId)+'">Retry assessment</button>':'')
  })):[];
  // The number next to Saved responses includes ungraded work. Attempt numbers
  // and practice totals always come exclusively from submitted history.
  return studio.attemptHistory(pending.length?swtNewest([...pending,...saved]):saved,
   {label:pending.length?'Saved responses':openId==null?'Previous attempts':'Other submissions'});
 }
 function renderSwtHistory(container,id,openId){
  const html=historyHtml('swt',swtHistory(id),openId,id);
  if(container.innerHTML===html)return;
  const expanded=[...container.querySelectorAll('details[open]')].map(d=>d.closest('tr')?.dataset.practiceAttempt);
  container.innerHTML=html;
  for(const d of container.querySelectorAll('details'))if(expanded.includes(d.closest('tr')?.dataset.practiceAttempt))d.open=true;
 }
 function libraryContext(kind){
  if(kind==='swt'){
   const library=doc.getElementById('swtQuestionLibrary');
   return {queue:library?.classList.contains('active')?studio.libraryQueue(library,JSON.parse(library.dataset.queue||'[]')):swtQueue,search:swtSearch,status:swtStatus,timed:swtTimed,scroll:library?.querySelector('.practice-library-rows')?.scrollTop??swtScroll};
  }
  const content=doc.getElementById('practiceContent');
  const list=content?.dataset.view==='questions';
  return {queue:list?studio.libraryQueue(content,essayRows().map(row=>row.e.id)):practiceState.questionQueue,search:practiceState.pickerSearch,status:essayStatus,timed:list?!!practiceState.timerEnabled:essayLibraryTimed??!!practiceState.timerEnabled,scroll:doc.getElementById('practiceQuestionPicker')?.scrollTop??practiceState.pickerScroll};
 }
 function restoreLibraryContext(kind,context){
  if(!context)return;
  if(kind==='swt'){
   swtQueue=context.queue??null;swtSearch=context.search||'';swtStatus=context.status||'all';swtScroll=context.scroll||0;
   if(typeof context.timed==='boolean')swtTimed=context.timed;
  }else{
   practiceState.questionQueue=context.queue??null;practiceState.pickerSearch=context.search||'';essayStatus=context.status||'all';practiceState.pickerScroll=context.scroll||0;
   if(typeof context.timed==='boolean')essayLibraryTimed=context.timed;
  }
 }
 function writingToolbar(kind,id,index,total,{feedback=false,reattempt=true,mode='',status=''}={}){
  const bankNumber=kind==='swt'?swtPosition(id):essays.filter(q=>q.question?.trim()).findIndex(q=>q.id===id)+1;
  const title=kind==='swt'?'Summarise Written Text':'Write Essay';
  const move=direction=>feedback?'data-writing-move="'+direction+'"':kind==='swt'
    ?'id="'+(direction<0?'navPrev':'navNext')+'" onclick="if(event.detail&lt;=1)'+(direction<0?'prevPassage':'nextPassage')+'()"'
    :'onclick="if(event.detail&lt;=1)moveEssayQuestion('+direction+')"';
  return studio.questionToolbar({title,bankNumber,position:index<0?'Choose a question from the list':'Question '+(index+1)+' of '+total,
   mode,status,className:'writing-practice-dock practice-question-dock',
   actions:'<button type="button" class="btn" '+move(-1)+' '+(index<=0?'disabled':'')+'>Previous</button>'
   +'<button type="button" class="btn" data-writing-return="'+kind+'">Question list</button>'
   +'<button type="button" class="btn" '+move(1)+' '+(index<0||index===total-1?'disabled':'')+'>Next</button>'
   +(reattempt?'<button type="button" class="btn practice-reattempt" data-writing-reattempt="'+kind+'">Reattempt</button>':'')});
 }
 function feedbackQueue(kind,context){
  if(!Array.isArray(context?.queue))return [];
  const bank=new Set((kind==='swt'?passages:essays.filter(q=>q.question?.trim())).map(q=>String(q.id)));
  return context.queue.every(id=>bank.has(String(id)))?context.queue:[];
 }
 function feedbackNavigation(kind,id,context,reattempt=true){
  const queue=feedbackQueue(kind,context);
  const index=id==null?-1:queue.findIndex(value=>String(value)===String(id));
  return writingToolbar(kind,id,index,queue.length,{feedback:true,reattempt});
 }
 function refreshSwt(){
  if(!currentSwt())return;scope();const positions=swtPositions(),index=positions.indexOf(currentPassageId),p=currentSwt();
  let history=doc.getElementById('swtPreviousAttempts');if(!history){history=doc.createElement('div');history.id='swtPreviousAttempts';doc.getElementById('swtPracticeScreen').appendChild(history);}renderSwtHistory(history,p.id);
  const toolbar=doc.getElementById('swtQuestionNavigation');
  toolbar.innerHTML=writingToolbar('swt',p.id,index,positions.length,{mode:(swtResponseMode|| (swtTimed?'timed':'untimed'))==='timed'?'Timed practice':'Untimed practice',status:'In progress'});
  const nav=doc.getElementById('swtPracticeNav');nav?.querySelectorAll('.swt-select-label').forEach(n=>n.hidden=true);
  const questionHeading=doc.getElementById('swtReadHeading'); questionHeading.textContent='#'+swtPosition(p.id)+' · '+(p.title||'Read the passage');
 let newTag=doc.getElementById('swtQuestionNewBadge'); if(!newTag){newTag=doc.createElement('span');newTag.id='swtQuestionNewBadge';newTag.className='practice-library-label';newTag.textContent='NEW';newTag.setAttribute('aria-label','New question, not attempted yet');questionHeading.insertAdjacentElement('afterend',newTag);}
 newTag.style.display=env.SwtNewQuestion?.isNew(p,localAccountProgress().history,attempted)?'inline-flex':'none';
 }
 function archived(kind,id){return (LocalStore.get(getPteStorageKey('question-drafts'))||{})[kind]?.[id]||[];}
 async function archiveDraft(kind,id,snapshot){
  if(!snapshot?.text?.trim()&&!snapshot?.essayText?.trim())return true;
  const uid=currentUserId,token=sessionToken,key=getPteStorageKey('question-drafts'),all=LocalStore.get(key)||{};all[kind]||={};const rows=all[kind][id]||[];
  const text=snapshot.text??snapshot.essayText;if(!rows.some(row=>(row.text??row.essayText)===text))all[kind][id]=[{...snapshot,timerIntervalId:null,archivedAt:Date.now()},...rows];
  if(!LocalStore.set(key,all)&&!await practiceStorage.flush([key])){toast('Could not preserve your draft. Keep this question open and retry.',true);return false;}return uid===currentUserId&&token===sessionToken;
 }
 function swtDraft(p,progress=localAccountProgress()){
  const text=progress.summaries?.[p.id]?.text||'',submitted=(progress.history?.[p.id]||[]).some(a=>a.text===text)||progress.scores?.[p.id]?.__text===text;
  return text.trim()&&!submitted?{text,notes:progress.scratch?.[p.id]||'',clock:readSwtClock(p)}:archived('swt',p.id)[0];
 }
 function swtRows(){
  const {query,rank}=studio.createTextMatcher(swtSearch),progress=localAccountProgress();
  const outstandingByPassage=new Map();
  for(const row of env.SwtRecovery?.outstanding()||[]){
   const key=String(row.passageId);
   if(!outstandingByPassage.has(key))outstandingByPassage.set(key,row);
  }
  return passages.flatMap((p,index)=>{
   const position=index+1;
   let passage;
   if(query){
    const numberMatch=studio.matchesQuestionNumber(query,position);
    if(numberMatch===false)return [];
    if(numberMatch===null&&!rank([position,p.id,p.title,p.text].join(' ')))return [];
    passage=studio.passagePreview(p.text,query);
   }
   const attempts=progress.history?.[p.id]||[],done=attempts.length,draft=swtDraft(p,progress);
   const latest=defaultFeedback(swtNewest(attempts)),pending=outstandingByPassage.get(String(p.id));
   if(!(swtStatus==='all'||swtStatus==='new'&&!done&&!draft&&!pending||swtStatus==='done'&&done||swtStatus==='draft'&&draft))return [];
   return [{p,position,done,draft,passage,latest,pending,latestScore:latest&&!swtUnconfirmed(latest)?studio.latestWritingScore([latest],'swt'):'',isNew:env.SwtNewQuestion?.isNew(p,progress.history,attempted)===true}];
  });
 }
 function swtExamReportDetails(p){
  return p.questionSet==='nov23-2026-swt'&&Number.isSafeInteger(p.repeatCount)?'Source report: '+p.repeatCount+' mentions':'';
 }
 function renderSwtRows(){
  const rows=swtRows(),list=doc.getElementById('swtQuestionRows');if(!list)return;
  const focused=list.contains(doc.activeElement)?doc.activeElement:null;
  const focusedQuestion=focused?.closest('[data-question-key]')?.dataset.questionKey;
  const focusedAction=['data-swt-feedback','data-swt-open','data-swt-resume'].find(name=>focused?.hasAttribute(name));
  list.innerHTML=studio.libraryRows(rows.map(({p,position,done,draft,latest,latestScore,isNew,passage,pending})=>{
   return {
    id:p.id,number:position,title:p.title,badge:isNew&&!pending?'NEW':'',latestScore,
    status:pending?recoveryStatus(pending):latest&&swtUnconfirmed(latest)?reviewStatus(latest,p):done||draft?(done?'Completed':'In progress')+' · '+done+' submitted'+(draft?' · 1 draft':''):'Not attempted',
    detail:swtExamReportDetails(p),passage,
    actions:'<button type="button" class="portal-button primary" data-swt-open="'+position+'">'+(pending?'Open response':done?'Start fresh':'Practise')+'</button>'+(latest?'<button type="button" class="portal-button" data-swt-feedback="'+position+'">View feedback</button>':'')+(draft?'<button type="button" class="portal-button practice-library-resume" data-swt-resume="'+position+'">Resume draft</button>':'')
   };
  }));
  const library=doc.getElementById('swtQuestionLibrary');
  library.dataset.queue=JSON.stringify(rows.map(row=>row.p.id));
  if(focusedQuestion&&focusedAction){
   const row=[...list.querySelectorAll('[data-question-key]')].find(node=>node.dataset.questionKey===focusedQuestion);
   (row?.querySelector('['+focusedAction+']')||doc.getElementById('swtQuestionSearch'))?.focus({preventScroll:true});
  }
  library.querySelector('.practice-library-count').textContent=rows.length+' questions';
 }
 function renderSwtMenu(){
  scope();let library=doc.getElementById('swtQuestionLibrary');if(!library){library=doc.createElement('section');library.id='swtQuestionLibrary';library.className='swt-sub-screen';doc.getElementById('swtPane').prepend(library);}
  library.innerHTML=studio.questionLibrary({skill:'Writing',task:'swt',title:'Summarise Written Text',searchId:'swtQuestionSearch',search:swtSearch,searchPlaceholder:'Title, passage text or #number',filterId:'swtQuestionFilter',filter:swtStatus,rowsId:'swtQuestionRows',options:'<label class="practice-library-timer"><input type="checkbox" role="switch" id="swtLibraryTimed" '+(swtTimed?'checked':'')+'> Timed</label>'});renderSwtRows();native.showSwtScreen('swtQuestionLibrary');library.querySelector('.practice-library-rows').scrollTop=swtScroll;env.PortalQuestionNavigation?.update({library:true,context:libraryContext('swt')});
 }
 async function openSwtMenu(context){if(leaving)return;const ticket=++swtMenuGeneration;if(doc.getElementById('swtPracticeScreen').classList.contains('active')&&!await saveSwtBeforeLeave())return;if(ticket!==swtMenuGeneration||portalWorkspace?.current()!=='swt')return;scope();writingSelection++;openSavedSwtResponse.generation=(openSavedSwtResponse.generation||0)+1;restoreLibraryContext('swt',context);const selected=writingFeedback?.kind==='swt'?writingFeedback.id:context?.selectedId;writingFeedback=null;renderSwtMenu();focusLibraryRow('swt',selected,context?.selectedAction);}
 function focusLibraryRow(kind,id,action){
  if(id==null)return;
  const list=doc.getElementById(kind==='swt'?'swtQuestionRows':'practiceQuestionPicker');
  const row=[...(list?.querySelectorAll('[data-question-key]')||[])].find(node=>node.dataset.questionKey===String(id));
  const chosen=['feedback','open','resume'].includes(action)&&row?.querySelector('[data-'+kind+'-'+action+']');
  (chosen||row?.querySelector('[data-'+kind+'-feedback], [data-'+kind+'-open]')||doc.getElementById(kind==='swt'?'swtQuestionSearch':'practiceQuestionSearch'))?.focus({preventScroll:true});
 }
 async function openSwt(position,{resume=false,context}={}){
  if(leaving)return;
  scope();const ticket=++writingSelection,uid=currentUserId,token=sessionToken,current=()=>ticket===writingSelection&&uid===currentUserId&&token===sessionToken&&portalWorkspace?.current()==='swt';
  const p=swtPassageAt(position),library=doc.getElementById('swtQuestionLibrary');
  if(!p||doc.getElementById('swtPracticeScreen').classList.contains('active')&&!await saveSwtBeforeLeave()||!current())return;
  if(context)restoreLibraryContext('swt',context);
  else if(library?.classList.contains('active'))restoreLibraryContext('swt',libraryContext('swt'));
  const saved=swtDraft(p);
  if(!resume&&saved&&!await archiveDraft('swt',p.id,saved))return;
  const selected=swtPosition(p.id);if(!current()||!selected)return;
  writingFeedback=null;loadPassage(selected);native.showSwtScreen('swtPracticeScreen');
  if(resume&&saved){doc.getElementById('summaryInput').value=saved.text;onSummaryInput();const notes=doc.getElementById('scratchInput');if(notes&&saved.notes!=null){notes.value=saved.notes;notes.dispatchEvent(new Event('input',{bubbles:true}));}restoreSwtClock(saved.clock||{enabled:false,seconds:TIMER_START_SECONDS});}
  else{resetSummary();const notes=doc.getElementById('scratchInput');if(notes){notes.value='';notes.dispatchEvent(new Event('input',{bubbles:true}));}clocks.delete(String(p.id));restoreSwtClock({enabled:true,seconds:TIMER_START_SECONDS,response:true,mode:swtTimed?'timed':'untimed'});}
  refreshSwt();env.PortalQuestionNavigation?.update({question:p.id,mode:swtResponseMode||(swtTimed?'timed':'untimed'),context:{...libraryContext('swt'),selectedId:p.id,selectedAction:resume?'resume':'open'}});
  studio.focusQuestion(doc.getElementById('swtPracticeScreen'),'#swtReadHeading');
 }
 async function openSwtRoute(position,{ready,context}={}){
  if(ready)return openSwt(position,{context:{queue:[],timed:false,...context}});
  if(leaving)return;
  scope();
  const ticket=++writingSelection,uid=currentUserId,token=sessionToken;
  const passage=swtPassageAt(position);
  if(!passage)return;
  if(position!==currentPassageId&&doc.getElementById('swtPracticeScreen').classList.contains('active')&&!await saveSwtBeforeLeave())return;
  if(ticket!==writingSelection||uid!==currentUserId||token!==sessionToken||portalWorkspace?.current()!=='swt')return;
  if(context)restoreLibraryContext('swt',context);
  else swtQueue=[];
  writingFeedback=null;
  setSwtPracticeMode('summary');
  loadPassage(position);
  native.showSwtScreen('swtPracticeScreen');
  studio.focusQuestion(doc.getElementById('swtPracticeScreen'),'#swtReadHeading');
 }
 function arrangeSwtFeedbackSections(result,passage){
  const screen=doc.getElementById('swtResultsScreen');
  const source=screen.querySelector('.swt-result-passage');
  const estimates=doc.getElementById('swtReadingEstimate');
  const traits=result.trait_scores||{};
  const pending=result.score_provisional||result.ai_feedback_degraded;
  screen.querySelector(':scope > .practice-feedback-heading')?.remove();
  screen.insertAdjacentHTML('afterbegin',studio.feedbackHeading({task:'Summarise Written Text',number:swtPosition(passage.id),title:passage.title}));
  const heading=screen.firstElementChild;
  heading.after(source);
  source.classList.add('practice-feedback-question');
  source.querySelector('h2').textContent='Original question';
  source.hidden=false;
  source.querySelector('[data-swt-original-unavailable]')?.remove();
  if(!passage.text)source.insertAdjacentHTML('beforeend','<p data-swt-original-unavailable>The original question is unavailable for this saved attempt.</p>');
  const overview=screen.querySelector('.results-hero');
  const body=overview.querySelector('.results-hero-body');
  body?.querySelector('.summary-indicators')?.remove();
  if(body && passage.text && !passage.sampleVersionMismatch){
    body.insertAdjacentHTML('afterbegin',studio.summaryIndicators?.('swt',result)||'');
  }
  const breakdown=screen.querySelector('.swt-compact-scores');
  breakdown.hidden=true;
  doc.getElementById('traitBreakdown').replaceChildren();
  if(estimates)overview.prepend(estimates);
  const limited=!pending && traits.form===1 && traits.content===1;
  const clearLanguage=traits.grammar===2 && traits.vocabulary===2;
  const verdict=doc.getElementById('heroVerdict');
  if(limited)verdict.textContent=clearLanguage?'Clear language, limited coverage':'The main idea needs more attention';
  const summary=doc.getElementById('heroSummary');
  const reason=result.content_details?.summary_assessment?.relationship_explanation;
  if(!pending && traits.form===1 && traits.content>0 && traits.content<4 && typeof reason==='string' && reason.trim())summary.textContent=reason.trim();
  if(limited && clearLanguage){
    summary.textContent='Your grammar and word choice are strong, but the reader needs the main point of the passage. '+summary.textContent;
  }
  const guidance=doc.getElementById('swtGuidanceBody'),comparison=doc.getElementById('swtComparison');
  const sourceTips=doc.getElementById('swtKeyPhrases').closest('details'),sourceWording=doc.getElementById('originalityChecks').closest('details');
  const legacyNav=screen.querySelector(':scope > .passage-nav');
  let reference=screen.querySelector('.swt-reference');
  if(!reference){
    reference=doc.createElement('details');
    reference.className='swt-reference card';
    reference.innerHTML='<summary>Key phrases and source wording</summary>';
  }
  reference.open=false;
  reference.append(sourceTips,sourceWording);
  // The passage belongs with the answer, even without desktop enhancements.
  comparison.insertBefore(source,comparison.querySelector(':scope > .swt-review-source-stack'));
  heading.after(overview,comparison,guidance,reference,legacyNav);
  overview.setAttribute('aria-label','Writing performance');
  overview.querySelector('.eyebrow').textContent='Why you got this score';
  if(pending || !Number.isFinite(result.item_score_90))overview.querySelector('.eyebrow').textContent='Feedback';
  const form=guidance.querySelector('#swtReviewForm');
  if(form)form.hidden=pending || (traits.form===1 && result.word_count!==75);
  const language=guidance.querySelector('#swtReviewLanguage');
  if(language)language.hidden=pending || (clearLanguage && !language.querySelector('button,details,.swt-review-note'));
  const repeated=guidance.querySelector('[data-review-reason]');
  if(repeated && summary.textContent.includes(repeated.lastChild.textContent.trim()))repeated.hidden=true;
  const sections=[...guidance.querySelectorAll('.swt-review-section:not([hidden])')];
  sections.forEach((section,index)=>section.querySelector('h2 span').textContent=index+1);
  screen.querySelectorAll(':scope > .swt-heading, .score-ring-wrap').forEach(node=>node.hidden=true);
 }
 function presentSwtFeedback(entry,passage,saved){
  scope();const context=entry.context??null;
  writingFeedback={kind:'swt',id:passage.id,context,attempt:saved.timestamp};
  const screen=doc.getElementById('swtResultsScreen');
  screen.querySelectorAll('[data-swt-feedback-chrome], [data-swt-feedback-history]').forEach(node=>node.remove());
  const nav=doc.createElement('div');nav.dataset.swtFeedbackChrome='';
  nav.innerHTML=feedbackNavigation('swt',passage.id,context);
  screen.prepend(nav);
  const history=historyHtml('swt',swtHistory(passage.id),saved.timestamp,passage.id);
  if(history)screen.insertAdjacentHTML('beforeend','<div data-swt-feedback-history>'+history+'</div>');
  screen.querySelectorAll(':scope > .passage-nav, #nextPassageBtn').forEach(node=>node.hidden=true);
  if(saved.timestamp!=null)env.PortalQuestionNavigation?.update({question:passage.id,attempt:saved.timestamp,feedback:true,context});
  nav.setAttribute('tabindex','-1');
  nav.focus({preventScroll:true});
  doc.getElementById('swtPane').scrollTop=0;
 }
 async function openSwtFeedback(position,saved,context){
  if(leaving)return;
  scope();const ticket=++writingSelection,token=sessionToken,p=swtPassageAt(position);
  if(!p||!saved)return;
  if(doc.getElementById('swtPracticeScreen').classList.contains('active')&&!await saveSwtBeforeLeave())return;
  if(ticket!==writingSelection||token!==sessionToken||portalWorkspace?.current()!=='swt')return;
  if(doc.getElementById('swtQuestionLibrary')?.classList.contains('active'))env.PortalQuestionNavigation?.update({library:true,context});
  return openSavedSwtResponse({passageId:p.id,timestamp:saved.timestamp,responseText:saved.text,context});
 }
 env.loadPassage=function(position){
  swtMenuGeneration++;scope();
  const inSwt=portalWorkspace?.current()==='swt';
  if(Number(position)!==currentPassageId&&inSwt&&doc.getElementById('swtPracticeScreen').classList.contains('active'))rememberSwt();
  const result=native.loadPassage(position),p=currentSwt();
  const clock=inSwt&&p&&readSwtClock(p);
  restoreSwtClock(clock||{enabled:false,seconds:TIMER_START_SECONDS});
  refreshSwt();
  if(inSwt)native.showSwtScreen('swtPracticeScreen');
  return result;
 };
 env.showSwtScreen=function(id){
  if(id!=='swtQuestionLibrary')swtMenuGeneration++;
  if(id==='swtResultsScreen'&&!writingFeedback){
   const screen=doc.getElementById(id);
   screen.querySelectorAll('[data-swt-feedback-chrome], [data-swt-feedback-history]').forEach(node=>node.remove());
   screen.querySelectorAll(':scope > .passage-nav, #nextPassageBtn').forEach(node=>node.hidden=false);
  }
  return native.showSwtScreen(id);
 };
 env.navResultsPassage=function(direction){return writingFeedback?.kind==='swt'?moveFeedback(direction):native.navResultsPassage(direction);};
 env.moveSwtQuestion=function(direction){const positions=swtPositions(),index=positions.indexOf(currentPassageId),target=positions[index+direction];if(index>=0&&target!=null){const p=swtPassageAt(target);return openSwt(target,{resume:direction<0&&!!(p&&swtDraft(p))});}};
 function essayQuestionForAttempt(attempt){
  if(!attempt)return null;
  const byId=essays.find(q=>String(q.id)===String(attempt.questionId));
  if(byId)return byId;
  const matching=essays.filter(q=>studio.essayAttempts(q,[attempt]).length);
  return matching.length===1?matching[0]:null;
 }
 function essayQuestionId(){return practiceState.view==='results'?essayQuestionForAttempt(practiceState.currentAttempt)?.id:practiceState.selectedQuestionId;}
 function essayHistory(){const id=essayQuestionId(),q=essays.find(e=>String(e.id)===String(id));return (q?studio.essayAttempts(q,getPracticeHistory()):getPracticeHistory().filter(a=>a.questionId===id)).sort((a,b)=>new Date(b.date)-new Date(a.date));}
 function essayToolbar(){
  if(!['loading','results'].includes(practiceState.view)&&!(practiceState.view==='write'&&practiceState.writeStep===2))return '';
  if(practiceState.view==='results')return feedbackNavigation('essay',essayQuestionId(),writingFeedback?.kind==='essay'?writingFeedback.context:null);
  const ids=Array.isArray(practiceState.questionQueue)?feedbackQueue('essay',{queue:practiceState.questionQueue}):essays.filter(e=>e.question?.trim()).map(e=>e.id),index=ids.indexOf(essayQuestionId()),status=practiceState.view==='loading'?'Scoring':practiceState.view==='results'?'Completed':'In progress';
  return writingToolbar('essay',essayQuestionId(),index,ids.length,{mode:practiceState.timerEnabled?'Timed practice':'Untimed practice',status});
 }
 function refreshEssay(){
  if(practiceState.view==='write'&&practiceState.writeStep===2)env.PortalQuestionNavigation?.update({question:practiceState.selectedQuestionId||'custom',mode:practiceState.timerEnabled?'timed':'untimed',context:libraryContext('essay')});
  const attempt=practiceState.view==='results'?practiceState.currentAttempt:null;
  if(attempt&&writingFeedback?.kind!=='essay')writingFeedback={kind:'essay',id:essayQuestionId(),context:libraryContext('essay')};
  const nav=doc.getElementById('essayQuestionNav');if(!nav)return;
  nav.innerHTML=essayToolbar();const content=doc.getElementById('practiceContent');if(nav.innerHTML&&!attempt)content.prepend(nav);
  let history=doc.getElementById('essayPreviousAttempts');if(!history){history=doc.createElement('div');history.id='essayPreviousAttempts';content.appendChild(history);}
  history.innerHTML=nav.innerHTML?historyHtml('essay',essayHistory(),attempt?.id):'';
  if(!attempt)return;
  const id=essayQuestionId(),questionIndex=essays.filter(q=>q.question?.trim()).findIndex(q=>q.id===id)+1;
  const title=attempt.questionTitle||'Custom prompt';
  content.querySelector('.practice-studio-heading')?.remove();
  content.querySelector(':scope > .practice-feedback-heading')?.remove();
  const actions=content.querySelector('.practice-results .practice-actions');
  actions?.querySelectorAll('[onclick="reattemptPractice()"], [onclick="backToEssayQuestions()"]').forEach(node=>node.remove());
  content.insertAdjacentHTML('afterbegin',studio.feedbackHeading({task:'Write Essay',number:questionIndex,title}));
 }
 env.renderPracticeMain=function(){scope();if(practiceState.view==='welcome')Object.assign(practiceState,{view:'write',writeStep:1,questionSource:'library'});if(practiceState.view==='write'&&practiceState.writeStep===1&&practiceState.questionSource==='library')return renderEssayMenu();const result=native.renderPracticeMain();refreshEssay();return result;};
 async function saveEssayBeforeLeave(){
  const input=doc.getElementById('practiceEssayInput'),active=practiceState.view==='write'&&practiceState.writeStep===2;
  if(input&&active)practiceState.essayText=input.value;
  if(!active&&practiceState.view!=='loading')return true;
  const activeSaved=!active||savePortalEssayDraft(),questionSaved=saveEssayQuestionDraft();
  if(activeSaved&&questionSaved)return true;
  if(await practiceStorage.flush([getPteStorageKey('essay-question-drafts'),'ipt_essay_draft_v1:'+encodeURIComponent(currentUserId)]))return true;
  toast('Could not save your essay. Keep this question open.',true);return false;
 }
 async function returnToEssayQuestions(context=writingFeedback?.kind==='essay'?writingFeedback.context:undefined){
  if(leaving)return;leaving=true;
  const uid=currentUserId,token=sessionToken;
  try{
   if(!await saveEssayBeforeLeave()||uid!==currentUserId||token!==sessionToken||portalWorkspace?.current()!=='practice')return;
   restoreLibraryContext('essay',context);
   if(typeof essayLibraryTimed==='boolean')practiceState.timerEnabled=essayLibraryTimed;
   const selected=writingFeedback?.kind==='essay'?writingFeedback.id:context?.selectedId??practiceState.selectedQuestionId;
   writingFeedback=null;
   if(practiceState.view==='results')Object.assign(practiceState,{view:'write',writeStep:1,questionSource:'library',selectedQuestionId:null,questionText:'',questionTitle:'',essayText:'',currentAttempt:null,viewingAttemptId:null});
   native.backToEssayQuestions();refreshEssay();focusLibraryRow('essay',selected,context?.selectedAction);
  }finally{leaving=false;}
 }
 env.backToEssayQuestions=returnToEssayQuestions;
 function currentEssayDraft(id,{includeEmpty=false}={}){const saved=(LocalStore.get(getPteStorageKey('essay-question-drafts'))||{})[id];return saved&&saved.writeStep===2&&(includeEmpty||saved.essayText?.trim())&&['write','loading'].includes(saved.view)&&!getPracticeHistory().some(a=>a.questionId===id&&a.essayText===saved.essayText)?saved:archived('essay',id)[0];}
 function essayRows(){const {query,rank}=studio.createTextMatcher(practiceState.pickerSearch),history=getPracticeHistory();return essays.filter(e=>e.question?.trim()).map((e,i)=>{const records=newestFirst(studio.essayAttempts(e,history));return {e,number:i+1,done:records.length,latest:records[0],latestScore:studio.latestWritingScore(records,'essay'),draft:currentEssayDraft(e.id)};}).filter(({e,number,done,draft})=>(studio.matchesQuestionNumber(query,number) ?? rank([number,e.id,e.title,e.question].join(' ')))&&(essayStatus==='all'||essayStatus==='new'&&!done&&!draft||essayStatus==='done'&&done||essayStatus==='draft'&&draft));}
 function essaySeed(e){
  if(!/^seed_\d+$/.test(e.id))return null;
  const seed=SEED_TOPICS[Number(e.id.slice(5))];
  return seed?.question===e.question?seed:null;
 }
 function renderEssayRows(){const rows=essayRows(),list=doc.getElementById('practiceQuestionPicker');if(!list)return;const query=practiceState.pickerSearch?.trim();list.innerHTML=studio.libraryRows(rows.map(({e,number,done,draft,latest,latestScore})=>{const seed=essaySeed(e);return {id:e.id,reportable:!!seed,addedOn:seed?.addedOn,number,title:e.title||e.question,passage:studio.passagePreview(e.question,query,'Read full prompt'),latestScore,status:done||draft?(done?'Completed':'In progress')+' · '+done+' submitted'+(draft?' · 1 draft':''):'Not attempted',actions:'<button type="button" class="portal-button primary" data-essay-open="'+esc(e.id)+'">'+(done?'Start fresh':'Practise')+'</button>'+(latest?'<button type="button" class="portal-button" data-essay-feedback="'+esc(e.id)+'">View feedback</button>':'')+(draft?'<button type="button" class="portal-button practice-library-resume" data-essay-resume="'+esc(e.id)+'">Resume draft</button>':'')};}));const count=doc.querySelector('#practiceContent .practice-library-count');if(count)count.textContent=rows.length+' questions';}
 function renderEssayMenu(){scope();const content=doc.getElementById('practiceContent');content.dataset.view='questions';content.setAttribute('aria-busy','false');env.PortalQuestionNavigation?.update({library:true,context:{search:practiceState.pickerSearch||'',status:essayStatus,timed:!!practiceState.timerEnabled,scroll:practiceState.pickerScroll||0}});content.innerHTML=studio.questionLibrary({skill:'Writing',task:'practice',title:'Write Essay',total:essayRows().length,searchId:'practiceQuestionSearch',search:practiceState.pickerSearch||'',searchPlaceholder:'Title, prompt or #number',filterId:'essayQuestionStatus',filter:essayStatus,rowsId:'practiceQuestionPicker',options:'<label class="practice-library-timer"><input type="checkbox" role="switch" id="practiceTimerToggle" '+(practiceState.timerEnabled?'checked':'')+'> Timed</label>',extras:'<details><summary>Saved responses</summary>'+studio.attemptHistory(getPracticeHistory().map(a=>({id:a.id,label:a.questionTitle||'Essay',mode:a.elapsedMs!=null?'Timed practice':'Untimed practice',status:'Completed',actions:'<button type="button" class="portal-button" data-writing-result="essay" data-attempt="'+esc(a.id)+'">Answer &amp; feedback</button>'})))+'</details><details><summary>Custom prompt</summary><p>Use your own essay question.</p><button type="button" class="btn" data-writing-custom="essay">Enter a custom prompt</button></details>'});renderEssayRows();doc.getElementById('practiceQuestionPicker').scrollTop=practiceState.pickerScroll||0;}
 async function openEssayMenu(context){if(env.PortalExamMode?.isActive())return;return returnToEssayQuestions(context);}
 async function openEssayFeedback(id,context,questionId){
  scope();const ticket=++writingSelection,uid=currentUserId,token=sessionToken;
  const attempt=getPracticeHistory().find(row=>row.id===id);
  if(!attempt)return false;
  const question=essayQuestionForAttempt(attempt);
  if(questionId!=null&&String(attempt.questionId)!==String(questionId)&&String(question?.id)!==String(questionId))return false;
  if(!await saveEssayBeforeLeave()||ticket!==writingSelection||uid!==currentUserId||token!==sessionToken||portalWorkspace?.current()!=='practice')return false;
  stopPracticeTimer();
  if(doc.getElementById('practiceContent')?.dataset.view==='questions'&&context)env.PortalQuestionNavigation?.update({library:true,context});
  writingFeedback={kind:'essay',id:question?.id,context};
  native.viewPracticeAttempt(id);
  env.PortalQuestionNavigation?.update({question:question?.id||attempt.questionId,attempt:id,feedback:true,context});
  studio.focusQuestion(doc.getElementById('practiceContent'));
  return true;
 }
 async function openEmptyFeedback(kind,id,context){
  if(leaving)return;
  scope();
  const uid=currentUserId,token=sessionToken,ticket=++writingSelection;
  const question=kind==='swt'?swtPassageAt(swtPosition(id)):essays.find(q=>String(q.id)===String(id));
  if(!question){toast('This practice question is unavailable.',true);return;}
  const saved=kind==='swt'?!doc.getElementById('swtPracticeScreen').classList.contains('active')||await saveSwtBeforeLeave():await saveEssayBeforeLeave();
  if(!saved||ticket!==writingSelection||uid!==currentUserId||token!==sessionToken||portalWorkspace?.current()!==(kind==='swt'?'swt':'practice'))return;
  showEmptyFeedback(kind,question,context);
 }
 function showEmptyFeedback(kind,question,context){
  writingFeedback={kind,id:question.id,context};
  const title=kind==='swt'?'Summarise Written Text':'Write Essay';
  const index=kind==='swt'?swtPosition(question.id):essays.filter(q=>q.question?.trim()).findIndex(q=>q.id===question.id)+1;
  const content=studio.feedbackHeading({task:title,number:index,title:question.title})
   +studio.feedbackQuestion(question.text||question.question?'<p class="annotated-text">'+esc(question.text||question.question)+'</p>':'')
   +studio.feedbackScore({status:'No submitted response yet'})
   +feedbackNavigation(kind,question.id,context,false)
   +'<button type="button" class="btn" data-writing-practise="'+kind+'" data-question="'+esc(question.id)+'">Practise</button>'
   +((kind==='swt'?swtDraft(question):currentEssayDraft(question.id))
     ?'<button type="button" class="btn" data-writing-resume="'+kind+'" data-question="'+esc(question.id)+'">Resume draft</button>':'');
  if(kind==='swt'){
   let screen=doc.getElementById('swtEmptyFeedback');
   if(!screen){screen=doc.createElement('section');screen.id='swtEmptyFeedback';screen.className='swt-sub-screen';doc.getElementById('swtPane').append(screen);}
   screen.innerHTML=content;
   native.showSwtScreen(screen.id);studio.focusQuestion(screen);
  }else{
   stopPracticeTimer();stopLoadingMessages();
   Object.assign(practiceState,{view:'feedback-empty',currentAttempt:null,viewingAttemptId:null});
   const host=doc.getElementById('practiceContent');host.dataset.view='feedback-empty';host.innerHTML=content;studio.focusQuestion(host);
  }
  env.PortalQuestionNavigation?.update({question:question.id,feedback:true,context});
 }
 async function moveFeedback(direction){
  if(movingFeedback||!writingFeedback||!Array.isArray(writingFeedback.context?.queue))return;
  const {kind,id,context}=writingFeedback;
  const queue=feedbackQueue(kind,context),index=queue.findIndex(key=>String(key)===String(id)),target=queue[index+direction];
  if(index<0||target==null||portalWorkspace?.current()!==(kind==='swt'?'swt':'practice'))return;
  movingFeedback=true;
  try{
   if(kind==='swt'){
    const position=swtPosition(target),question=swtPassageAt(position);
    if(!question)return;
    return await openSwt(position,{context,resume:direction<0&&!!swtDraft(question)});
   }
   const question=essays.find(q=>String(q.id)===String(target));
   if(question)return await openEssayQuestion(question.id,{context,resume:direction<0});
  }finally{movingFeedback=false;}
 }
 env.viewPracticeAttempt=function(id){return openEssayFeedback(id,libraryContext('essay'));};
 async function openEssayQuestion(id,{resume=false,ready=false,context:routeContext}={}){
  if(leaving)return;
  scope();
  const ticket=++writingSelection,uid=currentUserId,token=sessionToken,current=()=>ticket===writingSelection&&uid===currentUserId&&token===sessionToken&&portalWorkspace?.current()==='practice';
  const q=essays.find(e=>e.id===id);
  if(!q){if(resume&&id==='custom'&&practiceState.writeStep===2)renderPracticeMain();return;}
  if(!await saveEssayBeforeLeave()||!current())return;
  const listContext=ready?{queue:[],timed:false,...routeContext}:routeContext||libraryContext('essay');
  if(routeContext)restoreLibraryContext('essay',routeContext);
  if(typeof listContext.timed==='boolean')essayLibraryTimed=listContext.timed;
  const saved=currentEssayDraft(id)||(resume?currentEssayDraft(id,{includeEmpty:true}):null);
  if(!resume&&saved&&!await archiveDraft('essay',id,saved))return;
  if(!current())return;
  const {queue,search,scroll}=listContext;
  const context={questionQueue:queue,pickerSearch:search,pickerScroll:scroll};
  const routeSelection={...listContext,selectedId:id,selectedAction:resume?'resume':'open'};
  writingFeedback=null;
  stopPracticeTimer();
  if(resume&&saved){
   Object.assign(practiceState,saved,context,{timerIntervalId:null});
   if(practiceState.view==='loading'&&!essayReviewPending(practiceState.submissionId))practiceState.view='write';
   renderPracticeMain();
   if(practiceState.view==='loading'){
    env.PortalQuestionNavigation?.update({question:id,mode:practiceState.timerEnabled?'timed':'untimed',context:routeSelection});
    startLoadingMessages();
   }
   return;
  }
  Object.assign(practiceState,{view:'write',writeStep:1,questionSource:'library',selectedQuestionId:id,questionTitle:q.title||'',questionText:q.question,essayText:'',revisionParentId:null,submissionId:null,submissionSignature:'',currentAttempt:null,viewingAttemptId:null,timerStartedAt:null,timerIntervalId:null,timerEnabled:essayLibraryTimed??practiceState.timerEnabled},context);
  freshEssaySelection=id;
  return startExamSimulator({skipGuide:true});
 }
 env.moveEssayQuestion=async function(direction){if(writingFeedback?.kind==='essay'&&['results','feedback-empty'].includes(practiceState.view))return moveFeedback(direction);
  if(direction===1&&practiceState.questionSource==='library'&&Array.isArray(practiceState.questionQueue)){
   const queue=feedbackQueue('essay',{queue:practiceState.questionQueue});
   const index=queue.indexOf(essayQuestionId());
   if(index<0||index+1>=queue.length)return;
   return openEssayQuestion(queue[index+1]);
  }
  const uid=currentUserId,token=sessionToken;await native.moveEssayQuestion(direction);if(uid!==currentUserId||token!==sessionToken||portalWorkspace?.current()!=='practice')return;if(practiceState.view==='write'&&practiceState.writeStep===1&&practiceState.selectedQuestionId)return openEssayQuestion(practiceState.selectedQuestionId,{resume:true});};
 env.startNewPractice=function(){if(practiceState.view==='write'&&practiceState.writeStep===1&&practiceState.essayText?.trim())practiceState.writeStep=2;return native.startNewPractice();};
 env.renderQuestionPicker=renderEssayRows;
 env.setQuestionSource=function(source){if(source==='library'){practiceState.questionSource='library';return renderEssayMenu();}practiceState.questionSource=source;renderPracticeMain();updateSubmitBtnState();};
 function restoreEssayDraft(){const id=practiceState.selectedQuestionId,saved=(LocalStore.get(getPteStorageKey('essay-question-drafts'))||{})[id];if(!saved||!['results','loading'].includes(saved.view)&&saved.writeStep!==2)return false;const context={questionQueue:practiceState.questionQueue,pickerSearch:practiceState.pickerSearch,pickerScroll:practiceState.pickerScroll};Object.assign(practiceState,saved,context,{timerIntervalId:null});if(practiceState.view==='loading'&&!essayReviewPending(practiceState.submissionId))practiceState.view='write';renderPracticeMain();return true;}
 env.startExamSimulator=function(options){if(freshEssaySelection===practiceState.selectedQuestionId){freshEssaySelection=null;return native.startExamSimulator(options);}if(restoreEssayDraft())return;return native.startExamSimulator(options);};
 env.reattemptPractice=function(){const original=practiceState.currentAttempt,id=essayQuestionId();if(original){native.reattemptPractice();if(id)practiceState.selectedQuestionId=id;}else{archivePracticeDraftForUndo('Previous essay draft archived.');Object.assign(practiceState,{view:'write',writeStep:2,essayText:'',submissionId:null,submissionSignature:'',currentAttempt:null,viewingAttemptId:null,revisionParentId:null});resetPracticeTimer();renderPracticeMain();}saveEssayQuestionDraft();savePortalEssayDraft();refreshEssay();};
 doc.addEventListener('input',event=>{if(event.target.id==='swtQuestionSearch'){swtSearch=event.target.value;renderSwtRows();env.PortalQuestionNavigation?.update({library:true,context:libraryContext('swt')});}if(event.target.id==='practiceQuestionSearch'){practiceState.pickerSearch=event.target.value;renderEssayRows();env.PortalQuestionNavigation?.update({library:true,context:libraryContext('essay')});}});
 doc.addEventListener('change',event=>{if(event.target.id==='swtQuestionFilter'){swtStatus=event.target.value;swtScroll=0;renderSwtRows();env.PortalQuestionNavigation?.update({library:true,context:libraryContext('swt')});}if(event.target.id==='essayQuestionStatus'){essayStatus=event.target.value;renderEssayRows();env.PortalQuestionNavigation?.update({library:true,context:libraryContext('essay')});}if(event.target.id==='swtLibraryTimed'){swtTimed=event.target.checked;env.PortalQuestionNavigation?.update({library:true,context:libraryContext('swt')});}if(event.target.id==='practiceTimerToggle'){toggleTimerMode(event.target.checked);if(doc.getElementById('practiceContent').dataset.view==='questions'){essayLibraryTimed=event.target.checked;env.PortalQuestionNavigation?.update({library:true,context:libraryContext('essay')});}}});
 doc.addEventListener('click',async event=>{
  const button=event.target.closest('button');if(!button||button.disabled)return;
  const d=button.dataset;
  if(d.swtRetry){
   const row=outstanding(currentSwt()?.id).find(r=>r.assessmentId===d.swtRetry);
   if(portalWorkspace?.current()!=='swt'||row?.status!=='held'||!row.retryable||!button.isConnected)return;
   button.disabled=true;
   const token=sessionToken;
   try{await env.SwtRecovery.retry(row.assessmentId);}
   catch{if(token===sessionToken)toast('Could not restart the assessment. Your response is saved.',true);}
   finally{button.disabled=false;}
   return;
  }
  if(d.swtOpen){
   const position=Number(d.swtOpen);
   if(outstanding(swtPassageAt(position)?.id).length)return openSwtRoute(position,{context:libraryContext('swt')});
   return openSwt(position);
  }
  if(d.swtResume)return openSwt(Number(d.swtResume),{resume:true});
  if(d.swtFeedback){const position=Number(d.swtFeedback);return openSwtFeedback(position,defaultFeedback(swtHistory(swtPassageAt(position)?.id)),libraryContext('swt'));}
  if(d.essayOpen)return openEssayQuestion(d.essayOpen);
  if(d.essayResume)return openEssayQuestion(d.essayResume,{resume:true});
  if(d.essayFeedback){const row=essayRows().find(item=>String(item.e.id)===d.essayFeedback);if(row?.latest)return openEssayFeedback(row.latest.id,libraryContext('essay'),row.e.id);return;}
  if(d.writingMove&&!(event.detail>1))return moveFeedback(Number(d.writingMove));
  if(d.writingPractise||d.writingResume){
   const kind=d.writingPractise||d.writingResume, resume=!!d.writingResume;
   if(writingFeedback?.kind!==kind||String(writingFeedback.id)!==d.question)return;
   const context=writingFeedback.context;
   if(kind==='essay')return openEssayQuestion(d.question,{resume,context});
   restoreLibraryContext('swt',context);
   return openSwt(swtPosition(d.question),{resume});
  }
  if(d.writingCustom){writingFeedback=null;Object.assign(practiceState,{view:'write',writeStep:1,questionSource:'custom'});return renderPracticeMain();}
  if(d.writingReturn)return d.writingReturn==='swt'?openSwtMenu(writingFeedback?.context||(d.question?{...libraryContext('swt'),selectedId:d.question,selectedAction:'open'}:undefined)):returnToEssayQuestions();
  if(d.writingReattempt==='essay'){
   const id=essayQuestionId();
   if(id)return openEssayQuestion(id,{context:writingFeedback?.kind==='essay'?writingFeedback.context:undefined});
   writingFeedback=null;return reattemptPractice();
  }
  if(d.writingReattempt==='swt'){
   if(writingFeedback?.kind==='swt')restoreLibraryContext('swt',writingFeedback.context);
   return openSwt(currentPassageId);
  }
  if(d.writingResult==='essay')return openEssayFeedback(d.attempt,writingFeedback?.kind==='essay'?writingFeedback.context:libraryContext('essay'));
  if(d.writingResult==='swt'){
   const saved=swtHistory().find(a=>String(a.timestamp)===d.timestamp);
   return openSwtFeedback(currentPassageId,saved,writingFeedback?.kind==='swt'?writingFeedback.context:libraryContext('swt'));
  }
 });
 const suspendSwtClock=()=>{if(doc.getElementById('swtPracticeScreen').classList.contains('active'))rememberSwt();};
 const returnSwtFeedback=()=>{if(writingFeedback?.kind!=='swt')return false;openSwtMenu(writingFeedback.context);return true;};
 const settleSwtDeadline=()=>{
  const p=currentSwt();if(!p||!swtResponseClock)return;
  swtEndsAt=null;
  writeSwtClock(p,{enabled:true,seconds:0,response:true,mode:swtResponseMode});
 };
 const swtDeadlineReached=()=>swtResponseClock&&timerSeconds===0&&portalWorkspace?.current()==='swt'&&doc.getElementById('swtPracticeScreen').classList.contains('active');
 const moveSwtFeedback=direction=>{if(writingFeedback?.kind!=='swt')return false;moveFeedback(direction);return true;};
 const showLatestSwtFeedback=(passage,text,saved,savedAt)=>presentSwtFeedback({context:libraryContext('swt')},passage,
  saved&&savedAt?{timestamp:savedAt}:saved&&swtHistory(passage.id).find(record=>record.text===text)||{});
 env.addEventListener('pte:swt-recovery',()=>{
  scope();
  if(portalWorkspace?.current()!=='swt')return;
  if(doc.getElementById('swtQuestionLibrary')?.classList.contains('active'))return renderSwtRows();
  const p=currentSwt();
  if(!p)return;
  if(doc.getElementById('swtPracticeScreen').classList.contains('active')){
   const text=doc.getElementById('summaryInput')?.value;
   if(swtResponseClock&&acceptedText(p.id,text))swtAccepted(p.id,text);
   const history=doc.getElementById('swtPreviousAttempts');
   if(history)renderSwtHistory(history,p.id);
  }else if(writingFeedback?.kind==='swt'&&writingFeedback.id===p.id){
   const history=doc.querySelector('#swtResultsScreen [data-swt-feedback-history]');
   if(history)renderSwtHistory(history,p.id,writingFeedback.attempt);
  }
 });
 const swtViewGeneration=()=>portalWorkspace?.current()==='swt'?writingSelection+':'+(openSavedSwtResponse.generation||0):null;
 env.PracticeWritingWorkspace={openSwtMenu,openSwtRoute,openEssayMenu,openEssayQuestion,openEssayFeedback,openEmptyFeedback,refreshSwt,refreshEssay,arrangeSwtFeedbackSections,presentSwtFeedback,showLatestSwtFeedback,suspendSwtClock,returnSwtFeedback,moveSwtFeedback,moveEssayFeedback:direction=>moveFeedback(direction),swtRemainingSeconds,settleSwtDeadline,swtDeadlineReached,swtViewGeneration,swtAccepted};
})(window);
