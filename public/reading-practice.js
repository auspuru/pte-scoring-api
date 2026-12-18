/* Reading is a native portal pane; it does not contact the former mock service. */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./reading-mock-tools') : root.ReadingMockTools,
    typeof module === 'object' && module.exports ? require('./reading-exam-player') : root.ReadingExamPlayer,
    typeof module === 'object' && module.exports ? require('./reading-session-timing') : root.ReadingSessionTiming,
    typeof module === 'object' && module.exports ? require('./reading-review') : root.ReadingReview,
    typeof module === 'object' && module.exports ? require('./practice-catalogue') : root.PracticeCatalogue,
    typeof module === 'object' && module.exports ? require('./practice-studio') : root.PracticeStudio);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReadingPractice = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (mock, exam, timing, review, catalogue, studio) {
  'use strict';
  const labels = { dropdown: 'Dropdown blanks', wordbank: 'Drag-and-drop blanks', reorder: 'Reorder paragraphs', mcsa: 'Single answer', mcma: 'Multiple answers' };
  const taskLabels = { ...labels, ...mock.extraLabels };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function score(q, answer = [], assessment) {
    const extra = mock.scoreExtra(q, answer, assessment);
    if (extra) return extra;
    const a = Array.isArray(answer) ? answer : [];
    const possible = q.type === 'mcsa' ? 1 : q.type === 'reorder' ? q.answers.length - 1 : q.answers.length;
    let earned = 0;
    if (q.type === 'mcsa') earned = a.length && a[0] === q.answer ? 1 : 0;
    else if (q.type === 'mcma') earned = Math.max(0, [...new Set(a)].reduce((n, x) => n + (q.answers.includes(x) ? 1 : -1), 0));
    else if (q.type === 'reorder') earned = q.answers.slice(0, -1).filter((x, i) => a.some((y, j) => x === y && a[j + 1] === q.answers[i + 1])).length;
    else earned = q.answers.filter((x, i) => x === a[i]).length;
    return { earned: Math.min(possible, earned), possible };
  }
  function diagnostic(sets) {
    // Two items per task type, drawn from different versions; no invented skill ratings.
    return Object.keys(labels).flatMap((type, i) => [0, 1].map((offset) => {
      const set = sets[(i + offset) % sets.length];
      const q = set.questions.filter(q => q.type === type)[offset] || set.questions.find(q => q.type === type);
      return { ...q, uid: set.id + ':' + q.id, reasoning: set.reasoning[q.id] || {} };
    }));
  }
  const COMPLETE_EVIDENCE='complete-evidence-v1';
  const completeEvidence=session=>session?.completionPolicy===COMPLETE_EVIDENCE;
  function report(questions, answers, assessments = {}, audioStates = {}, countUnanswered = false) {
    return Object.entries(taskLabels).map(([type, label]) => {
      const items = questions.filter(q => q.type === type);
      const points = items.map(q => {
        const p = score(q, answers[q.uid], assessments[q.uid]);
        return !countUnanswered && review.audioExcluded(q,answers[q.uid],audioStates[q.uid]) ? { ...p, earned: 0, excluded: true } : p;
      });
      return { type, label, count: items.length, earned: points.reduce((n,p)=>n+p.earned,0), possible: points.reduce((n,p)=>n+p.possible,0),
        gradedPossible: points.reduce((n,p)=>n+(p.pending || p.excluded ? 0 : p.possible),0),
        pending: points.filter(p=>p.pending).length, excluded: points.filter(p=>p.excluded).length };
    }).filter(row => row.count);
  }
  function totals(session) {
    const rows = report(session.questions, session.answers, session.assessments, session.audioStates, completeEvidence(session));
    const sum = key => rows.reduce((n,r)=>n+r[key],0);
    const earned = sum('earned'), possible = sum('gradedPossible');
    const pending=sum('pending');
    return { rows, earned, possible, pending, excluded: sum('excluded'), percent: possible && (!completeEvidence(session)||!pending) ? Math.round(earned/possible*100) : null };
  }
  function refreshSavedResults(reading=state) {
    let changed=false;
    for(const record of [reading.session,...reading.history,...reading.drafts].filter(s=>s?.done)) {
      const {earned,possible,percent,pending,excluded}=totals(record), result={earned,possible,percent,pending,excluded};
      if(Object.keys(result).some(key=>record[key]!==result[key])) {Object.assign(record,result);changed=true;}
      if(record.practiceUid) {
        const before=reading.practiceResults[record.practiceUid];
        if(!before || before.finishedAt<=record.finishedAt) {
          const next={...before,earned,possible,percent,finishedAt:record.finishedAt};
          if(JSON.stringify(before)!==JSON.stringify(next)){reading.practiceResults[record.practiceUid]=next;changed=true;}
        }
      }
    }
    return changed;
  }
  function storageKey(owner) { return 'ipt_reading_v1:' + encodeURIComponent(String(owner).trim().toLowerCase()); }
  function remaining(session, now = Date.now()) {
    if(Number.isFinite(session?.pausedRemainingSeconds)) return Math.max(0, Math.ceil(session.pausedRemainingSeconds));
    return session.deadline == null ? null : Math.max(0, Math.ceil((session.deadline - now) / 1000));
  }
  function parkSession(session=state?.session,{explicit=false}={}){
    if(!session||session.done||session.integrity?.protected&&!explicit||session.deadline==null||Number.isFinite(session.pausedRemainingSeconds))return false;
    const now=Date.now(),stage=timing.current(session);
    session.pausedRemainingSeconds=Math.max(0,Math.ceil((session.deadline-now)/1000));session.pausedAt=now;session.deadline=null;
    if(stage?.deadline!=null){stage.pausedRemainingSeconds=Math.max(0,Math.ceil((stage.deadline-now)/1000));stage.deadline=null;}
    if(explicit)session.manualPause=true;
    return true;
  }
  function resumeParkedSession(session=state?.session,{explicit=false}={}){
    if(!session||session.done||!Number.isFinite(session.pausedRemainingSeconds))return false;
    if(session.manualPause&&!explicit)return false;
    const now=Date.now(),stage=timing.current(session);
    session.deadline=now+session.pausedRemainingSeconds*1000;
    if(stage){const left=Number.isFinite(stage.pausedRemainingSeconds)?stage.pausedRemainingSeconds:session.pausedRemainingSeconds;stage.deadline=now+left*1000;delete stage.pausedRemainingSeconds;}
    delete session.pausedRemainingSeconds;delete session.pausedAt;delete session.manualPause;activeSince=now;return true;
  }
  let host, bank, owner = '', state, generation = 0, interval, selectedWord = '', saveNotice = '';
  let activeSince = 0, viewingQuestion = false, lastPersisted = 0, starting = false, speaker;
  let selectedParagraph = {}, examNotice = null;
  let startGeneration = 0;
  let cancelPreparation = null;
  let libraryView = null, practiceReview = null, requestSerial = 0, focusedQuestion = '';
  let pendingPracticeSave = '';
  const practiceSkill=type=>['hcs','hiw'].includes(type)?'listening':'reading';
  const practiceRoute=type=>practiceSkill(type)==='listening'?'listening-'+type+'-bank':'reading-'+type;
  function practiceQueue(s=state.session) {
    const items=practiceLibraries().find(l=>l.id===s?.questions?.[0]?.type)?.questions||[];
    const ids=s?.practiceContext?.queue;
    return studio.selectedQueue(items,ids,s?.practiceUid,'uid');
  }
  function questionChanged(s=state.session) {
    if(!s?.practiceUid)return;
    studio.pinNavigation?.(host,'.reading-actions');
    globalThis.PortalQuestionNavigation?.update({question:s.practiceUid,attempt:s.id,context:s.practiceContext});
    const key=s.id+':'+s.index+':'+s.done;
    if(focusedQuestion!==key){
      focusedQuestion=key;
      const heading=host?.querySelector?.('h2'),queue=practiceQueue(s),index=queue.findIndex(q=>q.uid===s.practiceUid);
      if(heading&&index>=0)heading.setAttribute('aria-label','Question '+(index+1)+' of '+queue.length+' in your selection');
      studio.focusQuestion?.(host);
    }
  }
  // Preparing every blank in the immutable bank on every toolbar render stalls navigation.
  // Keep only the catalogue here. Each attempt still receives its own shuffled question.
  let libraryBank, libraries;
  function practiceLibraries() {
    if (libraryBank !== bank) {
      libraries = catalogue ? catalogue.readingLibraries(bank) : bank.practiceLibraries;
      libraryBank = bank;
    }
    return libraries;
  }
  const isReadingPracticeMockId = id => /^reading-practice-mock-(?:[1-9]|1[0-5])$/.test(String(id || ''));
  let reviewView = { id: null, filter: 'all', type: 'all' };
  const pendingGrades = new Map();
  let nextSwtPollAt=0;
  const initialState = () => ({ session: null, history: [], drafts: [], practiceResults: {} });
  let lastSnapshot = null;
  let cloudStatus = null;
  const progressSync = () => globalThis.AccountProgress;
  function identity() { return typeof currentUserId !== 'undefined' ? String(currentUserId).trim().toLowerCase() : ''; }
  const durableSwt = session => completeEvidence(session) && !!progressSync() && !!authToken() && !!globalThis.crypto?.subtle;
  function authToken() { return typeof sessionToken !== 'undefined' ? sessionToken : null; }
  function readProgress(uid) {
    // Account hydration can recover cloud data even when the native cache is
    // unavailable (including an administrator opening a student's account).
    if (typeof localAccountProgress === 'function') return localAccountProgress(uid).readingProgress;
    if (typeof LocalStore !== 'undefined') return LocalStore.get(storageKey(uid));
    return JSON.parse(localStorage.getItem(storageKey(uid)) || 'null');
  }
  function writeProgress(uid, snapshot) {
    if (typeof LocalStore !== 'undefined') return LocalStore.set(storageKey(uid), snapshot);
    localStorage.setItem(storageKey(uid), JSON.stringify(snapshot));
    return true;
  }
  function persist() {
    if (!owner || identity() !== owner) return;
    if (progressSync()) {
      const stamped = progressSync().stampReading(state, lastSnapshot);
      // Keep session objects alive for in-flight assessment callbacks.
      if (state.session && stamped.session) Object.assign(state.session, stamped.session);
      state.sessionSelectedAt = stamped.sessionSelectedAt;
      state.history = stamped.history; state.drafts = stamped.drafts;
    }
    const snapshot = progressSync() ? progressSync().packReading(state) : state;
    const changed = JSON.stringify(snapshot) !== JSON.stringify(lastSnapshot);
    let localSaved = false;
    try { localSaved = writeProgress(owner, snapshot); saveNotice = cloudStatus?.text || (localSaved ? 'Saved on this device' : 'Saving your progress. Keep this page open.'); if (localSaved) lastPersisted = Date.now(); }
    catch (_) { saveNotice = 'Could not save on this device. Keep this page open.'; }
    if(localSaved&&pendingPracticeSave&&state.history.some(attempt=>attempt.id===pendingPracticeSave))pendingPracticeSave='';
    lastSnapshot = JSON.parse(JSON.stringify(snapshot));
    if (changed && typeof queueSync === 'function') queueSync({ localSaved });
    const el = host?.querySelector('[data-save-status]'); if (el) el.textContent = saveNotice;
    return localSaved;
  }
  function setSyncStatus(status, text) {
    cloudStatus = { status, text };
    saveNotice = text;
    const el = host?.querySelector('[data-save-status]'); if (el) el.textContent = text;
  }
  function receiveProgress(remote, uid) {
    if (!state || !progressSync() || owner !== String(uid).trim().toLowerCase() || owner !== identity()) return;
    const before = state.session, beforeView = before && JSON.stringify([before.id, before.index, before.done, before.answers, before.assessments]);
    const navigation = before && JSON.stringify([before.id, before.index, before.done]);
    const merged = progressSync().mergeReading(state, remote);
    // Recalculate display totals using the existing grader, never a sync rule.
    merged.history = merged.history.map(s => ({ ...s, ...totals(s) }));
    refreshSavedResults(merged);
    // Only preserve an existing session reference. Two empty sessions also have
    // matching optional IDs, but there is no object to update on the home page.
    if (before && merged.session && before.id === merged.session.id) { Object.assign(before, merged.session); merged.session = before; }
    state = merged;
    normalizeUntimedPractice(state.session);
    lastSnapshot = progressSync().packReading(state);
    try { writeProgress(owner, lastSnapshot); } catch (_) { /* The cloud copy remains available. */ }
    if(practiceReview){
      const saved=practiceReview.saved;
      const updated=saved&&completedRecords(practiceReview.uid).find(record=>record.id===saved.id);
      if(updated&&JSON.stringify([saved.answers,saved.assessments])!==JSON.stringify([updated.answers,updated.assessments])){
        practiceReview.saved=updated;renderPracticeReview({focus:false});
      }
      return;
    }
    const afterView = state.session && JSON.stringify([state.session.id, state.session.index, state.session.done, state.session.answers, state.session.assessments]);
    const moved = navigation !== (state.session && JSON.stringify([state.session.id, state.session.index, state.session.done]));
    if (beforeView !== afterView && !host.hidden && viewingQuestion && (moved || !document.activeElement?.matches?.('textarea,input'))) {
      cancelAudio(); render();
    } else if (!viewingQuestion && !host.hidden) renderHomeView();
    resumeSwtAssessments();
  }
  function recordTime() {
    const s = state?.session;
    if (s && !s.done && !s.manualPause && activeSince && viewingQuestion && !host.hidden && !document.hidden) {
      const q = s.questions[s.index];
      const end = s.deadline == null ? Date.now() : Math.min(Date.now(), s.deadline);
      s.times[q.uid] = (s.times[q.uid] || 0) + Math.max(0, end - activeSince);
    }
    activeSince = Date.now();
  }
  function reset() {
    cancelPreparation?.();
    document.removeEventListener?.('visibilitychange', visibilityChanged);
    clearInterval(interval); interval = null; generation++; owner = ''; state = null; selectedWord = ''; activeSince = 0;
    lastSnapshot = null;
    starting = false; pendingGrades.clear(); nextSwtPollAt=0; cancelAudio(); setExamMode(false); selectedParagraph = {}; examNotice = null;
    savingNavigation=null;requestSerial++; libraryView=null; practiceReview=null; pendingPracticeSave=''; focusedQuestion=''; reviewView={id:null,filter:'all',type:'all'};
    if (host) host.replaceChildren();
  }
  function setExamMode(enabled) {
    const active = enabled && !host?.hidden;
    host?.classList?.toggle('reading-exam-active',active);
    document.body?.classList?.toggle('reading-exam-open',active);
    if (typeof window !== 'undefined') window.PortalExamMode?.set('reading', active, host, active && state?.session?.integrity?.protected ? {
      onEvent(event) {
        const session=state?.session;
        if(!session || session.done) return;
        session.integrity.events=[...(session.integrity.events||[]),{...event,questionIndex:session.index}].slice(-200); persist();
      },
      onLock() { recordTime(); cancelAudio(); persist(); },
      onResume() { if(!expireSession())renderSession(); }
    } : null);
  }
  function leave() {
    cancelPreparation?.();
    savingNavigation=null;requestSerial++;startGeneration++;starting=false;
    if(practiceReview)speaker?.cancel();
    else {recordTime();parkSession();if(!state?.session?.manualPause)cancelAudio();}
    practiceReview=null;viewingQuestion=false;setExamMode(false);examNotice=null;persist();
  }
  async function showRequested(request) {
    if(request.context)libraryView=request.context;
    if(request.library&&request.libraryId)return browseLibrary(request.libraryId);
    if (request.attemptId) {
      const saved = [state.session,...state.history,...state.drafts].find(a=>a?.id===request.attemptId);
      if (!saved || (request.feedback && (!saved.done || !saved.practiceUid)) || (request.practiceUid && saved.practiceUid !== request.practiceUid) || (request.libraryId && saved.questions?.[0]?.type !== request.libraryId)) {
        if (request.libraryId) browseLibrary(request.libraryId);
        else home();
        const notice=document.createElement('p');notice.setAttribute('role','status');notice.textContent='This saved result is unavailable. Refresh My Progress and try again.';host.prepend(notice);return;
      }
      if (saved.done && saved.practiceUid) return openPracticeReview(saved.practiceUid,saved,request.context);
      practiceReview=null;
      if (saved.practiceUid) state.drafts=state.drafts.filter(a=>a.id!==saved.id);
      if (state.session?.id===saved.id) { if(request.context&&state.session.practiceUid)state.session.practiceContext={...request.context};if(resumeParkedSession(state.session))persist(); return render(); }
      if (state.session && !state.session.done) { parkSession(state.session); state.drafts=[state.session,...state.drafts.filter(a=>a.id!==state.session.id)]; }
      cancelAudio();
      state.session=JSON.parse(JSON.stringify(saved));if(request.context&&state.session.practiceUid)state.session.practiceContext={...request.context};repairSession(state.session);resumeParkedSession(state.session);persist();render();resumeSwtAssessments();return;
    }
    if(request.feedback&&request.practiceUid){
      const library=practiceLibraries().find(item=>item.id===request.libraryId);
      if(request.libraryId&&!library?.questions?.some(item=>item.uid===request.practiceUid)){
        browseLibrary(request.libraryId);
        const notice=document.createElement('p');notice.setAttribute('role','status');
        notice.textContent='This question is unavailable in this task.';host.prepend(notice);
        return;
      }
      return openPracticeReview(request.practiceUid,null,request.context);
    }
    practiceReview=null;
    if (request.practiceUid) {
      const target=practiceLibraries().flatMap(l=>l.questions||[]).find(item=>String(item.uid)===String(request.practiceUid));
      if(!target){home();const notice=document.createElement('p');notice.setAttribute('role','status');notice.textContent='This assigned practice question is unavailable.';host.prepend(notice);return;}
      if(state.session?.practiceUid===target.uid&&!state.session.done){if(resumeParkedSession(state.session))persist();return render();}
      if(state.session&&!state.session.done){parkSession(state.session);state.drafts=[state.session,...state.drafts.filter(a=>a.id!==state.session.id)];persist();}
      if(request.navigation){
        const saved=[state.session,...state.drafts].filter(a=>a?.practiceUid===target.uid&&!a.done).sort((a,b)=>b.startedAt-a.startedAt)[0];
        if(saved)return showRequested({attemptId:saved.id,context:request.context});
        return browseLibrary(target.type,undefined,undefined,target.uid);
      }
      speaker?.unlock();
      return start('practice',target.uid);
    }
    if (request.libraryId) {
      return browseLibrary(request.libraryId);
    }
    if (request.mockId) {
      home();
      if (!bank.mockCatalogue.some(m => m.id === request.mockId) && !isReadingPracticeMockId(request.mockId)) return;
      if (state.session && !state.session.done) { parkSession(state.session); state.drafts=[state.session,...state.drafts.filter(a=>a.id!==state.session.id)]; persist(); }
      speaker?.unlock();
      return start(request.mockId);
    }
    if (request.history || (request.mockOnly && state.session?.practiceUid)) return home();
    if(state.session&&!state.session.done&&resumeParkedSession(state.session))persist();
    return render();
  }
  async function open(request = {}) {
    if (cancelPreparation) leave();
    const nextOwner = identity();
    if (!nextOwner) return;
    if (owner === nextOwner && state && bank) {
      const serial = ++requestSerial;
      if (typeof resumeAccountSync === 'function') await resumeAccountSync();
      if (serial !== requestSerial || owner !== nextOwner || nextOwner !== identity() || !state || host.hidden) return;
      const explicitReview=request.feedback||request.attemptId&&[state.session,...state.history].some(saved=>saved?.id===request.attemptId&&saved.done&&saved.practiceUid);
      activeSince = Date.now(); if(!explicitReview)tick(); await showRequested(request); return;
    }
    reset(); owner = nextOwner; host = document.getElementById('readingPane');
    const serial = ++requestSerial;
    const requestGeneration = generation;
    host.innerHTML = '<div class="reading-card" role="status">Preparing your reading practice…</div>';
    try {
      if (!bank) {
        const response = await fetch('reading-bank.json?v=8', { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw Error('Unable to load question bank');
        bank = await response.json();
      }
      if (serial !== requestSerial || requestGeneration !== generation || nextOwner !== identity() || host.hidden) return;
      state = initialState();
      try {
        const raw = readProgress(owner);
        const saved = progressSync() ? progressSync().unpackReading(raw) : raw;
        if (saved && Array.isArray(saved.history)) {
          state.history = saved.history;
          state.drafts = saved.drafts || [];
          state.sessionSelectedAt = saved.sessionSelectedAt || saved.session?.startedAt || 0;
          state.practiceResults = saved.practiceResults && typeof saved.practiceResults==='object' && !Array.isArray(saved.practiceResults) ? saved.practiceResults : {};
          if (saved.session && Array.isArray(saved.session.questions) && saved.session.questions.length && Number.isInteger(saved.session.index) && saved.session.index >= 0 && saved.session.index < saved.session.questions.length && saved.session.answers && saved.session.times) state.session = saved.session;
        }
        lastSnapshot = progressSync() ? progressSync().packReading(state) : JSON.parse(JSON.stringify(state));
        saveNotice = cloudStatus?.text || 'Progress is saved on this device';
      } catch (_) { saveNotice = 'Saved progress could not be restored on this device'; }
      if (state.session) repairSession(state.session);
      if(refreshSavedResults())persist();
      host.onclick = click; host.onchange = change; host.oninput = input;
      host.onkeydown = event => {
        if(event.key==='Escape'&&(practiceReview||state?.session?.done)){
          const card=event.target.closest('[data-review-question]');
          if(card?.querySelector('[data-review-blank-feedback]:not([hidden])')){closeWordFeedback(card,true);event.preventDefault();}
        }
      };
      speaker ||= mock.createSpeaker(globalThis, audioState);
      document.addEventListener?.('visibilitychange', visibilityChanged);
      host.ondragstart = dragStart; host.ondragover = dragOver; host.ondrop = drop;
      await showRequested(request); resumeSwtAssessments(); interval = setInterval(tick, 1000); activeSince = Date.now(); tick();
      if (typeof queueSync === 'function' && (state.session || state.history.length || Object.keys(state.practiceResults).length)) queueSync();
      if (typeof resumeAccountSync === 'function') resumeAccountSync();
    } catch (_) {
      if (requestGeneration !== generation) return;
      host.innerHTML = '<div class="reading-card" role="alert"><h2>Reading could not load</h2><p>Your writing workspace is still available.</p><button class="portal-button" data-action="reload">Try again</button></div>';
      host.onclick = () => { reset(); open(request); };
    }
  }
  function normalizeUntimedPractice(s) {
    if (!s || s.done || !s.practiceUid || s.practiceTiming?.mode !== 'untimed') return;
    s.practiceTiming = { mode: 'untimed' };
    s.deadline = null;
    delete s.pausedRemainingSeconds;
    delete s.pausedAt;
  }
  function repairSession(s) {
    normalizeUntimedPractice(s);
    s.assessments ||= {}; s.audioStates ||= {};
    s.flags = Array.isArray(s.flags) ? s.flags : [];
    s.checked = Array.isArray(s.checked) ? s.checked : [];
    for (const [uid,item] of Object.entries(s.assessments)) if (item.status === 'working' && !pendingGrades.has(s.id+':'+uid)) { item.status = 'error'; item.interrupted = true; item.message = 'The previous grading request was interrupted. Retry your saved response.'; }
    for (const item of Object.values(s.audioStates)) if (['countdown','loading','playing'].includes(item.status)) { item.status = 'error'; item.message = 'Audio was interrupted. Select Play audio when you are ready.'; }
  }
  function questionList(set) { return set.questions.map(q => mock.strengthenFib({ ...q, uid: set.id + ':' + q.id, reasoning: set.reasoning[q.id] || {} }, 'practice-set:'+set.id+':'+q.id)); }

  function prepareReading(title, plan, timed) {
    const items = {};
    for (const question of plan.questions) {
      const label = taskLabels[question.type];
      items[label] = (items[label] || 0) + 1;
    }
    const audio = plan.questions.some(mock.isAudio);
    const stages = plan.stages?.map(stage => stage.name + ' (' + stage.minutes + ' min)').join(', ');
    return new Promise(resolve => {
      const finish = accepted => {
        if (cancelPreparation !== cancel) return;
        cancelPreparation = null;
        cleanup();
        resolve(accepted);
      };
      const cancel = () => finish(false);
      const cleanup = window.IPTPrep.mount(host, {
        title, mic:false, intro:false, audio,
        volume:speaker?.getVolume(), onVolume:value=>speaker?.setVolume(value),
        sections:[{name:audio?'Integrated Reading & Listening':'Reading', items, seconds:timed ? plan.minutes * 60 : undefined}],
        timing:stages || (timed ? 'The countdown covers the whole section.' : 'Work at your own pace.'),
        controls:'Fullscreen is required. Next locks your answer. Use Pause mock to save your position before leaving.',
        onStart:()=>finish(true), onCancel:cancel
      });
      cancelPreparation = cancel;
    });
  }
  async function start(mode, practiceUid, skipAudio=false) {
    if (starting || !owner || identity() !== owner) return;
    const preset = bank.mockCatalogue?.find(item => item.id === mode);
    const set = bank.sets.find(s => s.id === (preset?.setId || host.querySelector('#readingSet')?.value)) || bank.sets[0];
    const type = host.querySelector('#readingType')?.value || 'all';
    const timed = practiceUid ? libraryView?.timed === true : preset ? preset.timed : mode !== 'practice' || host.querySelector('#readingTimed')?.checked;
    const ticket = generation, startedOwner = owner, token = authToken();
    const startTicket = ++startGeneration;
    starting = true;
    const status = host.querySelector('[data-start-status]');
    if (status) status.textContent = mode === 'full' || preset || isReadingPracticeMockId(mode) ? 'Preparing your mock test…' : 'Preparing your question…';
    try {
      let swtPassages;
      if (mode === 'full' || preset && preset.kind!=='reading-blanks') {
        const valid = p => p && p.id != null && typeof p.text === 'string' && p.text.length > 100 && p.keyElements && Object.values(p.keyElements).some(value => typeof value === 'string' && value.trim());
        const unique = items => { const ids = new Set(), texts = new Set(); return items.filter(valid).filter(p => { const id=String(p.id), text=p.text.trim().replace(/\s+/g,' ').toLowerCase(); if(ids.has(id)||texts.has(text))return false;ids.add(id);texts.add(text);return true; }); };
        let available = unique(typeof passages !== 'undefined' && Array.isArray(passages) ? passages : []);
        if (available.length < 2) {
          const response = await fetch((typeof API_URL !== 'undefined' ? API_URL : '') + '/api/passages', { signal: AbortSignal.timeout(15000) });
          if (!response.ok) throw Error('The SWT passage could not load. Please try again.');
          const data = await response.json();
          available = unique([...available, ...(Array.isArray(data) ? data : data.passages || [])]);
        }
        if (available.length < 2) throw Error('Two different SWT passages are required. Please try again.');
        available.sort((a,b)=>String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
        const first = preset ? preset.swtOffset % available.length : Date.now() % available.length;
        swtPassages = [available[first], available[(first + 1) % available.length]];
      }
      if (ticket !== generation || startTicket !== startGeneration || startedOwner !== identity() || token !== authToken()) return;
      let plan = mock.compose(bank, mode, set.id, swtPassages);
      if (mode === 'diagnostic') plan = { questions: diagnostic(bank.sets), minutes: 15, name: 'Reading diagnostic' };
      if (mode === 'practice') {
        const questions = questionList(set).filter(q => type === 'all' || q.type === type);
        plan = { questions, minutes: questions.length * 2, name: labels[type] || 'Mixed reading practice' };
        if(practiceUid){
          const q=practiceLibraries().flatMap(l=>l.questions).find(item=>item.uid===practiceUid);
          if(!q)throw Error('This practice question is unavailable.');
          plan={questions:[{...q}],minutes:2,name:q.title};
        }
      }
      const protection = typeof window !== 'undefined' ? window.PortalExamMode : null;
      const protectedMock = exam.isExam({mode}) && typeof protection?.prepare === 'function';
      const name = catalogue?.readingMocks(bank).find(m=>m.id===mode)?.title || plan.name;
      const prepare = exam.isExam({mode}) && typeof window !== 'undefined' && !!window.IPTPrep?.mount;
      if (prepare) {
        const accepted = await prepareReading(name, plan, timed);
        if (ticket !== generation || startTicket !== startGeneration || startedOwner !== identity() || token !== authToken()) return;
        if (!accepted) {
          starting = false;
          return typeof switchSection === 'function' ? switchSection('mock-tests') : home();
        }
        speaker?.unlock();
      }
      if (protectedMock && !await protection.prepare('reading',host,{immediate:prepare})) {
        if (prepare && startTicket === startGeneration && ticket === generation) {
          starting = false;
          return typeof switchSection === 'function' ? switchSection('mock-tests') : home();
        }
        return;
      }
      if (ticket !== generation || startTicket !== startGeneration || startedOwner !== identity() || token !== authToken()) return;
      const startedAt = Date.now();
      cancelAudio();
      const preparedQuestions = mock.prepareQuestions(plan.questions, startedAt + ':' + mode);
      const session = { id: startedAt.toString(36) + '-' + Math.random().toString(36).slice(2,8), mode, name, formatVersion: bank.version, questions: preparedQuestions, index: 0, answers: {}, assessments: {}, audioStates: {}, times: {}, flags: [], startedAt, deadline: timed ? startedAt + plan.minutes * 60000 : null, done: false, checked: [] };
      if(protectedMock) session.integrity={protected:true,events:[]};
      timing.initialise(session, plan.stages, startedAt);
      if (state.session && !state.session.done) state.drafts = [state.session, ...(state.drafts || []).filter(s => s.id !== state.session.id)];
      state.session = session;
      if(!practiceUid)session.completionPolicy=COMPLETE_EVIDENCE;
      if(practiceUid){
        session.practiceUid=practiceUid;
        // Historical HCS/HIW use the earlier Reading player and its fixed audio
        // sequence. The current Listening bank owns the new audio practice flow.
        if(mock.isAudio(preparedQuestions[0])){
          if(skipAudio)session.audioSkipAvailable=true;
        }else session.practiceTiming={mode:timed?'timed':'untimed'};
        const context=libraryView?.id===preparedQuestions[0].type?libraryView:null;
        session.practiceContext=context?{...context,queue:context.queue||libraryQuestions().map(q=>q.uid),selectedUid:practiceUid}:null;
      }
      libraryView=null;
      selectedWord = ''; selectedParagraph = {}; examNotice = null; activeSince = Date.now(); persist(); render();
    } catch (error) {
      if (ticket === generation && startTicket === startGeneration) setExamMode(false);
      if (ticket === generation && startTicket === startGeneration && startedOwner === identity() && status) status.textContent = error.message || 'This mock could not start. Please try again.';
    } finally { if (ticket === generation && startTicket === startGeneration) starting = false; }
  }
  function home() {
    if (starting && !viewingQuestion) return;
    leave(); libraryView=null;
    const date = value => Number.isFinite(Number(value)) && Number(value)>0
      ? new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Australia/Brisbane'}).format(new Date(Number(value)))+' AEST'
      : 'Date unavailable';
    const recent=state.history.map((r,i)=>({r,i})).filter(({r})=>!r.practiceUid && r.done);
    if(state.session?.done&&!state.session.practiceUid&&!recent.some(({r})=>r.id===state.session.id))recent.push({r:state.session,i:null});
    recent.sort((a,b)=>(Number(b.r.finishedAt)||0)-(Number(a.r.finishedAt)||0));
    const drafts=(state.drafts||[]).map((r,i)=>({r,i})).filter(({r})=>!r.practiceUid&&!r.done);
    const current=state.session&&!state.session.practiceUid&&!state.session.done?state.session:null;
    const resultRow=({r,i},position)=>`<li class="reading-attempt-row ${position===0?'reading-attempt-latest':''}" data-saved-mock="${escape(r.id)}"><div class="reading-attempt-copy"><span class="reading-attempt-status">${completeEvidence(r)&&r.pending?'Assessing':position===0?'Latest completed mock':'Completed'}</span><h3>${escape(r.name)}</h3><p>Completed ${escape(date(r.finishedAt))}</p><p>${r.questions.length} questions${r.pending?' · Assessment pending':''}</p></div><div class="reading-attempt-result"><strong>${completeEvidence(r)&&r.pending?'Pending':r.possible?r.earned+'/'+r.possible:'—'}</strong><span>${completeEvidence(r)&&r.pending?'Assessment in progress':'graded points'}</span><button class="portal-button" ${i===null?'data-action="resume"':`data-history="${i}"`} aria-label="View result: ${escape(r.name)}, ${escape(date(r.finishedAt))}">View result →</button></div></li>`;
    host.innerHTML=`<button class="portal-button" data-action="mock-home">← Mock Tests</button><div class="reading-home-heading"><div><h2>Reading mock attempts</h2><p>Completed mocks are listed newest first. Open a result to see your answers and feedback.</p></div><div class="reading-sound-inline"><button class="portal-button" data-action="soundcheck"><span aria-hidden="true">♫</span> Check sound</button><span data-sound-status role="status"></span></div></div>
      <p data-start-status role="status" aria-live="polite"></p>
      <section class="reading-attempt-section" aria-labelledby="reading-completed-title"><h3 id="reading-completed-title">Completed mocks <span>(${recent.length})</span></h3><p class="reading-attempt-timezone">Dates and times are shown in Brisbane time (AEST).</p>${recent.length?`<ul class="reading-attempt-list" data-reading-recent-results>${recent.map(resultRow).join('')}</ul>`:'<p>No completed mocks yet. Your results will appear here after submission.</p>'}</section>
      ${current||drafts.length?`<section class="reading-attempt-section" aria-labelledby="reading-progress-title"><h3 id="reading-progress-title">In progress</h3><ul class="reading-attempt-list">${current?`<li class="reading-attempt-row"><div class="reading-attempt-copy"><span class="reading-attempt-status">Not submitted</span><h3>${escape(current.name)}</h3><p>Question ${current.index+1} of ${current.questions.length}${Number.isFinite(current.pausedRemainingSeconds)?' · Timer paused':current.deadline==null?' · Saved with the previous untimed format':''}</p></div><button class="portal-button" data-action="resume" aria-label="Continue mock: ${escape(current.name)}">Continue mock →</button></li>`:''}${drafts.map(({r,i})=>`<li class="reading-attempt-row"><div class="reading-attempt-copy"><span class="reading-attempt-status">Not submitted</span><h3>${escape(r.name)}</h3><p>Question ${r.index+1} of ${r.questions.length}</p></div><button class="portal-button" data-draft="${i}" aria-label="Continue mock: ${escape(r.name)}">Continue mock →</button></li>`).join('')}</ul></section>`:''}
      <details class="reading-home-help"><summary>Before you start</summary><p>Mocks require fullscreen. Leaving the test window locks the questions and records an interruption. The timer continues while you are away.</p></details>`;
  }
  function seenBefore(q) {
    if (!q) return false;
    if (state?.practiceResults?.[q.uid]) return true;
    return (state?.history || []).some(session => session?.id !== state?.session?.id && (session.questions || []).some(item =>
      (q.uid && item.uid === q.uid) || (!q.uid && q.id && item.id === q.id)));
  }
  function sourceMeta(q) {
    const prediction=q?.predictionSource, pattern=q?.patternSource;
    if(!prediction&&!pattern)return '';
    const seen=seenBefore(q), src=prediction||pattern;
    const status=prediction?(seen?'Revision':'Unseen prediction'):(seen?'Revision':'Original IPT practice');
    const origin=prediction
      ? [src.week,src.contentStatus==='adapted'?'Adapted practice':src.contentStatus].filter(Boolean).join(' · ')
      : ['IPT Brisbane',src.kind==='original-pattern-derived'?'Pattern-derived original':src.contentStatus].filter(Boolean).join(' · ');
    const reviewed=src.lastReviewed||src.checkedAt;
    return [status,origin,reviewed?'Reviewed '+reviewed:''].filter(Boolean).join(' · ');
  }

  function questionRecords(uid){return [...new Map([state.session,...(state.drafts||[]),...state.history].filter(a=>a?.practiceUid===uid).map(a=>[a.id,a])).values()].sort((a,b)=>b.startedAt-a.startedAt);}
  function completedRecords(uid) {
    return questionRecords(uid).filter(record=>record.done).sort((a,b)=>(b.finishedAt||b.startedAt)-(a.finishedAt||a.startedAt));
  }
  function readingSearchRank(q, rank) {
    const texts=[q.passage,q.audioText,q.prompt];
    if(q.type==='dropdown'||q.type==='wordbank'){
      texts.push(String(q.passage??'').replace(/\[\[(\d+)\]\]/g,(_,n)=>q.answers?.[n-1]||''));
    }
    if(q.type==='reorder'){
      const paragraphs=new Map(q.items.map(item=>[item.key,item.text]));
      texts.push(...paragraphs.values(),q.items.map(item=>item.text).join(' '),q.answers.map(key=>paragraphs.get(key)).join(' '));
    }
    return Math.max(...texts.map(text=>rank(text)));
  }
  function libraryQuestions() {
    const library=practiceLibraries().find(l=>l.id===libraryView?.id),status=libraryView?.status||'all';
    const {query,rank}=studio.createTextMatcher(libraryView?.query);
    const questions=(library?.questions||[]).map((q,i)=>{
      const number=studio.matchesQuestionNumber(query,i+1);
      const content=query&&number===null?readingSearchRank(q,rank):0;
      const match=number??(!query||!!content||!!rank([i+1,q.title,q.label,q.topic,q.id].join(' '))||q.choices?.some(choice=>rank(choice,false)));
      return {q,match,content};
    });
    const bestMatch=questions.reduce((best,{content})=>Math.max(best,content),0);
    const preferPassage=query.split(/\s+/).length>=5&&bestMatch>=2;
    return questions.filter(({q,match,content})=>{
      if(!match||(preferPassage&&content!==bestMatch))return false;
      const rows=questionRecords(q.uid);
      return status==='all'||status==='new'&&!rows.length||status==='done'&&rows.some(a=>a.done)||status==='draft'&&rows.some(a=>!a.done);
    }).map(({q})=>q);
  }
  function readingPassagePreview(q,query,rank) {
    if(!query)return null;
    if(q.type==='reorder'){
      const paragraph=q.items.find(item=>rank(item.text,false))||q.items.find(item=>rank(item.text))||q.items[0];
      return studio.passagePreview(paragraph?.text,query,'Read paragraph');
    }
    return studio.passagePreview(q.passage?studio.maskPassageBlanks(q.passage):q.prompt,query);
  }
  function libraryList() {
    const questions=libraryQuestions(),numbers=new Map((practiceLibraries().find(l=>l.id===libraryView.id)?.questions||[]).map((q,i)=>[q.uid,i+1]));
    const {query,rank}=studio.createTextMatcher(libraryView?.query);
    return studio.libraryRows(questions.map(q=>{
      const drafts=questionRecords(q.uid).filter(a=>!a.done),draft=drafts[0],completed=completedRecords(q.uid),latest=completed[0];
      const feedback=latest?'<button type="button" class="portal-button" data-reading-review="'+escape(latest.id)+'" data-reading-review-uid="'+escape(q.uid)+'">View feedback</button>':'';
      const practice='<button type="button" class="portal-button primary" data-practice-uid="'+escape(q.uid)+'">'+(latest||draft?'Reattempt':'Practise →')+'</button>';
      const resume=draft?'<button type="button" class="portal-button practice-library-resume" data-reading-resume="'+escape(draft.id)+'">Resume draft</button>':'';
      return {id:q.id,key:q.uid,number:numbers.get(q.uid),title:q.title||q.label,passage:readingPassagePreview(q,query,rank),status:latest||draft?(latest?'Completed':'In progress')+' · '+completed.length+' submitted'+(draft?' · '+drafts.length+(drafts.length===1?' draft':' drafts'):''):'Not attempted',actions:practice+resume+feedback};
    }));
  }
  function browseLibrary(id, query, page, selectedUid) {
    const library=practiceLibraries().find(l=>l.id===id);if(!library)return;
    const prior=libraryView?.id===id?libraryView:state.session?.practiceContext?.id===id?state.session.practiceContext:null;
    query=query??prior?.query??'';page=page??prior?.page??0;
    leave();libraryView={...prior,id,query,page,selectedUid:selectedUid||prior?.selectedUid};
    globalThis.PortalQuestionNavigation?.update({library:true,context:libraryView});
    const matches=r=>r.practiceUid&&r.questions?.[0]?.type===id;
    const drafts=(state.drafts||[]).map((r,i)=>({r,i})).filter(({r})=>matches(r));
    const history=state.history.map((r,i)=>({r,i})).filter(({r})=>matches(r));
    const saved=(matches(state.session||{})&&!state.session.done?`<div class="portal-resume"><strong>${escape(state.session.name)}</strong><button class="portal-button" data-action="resume">Continue question</button></div>`:'')
      + (drafts.length?`<details class="reading-home-help"><summary>Saved question drafts <span>${drafts.length}</span></summary><ul class="reading-history">${drafts.map(({r,i})=>`<li><strong>${escape(r.name)}</strong><button class="portal-button" data-draft="${i}">Continue</button></li>`).join('')}</ul></details>`:'')
      + (history.length?`<details class="reading-home-help"><summary>Question attempts <span>${history.length}</span></summary><ul class="reading-history">${history.map(({r,i})=>`<li><div><strong>${escape(r.name)}</strong><span>${r.earned}/${r.possible} points</span></div><button class="portal-button" data-history="${i}">Review</button></li>`).join('')}</ul></details>`:'');
    const reading=practiceSkill(id)==='reading';
    const timingHelp=reading?'<span id="reading-practice-timing-help">Turn on for a countdown. Turn off to practise without a time limit.</span>':'';
    const timerOption='<label class="practice-library-timer"><input type="checkbox" role="switch" data-reading-library-timed '+(libraryView.timed===true?'checked':'')+(reading?' aria-describedby="reading-practice-timing-help"':'')+'> Timed</label>'+timingHelp;
    host.innerHTML=studio.wrap(practiceSkill(id),practiceRoute(id),studio.questionLibrary({skill:reading?'Reading':'Listening',task:practiceRoute(id),title:library.name,total:libraryQuestions().length,searchAttrs:'data-library-search',searchPlaceholder:reading?'Title, passage text or #number':'Title, transcript or #number',search:query,filterAttrs:'data-library-status',filter:libraryView.status||'all',rowsAttrs:'data-library-list',rowsClass:'reading-library-rows',rows:libraryList(),options:timerOption,extras:saved+'<p data-start-status role="status" aria-live="polite"></p>'}));
    if(practiceSkill(id)==='listening'){const source=document.createElement?.('p');if(source){source.className='reading-note';source.innerHTML='Question source: Earlier bank · <button type="button" class="portal-button" data-action="current-listening-bank">Current bank</button>';host.querySelector?.('.practice-library-extras')?.prepend(source);}}
    const row=[...(host.querySelectorAll?.('[data-question-key]:not([hidden])')||[])].find(node=>node.dataset.questionKey===libraryView.selectedUid);
    const action={feedback:'[data-reading-review]',resume:'[data-reading-resume]',practice:'[data-practice-uid]'}[libraryView.selectedAction];
    const selected=(action&&row?.querySelector(action))||row?.querySelector('[data-reading-review], [data-practice-uid]');
    selected?.setAttribute('aria-current','true');selected?.focus({preventScroll:true});
    if(Number.isFinite(libraryView.scrollTop))host.scrollTop=libraryView.scrollTop;const rows=host.querySelector?.('[data-library-list]');if(rows)rows.scrollTop=libraryView.libraryScrollTop||0;
    if(Number.isFinite(libraryView.scrollY))globalThis.scrollTo?.(0,libraryView.scrollY);
  }
  function refreshLibraryList() { const node=host.querySelector('[data-library-list]');if(node)node.innerHTML=libraryList();const count=host.querySelector?.('.practice-library-count');if(count)count.textContent=libraryQuestions().length+' questions'; }
  function renderHomeView() { if(starting)return;if(libraryView)browseLibrary(libraryView.id,libraryView.query,libraryView.page);else home(); }
  function captureLibrary(uid,selectedAction) {
    if(!libraryView)return null;
    return {...libraryView,queue:studio.libraryQueue(host,libraryQuestions().map(q=>q.uid)),scrollTop:host.scrollTop||0,
      libraryScrollTop:host.querySelector?.('[data-library-list]')?.scrollTop||0,scrollY:globalThis.scrollY||0,selectedUid:uid,selectedAction};
  }
  function readingPracticeToolbar(s) {
    const items=practiceQueue(s),index=items.findIndex(q=>q.uid===s.practiceUid),q=s.questions[s.index]||s.questions[0];
    const bankNumber=(practiceLibraries().find(l=>l.id===q.type)?.questions.findIndex(item=>item.uid===s.practiceUid)??-1)+1;
    return readingToolbar(q.type,bankNumber,index,items.length,'Reattempt',{mode:timeModeText(s),status:s.done?'Completed':'In progress'});
  }
  function readingToolbar(type,bankNumber,index,total,action,details={}){
    return studio.questionToolbar({title:taskLabels[type],bankNumber,position:index<0?'Choose a question from the list':'Question '+(index+1)+' of '+total,...details,
      className:'reading-actions reading-practice-dock',
      actions:'<button class="portal-button" data-move="-1" '+(index<=0?'disabled':'')+'>Previous</button>'
        +'<button class="portal-button" data-action="home">Question list</button>'
        +'<button class="portal-button reading-next-action" data-move="1" '+(index<0||index>=total-1?'disabled':'')+'>Next</button>'
        +'<button class="portal-button practice-reattempt" data-action="retry-question">'+action+'</button>'});
  }
  function readingQuestionHistory(s, submittedOnly) {
    const unique=new Map();for(const a of [state.session,...state.history,...(state.drafts||[])])if(a?.practiceUid===s.practiceUid&&(!submittedOnly||a.done)&&!unique.has(a.id))unique.set(a.id,a);
    const ordered=[...unique.values()].sort((a,b)=>a.startedAt-b.startedAt);
    return studio.attemptHistory(ordered.map((a,i)=>({a,i})).filter(({a})=>a.id!==s.id).reverse().map(({a,i})=>({id:a.id,label:'Attempt '+(i+1),mode:timeModeText(a),status:a.done?'Completed':'Saved draft',actions:'<button class="portal-button" data-saved-practice-attempt="'+escape(a.id)+'">'+(a.done?'Answer &amp; feedback':'Open saved attempt')+'</button>'})),{label:submittedOnly?'Other submissions':'Previous attempts'});
  }
  function openPracticeReview(uid, saved, context) {
    const q=saved?.questions?.[0] || practiceLibraries().flatMap(l=>l.questions).find(item=>item.uid===uid);
    if(!q || saved && (saved.practiceUid!==uid || !saved.done))return;
    const scope=context;
    const prior=scope?.id===q.type?{...scope,selectedUid:uid}:null;
    if(viewingQuestion)leave();
    else speaker?.cancel();
    libraryView=null;focusedQuestion='';
    practiceReview={uid, type:q.type, context:prior, saved};
    renderPracticeReview();
  }
  function renderPracticeReview({focus=true}={}) {
    const {uid,type,context,saved}=practiceReview;
    const items=practiceLibraries().find(l=>l.id===type)?.questions||[];
    const queue=studio.selectedQueue(items,context?.queue,uid,'uid');
    const index=queue.findIndex(q=>q.uid===uid);
    const bankIndex=items.findIndex(q=>q.uid===uid);
    const item=saved?review.models(saved,score)[0]:null;
    const title=item?.q.title || items[bankIndex]?.title || saved?.name;
    const task=taskLabels[type];
    const status=item?{pending:'Awaiting assessment',excluded:'Feedback unavailable',unanswered:'Unanswered',correct:'Correct',review:'To improve'}[item.status]:'No submitted response yet';
    const mark=item&&!['pending','excluded'].includes(item.status)?item.points.earned+'/'+item.points.possible+' points':null;
    const header=studio.feedbackHeading({task,number:bankIndex<0?null:bankIndex+1,title});
    const navigation=readingToolbar(type,bankIndex+1,index,queue.length,saved?'Reattempt':'Practise');
    const draft=questionRecords(uid).find(record=>!record.done);
    const resume=draft?'<button class="portal-button" data-reading-resume="'+escape(draft.id)+'">Resume draft</button>':'';
    const retrySave=saved&&pendingPracticeSave===saved.id?'<p role="status" data-save-status>'+escape(saveNotice)+'</p><button class="portal-button" data-action="retry-save">Retry saving</button>':'';
    const timeout=saved?.completionReason==='timeout'?'<p role="status">Time is up. Your answers were submitted automatically.</p>':'';
    const content=item?studio.feedbackQuestion(review.originalQuestion(item.q))+studio.feedbackScore({mark,status})+timeout
      +review.question(item.q,saved.answers[item.q.uid],saved.assessments?.[item.q.uid],saved.audioStates?.[item.q.uid],item.points,item.index,saved.questions.length,task,{singlePractice:true})
      +retrySave+resume+readingQuestionHistory(saved,true):studio.feedbackQuestion(review.originalQuestion(items[bankIndex]))+studio.feedbackScore({status})+resume;
    host.innerHTML=studio.wrap(practiceSkill(type),practiceRoute(type),'<section class="reading-results-view"'+(saved?' data-review-session="'+encodeURIComponent(saved.id)+'"':'')+'>'+header+navigation+content+'</section>');
    studio.pinNavigation(host,'.reading-practice-dock');
    if (focus) {
      globalThis.PortalQuestionNavigation?.update({question:uid,attempt:saved?.id,feedback:true,context});
      studio.focusQuestion(host);
    }
  }
  // LocalStore may return false while the IndexedDB backup is still committing.
  // Only continue on the same account, screen and attempt that requested the save.
  let savingNavigation=null;
  async function backupReady(){
    const request={owner,token:authToken(),serial:requestSerial,session:state.session,review:practiceReview};
    savingNavigation=request;
    let saved=false;
    try{
      if(typeof practiceStorage!=='undefined'&&practiceStorage.flush)
        saved=await practiceStorage.flush([storageKey(owner)]);
    }catch{ /* Keep the original work open when storage is unavailable. */ }
    if(savingNavigation!==request)return false;
    savingNavigation=null;
    if(request.serial!==requestSerial||owner!==request.owner||identity()!==owner||authToken()!==request.token||
        host.hidden||state?.session!==request.session||practiceReview!==request.review)return false;
    if(!saved){
      const message='Reading progress could not be saved. Keep this page open, free up browser storage and try again.';
      if(typeof toast==='function')toast(message,true);
      const status=host.querySelector('[data-save-status]');
      if(status)status.textContent=message;
      return false;
    }
    lastPersisted=Date.now();
    if(pendingPracticeSave&&state.history.some(a=>a.id===pendingPracticeSave))pendingPracticeSave='';
    return true;
  }
  async function movePractice(target, direction, context) {
    if(!target||starting)return;
    if(!persist()&&!await backupReady())return;
    // Previous may return to unfinished work. Only explicit feedback actions open a submission.
    const draft=direction==='-1'&&questionRecords(target.uid).find(a=>!a.done);
    const nextContext=context?{...context,selectedUid:target.uid,selectedAction:'practice'}:null;
    if(viewingQuestion){recordTime();parkSession();}
    cancelAudio();
    speaker?.unlock();
    practiceReview=null;
    libraryView=nextContext;
    if(draft){selectedWord='';selectedParagraph={};return showRequested({attemptId:draft.id,context:nextContext});}
    return start('practice',target.uid);
  }
  async function clickPracticeReview(button) {
    const d=button.dataset,{uid,type,context,saved}=practiceReview;
    if(d.action==='home'||d.browseLibrary){
      libraryView=context||{id:type};
      return browseLibrary(d.browseLibrary||type,undefined,undefined,uid);
    }
    if(d.savedPracticeAttempt){
      const older=completedRecords(uid).find(record=>record.id===d.savedPracticeAttempt);
      if(older)return openPracticeReview(uid,older,context);
      return;
    }
    if(d.move==='-1'||d.move==='1'){
      const items=practiceLibraries().find(l=>l.id===type)?.questions||[];
      const queue=studio.selectedQueue(items,context?.queue,uid,'uid');
      const index=queue.findIndex(q=>q.uid===uid),target=index<0?null:queue[index+Number(d.move)];
      return movePractice(target,d.move,context);
    }
    if(d.readingResume){
      const draft=questionRecords(uid).find(record=>record.id===d.readingResume&&!record.done);
      if(draft){speaker?.unlock();return showRequested({attemptId:draft.id,practiceUid:uid,context});}
      return;
    }
    if(d.action==='retry-save'&&saved&&pendingPracticeSave===saved.id){
      if(!persist()&&!await backupReady())return;
      return renderPracticeReview({focus:false});
    }
    if(d.action==='retry-question'){
      if(starting)return;
      if((pendingPracticeSave||state.session&&!state.session.done)&&!persist()&&!await backupReady())return;
      speaker?.cancel();speaker?.unlock();practiceReview=null;
      libraryView=context||{id:type,queue:[],selectedUid:uid,timed:saved?.practiceTiming?.mode==='timed'};
      return start('practice',uid,true);
    }
    if(d.reviewBlank!==undefined)return showWordFeedback(button);
    if(d.reviewBlankClose!==undefined)return closeWordFeedback(button.closest('[data-review-question]'),true);
    if(d.action==='play'&&d.reviewUid){
      const q=saved?.questions.find(item=>item.uid===d.reviewUid);
      if(q&&mock.isAudio(q)){speaker?.unlock();return speaker?.play(q.uid,q.audioText,mock.audioPlayback(q));}
    }
  }
  function render() { if (!state.session) return home(); renderSession(); }
  function renderSession() {
    if (state.session && !state.session.done && state.session.questions.some(q => q.optionOrderVersion !== 1)) {
      state.session.questions = mock.prepareQuestions(state.session.questions, state.session.id || state.session.startedAt);
      persist();
    }
    viewingQuestion = true; activeSince = Date.now();
    if (expireSession()) return;
    const s=state.session, q=s.questions[s.index], a=s.answers[q.uid]||[];
    if (s.done) return s.practiceUid?openPracticeReview(s.practiceUid,s,s.practiceContext):renderReview();
    if(s.manualPause){setExamMode(false);host.innerHTML='<section class="reading-exam-player"><h1>'+escape(s.name)+' · Paused</h1><p>Question '+(s.index+1)+' of '+s.questions.length+' · '+timerText()+' remains. Your answers and audio position are saved.</p><button class="portal-button primary" data-action="exam-resume">Continue mock</button></section>';return;}
    const testing=exam.isExam(s)&&!s.done;
    if(testing && typeof window !== 'undefined' && window.PortalExamMode?.prepare && !s.integrity?.protected) {
      resumeParkedSession(s); s.integrity={protected:true,events:[]}; persist();
    }
    setExamMode(testing);
    if(mock.isAudio(q))prepareAudio(q);
    if(testing) {
      prepareAudio(q);
      host.innerHTML=exam.render({session:s,question:q,metadata:sourceMeta(q),content:questionHTML(q,a),audio:mock.isAudio(q)?audioHTML(q):'',timer:timerText(),saved:saveNotice,notice:examNotice,volume:speaker?.getVolume?.() ?? 1});
      updateAutoplay();
      return;
    }
    const libraryQuestions=s.practiceUid?practiceQueue(s):s.questions;
    const navigationIndex=s.practiceUid?libraryQuestions.findIndex(item=>item.uid===s.practiceUid):s.index;
    const allQuestions=s.practiceUid?practiceLibraries().find(l=>l.id===q.type)?.questions||[]:s.questions,stableIndex=s.practiceUid?allQuestions.findIndex(item=>item.uid===s.practiceUid):s.index;
    const review=s.done || s.checked.includes(q.uid);
    const response=s.practiceTiming?.mode==='timed'?'<p class="reading-note"><span data-timer>'+timerText()+'</span></p>':'';
    const content = (s.practiceUid?readingPracticeToolbar(s):'')+`<div class="reading-session-toolbar ${s.practiceUid?'reading-practice-legacy-bar':''}"><button class="portal-button" data-action="home">← Back to questions</button><strong>${escape(s.name)}</strong><span class="reading-timer reading-time-mode" data-time-mode>${timeModeText(s)}</span><span class="reading-timer" ${s.practiceTiming?'':'data-timer'}>${timerText()}</span><span data-save-status role="status">${escape(saveNotice)}</span></div>
      ${s.done ? summary() : ''}
      <div class="reading-layout ${s.practiceUid?'reading-individual-layout':''}"><aside class="reading-card reading-nav" ${s.practiceUid?'hidden':''} aria-label="Reading questions"><h3>${s.done ? 'Review answers' : 'Your questions'}</h3><div class="reading-question-grid">${s.questions.map((item,i)=>`<button class="portal-button ${i===s.index?'primary':''}" data-question="${i}" ${i===s.index?'aria-current="step"':''} aria-label="Question ${i+1}${s.flags.includes(item.uid)?', flagged':''}${s.answers[item.uid]?.some(x=>x!==''&&x!=null)?', answered':''}">${i+1}${s.flags.includes(item.uid)?' ⚑':''}${s.answers[item.uid]?.some(x=>x!==''&&x!=null)?' •':''}</button>`).join('')}</div><p class="reading-note">• Answered · ⚑ Flagged</p></aside>
      <article class="reading-card reading-question"><div class="reading-question-heading"><span class="portal-eyebrow">${s.practiceUid?(stableIndex<0?'':'#'+(stableIndex+1)+' · ')+taskLabels[q.type]:'Question '+(stableIndex+1)+' of '+allQuestions.length+' · '+taskLabels[q.type]}</span><button class="portal-button" data-action="flag" aria-pressed="${s.flags.includes(q.uid)}">${s.flags.includes(q.uid)?'Unflag':'Flag for review'}</button></div><h2>${s.practiceUid&&q.title?escape(q.title):taskLabels[q.type]}</h2>${sourceMeta(q)?`<p class="reading-source-meta">${escape(sourceMeta(q))}</p>`:''}<p>${escape(q.instructions)}</p>
      ${response}${mock.isAudio(q)?audioHTML(q):''}
      <fieldset ${review?'disabled':''}><legend class="sr-only">Your answer</legend>${questionHTML(q,a)}</fieldset>
      ${review?explanation(q,a):''}
      ${s.practiceUid?'<div class="reading-practice-submit">'+(!review?'<button class="portal-button primary" data-action="check">Check answer</button>':practiceSkill(q.type)==='reading'?'<button class="portal-button primary" data-action="edit-answer">Edit answer</button>':'')+'<button class="portal-button" data-action="submit">Finish and review</button><span data-save-status role="status">'+escape(saveNotice)+'</span></div></article></div>'+readingQuestionHistory(s,review):`<div class="reading-actions">${s.practiceUid?'<button class="portal-button" data-action="home">Question list</button><span>Selection '+(navigationIndex+1)+' of '+libraryQuestions.length+'</span>':''}<button class="portal-button" data-move="-1" ${navigationIndex<=0?'disabled':''}>← Back</button>${!s.done&&s.mode==='practice'&&!review?'<button class="portal-button primary" data-action="check">Check answer</button>':''}${!s.done&&review&&s.practiceUid?'<button class="portal-button" data-action="retry-question">Retry this question</button>':''}${!s.done?'<button class="portal-button" data-action="submit">Finish and review</button>':''}<button class="portal-button reading-next-action" data-move="1" ${navigationIndex<0||navigationIndex>=libraryQuestions.length-1?'disabled':''}>Next <span aria-hidden="true">→</span></button></div></article></div>`}`;
    host.innerHTML=s.practiceUid?studio.wrap(practiceSkill(q.type),practiceRoute(q.type),content):content;
    questionChanged(s);
  }
  function playback(q) { return { ...mock.audioPlayback(q), hideLabels:exam.isExam(state.session) }; }
  function displayAudioState(item, hideLabels) {
    if (!item || !hideLabels) return item;
    const messages = { playing:'Playing. Follow the question on screen.', complete:'Audio complete. Your answer is ready to submit.' };
    return messages[item.status] ? { ...item, message:messages[item.status] } : item;
  }
  function audioHTML(q) {
    const s = state.session, item = displayAudioState(s.audioStates?.[q.uid],exam.isExam(s)), locked = !s.done && ['countdown','loading','playing','complete'].includes(item?.status);
    const profile = playback(q);
    const statusMessage = item?.message;
    return `<div class="reading-audio"><button class="portal-button primary" data-action="play" ${locked?'disabled':''}>${s.done?'Replay for review':item?.status==='complete'?'Audio played':item?.status==='countdown'?'Starting soon':item?.status==='loading'?'Starting audio…':item?.status==='playing'?'Playing…':'Play audio'}</button>${s.audioSkipAvailable&&!s.done&&!['complete','skipped'].includes(item?.status)?'<button class="portal-button" data-action="skip-audio">Skip audio</button>':''}<span data-audio-status role="status">${escape(statusMessage || (profile.hideLabels || profile.variant === 'single' ? 'Listen once, then answer. Check that your sound is on.' : profile.label+'. Listen and select the incorrect words.'))}</span></div>`;
  }
  function prepareAudio(q) {
    const s=state?.session;
    if (!s || s.done || !mock.isAudio(q) || !viewingQuestion || host.hidden || document.hidden || (typeof window !== 'undefined' && window.PortalExamMode?.isLocked?.('reading')) || s.audioStates[q.uid]) return;
    const seconds=bank.mixedMock.audioPreparationSeconds;
    s.audioStates[q.uid]={status:'countdown',readyAt:Date.now()+seconds*1000,message:'Audio starts automatically in '+seconds+' seconds. Get ready to listen.'};
    persist();
  }
  function updateAutoplay() {
    const s=state?.session;
    if(!owner||identity()!==owner||!s||s.done||s.manualPause||!viewingQuestion||host.hidden||document.hidden||(typeof window !== 'undefined' && window.PortalExamMode?.isLocked?.('reading')))return;
    const q=s.questions[s.index]; if(!mock.isAudio(q))return;
    prepareAudio(q);
    const item=s.audioStates[q.uid]; if(item?.status!=='countdown')return;
    const seconds=Math.max(0,Math.ceil((item.readyAt-Date.now())/1000));
    if(seconds===0){if(!expireSession())speaker.play(q.uid,q.audioText,playback(q));return;}
    item.message='Audio starts automatically in '+seconds+' second'+(seconds===1?'':'s')+'. Get ready to listen.';
    const label=host.querySelector('[data-audio-status]');if(label)label.textContent=item.message;
  }
  function cancelAudio() {
    const s=state?.session, q=s?.questions[s.index];
    if(s&&!s.done&&q&&s.audioStates?.[q.uid]?.status==='countdown'){
      s.audioStates[q.uid]={status:'error',message:'The audio countdown was interrupted. Select Play audio when you are ready.'};
      persist();
    }
    speaker?.cancel();
  }
  function visibilityChanged() {
    if(practiceReview){if(document.hidden)speaker?.cancel();return;}
    if(document.hidden){recordTime();parkSession();if(!state?.session?.manualPause)cancelAudio();persist();}
    else if(owner&&identity()===owner&&state?.session&&viewingQuestion&&!host.hidden){if(resumeParkedSession())persist();if(!expireSession())renderSession();}
  }
  function audioState(key, status, message) {
    if (!owner || identity() !== owner) return;
    if (key === 'soundcheck') {
      const el = host?.querySelector('[data-sound-status]');
      if (el) el.textContent = status === 'complete' ? 'Sound check complete. If you heard the sentence, you are ready.' : message;
      return;
    }
    const s = practiceReview ? practiceReview.saved : state?.session;
    if (!s || !s.questions.some(q=>q.uid===key)) return;
    if (s.done) {
      const label=host.querySelector('[data-review-audio-status="'+encodeURIComponent(key)+'"]');
      if(label)label.textContent=message;
      return;
    }
    if(!s.done&&['playing','complete'].includes(status)&&remaining(s)===0){expireSession();return;}
    if (!s.done) { s.audioStates[key] = { status, message }; persist(); }
    if (viewingQuestion && s.questions[s.index].uid === key) {
      const el = host.querySelector('[data-audio-status]'); if (el) el.textContent = message;
      const button = host.querySelector('[data-action="play"]');
      if (button) { button.disabled = ['loading','playing'].includes(status) || (!s.done && status==='complete'); button.textContent = s.done ? 'Replay for review' : status==='complete' ? 'Audio played' : status==='error' ? 'Play audio' : status==='loading' ? 'Starting audio…' : 'Playing…'; }
    }
  }
  function questionHTML(q,a) {
    if (q.type === 'swt') return `<p class="reading-passage">${escape(q.passage)}</p><label class="reading-response-label" for="readingSwtResponse">Your one-sentence summary</label><textarea id="readingSwtResponse" data-swt-response rows="5" maxlength="4000" spellcheck="false">${escape(a[0]||'')}</textarea><p class="reading-note" data-word-count>${wordCount(a[0])} words · 5–75 words</p>`;
    if (q.type === 'hiw') return `<div class="reading-hiw" aria-label="Transcript: select incorrect words">${q.passage.split(/\s+/).map((word,i)=>`<button type="button" data-hiw-word="${i}" aria-label="Word ${i+1}: ${escape(word)}" aria-pressed="${a.includes(i)}">${escape(word)}</button>`).join(' ')}</div>`;
    if(q.type==='dropdown'||q.type==='wordbank') {
      const passage=escape(q.passage).replace(/\[\[(\d+)\]\]/g, (_,n)=>{
        const i=Number(n)-1;
        if(q.type==='dropdown') return `<select data-answer="${i}" aria-label="Blank ${n}"><option value="">Choose…</option>${q.options[i].map(x=>`<option ${a[i]===x?'selected':''} value="${escape(x)}">${escape(x)}</option>`).join('')}</select>`;
        return `<button type="button" class="reading-blank" data-blank="${i}" ${a[i]?`draggable="true" data-filled-word="${escape(a[i])}"`:''} aria-label="Blank ${n}: ${escape(a[i]||'empty')}">${escape(a[i]||'Blank '+n)}</button>${a[i]?`<button type="button" class="reading-clear" data-clear="${i}" aria-label="Clear blank ${n}">×</button>`:''}`;
      });
      return `<p class="reading-passage">${passage}</p>${q.type==='wordbank'?`<div class="reading-wordbank" data-word-return>${q.bank.map(w=>`<button type="button" draggable="true" data-word="${escape(w)}" class="portal-button" aria-pressed="${selectedWord===w}" ${a.includes(w)?'disabled':''}>${escape(w)}</button>`).join('')}</div><p class="reading-note">Drag words into or between blanks, or select a word and then a blank. Drag a filled word back here or select × to return it.</p>`:''}`;
    }
    if(q.type==='reorder') return exam.reorderHTML(q,a,selectedParagraph);

    return `<div class="reading-multiple-choice ${q.passage?'reading-has-passage':''}">${q.passage?`<p class="reading-passage">${escape(q.passage)}</p>`:''}<div class="reading-choice-options">${q.prompt?`<h3>${escape(q.prompt)}</h3>`:''}${q.choices.map((choice,i)=>`<label class="reading-choice"><input type="${q.type==='mcma'?'checkbox':'radio'}" name="readingChoice" data-choice="${q.choiceIndices?.[i] ?? i}" ${a.includes(q.choiceIndices?.[i] ?? i)?'checked':''}>${escape(choice)}</label>`).join('')}</div></div>`;
  }
  function wordCount(text) { return String(text||'').trim().split(/\s+/).filter(Boolean).length; }
  function explanation(q,a) {
    const assessment=state.session.assessments?.[q.uid], p=score(q,a,assessment), info=q.reasoning||{};
    if (q.type === 'swt') {
      if (p.excluded) return '<section class="reading-explanation"><h3>SWT skipped</h3><p>Your summary is saved and excluded from the graded total.</p></section>';
      const traits = assessment?.result?.trait_scores;
      return `<section class="reading-explanation"><h3>${p.pending?'SWT grade pending':p.earned+'/'+p.possible+' SWT points'}</h3>${p.pending?`<p>${escape(assessment?.message || 'Your response is saved.')}</p><button class="portal-button" data-action="retry-swt" ${assessment?.status==='working'?'disabled':''}>${assessment?.status==='working'?'IPT Brisbane AI is analysing…':'Retry SWT grading'}</button>`:traits?`<p>Content ${traits.content} · Form ${traits.form} · Grammar ${traits.grammar} · Vocabulary ${traits.vocabulary}</p>`:'<p>No summary was submitted.</p>'}${q.sampleResponse?`<details><summary>Example summary</summary><p>${escape(q.sampleResponse)}</p></details>`:''}</section>`;
    }
    const excluded=!completeEvidence(state.session)&&review.audioExcluded(q,a,state.session.audioStates?.[q.uid]);
    const actual=['mcsa','hcs'].includes(q.type)?[q.answer]:q.answers;
    const display=value=>['mcma','mcsa','hcs'].includes(q.type)?mock.choiceText(q,value):q.type==='reorder'?q.items.find(i=>i.key===value)?.text:q.type==='hiw'?`Word ${value+1}: ${q.corrections.find(c=>c.index===value).written} → ${q.corrections.find(c=>c.index===value).spoken}`:value;
    return `<section class="reading-explanation"><h3>${excluded?'Audio item excluded':(p.earned===p.possible?'Well done':'Review this answer')+' · '+p.earned+'/'+p.possible}</h3>${excluded?'<p>Audio did not complete before submission. This item is excluded from your graded total. You can replay it for review.</p>':''}<ol>${actual.map((correct,i)=>`<li><strong>${q.type==='dropdown'||q.type==='wordbank'?'Blank '+(i+1)+': ':''}${escape(display(correct))}</strong></li>`).join('')}</ol><p>${escape(info.correct||'Compare your response with the answer above, then reread the surrounding passage for the supporting meaning.')}</p>${info.options?`<details><summary>Why other options do not fit</summary><ul>${Object.entries(info.options).map(([option,reason])=>`<li><strong>${escape(option)}:</strong> ${escape(reason)}</li>`).join('')}</ul></details>`:''}${review.blankFeedback(q)}${q.audioText?`<details><summary>Audio transcript</summary><p>${escape(q.audioText)}</p></details>`:''}</section>`;
  }
  function summary(model = review.models(state.session,score)) {
    return review.overview(state.session,totals(state.session),taskLabels,model,reviewView);
  }
  function applyReviewFilters(model = review.models(state.session,score)) {
    if(!state.session?.done)return;
    let visible=0;
    for(const item of model){
      const shown=review.matches(item,reviewView);if(shown)visible++;
      const node=host.querySelector('[data-review-question="'+encodeURIComponent(item.q.uid)+'"]');
      if(node)node.hidden=!shown;
    }
    host.querySelectorAll('[data-review-filter]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.reviewFilter===reviewView.filter)));
    host.querySelectorAll('[data-review-type]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.reviewType===reviewView.type)));
    const task=host.querySelector('[data-review-task]');if(task)task.value=reviewView.type;
    const reset=host.querySelector('[data-review-reset]');if(reset)reset.hidden=reviewView.filter==='all'&&reviewView.type==='all';
    const count=host.querySelector('[data-review-count]');if(count)count.textContent='Showing '+visible+' of '+model.length+' answers';
    const empty=host.querySelector('[data-review-empty]');if(empty)empty.hidden=visible>0;
    host.querySelectorAll('[data-filter-count]').forEach(node=>{node.textContent=String(model.filter(item=>review.matches(item,{filter:node.dataset.filterCount,type:reviewView.type})).length);});
  }
  function renderReview() {
    const s=state.session;
    const currentQuestion=s.questions[s.index]||s.questions[0];
    const practiceItems=s.practiceUid?practiceQueue(s):[];
    const practiceIndex=s.practiceUid?practiceItems.findIndex(item=>item.uid===s.practiceUid):-1;
    const practiceNavigation=s.practiceUid?readingPracticeToolbar(s):'';
    setExamMode(false);
    if(reviewView.id!==s.id)reviewView={id:s.id,filter:'all',type:'all'};
    const model=review.models(s,score),pending=model.filter(item=>item.points.pending);
    const retryable=pending.some(item=>s.assessments[item.q.uid]?.status!=='working');
    const retry=durableSwt(s)&&pending.length
      ?'<p role="status">Your summaries are saved. Assessment continues in the background.</p>'
      :pending.length?'<button class="portal-button" data-action="retry-all-swt" '+(retryable?'':'disabled')+'>'+(retryable?'Retry pending SWT assessments':'Assessing SWT responses…')+'</button>':'';
    const question=item=>review.question(item.q,s.answers[item.q.uid],s.assessments[item.q.uid],displayAudioState(s.audioStates[item.q.uid],exam.isExam(s)),item.points,item.index,s.questions.length,taskLabels[item.q.type],{...reviewView,automatic:durableSwt(s),countUnanswered:completeEvidence(s)});
    const existing=host.querySelector('[data-review-session="'+encodeURIComponent(s.id)+'"]');
    if(existing){
      // Keep filters, scroll and audio controls in place as SWT assessments arrive.
      host.querySelector('[data-review-overview]').innerHTML=summary(model);
      host.querySelector('[data-review-retry]').innerHTML=retry;
      for(const item of model.filter(item=>item.q.type==='swt')){
        const node=host.querySelector('[data-review-question="'+encodeURIComponent(item.q.uid)+'"]');
        if(node)node.outerHTML=question(item);
      }
    }else{
      const content='<section class="reading-results-view" data-review-session="'+encodeURIComponent(s.id)+'"><div class="reading-session-toolbar '+(s.practiceUid?'reading-practice-legacy-bar':'')+'"><button class="portal-button" data-action="home">← Back to attempts</button><strong>'+escape(s.name)+'</strong><span class="reading-timer reading-time-mode" data-time-mode>'+escape(timeModeText(s))+'</span><span data-save-status role="status">'+escape(saveNotice)+'</span></div>'
        + practiceNavigation
        + (typeof window !== 'undefined' ? window.PortalExamMode?.reportHTML?.(s.integrity)||'' : '')
        + '<div data-review-overview>'+summary(model)+'</div><div class="reading-review-intro"><div><h2>All answers &amp; feedback</h2><p>Read the full passages with your answers and corrections in context.</p></div><div data-review-retry>'+retry+'</div></div>'
        + review.controls(model,taskLabels,reviewView)
        + '<div class="reading-review-empty reading-card" data-review-empty hidden><h3>No answers match these filters.</h3><p>Choose another task or reset your filters to see every answer.</p><button class="portal-button" data-review-reset>Show all answers</button></div>'
        + '<div class="reading-complete-review">'+model.map(question).join('')+'</div>'+(s.practiceUid?readingQuestionHistory(s,true):'')+'</section>';
      host.innerHTML=s.practiceUid?studio.wrap(practiceSkill(currentQuestion.type),practiceRoute(currentQuestion.type),content):content;
      questionChanged(s);
    }
    applyReviewFilters(model);
  }
  function timeModeText(session = state.session) {
    if(session?.practiceTiming)return (session.practiceTiming.mode==='timed'?'Timed':'Untimed')+' practice'+(Number.isFinite(session.pausedRemainingSeconds)?' · Paused':'');
    return Number.isFinite(session?.pausedRemainingSeconds) ? 'Time mode: Timed · Paused' : session?.deadline == null ? 'Time mode: Untimed' : 'Time mode: Timed';
  }
  function timerText() {
    const s=state.session,left=remaining(s,s.done?s.finishedAt:Date.now());
    if(left===null)return 'Untimed practice';
    return `${String(Math.floor(left/60)).padStart(2,'0')}:${String(left%60).padStart(2,'0')}${s.done?' · Finished':''}`;
  }
  function tick() {
    if (!owner || identity()!==owner) return reset();
    if(practiceReview){if(state.session&&!state.session.practiceUid&&!state.session.done)expireSession();return;}
    // A newer draft can be selected while an older submitted report is due.
    if(!viewingQuestion&&!libraryView&&state&&!host.hidden&&!document.hidden){
      const due=state.history.find(r=>r.pending&&r.id!==state.session?.id&&Date.now()>=swtDeadline(r));
      if(due)void pollDurableSwt(due);
    }
    if (!state?.session) return;
    if(state.session.done){void pollDurableSwt(state.session);return;}
    recordTime();
    if(expireSession()) return;
    const timer=host.querySelector('[data-timer]'); if(timer)timer.textContent=timerText();
    const left=remaining(state.session);
    if(timer)timer.dataset.urgent=String(left!==null&&left<=300);
    if (!savingNavigation && Date.now() - lastPersisted >= 10000) persist();
    updateAutoplay();
  }
  function renderTimerUpdate() {
    // Keep background deadlines current without reopening an exited or hidden test.
    if (host.hidden || starting || practiceReview) return;
    if (viewingQuestion) renderSession();
    else renderHomeView();
  }
  function finish() {
    const s=state.session; if(!s||s.done)return;
    recordTime(); cancelAudio(); s.done=true;
    s.finishedAt=s.deadline==null?Date.now():Math.min(Date.now(),s.deadline);
    s.completionReason=s.deadline!=null&&Date.now()>=s.deadline?'timeout':'submitted';
    timing.complete(s,s.finishedAt,s.completionReason);
    selectedWord=''; examNotice=null; selectedParagraph={};
    if(s.practiceUid)pendingPracticeSave=s.id;
    syncHistory(s); persist(); renderTimerUpdate();
    if(s.practiceUid&&typeof window!=='undefined'&&typeof window.CustomEvent==='function')window.dispatchEvent(new window.CustomEvent('pte:attempt-completed',{detail:{engine:'reading',questionId:s.practiceUid}}));
    if(durableSwt(s)){nextSwtPollAt=0;void pollDurableSwt(s);}
    else s.questions.filter(q=>q.type==='swt'&&String(s.answers[q.uid]?.[0]||'').trim()).forEach(q=>gradeSwt(q));
  }
  function syncHistory(s) {
    if(!s.done)return;
    const { earned, possible, percent, pending, excluded }=totals(s);
    // Account sync deduplicates by attempt ID and may keep the selected session over its history copy.
    Object.assign(s,{earned,possible,percent,pending,excluded});
    const entry={...JSON.parse(JSON.stringify(s)),earned,possible,percent,pending,excluded};
    state.history=[entry,...state.history.filter(r=>r.id!==s.id)].sort((a,b)=>b.finishedAt-a.finishedAt);
    state.drafts=(state.drafts||[]).filter(r=>r.id!==s.id);
    if(s.practiceUid)state.practiceResults[s.practiceUid]={earned,possible,percent,finishedAt:s.finishedAt};
  }
  function resumeSwtAssessments() {
    const s=state?.session;
    if(!s||s.done||!exam.isExam(s))return;
    s.questions.slice(0,s.index).filter(q=>q.type==='swt'&&(!s.assessments[q.uid]||s.assessments[q.uid].interrupted)).forEach(q=>gradeSwt(q));
  }
  function swtDeadline(s) {
    return s.done&&!s.practiceUid&&Number.isFinite(s.finishedAt) ? s.finishedAt+15*60000 : Infinity;
  }
  function skippedSwt() {
    return {status:'skipped',reason:'assessment-deadline'};
  }
  function pendingSwt(s) {
    return s.questions.filter(q=>q.type==='swt'&&mock.scoreExtra(q,s.answers[q.uid],s.assessments?.[q.uid]).pending)
      .map(q=>({type:q.type,uid:q.uid,passage:q.passage,answer:s.answers[q.uid][0]}));
  }
  async function swtReceipts(id,questions,token,{readOnly=false,signal=AbortSignal.timeout(15000)}={}) {
    const updates=new Map();
    try{
      const api=(typeof API_URL!=='undefined'?API_URL:'')+'/api/writing-lab/reading-mocks/'+encodeURIComponent(id)+'/assessment';
      const response=await fetch(api+(readOnly?'?readOnly=1':''),{headers:{'x-session-token':token},signal,cache:'no-store'});
      const receipt=response.ok?await response.json():null;
      if(receipt?.status!=='accepted'||!Array.isArray(receipt.results))return updates;
      for(const q of questions){
        const row=receipt.results.find(item=>item?.uid===q.uid);
        if(!row)continue;
        const input=JSON.stringify({answer:q.answer,passage:q.passage});
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
        const fingerprint=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
        if(row.input!==fingerprint)continue;
        if(!mock.scoreExtra(q,[q.answer],{result:row.result}).pending)updates.set(q.uid,{status:'complete',result:row.result});
        else if(row.status==='skipped'&&row.reason==='assessment-deadline')updates.set(q.uid,skippedSwt());
      }
    }catch{/* Retain saved marks when the receipt service is unavailable. */}
    return updates;
  }
  function applySwtReceipts(current,{questions,updates,due}) {
    let changed=false;
    for(const q of questions){
      const update=updates.get(q.uid)||(due?skippedSwt():null);
      if(!update||current.answers[q.uid]?.[0]!==q.answer||
          !current.questions.some(item=>item.uid===q.uid&&item.passage===q.passage)||
          !mock.scoreExtra(q,current.answers[q.uid],current.assessments?.[q.uid]).pending)continue;
      current.assessments||={};
      current.assessments[q.uid]=update;
      changed=true;
    }
    return changed;
  }
  // My Progress projects existing receipts onto a copy. Never start jobs,
  // write to account storage, or enter the Reading workspace from this view.
  async function refreshProgress(reading) {
    const uid=identity(),token=authToken(),jobs=new Map();
    if(!reading||!uid||!token)return reading;
    for(const s of [reading.session,...(reading.history||[])]){
      if(!s?.done||s.practiceUid||!s.answers||!Array.isArray(s.questions)||jobs.has(s.id))continue;
      const due=Date.now()>=swtDeadline(s),durable=durableSwt(s);
      if(!due&&!durable)continue;
      const questions=pendingSwt(s);
      if(questions.length)jobs.set(s.id,{id:s.id,questions,due,durable,updates:new Map()});
    }
    if(!jobs.size)return reading;
    const sameOwner=()=>identity()===uid&&authToken()===token;
    const signal=AbortSignal.timeout(15000),queue=jobs.values();
    // Share a time limit and cap concurrent requests for long histories.
    async function readNext(){
      for(const job of queue){
        if(!sameOwner()||signal.aborted)return;
        if(job.durable)job.updates=await swtReceipts(job.id,job.questions,token,{readOnly:true,signal});
      }
    }
    await Promise.all(Array.from({length:Math.min(3,jobs.size)},readNext));
    if(!sameOwner())return reading;
    function project(s){
      const job=jobs.get(s?.id);
      if(!job||!s?.done||s.practiceUid)return s;
      const copy={...s,assessments:{...s.assessments}};
      return applySwtReceipts(copy,job)?{...copy,...totals(copy)}:s;
    }
    return {...reading,session:project(reading.session),history:(reading.history||[]).map(project)};
  }
  async function pollDurableSwt(s) {
    if(!s.done||s.practiceUid||host.hidden||document.hidden||Date.now()<nextSwtPollAt)return;
    const due=Date.now()>=swtDeadline(s),durable=durableSwt(s);
    if(!durable&&!due)return;
    const questions=pendingSwt(s);
    if(!questions.length)return;
    const id=s.id,key='durable:'+id,ticket=generation,uid=owner,token=authToken();
    if(pendingGrades.has(key))return;
    nextSwtPollAt=due?Date.now()+1000:Math.min(Date.now()+5000,swtDeadline(s));
    const job={};pendingGrades.set(key,job);
    // Read the durable grades first, even when the report is opened days later.
    // A missing job may never produce a receipt (for example, a failed sync).
    let updates;
    try{updates=durable?await swtReceipts(id,questions,token):new Map();}
    finally{if(pendingGrades.get(key)===job)pendingGrades.delete(key);}
    if(generation!==ticket||owner!==uid||identity()!==uid||authToken()!==token)return;
    const current=state.session?.id===id?state.session:state.history.find(r=>r.id===id);
    if(current?.done&&applySwtReceipts(current,{questions,updates,due})){
      syncHistory(current);persist();
      if(viewingQuestion&&current===state.session)renderSession();
      else if(!viewingQuestion&&!practiceReview)renderHomeView();
    }
  }
  async function gradeSwt(q) {
    const s=state.session;
    if(durableSwt(s)||(s&&Date.now()>=swtDeadline(s)))return pollDurableSwt(s);
    const jobKey=s?.id+':'+q.uid;
    const index=s?.questions.findIndex(item=>item.uid===q.uid);
    const submitted=s&&(s.done||exam.isExam(s)&&index>=0&&index<s.index);
    if (!submitted || pendingGrades.has(jobKey) || !String(s.answers[q.uid]?.[0]||'').trim() || !mock.scoreExtra(q,s.answers[q.uid],s.assessments[q.uid]).pending) return;
    const ticket=generation, gradingOwner=owner, token=authToken();
    const sameOwner=()=>ticket===generation&&gradingOwner===identity()&&token===authToken();
    const job={}; pendingGrades.set(jobKey,job);
    s.assessments[q.uid]={status:'working',message:'Checking your response…'};
    syncHistory(s); persist(); if(s.done&&viewingQuestion)renderSession();
    try {
      if (typeof requestSwtGrade !== 'function') throw Error('SWT grading is unavailable. Your response is saved; please retry.');
      if (typeof q.passage !== 'string' || !q.passage.trim()) throw Error('This attempt’s passage is unavailable. Your response is saved with the attempt.');
      // This mock stores its own passage, answer and result. A live passage ID
      // would send the grading request through standalone practice instead.
      const result=await requestSwtGrade({type:'swt',prompt:q.passage,keyPoints:q.keyPoints,text:s.answers[q.uid][0]},0,sameOwner);
      if (!sameOwner()) return;
      if(Date.now()>=swtDeadline(s))return pollDurableSwt(s);
      const pending=mock.scoreExtra(q,s.answers[q.uid],{result}).pending;
      s.assessments[q.uid]={status:pending?'error':'complete',result,message:pending?'Your summary is saved. A complete assessment is not available yet; the other answers are ready to review.':'Feedback ready.'};
    } catch (error) {
      if (!sameOwner()) return;
      if(Date.now()>=swtDeadline(s))return pollDurableSwt(s);
      s.assessments[q.uid]={status:'error',message:error.message||'SWT grading could not finish. Your response is saved; please retry.'};
    } finally {
      if (pendingGrades.get(jobKey)===job) pendingGrades.delete(jobKey);
    }
    // An assessment belongs to its submitted response, never to a replacement draft.
    if(!s.done&&state.session?.id!==s.id)return;
    if (state.session?.id===s.id) state.session.assessments=s.assessments;
    syncHistory(s); persist();
    if (s.done && viewingQuestion && state.session?.id===s.id) renderSession();
    else if (s.done && !viewingQuestion && !host.hidden && !practiceReview) renderHomeView();
  }
  function expireSession() {
    const s=state?.session;
    let changed=false;
    while(s&&!s.done&&remaining(s)===0){
      const stage=timing.current(s);
      if(!stage){finish();return true;}
      recordTime();cancelAudio();
      if(!timing.advance(s,Date.now(),'timeout')){finish();return true;}
      changed=true;selectedWord='';selectedParagraph={};examNotice=null;
      s.stageNotice=stage.name+' time is up. Your saved answers are locked. '+timing.current(s).name+' has started.';
    }
    if(changed){persist();renderTimerUpdate();resumeSwtAssessments();}
    return changed;
  }
  function editable() { if(practiceReview||expireSession())return false; const s=state?.session; return s&&!s.done&&!s.manualPause&&!s.checked.includes(s.questions[s.index].uid); }
  function change(e) {
    if (cancelPreparation) return;
    if(!owner||identity()!==owner)return;
    if(e.target.hasAttribute?.('data-reading-library-timed')&&libraryView){libraryView.timed=e.target.checked;return;}
    if(e.target.hasAttribute?.('data-library-status')&&libraryView){libraryView.status=e.target.value;libraryView.page=0;refreshLibraryList();globalThis.PortalQuestionNavigation?.update({library:true,context:libraryView});return;}
    if(state.session?.done&&e.target.dataset.reviewTask!==undefined){
      reviewView.type=Object.hasOwn(taskLabels,e.target.value)?e.target.value:'all';applyReviewFilters();return;
    }
    if(!editable())return;
    const q=state.session.questions[state.session.index];
    if(e.target.dataset.answer!==undefined) {
      const a=state.session.answers[q.uid]||[];a[Number(e.target.dataset.answer)]=e.target.value;state.session.answers[q.uid]=a;
    } else if(e.target.dataset.choice!==undefined) state.session.answers[q.uid]=[...host.querySelectorAll('[data-choice]:checked')].map(x=>Number(x.dataset.choice));
    persist();
  }
  function input(e) {
    if (cancelPreparation) return;
    if (owner && identity() === owner && e.target.hasAttribute?.('data-exam-volume')) { speaker?.setVolume(e.target.value); return; }
    if(owner&&identity()===owner&&libraryView&&e.target.dataset.librarySearch!==undefined){libraryView.query=e.target.value;libraryView.page=0;refreshLibraryList();globalThis.PortalQuestionNavigation?.update({library:true,context:libraryView});return;}
    if (!owner || identity()!==owner || !editable() || e.target.dataset.swtResponse===undefined) return;
    const q=state.session.questions[state.session.index]; if(q.type!=='swt')return;
    state.session.answers[q.uid]=[e.target.value]; persist();
    const count=host.querySelector('[data-word-count]'); if(count)count.textContent=wordCount(e.target.value)+' words · 5–75 words';
  }
  function place(index,word) {
    if(!editable())return;
    const q=state.session.questions[state.session.index];
    if(q.type!=='wordbank'||!q.bank.includes(word)||index<0||index>=q.answers.length)return;
    const a=state.session.answers[q.uid]||[];
    const previous=a.indexOf(word); if(previous>=0)a[previous]=''; a[index]=word;
    state.session.answers[q.uid]=a;selectedWord='';persist();renderSession();
  }
  function dragStart(e) {
    if(!owner||identity()!==owner||!editable())return;
    const paragraph=e.target.closest('[data-paragraph]');
    if(paragraph){selectedParagraph={key:paragraph.dataset.paragraph,panel:paragraph.dataset.panel};e.dataTransfer.setData('application/x-ipt-paragraph',selectedParagraph.key);return;}
    const word=e.target.closest('[data-word], [data-filled-word]');
    if(word){selectedWord=word.dataset.word||word.dataset.filledWord;e.dataTransfer.setData('text/plain',selectedWord);}
  }
  function dragOver(e) { if(editable()&&e.target.closest('[data-blank], [data-word-return], [data-reorder-zone]'))e.preventDefault(); }
  function drop(e) {
    if(!owner||identity()!==owner||!editable())return;
    const zone=e.target.closest('[data-reorder-zone]');
    if(zone){
      e.preventDefault();const item=e.target.closest('[data-paragraph]'),s=state.session,q=s.questions[s.index];
      const position=item&&item.dataset.panel==='target'?(s.answers[q.uid]||[]).indexOf(item.dataset.paragraph):undefined;
      return transferParagraph(zone.dataset.reorderZone,position,e.dataTransfer.getData('application/x-ipt-paragraph'));
    }
    const blank=e.target.closest('[data-blank]'),word=e.dataTransfer.getData('text/plain');
    if(blank){e.preventDefault();return place(Number(blank.dataset.blank),word);}
    if(e.target.closest('[data-word-return]')){
      e.preventDefault();const s=state.session,q=s.questions[s.index];
      if(q.type==='wordbank'&&q.bank.includes(word)){s.answers[q.uid]=(s.answers[q.uid]||[]).map(value=>value===word?'':value);selectedWord='';persist();renderSession();}
    }
  }
  function focusParagraph() {
    const target=[...host.querySelectorAll('[data-paragraph]')].find(el=>el.dataset.paragraph===selectedParagraph.key&&el.dataset.panel===selectedParagraph.panel);
    target?.focus();
  }
  function closeWordFeedback(card,restoreFocus=false) {
    const panel=card?.querySelector('[data-review-blank-feedback]');
    if(!panel)return;
    panel.hidden=true;
    const buttons=card.querySelectorAll('[data-review-blank]');
    const active=Array.from(buttons).find(button=>button.getAttribute('aria-expanded')==='true');
    buttons.forEach(button=>button.setAttribute('aria-expanded','false'));
    if(restoreFocus)active?.focus();
    const status=card.querySelector('[data-review-blank-status]');if(status)status.textContent='Word feedback closed.';
  }
  function showWordFeedback(button) {
    const card=button.closest('[data-review-question]'),panel=card?.querySelector('[data-review-blank-feedback]');
    const session=practiceReview?.saved||state.session;
    const q=session?.questions.find(item=>encodeURIComponent(item.uid)===card?.dataset.reviewQuestion),index=Number(button.dataset.reviewBlank);
    if(!q||!panel)return;
    if(button.getAttribute('aria-expanded')==='true')return closeWordFeedback(card);
    const content=review.wordFeedback(q,index);if(!content)return;
    closeWordFeedback(card);
    panel.innerHTML=content;panel.hidden=false;panel.setAttribute('aria-label','Feedback for '+q.answers[index]);
    button.setAttribute('aria-expanded','true');
    const status=card.querySelector('[data-review-blank-status]');if(status)status.textContent='Blank '+(index+1)+'. Feedback for '+q.answers[index]+' opened below the passage.';
  }
  function transferParagraph(destination,position,key=selectedParagraph.key) {
    if(!editable())return;
    const s=state.session,q=s.questions[s.index];if(q.type!=='reorder'||!q.items.some(item=>item.key===key))return;
    s.answers[q.uid]=exam.moveParagraph(q,s.answers[q.uid]||[],key,destination,position);
    selectedParagraph={key,panel:destination};persist();renderSession();focusParagraph();
  }
  function advanceExam() {
    const s=state.session;
    if(!s||s.done||s.manualPause||!exam.isExam(s))return;
    examNotice=null;
    if(expireSession())return;
    if(s.index===s.questions.length-1)return finish();
    const submittedQuestion=s.questions[s.index];
    recordTime();cancelAudio();
    const stage=timing.current(s);
    if(stage&&s.index===stage.last)timing.advance(s,Date.now());else s.index++;
    s.stageNotice='';selectedWord='';selectedParagraph={};persist();renderSession();
    host.querySelector('[data-exam-title]')?.focus();
    if(submittedQuestion.type==='swt')gradeSwt(submittedQuestion);
  }
  function examAction(action) {
    const s=state.session;
    if(action==='exam-stay'){examNotice=null;renderSession();host.querySelector('[data-action="exam-next"]')?.focus();return;}
    if(action==='exam-confirm'){
      const pending=examNotice?.action;if(!pending)return;examNotice=null;
      if(pending==='exit')return home();
      if(pending==='submit')return finish();
      return advanceExam();
    }
    if(action==='exam-exit'){
      persist();examNotice={action:'exit',message:'Leave the test screen? '+(s.deadline==null?'Your progress will be saved.':'Your timer will pause until you resume.')+' Resume this question from Reading home. '+saveNotice+'.'};
    }else if(action==='exam-next')return advanceExam();
    renderSession();host.querySelector('[data-action="exam-stay"]')?.focus();
  }
  async function click(e) {
    if (cancelPreparation) return;
    if(savingNavigation&&savingNavigation.serial===requestSerial)return;
    if(!owner||identity()!==owner||!state)return;
    if(practiceReview){
      const button=e.target.closest('button');
      if(button&&!button.disabled&&!(e.detail>1&&button.dataset.move!==undefined))return clickPracticeReview(button);
      return;
    }
    if(expireSession() && viewingQuestion)return;
    // Pearson allows a selected single answer to be clicked again to clear it.
    if(e.target.matches?.('input[type="radio"][data-choice]')&&editable()){
      const q=state.session.questions[state.session.index],index=Number(e.target.dataset.choice);
      if(['mcsa','hcs'].includes(q.type)&&(state.session.answers[q.uid]||[]).includes(index)){
        e.preventDefault();state.session.answers[q.uid]=[];persist();renderSession();return;
      }
    }
    const b=e.target.closest('button');
    if(!b){
      if(state.session?.questions[state.session.index]?.type==='reorder'&&selectedParagraph.key){selectedParagraph={};renderSession();}
      return;
    }
    if(b.disabled)return;
    const d=b.dataset,s=state.session;
    if(d.readingReview){
      const saved=completedRecords(d.readingReviewUid).find(record=>record.id===d.readingReview);
      if(saved)return openPracticeReview(saved.practiceUid,saved,captureLibrary(saved.practiceUid,'feedback'));
      return;
    }
    if(d.action==='exam-pause'&&s&&!s.done&&exam.isExam(s)){
      if(!parkSession(s,{explicit:true}))return;
      const q=s.questions[s.index],audio=s.audioStates?.[q.uid];
      if(['playing','loading'].includes(audio?.status))s.audioStates[q.uid]={status:'paused',progress:speaker?.pause()||audio.progress||null,message:'Audio paused at your current position.'};
      else if(audio?.status==='countdown')s.audioStates[q.uid]={status:'paused-countdown',remainingMs:Math.max(0,audio.readyAt-Date.now()),message:'Audio countdown paused.'};
      persist();renderSession();return;
    }
    if(d.action==='exam-resume'&&s?.manualPause){speaker?.unlock();const q=s.questions[s.index],audio=s.audioStates?.[q.uid];
      if(typeof window!=='undefined'&&window.PortalExamMode?.prepare&&!await window.PortalExamMode.prepare('reading',host,{immediate:true}))return;
      if(!resumeParkedSession(s,{explicit:true}))return;
      if(audio?.status==='paused-countdown')s.audioStates[q.uid]={status:'countdown',readyAt:Date.now()+audio.remainingMs,message:'Audio starts shortly.'};
      if(audio?.status==='paused'){s.audioStates[q.uid]={status:'loading',progress:audio.progress,message:'Resuming audio…'};
        if(!speaker?.resume())speaker?.play(q.uid,q.audioText,{...playback(q),resumeAt:audio.progress});}
      persist();renderSession();return;
    }
    // Unlock Web Audio while a real click is active, before any async load or countdown.
    if(d.start||d.practiceUid||d.draft!==undefined||d.history!==undefined||d.question!==undefined||d.move!==undefined||['play','soundcheck','resume','exam-next','exam-confirm'].includes(d.action))speaker?.unlock();
    if(d.browseLibrary)return browseLibrary(d.browseLibrary);
    if(d.libraryPage!==undefined&&libraryView){
      const page=Number(d.libraryPage),max=Math.ceil(libraryQuestions().length/10);
      if(Number.isInteger(page)&&page>=0&&page<max){const next=page+(page>libraryView.page?1:-1);libraryView.page=page;refreshLibraryList();(host.querySelector('[data-library-page="'+next+'"]:not([disabled])')||host.querySelector('[data-library-page]:not([disabled])'))?.focus();}return;
    }
    if(d.practiceUid){
      if(s&&!s.done)parkSession(s);
      if((pendingPracticeSave||s&&!s.done)&&!persist()&&!await backupReady())return;
      if(libraryView)libraryView=captureLibrary(d.practiceUid,'practice');
      return start('practice',d.practiceUid);
    }
    if(d.readingResume){
      const draft=[state.session,...(state.drafts||[])].find(item=>item?.id===d.readingResume);
      if(libraryView&&draft)libraryView=captureLibrary(draft.practiceUid,'resume');
      if(s&&!s.done&&!persist()&&!await backupReady())return;
      return showRequested({attemptId:d.readingResume,context:libraryView});
    }
    if(d.savedPracticeAttempt&&s?.practiceUid){if(s&&!s.done&&!persist()&&!await backupReady())return;return showRequested({attemptId:d.savedPracticeAttempt,context:s?.practiceContext||libraryView});}
    if(d.action==='current-listening-bank')return typeof switchSection==='function'?switchSection('listening-'+libraryView.id):home();
    if(d.action==='practice-home')return typeof switchSection==='function'?switchSection('practice-hub'):home();
    if(d.action==='mock-home')return typeof switchSection==='function'?switchSection('mock-tests'):home();
    if(d.start){if(s&&!s.done){parkSession(s);state.drafts=[s,...(state.drafts||[]).filter(r=>r.id!==s.id)];persist();}return start(d.start);}
    if(d.action==='soundcheck')return speaker.play('soundcheck','Welcome to IPT Brisbane. If you can hear this sentence, your audio is ready for the mixed reading mock.');
    if(d.draft!==undefined){const draft=state.drafts[Number(d.draft)];if(!draft)return;cancelAudio();state.drafts=state.drafts.filter(r=>r.id!==draft.id);if(s&&!s.done){parkSession(s);state.drafts.push(s);}state.session=draft;repairSession(draft);resumeParkedSession(draft);persist();return render();}
    if(d.history!==undefined){
      const saved=state.history[Number(d.history)];if(!saved)return;
      if(saved.done&&saved.practiceUid)return openPracticeReview(saved.practiceUid,saved,captureLibrary(saved.practiceUid,'feedback'));
      cancelAudio();if(s&&!s.done){parkSession(s);state.drafts=[s,...state.drafts.filter(r=>r.id!==s.id)];}state.session=JSON.parse(JSON.stringify(saved));repairSession(state.session);persist();render();resumeSwtAssessments();return;
    }
    if(d.action==='home')return s?.practiceUid ? browseLibrary(s.questions[0].type,undefined,undefined,s.practiceUid) : home();
    if(d.action==='resume'){if(s&&!s.done&&resumeParkedSession(s))persist();return render();}
    if(!s)return;
    if(s.done){
      if(d.reviewBlank!==undefined)return showWordFeedback(b);
      if(d.reviewBlankClose!==undefined)return closeWordFeedback(b.closest('[data-review-question]'),true);
      if(d.reviewFilter!==undefined&&Object.hasOwn(review.filters,d.reviewFilter)){reviewView.filter=d.reviewFilter;applyReviewFilters();return;}
      if(d.reviewType!==undefined&&Object.hasOwn(taskLabels,d.reviewType)){reviewView.type=reviewView.type===d.reviewType?'all':d.reviewType;applyReviewFilters();return;}
      if(d.reviewReset!==undefined){reviewView.filter='all';reviewView.type='all';applyReviewFilters();return;}
    }
    if(s.done && d.action==='retry-all-swt')return Promise.all(s.questions.filter(q=>q.type==='swt'&&mock.scoreExtra(q,s.answers[q.uid],s.assessments[q.uid]).pending).map(q=>gradeSwt(q)));
    if(s.done && d.reviewUid){
      const item=s.questions.find(q=>q.uid===d.reviewUid);if(!item)return;
      if(d.action==='retry-swt'&&item.type==='swt')return gradeSwt(item);
      if(d.action==='play'&&mock.isAudio(item))return speaker.play(item.uid,item.audioText,playback(item));
      return;
    }
    recordTime();const q=s.questions[s.index];
    const testing=exam.isExam(s)&&!s.done;
    if(testing&&d.action?.startsWith('exam-'))return examAction(d.action);
    // Exam questions can only advance through Next; review unlocks after submission.
    if(testing&&(d.question!==undefined||d.move!==undefined||d.action==='flag'||d.action==='check'))return;
    if(d.action==='play'&&mock.isAudio(q)){if(!s.done&&['countdown','loading','playing','complete'].includes(s.audioStates[q.uid]?.status))return;return speaker.play(q.uid,q.audioText,playback(q));}
    if(d.action==='skip-audio'&&s.practiceUid&&s.audioSkipAvailable&&!s.done&&mock.isAudio(q)){
      cancelAudio();s.audioStates[q.uid]={status:'skipped',message:'Audio skipped for this reattempt. Answer now or play the audio.'};persist();renderSession();return;
    }
    if(d.action==='retry-swt'&&q.type==='swt')return gradeSwt(q);
    if(d.move!==undefined&&s.practiceUid){
      const items=practiceQueue(s),index=items.findIndex(item=>item.uid===s.practiceUid),target=items[index+Number(d.move)];
      if(index>=0)return movePractice(target,d.move,s.practiceContext);
      return;
    }
    if(d.question!==undefined||d.move!==undefined){cancelAudio();s.index=Math.max(0,Math.min(s.questions.length-1,d.question!==undefined?Number(d.question):s.index+Number(d.move)));selectedWord='';persist();return renderSession();}
    if(d.action==='flag'){s.flags=s.flags.includes(q.uid)?s.flags.filter(x=>x!==q.uid):[...s.flags,q.uid];persist();return renderSession();}
    if(d.action==='submit'){
      const unfinished=s.questions.filter(item=>mock.isAudio(item)&&s.audioStates[item.uid]?.status!=='complete').length;
      const audioScoring=completeEvidence(s)?'Unanswered audio items will receive zero marks.':'Audio items with no saved selections will be excluded.';
      const message=unfinished ? unfinished+' recording'+(unfinished===1?' has':'s have')+' not finished. Your saved selections will be scored. '+audioScoring+' Keep listening or finish and review?' : 'Finish this reading session and show the answers?';
      const accepted=!unfinished || await (typeof globalThis.portalConfirm==='function'
        ? globalThis.portalConfirm(message,{title:'Finish reading session',confirmLabel:'Finish and review'})
        : Promise.resolve(true));
      if(accepted&&state.session?.id===s.id&&!practiceReview)finish();return;
    }
    if(d.action==='retry-question'&&s.practiceUid){
      if(starting)return;cancelAudio();if(!persist()&&!await backupReady())return;
      libraryView=s.practiceContext?{...s.practiceContext,selectedUid:s.practiceUid}:null;
      if(!s.done)state.drafts=[JSON.parse(JSON.stringify(s)),...(state.drafts||[]).filter(item=>item.id!==s.id)];
      return start('practice',s.practiceUid,true);
    }
    if(d.action==='edit-answer'&&s.practiceUid&&practiceSkill(q.type)==='reading'&&!s.done&&!s.manualPause&&!expireSession()){
      s.checked=s.checked.filter(uid=>uid!==q.uid);
      persist();
      return renderSession();
    }
    if(!editable())return;
    if(q.type==='reorder'){
      if(d.paragraph!==undefined){selectedParagraph={key:d.paragraph,panel:d.panel};renderSession();focusParagraph();return;}
      if(d.transfer!==undefined)return transferParagraph(d.transfer);
      if(d.orderStep!==undefined&&selectedParagraph.panel==='target'){
        const a=s.answers[q.uid]||[],i=a.indexOf(selectedParagraph.key),j=i+Number(d.orderStep);
        if(i<0||j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];s.answers[q.uid]=a;persist();renderSession();focusParagraph();return;
      }
    }
    if(d.hiwWord!==undefined&&q.type==='hiw'){const index=Number(d.hiwWord),a=s.answers[q.uid]||[];s.answers[q.uid]=a.includes(index)?a.filter(x=>x!==index):[...a,index];b.setAttribute('aria-pressed',String(s.answers[q.uid].includes(index)));persist();return;}
    if(d.action==='check'){
      if(s.practiceUid&&practiceSkill(q.type)==='reading'&&!s.answers[q.uid]?.some(value=>value!=null&&value!=='')){
        const status=host.querySelector('.reading-practice-submit [data-save-status]');
        if(status)status.textContent='Enter an answer before checking.';
        return;
      }
      s.checked.push(q.uid);persist();return renderSession();
    }
    if(d.word!==undefined){selectedWord=d.word;host.querySelectorAll('[data-word]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.word===selectedWord)));return;}
    if(d.blank!==undefined)return place(Number(d.blank),selectedWord);
    if(d.clear!==undefined){(s.answers[q.uid]||[])[Number(d.clear)]='';persist();return renderSession();}
    if(d.reorder!==undefined&&q.type==='reorder'){
      // Retry/cloud restore can leave an explicit empty array. Start from the
      // same visible order as questionHTML rather than swapping undefined entries.
      const saved=(s.answers[q.uid]||[]).filter(key=>q.items.some(item=>item.key===key));
      const a=saved.length===q.items.length?[...saved]:q.items.map(x=>x.key);
      const i=Number(d.reorder),direction=Number(d.direction),j=i+direction;
      if(!Number.isInteger(i)||![-1,1].includes(direction)||i<0||i>=a.length||j<0||j>=a.length)return;
      [a[i],a[j]]=[a[j],a[i]];s.answers[q.uid]=a;persist();return renderSession();
    }
  }
  return { open, leave, reset, score, diagnostic, report, remaining, storageKey, totals, receiveProgress, refreshProgress, setSyncStatus };
});
