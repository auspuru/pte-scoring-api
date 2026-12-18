(function () {
  'use strict';
  const root = document.getElementById('lab');
  const portalShell = document.getElementById('writingLabScreen');
  const shell = portalShell || document.body;
  const inPortal = !!portalShell;
  if(!inPortal)document.body.id='writingLabScreen';
  const report = window.WritingLabReport;
  const awaitingRelease = value => Number.isFinite(value?.assessmentEndsAt) && value.kind==='mock' && !value.sectionRelease;
  function summarize(questions,results,value) {
    if(value?.sectionRelease)return value.sectionRelease.report;
    // A failed section review still has a scheduled release of verified marks.
    const pending=awaitingRelease(value)&&value.writingVersion==='1.3'&&value.writingV12Fallback;
    return (window.WritingV12Report?.summarize || report.summarize)(questions,results,
      pending?{...value,writingV12Fallback:false,writingV12Pending:true}:value);
  }
  function coverage(a) {
    const release=a?.sectionRelease;
    if(!release)return '';
    return release.assessedCount+' of '+release.questionCount+' questions scored'+
      (release.skipped.length?' · '+release.skipped.length+' skipped':'');
  }
  let displayedWriting = null;
  const listeningTasks = window.ListeningTasks;
  const studio = window.ListeningStudio;
  let listeningTimed=false, listeningHistory=[], studioSearch='', studioFilter='all';
  let historyLoaded=false, historyScope='', historyRead=null, practiceContext=null, focusedQuestion='', emptyFeedback=null;
  const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const count = text => text.trim().split(/\s+/).filter(Boolean).length;
  const clock = seconds => Math.floor(Math.max(0,seconds)/60)+':'+String(Math.floor(Math.max(0,seconds)%60)).padStart(2,'0');
  const labels = {content:'Content',form:'Form',grammar:'Grammar',vocabulary:'Vocabulary',spelling:'Spelling',linguistic:'General linguistic range',coherence:'Development, structure & coherence'};
  let volume=1;try{const saved=localStorage.getItem('ipt-exam-volume');if(saved!=null&&Number.isFinite(Number(saved)))volume=Math.max(0,Math.min(1,Number(saved)));}catch{}
  function setVolume(value){volume=Math.max(0,Math.min(1,Number(value)));if(audio)audio.volume=volume;try{localStorage.setItem('ipt-exam-volume',String(volume));}catch{}}
  let libraryPage=0, mockModule='writing';
  let catalog, username, attempt = null, view = location.pathname === '/spoken-text' ? 'sst' : 'mocks', requestedView = view, bootPromise = null;
  let seenQuestionIds = new Set();
  let workspaceVisible = true, navigationSerial = 0, pendingRequest = null, handledRequest = null, historyKind = 'mock';
  let timer, saveTimer, noticeTimer, offset = 0, saving = Promise.resolve(), moving = false, expiryBusy = false, expiryRetry='', saveConflict = false;
  const grading = new Set();
  let overallTimer, overallPollId = null, overallPollCount = 0;
  const overallPending = new Set();
  let audio = null, audioAttempt = null, audioFinished = false, audioCountdown, audioSaveAt = 0, leadDeadline = 0, leadStorageKey = '', hiwPromptKey = '';
  const questionKey = () => attempt ? attempt.id + ':' + attempt.index + ':' + attempt.questions[attempt.index].id : '';
  const audioQuestion = q => ['sst','wfd','lmcma','lfi','hcs','lmcsa','smw','hiw'].includes(q.type);
  const practiceTypes=['sst','wfd','lmcma','lfi','hcs','lmcsa','smw','hiw'];
  const questionsFor=type=>studio?studio.questions(catalog,type):type==='sst'?catalog?.spoken||[]:type==='wfd'?catalog?.dictation||[]:(catalog?.listeningPractice||[]).filter(q=>q.type===type);
  const bankNumber=(type,id)=>questionsFor(type).findIndex(q=>String(q.id)===String(id))+1;
  const questionTitle=(type,id,title)=>{
    const number=bankNumber(type,id);
    return [number?'#'+number:'',type==='wfd'?'':title].filter(Boolean).join(' · ');
  };
  const isPractice=value=>practiceTypes.includes(value?.kind);
  const responseClock=()=>isPractice(attempt)&&attempt.responseClock===true;
  const readyHiw=()=>attempt?.kind==='hiw'&&responseClock()&&attempt.status==='ready';
  const editingHiwPrompt=()=>readyHiw()&&hiwPromptKey===questionKey();
  const practiceModeLabel=value=>value.mode!=='practice'||value.timedPractice===true?'Timed practice':'Untimed practice';
  const practiceSettings=()=>({mode:'practice',...(listeningTimed?{timedPractice:true}:{})});
  const supportedPractice=()=>attempt?.kind!=='mock'&&attempt?.mode==='practice';
  const beforeDeadline=()=>!attempt?.pause&&(attempt?.deadline==null||attempt.deadline>Date.now()+offset);
  const listeningRoute=type=>studio?.tasks.find(task=>task[0]===type)?.[3];
  function bookmarks(){
    const route=listeningRoute(attempt?.kind||view);
    if(route&&window.PracticeLibraryActions)return window.PracticeLibraryActions.listeningBookmarks(route,username);
    try{return JSON.parse(storage.get('ipt-listening-bookmarks:'+username)||'[]');}catch(_){return [];}
  }
  function studioWrap(content,type,mock=false,library=false){
    if(!studio)return content;
    return studio.wrap(content,{type,mock,library});
  }
  function setRegionLabel(type,feedback=false){
    if(isPractice({kind:type}))shell.setAttribute('aria-label',(report.labels[type]||'Listening')+(feedback?' practice feedback':' practice'));
    else if(inPortal)shell.setAttribute('aria-label','Writing sectional mocks and spoken text practice');
  }
  function setListeningStyle(enabled){if(enabled)shell.classList.add('listening-mode');else shell.classList.remove('listening-mode');}
  function bindStudioLibrary(){
    if(!studio)return;
    const refresh=()=>{if(!attempt){libraryPage=0;if(studio)renderPracticeCards();else return hub(view);rememberContext(view);window.PortalQuestionNavigation?.update({library:true,context:practiceContext});return;}const target=document.getElementById('studio-question-list');if(target)target.innerHTML=studio.rows({items:questionsFor(attempt?.kind==='mock'?null:attempt?.kind||view),history:listeningHistory,bookmarks:bookmarks(),activeId:attempt?.testId,search:studioSearch,filter:studioFilter});};
    const search=document.getElementById('studio-search'),filter=document.getElementById('studio-filter');
    if(search)search.oninput=()=>{studioSearch=search.value;refresh();};
    if(filter)filter.onchange=()=>{studioFilter=filter.value;refresh();};
    const timed=document.getElementById('listeningTimed');
    if(timed)timed.onchange=()=>{
      listeningTimed=timed.checked;
      storage.put('ipt-listening-timed:'+username,String(listeningTimed));
    };
  }
  const transcriptSearch=window.PracticeStudio?.createTranscriptSearch(window,token,renderPracticeCards);
  const visiblePractice=type=>studio?.visibleQuestions({items:questionsFor(type),history:listeningHistory,bookmarks:bookmarks(),search:studioSearch,transcriptMatches:transcriptSearch?.(listeningRoute(type),studioSearch)?.ids,filter:studioFilter})||questionsFor(type).map((q,index)=>({q,index}));
  function practiceQueue(type,selectedId=attempt?.testId){
    const items=questionsFor(type),ids=practiceContext?.type===type?practiceContext.queue:null;
    return window.PracticeStudio.selectedQueue(items,ids,selectedId);
  }
  function rememberContext(type){
    if(practiceContext?.type!==type)practiceContext={type};
    Object.assign(practiceContext,{search:studioSearch,filter:studioFilter,page:libraryPage,scrollTop:root.scrollTop||0,libraryScrollTop:document.getElementById('studio-question-list')?.scrollTop??practiceContext.libraryScrollTop??0,queue:window.PracticeStudio.libraryQueue(root,visiblePractice(type).map(({q})=>q.id))});
    storage.put('ipt-listening-list:'+username+':'+type,JSON.stringify(practiceContext));
  }
  function rememberListSelection(id,action){
    rememberContext(view);
    Object.assign(practiceContext,{selectedId:id,selectedAction:action});
  }
  function questionChanged(){
    if(!attempt||attempt.kind==='mock')return;
    window.PracticeStudio?.pinNavigation?.(root,'nav[aria-label="Practice questions"]');
    window.PortalQuestionNavigation?.update({question:attempt.testId,attempt:attempt.id,mode:attempt.mode||'exam',feedback:attempt.status==='submitted',context:practiceContext});
    const key=attempt.id+':'+attempt.index+':'+attempt.status;
    if(key!==focusedQuestion){focusedQuestion=key;window.PracticeStudio?.focusQuestion(root,'[data-question-heading], .exam-strip, .results-header h2');}
  }
  async function openPracticeId(testId,button,serial=++navigationSerial,allowCreate=true,legacyMode){
    if(!username){notify('Sign in to your workspace first.');return;}
    try{writeDraft();stopAudio();await saveAnswer(false);await saving;if(saveConflict)return;}catch(e){notify('Your answer has not saved. Retry before changing questions.');return;}
    if(!attempt)rememberContext(view);
    if(allowCreate)return start(testId,button,serial);
    const rows=await api('/attempts');if(serial!==navigationSerial||!workspaceVisible)return;
    listeningHistory=rows;
    const saved=studio?(studio.latest(rows,testId,legacyMode)||studio.latest(rows,testId)):rows.filter(a=>a.testId===testId).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt))[0];
    if(saved)return saved.status==='submitted'?openFeedback(saved.id,testId,button,serial,view):resume(saved.id,button,serial);
    await hub(view);notify('Select Practise to begin this question.');
  }
  function stopAudio() {
    root.querySelectorAll?.('.review-card audio').forEach(player=>player.pause());
    if(leadDeadline&&leadStorageKey)storage.put(leadStorageKey,String(Math.max(0,Math.ceil((leadDeadline-Date.now())/1000))));
    leadDeadline=0;clearInterval(audioCountdown);if(audio)audio.pause();
  }
  const writingMock = () => attempt?.kind === 'mock' && attempt.module !== 'listening' && !attempt.practiceSet;
  function setMockMode(enabled) {
    window.PortalExamMode?.set('writing', enabled && workspaceVisible, portalShell || root, enabled ? {
      clipboardFromEditorsOnly:writingMock(),
      onEvent:recordInterruption,
      onLock() { stopAudio(); writeDraft(); saveAnswer(false); },
      onResume() { if(attempt?.status==='active')showAttempt(); }
    } : null);
  }
  const storage = { get(k) { try { return localStorage.getItem(k); } catch(_) { return null; } },
    put(k,v) { try { localStorage.setItem(k,v); return true; } catch(_) { return false; } },
    remove(k) { try { localStorage.removeItem(k); } catch(_) {} } };
  const draftKey = () => 'ipt-writing-lab:' + username + ':' + attempt?.id;
  function notify(text) { clearTimeout(noticeTimer); document.getElementById('notice').textContent=text; noticeTimer=setTimeout(()=>document.getElementById('notice').textContent='',6500); }
  const audioSkipKey=(id,done=false)=>'ipt-listening-skip-audio:'+username+':'+id+(done?':done':'');
  const canSkipAudio=()=>isPractice(attempt);
  const skippedAudio=()=>canSkipAudio()&&storage.get(audioSkipKey(attempt.id,true))==='1';
  function token() {
    // The parent portal falls back to sessionStorage when localStorage is full.
    // Prefer that fresh token here too; otherwise the iframe can keep sending
    // a stale localStorage token and receive 401 while the parent is signed in.
    try {
      const impersonation = sessionStorage.getItem('pte_impersonate_token');
      if (impersonation) return impersonation;
      const current = sessionStorage.getItem('pte_session_token');
      if (current) return current;
    } catch (_) { /* localStorage fallback below */ }
    return storage.get('pte_session_token') || '';
  }
  function mockHistoryScore(a) {
    return a.writingV12Pending ? null : a.writingV12?.score90 ?? a.score90;
  }
  function practiceHistoryScore(a) {
    const estimate=a.kind==='sst' && (a.practiceVersion==='1.4' || a.results?.[0]?.sstV14?.version==='1.4') && Number.isFinite(a.score90);
    return a.total+'/'+a.maximum+' marks'+(estimate?' · Practice score '+a.score90+'/90':'');
  }
  // Older cached responses can contain a provisional result. Keep the saved
  // answer, but don't feed those marks or traits into any student-facing view.
  function hideUnverified(value) {
    if(!Array.isArray(value?.results)||!value.results.some(result=>report.needsReview(result)))return;
    value.results=value.results.map(result=>report.needsReview(result)?null:result);
    if(!value.sectionRelease){
      value.report=null;
      value.total=null;
      value.score90=null;
      value.byType=[];
    }
  }
  function cacheAttempt(value) {
    if(!value?.id||!value.testId)return;
    hideUnverified(value);
    const prior=listeningHistory.find(row=>row.id===value.id);
    const summary=value.report;
    const record={...prior,...value,questions:Array.isArray(value.questions)?value.questions.length:value.questions||0,
      ...(summary?{total:summary.complete?summary.total:null,maximum:summary.maximum,score90:summary.score90}:{})};
    if (summary && value.kind==='mock' && value.module==='writing') {
      record.writingV12Pending=!!summary.writingV12Pending;
      record.writingV12=value.writingV12;
      record.writingV12Fallback=!!summary.writingV12Fallback;
    }
    listeningHistory=listeningHistory.filter(row=>row.id!==value.id);
    listeningHistory.push(record);
  }
  async function api(path, body, keepalive=false, timeoutMs=150000) {
    const options = {method:body===undefined?'GET':'POST',cache:'no-store',
      headers:{'Content-Type':'application/json','x-session-token':token()},body:body===undefined?undefined:JSON.stringify(body),
      ...(/\/score\/\d+$/.test(path)?{}:{signal:AbortSignal.timeout(timeoutMs)}),keepalive};
    if (/\/score\/\d+$/.test(path)) {
      const ownerToken = options.headers['x-session-token'];
      return window.GradingRequest.request('/api/writing-lab'+path, options, { canRetry: () => token() === ownerToken });
    }
    const ownerToken=token();
    if(path==='/attempts'&&body===undefined){
      if(historyLoaded&&historyScope===ownerToken)return listeningHistory;
      if(historyRead?.token===ownerToken)return historyRead.promise;
      const promise=fetch('/api/writing-lab'+path,options).then(async response=>{
        const value=await response.json();if(!response.ok)throw Error(value.error||'Your attempts could not load.');
        if(token()!==ownerToken)throw Error('Your session changed. Reopen this task.');
        value.forEach(hideUnverified);
        listeningHistory=value;historyLoaded=true;historyScope=ownerToken;return value;
      }).finally(()=>{if(historyRead?.promise===promise)historyRead=null;});
      historyRead={token:ownerToken,promise};return promise;
    }
    const response = await fetch('/api/writing-lab'+path, options);
    let value;
    try { value=await response.json(); } catch(_) { throw Error('The connection was interrupted. Please retry.'); }
    if(token()!==ownerToken)throw Error('Your session changed. Reopen this task.');
    if(!response.ok) throw Error(value.error || 'The request could not be completed.');
    cacheAttempt(value);
    return value;
  }
  function setAttempt(value) {
    if(value?.kind==='mock') {
      const local=attempt?.id===value.id ? attempt.integrity?.events || [] : [];
      const events=new Map([...pendingIntegrity(value.id),...local,...(value.integrity?.events || [])].map(event=>[event.id,event]));
      value.integrity={protected:true,events:[...events.values()].sort((a,b)=>a.at-b.at).slice(0,200)};
    }
    attempt=value;emptyFeedback=null;
    if(value?.kind!=='mock') {
      if(practiceContext?.type!==value.kind){
        practiceContext=null;
        try{const saved=JSON.parse(storage.get('ipt-listening-list:'+username+':'+value.kind)||'null');if(saved?.type===value.kind)practiceContext=saved;}catch{}
      }
    }
    cacheAttempt(value);
    if(value.module)mockModule=value.module; offset=value.serverNow-Date.now(); saveConflict=false;
    if(value?.status==='submitted') (value.questions||[]).forEach(q=>seenQuestionIds.add(q.id));
  }
  function writeDraft() {
    const editor=document.getElementById('answer');
    if(!attempt || (attempt.status!=='active'&&!(responseClock()&&attempt.status==='ready')) || !editor) return;
    const value={index:attempt.index,text:editor.value,revision:attempt.revisions[attempt.index],notes:document.getElementById('notes')?.value || '',
      at:responseClock()&&attempt.deadline!=null?Math.min(Date.now()+offset,attempt.deadline):Date.now()+offset,audioTime:audioAttempt===questionKey()?audio?.currentTime||0:0,audioFinished:audioAttempt===questionKey()&&audioFinished};
    const saved=storage.put(draftKey(),JSON.stringify(value));
    const status=document.getElementById('save-status');
    if(status && !saveConflict) status.textContent=saved?'Saved on this device · syncing…':'Device saving unavailable · syncing to your account…';
  }
  function draft() { try { return JSON.parse(storage.get(draftKey())||'null'); } catch(_) { return null; } }
  const integritySending=new Set();
  const integrityQueues=new Map();
  const integrityKey=id=>'ipt-mock-interruptions:'+username+':'+id;
  function pendingIntegrity(id=attempt?.id) {
    const key=integrityKey(id);
    if(integrityQueues.has(key))return integrityQueues.get(key);
    try { const value=JSON.parse(storage.get(key)||'[]'); return Array.isArray(value) ? value : []; } catch(_) { return []; }
  }
  function recordInterruption(event) {
    if(attempt?.kind!=='mock' || attempt.status!=='active')return;
    attempt.integrity ||= {protected:true,events:[]};
    if(attempt.integrity.events.length<200)attempt.integrity.events.push({...event,questionIndex:attempt.index});
    const key=integrityKey(attempt.id), pending=[...pendingIntegrity(),event].slice(0,200);
    integrityQueues.set(key,pending);storage.put(key,JSON.stringify(pending));
    flushIntegrity();
  }
  async function flushIntegrity() {
    if(attempt?.kind!=='mock' || !username)return;
    const id=attempt.id, user=username, key=integrityKey(id), pending=pendingIntegrity(id);
    if(!pending.length || integritySending.has(key))return;
    integritySending.add(key);
    let again=false;
    try {
      const sent=pending.slice(0,20), result=await api('/attempts/'+id+'/integrity',{events:sent},true);
      if(!Array.isArray(result?.events))throw Error('Interruption record not acknowledged.');
      if(username!==user)return;
      const ids=new Set(sent.map(event=>event.id)), remaining=pendingIntegrity(id).filter(event=>!ids.has(event.id));
      if(remaining.length){integrityQueues.set(key,remaining);storage.put(key,JSON.stringify(remaining));}
      else {integrityQueues.delete(key);storage.remove(key);}
      if(attempt?.id===id) {
        const events=new Map([...(attempt.integrity?.events || []),...result.events].map(event=>[event.id,event]));
        attempt.integrity={protected:true,events:[...events.values()].sort((a,b)=>a.at-b.at).slice(0,200)};
        const reportNode=root.querySelector?.('[data-integrity-report]');
        if(reportNode)reportNode.innerHTML=window.PortalExamMode?.reportHTML?.(attempt.integrity)||'';
      }
      again=remaining.length>0;
    } catch(_) { /* Keep the device queue and retry when the connection returns. */ }
    finally { integritySending.delete(key); }
    if(again)flushIntegrity();
  }
  function returnToPortal(section) {
    if (inPortal && typeof window.switchSection === 'function') return window.switchSection(section);
    if (window.parent !== window) window.parent.postMessage({ type: 'writing-lab-navigate', section }, location.origin);
    else location.href = '/#/' + (section === 'practice-hub' ? 'practice' : section);
  }
  function renderPracticeCards(){
    const target=document.getElementById('studio-question-list');if(!target)return;
    const rows=visiblePractice(view),matches=transcriptSearch?.(listeningRoute(view),studioSearch);target.innerHTML=studio?studio.rows({items:questionsFor(view),history:listeningHistory,bookmarks:bookmarks(),search:studioSearch,transcriptMatches:matches?.ids,passagePreviews:matches?.previews,filter:studioFilter}):'';
    const count=root.querySelector?.('.practice-library-count');if(count)count.textContent=rows.length+' questions';
  }
  async function hub(tab=view) {
    navigationSerial++;
    if(tab!==view){libraryPage=0;studioSearch='';studioFilter='all';practiceContext=null;
      try{practiceContext=JSON.parse(storage.get('ipt-listening-list:'+username+':'+tab)||'null');}catch{}
      if(practiceContext){studioSearch=practiceContext.search||'';studioFilter=practiceContext.filter==='bookmarked'?'all':practiceContext.filter||'all';libraryPage=practiceContext.page||0;}
    }
    requestedView=tab;
    if(tab !== 'history') historyKind=tab === 'mocks' ? 'mock' : tab;
    clearInterval(timer); clearTimeout(saveTimer); stopAudio();
    shell.classList.remove('exam-mode');
    setMockMode(false);
    attempt=null;emptyFeedback=null;view=tab;setRegionLabel(tab==='history'?historyKind:tab);
    if(practiceTypes.includes(tab))window.PortalQuestionNavigation?.update({library:true,context:practiceContext});
    const destination=historyKind==='mock'?'mock-tests':'practice-hub';
    const back='<button class="secondary" data-portal="'+destination+'">← '+(destination==='mock-tests'?'Mock Tests':'Practice')+'</button>';
    const auth=username?'':'<p class="auth-note">Sign in to your existing workspace account to practise.</p>';
    let content='';
    if(tab==='history') {
      content='<h2>'+(historyKind==='mock'?(mockModule==='listening'?'Listening mock attempts':'Writing mock attempts'):historyKind==='wfd'?'Dictation attempts':historyKind==='sst'?'Spoken text attempts':(report.labels[historyKind]||'Listening')+' attempts')+'</h2><p class="muted">Resume an attempt or review saved feedback.</p><div id="history-list" class="history-list"><p>Loading attempts…</p></div>';
    } else if(tab==='mocks') {
      content='<h2>'+(mockModule==='listening'?'Listening':'Writing')+' sectional mock</h2><p>Choose a paper in Mock Tests, or resume a saved attempt below.</p><button class="secondary" data-tab="history">Saved mock attempts</button>';
    } else {
      const dictation=tab==='wfd', questions=questionsFor(tab);
      libraryPage=Math.min(libraryPage,Math.max(0,Math.ceil(questions.length/12)-1));
      content='<div class="section-heading"><div><p class="eyebrow">Listening Practice</p><h2>'+(studio?'Choose a question':(tab==='wfd'?'Write From Dictation':report.labels[tab])||'Listening practice')+'</h2><p class="muted">'+(dictation?'Listen to a sentence and type exactly what you hear.':tab==='sst'?'Listen to a short lecture and write a summary of 50–70 words.':studio?.help[tab]||'Listen and answer the question.')+'</p></div><button class="secondary" data-tab="history">My attempts</button></div>'+auth
        +'<div class="cards">'+questions.slice(libraryPage*12,libraryPage*12+12).map((q,i)=>'<article class="card">'+(q.prediction?'<p class="eyebrow">Prediction</p>':'')+'<h2>Question '+(libraryPage*12+i+1)+'</h2><div class="card-footer"><span class="meta">'+q.minutes+' minutes</span><button class="primary" data-start="'+esc(q.id)+'">Practise →</button></div></article>').join('')+'</div><nav class="exam-footer" aria-label="Question pages"><button class="secondary" data-library-page="'+(libraryPage-1)+'" '+(libraryPage===0?'disabled':'')+'>Back</button><span>'+ (libraryPage+1)+' / '+Math.max(1,Math.ceil(questions.length/12))+'</span><button class="secondary" data-library-page="'+(libraryPage+1)+'" '+((libraryPage+1)*12>=questions.length?'disabled':'')+'>Next</button></nav>';
    }
    root.innerHTML=(studio&&practiceTypes.includes(tab)?studioWrap('<div class="studio-library">'+content+(['hcs','hiw'].includes(tab)?'<p class="studio-legacy"><button class="secondary" data-portal="listening-'+tab+'-bank">Question source: Earlier '+tab.toUpperCase()+' bank</button></p>':'')+'</div>',tab,false,true):'<div class="hub"><div class="section-heading">'+back+'</div>'+content+'</div>');
    setListeningStyle(practiceTypes.includes(tab)||(tab==='history'&&practiceTypes.includes(historyKind)));bindStudioLibrary();
    if(practiceTypes.includes(tab)&&studio){
      const library=root.querySelector?.('.studio-library');
      if(library){library.innerHTML=window.PracticeStudio.questionLibrary({skill:'Listening',task:listeningRoute(tab),title:report.labels[tab],total:visiblePractice(tab).length,searchId:'studio-search',searchPlaceholder:tab==='wfd'?'Transcript or #number':'Title, prompt, transcript or #number',search:studioSearch,filterId:'studio-filter',filter:studioFilter,filters:[['all','All questions'],['new','Not attempted'],['draft','In progress'],['done','Completed']],rowsId:'studio-question-list',options:'<label class="practice-library-timer"><input type="checkbox" id="listeningTimed" role="switch" aria-describedby="listening-timed-help" '+(listeningTimed?'checked':'')+'> Timed</label><span id="listening-timed-help" class="sr-only">When on, the question starts automatically. When off, choose Start question. The response is timed in both modes.</span>',extras:'<details><summary>Saved responses &amp; practice help</summary><p>'+esc(studio.help[tab])+'</p><button type="button" class="secondary" data-tab="history">Saved responses</button>'+(['hcs','hiw'].includes(tab)?'<button type="button" class="secondary" data-portal="listening-'+tab+'-bank">Earlier question bank</button>':'')+'</details>'});renderPracticeCards();bindStudioLibrary();
        const selected=[...(root.querySelectorAll?.('[data-question-key]:not([hidden])')||[])].find(row=>row.dataset.questionKey===practiceContext?.selectedId);
        const action={feedback:'[data-listening-feedback]',resume:'[data-listening-attempt]',open:'[data-listening-open]'}[practiceContext?.selectedAction];
        const focus=(action&&selected?.querySelector(action))||selected?.querySelector('[data-listening-open]')||(practiceContext?.selectedId?document.getElementById('studio-search'):null);
        focus?.focus({preventScroll:true});
        root.scrollTop=practiceContext?.scrollTop||0;
        const rows=document.getElementById('studio-question-list');if(rows)rows.scrollTop=practiceContext?.libraryScrollTop||0;
      }
    }
    if(tab==='history') {
      historyLoaded=false;
      const target=document.getElementById('history-list');
      if(!username) { target.innerHTML=auth; return; }
      try {
        const all=await api('/attempts');listeningHistory=all;
        if(!target.isConnected) return;
        const history=all.filter(a=>a.kind===historyKind && (historyKind!=='mock'||(a.module||'writing')===mockModule));
        target.innerHTML=history.length?history.map(a=>'<article class="history-row"><div><b>'+esc(isPractice(a)?questionTitle(a.kind,a.testId,a.title)||'Saved question':a.title)+'</b><p class="muted">'+(isPractice(a)?practiceModeLabel(a):new Date(a.startedAt).toLocaleString()+' · '+(a.mode==='exam'?'Exam-style':''))+' · '+(a.status==='submitted'?(a.sectionRelease?coverage(a)+(Number.isFinite(a.score90)?' · '+a.score90+'/90':''):a.writingV12Pending?'Preparing Writing score':a.writingV12?esc(mockHistoryScore(a))+'/90':a.total==null?(a.kind==='sst'?(a.assessmentStatus==='unavailable'?'Practice feedback ready':'Awaiting feedback'):'Submitted · feedback pending'):practiceHistoryScore(a)):'In progress · '+a.completed+'/'+a.questions+' submitted')+'</p></div><button class="secondary" '+(isPractice(a)&&a.status==='submitted'?'data-listening-feedback="'+esc(a.id)+'" data-listening-question="'+esc(a.testId)+'"':'data-resume="'+esc(a.id)+'"')+'>'+(a.status==='submitted'?'View feedback':'Resume draft')+'</button></article>').join(''):'<p class="empty">Your attempts will appear here after you start.</p>';
        if(window.MockReportUI&&historyKind==='mock'&&history.length)target.innerHTML='<div class="ipr-history-grid">'+history.map(a=>window.MockReportUI.historyCard({title:a.title,at:a.startedAt,status:a.sectionRelease?'Completed':awaitingRelease(a)?'Assessing':a.writingVersion==='1.3'&&a.writingV12Fallback&&a.status==='submitted'?'Score unavailable':a.writingV12Pending?'Assessing':a.status==='submitted'?'Completed':'In progress',score:mockHistoryScore(a),detail:a.sectionRelease?coverage(a):a.status==='submitted'?a.questions+' questions':a.completed+'/'+a.questions+' submitted',actions:'<button class="secondary" data-resume="'+esc(a.id)+'">'+(a.status==='submitted'?'Score report':'Continue')+'</button>'+(a.status==='submitted'?'<button class="secondary" data-resume="'+esc(a.id)+'" data-mock-target="lab-'+esc(a.id)+'" data-mock-open="answers">Answers</button>':'')})).join('')+'</div>';
      } catch(e) { if(target.isConnected) target.innerHTML='<p class="error">'+esc(e.message)+'</p><button class="secondary" data-tab="history">Retry</button>'; }
    }
  }
  function confirmAction(title,text,button,cancel='Keep writing') {
    const dialog=document.getElementById('confirm-dialog');
    document.getElementById('confirm-title').textContent=title;
    document.getElementById('confirm-text').textContent=text;
    document.getElementById('confirm-ok').textContent=button;
    document.getElementById('confirm-cancel').textContent=cancel;
    dialog.showModal();
    return new Promise(resolve=>{
      let accepted=false;
      document.getElementById('confirm-ok').onclick=()=>{accepted=true;dialog.close();};
      document.getElementById('confirm-cancel').onclick=()=>dialog.close();
      dialog.onclose=()=>resolve(accepted);
    });
  }
  function openIntegratedListening(testId) {
    if(!(catalog?.listeningMocks||[]).some(m=>m.id===testId&&m.format==='listening-skill-20261113.1'))return false;
    if(window.switchSection)window.switchSection('listening-run',{labRequest:{testId}});
    else location.assign('/index#/listening-mocks');
    return true;
  }
  let cleanupPreparation = null;
  function closePreparation() {
    cleanupPreparation?.();
    cleanupPreparation = null;
  }
  function preparePaper(mock, serial, begin) {
    clearInterval(timer);
    clearTimeout(saveTimer);
    stopAudio();
    shell.classList.remove('exam-mode');
    attempt = null;
    const listening = mock.id.startsWith('listening-mock-');
    const current = () => serial === navigationSerial && workspaceVisible;
    cleanupPreparation = window.IPTPrep.mount(root, {
      title:mock.title, mic:false, intro:false, audio:mock.tasks.some(audioQuestion),
      volume, onVolume:setVolume,
      sections:[{
        name:listening ? 'Listening' : 'Writing',
        items:Object.fromEntries(mock.tasks.map(task=>[task.label,task.count])),
        seconds:mock.minutes * 60
      }],
      timing:'Watch the question timer. Tasks with a shared timer use the remaining group time.',
      controls:'Fullscreen is required. Next locks your answer. Use Pause mock to save your position before leaving.',
      onStart:()=>current() && begin(),
      onCancel:()=>{
        if(!current())return;
        closePreparation();
        returnToPortal(listening?'listening-mocks':'writing-mocks');
      }
    });
  }
  async function start(testId, button, serial=++navigationSerial,practiceSet,fromSetCatalogue=false,prepared=false) {
    if(!username) { notify('Sign in from your workspace first. Your existing account works here.'); return; }
    if(openIntegratedListening(testId))return;
    const mock=practiceSet?{minutes:practiceSet.count*2}:[...catalog.mocks,...(catalog.listeningMocks||[])].find(m=>m.id===testId);
    const goBack=()=>{if(fromSetCatalogue&&serial===navigationSerial&&workspaceVisible)window.switchSection?.('practice-sets',{history:'replace'});};
    if(mock && !practiceSet && !prepared && window.IPTPrep?.mount && mock.tasks?.length) {
      return preparePaper(mock,serial,()=>start(testId,button,serial,null,false,true));
    }
    if(mock && !prepared && !await confirmAction(practiceSet?'Begin your practice set?':'Ready to begin?','Allow '+mock.minutes+' minutes. The timer continues if you leave. '+(practiceSet?'Next locks each answer and moves you forward. You cannot return to an earlier question.':'During the mock, Next locks each answer and you cannot return to an earlier question.'),practiceSet?'Begin practice set':'Begin '+mock.minutes+'-minute mock',practiceSet?'Cancel':undefined)) {goBack();return;}
    if (serial!==navigationSerial || !workspaceVisible) return;
    button.disabled=true;
    try {
      if(mock && window.PortalExamMode?.prepare && !await window.PortalExamMode.prepare('writing',portalShell || root,{immediate:prepared})) {button.disabled=false;goBack();return;}
      if(serial!==navigationSerial || !workspaceVisible)return;
      const started=await api('/attempts',{id:crypto.randomUUID(),...(practiceSet?{practiceSet:{type:practiceSet.type,count:practiceSet.count,...(practiceSet.setId?{setId:practiceSet.setId}:{})}}:{testId}),...(!mock?{...practiceSettings(),...(studio?{responseClock:true}:{})}:{})});
      if (serial!==navigationSerial || !workspaceVisible) return;
      closePreparation();
      setAttempt(started);
      if(started.practiceSet)window.PortalQuestionNavigation?.rememberPracticeSet?.(started.id);
      showAttempt();
    } catch(e) { if(serial===navigationSerial && workspaceVisible) {setMockMode(false);notify(e.message);button.disabled=false;} }
  }
  async function resume(id,button,serial=++navigationSerial) {
    button.disabled=true;
    try {
      const value=await api('/attempts/'+id);
      if(serial!==navigationSerial || !workspaceVisible) return;
      setAttempt(value);
      const local=draft();
      if((attempt.status==='active'||readyHiw()) && local?.index===attempt.index && (attempt.deadline==null||local.at<attempt.deadline||(responseClock()&&local.at===attempt.deadline)) && local.revision>=attempt.revisions[attempt.index]) {
        attempt.answers[attempt.index]=local.text; attempt.revisions[attempt.index]=local.revision; attempt.notes=local.notes||'';
      }else if(responseClock()&&attempt.status==='ready'&&local?.index===attempt.index)attempt.notes=local.notes||'';
      historyKind=attempt.kind;
      showAttempt();
      flushIntegrity();
      if(attempt?.status==='active'&&!attempt.pause&&(!responseClock()||beforeDeadline())) saveAnswer(false);
    } catch(e) { if(serial===navigationSerial && workspaceVisible) {notify(e.message);button.disabled=false;} }
  }
  async function openFeedback(id,testId,button,serial=++navigationSerial,type=view) {
    const ownerToken=token();
    const current=()=>serial===navigationSerial&&ownerToken===token()&&workspaceVisible;
    button.disabled=true;
    try {
      if(attempt?.status==='active') {
        writeDraft();stopAudio();await saveAnswer(false);await saving;
        if(saveConflict)throw Error('Resolve the saved-answer conflict before opening feedback.');
      }
      if(!current())return;
      const value=await api('/attempts/'+encodeURIComponent(id)+'?feedback=1');
      if(!current())return;
      if(value.id!==id||value.status!=='submitted'||!isPractice(value)||
        (practiceTypes.includes(type)&&value.kind!==type)||(testId&&String(value.testId)!==String(testId)))
        throw Error('This saved response does not match the selected question.');
      if(practiceContext?.type===value.kind)practiceContext.selectedId=value.testId;
      stopAudio();clearTimeout(saveTimer);view=value.kind;historyKind=value.kind;setAttempt(value);renderResults();
    }catch(error){if(current())notify(error.message);}
    finally{if(button.isConnected!==false)button.disabled=false;}
  }
  function showEmptyFeedback(type,testId) {
    if(!practiceTypes.includes(type)||!questionsFor(type).some(q=>q.id===testId))return hub(type);
    clearInterval(timer);clearTimeout(saveTimer);stopAudio();setMockMode(false);shell.classList.remove('exam-mode');
    attempt=null;emptyFeedback={type,testId};view=type;historyKind=type;setRegionLabel(type,true);setListeningStyle(true);
    const q=questionsFor(type).find(row=>row.id===testId), heading=window.PracticeStudio.feedbackHeading({task:report.labels[type],number:bankNumber(type,testId),title:type==='wfd'?'':q.title});
    const prompt=type==='wfd'?'Listen to the recording and write exactly what you hear.':q.prompt||listeningTasks?.tasks?.[type]?.prompt||report.labels[type];
    root.innerHTML=studioWrap(practiceNavigation()+heading+window.PracticeStudio.feedbackQuestion('<p>'+esc(prompt)+'</p>')
      +'<p class="listening-empty-feedback" role="status">No submitted response yet.</p>',type);
    window.PracticeStudio.pinNavigation(root,'nav[aria-label="Practice questions"]');
    window.PortalQuestionNavigation?.update({question:testId,feedback:true,context:practiceContext});
    window.PracticeStudio.focusQuestion(root);
  }
  // Keep only the immediate practice comparison, in memory for this session.
  let previousPractice = null;
  function coaching(q,i) {
    if(attempt.status!=='submitted' || (attempt.kind==='mock' && attempt.module==='listening') ||
       !['swt','essay','sst','wfd'].includes(q.type)) return '';
    const r=attempt.results[i], answer=attempt.answers[i]||'';
    const labels={strength:'Keep doing this',issue:'Correction',development:'Develop this idea',optional:'Optional refinement'};
    const cards=Array.isArray(r?.coachCards) && !report.needsReview(r,q) ? r.coachCards : [];
    const notes=cards.filter(c=>c && Object.hasOwn(labels,c.kind) && typeof c.why==='string' && c.why.trim()
      && (!c.quote || answer.includes(c.quote))).map(c=>{
      const line=(label,value)=>typeof value==='string' && value.trim()?'<p><b>'+label+'</b> '+esc(value)+'</p>':'';
      return '<section class="lab-coach-note"><h4>'+labels[c.kind]+'</h4>'+
        (c.quote?'<blockquote>'+esc(c.quote)+'</blockquote>':'')+line('Source',c.source)+
        '<p>'+esc(c.why)+'</p>'+line('Suggested change',c.revision)+line('Try this',c.drill)+'</section>';
    }).join('');
    const prior=previousPractice;
    const comparison=notes && prior && prior.user===username && prior.next===attempt.id && prior.testId===attempt.testId &&
      attempt.kind===q.type && i===0 ? '<details open><summary>Compare your attempts</summary>'+
      '<h4>Previous response</h4><div class="response">'+esc(prior.answer)+'</div>'+
      '<h4>Latest response</h4><div class="response">'+esc(answer)+'</div></details>' : '';
    if(!notes&&!comparison)return '';
    return '<section class="lab-coach">'+comparison+(notes?'<h3>Coaching for your response</h3>'+notes+
      '<details><summary>Practise a rewrite</summary><p>Check a new version without changing your saved result. Drafts are not saved to history.</p>'+
      '<div class="response">'+esc(answer)+'</div><label>Your rewrite<textarea data-coach-draft="'+esc(attempt.id)+'-'+i+'" rows="5" autocomplete="off">'+esc(answer)+'</textarea></label>'+
      '<button type="button" class="secondary" data-check-draft="'+i+'">Check my rewrite</button><div role="status" data-draft-feedback></div></details>':'')+'</section>';
  }
  async function checkDraft(button) {
    const id=attempt?.id, index=Number(button.dataset.checkDraft);
    const box=button.closest('details'), editor=box.querySelector('textarea');
    const draft=editor.value, status=box.querySelector('[data-draft-feedback]');
    if(!draft.trim() || draft.trim()===(attempt.answers[index]||'').trim()){
      status.textContent='Edit your answer before checking it.';return;
    }
    status.textContent='Checking the revised response…';
    button.disabled=true;
    try {
      const result=await api('/attempts/'+encodeURIComponent(id)+'/rewrite/'+index,{draft});
      if(attempt?.id!==id || !button.isConnected)return;
      if(editor.value!==draft){status.textContent='Your text changed. Check the latest version.';return;}
      const change=result.changes.map(x=>x.trait+' '+x.from+' → '+x.to);
      const tips=result.cards.flatMap(c=>[c.quote?'“'+c.quote+'”':'',c.why,c.revision,c.drill]).filter(Boolean);
      status.textContent=['Original '+result.before+'/'+result.maximum+' · Practice rewrite '+result.after+'/'+result.maximum,
        ...change,...tips].join('\n');
      editor.oninput=()=>{status.textContent='';};
    } catch(error) {status.textContent=error.message;}
    finally {button.disabled=false;}
  }
  function withCoaching(html,q,i) {
    const notes=coaching(q,i);
    return notes ? html.replace(/<\/article>\s*$/,()=>notes+'</article>') : html;
  }
  async function reattempt(testId,button,serial=++navigationSerial) {
    if(!username || !testId) return;
    if(openIntegratedListening(testId))return;
    if(attempt?.kind==='mock')return;
    button.disabled=true;
    try {
      writeDraft();stopAudio();await saveAnswer(false);await saving;if(saveConflict||serial!==navigationSerial||!workspaceVisible){button.disabled=false;return;}
      const prior=attempt?.status==='submitted' && attempt.testId===testId && attempt.questions.length===1
        ? {user:username,testId,answer:attempt.answers[0]||''} : null;
      // A new UUID keeps the completed attempt and its feedback in My attempts.
      const value=await api('/attempts',{id:crypto.randomUUID(),testId,...(studio?{...practiceSettings(),responseClock:true}:{})});
      if(serial!==navigationSerial || !workspaceVisible) return;
      previousPractice=prior ? {...prior,next:value.id} : null;
      setAttempt(value);
      showAttempt();
    } catch(e) { if(serial===navigationSerial && workspaceVisible) {notify(e.message);button.disabled=false;} }
  }
  function questionPosition() {
    const questions=catalog&&attempt.kind!=='mock'?practiceQueue(attempt.kind):null;
    const index=questions?questions.findIndex(q=>q.id===attempt.testId):attempt.index;
    return index<0?'':'Question '+(index+1)+' of '+(questions?questions.length:attempt.questions.length);
  }
  function showAttempt() {
    clearInterval(timer); clearTimeout(saveTimer); hiwPromptKey='';
    if(attempt.status==='submitted') { stopAudio(); storage.remove(draftKey()); renderResults(); return; }
    if(attempt.pause){stopAudio();setMockMode(false);root.innerHTML='<section class="exam"><h2>'+esc(attempt.title)+' · Paused</h2><p>Question '+(attempt.index+1)+' of '+attempt.questions.length+' · '+clock(Math.ceil(attempt.pause.remainingMs/1000))+' remains. Your answer and audio position are saved.</p><p id="notice" role="status"></p><button type="button" class="primary" data-mock-unpause>Continue mock</button></section>';return;}
    shell.classList.add('exam-mode');
    const q=attempt.questions[attempt.index], sst=q.type==='sst', listening=audioQuestion(q),objective=!!listeningTasks?.isObjective(q);
    const listeningWorkspace=listening&&(attempt.kind!=='mock'||attempt.module==='listening');
    setListeningStyle(listeningWorkspace);
    setRegionLabel(attempt.kind);
    const instruction=q.prompt || (q.type==='wfd'?'Listen and type the sentence.' :sst?'Listen and write a summary of 50–70 words.':q.type==='swt'?'Summarise the passage in one sentence of 5–75 words.':'Write an essay of 200–300 words.');
    const label=isPractice(attempt)?[report.labels[q.type],questionTitle(q.type,attempt.testId,q.title)].filter(Boolean).join(' · '):report.labels[q.type];
    const volumeLabel=isPractice(attempt)?report.labels[q.type]+' audio volume':'Mock volume';
    const initialClock=responseClock()&&attempt.status==='ready'?'Starts after audio':practiceModeLabel(attempt)==='Untimed practice'&&!responseClock()?'Untimed':q.minutes+':00';
    const progress=attempt.kind==='mock'?' style="--exam-progress:'+((attempt.index+1)*100/attempt.questions.length)+'%"':'';
    const questionHTML='<section class="exam'+(attempt.kind==='hiw'?' listening-hiw-exam':'')+'"'+progress+'><header class="exam-header"><div><strong>IPT Brisbane · '+(attempt.practiceSet?(attempt.practiceSet.setId?esc(attempt.title):'Random practice set'):attempt.kind==='mock'?esc(attempt.title || (attempt.module==='listening'?'Listening sectional mock':'Writing sectional mock')):'Listening practice')+'</strong><small>'+esc(username)+'</small><label class="mock-volume">Volume <input id="audio-volume" type="range" min="0" max="1" step="0.05" value="'+volume+'" aria-label="'+esc(volumeLabel)+'"></label></div><div class="timer-wrap"><span>'+(responseClock()?'RESPONSE TIME REMAINING':q.timeGroup==='listening'?'LISTENING TIME REMAINING':q.timeGroup?'DICTATION TIME REMAINING':'QUESTION TIME REMAINING')+'</span><strong id="timer">'+initialClock+'</strong></div></header><div class="exam-strip"><b>'+esc(label)+'</b><span>'+questionPosition()+'</span></div><div class="exam-main exam-main-'+esc(q.type)+'"><p class="instruction">'+instruction+'</p>'+
      (listening?'<div class="audio-panel"><h2>Audio recording</h2><div class="audio-meta"><span id="audio-status" role="status">Preparing audio…</span><span id="audio-time">0:00</span></div><progress id="audio-progress" value="0" max="100" aria-label="Recording progress"></progress><button id="audio-start" class="primary" disabled>'+(attempt.status==='ready'?'Play':'Play')+'</button> '+(canSkipAudio()&&!skippedAudio()?'<button type="button" id="audio-skip">Skip audio</button> ':'')+(supportedPractice()?'<button type="button" id="audio-replay">↻ Replay</button>':'')+'</div><details class="studio-notes"><summary>Notes</summary><label class="answer-label" for="notes">Notes</label><textarea id="notes" '+(attempt.status==='ready'?'disabled':'')+' class="notes-area" spellcheck="false" placeholder="Take notes while you listen…">'+esc(attempt.notes)+'</textarea></details>':'<div class="passage">'+esc(q.text)+'</div>')+
      ((q.type==='sst'||q.type==='wfd') && attempt.kind===q.type ? window.PracticeStudio?.writingTargets?.(q.type) || '' : '')+
      (studio&&listening&&supportedPractice()?'<details class="studio-help"><summary>How to answer</summary><p>'+esc(studio.help[q.type])+'</p></details>':'')+(objective?listeningTasks.render(q,attempt.answers[attempt.index]):'')+'<label class="answer-label" for="answer" '+(objective?'hidden':'')+'>Your response</label><textarea id="answer" '+(objective?'hidden':'')+' spellcheck="false" autocorrect="off" autocapitalize="off" autocomplete="off" '+(attempt.status==='ready'?'disabled':'')+'>'+esc(attempt.answers[attempt.index])+'</textarea><div class="editor-tools" '+(objective?'hidden':'')+'><div class="clipboard"><button data-edit="cut">Cut</button><button data-edit="copy">Copy</button><button data-edit="paste">Paste</button></div><span>Words: <b id="word-count">'+count(attempt.answers[attempt.index])+'</b></span></div><p id="save-status" class="save-status">'+(attempt.status==='ready'?'Ready to begin':'Your current answer is saved on this device')+'</p></div><footer class="exam-footer">'+(attempt.kind==='mock'?'<button type="button" data-mock-pause>Pause mock</button> ':'')+'<button id="next" class="primary" '+(attempt.status==='ready'?'disabled':'')+'>'+(attempt.kind!=='mock'?'Check answer':attempt.index===attempt.questions.length-1?'Finish test':'Submit & next')+'</button></footer></section>';
    root.innerHTML=studio&&listeningWorkspace?studioWrap((attempt.kind==='mock'?'':practiceNavigation())+questionHTML+practiceHistory(),q.type,attempt.kind==='mock'):(attempt.kind==='mock'?'':practiceNavigation())+questionHTML+practiceHistory();
    if(studio&&listeningWorkspace){bindStudioLibrary();const strip=root.querySelector?.('.exam-strip');if(strip&&attempt.kind!=='mock')strip.insertAdjacentHTML('beforeend','<button type="button" class="studio-bookmark" data-listening-bookmark="'+esc(q.id)+'" aria-label="Bookmark question" aria-pressed="'+bookmarks().includes(q.id)+'">'+(bookmarks().includes(q.id)?'★':'☆')+'</button>');}
    const bookmark=root.querySelector?.('[data-listening-bookmark]'),bookmarkRoute=listeningRoute(q.type);
    if(bookmark&&bookmarkRoute&&window.PracticeLibraryActions){
      bookmark.disabled=true;
      window.PracticeLibraryActions.loadListeningBookmarks(bookmarkRoute,username).then(ids=>{
        if(bookmark.isConnected){
          const selected=ids.includes(q.id);
          bookmark.textContent=selected?'★':'☆';bookmark.setAttribute('aria-pressed',String(selected));
        }
      }).finally(()=>{bookmark.disabled=false;});
    }
    document.getElementById('answer').addEventListener('input',onInput);
    if(objective)listeningTasks.bind(root,q,document.getElementById('answer'),onInput,()=>(attempt?.status==='active'||editingHiwPrompt())&&!moving&&!saveConflict&&!document.getElementById('answer').readOnly&&beforeDeadline()&&!window.PortalExamMode?.isLocked?.('writing'));
    document.getElementById('notes')?.addEventListener('input',onInput);
    document.getElementById('audio-volume').oninput=e=>setVolume(e.target.value);
    document.getElementById('next').onclick=nextQuestion;
    setMockMode(attempt.kind==='mock');
    if(objective)listeningTasks.setEditable?.(root,attempt.status==='active');
    if(listening) setupAudio(q); else stopAudio();
    timer=setInterval(tick,500); tick();
    questionChanged();
  }
  function onInput() {
    if(!attempt || attempt.pause) return;
    if(responseClock()&&attempt.status==='ready'&&!editingHiwPrompt()){writeDraft();return;}
    if(attempt.status!=='active'&&!editingHiwPrompt())return;
    if(responseClock()&&!beforeDeadline()){
      document.getElementById('answer').value=attempt.answers[attempt.index];tick();return;
    }
    attempt.answers[attempt.index]=document.getElementById('answer').value;
    attempt.notes=document.getElementById('notes')?.value || '';
    attempt.revisions[attempt.index]++;
    document.getElementById('word-count').textContent=count(document.getElementById('answer').value);
    writeDraft(); clearTimeout(saveTimer); saveTimer=setTimeout(()=>saveAnswer(false),650);
  }
  function saveAnswer(next) {
    if(!attempt || (attempt.status!=='active'&&(next||!editingHiwPrompt())) || attempt.pause || saveConflict) return Promise.resolve();
    const id=attempt.id,index=attempt.index,editor=document.getElementById('answer'),saveUser=username,saveToken=token();
    if(!editor) return Promise.resolve();
    const body={index,text:editor.value,revision:++attempt.revisions[index],next,notes:document.getElementById('notes')?.value || '',
      ...(audioAttempt===questionKey()?{playback:{position:audio?.currentTime||0,finished:audioFinished&&!skippedAudio(),plays:attempt.playback?.[index]?.plays||0}}:{})};
    writeDraft();
    const task=saving.catch(()=>{}).then(async()=>{
      if(token()!==saveToken||username!==saveUser)return;
      if(saveConflict && attempt?.id===id) return;
      const value=await api('/attempts/'+id+'/answer',body);
      if(attempt?.id!==id||username!==saveUser||token()!==saveToken) return;
      if(value.index!==index || value.status==='submitted') {
        setAttempt(value); moving=false; showAttempt();
        if(value.status==='submitted'&&typeof window!=='undefined'&&typeof window.CustomEvent==='function')window.dispatchEvent(new window.CustomEvent('pte:attempt-completed',{detail:{engine:'writing-lab',testId:value.testId}}));
        return;
      }
      offset=value.serverNow-Date.now();
      if(value.revisions[index]!==body.revision || value.answers[index]!==body.text) {
        saveConflict=true; moving=false;listeningTasks?.setEditable?.(root,false);
        const status=document.getElementById('save-status');
        if(status) status.innerHTML='Another tab updated this answer. Your draft is kept on this device. <button class="secondary" id="keep-draft">Save my current draft</button>';
        const button=document.getElementById('next');if(button)button.disabled=true;
        document.getElementById('keep-draft')?.addEventListener('click',()=>{
          attempt.revisions[index]=Math.max(attempt.revisions[index],value.revisions[index]);saveConflict=false;
          document.getElementById('answer').readOnly=false;listeningTasks?.setEditable?.(root,true);if(button)button.disabled=attempt.status==='ready';saveAnswer(false);
        });
        return;
      }
      if(body.revision>=attempt.revisions[index]) {
        const status=document.getElementById('save-status');
        if(status) status.textContent='Saved to your account';
      }
    });
    saving=task;
    return task.catch(e=>{
      if(attempt?.id!==id||username!==saveUser||token()!==saveToken)return;
      const status=document.getElementById('save-status');
      if(status) status.textContent='Connection issue · answer kept on this device. Reconnecting…';
      if(next) throw e;
    });
  }
  async function nextQuestion({automatic=false}={}) {
    if(moving || saveConflict || !attempt || attempt.status!=='active'||attempt.pause) return;
    const originalId=attempt.id, originalIndex=attempt.index,ownerToken=token();
    const expired=responseClock()&&!beforeDeadline();
    const text=document.getElementById('answer').value;
    const currentQuestion=attempt.questions[attempt.index],parsed=listeningTasks?.isObjective(currentQuestion)?listeningTasks.parse(text):null;
    const unanswered=parsed?!parsed.some(value=>typeof value==='string'?value.trim():Number.isInteger(value)):!text.trim();
    if(unanswered&&attempt.kind!=='mock'&&!expired&&!automatic){
      if(document.getElementById('confirm-dialog')?.open||!await confirmAction('Submit without an answer?','Your saved response will be submitted as unanswered.','Submit unanswered'))return;
    }
    // The timer may have advanced the question while the dialog was open.
    if(moving||saveConflict||!attempt||attempt.pause||attempt.status!=='active'||attempt.id!==originalId||attempt.index!==originalIndex||token()!==ownerToken)return;
    moving=true;clearTimeout(saveTimer);if(responseClock())stopAudio();
    const button=document.getElementById('next'); button.disabled=true;
    document.getElementById('answer').readOnly=true;listeningTasks?.setEditable?.(root,false);
    try { await saveAnswer(true); }
    catch(e) {
      if(responseClock()&&!beforeDeadline()){
        expiryRetry=originalId;button.textContent='Retry submission';
        notify('Your response is still here. Retry submission when connected.');
      }else notify(e.message);
      moving=false;
    }
    finally {
      if(attempt?.id===originalId && attempt.index===originalIndex && attempt.status==='active') {
        moving=false;
        const expired=responseClock()&&!beforeDeadline();
        const editor=document.getElementById('answer');if(editor)editor.readOnly=expired;
        if(button.isConnected)button.disabled=saveConflict;listeningTasks?.setEditable?.(root,!saveConflict&&!expired);
      }
    }
  }
  async function pauseMock(button){
    if(moving||saveConflict||attempt?.kind!=='mock'||attempt.status!=='active'||attempt.pause)return;
    button.disabled=true;stopAudio();writeDraft();
    try{await saveAnswer(false);await saving;if(saveConflict)throw Error('Resolve the saved-answer conflict before pausing.');
      setAttempt(await api('/attempts/'+attempt.id+'/pause',{}));showAttempt();
    }catch(error){notify(error.message);button.disabled=false;}
  }
  async function unpauseMock(button){
    if(!attempt?.pause)return;button.disabled=true;
    try{if(window.PortalExamMode?.prepare&&!await window.PortalExamMode.prepare('writing',portalShell||root,{immediate:true})){button.disabled=false;return;}
      setAttempt(await api('/attempts/'+attempt.id+'/resume',{pauseId:attempt.pause.id}));showAttempt();
    }catch(error){notify(error.message);button.disabled=false;}
  }
  async function tick() {
    if(!attempt || attempt.status!=='active'||attempt.pause) return;
    if(attempt.deadline==null){const node=document.getElementById('timer');if(node)node.textContent='Untimed';return;}
    const remaining=Math.max(0,Math.ceil((attempt.deadline-Date.now()-offset)/1000));
    const timerNode=document.getElementById('timer');
    if(timerNode) { timerNode.textContent=clock(remaining); timerNode.parentElement.classList.toggle('warning',remaining<60); }
    if(remaining===0 && responseClock()) {
      if(moving||expiryRetry===attempt.id)return;
      document.getElementById('confirm-dialog')?.close();
      return nextQuestion({automatic:true});
    }
    if(remaining===0 && !expiryBusy) {
      stopAudio();
      expiryBusy=true; clearTimeout(saveTimer);
      const editor=document.getElementById('answer'); if(editor) editor.readOnly=true;
      const button=document.getElementById('next'); if(button) button.disabled=true;
      document.getElementById('confirm-dialog').close();
      try {
        const id=attempt.id; await saving.catch(()=>{});
        const value=await api('/attempts/'+id);
        if(attempt?.id===id) { setAttempt(value); moving=false; showAttempt(); notify('Time expired. Your last saved answer was submitted.'); }
      } catch(_) { const status=document.getElementById('save-status'); if(status) status.textContent='Time expired. Reconnecting to retrieve your submitted answer…'; }
      finally { expiryBusy=false; }
    }
  }
  function setupAudio(q) {
    const id=attempt.id, index=attempt.index, key=questionKey();
    const canReplay=supportedPractice(),canPause=canReplay||(q.type==='sst' && attempt.kind!=='mock'&&attempt.mode!=='exam');
    const waitForResponse=responseClock(),manualStart=waitForResponse&&attempt.mode==='practice'&&!attempt.timedPractice;
    const savedDraft=draft(), local=savedDraft?.index===index?savedDraft:null;
    const saved=attempt.playback?.[index];
    if(audioAttempt!==key) {
      stopAudio();
      audio=new Audio(q.audioUrl); audio.volume=volume; audio.preload='auto'; audioAttempt=key; audioSaveAt=0;
      audioFinished=(!!saved?.finished && saved.position>0) || (!!local?.audioFinished && (waitForResponse||local.audioTime>0)) || skippedAudio();
    }
    const timedPractice=attempt.kind!=='mock'&&(attempt.mode==='exam'||waitForResponse&&attempt.timedPractice===true);
    const cueKey='ipt-listening-lead:'+username+':'+key;
    const cueRemaining=()=>{const savedCue=storage.get(cueKey);return savedCue===null?5:Math.max(0,Math.min(5,Number(savedCue)||0));};
    const player=audio, startButton=document.getElementById('audio-start'), status=document.getElementById('audio-status');
    const ownerToken=token();
    const current=()=>workspaceVisible && token()===ownerToken && attempt?.id===id && attempt.index===index && attempt.status!=='submitted' && audioAttempt===key && status.isConnected;
    // Reopening the same question reuses its player. An old request must not
    // pause playback now owned by the new view; leaving still stops the audio.
    const stopStalePlayback=()=>{
      if(!workspaceVisible || document.hidden || audio!==player || audioAttempt!==key) player.pause();
    };
    const completeText=q.type==='wfd'?'Recording complete. Check your sentence.':q.type==='sst'?'Recording complete. Write your summary.':'Recording complete. Check your answer and select Next.';
    const skip=document.getElementById('audio-skip'),replay=document.getElementById('audio-replay');
    let prepared=false,starting=false,skipRequested=false,responseStart=null;
    let resumePosition=Math.max(local?.audioTime||0,saved?.position||0);
    let promptStarted=attempt.status==='active'||resumePosition>0||audioFinished;
    const waitingToStart=()=>manualStart&&!promptStarted;
    const skipSelected=()=>waitingToStart()&&storage.get(audioSkipKey(id))==='1';
    const showStartChoice=()=>{
      status.textContent=skipSelected()?'Audio will be skipped when you start. Select Skip audio again to restore playback.':'Select Start question when you are ready.';
      skip?.setAttribute?.('aria-pressed',String(skipSelected()));
    };
    function showResponseRetry(error){
      if(!current())return;
      status.textContent=error.message;startButton.textContent='Retry opening response';
      startButton.disabled=false;startButton.classList.remove('hidden');
    }
    function activateResponse(){
      if(attempt.status!=='ready')return Promise.resolve();
      if(responseStart)return responseStart;
      status.textContent='Opening your response…';
      responseStart=api('/attempts/'+id+'/begin',{}).then(value=>{
        if(!current())return;
        if(readyHiw()&&attempt.revisions[index]>value.revisions[index]) {
          value.answers[index]=attempt.answers[index];value.revisions[index]=attempt.revisions[index];value.notes=attempt.notes;
        }
        setAttempt(value);
        if(attempt.status!=='active'){player.pause();showAttempt();return;}
        document.getElementById('answer').disabled=false;document.getElementById('next').disabled=false;
        const notes=document.getElementById('notes');if(notes)notes.disabled=false;
        listeningTasks?.setEditable?.(root,true);if(waitForResponse)tick();
      }).finally(()=>{responseStart=null;});
      return responseStart;
    }
    async function finishPrompt(skipped=false){
      if(!current())return;
      audioFinished=true;startButton.disabled=true;startButton.classList.add('hidden');if(skip)skip.hidden=true;
      if(skipped){storage.remove(audioSkipKey(id));storage.put(audioSkipKey(id,true),'1');}
      writeDraft();
      try{await activateResponse();}
      catch(error){showResponseRetry(error);return;}
      if(!current())return;
      status.textContent=skipped?'Audio skipped. Answer when ready.':completeText;
      if(replay)replay.disabled=false;
      writeDraft();saveAnswer(false);
    }
    const restorePosition=()=>{
      if(current() && player.readyState>=1 && resumePosition && player.currentTime<resumePosition)
        player.currentTime=Math.min(resumePosition,player.duration||resumePosition);
    };
    const update=()=>{
      if(!current()) return;
      document.getElementById('audio-progress').value=player.duration?player.currentTime/player.duration*100:0;
      document.getElementById('audio-time').textContent=clock(player.currentTime)+' / '+clock(player.duration||0);
    };
    const play=async()=>{
      clearInterval(audioCountdown);
      if(!current() || audioFinished || document.hidden || window.PortalExamMode?.isLocked?.('writing') || starting) return;
      if(player.error) { resumePosition=Math.max(resumePosition,player.currentTime||0); player.load(); }
      if(attempt.status==='active' && attempt.deadline!=null && attempt.deadline<=Date.now()+offset) { tick(); return; }
      starting=true;
      promptStarted=true;if(skip){skip.disabled=false;skip.removeAttribute?.('aria-pressed');}
      startButton.disabled=true;
      status.textContent=player.readyState<3?'Loading recording…':'Starting recording…';
      let phase='playback';
      try {
        // Call play directly in the click handler, before a network await loses
        // Safari's user gesture. A blocked play must not start the SST timer.
        await player.play();
        if(skipRequested){player.pause();return;}
        if(!current() || document.hidden) { stopStalePlayback(); return; }
        if(attempt.status==='ready'&&!waitForResponse) {
          phase='attempt';
          await activateResponse();
          if(!current()) { stopStalePlayback(); return; }
        }
        if(skipRequested){player.pause();return;}
        if(!current()) { stopStalePlayback(); return; }
        if((attempt.deadline!=null&&attempt.deadline<=Date.now()+offset) || document.hidden) { player.pause(); tick(); return; }
        if(readyHiw()){
          hiwPromptKey=key;
          if(!saveConflict)listeningTasks?.setEditable?.(root,true);
        }
        const notes=document.getElementById('notes');if(notes)notes.disabled=false;
        if(replay)replay.disabled=false;
        status.textContent=audioFinished?completeText:'Playing…';
        attempt.playback ||= attempt.questions.map(()=>null);
        attempt.playback[index]={...(attempt.playback[index]||{}),plays:(attempt.playback[index]?.plays||0)+1};
        if(canPause && !audioFinished) { startButton.textContent='Pause recording'; startButton.classList.remove('hidden'); }
        else startButton.classList.add('hidden');
        writeDraft(); saveAnswer(false);
      } catch(e) {
        if(skipRequested)return;
        if(!current()) { stopStalePlayback(); return; }
        player.pause();
        startButton.disabled=false; startButton.classList.remove('hidden'); startButton.textContent='Play';
        if(phase==='attempt') status.textContent=e.message+' Press Play recording to retry.';
        else if(player.error) {startButton.textContent='Retry audio';status.textContent='Audio could not load. Check your connection and retry.';}
        else status.textContent='Press Play recording to allow audio and continue.';
      } finally { starting=false; if(canPause && current() && !audioFinished) startButton.disabled=false; }
    };
    player.ontimeupdate=()=>{
      if(!current()) return;
      update(); writeDraft();
      if(Date.now()-audioSaveAt>5000) { audioSaveAt=Date.now(); saveAnswer(false); }
    };
    const leadIn=()=>{
      if(!current()||document.hidden)return;
      const remaining=cueRemaining();if(!remaining)return play();
      leadStorageKey=cueKey;leadDeadline=Date.now()+remaining*1000;
      const updateCue=()=>{const left=Math.max(0,Math.ceil((leadDeadline-Date.now())/1000));status.textContent='Recording starts in '+left+'…';return left;};
      startButton.disabled=true;startButton.textContent='Preparing…';updateCue();clearInterval(audioCountdown);
      audioCountdown=setInterval(()=>{
        if(!current()||document.hidden){stopAudio();return;}
        if(updateCue()<=0){leadDeadline=0;storage.put(cueKey,'0');clearInterval(audioCountdown);play();}
      },200);
    };
    const needsLead=()=>timedPractice&&!audioFinished&&player.currentTime===0&&!saved?.plays;
    const ready=()=>{
      if(!current()||leadDeadline||responseStart) return;
      restorePosition();
      if(audioFinished) {
        if(waitForResponse&&attempt.status==='ready'&&!prepared){prepared=true;void finishPrompt(skippedAudio());return;}
        if(attempt.status==='ready')return;
        status.textContent=skippedAudio()?'Audio skipped. Answer when ready.':completeText;startButton.classList.add('hidden');if(skip)skip.hidden=true;update();return;
      }
      startButton.disabled=starting; status.textContent=player.paused?'Ready to play':'Playing…';
      startButton.textContent=manualStart&&!promptStarted?'Start question':attempt.status==='ready'?'Play':player.currentTime>0?'Continue recording':'Play';
      if(waitingToStart())showStartChoice();
      if(!player.paused) {
        if(canPause) { startButton.textContent='Pause recording'; startButton.classList.remove('hidden'); }
        else startButton.classList.add('hidden');
      }
      update();
      if(!prepared && !starting && player.paused && attempt.kind==='mock' && attempt.status==='active' && player.currentTime===0 && !document.hidden && workspaceVisible) {
        let remaining=3;
        status.textContent='Recording starts in '+remaining+'…';
        clearInterval(audioCountdown);
        audioCountdown=setInterval(()=>{
          if(!current() || document.hidden || !workspaceVisible || window.PortalExamMode?.isLocked?.('writing')) { clearInterval(audioCountdown); return; }
          if(--remaining<=0) { clearInterval(audioCountdown); play(); }
          else status.textContent='Recording starts in '+remaining+'…';
        },1000);
      }
      if(!prepared&&!starting&&player.paused&&needsLead())leadIn();
      prepared=true;
    };
    player.onloadedmetadata=()=>{restorePosition();update();};
    player.oncanplay=ready;
    if(audioFinished || player.readyState>=3) ready();
    else {
      // Preload is only a browser hint. Play must remain available so a user
      // gesture can start loading even when the browser has buffered nothing.
      startButton.disabled=false;
      status.textContent=manualStart&&!promptStarted?'Select Start question when you are ready.':'Press Play to load the recording.';
      if(waitingToStart()){startButton.textContent='Start question';showStartChoice();}
      if(waitForResponse&&needsLead()) {prepared=true;leadIn();}
    }
    player.onended=()=>{
      if(!current()||skipRequested)return;
      return finishPrompt();
    };
    player.onpause=()=>{
      if(!current() || audioFinished || player.ended) return;
      startButton.disabled=false; startButton.classList.remove('hidden'); startButton.textContent='Continue recording';
      status.textContent='Press Continue recording to resume from your saved position.';
    };
    player.onerror=()=>{
      if(!current()) return;
      clearInterval(audioCountdown);
      if(audioFinished) { status.textContent=completeText; startButton.classList.add('hidden'); return; }
      resumePosition=Math.max(resumePosition,player.currentTime||0);
      status.textContent='Audio could not load. Check your connection and retry.';
      startButton.textContent='Retry audio'; startButton.disabled=false; startButton.classList.remove('hidden');
    };
    document.getElementById('audio-volume').oninput=e=>setVolume(e.target.value);
    if(replay&&canReplay){replay.disabled=waitForResponse&&!promptStarted;replay.onclick=()=>{if(!current()||starting||responseStart)return;player.pause();player.currentTime=0;storage.remove(audioSkipKey(id,true));audioFinished=false;skipRequested=false;resumePosition=0;startButton.classList.remove('hidden');if(skip){skip.hidden=false;skip.disabled=false;}return play();};}
    if(skip)skip.onclick=async()=>{
      if(!current()||audioFinished||!canSkipAudio())return;
      if(waitingToStart()){
        if(skipSelected())storage.remove(audioSkipKey(id));
        else storage.put(audioSkipKey(id),'1');
        showStartChoice();
        return;
      }
      skipRequested=true;
      skip.disabled=true;clearInterval(audioCountdown);leadDeadline=0;storage.put(cueKey,'0');player.pause();
      return finishPrompt(true);
    };
    startButton.onclick=()=>{
      if(skipSelected()){promptStarted=true;skipRequested=true;return finishPrompt(true);}
      if(audioFinished&&attempt.status==='ready')return finishPrompt(skippedAudio());
      if(canPause && !player.paused && !starting && current() && !audioFinished) {
        player.pause(); writeDraft(); saveAnswer(false);
        return;
      }
      if(needsLead()&&cueRemaining()>0)return leadIn();
      return play();
    };
  }
  function practiceNavigation() {
    const type=emptyFeedback?.type||attempt?.kind, testId=emptyFeedback?.testId||attempt?.testId;
    if(!catalog||!practiceTypes.includes(type))return '';
    const questions=practiceQueue(type,testId),index=questions.findIndex(q=>q.id===testId);
    const draft=emptyFeedback&&listeningHistory.find(record=>record.testId===testId&&record.status!=='submitted');
    const resume=draft?'<button type="button" class="secondary" data-listening-attempt="'+esc(draft.id)+'" data-listening-question="'+esc(testId)+'">Resume draft</button>':'';
    const actions='<button type="button" class="secondary" data-practice-move="-1" '+(index<=0?'disabled':'')+'>Previous</button>'
      +'<button type="button" class="secondary" data-tab="'+esc(type)+'">Question list</button>'
      +'<button type="button" class="secondary" data-practice-move="1" '+(index<0||index>=questions.length-1?'disabled':'')+'>Next</button>'
      +'<button type="button" class="secondary" data-reattempt="'+esc(testId)+'">'+(emptyFeedback?'Practise':'Reattempt')+'</button>'+resume;
    return window.PracticeStudio.questionToolbar({title:report.labels[type],bankNumber:bankNumber(type,testId),
      position:index<0?'Choose a question from the list':'Question '+(index+1)+' of '+questions.length,
      mode:attempt?practiceModeLabel(attempt):'',status:attempt?.status==='submitted'?'Completed':emptyFeedback?'':'In progress',
      className:'listening-practice-dock',actions});
  }
  function practiceHistory() {
    if(!attempt||attempt.kind==='mock'||!practiceTypes.includes(attempt.kind))return '';
    const rows=studio?studio.recordsFor(listeningHistory,attempt.testId):listeningHistory.filter(a=>a.testId===attempt.testId).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt));
    const history=rows.map((a,i)=>({a,number:rows.length-i})).filter(({a})=>a.id!==attempt.id&&(attempt.status!=='submitted'||a.status==='submitted'));
    return window.PracticeStudio.attemptHistory(history.map(({a,number})=>({id:a.id,label:'Attempt '+number,mode:practiceModeLabel(a),status:a.status==='submitted'?(a.total==null?(a.kind==='sst'?(a.assessmentStatus==='unavailable'?'Practice feedback ready':'Awaiting feedback'):'Feedback pending'):practiceHistoryScore(a)):'In progress',actions:'<button type="button" class="secondary" data-listening-'+(a.status==='submitted'?'feedback':'attempt')+'="'+esc(a.id)+'" data-listening-question="'+esc(a.testId)+'">'+(a.status==='submitted'?'View feedback':'Resume draft')+'</button>'})),{label:attempt.status==='submitted'?'Other submissions':'Attempt history'});
  }
  async function movePractice(direction,button) {
    if(moving||saveConflict||(!attempt&&!emptyFeedback))return;
    const type=emptyFeedback?.type||attempt.kind, testId=emptyFeedback?.testId||attempt.testId, feedback=!!emptyFeedback||attempt.status==='submitted';
    const questions=practiceQueue(type,testId),index=questions.findIndex(q=>q.id===testId),target=questions[index+direction];
    if(index<0||!target)return;
    const serial=++navigationSerial,ownerToken=token();
    const current=()=>serial===navigationSerial&&ownerToken===token()&&workspaceVisible;
    moving=true;button.disabled=true;clearTimeout(saveTimer);
    try {
      if(!feedback){stopAudio();writeDraft();await saveAnswer(false);await saving;if(saveConflict)throw Error('Resolve the saved-answer conflict before changing questions.');}
      if(!current())return;
      // Next always opens a new attempt. Only Previous may restore a draft.
      if(feedback)stopAudio();
      let draft;
      if(direction<0){
        const history=await api('/attempts');
        if(!current())return;
        const records=studio?studio.recordsFor(history,target.id):history.filter(a=>a.testId===target.id).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt));
        draft=records.find(record=>record.status!=='submitted');
      }
      if(practiceContext?.type===type)practiceContext.selectedId=target.id;
      if(draft)await resume(draft.id,button,serial);
      else await start(target.id,button,serial);
    }catch(e){if(current())notify(e.message);}finally{moving=false;if(button.isConnected)button.disabled=false;}
  }
  const retryableSwt = index => attempt?.questions[index]?.type==='swt'
    && (attempt.results[index]?.score_provisional===true || attempt.results[index]?.needs_semantic_review===true);
  const retryableAssessment = index => retryableSwt(index) || (attempt?.kind==='mock' && report.needsReview(attempt.results[index],attempt.questions[index]));
  const writingOverview = () => attempt?.kind==='mock' && attempt.module!=='listening'
    && attempt.questions.every(q=>['swt','essay','sst','wfd'].includes(q.type));
  function overallHTML() {
    if(!writingOverview()||(attempt.sectionRelease&&attempt.overallFeedback?.status!=='complete'))return '';
    const feedback=attempt.overallFeedback;
    let content;
    if(feedback?.status==='complete') {
      const points=items=>items.map(p=>'<li><b>'+esc(p.title)+'</b> — '+esc(p.advice)+' <small>('+p.questionIndices.map(i=>'<a href="#review-'+i+'">Q'+(i+1)+'</a>').join(', ')+')</small></li>').join('');
      content='<p>'+esc(feedback.summary)+'</p>'+(feedback.strengths.length?'<h3>What worked well</h3><ul>'+points(feedback.strengths)+'</ul>':'')+
        '<h3>Focus on next</h3><ol>'+points(feedback.nextSteps)+'</ol><details><summary>Review of all '+feedback.questionCount+' questions'+(feedback.unansweredCount?' · '+feedback.unansweredCount+' unanswered':'')+'</summary>'+feedback.coverage.map(q=>'<div><h3><a href="#review-'+q.index+'">Q'+(q.index+1)+'. '+esc(q.title)+'</a>'+(q.status==='unanswered'?' · Unanswered':'')+'</h3><p>'+esc(q.observation)+'</p>'+(q.quote?'<blockquote>'+esc(q.quote)+'</blockquote>':'')+'</div>').join('')+'</details>';
    } else {
      const unavailable=feedback?.status==='unavailable';
      content='<p class="muted" role="status">'+(unavailable?'Overall feedback is delayed. Your answers are saved; recovery continues automatically when possible.':'Preparing feedback for the complete mock, including every submitted or unanswered question…')+'</p>';
    }
    return '<article class="review-card overall-feedback" aria-labelledby="writing-overall-title"><h2 id="writing-overall-title">Overall writing feedback</h2>'+content+'</article>';
  }
  function bindOverall() {
    clearTimeout(overallTimer);
    if(attempt?.sectionRelease || attempt?.kind!=='mock' || attempt.status!=='submitted' || (!awaitingRelease(attempt) && !displayedWriting?.writingV12Pending && summarize(attempt.questions,attempt.results,attempt).complete && (!writingOverview() || attempt.overallFeedback?.status==='complete')))return;
    if(overallPollId!==attempt.id){overallPollId=attempt.id;overallPollCount=0;}
    const interval=displayedWriting?.writingV12Pending?(overallPollCount<30?2000:5000):overallPollCount<36?5000:30000;
    const untilRelease=awaitingRelease(attempt)?Math.max(1000,attempt.assessmentEndsAt-Date.now()-offset):Infinity;
    overallTimer=setTimeout(refreshOverall,Math.min(interval,untilRelease));
  }
  async function refreshOverall() {
    if(!workspaceVisible || attempt?.sectionRelease || attempt?.kind!=='mock' || attempt.status!=='submitted' || overallPending.has(attempt.id))return;
    const id=attempt.id, serial=navigationSerial, ownerToken=token();
    overallPending.add(id); overallPollCount++;
    try {
      const value=await api('/attempts/'+id,undefined,false,10000);
      if(attempt?.id!==id || navigationSerial!==serial || token()!==ownerToken || !workspaceVisible)return;
      const validResults=Array.isArray(value.results)&&value.results.length===attempt.questions.length;
      let changed=validResults&&JSON.stringify(attempt.results)!==JSON.stringify(value.results);
      for(const field of ['sectionRelease','assessmentEndsAt','writingVersion','writingV12','writingV12Pending','writingV12Enabled','writingV12Fallback']){
        if(JSON.stringify(attempt[field])!==JSON.stringify(value[field])) changed=true;
        attempt[field]=value[field];
      }
      if(validResults)attempt.results=value.results;
      attempt.overallFeedback=value.overallFeedback;
      if(changed)renderResults();
    } catch(e) {
      if(attempt?.id===id && navigationSerial===serial && token()===ownerToken)attempt.overallFeedback={status:'unavailable'};
    } finally {
      overallPending.delete(id);
      if(attempt?.id===id && navigationSerial===serial && workspaceVisible) {
        const target=document.getElementById('overall-feedback');
        if(target)target.innerHTML=overallHTML();
        bindOverall();
        const impactTarget=document.getElementById('score-impact-feedback');
        if(impactTarget)impactTarget.innerHTML=scoreFeedbackHTML();
      }
    }
  }
  function scoreFeedbackHTML() {
    const layout=window.MockReportUI;
    if(!layout || attempt?.kind!=='mock' || attempt.status!=='submitted')return '';
    if(attempt.sectionRelease || displayedWriting?.writingV12 || displayedWriting?.writingV12Pending)return '';
    attempt.impactFeedback=layout.impact.forLab(attempt,summarize(attempt.questions,attempt.results,attempt),report.needsReview,layout.contributionProfiles);
    return layout.impactFeedback(attempt.impactFeedback);
  }
  function practiceRecording(q) {
    return q.audioUrl?'<audio controls src="'+esc(q.audioUrl)+'" preload="none" aria-label="Listen to the recording"></audio>':'';
  }
  function originalListeningQuestion(q) {
    const instruction=q.prompt||(q.type==='wfd'?'Listen and type the sentence.':q.type==='sst'?'Listen and write a summary of 50–70 words.':'Listen and answer the question.');
    const passage=typeof q.passage==='string'&&q.passage?'<div class="response">'+esc(q.passage.replace(/\[\[(\d+)\]\]/g,'[Blank $1]'))+'</div>':'';
    const choices=Array.isArray(q.choices)&&q.choices.length?'<ol type="A">'+q.choices.map(choice=>'<li>'+esc(choice)+'</li>').join('')+'</ol>':'';
    return window.PracticeStudio.feedbackQuestion('<p>'+esc(instruction)+'</p>'+(practiceRecording(q)||'<p class="muted">Recording unavailable.</p>')+passage+choices);
  }
  function renderPracticeResults() {
    const q=attempt.questions[0],result=attempt.results[0],objective=!!listeningTasks?.isObjective(q);
    const summary=summarize(attempt.questions,attempt.results,attempt);
    const status=result?.practiceStandard?.status==='review'?'Practice score unavailable. Check your task feedback.':attempt.assessmentStatus==='unavailable'?'Score unavailable':!summary.complete?'Marking pending':result?.sstCoveragePending?'Detailed feedback pending':'';
    const heading=window.PracticeStudio.feedbackHeading({task:report.labels[q.type],number:bankNumber(q.type,attempt.testId),title:q.type==='wfd'?'':q.title});
    const original=originalListeningQuestion(q);
    const scores=window.PracticeStudio.feedbackScore({
      sstResult:q.type==='sst' && summary.complete && result && attempt.assessmentStatus!=='unavailable' &&
        !report.needsReview(result,q) ? result : undefined,
      mark:summary.complete?summary.total+'/'+summary.maximum:null,
      estimate:summary.complete&&summary.score90!=null?summary.score90+'/90'+(result?.sstV14?' · IPT SST V1.4':''):null,status});
    const answer=objective?listeningTasks.response(q,attempt.answers[0]):attempt.answers[0];
    const reference=objective?listeningTasks.correct(q):q.type==='wfd'?q.text:q.sample;
    const transcript=q.type!=='wfd'&&q.text?'<details><summary>Recording transcript</summary><div class="response">'+esc(q.text)+'</div></details>':'';
    const words=q.type==='wfd'&&Array.isArray(result?.wordFeedback)?'<h3>Word marking</h3><div class="word-feedback">'+result.wordFeedback.map(word=>'<span class="'+(word.correct?'word-correct':'word-missed')+'">'+esc(word.word)+'</span>').join(' ')+'</div>':'';
    const detail=objective?listeningTasks.review(q,attempt.answers[0])+(q.explanation?'<p>'+esc(q.explanation)+'</p>':''):q.type==='wfd'&&listeningTasks?.wordDiff?'<h3>Sentence comparison</h3>'+listeningTasks.wordDiff(q.text,answer)+words:words;
    const outcome=result?.improvements?.[0]||attempt.completed[0]?.reason;
    const card=q.type==='sst'?sstReviewCard(q,0,true):'<article class="review-card" id="review-0"><h3>Feedback</h3>'+(outcome?'<p>'+esc(outcome)+'</p>':'')+detail+'<h3>Your response</h3><div class="response">'+esc(answer||'No answer submitted.')+'</div><h3>Correct answer</h3><div class="response sample">'+esc(reference||'Reference answer unavailable.')+'</div>'+transcript+'</article>';
    const retry=!summary.complete&&q.type!=='sst'?'<button class="secondary" id="retry-practice-mark">Retry assessment</button>':'';
    const content='<section class="results">'+heading+original+scores+(window.PracticeStudio?.writingTargets?.(q.type,summary.complete ? summary.total : null,summary.maximum)||'')+withCoaching(card,q,0)+'<p id="scoring-status" class="scoring-status" role="status"></p>'+retry+'</section>';
    setListeningStyle(true);setRegionLabel(attempt.kind,true);
    root.innerHTML=studioWrap(practiceNavigation()+content+practiceHistory(),q.type);
    questionChanged();
    document.getElementById('retry-practice-mark')?.addEventListener('click',scoreRemaining);
    if(!summary.complete||result?.sstCoveragePending)watchPracticeAssessment();
  }
  // Score polling may repaint a completed item while another item is pending.
  function renderResults() {
    const drafts=new Map();
    for(const el of root.querySelectorAll?.('[data-coach-draft]')||[]) {
      drafts.set(el.dataset.coachDraft,{element:el,
        focused:document.activeElement===el,start:el.selectionStart,end:el.selectionEnd});
    }
    paintResults();
    if(!drafts.size)return;
    for(const el of root.querySelectorAll('[data-coach-draft]')) {
      const saved=drafts.get(el.dataset.coachDraft);
      if(!saved)continue;
      // Move the original controls so pending requests keep their target.
      const editor=saved.element;
      el.closest('details').replaceWith(editor.closest('details'));
      if(saved.focused){editor.focus({preventScroll:true});editor.setSelectionRange(saved.start,saved.end);}
    }
  }
  function paintResults() {
    setMockMode(false);
    shell.classList.remove('exam-mode'); clearInterval(timer);
    displayedWriting=null;
    hideUnverified(attempt);
    if(studio&&isPractice(attempt)&&attempt.questions.length===1)return renderPracticeResults();
    const summary=summarize(attempt.questions,attempt.results,attempt), scored=summary.complete && summary.score90!=null;
    displayedWriting=summary;
    const unavailable=attempt.sectionRelease?!scored:summary.writingVersion==='1.3' && summary.writingV12Fallback;
    const granular=attempt.sectionRelease || summary.writingV12 || summary.writingV12Pending || summary.writingVersion==='1.3';
    const version=summary.writingVersion==='1.3'?'1.3':'1.2';
    const explanation=attempt.sectionRelease?'<p role="status">'+esc(coverage(attempt))+
      (scored?'. This score uses the available rubric marks.':'. No verified marks were available.')+'</p>':summary.writingV12 ? '<p class="muted">IPT Writing V'+version+' · Task quality is shown out of 90. Your Writing score combines both assessments and exact dictation accuracy. Rubric marks explain individual traits.</p>' :
      summary.writingV12Pending ? '<p role="status">Preparing your IPT Writing V'+version+' score.</p>' :
      summary.writingV12Fallback && version==='1.3' ? '<p role="status">Your V1.3 score could not be verified. Your answers and rubric feedback are available below.</p>' : summary.writingV12Fallback ? '<p class="muted">The V'+version+' score was unavailable. This score uses your original rubric marks.</p>' : '';
    const sharedSstReview=attempt.kind==='sst' && window.SstFeedback?.render;
    const randomActions=attempt.practiceSet?'<button class="secondary" data-random-practice>Practice sets</button><button class="secondary" data-random-again>'+(attempt.practiceSet.setId?'Repeat this set':'New random set')+'</button>':null;
    const retry=practiceTypes.includes(attempt.kind) && attempt.questions.length===1 ? '<button class="primary" data-reattempt="'+esc(attempt.testId)+'">Reattempt this question</button>' : '';
    const scores=sharedSstReview?'':'<div class="score-banner"><div class="score-total">'+(scored?summary.score90:'—')+'<small> / 90</small></div><div><h2>Practice score</h2><p>'+(attempt.sectionRelease?esc(coverage(attempt)):scored?'Practice results.':attempt.kind==='sst'?'Your practice feedback is ready below.':'Your answers are submitted. Preparing your score…')+'</p></div></div><div class="task-scores">'+summary.byType.map(g=>'<div class="task-score"><span>'+esc(g.label)+'</span><strong>'+(g.score90==null?'—':g.score90)+'<small> / 90</small></strong><small>'+g.count+' question'+(g.count===1?'':'s')+(g.score90==null?' · Score pending':' · practice score')+'</small></div>').join('')+'</div>';
    let resultsHTML='<section class="results"><div class="results-header"><div><p class="eyebrow" style="color:#287e8a">Attempt complete</p><h2>'+esc(attempt.title)+'</h2><p class="muted">'+(isPractice(attempt)?'':new Date(attempt.startedAt).toLocaleString()+' · ')+'Saved to '+esc(username)+'</p></div><div class="results-actions"><button class="secondary" data-tab="history">My attempts</button>'+retry+'</div></div>'+scores+'<div data-integrity-report>'+(window.PortalExamMode?.reportHTML?.(attempt.integrity)||'')+'</div><div id="overall-feedback"></div><div id="scoring-status" class="scoring-status"></div>'+attempt.questions.map(renderReviewCard).join('')+'</section>';
    if(attempt.kind==='mock'&&window.MockReportUI){
      const layout=window.MockReportUI,skill=attempt.module==='listening'?'Listening':'Writing';
      const taskFilters='<div class="ipr-section-tabs" role="group" aria-label="Filter answers by task"><button type="button" data-mock-filter="all" aria-pressed="true">All tasks</button>'+[...new Set(attempt.questions.map(q=>q.type))].map(type=>'<button type="button" data-mock-filter="'+esc(type)+'" aria-pressed="false">'+esc(report.labels[type])+'</button>').join('')+'</div>';
      const analysis='<h2>Task overview</h2><div class="task-scores">'+summary.byType.map(group=>'<article class="task-score"><h3>'+esc(group.label)+'</h3><strong>'+(group.score90==null?(group.marked===group.count && (unavailable || summary.writingV12Pending) ? 'Rubric marks: '+group.total+' / '+group.maximum : 'Pending'):group.score90+' /90')+'</strong><p>'+group.count+' question'+(group.count===1?'':'s')+'</p></article>').join('')+'</div>';
      const feedback=attempt.questions.map((q,i)=>{if(attempt.sectionRelease?.skipped.includes(i))return '';if(q.type==='sst')return mockSstFeedback(q,i,'overview');const r=attempt.results[i];const advice=(r?.improvements||[])[0]||r?.feedback?.content||'';return advice?'<article class="review-card"><h3>'+esc(report.labels[q.type])+' · Question '+(i+1)+'</h3><p>'+esc(r.gated?'Review the task requirements and your saved response.':advice)+'</p><button class="secondary" data-mock-jump="review-'+i+'">Open your response</button></article>':'';}).join('');
      resultsHTML='<section class="results">'+layout.frame({key:'lab-'+attempt.id,title:attempt.title,actions:randomActions||'<button class="secondary" data-tab="history">My attempts</button>',
        score:layout.hero({booklet:scored?{lab:attempt,labels:report.labels,feedback:granular?null:layout.impact.forLab(attempt,summary,report.needsReview,layout.contributionProfiles)}:null,title:attempt.title,user:username,at:attempt.startedAt,count:attempt.questions.length,overall:unavailable?'Unavailable':scored?summary.score90:null,unit:unavailable?'':'/90',skills:unavailable?[]:[{name:skill,value:scored?summary.score90:null}],status:unavailable?'Score unavailable':scored?'Completed':'Assessing'})+explanation+(granular?'':layout.contributions({section:skill.toLowerCase(),groups:summary.byType.map(group=>({...group,complete:group.marked===group.count&&!attempt.questions.some((q,index)=>q.type===group.type&&report.needsReview(attempt.results[index],q))}))})),
        answers:taskFilters+attempt.questions.map(renderReviewCard).join(''),analysis,
        feedback:'<div id="score-impact-feedback">'+scoreFeedbackHTML()+'</div><div id="overall-feedback"></div>'+feedback+(feedback?'':'<p class="ipr-empty">Open an answer to review its saved feedback.</p>'),
        status:'<div id="scoring-status" class="scoring-status"></div>'})+'</section>';
    }
    const listeningOnly=attempt.module==='listening'||(attempt.kind!=='mock'&&practiceTypes.includes(attempt.kind));setListeningStyle(listeningOnly);
    root.innerHTML=studio&&listeningOnly?studioWrap((attempt.kind==='mock'?'':practiceNavigation())+resultsHTML+practiceHistory(),attempt.questions[0].type,attempt.kind==='mock'):resultsHTML;bindStudioLibrary();
    questionChanged();
    const overallTarget=document.getElementById('overall-feedback');
    if(overallTarget)overallTarget.innerHTML=overallHTML();
    if(attempt.kind==='mock'){
      bindOverall();
      const status=document.getElementById('scoring-status');
      if(attempt.sectionRelease)return;
      if(status&&unavailable)status.textContent='The Writing score could not be verified. See Answers for individual marks and feedback.';
      else if(status&&summary.writingV12Pending&&summary.complete)status.textContent='All questions are marked. Your Writing score is being verified.';
      else if(status&&!scored)status.textContent='Preparing your results. Your answers are saved and assessment continues automatically. You may leave and return later.';
      return;
    }
    if(attempt.kind==='sst'&&(!scored||attempt.results[0]?.sstCoveragePending)) watchPracticeAssessment();
    else if(attempt.questions.some((q,i)=>retryableAssessment(i)) && !grading.has(attempt.id)) {
      const status=document.getElementById('scoring-status');
      if(status) status.innerHTML='Some assessments need review. <button class="secondary" id="retry-scores">Request a complete assessment</button>';
      document.getElementById('retry-scores')?.addEventListener('click',scoreRemaining);
    } else if(!scored && !grading.has(attempt.id)) scoreRemaining();
  }
  function watchPracticeAssessment() {
    const status=document.getElementById('scoring-status');
    if(!status) return;
    status.setAttribute('role','status');
    if(attempt.assessmentStatus==='unavailable') {
      status.textContent='The AI score is currently unavailable. Your practice feedback is ready.';
      return;
    }
    status.textContent=attempt.results[0]?.sstCoveragePending
      ? 'Preparing feedback on the main ideas. Your result and summary are saved.'
      : 'Awaiting feedback. Your '+(attempt.kind==='sst'?'summary':'response')+' is saved. You can leave and check this attempt later.';
    const current=attempt, serial=navigationSerial, ownerToken=token();
    const localLimit=Date.now()+60000;
    const ends=Number.isFinite(current.assessmentEndsAt)&&Number.isFinite(offset)?Math.min(current.assessmentEndsAt-offset,localLimit):localLimit;
    const remaining=()=>Math.max(0,ends-Date.now());
    let checks=0;
    const stillViewing=()=>attempt===current && navigationSerial===serial && token()===ownerToken && workspaceVisible && status.isConnected;
    async function check() {
      if(!stillViewing()) return;
      try {
        const budget=current.kind==='sst'?Math.min(10000,remaining()):undefined;
        if(budget===0){
          status.textContent='Your response is saved. Reopen this question for the latest feedback.';
          return;
        }
        const saved=await api('/attempts/'+encodeURIComponent(current.id)+(current.kind==='sst'?'?assessment=1':'?feedback=1'),undefined,false,budget);
        if(!stillViewing()) return;
        if(saved.id===current.id && ((saved.results?.[0] && !saved.results[0].sstCoveragePending) || saved.assessmentStatus==='unavailable')) {
          current.results=saved.results;
          current.assessmentStatus=saved.assessmentStatus;
          renderResults();
          return;
        }
      } catch(_) { /* Recheck the saved assessment after a connection interruption. */ }
      if(!stillViewing())return;
      if(current.kind==='sst'&&(!remaining()||++checks>=12)){
        status.textContent='Your response is saved. Reopen this question for the latest feedback.';
        return;
      }
      setTimeout(check,current.kind==='sst'?Math.min(5000,remaining()):++checks<12?5000:30000);
    }
    setTimeout(check,current.kind==='sst'?Math.min(5000,remaining()):5000);
  }
  function sstFeedbackNotes(result, nextStep) {
    const bullets=(title,items)=>items.length?'<h4>'+title+'</h4><ul>'+items.map(value=>'<li>'+esc(value)+'</li>').join('')+'</ul>':'';
    const strengths = Array.isArray(result.strengths)?result.strengths.filter(textSstFeedback):[];
    const improvements = Array.isArray(result.improvements)?result.improvements.filter(value=>textSstFeedback(value) && value !== nextStep):[];
    const errors = Array.isArray(result.errors)?result.errors.filter(error=>textSstFeedback(error?.phrase) && typeof error.correction==='string'):[];
    const corrections=errors.length?'<h4>Corrections</h4><ul>'+errors.map(error=>'<li><strong>'+esc(error.phrase)+'</strong> → '+esc(error.correction)+'<p>'+esc(error.explanation)+'</p></li>').join('')+'</ul>':'';
    const evidence=Array.isArray(result.feedbackIssues)?result.feedbackIssues.map(issue=>'<article class="ipr-feedback-note"><h4>'+esc(issue.trait||'Feedback')+'</h4><blockquote>'+esc(issue.evidence?.essayQuote||issue.evidence?.promptQuote||'')+'</blockquote><p>'+esc(issue.explanation)+'</p><p>'+esc(issue.suggestedChange)+'</p></article>').join(''):'';
    return bullets('What worked well',strengths)+bullets('What to improve',improvements)+corrections+evidence;
  }
  function textSstFeedback(value) {
    return typeof value==='string'?value.trim():'';
  }
  function sstCriterionFeedback(result) {
    return Object.fromEntries(Object.keys(result.maxima || {}).map(key=>[
      key, textSstFeedback(result.feedback?.[key]) || textSstFeedback(result.rationale?.[key]) || 'No detailed feedback was saved for this criterion.'
    ]));
  }
  function mockSstFeedback(q,i,context) {
    const r=attempt.results[i],id='sst-feedback-'+context+'-'+i;
    const heading='<h3 id="'+id+'">Summarise Spoken Text feedback · Question '+(i+1)+'</h3>';
    const jump=context==='overview'?'<button type="button" class="secondary" data-mock-jump="review-'+i+'">Open your response</button>':'';
    if(!r||report.needsReview(r,q))return '<section class="sst-mock-feedback" aria-labelledby="'+id+'">'+heading+'<p role="status">Feedback is still being prepared. Your saved summary is retained.</p>'+jump+'</section>';
    const overview=textSstFeedback(r.overallVerdict)||textSstFeedback(r.overview);
    const criteria='<dl class="sst-mock-criteria">'+Object.entries(sstCriterionFeedback(r)).map(([key, feedback])=>'<div><dt>'+esc(labels[key]||key)+'</dt><dd>'+esc(feedback)+'</dd></div>').join('')+'</dl>';
    return '<section class="sst-mock-feedback" aria-labelledby="'+id+'">'+heading+(overview?'<p>'+esc(overview)+'</p>':'')+(r.gated&&Array.isArray(r.reasons)?'<p>'+esc(r.reasons.join(' '))+'</p>':'')+criteria+sstFeedbackNotes(r)+jump+'</section>';
  }
  function sstReviewCard(q,i,sharedHeading=false) {
    const result=attempt.results[i], confirmed=!!result&&!report.needsReview(result,q), mock=attempt.kind==='mock';
    const coverage=confirmed?result.sstCoverage:null;
    const ideas=coverage?.ideas||q.sstIdeas;
    const nextStep=coverage?.nextStep||(confirmed&&Array.isArray(result.improvements)?result.improvements.find(textSstFeedback):'');
    const response=attempt.answers[i]||'', id='sst-feedback-answer-'+i;
    let status='';
    if(!confirmed)status=attempt.assessmentStatus==='unavailable'
      ? 'The AI score is currently unavailable. Your practice feedback is ready.'
      : 'Feedback is still being prepared. Your saved summary is retained.';
    else if(result.gated)status='This response did not meet the scoring requirement.'+(Array.isArray(result.reasons)&&result.reasons.length?' '+result.reasons.join(' '):'');
    else if(result.sstCoveragePending)status='Preparing feedback on the main ideas. Your result and summary are saved.';
    const feedback=window.SstFeedback?.render({
      ideas,nextStep,response,transcript:q.text,highlights:q.sstHighlights,
      scores:confirmed?result.scores:undefined,maxima:confirmed?result.maxima:undefined,
      total:confirmed?result.total:undefined,maximum:confirmed?result.maximum:undefined,
      criterionFeedback:confirmed?sstCriterionFeedback(result):undefined,status,
      recordingHtml:sharedHeading?'':practiceRecording(q)
    });
    if(!feedback){
      if(!sharedHeading)return reviewCard(q,i);
      return '<article class="review-card" id="review-'+i+'"><h3>Feedback</h3>'+sstPracticeFeedback(q,result)+'<h3>Your response</h3><div class="response">'+esc(response||'No answer submitted.')+'</div><h3>Reference</h3><div class="response sample">'+esc(q.sample||q.text||'Reference unavailable.')+'</div></article>';
    }
    const estimate=!mock&&confirmed&&Number.isFinite(report.itemEstimate(q,result))?'<strong>'+(result.sstV14?'IPT SST V1.4 score ':'Score ')+esc(report.itemEstimate(q,result))+'/90</strong>':'';
    const form=mock?'':sstPracticeFeedback(q,result);
    const unclassified=mock&&!ideas?.length?sstTranscriptPoints(q.keyPoints):'';
    const notes=confirmed?sstFeedbackNotes(result,nextStep):'';
    const overview=confirmed?textSstFeedback(result.overallVerdict)||textSstFeedback(result.overview):'';
    const sample=q.teachingSample||q.sample;
    const details='<p class="muted">'+count(response)+' words · '+esc(attempt.completed[i]?.reason||'Submitted')+'</p>';
    return '<article class="review-card ipr-question-card" id="review-'+i+'" tabindex="-1" data-mock-question-type="sst">'+(sharedHeading?'':'<header class="review-top"><div>'+
      '<p class="ipr-eyebrow">'+(mock?'Question '+(i+1)+' · ':'')+esc(report.labels.sst)+'</p><h2>'+esc(q.title)+'</h2></div>'+estimate+'</header>')+
      (sharedHeading?'':details)+'<section class="sst-review-surface" aria-labelledby="'+id+'"><h3 id="'+id+'">'+(sharedHeading?'Feedback':'Summarise Spoken Text feedback')+'</h3>'+feedback+form+unclassified+
      (overview&&overview!==nextStep?'<p>'+esc(overview)+'</p>':'')+notes+'</section>'+
      (sample?'<details><summary>View sample summary</summary><div class="response sample">'+esc(sample)+'</div></details>':'')+(sharedHeading?details:'')+'</article>';
  }
  function renderReviewCard(q,i) {
    if(attempt.sectionRelease?.skipped.includes(i)){
      const response=attempt.answers[i];
      return '<article class="review-card ipr-question-card" id="review-'+i+'" data-mock-question-type="'+esc(q.type)+'">'+
        '<header class="review-top"><h3>Question '+(i+1)+' · '+esc(report.labels[q.type])+'</h3></header>'+
        '<p>Skipped. This question did not affect your score.</p><h3>Your answer</h3><div class="response">'+
        esc(Array.isArray(response)?response.join(' '):response||'No answer submitted.')+'</div></article>';
    }
    const html=withCoaching(reviewBody(q,i),q,i);
    const quality=displayedWriting?.itemQuality90?.[i];
    return Number.isFinite(quality) ? html.replace('</header>','<strong>Task quality '+quality+'/90</strong></header>') : html;
  }
  function reviewBody(q,i) {
    if (q.type==='sst' && window.SstFeedback?.render) return sstReviewCard(q,i);
    if (attempt.kind !== 'mock' || q.type !== 'swt' || !window.SwtMockFeedback) return reviewCard(q,i);
    const r = attempt.results[i], answer = attempt.answers[i] || '', key = 'writing-' + i;
    const confirmed = !!r && !report.needsReview(r,q);
    const estimate = !displayedWriting?.writingV12 && !displayedWriting?.writingV12Pending && confirmed && Number.isFinite(r.itemScore90) ? '<strong>SWT item score '+esc(report.itemEstimate(q,r))+'/90</strong>' : '';
    const traits = window.SwtTraitReview?.render({ key, scores:r?.scores, maxima:r?.maxima, details:r?.feedback, pending:!confirmed, gated:r?.gated }) || '';
    const feedback = window.SwtMockFeedback.project(r || {}, { confirmed, answer, source:q.text || '', highlights:q.swtHighlights });
    return '<article class="review-card ipr-question-card" id="review-'+i+'" tabindex="-1" data-mock-question-type="swt"><header class="review-top"><div><p class="ipr-eyebrow">Question '+(i+1)+' · '+esc(report.labels.swt)+'</p><h2>'+esc(q.title)+'</h2></div>'+estimate+'</header>'+
      window.SwtMockFeedback.render(feedback, answer, key, { passage:q.text, sample:q.teachingSample || q.sample, plainSample:!!q.teachingSample, traits })+'</article>';
  }
  function mockReviewCard(q,i){
    const r=attempt.results[i],layout=window.MockReportUI,objective=listeningTasks?.isObjective(q);
    const traits=r?.maxima?layout.traits(Object.keys(r.maxima).map(key=>({label:labels[key]||key,value:r.scores?.[key],maximum:r.maxima[key]}))):'<span class="ipr-status">Assessment pending</span>';
    const question=audioQuestion(q)?'<audio controls src="'+esc(q.audioUrl)+'" preload="none"></audio>':'<div class="response">'+esc(q.text||q.passage||q.prompt||'')+'</div>';
    const evidence=Array.isArray(r?.feedbackIssues)?r.feedbackIssues.map(issue=>'<article class="ipr-feedback-note"><p><strong>'+esc(issue.trait||'Feedback')+'</strong></p><blockquote>'+esc(issue.evidence?.essayQuote||issue.evidence?.promptQuote||'')+'</blockquote><p>'+esc(issue.explanation)+'</p><p>'+esc(issue.suggestedChange)+'</p></article>').join(''):'';
    const content=objective&&listeningTasks.review?listeningTasks.review(q,attempt.answers[i])+(q.explanation?'<p>'+esc(q.explanation)+'</p>':''):'<h3>Your answer</h3><div class="response'+(q.type==='sst'?' sst-saved-summary" tabindex="0" role="region" aria-label="Saved summary':'')+'">'+esc(attempt.answers[i]||'No answer submitted.')+'</div><p class="muted">'+count(attempt.answers[i])+' words</p>';
    const criteria=r&&!objective?'<details><summary>Detailed feedback</summary><table class="trait-table"><thead><tr><th>Criterion</th><th>Feedback</th></tr></thead><tbody>'+Object.keys(r.maxima||{}).map(key=>'<tr><th>'+esc(labels[key]||key)+'</th><td>'+esc(r.gated?'Review the task requirements and your response.':r.feedback?.[key]||r.rationale?.[key]||'Compare your response with the sample answer.')+'</td></tr>').join('')+'</tbody></table>'+evidence+'</details>':'';
    const bullets=(heading,items)=>(items||[]).length?'<h3>'+heading+'</h3><ul>'+items.map(value=>'<li>'+esc(value)+'</li>').join('')+'</ul>':'';
    const swtEstimate=!displayedWriting?.writingV12 && !displayedWriting?.writingV12Pending && displayedWriting?.writingVersion!=='1.3' && q.type==='swt'&&Number.isFinite(r?.itemScore90)&&!report.needsReview(r,q)
      ? '<strong>SWT item score '+esc(report.itemEstimate(q,r))+'/90</strong>' : '';
    return '<article class="review-card ipr-question-card" id="review-'+i+'" tabindex="-1" data-mock-question-type="'+esc(q.type)+'"><header class="review-top"><div><p class="ipr-eyebrow">Question '+(i+1)+' · '+esc(report.labels[q.type])+'</p><h2>'+esc(q.title)+'</h2></div>'+swtEstimate+'</header>'+traits+(q.type==='sst'?mockSstFeedback(q,i,'answer'):'')+'<h3>Question</h3>'+question+content+(q.type==='wfd'&&listeningTasks?.wordDiff?listeningTasks.wordDiff(q.text,attempt.answers[i]):'')+(q.type==='wfd'&&Array.isArray(r?.wordFeedback)?'<h3>Sentence check</h3><div class="word-feedback">'+r.wordFeedback.map(word=>'<span class="'+(word.correct?'word-correct':'word-missed')+'">'+esc(word.word)+'</span>').join(' ')+'</div>':'')+(q.type==='sst'?'':q.type==='swt'&&window.SwtMockFeedback?window.SwtMockFeedback.render(window.SwtMockFeedback.project(r||{},{confirmed:!!r&&!report.needsReview(r,q),answer:attempt.answers[i]||'',source:q.text||''}),attempt.answers[i]||'','writing-'+i):(r?'<div class="feedback-box"><h3>Feedback</h3><p>'+esc(r.gated?'Review the task requirements and your saved response.':r.overallVerdict||r.overview||r.feedback?.content||'Review the saved feedback and compare your response with the reference.')+'</p></div>'+bullets('What worked well',r.strengths)+bullets('What to improve',r.improvements)+criteria+(r.errors?.length?'<h3>Corrections</h3><ul>'+r.errors.map(error=>'<li><strong>'+esc(error.phrase)+'</strong> → '+esc(error.correction)+'<p>'+esc(error.explanation)+'</p></li>').join('')+'</ul>':''):''))+'<details><summary>'+(audioQuestion(q)?'Transcript and key points':'Question and key points')+'</summary><div class="response">'+esc(q.text)+'</div>'+bullets('Key points',q.keyPoints)+'</details><details><summary>'+(q.type==='wfd'?'Correct sentence':q.teachingSample?'Plain-English sample':'Sample response')+'</summary><div class="response">'+esc(q.teachingSample||q.sample||q.text||'')+'</div></details></article>';
  }
  function sstTranscriptPoints(raw) {
    const ideas=Array.isArray(raw)?raw.filter(textSstFeedback):[];
    return ideas.length?'<h3>Transcript points</h3><p>Summarise the key ideas in your own words.</p><ul>'+
      ideas.map(idea=>'<li>'+esc(idea)+'</li>').join('')+'</ul>':'';
  }
  function sstPracticeFeedback(q, result) {
    if (attempt.kind !== 'sst' || q.type !== 'sst') return '';
    const local = attempt.practiceFeedback;
    const form = local?.form;
    const formFeedback = form && !result ? '<p>Form check '+esc(form.score)+'/'+esc(form.maximum)+' · '+esc(local.wordCount)+' words.</p>'+
      (form.reasons?.length ? '<p>'+esc(form.reasons.join(' '))+'</p>' : '') : '';
    const transcriptPoints = !window.SstFeedback?.render || !q.sstIdeas?.length ? sstTranscriptPoints(local?.transcriptIdeas || q.keyPoints) : '';
    return formFeedback || transcriptPoints ? '<section class="feedback-box">'+formFeedback+transcriptPoints+'</section>' : '';
  }
  function reviewCard(q,i) {
    if(attempt.kind==='mock'&&window.MockReportUI)return mockReviewCard(q,i);
    const r=attempt.results[i], listening=audioQuestion(q), dictation=q.type==='wfd';
    if(listeningTasks?.isObjective(q))return '<article class="review-card" id="review-'+i+'"><div class="review-top"><h2>'+(i+1)+'. '+esc(q.title)+'</h2><strong>'+(r?r.total+'/'+r.maximum+' points':'Awaiting assessment')+'</strong></div><p class="muted">'+esc(report.labels[q.type])+'</p>'+(listeningTasks.review?listeningTasks.review(q,attempt.answers[i]):'<h3>Your response</h3><div class="response">'+esc(listeningTasks.response(q,attempt.answers[i]))+'</div><h3>Correct answer</h3><div class="response sample">'+esc(listeningTasks.correct(q))+'</div>')+'<p>'+esc(q.explanation)+'</p><details><summary>Review recording and transcript</summary><audio controls src="'+esc(q.audioUrl)+'" preload="none"></audio><div class="response">'+esc(q.text)+'</div></details></article>';
    const itemScore=r&&!retryableAssessment(i)?report.itemEstimate(q,r):null;
    const structured = q.type==='essay' && !!r?.feedbackVersion && r.feedbackVersion===window.EssayFeedback?.VERSION;
    return '<article class="review-card" id="review-'+i+'"><div class="review-top"><h2>'+(i+1)+'. '+esc(q.title)+'</h2><div><strong>'+(displayedWriting?.writingV12?'Task quality '+displayedWriting.itemQuality90[i]+'/90':displayedWriting?.writingV12Pending?'Score pending':Number.isFinite(itemScore)?'Score '+itemScore+'/90':attempt.kind==='sst'?'Practice feedback ready':'Awaiting score')+'</strong></div></div><p class="muted">'+report.labels[q.type]+' · '+count(attempt.answers[i])+' words · '+esc(attempt.completed[i]?.reason||'Submitted')+'</p>'+((attempt.kind==='sst'&&q.type==='sst'&&q.sstIdeas?.length&&window.SstFeedback)?'':'<h3>Your response</h3><div class="response">'+esc(attempt.answers[i]||'No answer submitted.')+'</div>')+
      sstPracticeFeedback(q,r)+
      (r? (r.gated&&!retryableAssessment(i)?'<div class="gate"><b>This response did not meet the scoring requirement.</b> '+esc(r.reasons.join(' '))+'</div>':'')+
      (!displayedWriting?.writingV12 && !displayedWriting?.writingV12Pending && displayedWriting?.writingVersion!=='1.3' && q.type==='swt' ? window.PteEstimateDisplay.render(report.score90(r.scores.content,r.maxima.content),report.itemEstimate(q,r),{swtItem:Number.isFinite(r.itemScore90)}) : '')+
      (dictation&&listeningTasks?.wordDiff?listeningTasks.wordDiff(q.text,attempt.answers[i]):'')+
      (dictation&&r.wordFeedback?'<h3>Sentence check</h3><p class="muted">Green = correct · underlined = missing, misspelled or out of order</p><div class="word-feedback">'+(r.wordFeedback||[]).map(w=>'<span class="'+(w.correct?'word-correct':'word-missed')+'">'+esc(w.word)+'</span>').join(' ')+'</div>':'')+
      (q.type==='essay'
        ? (structured?window.EssayFeedback.render({...r,essayText:attempt.answers[i]||''}):(window.EssayFeedback?.renderScoreBreakdown(r)||''))
        : '<table class="trait-table"><thead><tr><th>Criterion</th><th>Feedback</th></tr></thead><tbody>'+Object.keys(r.maxima).map(k=>'<tr><td>'+labels[k]+'</td><td>'+esc(r.feedback[k]||(r.gated?'No further scoring feedback when Content or Form is zero.':''))+'</td></tr>').join('')+'</tbody></table>')+
      (!structured&&(r.strengths||[]).length?'<h3>What worked well</h3><ul>'+(r.strengths||[]).map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'')+
      (q.type==='essay'&&window.EssayNextSteps?window.EssayNextSteps.render({...r,essayText:attempt.answers[i]||'',questionText:q.text}):'')+
      (!structured&&(r.improvements||[]).length?'<h3>What to improve</h3><ul>'+(r.improvements||[]).map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'')+
      (!structured&&(r.errors||[]).length?'<h3>Language corrections</h3><ul>'+(r.errors||[]).map(e=>'<li><b>'+esc(e.phrase)+'</b> → '+esc(e.correction)+'<br>'+esc(e.explanation)+'</li>').join('')+'</ul>':''):'')+
      '<details><summary>Review '+(listening?'recording, transcript and key points':'question and key points')+'</summary>'+(listening?'<audio controls src="'+esc(q.audioUrl)+'" preload="none"></audio>':'')+'<div class="response">'+esc(q.text)+'</div>'+((q.keyPoints||[]).length?'<ul>'+(q.keyPoints||[]).map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'')+'</details><details><summary>'+(dictation?'View correct sentence':'View sample '+(q.type==='essay'?'essay':'summary'))+'</summary>'+(dictation?'':'')+'<div class="response sample">'+esc(q.sample)+'</div><p class="muted">'+count(q.sample)+' words</p></details></article>';
  }
  async function scoreRemaining() {
    if(!attempt || attempt.kind==='mock' || grading.has(attempt.id)) return;
    const id=attempt.id, questionCount=attempt.questions.length;
    grading.add(id); let failed=false;
    try {
      for(let i=0;i<questionCount;i++) {
        if(attempt?.id!==id) return;
        if(attempt.results[i] && !retryableAssessment(i)) continue;
        const status=document.getElementById('scoring-status');
        if(status) status.textContent='Assessing question '+(i+1)+' of '+questionCount+'… Waiting for the final reviewed result. Your submitted answers are saved.';
        try {
          const result=await api('/attempts/'+id+'/score/'+i,{});
          if(attempt?.id!==id) return;
          attempt.results[i]=result; if(retryableAssessment(i)) failed=true; renderResults();
        } catch(e) { failed=true; }
      }
      if(failed && attempt?.id===id) {
        const status=document.getElementById('scoring-status');
        if(status) status.innerHTML='Some assessments are still pending. Your completed assessments and answers are saved. <button class="secondary" id="retry-scores">Retry assessment</button>';
        document.getElementById('retry-scores')?.addEventListener('click',scoreRemaining);
      }
    } finally { grading.delete(id); }
  }
  async function edit(command) {
    const editor=document.getElementById('answer');if(!editor || editor.disabled || editor.readOnly) return;
    if(attempt?.kind==='mock' && window.PortalExamMode?.edit?.(command,editor))return;
    if (writingMock()) return;
    const start=editor.selectionStart,end=editor.selectionEnd;
    try {
      if(command==='paste') { const text=await navigator.clipboard.readText();editor.setRangeText(text,start,end,'end');onInput(); }
      else { await navigator.clipboard.writeText(editor.value.slice(start,end)); if(command==='cut') {editor.setRangeText('',start,end,'end');onInput();} }
      editor.focus();
    } catch(_) {notify('Use your keyboard shortcut for '+command+' (Ctrl or Command + '+({cut:'X',copy:'C',paste:'V'}[command])+').');editor.focus();}
  }
  async function handleRequest(request) {
    if (!catalog) { pendingRequest=request; return; }
    if (request.requestId && handledRequest === request.requestId) return;
    closePreparation();
    handledRequest=request.requestId;
    const serial=++navigationSerial;
    workspaceVisible=true;
    mockModule=request.module || (request.testId?.startsWith('listening-mock-')?'listening':'writing');
    const tab=[...practiceTypes,'mocks','history'].includes(request.tab)?request.tab:'mocks';
    requestedView=tab;
    if (attempt?.status==='active'||editingHiwPrompt()){await saveAnswer(false);try{await saving;}catch{notify('Your answer has not saved. Retry before changing questions.');questionChanged();return;}if(saveConflict)return;}
    if (serial!==navigationSerial || !workspaceVisible) return;
    if((request.attemptId||request.testId)&&practiceTypes.includes(tab))view=tab;
    if(request.feedback&&!request.context)practiceContext=null;
    if(request.context){practiceContext=request.context;studioSearch=practiceContext.search||'';studioFilter=practiceContext.filter==='bookmarked'?'all':practiceContext.filter||'all';libraryPage=practiceContext.page||0;}
    if(request.practiceSet)return start(null,{disabled:false},serial,request.practiceSet,true);
    if(request.library)return hub(tab);
    if (request.attemptId) {
      const saved=listeningHistory.find(row=>row.id===request.attemptId);
      if(practiceTypes.includes(tab)&&(request.feedback||saved?.status==='submitted'))return openFeedback(request.attemptId,request.testId,{disabled:false},serial,tab);
      return resume(request.attemptId,{disabled:false},serial);
    }
    if(request.feedback&&request.testId&&practiceTypes.includes(tab))return showEmptyFeedback(tab,request.testId);
    if (request.testId) {
      if(request.navigation){view=tab;return openPracticeId(request.testId,{disabled:false},serial,false,request.mode);}
      historyKind=questionsFor(tab).some(q=>q.id===request.testId)?tab:'mock';
      if (attempt?.testId===request.testId && ['active','ready'].includes(attempt.status)) return showAttempt();
      if(request.testId.startsWith('listening-mock-')) {
        const rows=await api('/attempts');
        if(serial!==navigationSerial || !workspaceVisible)return;
        const saved=rows.find(row=>row.testId===request.testId&&row.status==='active');
        if(saved)return resume(saved.id,{disabled:false},serial);
      }
      // Opening another paper never deletes the attempt already saved on the server.
      return start(request.testId,{disabled:false},serial);
    }
    if (tab==='history') { historyKind=request.kind||'mock'; return hub(tab); }
    const kind=tab==='mocks'?'mock':tab;
    historyKind=kind;
    if (kind==='mock' && attempt?.kind===kind && ['active','ready'].includes(attempt.status)) return showAttempt();
    return hub(tab);
  }
  async function suspend() {
    closePreparation();
    setMockMode(false);
    navigationSerial++; pendingRequest=null; workspaceVisible=false; stopAudio(); writeDraft();
    try { await saveAnswer(false); } catch (_) {}
  }
  async function boot() {
    if (bootPromise) return bootPromise;
    bootPromise=(async()=>{
      try {
        const values=await Promise.all([api('/catalog'),api('/session'),api('/attempts')]);
        catalog=values[0];username=values[1].username;listeningHistory=values[2]||[];
        listeningTimed=storage.get('ipt-listening-timed:'+username)==='true';
        seenQuestionIds=new Set((values[2]||[]).filter(a=>a.status==='submitted').flatMap(a=>a.questionIds||[]));
        if(pendingRequest){const request=pendingRequest;pendingRequest=null;await handleRequest(request);}
        else if(!inPortal) await hub(requestedView);
        return true;
      } catch(e) {
        if(!inPortal) root.innerHTML='<div class="hub"><h2>Unable to load practice</h2><p>'+esc(e.message)+'</p><button class="primary" id="reload-lab">Retry</button></div>';
        document.getElementById('reload-lab')?.addEventListener('click',()=>{bootPromise=null;boot();},{once:true});
        throw e;
      } finally { bootPromise=null; }
    })();
    return bootPromise;
  }
  window.WritingLab={
    async open(request={}) {
      workspaceVisible=true;
      if(!catalog||!username) await boot();
      return handleRequest({type:'writing-lab-tab',...request});
    },
    leave:suspend,
    reset() {
      suspend();clearInterval(timer);clearTimeout(saveTimer);clearTimeout(overallTimer);catalog=null;username=null;attempt=null;previousPractice=null;emptyFeedback=null;listeningTimed=false;listeningHistory=[];historyLoaded=false;historyRead=null;historyScope='';practiceContext=null;focusedQuestion='';studioSearch='';studioFilter='all';requestedView='mocks';view='mocks';handledRequest=null;pendingRequest=null;setRegionLabel(null);
      shell.classList.remove('exam-mode');
      if(inPortal) root.innerHTML='<p class="loading" role="status">Open a Writing or Listening task to begin.</p>';
    }
  };
  window.addEventListener('message',e=>{
    if(e.source!==window.parent || e.origin!==location.origin || !e.data) return;
    if(e.data.type==='writing-lab-suspend') { suspend(); return; }
    if(e.data.type==='writing-lab-tab') window.WritingLab.open(e.data).catch(error=>notify(error.message));
  });
  root.addEventListener('click',async e=>{
    const b=e.target.closest('button'); if(!b) return;
    if(b.disabled)return;
    if(b.dataset.checkDraft!==undefined)return checkDraft(b);
    if(b.dataset.mockPause!==undefined)return pauseMock(b);
    if(b.dataset.mockUnpause!==undefined)return unpauseMock(b);
    if(b.dataset.listeningType){studioSearch='';studioFilter='all';writeDraft();await saveAnswer(false);if(saveConflict)return;stopAudio();return returnToPortal(b.dataset.listeningRoute);}
    if(b.dataset.listeningFeedback){if(attempt?.kind==='mock')return;if(!attempt&&!emptyFeedback&&practiceTypes.includes(view))rememberListSelection(b.dataset.listeningQuestion,'feedback');return openFeedback(b.dataset.listeningFeedback,b.dataset.listeningQuestion,b,++navigationSerial,practiceTypes.includes(view)?view:historyKind);}
    if(b.dataset.listeningAttempt){if(attempt?.kind==='mock')return;if(!attempt&&!emptyFeedback)rememberListSelection(b.dataset.listeningQuestion,'resume');const serial=++navigationSerial;writeDraft();stopAudio();await saveAnswer(false);try{await saving;}catch{notify('Your answer has not saved. Retry before changing attempts.');return;}if(saveConflict||serial!==navigationSerial||!workspaceVisible)return;return resume(b.dataset.listeningAttempt,b,serial);}
    if(b.dataset.listeningOpen){rememberListSelection(b.dataset.listeningOpen,'open');return reattempt(b.dataset.listeningOpen,b);}
    if(b.dataset.listeningBookmark){
      const id=b.dataset.listeningBookmark,items=bookmarks(),selected=b.getAttribute('aria-pressed')!=='true',route=listeningRoute(attempt?.kind||view);
      if(route&&window.PracticeLibraryActions){
        b.disabled=true;
        try{if(!await window.PracticeLibraryActions.setListeningBookmark(route,id,username,selected))return;}
        catch(error){notify(error.message);return;}
        finally{b.disabled=false;}
      }else storage.put('ipt-listening-bookmarks:'+username,JSON.stringify(selected?[...items,id]:items.filter(x=>x!==id)));
      b.textContent=selected?'★':'☆';b.setAttribute('aria-pressed',String(selected));return;
    }
    if(b.dataset.libraryPage!==undefined){libraryPage=Math.max(0,Number(b.dataset.libraryPage));rememberContext(view);if(studio)renderPracticeCards();else return hub(view);return;}
    if(b.dataset.practiceMove!==undefined&&!(e.detail>1))return movePractice(Number(b.dataset.practiceMove),b);
    if(b.dataset.portal) { writeDraft();await saveAnswer(false);try{await saving;}catch{notify('Your answer has not saved. Retry before leaving.');return;}if(saveConflict)return;stopAudio();return returnToPortal(b.dataset.portal); }
    if(b.dataset.tab){writeDraft();stopAudio();await saveAnswer(false);try{await saving;}catch{notify('Your answer has not saved. Retry before leaving.');return;}if(saveConflict)return;return hub(b.dataset.tab);}
    if(b.dataset.start) return studio?openPracticeId(b.dataset.start,b):start(b.dataset.start,b);
    if(b.dataset.reattempt) return reattempt(b.dataset.reattempt,b);
    if(b.dataset.resume) return resume(b.dataset.resume,b);
    if(b.dataset.edit) return edit(b.dataset.edit);
    if(b.hasAttribute('data-random-practice'))return window.switchSection?.('practice-sets');
    if(b.hasAttribute('data-random-again'))return start(null,b,++navigationSerial,attempt.practiceSet);
    if(b.dataset.leave && await confirmAction('Leave this attempt?',supportedPractice()&&attempt.deadline==null?'Your answers stay saved in My attempts.':'Your saved answers remain in My attempts. The timer continues while you are away.','Save and exit')) {
      const kind=attempt?.kind; await saveAnswer(false); hub(kind==='mock'?'mocks':kind || 'sst');
      if(kind==='mock')returnToPortal('mock-tests');
    }
  });

  window.addEventListener('beforeunload',e=>{ if(attempt?.status==='active') {writeDraft();flushIntegrity();e.preventDefault();e.returnValue='';} });
  document.addEventListener('visibilitychange',()=>{if(document.hidden) {stopAudio();writeDraft();saveAnswer(false);} else {tick();flushIntegrity();}});
  window.addEventListener('online',()=>{if(responseClock()&&!beforeDeadline()){expiryRetry='';tick();}else saveAnswer(false);flushIntegrity();});
  window.addEventListener('storage',event=>{if(event.key==='pte_session_token') location.reload();});
  setInterval(()=>{if(attempt?.status==='active' && !moving && (!responseClock()||beforeDeadline())) saveAnswer(false);flushIntegrity();},15000);
  if(!inPortal) boot();
})();
