(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./practice-studio'):root.PracticeStudio,typeof module==='object'&&module.exports?require('./speaking-start-cue'):root.SpeakingStartCue,typeof module==='object'&&module.exports?require('./speaking-images'):root.SpeakingImages,typeof module==='object'&&module.exports?require('./speaking-sample'):root.SpeakingSample,typeof module==='object'&&module.exports?require('./speaking-reference-audio'):root.SpeakingReferenceAudio);
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SpeakingPractice=api.createController(root,{getUserId:()=>typeof currentUserId==='undefined'?'':currentUserId});
})(typeof globalThis==='undefined'?this:globalThis,function(studio,cues,images,imageSample,referenceAudio){
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function paceEligible(e){
    return e?.sufficient===true&&!e.fluencyCoverageHold&&Number.isInteger(e.spokenWords)&&e.spokenWords>=12&&
      Number.isFinite(e.durationSeconds)&&e.durationSeconds>=6;
  }
  // Conversational guide from https://virtualspeech.com/blog/average-speaking-rate-words-per-minute
  // Require at least 12 words and six seconds of speech span. These are display safeguards only.
  function paceFeedback(e,words,analysis){
    if(!paceEligible(e))return '';
    let seconds;
    if(Array.isArray(words)&&words.length===e.spokenWords&&words.every((w,i)=>
      Number.isFinite(w?.start)&&Number.isFinite(w.end)&&w.start>=0&&w.end>w.start&&
      w.end<=e.durationSeconds+.05&&(!i||w.start>=words[i-1].end))){
      seconds=words[words.length-1].end-words[0].start;
    }else if(analysis&&Math.abs(analysis.duration-e.durationSeconds)<.5){
      // Sparse replay cues or unavailable pronunciation. Use the existing local
      // audio analysis, ignoring isolated voiced frames and retaining internal pauses.
      const voiced=analysis.frames.filter(f=>Number.isFinite(f.st)&&Number.isFinite(f.t));
      if(voiced.length<80)return '';
      const first=voiced.findIndex((f,i)=>voiced[i+3]?.t-f.t<=.125);
      const last=voiced.findLastIndex((f,i)=>f.t-voiced[i-3]?.t<=.125);
      if(first<0||last<=first)return '';
      seconds=voiced[last].t-voiced[first].t+.05;
    }
    if(!Number.isFinite(seconds)||seconds<6)return '';
    return '<div class="speaking-delivery-summary"><span>Speaking pace <strong>'+Math.round(60*e.spokenWords/seconds)+' WPM</strong></span>'
      +'<span>Practice guide <strong>120–150 WPM</strong></span></div>'
      +'<p class="speaking-footnote">Words per minute include pauses between words. Aim for clear, natural phrasing. PTE has no fixed WPM target.</p>';
  }
  // Suggested content words, not a required reading or a scoring key.
  function emphasisWords(text) {
    const clips=(String(text||'').match(/[\p{L}\p{N}]+(?:['’‘‐‑-][\p{L}\p{N}]+)*[.,;:!?]?/gu)||[])
      .map(word=>({word,cue:'suggest'}));
    const picks=imageSample?.emphasisTargets?.(clips,Infinity)||[];
    return new Set([...picks].map(i=>clips[i].word.toLowerCase().replace(/[’‘]/g,"'").replace(/[.,;:!?]$/,'')));
  }
  function contentWords(text) {
    const skip=new Set(('this that these those there here their they them then than when where what which whose whom while with from into over under after before between through about have having been were being would could should will must might also some more most many such very only just often even other each both does your our because during without within however already still every well').split(' '));
    const words=String(text||'').toLowerCase().replace(/[’‘]/g,"'").match(/[\p{L}\p{N}]+(?:['’‘‐‑-][\p{L}\p{N}]+)*/gu)||[];
    const rank=new Map();
    for(const [i,w] of words.entries()){
      if(skip.has(w)||w.length<4&&!/\d/.test(w))continue;
      const weight=Math.min(10,w.length)+(i===words.length-1&&words.length>7?3:0)+(/\d/.test(w)?6:0)+(rank.has(w)?3:0);
      rank.set(w,Math.max(weight,rank.get(w)||0));
    }
    return new Set([...rank.keys()].sort((a,b)=>rank.get(b)-rank.get(a)).slice(0,Math.ceil(words.length/3)));
  }

  // Average source samples into the same 50 ms, 8 kHz frame used for saved audio.
  function pitchSamples(input,rate,frame) {
    const step=rate/8000;
    let cursor=input.length-Math.round(frame.length*step);
    const start=cursor;
    for(let i=0;i<frame.length;i++){
      const end=start+Math.round((i+1)*step),count=end-cursor;
      let sum=0;
      while(cursor<end)sum+=input[cursor++];
      frame[i]=sum/count;
    }
    return frame;
  }

  function drawPitch(canvas,points,now) {
    const ctx=canvas.getContext('2d'),w=canvas.clientWidth,h=canvas.clientHeight;
    if(!ctx||!w||!h)return;
    if(canvas.width!==w*2||canvas.height!==h*2){canvas.width=w*2;canvas.height=h*2;}
    ctx.setTransform(2,0,0,2,0,0);
    ctx.clearRect(0,0,w,h);
    const voiced=points.map(p=>p.hz).filter(Boolean).sort((a,b)=>a-b);
    const median=voiced[Math.floor(voiced.length/2)];
    const st=hz=>12*Math.log2(hz/median);
    const range=Math.max(8,...voiced.map(hz=>Math.ceil(Math.abs(st(hz)))));
    const y=value=>h/2-value*(h/2-12)/range;
    ctx.font='11px system-ui';
    ctx.textBaseline='middle';
    for(const tick of [range,0,-range]){
      ctx.fillStyle='#68768a';
      ctx.fillText(tick===0?'0 ST':(tick>0?'+':'')+tick,1,y(tick));
      ctx.fillStyle=tick?'#8993aa40':'#8993aa88';
      ctx.fillRect(34,y(tick),w-42,1);
    }
    ctx.beginPath();
    ctx.lineWidth=2.4;
    ctx.lineJoin='round';
    ctx.strokeStyle='#7455e6';
    let last=null;
    for(const {t,hz} of points){
      if(!hz){last=null;continue;}
      const x=w-8-(now-t)*(w-42)/8000,py=y(st(hz));
      if(last!==null&&t-last<130)ctx.lineTo(x,py);
      else ctx.moveTo(x,py);
      last=t;
    }
    ctx.stroke();
    if(last===now){
      ctx.beginPath();
      ctx.arc(w-8,y(st(points.at(-1).hz)),4,0,Math.PI*2);
      ctx.fillStyle=ctx.strokeStyle;
      ctx.fill();
    }
  }

  function passageMarkup(q,hints=false) {
    const important=hints?emphasisWords(q.text):new Set();
    if(q.type!=='ra')return esc(q.text);
    let end=0;
    const words=q.text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’‘\u2010\u2011-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*|[.,](?<=\d[.,])\d+)*/gu);
    const parts=[];
    for(const {0:word,index} of words){
      parts.push(esc(q.text.slice(end,index)),'<button type="button" data-speaking-pronounce '+(important.has(word.toLowerCase().replace(/[’‘]/g,"'"))?'data-key-word ':'')+'aria-pressed="false" aria-label="Hear '+esc(word)+' in American English">'+esc(word)+'</button>');
      end=index+word.length;
    }
    return parts.join('')+esc(q.text.slice(end));
  }
  const pronunciationHint='<p class="speaking-footnote">Select any word to hear it in American English. Pronunciation plays between recordings.</p>';
  function acousticMeasurements(praat,span){
    const valid=(value,min,max)=>Number.isFinite(value)&&(span===undefined||(value>=min&&value<=max));
    const measurements=[
      valid(praat?.pauseSeconds,.24,span+.01)&&'Low-volume interval '+praat.pauseSeconds.toFixed(2)+' s',
      valid(praat?.pitchSpanSemitones,0,36)&&'Pitch variation '+praat.pitchSpanSemitones.toFixed(1)+' semitones',
      valid(praat?.intensityDeltaDb,-80,80)&&'Intensity '+praat.intensityDeltaDb.toFixed(1)+' dB relative to the recording'
    ].filter(Boolean);
    return measurements.length?'<br><small>'+esc(measurements.join(' · '))+'</small>':'';
  }
  function acousticObservationCoaching(evidence,playerId){
    if(!Array.isArray(evidence))return '';
    const notes=evidence.filter(item=>item?.kind==='acoustic-observation'&&Number.isFinite(item.start)&&item.start>=0&&
      Number.isFinite(item.end)&&item.end>item.start&&typeof item.observation==='string'&&item.observation.trim());
    return notes.length?'<section class="speaking-delivery-coaching"><h4>Recording observations</h4><p>Listen back to these moments when you practise.</p>'+
      notes.map(({start,end,observation,praat})=>'<p>'+(imageSample?.replayLink(playerId,start,end)||'<strong>'+esc(start.toFixed(2))+'–'+esc(end.toFixed(2))+'s</strong>')+' '+
        esc(observation.trim())+acousticMeasurements(praat,end-start)+'</p>').join('')+'</section>':'';
  }
  const contentNeedsReview=r=>!!r&&(r.scoringMode==='local'||r.score_provisional===true||r.needs_semantic_review===true||r.contentStatus==='unavailable'||r.total==null);
  const contentMark=result=>result.deliveryScale===90&&imageSample?.contentMark
    ? imageSample.contentMark(result.total,result.maximum) : {score:result.total,maximum:result.maximum};
  const contentScoreLabel=result=>{
    const mark=contentMark(result);
    return esc(mark.score)+'/'+esc(mark.maximum);
  };
  const time=n=>{const seconds=Math.ceil(Math.max(0,n));return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');};
  const imageCategories=Object.freeze({bar:'Bar chart',line:'Line graph',pie:'Pie chart',process:'Process chart',table:'Table',map:'Map',mixed:'Mixed charts',photo:'Random image / photograph',other:'Other diagram',unclassified:'Unclassified'});
  function imageCategory(q) {
    if(q.type!=='di')return '';
    const raw=String(q.imageCategory||q.visual?.kind||'').trim().toLowerCase().replace(/[ _-]+/g,'');
    const aliases={bar:'bar',barchart:'bar',bargraph:'bar',line:'line',linegraph:'line',linechart:'line',pie:'pie',piechart:'pie',process:'process',processchart:'process',flowchart:'process',table:'table',map:'map',mixed:'mixed',mixedcharts:'mixed',photo:'photo',photograph:'photo',photography:'photo',random:'photo',randomimage:'photo',picture:'photo',scene:'photo',other:'other',diagram:'other'};
    return Object.prototype.hasOwnProperty.call(aliases,raw)?aliases[raw]:'unclassified';
  }
  function filterQuestions(questions,type,{search='',category='all',prediction='all',transcriptMatches=null}={}) {
    const query=String(search).trim().toLowerCase();
    const rows=questions.filter(q=>q.type===type&&(prediction==='all'||(prediction==='weekly'?q.predictionSource?.weekly:!q.predictionSource))&&(type!=='di'||category==='all'||imageCategory(q)===category))
      .map(q=>({q,text:[q.id,q.title,q.topic,q.predictionSource?.sourceId,imageCategories[imageCategory(q)]].filter(Boolean).join(' ')}));
    const matches=globalThis.PortalUx?globalThis.PortalUx.search(rows,query,['text']):rows.filter(row=>row.text.toLowerCase().includes(query));
    const results=new Set(matches);
    if(transcriptMatches)for(const row of rows)if(transcriptMatches.has(String(row.q.id)))results.add(row);
    return [...results].map(row=>row.q);
  }
  function createController(env,{getUserId=()=>env.currentUserId||''}={}) {
    const referencePlayer=referenceAudio?.createPlayer(env),referenceHosts=new WeakSet();
    const doc=env.document,now=()=>env.Date?env.Date.now():Date.now(),pendingUploads=new Map(),startCue=cues.create(env),imageViewer=images.create(env);
    let host,catalog,owner='',activeType='',attempt=null,serial=0,visible=false,busy=false,saveQueue=Promise.resolve();
    let phase='idle',deadline=0,clockId,promptAudio,stream,recorder,playbackUrl='',playbackBlob,playbackRequest,uploadBlob=null,notice='';
    let practiceMode='timed',promptRequest,promptSource='',promptAttemptId='',promptSkipped=false,reviewQuestionId='';
    let preview = null;
    function closePreview() {
      if (!preview) return;
      const {dialog, stop} = preview;
      preview = null;
      stop();
      dialog.close();
      dialog.remove();
    }
    async function previewPassage(id) {
      if (busy || id !== attempt?.questionId || modeOf(attempt)!=='untimed' || !canHearReference() || attempt.recording || activeType !== 'ra' || preview) return;
      const q = catalog.questions.find(item => item.type === 'ra' && item.id === id);
      if (!q) return;
      const dialog = doc.createElement('dialog');
      dialog.className = 'ra-preview';
      dialog.setAttribute('aria-labelledby','ra-preview-title');
      dialog.innerHTML = '<h3 id="ra-preview-title">'+esc(q.title)+'</h3>'
        + '<p class="speaking-footnote">Listen as often as you like before starting. Select a word for American pronunciation.</p>'
        + '<div class="speaking-read-aloud-passage"></div>'
        + '<div class="ra-preview-controls"><label>Accent <select name="accent"><option value="en-us">American English</option><option value="en-gb">British English</option></select></label>'
        + '<label>Speed <select name="rate"><option value="0.75">0.75×</option><option value="0.9">0.9×</option><option value="1" selected>1×</option></select></label></div>'
        + '<p role="status">Loading passage…</p><div class="ra-preview-controls"><button type="button" class="portal-button" data-listen disabled>Play sample</button>'
        + '<button type="button" class="portal-button" data-close>Close</button></div>';
      const status = dialog.querySelector('[role=status]');
      const accent = dialog.querySelector('[name=accent]');
      const speed = dialog.querySelector('[name=rate]');
      const play = dialog.querySelector('[data-listen]');
      const speech = env.speechSynthesis;
      const voices = new Map();
      let audio, utterance;
      function stop() {
        stopPronunciation();
        audio?.pause();
        audio = null;
        if (utterance) {
          utterance = null;
          speech.cancel();
        }
        play.textContent = 'Play sample';
      }
      function listVoices() {
        if (!speech || !env.SpeechSynthesisUtterance) return;
        const available = speech.getVoices();
        for (const [locale, label] of [['en-au','Australian'],['en-in','Indian'],['en-za','South African']]) {
          const voice = locale !== 'en-au' && imageSample?.preferredVoice ? imageSample.preferredVoice(available,locale) : available.find(v => v.lang.toLowerCase().replace('_','-') === locale);
          if (!voice) continue;
          const listed = voices.has(locale);
          voices.set(locale,voice);
          if (listed) continue;
          const option = doc.createElement('option');
          option.value = locale;
          option.textContent = label+' English · device voice';
          accent.append(option);
        }
      }
      preview = {dialog,id,stop(){
        speech?.removeEventListener?.('voiceschanged',listVoices);
        stop();
      }};
      dialog.querySelector('[data-close]').onclick = closePreview;
      dialog.oncancel = event => { event.preventDefault(); closePreview(); };
      host.append(dialog);
      dialog.showModal();
      listVoices();
      speech?.addEventListener?.('voiceschanged',listVoices);
      try {
        const response = await env.fetch('/assets/ra-preview/passages.json');
        if (!response.ok) throw Error();
        const passages = await response.json();
        if (preview?.dialog !== dialog) return;
        const text = passages[id];
        if (!Object.hasOwn(passages,id) || typeof text !== 'string') throw Error();
        dialog.querySelector('.speaking-read-aloud-passage').innerHTML = passageMarkup({type:'ra',text});
        status.textContent = '';
        play.disabled = false;
        accent.onchange = speed.onchange = () => { stop(); status.textContent = ''; };
        play.onclick = () => {
          const playing = audio || utterance;
          stop();
          status.textContent = '';
          if (playing) return;
          play.textContent = 'Stop sample';
          const voice = voices.get(accent.value);
          const sample = voice ? new env.SpeechSynthesisUtterance(text)
            : new env.Audio('/assets/ra-preview/'+encodeURIComponent(id)+'-'+accent.value+'.mp3');
          const finish = failed => {
            if (sample !== audio && sample !== utterance) return;
            audio = utterance = null;
            play.textContent = 'Play sample';
            status.textContent = failed ? 'Playback failed. Try another accent or replay the sample.' : '';
          };
          sample.onerror = () => finish(true);
          if (voice) {
            utterance = sample;
            sample.lang = voice.lang;
            sample.voice = voice;
            sample.rate = Number(speed.value);
            sample.onend = () => finish(false);
            speech.speak(sample);
          } else {
            audio = sample;
            sample.playbackRate = Number(speed.value);
            sample.onended = () => finish(false);
            sample.play().catch(() => finish(true));
          }
        };
      } catch {
        if (preview?.dialog === dialog) status.textContent = 'Sample unavailable. Close and reopen to retry.';
      }
    }
    let stopModel=null;
    const canPronounce=()=>!!preview||attempt?.question.type==='ra'&&phase!=='recording';
    function stopPronunciation(){
      stopModel?.();
      stopModel=null;
    }
    function pronounce(button){
      preview?.stop();
      stopPronunciation();
      referencePlayer?.stop();
      for(const player of host.querySelectorAll('audio'))player.pause();
      const status=preview?.dialog.querySelector('[role=status]')||doc.getElementById('speaking-pronunciation-status');
      button.setAttribute('aria-pressed','true');
      stopModel=env.playModelAudio({word:button.dataset.word||button.textContent.trim()},status,button,()=>{
        button.setAttribute('aria-pressed','false');
        stopModel=null;
      });
    }
    const modeOf=a=>a?.practiceMode==='untimed'?'untimed':'timed';
    const timedListeningTask=()=>modeOf(attempt)==='timed'&&['rl','sgd'].includes(attempt?.question.type);
    const timedPromptTask=()=>modeOf(attempt)==='timed'&&!!attempt?.question.audioUrl;
    const pausedClocks=new Map();let restoringClock=null;
    const cueType=type=>['rs','rl','sgd'].includes(type);
    const modeName=mode=>mode==='untimed'?'Untimed practice':'Timed practice';
    const matchingMode=a=>modeOf(a)===practiceMode;
    const retryBlocked=a=>a?.assessment?.retryBlocked===true;
    const blockedNotice='This assessment could not be confirmed. Your recording and any confirmed marks are saved.';
    function releasePromptSource(){promptRequest?.abort();promptRequest=null;if(promptSource)env.URL.revokeObjectURL(promptSource);promptSource='';promptAttemptId='';}
    function modePicker(){
      const timed=practiceMode==='timed';
      return '<button type="button" class="practice-timed-switch" role="switch" aria-checked="'+timed+'" data-speaking-mode="'+(timed?'untimed':'timed')+'">Timed</button>';
    }
    let captureGeneration=0,levelContext,levelTimer,permissionTimer;
    let historyCache=null,historyRequest=null,historyScope='',focusedQuestion='';
    let comparisonTimer,comparisonBusy=false,kokoroState;
    let assessmentTimer,assessmentPolling=false,navigationPending=false,captureCompletion=null;
    const assessmentRequests=new Map(),uploadRequests=new Map(),contentRetries=new Set(),imageRetries=new Set();
    const recordingPrefix=user=>JSON.stringify(user)+':';
    async function pendingRecording(action,user,id,blob) {
      const prefix=recordingPrefix(user),key=prefix+id;
      if(action==='put')pendingUploads.set(key,{id,blob});
      if(action==='delete')pendingUploads.delete(key);
      const local=()=>action==='get'?pendingUploads.get(key)?.blob:action==='list'
        ?[...pendingUploads].filter(([entry])=>entry.startsWith(prefix)).map(([,value])=>value):false;
      if(!env.indexedDB||!env.IDBKeyRange)return local();
      try{
        const result=await new Promise((resolve,reject)=>{
          const open=env.indexedDB.open('ipt-speaking-practice-audio',1);
          open.onupgradeneeded=()=>open.result.createObjectStore('pending');
          open.onerror=()=>reject(open.error);
          open.onsuccess=()=>{
            const db=open.result,tx=db.transaction('pending',action==='get'||action==='list'?'readonly':'readwrite');
            const records=tx.objectStore('pending');
            const request=action==='list'?records.getAll(env.IDBKeyRange.bound(prefix,prefix+'\uffff')):
              action==='get'?records.get(key):action==='put'?records.put({id,blob},key):records.delete(key);
            tx.oncomplete=()=>{db.close();resolve(request.result);};
            tx.onabort=()=>{db.close();reject(tx.error);};
          };
        });
        if(action==='get')return result?.blob||local();
        if(action==='list')return [...new Map([...result,...local()].map(entry=>[entry.id,entry])).values()];
        return true;
      }catch{return local();}
    }
    const libraryFilters=new Map(),pageSize=20;
    const filters=()=>{if(!libraryFilters.has(activeType))libraryFilters.set(activeType,{search:'',category:'all',page:0});return libraryFilters.get(activeType);};
    const token=()=>{
      try{const current=env.sessionStorage?.getItem('pte_impersonate_token')||env.sessionStorage?.getItem('pte_session_token');if(current)return current;}catch{}
      try{return env.localStorage?.getItem('pte_session_token')||'';}catch{return '';}
    };
    const identity=()=>String(getUserId()||'').trim().toLowerCase();
    const localKey=a=>'ipt-speaking:'+owner+':'+a.id;
    const message=text=>{notice=text;const node=doc.getElementById('speaking-notice');if(node)node.textContent=text;};
    const valid=(ticket,user)=>serial===ticket&&identity()===user&&owner===user;
    const assessmentLimitMs=58000;
    async function api(url,body,raw=false,timeoutMs=90000) {
      const headers={'x-session-token':token()};if(body!==undefined)headers['Content-Type']=raw?body.type.split(';')[0]:'application/json';
      const requestToken=token(),requestUser=identity();
      const r=await env.fetch('/api/speaking'+url,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:raw?body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
      const data=await r.json().catch(()=>({error:'The connection was interrupted. Please retry.'}));
      if(requestToken!==token()||requestUser!==identity())throw Error('Your session changed. Reopen this task.');
      if(!r.ok)throw Error(data.error||'The request could not finish. Please retry.');
      if(data?.id&&data?.questionId&&historyCache){historyCache=historyCache.filter(a=>a.id!==data.id);historyCache.push({...data,type:data.question?.type});}
      return data;
    }
    async function loadHistory(refresh=false){
      const scope=identity()+':'+token();
      if(scope!==historyScope){historyScope=scope;historyCache=null;historyRequest=null;}
      if(!refresh&&historyCache)return historyCache;
      if(historyRequest)return historyRequest;
      const request=api('/attempts').then(rows=>{if(historyScope!==scope)throw Error('Your session changed.');historyCache=rows;return rows;}).finally(()=>{if(historyRequest===request)historyRequest=null;});
      historyRequest=request;return request;
    }
    function cacheDraft() {
      const editor=doc.getElementById('speaking-transcript');if(!attempt||attempt.status==='submitted'||!editor)return;
      try{env.localStorage.setItem(localKey(attempt),JSON.stringify({text:editor.value,revision:attempt.revision}));}catch{message('Device draft saving is unavailable. Use Save transcript before leaving.');}
    }
    function draftText(a) {
      try{const local=JSON.parse(env.localStorage.getItem(localKey(a))||'null');if(local&&local.revision>=a.revision)return local.text;}catch{}
      return a.transcript||'';
    }
    function stopLevel() {
      env.clearInterval(levelTimer);levelTimer=null;
      if(levelContext){levelContext.close().catch(()=>{});levelContext=null;}
    }
    function hintKey(){return 'ipt-ra-emphasis:'+owner;}
    function practicePassage(q){
      let enabled=false;
      try{enabled=env.localStorage.getItem(hintKey())==='on';}catch{}
      return '<button type="button" class="speaking-hints" aria-pressed="'+enabled+'" data-emphasis-toggle>Emphasis hints</button>'+
        '<div id="speaking-live-passage" class="speaking-read-aloud-passage">'+passageMarkup(q,true)+'</div>'+pronunciationHint;
    }
    function monitorMicrophone() {
      const Context=env.AudioContext||env.webkitAudioContext;
      const label=doc.getElementById('speaking-mic-status');
      const chart=doc.getElementById('speaking-pitch-chart');
      const detector=env.MockSpeechFeedback?.pitchFrame;
      if(chart)chart.hidden=true;
      if(label)label.textContent='Microphone connected';
      if(!Context||!chart||!detector)return;
      const points=[],frame=new Float32Array(400);
      function unavailable(){
        stopLevel();
        chart.hidden=true;
        if(label)label.textContent='Microphone connected · Pitch display unavailable';
      }
      try {
        levelContext=new Context();
        levelContext.resume().catch(()=>{});
        const analyser=levelContext.createAnalyser(),rate=levelContext.sampleRate;
        analyser.fftSize=2**Math.ceil(Math.log2(rate*.05));
        levelContext.createMediaStreamSource(stream).connect(analyser);
        const data=new Float32Array(analyser.fftSize);
        levelTimer=env.setInterval(()=>{
          if(phase!=='recording')return;
          try{
            if(levelContext.state==='suspended')return;
            analyser.getFloatTimeDomainData(data);
            const t=now(),hz=detector(pitchSamples(data,rate,frame));
            points.push({t,hz});
            while(points.length>200||points[0].t<t-8000)points.shift();
            chart.hidden=false;
            if(label&&label.textContent!=='Live pitch · Last 8 seconds')label.textContent='Live pitch · Last 8 seconds';
            drawPitch(chart,points,t);
          }catch{unavailable();}
        },50);
      }catch{unavailable();}
    }
    function clearAudio(keepCue=false) {
      closePreview();
      stopPronunciation();
      referencePlayer?.stop();
      doc.getElementById('speaking-reference-player')?.pause?.();
      imageViewer.close();
      captureGeneration++;env.clearInterval(permissionTimer);stopLevel();if(keepCue)startCue.cancel();else startCue.close();
      env.clearInterval(clockId);stopPrompt();releasePromptSource();
      if(recorder?.state==='recording')recorder.stop();
      stream?.getTracks().forEach(t=>t.stop());stream=null;
    }
    function stopPrompt(){if(promptAudio){promptAudio.onended=null;promptAudio.onerror=null;promptAudio.pause();promptAudio=null;}}
    function skipCapture(){
      // Skipping discards an unfinished response; it must not upload or score it.
      if(recorder?.state==='recording'){recorder.onstop=null;recorder.ondataavailable=null;recorder.onerror=null;}
      serial++;clearAudio();recorder=null;phase='idle';notice='';
    }
    let disposeReview;
    function detachReview(){
      disposeReview?.();
      disposeReview=null;
    }
    function mountReview(audio,blob,panel){
      const active=attempt,user=owner,session=token(),controller=new AbortController();
      const {signal}=controller;
      const current=()=>!signal.aborted&&panel.isConnected&&attempt===active&&identity()===user&&token()===session;
      let dispose;
      let restoreWords;
      disposeReview=()=>{controller.abort();restoreWords?.();dispose?.();};
      const q=active.question;
      const comparisons=[];
      const model=q.type==='ra'?samplePath(q):Promise.resolve(doc.getElementById('speaking-reference-player')?.getAttribute('src')||(q.type==='rs'?q.audioUrl:null));
      async function compare(url,privateAudio){
        if(!current())throw Error();
        const res=await env.fetch(url,{signal,...(privateAudio?{cache:'no-store',headers:{'x-session-token':session}}:{})});
        if(!res.ok||!current())throw Error();
        const data=await env.MockSpeechFeedback.review(await res.blob());
        if(!data?.frames.length||!current())throw Error();
        return data;
      }
      panel.hidden=false;
      panel.textContent='Preparing intensity and pause review…';
      const history=Promise.race([loadHistory().catch(()=>[]),
        new Promise(resolve=>env.setTimeout(()=>resolve([]),2500))]);
      Promise.all([env.MockSpeechFeedback.review(blob),history,model]).then(([analysis,rows,path])=>{
        if(!current())return;
        if(!analysis?.frames?.length)throw Error();
        const pace=doc.getElementById('speaking-pace');
        if(pace&&!pace.innerHTML)pace.innerHTML=paceFeedback(active.result?.deliveryEvidence,active.reviewWords,analysis);
        if(path){
          const url=q.type==='ra'?path+'-en-us.mp3':path;
          comparisons.push({label:q.type==='ra'?'Model delivery · American English':'Model delivery',load:()=>compare(url,false)});
        }
        const earlier=rows.filter(a=>a.questionId===active.questionId&&a.id!==active.id&&completed(a)&&
          new Date(a.startedAt)<new Date(active.startedAt)).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt));
        for(const [index,row] of earlier.slice(0,5).entries()){
          comparisons.push({label:'Attempt '+(earlier.length-index)+' · '+modeName(modeOf(row)),
            load:()=>compare('/api/speaking/attempts/'+encodeURIComponent(row.id)+'/recording',true)});
        }
        dispose=env.SpeechCoach.mount(panel,{analysis,attempt:active,comparisons,audio,stale:savedDelivery(active.result).stale,
          important:emphasisWords(['ra','rs'].includes(q.type)?q.reference||q.text||active.transcript:active.transcript)});
        // Keep the feedback copy available if analysis fails or playback remounts.
        const words=panel.parentElement?.querySelector('.speaking-result-card .wr-review');
        const transcript=panel.querySelector('.sr-transcript');
        if(words&&transcript){
          const home=words.parentElement, wasOpen=words.open;
          transcript.hidden=false;
          // Keep the detailed waveform controls accessible without displaying
          // two copies of the recording transcript on initial review.
          const tools=doc.createElement('details');
          const label=doc.createElement('summary');
          label.textContent='Word timings and pronunciation practice';
          tools.className='wr-tools';
          tools.append(label);
          for(const node of transcript.querySelectorAll('.sr-key,.sr-words,.sr-focus'))tools.append(node);
          tools.hidden=!tools.querySelector('.sr-words')?.childElementCount;
          transcript.append(words,tools);
          words.open=true;
          restoreWords=()=>{words.open=wasOpen;home.append(words);};
        }
        const fallback=doc.getElementById('speaking-plain-transcript');
        if(fallback&&panel.querySelector('.sr-words')?.childElementCount)fallback.hidden=true;
      }).catch(()=>{
        if(current())panel.textContent='Intensity and pause review unavailable. Use the recording player below.';
      });
    }
    function releasePlayback() {
      detachReview();
      playbackRequest?.controller.abort();playbackRequest=null;
      for(const player of host?.querySelectorAll?.('audio')||[])player.pause?.();
      if(playbackUrl)env.URL.revokeObjectURL(playbackUrl);
      playbackUrl='';playbackBlob=null;
      if(kokoroState?.url)env.URL.revokeObjectURL(kokoroState.url);
      kokoroState=null;
    }
    function reset() {
      stopComparisonPoll();stopAssessmentPoll();
      cacheDraft();serial++;visible=false;navigationPending=false;assessmentRequests.clear();contentRetries.clear();imageRetries.clear();owner='';attempt=null;reviewQuestionId='';activeType='';libraryFilters.clear();catalog=null;historyCache=null;historyScope='';historyRequest=null;focusedQuestion='';pausedClocks.clear();restoringClock=null;clearAudio();pendingUploads.clear();releasePlayback();uploadBlob=null;phase='idle';busy=false;
      if(host)host.replaceChildren();
    }
    function leave() {
      stopComparisonPoll();stopAssessmentPoll();
      if(!reviewQuestionId){rememberClock();cacheDraft();if(attempt?.status==='draft'&&!busy)saveTranscript().catch(()=>{});}
      if(reviewQuestionId)releasePlayback();
      visible=false;serial++;clearAudio();if(['preparing','listening','loading-prompt','lead-in','ready','cue','permission'].includes(phase))phase='idle';
      for(const audio of host?.querySelectorAll?.('audio')||[])audio.pause();
    }
    function chrome(content, repeatReview=false) {
      detachReview();
      closePreview();
      stopPronunciation();
      referencePlayer?.stop();
      doc.getElementById('speaking-reference-player')?.pause?.();
      if(host.addEventListener&&!referenceHosts.has(host)){
        referenceHosts.add(host);
        host.addEventListener('play',event=>{
          if(event.target.tagName!=='AUDIO')return;
          if(event.target.id==='speaking-reference-player'&&!canHearReference()){event.target.pause();return;}
          stopPronunciation();
          referencePlayer?.stop();
          for(const audio of host.querySelectorAll('audio'))if(audio!==event.target)audio.pause();
        },true);
      }
      const locked=!!(busy||navigationPending||uploadBlob||phase==='saving'||phase==='recording');
      imageViewer.close();host.innerHTML='<div class="speaking-workspace practice-studio" '+(attempt||reviewQuestionId?'data-practice-question':'')+(repeatReview?' data-repeat-review':'')+'>'+studio.navigation('speaking','speaking-'+activeType,{disabled:locked})+'<div class="practice-studio-content"><p id="speaking-notice" role="status" aria-live="polite">'+esc(notice)+'</p>'+(!attempt&&!reviewQuestionId?'<section class="practice-studio-library">'+content+'</section>':content)+'</div><dialog id="speaking-image-dialog" class="speaking-image-viewer" aria-label="Full-size question image"></dialog></div>';
      images.bindFallback(host);
      imageSample?.bindReplay(host,{resolveAudio:async playerId=>{
        const id=attempt?.id,ticket=serial,user=owner,session=token();
        if(!playbackUrl)await loadPlayback();
        if(visible&&valid(ticket,user)&&token()===session&&attempt?.id===id)return doc.getElementById(playerId)?.querySelector('audio');
      }});
      host.onclick=click;host.oninput=e=>{if(e.target.id==='speaking-search'){filters().search=e.target.value;refreshFilteredList();}else cacheDraft();};host.onchange=change;
    }
    async function open(type, questionId, request={}) {
      const user=identity();if(!user)return;
      if(request.navigation&&attempt&&!reviewQuestionId&&owner===user){if(!await prepareNavigation())return;}
      if(owner&&owner!==user)reset();if(owner!==user){try{practiceMode=env.localStorage.getItem('ipt-speaking-mode:'+user)==='untimed'?'untimed':'timed';}catch{practiceMode='timed';}}owner=user;if(['timed','untimed'].includes(request.mode))practiceMode=request.mode;activeType=type;visible=true;host=doc.getElementById('speakingPane');
      const ticket=++serial,session=token();
      try{
        catalog ||= await api('/catalog');if(!valid(ticket,user)||!visible)return;
        const context=request.context&&(!request.context.type||request.context.type===type)?request.context:null;
        if(context)libraryFilters.set(type,{...context});
        if(request.library){attempt=null;reviewQuestionId='';releasePromptSource();releasePlayback();phase='idle';return library();}
        if(request.attemptId){
          if(!context)delete filters().queue;
          return resume(request.attemptId,{capture:false,feedback:request.feedback,questionId});
        }
        if(request.feedback&&questionId){
          if(!context)delete filters().queue;
          await loadHistory().catch(()=>null);
          if(!visible||!valid(ticket,user)||session!==token())return;
          return showNoFeedback(questionId);
        }
        if(!catalog.types[type])return;
        if(questionId){
          const target=catalog.questions.find(q=>String(q.id)===String(questionId)&&q.type===type);
          if(!target){chrome('<h2>'+esc(catalog.types[type].name)+'</h2><p>This assigned question is no longer available.</p><button class="portal-button" data-speaking-action="list">Return to questions</button>');return;}
          if(attempt?.questionId===target.id&&modeOf(attempt)===practiceMode){render();return;}
          if(request.navigation){
            const history=await loadHistory();if(!valid(ticket,user)||!visible)return;
            const saved=history.filter(a=>a.questionId===target.id&&matchingMode(a)).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt))[0];
            if(saved)return resume(saved.id,{capture:false});
            attempt=null;phase='idle';chrome(studio.heading('Speaking',catalog.types[type].name,target.title||target.id)+'<p>'+esc(target.instruction)+'</p><button class="portal-button primary" data-speaking-question="'+esc(target.id)+'">Start question</button><button class="portal-button" data-speaking-action="list">Question list</button>');return;
          }
          attempt=null;releasePlayback();phase='idle';await start(target.id);return;
        }
        if(attempt&&!reviewQuestionId&&!await prepareNavigation())return;
        attempt=null;reviewQuestionId='';releasePlayback();phase='idle';await library();
      }catch(e){if(valid(ticket,user)){chrome('<h2>Speaking practice</h2><p>'+esc(e.message)+'</p><button class="portal-button" data-speaking-action="reload">Retry</button>');}}
      finally{if(!request.feedback&&valid(ticket,user))recoverUploads(user,session).catch(()=>{});}
    }
    const completed=a=>a.status==='submitted'||['pending','error'].includes(a.assessment?.status);
    const questionNumber=(id,type=activeType)=>catalog.questions.filter(q=>q.type===type).findIndex(q=>q.id===id)+1;
    function questionRecords(id){
      return (historyCache||[]).filter(a=>a.questionId===id&&matchingMode(a))
        .sort((a,b)=>(new Date(b.startedAt)-new Date(a.startedAt))||String(b.id).localeCompare(String(a.id)));
    }
    function rememberQuestionList(id,action){
      const list=doc.getElementById('speaking-library-list');
      if(!list)return;
      const context=filters();
      Object.assign(context,{
        type:activeType,queue:studio.libraryQueue(host,visibleLibraryQuestions().map(q=>q.id)),
        selectedId:id,selectedAction:action,scrollTop:host.scrollTop||0,libraryScrollTop:list.scrollTop||0
      });
      env.PortalQuestionNavigation?.update({library:true,mode:practiceMode,context});
    }
    const transcriptSearch=studio.createTranscriptSearch(env,token,renderLibraryList);
    function visibleLibraryQuestions(){
      const f=filters(),query=f.search?.trim()||'';
      const number=/^#?\d+$/.test(query)?Number(query.replace(/^#/,'')):null;
      const all=catalog.questions.filter(q=>q.type===activeType);
      const transcriptMatches=transcriptSearch('speaking-'+activeType,f.search)?.ids;
      const search=number!==null||activeType==='rs'?'':f.search;
      return filterQuestions(catalog.questions,activeType,{...f,search,transcriptMatches}).filter(q=>{
        const index=all.indexOf(q)+1;
        const match=number!==null ? index===number||activeType!=='rs'&&!query.startsWith('#')&&filterQuestions([q],activeType,f).length
          :activeType!=='rs'||!query||transcriptMatches?.has(String(q.id));
        if(!match)return false;
        const rows=questionRecords(q.id),status=f.status||'all';
        return status==='all'||status==='new'&&!rows.length||status==='done'&&rows.some(completed)||status==='draft'&&rows.some(a=>!completed(a));
      });
    }
    function refreshFilteredList(){
      const state=filters();
      state.page=0;state.scrollTop=0;state.libraryScrollTop=0;
      renderLibraryList();
      env.PortalQuestionNavigation?.update({library:true,mode:practiceMode,context:state});
    }
    function renderLibraryList() {
      const node=doc.getElementById('speaking-library-list');if(!node||attempt)return;
      const all=catalog.questions.filter(q=>q.type===activeType),matches=visibleLibraryQuestions();
      const previews=transcriptSearch('speaking-'+activeType,filters().search)?.previews;
      const count=host.querySelector?.('.practice-library-count');if(count)count.textContent=matches.length+' questions';
      node.innerHTML=studio.libraryRows(matches.map(q=>{
        const rows=questionRecords(q.id),drafts=rows.filter(a=>!completed(a)),saved=rows.filter(completed),numberOnly=q.type==='rs';
        const [draft]=drafts;
        const status=rows.length?[saved.length?'Completed':'In progress',saved.length+' submitted',
          drafts.length?drafts.length+(drafts.length===1?' draft':' drafts'):'',modeName(practiceMode)].filter(Boolean).join(' · '):'Not attempted';
        return {
          id:q.id,number:all.findIndex(item=>item.id===q.id)+1,title:q.title,numberOnly,passage:numberOnly?null:previews?.get(String(q.id)),
          status,
          detail:q.predictionSource?'Weekly Prediction':'',
          actions:'<button type="button" class="portal-button primary" data-speaking-question="'+esc(q.id)+'">'+(saved.length?'Reattempt':'Practise →')+'</button>'
            +(saved.length?'<button type="button" class="portal-button" data-speaking-feedback="'+esc(saved[0].id)+'" data-speaking-feedback-question="'+esc(q.id)+'">View feedback</button>':'')
            +(draft?'<button type="button" class="portal-button practice-library-resume" data-speaking-resume-question="'+esc(q.id)+'" data-speaking-attempt="'+esc(draft.id)+'">Resume draft</button>':'')
        };
      }));
    }
    async function library() {
      const type=activeType,ticket=serial,user=owner,f=filters(),questions=catalog.questions.filter(q=>q.type===type);
      const categories=type==='di'?'<label>Image type<select id="speaking-image-category"><option value="all">All image types</option>'+Object.entries(imageCategories).map(([key,label])=>'<option value="'+key+'" '+(f.category===key?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label><label>Question set<select id="speaking-prediction"><option value="all">All questions</option><option value="weekly" '+(f.prediction==='weekly'?'selected':'')+'>Weekly Prediction</option><option value="original" '+(f.prediction==='original'?'selected':'')+'>Original practice</option></select></label>':'';
      const searchPlaceholder=type==='di'?'Title, chart text or #number':['ra','rts'].includes(type)?'Title, prompt or #number':(type==='rs'?'Transcript or #number':'Title, transcript or #number');
      chrome(studio.questionLibrary({skill:'Speaking',task:'speaking-'+type,title:catalog.types[type].name,total:questions.length,searchId:'speaking-search',searchPlaceholder,search:f.search,filterId:'speaking-status',filter:f.status||'all',rowsId:'speaking-library-list',rowsClass:'speaking-library-rows',options:modePicker()+categories+'<details><summary>Practice options</summary><div>'+'<button class="portal-button" data-speaking-action="clear-filters">Clear filters</button><p>'+esc(practiceMode==='timed'?'Timed practice keeps its preparation and response countdowns.':'Choose when to start. The response countdown begins when recording starts.')+'</p></div></details>',extras:'<details class="speaking-card"><summary>Saved responses</summary><div id="speaking-history">Loading…</div></details>'}));
      renderLibraryList();
      env.PortalQuestionNavigation?.update({library:true,mode:practiceMode,context:f});
      function restoreListPosition(){
        const row=[...(host.querySelectorAll?.('[data-question-key]')||[])].find(node=>node.dataset.questionKey===f.selectedId);
        const action={feedback:'[data-speaking-feedback]',resume:'[data-speaking-resume-question]'}[f.selectedAction]||'[data-speaking-question]';
        (row?.querySelector(action)||row?.querySelector('[data-speaking-question]'))?.focus({preventScroll:true});
        host.scrollTop=f.scrollTop||0;
        const rows=doc.getElementById('speaking-library-list');if(rows)rows.scrollTop=f.libraryScrollTop||0;
      }
      restoreListPosition();
      try{const history=await loadHistory(true);if(!valid(ticket,user)||attempt||reviewQuestionId||activeType!==type)return;renderLibraryList();if(doc.activeElement===doc.body)restoreListPosition();const node=doc.getElementById('speaking-history');if(node)node.innerHTML=history.filter(a=>a.type===type&&matchingMode(a)).map(a=>'<article class="speaking-history-row"><div><strong>'+esc(type==='rs'?(questionNumber(a.questionId,type)?'#'+questionNumber(a.questionId,type):'Saved question'):a.title)+'</strong><p>'+modeName(modeOf(a))+' · '+(a.assessment?.status==='pending'?'Feedback pending':a.assessment?.status==='error'?(retryBlocked(a)?'Saved — feedback unavailable':'Saved — assessment needs retry'):a.result?(a.result.scoringMode==='local'||a.result.score_provisional||a.result.total==null?'Content review pending':contentScoreLabel(a.result)+' content'):a.status==='submitted'?'Feedback pending':'Saved draft')+'</p></div><button class="portal-button" '+(completed(a)?'data-speaking-feedback':'data-speaking-attempt')+'="'+esc(a.id)+'" '+(completed(a)?'data-speaking-feedback-question':'data-speaking-resume-question')+'="'+esc(a.questionId)+'">'+(completed(a)?'View feedback':'Resume draft')+'</button></article>').join('')||'<p>Your attempts will appear here.</p>';}catch(e){const node=doc.getElementById('speaking-history');if(node)node.textContent=e.message;}
    }
    async function start(questionId) {
      stopComparisonPoll();stopAssessmentPoll();
      if(busy)return;
      const target=catalog.questions.find(q=>q.id===questionId);
      const needsCue=cueType(target?.type);if(needsCue&&practiceMode==='timed')startCue.unlock();busy=true;message('Preparing your question…');const ticket=serial,user=owner;let shouldBegin=false;
      try{const a=await api('/attempts',{id:env.crypto.randomUUID(),questionId,practiceMode});if(!valid(ticket,user))return;clearAudio(needsCue);releasePlayback();uploadBlob=null;attempt=a;reviewQuestionId='';promptSkipped=false;practiceMode=modeOf(a);phase=target?.type==='ra'&&practiceMode==='untimed'?'ready':'idle';notice='';render();shouldBegin=practiceMode==='timed';}catch(e){message(e.message);}finally{busy=false;refreshControls();}
      if(shouldBegin&&valid(ticket,user)&&attempt?.status==='draft'&&!attempt.recording)await begin();
    }
    async function resume(id,{capture=true,feedback,questionId}={}) {
      if(busy)return;
      stopComparisonPoll();stopAssessmentPoll();
      busy=true;const ticket=serial,user=owner,session=token();let shouldBegin=false,pendingBlob;
      try{
        const readOnly=!capture;
        const a=await api('/attempts/'+encodeURIComponent(id)+(readOnly?'?review=1':''));
        if(!valid(ticket,user))return;
        if(a.id!==id||a.question.type!==activeType||(questionId&&a.questionId!==questionId)||feedback&&!completed(a)){
          throw Error('This saved response is unavailable for this question.');
        }
        const reviewing=feedback||completed(a);
        if(!reviewing)pendingBlob=await pendingRecording('get',user,a.id);
        if(!valid(ticket,user)||token()!==session)return;
        clearAudio(false);releasePlayback();uploadBlob=!a.recording&&!reviewing?pendingBlob||null:null;
        attempt=a;reviewQuestionId=reviewing?a.questionId:'';promptSkipped=false;
        if(reviewing&&navigationPending)filters().selectedId=a.questionId;
        if(!reviewing)practiceMode=modeOf(a);
        phase=uploadBlob?'error':!reviewing&&readClock(a)?'paused':'idle';
        if(!reviewing&&!a.recording&&phase==='idle'&&a.question.type==='ra'&&practiceMode==='untimed')phase='ready';
        notice=uploadBlob?'Your recording is waiting to upload.':'';
        if(uploadBlob)playbackUrl=env.URL.createObjectURL(uploadBlob);
        render();
        if(!a.recording)shouldBegin=!pendingBlob&&capture&&!reviewing&&phase!=='paused'&&practiceMode==='timed';
      }catch(e){if(valid(ticket,user)&&token()===session)message(e.message);}finally{busy=false;refreshControls();}
      if(!valid(ticket,user)||token()!==session)return;
      if(pendingBlob&&env.navigator?.onLine!==false)await uploadRecording(id,user,pendingBlob,{recover:true,session});
      else if(shouldBegin&&attempt?.status==='draft'&&!attempt.recording)await begin();
    }
    function showNoFeedback(id) {
      const q=catalog.questions.find(item=>item.id===id&&item.type===activeType);
      if(!q){
        attempt=null;reviewQuestionId='';return library();
      }
      stopComparisonPoll();stopAssessmentPoll();clearAudio();releasePlayback();
      attempt=null;reviewQuestionId=id;phase='idle';notice='';
      if(navigationPending)filters().selectedId=id;
      const draft=questionRecords(id).find(a=>!completed(a));
      chrome(questionNavigation()
        +studio.feedbackHeading({task:catalog.types[activeType].name,number:questionNumber(id),title:activeType==='rs'?'':q.title})
        +reviewQuestion(q)
        +'<p role="status">No submitted response yet.</p>'
        +'<button type="button" class="portal-button" data-speaking-question="'+esc(id)+'">Practise</button>'
        +(draft?'<button type="button" class="portal-button" data-speaking-attempt="'+esc(draft.id)+'" data-speaking-resume-question="'+esc(id)+'">Resume draft</button>':''));
      studio.pinNavigation?.(host,'nav[aria-label="Practice questions"]');
      env.PortalQuestionNavigation?.update({question:id,feedback:true,mode:practiceMode,context:filters()});
      studio.focusQuestion?.(host,'.practice-feedback-heading h2');
      refreshControls();
    }
    async function loadPlayback() {
      if(!attempt?.recording||playbackUrl)return;
      const id=attempt.id,user=owner,session=token(),ticket=serial;
      if(playbackRequest?.id===id&&playbackRequest.user===user&&playbackRequest.session===session&&playbackRequest.ticket===ticket)return playbackRequest.work;
      playbackRequest?.controller.abort();
      const request={id,user,session,ticket,controller:new AbortController()};
      playbackRequest=request;
      const current=()=>playbackRequest===request&&visible&&attempt?.id===id&&valid(ticket,user)&&token()===session;
      request.work=(async()=>{
        try {
          const r=await env.fetch('/api/speaking/attempts/'+id+'/recording',{headers:{'x-session-token':session},cache:'no-store',signal:request.controller.signal});
          if(!r.ok)throw Error('Recording unavailable');
          const blob=await r.blob();
          if(current()&&!playbackUrl){playbackBlob=blob;playbackUrl=env.URL.createObjectURL(blob);mountPlayback();}
        }catch{if(current()){
          const feedback=doc.getElementById('speaking-pitch-feedback');
          if(feedback)feedback.textContent='Pitch variation unavailable';
          message(reviewQuestionId?'Your recording could not load. Use Load saved recording to retry.':'Your recording could not load. Reopen the attempt to retry.');
        }}
      })().finally(()=>{if(playbackRequest===request)playbackRequest=null;});
      return request.work;
    }
    function mountPlayback() {
      const capture=doc.getElementById('speaking-capture-replay');
      if(capture)capture.hidden=!(playbackUrl||attempt.recording);
      const node=doc.getElementById('speaking-playback');if(!node)return;
      const mime=attempt.recording?.mime||uploadBlob?.type.split(';')[0];
      node.innerHTML=playbackUrl?'<audio controls src="'+playbackUrl+'" aria-label="Your recorded response"></audio><a class="portal-button" href="'+playbackUrl+'" download="'+attempt.questionId+'-response.'+(mime==='audio/mp4'?'mp4':mime==='audio/wav'?'wav':mime==='audio/mpeg'?'mp3':'webm')+'">Download for teacher review</a>':attempt.recording?(reviewQuestionId?'<button type="button" class="portal-button" data-speaking-action="load-recording">Load saved recording</button>':'Your recording is saved. Loading playback…'):'';
      env.PortalUx?.recording(node);
      detachReview();
      const reviewPanel=doc.getElementById('speaking-speech-review');
      if(reviewPanel&&playbackBlob&&env.SpeechReview&&env.SpeechCoach&&env.MockSpeechFeedback?.review){
        const audio=node.querySelector('audio');
        if(audio)mountReview(audio,playbackBlob,reviewPanel);
      }
      const feedback=doc.getElementById('speaking-pitch-feedback');
      if(feedback&&playbackBlob){
        if(env.MockSpeechFeedback){
          feedback.textContent='Checking pitch variation…';
          const delivery=savedDelivery(attempt.result);
          const voiceReview=attempt.result?.total>0&&!attempt.result.contentGate?delivery.fluency?.voiceReview:null;
          if(imageSample?.showPitch)void imageSample.showPitch(env.MockSpeechFeedback,playbackBlob,feedback,{compact:true,voiceReview,type:attempt.question.type});
          else void env.MockSpeechFeedback.show(playbackBlob,feedback,{compact:true});
        }else feedback.textContent='Pitch variation unavailable';
      }
    }
    function mountKokoro() {
      const panel=doc.getElementById('speaking-kokoro');
      if(!panel)return;
      const id=attempt.id,session=token(),user=owner;
      const url='/attempts/'+id+'/kokoro';
      if(!kokoroState)kokoroState={id,text:attempt.transcript||'',status:'Checking for a saved comparison…'};
      const state=kokoroState;
      const current=()=>kokoroState===state&&attempt?.id===id&&token()===session&&identity()===user;
      function apply() {
        if(!current())return;
        const target=doc.getElementById('speaking-kokoro');
        if(!target)return;
        const editor=target.querySelector('textarea');
        const button=target.querySelector('button');
        const status=target.querySelector('[role="status"]');
        const player=target.querySelector('audio');
        if(editor.value!==state.text)editor.value=state.text;
        editor.disabled=state.busy;
        button.disabled=state.busy||!state.text.trim()||(!!state.url&&state.savedText===state.text.trim());
        status.textContent=state.status;
        player.hidden=!state.url||state.savedText!==state.text.trim();
        if(player.hidden)player.pause();
        if(state.url&&player.getAttribute('src')!==state.url)player.src=state.url;
        if(!state.url)player.removeAttribute('src');
        const moments=target.querySelector('#speaking-kokoro-moments');
        moments.innerHTML=player.hidden?'':kokoroMoments(state.segments,savedDelivery(attempt.result).fluency?.evidence);
      }
      async function loadAudio(audioKey) {
        const suffix=audioKey?'?key='+encodeURIComponent(audioKey):'';
        const response=await env.fetch('/api/speaking'+url+'/audio'+suffix,{
          headers:{'x-session-token':session},cache:'no-store',signal:AbortSignal.timeout(30000)
        });
        if(response.status===409)throw Error('A newer comparison is saved. Reopen this attempt to load it.');
        if(!response.ok)throw Error('The comparison audio could not load. Try again.');
        const blob=await response.blob();
        if(!current())return;
        if(state.url)env.URL.revokeObjectURL(state.url);
        state.url=env.URL.createObjectURL(blob);
      }
      async function generate() {
        if(state.busy||!state.text.trim())return;
        state.busy=true;state.status='Preparing comparison audio… You can still replay your recording.';
        apply();
        try{
          let saved=await api(url,{text:state.text});
          while(saved.jobId&&current()){
            await new Promise(resolve=>env.setTimeout(resolve,2500));
            if(!current())return;
            saved=await api(url+'/jobs/'+saved.jobId);
          }
          if(!current())return;
          await loadAudio(saved.audioKey);
          if(!current())return;
          state.savedText=saved.text;
          state.segments=saved.segments;
          state.status='Comparison ready.';
        }catch(error){state.status=error.message;}
        finally{state.busy=false;apply();}
      }
      async function initialise() {
        state.started=true;state.busy=true;apply();
        try{
          const saved=await api(url);
          if(!current())return;
          if(saved){
            state.text=saved.text;
            await loadAudio(saved.audioKey);
            if(!current())return;
            state.savedText=saved.text;
            state.segments=saved.segments;
            state.status='Comparison ready.';
          }else{
            if(!state.edited&&!state.text)state.text=attempt.transcript||'';
            state.status=state.text?'Prepare a comparison using this transcript.':'Enter the words you said to prepare a comparison.';
            if(state.text){state.busy=false;await generate();}
          }
        }catch(error){state.status=error.message;}
        finally{state.busy=false;apply();}
      }
      const editor=panel.querySelector('textarea');
      editor.oninput=()=>{state.edited=true;state.text=editor.value;apply();};
      panel.querySelector('button').onclick=generate;
      if(!state.started)initialise();
      else if(!state.busy&&!state.edited&&!state.text&&attempt.transcript){
        state.text=attempt.transcript;
        generate();
      }else apply();
    }
    function kokoroMoments(segments,evidence) {
      if(!imageSample||!Array.isArray(segments)||!Array.isArray(evidence))return '';
      const words=text=>(' '+(String(text??'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).join(' ')+' ');
      return evidence.filter(item=>item?.kind==='score-impact'&&item.start>=0&&item.end>item.start)
        .flatMap(item=>{
          const phrase=words(item.phrase);
          if(phrase.trim().split(' ').length<3)return [];
          const matches=segments.filter(segment=>words(segment.text).includes(phrase));
          if(matches.length!==1||words(matches[0].text).split(phrase).length!==2)return [];
          const [match]=matches;
          const original=imageSample.replayLink('speaking-playback',item.start,item.end,'Replay your recording');
          const model=imageSample.replayLink('speaking-kokoro-player',match.start,match.end,'Replay sample phrase');
          if(!original||!model)return [];
          return ['<p>'+esc(item.observation||item.impact)+' '+original+' · '+model+'</p>'];
        }).slice(0,2).join('');
    }
    const selectedQuestionId=()=>reviewQuestionId||attempt?.questionId;
    function navigationQuestions() {
      const id=selectedQuestionId(),type=attempt?.question.type||activeType;
      return studio.selectedQueue(catalog.questions.filter(q=>q.type===type),libraryFilters.get(type)?.queue,id);
    }
    function questionNavigation() {
      const id=selectedQuestionId(),questions=navigationQuestions(),index=questions.findIndex(q=>q.id===id),q=attempt?.question;
      const status=attempt?.assessment?.status==='pending'?'Scoring':attempt?.status==='submitted'?'Completed':attempt?'In progress':'';
      const number=questionNumber(id);
      const actions='<button type="button" class="portal-button" data-speaking-move="-1" '+(index<=0?'disabled':'')+'>Previous</button>'
        +'<button type="button" class="portal-button" data-speaking-action="list">Question list</button>'
        +'<button type="button" class="portal-button" data-speaking-move="1" '+(index<0||index>=questions.length-1?'disabled':'')+'>Next</button>'
        +(attempt?'<button type="button" class="portal-button practice-reattempt" data-speaking-action="reattempt">Reattempt</button>':'');
      return studio.questionToolbar({title:q?.name||catalog.types[activeType].name,bankNumber:number,
        position:index<0?'Choose a question from the list':'Question '+(index+1)+' of '+questions.length,
        mode:modeName(attempt?modeOf(attempt):practiceMode),status,className:'speaking-actions',actions});
    }
    function readClock(a=attempt) {
      if(a?.question?.type==='ra'&&modeOf(a)==='untimed')return null;
      if(!a||a.recording||a.status==='submitted')return null;
      let saved=pausedClocks.get(a.id);if(!saved)try{saved=JSON.parse(env.localStorage.getItem(localKey(a)+':clock')||'null');}catch{}
      if(!saved||saved.mode!==modeOf(a)||!['lead-in','listening','preparing','ready'].includes(saved.phase)||!Number.isFinite(saved.remaining)||saved.remaining<0)return null;
      return saved;
    }
    function rememberClock() {
      if(attempt?.question?.type==='ra'&&modeOf(attempt)==='untimed')return;
      if(!attempt||attempt.recording||attempt.status==='submitted'||!['lead-in','listening','preparing','ready'].includes(phase))return;
      const saved={mode:modeOf(attempt),phase,remaining:['lead-in','preparing'].includes(phase)?Math.max(0,deadline-now()):0,audioTime:Math.max(0,Number(promptAudio?.currentTime)||0)};
      pausedClocks.set(attempt.id,saved);try{env.localStorage.setItem(localKey(attempt)+':clock',JSON.stringify(saved));}catch{}
    }
    function forgetClock(){if(!attempt)return;pausedClocks.delete(attempt.id);try{env.localStorage.removeItem(localKey(attempt)+':clock');}catch{}restoringClock=null;}
    async function renderQuestionHistory() {
      const ticket=serial,user=owner,id=attempt.id,questionId=attempt.questionId;
      try{const rows=await loadHistory();if(!valid(ticket,user)||attempt?.id!==id||!visible)return;
        const node=doc.getElementById('speaking-question-history');if(!node)return;
        const matching=rows.filter(a=>a.questionId===questionId&&(!reviewQuestionId||completed(a))).sort((a,b)=>new Date(a.startedAt)-new Date(b.startedAt)||(String(a.id).localeCompare(String(b.id))));
        node.innerHTML=studio.attemptHistory(matching.map((a,i)=>({a,i})).filter(({a})=>a.id!==id).reverse().map(({a,i})=>({id:a.id,label:'Attempt '+(i+1),mode:modeName(modeOf(a)),status:a.assessment?.status==='pending'?'Scoring':a.assessment?.status==='error'?(retryBlocked(a)?'Saved — feedback unavailable':'Saved — feedback needs retry'):a.status==='submitted'?'Completed':'Saved draft',actions:'<button class="portal-button" '+(completed(a)?'data-speaking-feedback':'data-speaking-attempt')+'="'+esc(a.id)+'" data-speaking-feedback-question="'+esc(questionId)+'">'+(completed(a)?'View feedback':'Resume draft')+'</button>'})),{label:reviewQuestionId?'Other submissions · all modes':'Other attempts · all modes'});
      }catch(error){const node=doc.getElementById('speaking-question-history');if(node&&attempt?.id===id)node.textContent='Previous attempts could not load. Return to questions and retry.';}
    }
    async function openSelectedQuestion(questionId,{fresh=false}={}) {
      if(navigationPending||busy||uploadBlob)return;navigationPending=true;refreshControls();
      try{if(attempt&&!reviewQuestionId&&!await prepareNavigation())return;const ticket=serial,user=owner;
        if(!fresh){const history=await loadHistory();if(!valid(ticket,user))return;const saved=history.filter(a=>a.questionId===questionId&&matchingMode(a)).sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt))[0];if(saved)return await resume(saved.id,{capture:false});}
        await start(questionId);
      }catch(error){message(error.message);}finally{navigationPending=false;refreshControls();}
    }
    async function prepareNavigation() {
      rememberClock();
      if(recorder?.state==='recording') {
        const capture=captureCompletion;
        phase='saving';message('Saving your response before moving…');refreshControls();
        recorder.stop();
        if(!capture||!await capture.promise)return false;
      }
      if(uploadBlob||phase==='saving'){message('Your response has not saved yet. Use Retry saving response before moving.');return false;}
      await saveTranscript();
      skipCapture();return true;
    }
    async function moveQuestion(direction) {
      if(navigationPending||busy||uploadBlob||phase==='saving'){message('Wait for your response to save before changing questions.');return;}
      const questions=navigationQuestions(),index=questions.findIndex(q=>q.id===selectedQuestionId()),target=questions[index+direction];
      if(index<0||!target)return;
      navigationPending=true;refreshControls();const user=owner,session=token();
      try {
        const reviewing=!!reviewQuestionId;
        if(!reviewing&&(!await prepareNavigation()||identity()!==user||owner!==user))return;
        if(direction<0){
          const ticket=serial;await loadHistory();if(!valid(ticket,user)||token()!==session)return;
          const draft=questionRecords(target.id).find(a=>!completed(a));
          if(draft)return await resume(draft.id,{capture:true,questionId:target.id});
        }
        if(visible&&identity()===user&&owner===user&&token()===session)await start(target.id);
      }catch(e){if(owner===user&&identity()===user&&token()===session)message(e.message);}finally{navigationPending=false;refreshControls();}
    }
    function repeatSentenceComparison(q, result) {
      const transcript=(attempt.transcript||'').trim();
      const reference=q.reference||'';
      const changes=transcript&&Array.isArray(result?.changes)?result.changes:[];
      const expected=changes.filter(change=>change.kind!=='insertion');
      const words=[...reference.matchAll(/[\p{L}\p{N}]+(?:['’‘][\p{L}]+)*/gu)];
      const aligned=words.length&&words.length===expected.length&&words.every(([word],i)=>
        word.toLowerCase().replace(/[’‘]/g,"'")===expected[i].expected);
      const missed=[];
      const replacements=[];
      let original=referenceAudio?.renderWords(q)??esc(reference);
      if(aligned){
        let end=0;
        original=words.map(({0:word,index},i)=>{
          const before=esc(reference.slice(end,index));
          end=index+word.length;
          const change=expected[i];
          const wordHtml=referenceAudio?.renderWord(q,word)??esc(word);
          if(change.kind==='omission')missed.push(word);
          if(change.kind==='replacement')replacements.push(word+' (heard “'+change.actual+'”)');
          return before+(change.kind==='omission'||change.kind==='replacement'
            ?'<mark class="speaking-repeat-mark">'+wordHtml+'</mark>':wordHtml);
        }).join('')+esc(reference.slice(end));
      }
      const extras=aligned?changes.filter(change=>change.kind==='insertion').map(change=>change.actual):[];
      const details=aligned?'<div class="speaking-repeat-differences"><h4>Words you missed</h4><p>'+esc(missed.length?missed.join(', '):'No omitted words.')+'</p>'
        +(replacements.length?'<h4>Words heard differently</h4><p>'+esc(replacements.join(', '))+'</p>':'')
        +(extras.length?'<h4>Extra words</h4><p>'+esc(extras.join(', '))+'</p>':'')+'</div>':'';
      return {original,details};
    }
    function promptImage(q) {
      return q.imageUrl?'<figure class="speaking-question-image"><button type="button" class="speaking-image-button" data-speaking-action="zoom-image" aria-label="Enlarge question image">'+images.image(q,'speaking-image')+'</button><button type="button" class="portal-button" data-speaking-action="zoom-image">Enlarge image</button>'+images.legend(q)+'</figure>':'';
    }
    function reviewAudio(source,label='Original question audio') {
      return '<audio controls preload="none" aria-label="'+label+'" src="'+esc(source)+'"></audio>';
    }
    let passageIndex;
    async function samplePath(q) {
      if(!/^ra-[a-zA-Z0-9_-]+$/.test(q.id))return '';
      passageIndex ||= env.fetch('/assets/ra-preview/passages.json',{signal:AbortSignal.timeout(6000)}).then(response=>{
        if(!response.ok)throw Error('Sample index unavailable');
        return response.json();
      }).catch(()=>{passageIndex=null;return {};});
      const text=(await passageIndex)[q.id];
      return text&&text===(q.text||q.reference)?'/assets/ra-preview/'+q.id:'';
    }
    function answerText(q){
      if(q.type==='ra'||q.type==='rs')return (q.reference||q.text||q.sample||'').trim();
      if(!q.sample)return '';
      return imageSample.render(q.sample,x=>String(x??''),q.type).split(' <small>')[0].replace(/<\/?strong>/g,'').trim();
    }
    async function addAnswerVoices(q){
      const select=doc.getElementById(q.type==='ra'?'ra-sample-accent':'answer-voice');
      const text=answerText(q);
      if(!select||!text||!env.crypto?.subtle||!doc.createElement)return;
      try{
        const base='/assets/answer-voices/';
        const response=await env.fetch(base+'index.json');
        if(!response.ok)return;
        const index=await response.json();
        const digest=await env.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
        const key=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
        if(doc.getElementById(select.id)!==select)return;
        for(const name of ['Ananya','Neerja','Madhulika']){
          if(!index[key]?.includes(name))continue;
          const option=doc.createElement('option');
          option.value=base+key+'-'+name+'.mp3';
          option.textContent=name+' · Indian English';
          select.appendChild(option);
        }
      }catch{ /* Existing playback remains available without the optional audio library. */ }
    }
    function answerControls(q){
      if(!answerText(q))return '';
      return '<section class="speaking-card speaking-sample"><h3>Band 9 sample answer</h3><p>'
        +(imageSample.supports(q.type)?imageSample.render(q.sample,esc,q.type):esc(answerText(q)))
        +'</p><div class="speaking-reference-model">'
        +'<label>Voice <select id="answer-voice"><option value="us">US English</option></select></label>'
        +'<button type="button" class="portal-button" id="answer-play">Play sample</button>'
        +'<audio id="answer-audio" controls hidden preload="none" aria-label="Sample answer"></audio>'
        +'<span id="answer-status" role="status"></span></div></section>';
    }
    function mountAnswer(q){
      const play=doc.getElementById('answer-play');
      if(!play)return;
      const menu=doc.getElementById('answer-voice'),audio=doc.getElementById('answer-audio'),status=doc.getElementById('answer-status');
      menu.onchange=()=>{
        stopPronunciation();
        audio.pause?.();
        const url=menu.value.startsWith('/assets/answer-voices/')?menu.value:null;
        audio.hidden=!url;
        play.hidden=!!url;
        if(url)audio.src=url;
        status.textContent='';
      };
      audio.onerror=()=>{status.textContent='Audio unavailable. Try US English.';};
      play.onclick=()=>{
        if(play.textContent==='Stop sample'){stopPronunciation();return;}
        stopPronunciation();
        for(const player of host.querySelectorAll?.('audio')||[])player.pause();
        referencePlayer?.stop();
        play.textContent='Stop sample';
        stopModel=env.playModelAudio({attempt:attempt.id},status,play,()=>{
          play.textContent='Play sample';
          stopModel=null;
        });
      };
    }
    async function mountSample(active){
      const player=doc.getElementById('speaking-reference-player');
      const accent=doc.getElementById('ra-sample-accent');
      const status=doc.getElementById('ra-sample-status');
      if(!player||!accent||!status)return;
      const path=await samplePath(active.question);
      if(attempt!==active||!visible||player!==doc.getElementById('speaking-reference-player'))return;
      if(!path){status.textContent='No matching audio is available for this saved passage.';return;}
      function selectAccent(){
        player.pause?.();
        player.src=(accent.value||'').startsWith('/assets/answer-voices/')?accent.value:path+(accent.value==='en-gb'?'-en-gb.mp3':'-en-us.mp3');
        status.textContent='';
      }
      player.onerror=()=>{status.textContent='Audio unavailable. Try the other accent.';};
      accent.onchange=selectAccent;
      selectAccent();
      accent.disabled=false;
      player.hidden=false;
    }
    function reviewQuestion(q, repeat) {
      const text=repeat?.original?'<p class="speaking-review-prompt">'+repeat.original+'</p>'
        :q.text?'<p class="speaking-review-prompt">'+passageMarkup(q)+'</p>'+(q.type==='ra'?pronunciationHint:'')
        :q.reference&&q.audioUrl?'<details class="speaking-inner-details"><summary>Prompt transcript</summary><p class="speaking-review-prompt">'+esc(q.reference)+'</p></details>':'';
      const image=promptImage(q);
      const requestAudio=q.audioUrl?.startsWith('/api/speaking/attempts/');
      const audio=!q.audioUrl||requestAudio&&!attempt?'':requestAudio
        ?'<div id="speaking-review-prompt">'+(promptSource&&promptAttemptId===attempt.id?reviewAudio(promptSource)
          :'<button type="button" class="portal-button" data-speaking-action="load-review-prompt">Load question audio</button>')+'</div>'
        :reviewAudio(q.audioUrl,q.type==='rs'?'Hear original sentence':undefined);
      return studio.feedbackQuestion(text+image+audio+(q.type==='ra'?'':referenceAudio?.renderModel(q)||''));
    }
    async function loadReviewPrompt(button) {
      const url=attempt?.question.audioUrl;
      if(!reviewQuestionId||!url?.startsWith('/api/speaking/attempts/')||promptRequest)return;
      const id=attempt.id,ticket=serial,user=owner,session=token();
      const request=new AbortController();promptRequest=request;
      button.disabled=true;
      try {
        const response=await env.fetch(url,{headers:{'x-session-token':session},cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(90000)])});
        if(!response.ok)throw Error('Question audio could not load. Try again.');
        const blob=await response.blob();
        if(promptRequest!==request||!valid(ticket,user)||token()!==session||attempt?.id!==id||!reviewQuestionId)return;
        promptSource=env.URL.createObjectURL(blob);promptAttemptId=id;
        const container=doc.getElementById('speaking-review-prompt');
        if(container){container.innerHTML=reviewAudio(promptSource);container.querySelector?.('audio')?.focus();}
      }catch(error){
        if(!request.signal.aborted&&valid(ticket,user)&&attempt?.id===id)message('Question audio could not load. Try again.');
      }finally{
        if(promptRequest===request)promptRequest=null;
        button.disabled=false;
      }
    }
    // Only update score labels in older delivery metadata. Leave transcripts and evidence intact.
    const deliveryLabel=text=>String(text||'').replace(/\bestimates?\b/gi,word=>word.endsWith('s')?'scores':'score');
    const deliveryTrait=trait=>typeof trait?.coaching==='string'&&trait.coaching.startsWith('Estimated from the saved recording.')
      ? {...trait,coaching:trait.coaching.replace(/^Estimated from/,'Based on')} : trait;
    function savedDelivery(result) {
      const expected=catalog.deliveryVersions?.[attempt.question.type]||catalog.deliveryVersion;
      const stale=!!(result&&!result.quickRecovery&&expected&&result.deliveryVersion&&expected!==result.deliveryVersion);
      return {
        stale,
        pronunciation:stale?null:deliveryTrait(result?.pronunciation),
        fluency:stale?null:deliveryTrait(result?.fluency)
      };
    }
    const hasScore=trait=>trait?.score!=null&&String(trait.score).trim()!==''&&Number.isFinite(Number(trait.score));
    function scoreCards(result,pending,delivery) {
      const prosodyFluency=(attempt.fluencyLabel||result?.fluencyLabel)==='Fluency';
      const showSavedMarks=!pending||prosodyFluency;
      const content=showSavedMarks&&!contentNeedsReview(result)&&result?contentMark(result):null;
      const contentPending=pending||result?.scoringMode==='local'||result?.needs_semantic_review
        ||result?.score_provisional&&result?.contentStatus!=='unavailable';
      const contentStatus=contentPending?'Pending':'Unavailable';
      const deliveryStatus=pending?'Pending':result?.contentGate?'Not scored'
        :result?.deliveryComparisons?.azure?.status==='pending'?'Pending':delivery.stale?'Update available':'Unavailable';
      function card(label,value,kind,status,feedback='') {
        const ready=hasScore(value);
        return '<article class="speaking-metric '+kind+(ready?' is-ready':' is-pending')+'"><span class="speaking-metric-label">'+label+'</span>'
          +(ready?'<div class="speaking-metric-value"><strong>'+esc(value.score)+'</strong>'
            +(value.maximum!=null?'<span>/ '+esc(value.maximum)+'</span>':'')+'</div>'
            :'<span class="speaking-metric-status">'+status+'</span>')
          +(ready&&value.descriptor?'<small>'+esc(value.descriptor)+'</small>':'')+feedback+'</article>';
      }
      const showDelivery=showSavedMarks&&!result?.contentGate;
      const pronunciation=showDelivery?(imageSample?.deliveryMark(delivery.pronunciation)??delivery.pronunciation):null;
      let fluency=null;
      if(showDelivery){
        if(prosodyFluency){
          const score=delivery.fluency?.score90;
          if(Number.isFinite(score))fluency={score,maximum:90,descriptor:'Stress, rhythm and intonation'};
        }else{
          fluency=imageSample?.deliveryMark(delivery.fluency)??delivery.fluency;
          if(['ra','rs'].includes(attempt.question.type)&&hasScore(fluency)&&Number(fluency.maximum??5)===5){
            fluency={...fluency,score:Math.round(fluency.score*180)/10,maximum:90};
          }
        }
      }
      const prosody=!prosodyFluency&&showDelivery&&Number.isFinite(result?.prosodyScore90)
        ? {score:result.prosodyScore90,maximum:90,descriptor:'Stress, rhythm and intonation'} : null;
      const pitchScored=prosodyFluency?hasScore(fluency):hasScore(prosody);
      let intonation='';
      if(pitchScored&&typeof result.prosodyMonotone==='boolean'){
        const label=result.prosodyMonotone?'Monotone detected':'Monotone not detected';
        intonation='<small><strong>'+label+'</strong></small>';
      }
      const pitchRange=attempt.recording&&(hasScore(fluency)||pitchScored)?'<small role="status"><strong id="speaking-pitch-feedback">Checking pitch variation…</strong></small>':'';
      function comment(mark,...candidates){
        if(!hasScore(mark))return '';
        const line=candidates.find(text=>typeof text==='string'&&text.trim()&&text!==mark.descriptor);
        return line?'<small class="speaking-score-comment">'+esc(line.trim())+'</small>':'';
      }
      const type=attempt.question.type;
      const scripted=type==='ra'||type==='rs';
      const full=result?.total!=null&&result.total===result.maximum;
      const image=type==='di'?result?.coaching:null;
      const contentComment=comment(content,
        image&&(full?image.strength?.why:image.nextTry),
        scripted&&result?.overview,
        full?result?.strengths?.[0]:result?.improvements?.[0],
        type!=='di'&&result?.overview,
        full?'You earned full credit for content.':type==='di'?'Check that your description matches the main features of the image.':'Check your response against the prompt.');
      const cue=pronunciation?.words?.find(item=>item?.word&&!result?.scriptedContentEvidence?.miscues?.some(
        miscue=>miscue.word?.toLowerCase()===item.word.toLowerCase()))?.word;
      const pronunciationComment=comment(pronunciation,
        cue&&!retryBlocked(attempt)&&result?.deliveryEvidence?.sufficient!==false&&!result?.deliveryEvidence?.fluencyCoverageHold&&
          'Replay “'+cue+'” and practise it in the same phrase.',
        pronunciation?.reason,pronunciation?.coaching,pronunciation?.nextStep,
        'Replay one phrase and listen for clear word endings.');
      return card('Content',content,'content',contentStatus,contentComment)
        +card('Pronunciation',pronunciation?{maximum:5,...pronunciation}:null,'pronunciation',deliveryStatus,pronunciationComment)
        +card(prosodyFluency?'Fluency':'Oral fluency',fluency?{maximum:5,...fluency}:null,'fluency',deliveryStatus,(prosodyFluency?intonation:'')+pitchRange)
        +(result?.deliveryScale===90&&!prosodyFluency?card('Prosody',prosody,'prosody',deliveryStatus,intonation):'');
    }
    function render() {
      if(!attempt)return;
      const q=attempt.question,r=attempt.result,pending=attempt.assessment?.status==='pending';
      const reviewing=!!reviewQuestionId||completed(attempt);
      if(reviewing)reviewQuestionId=attempt.questionId;
      const repeatReview=reviewing&&q.type==='rs'&&!!r;
      const number=questionNumber(attempt.questionId,q.type);
      const title=q.type==='rs'?'':q.title;
      const visual = !reviewing && globalThis.examVisual?.(q);
      const examPanel=!reviewing
        ? '<section class="speaking-card speaking-exam-panel">'
          +'<div class="speaking-exam-status"><div><span class="speaking-kicker">'+modeName(modeOf(attempt))+'</span><span id="speaking-phase" role="status"></span></div><strong id="speaking-clock"></strong></div>'
          +'<div id="speaking-level-panel" class="speaking-exam-mic" hidden><p id="speaking-mic-status" role="status">Microphone connected</p><canvas hidden id="speaking-pitch-chart" role="img" aria-label="Pitch in semitones relative to your recent voice, last eight seconds"></canvas></div>'
          +'<div class="speaking-exam-actions">'
          +(q.type==='ra'&&modeOf(attempt)==='untimed'&&!attempt.recording?'<button class="portal-button" id="ra-sample" data-ra-preview="'+esc(attempt.questionId)+'">Listen to sample</button>':'')
          +'<button class="portal-button primary" data-speaking-action="ready-record" id="speaking-ready-start" hidden>Start recording</button><button class="portal-button" data-speaking-action="replay-prompt" id="speaking-replay-prompt" hidden>Replay prompt</button><button class="portal-button" data-speaking-action="skip-audio" id="speaking-skip-audio" hidden>Skip audio</button><button class="portal-button primary" data-speaking-action="skip" id="speaking-skip" hidden>Skip preparation</button><button class="portal-button primary" data-speaking-action="respond" id="speaking-respond" hidden>Respond now</button><button class="portal-button primary" data-speaking-action="finish" id="speaking-finish" hidden>Submit response</button><button class="portal-button primary" data-speaking-action="record" id="speaking-record" hidden>Retry microphone</button><button class="portal-button primary" data-speaking-action="submit" id="speaking-assess-retry" hidden>Retry assessment</button><button class="portal-button" data-speaking-action="upload-retry" id="speaking-upload-retry" hidden>Retry saving response</button></div>'
          +'<p class="speaking-exam-note">'+(modeOf(attempt)==='untimed'?'Choose when to start. Once recording begins, your response submits automatically at the time limit.':'The microphone opens automatically when preparation ends. Recording stops at the response limit, or you can submit once you are finished.')+' Next saves your recording before opening the next question.</p>'
          +'</section>'
        : '';
      const delivery=reviewing?savedDelivery(r):null;
      const header=reviewing
        ? studio.feedbackHeading({task:q.name,number,title})
        : '<div class="speaking-heading"><div><p class="portal-eyebrow">'+esc(q.name)+' · '+modeName(modeOf(attempt))+'</p><h2>'+esc([number?'#'+number:'',title].filter(Boolean).join(' · ')||q.name)+'</h2></div></div>';
      const repeat=reviewing&&q.type==='rs'?repeatSentenceComparison(q,pending?null:r):null;
      const summary=reviewing
        ?'<section class="speaking-card speaking-score-summary" aria-labelledby="speaking-score-heading"><h3 id="speaking-score-heading">Scores</h3>'
          +'<div class="speaking-metrics'+(r?.deliveryScale===90&&r.fluencyLabel!=='Fluency'?' has-prosody':'')+'" id="speaking-score-cards">'+scoreCards(r,pending,delivery)+'</div></section>':'';
      const reference=q.type==='ra'
        ? '<section class="speaking-card" id="speaking-reference-model"><h3>Band 9 sample answer</h3>'
          +'<p class="speaking-review-prompt">'+esc(q.text||q.reference||q.sample||'')+'</p>'
          +'<div class="speaking-reference-model"><label>Accent <select id="ra-sample-accent" disabled><option value="en-us">American English</option><option value="en-gb">British English</option></select></label>'
          +'<audio id="speaking-reference-player" aria-label="Read Aloud sample response" controls hidden preload="none"></audio>'
          +'<span role="status" id="ra-sample-status">Loading sample…</span><span id="speaking-pronunciation-status" role="status"></span></div></section>'
        :answerControls(q);
      const kokoro=catalog.kokoroCoachingAvailable&&attempt.recording&&['di','rl','sgd','rts'].includes(q.type)
        ? '<section class="speaking-card" id="speaking-kokoro"><h3>Listen to your recording with a sample answer</h3>'
          +'<label for="speaking-kokoro-transcript">Coaching transcript</label><textarea id="speaking-kokoro-transcript" rows="4" maxlength="6000"></textarea>'
          +'<p class="speaking-footnote">Edits apply to the coaching audio.'+(q.type==='sgd'?' The comparison is limited to 90 seconds.':'')+'</p>'
          +'<button class="portal-button" type="button">Generate comparison audio</button><p role="status"></p>'
          +'<div id="speaking-kokoro-player"><audio controls preload="none" aria-label="Audio comparison" hidden></audio></div>'
          +'<div id="speaking-kokoro-moments"></div></section>'
        : '';
      const focus=new Set();
      const review=reviewing
        ? reviewQuestion(q,repeat)+summary
          +'<div class="speaking-card" id="speaking-speech-review" hidden></div>'
          +'<section class="speaking-card speaking-result-card" aria-labelledby="speaking-feedback-heading"><h3 id="speaking-feedback-heading">Feedback</h3>'
          +(pending?'<p role="status">Feedback pending. Your response is saved.</p>'
            :r?feedback(r,delivery,focus):'<p role="status">'+(retryBlocked(attempt)?blockedNotice:'Feedback unavailable. Your recording is saved.')+'</p>'+(attempt.recording&&!retryBlocked(attempt)?'<button class="portal-button primary" data-speaking-action="submit"'+(attempt.status==='draft'?' id="speaking-assess-retry"':'')+'>Retry assessment</button>':''))
          +(repeat?.details||'')+'</section>'
          +'<section class="speaking-card speaking-recording-card"><h3>Your response</h3><div id="speaking-plain-transcript"><h4>Transcript</h4><p>'+reviewTranscript(attempt.transcript,focus)+'</p></div><div id="speaking-playback"></div></section>'
          +kokoro+reference
        : '<p class="speaking-intro">'+esc(q.instruction)+'</p>'
          +(q.text&&q.type!=='rs'?'<div class="speaking-card speaking-prompt">'+(q.type==='ra'?practicePassage(q):esc(q.text))+'</div>':'')+(visual ? '<div class="speaking-visual-panel">'+visual+examPanel+'</div>' : promptImage(q)+examPanel)
          +'<section class="speaking-card" id="speaking-capture-replay" hidden><h3>Your response</h3><div id="speaking-playback"></div>'
          +(attempt.recording||uploadBlob?'<p>'+esc(uploadBlob?'This recording is waiting to upload.':attempt.assessment?.error||'Your recording is saved. Select Submit saved recording when you are ready.')+'</p>':'')+'</section>';
      chrome(header+review+questionNavigation()+'<div id="speaking-question-history"></div>',repeatReview);
      if(reviewing&&q.type==='ra')void mountSample(attempt);
      else if(reviewing)mountAnswer(q);
      if(reviewing)void addAnswerVoices(q);
      renderQuestionHistory();
      studio.pinNavigation?.(host,'nav[aria-label="Practice questions"]');
      env.PortalQuestionNavigation?.update({question:attempt.questionId,attempt:attempt.id,mode:reviewing?practiceMode:modeOf(attempt),feedback:reviewing,context:filters()});
      const key=attempt.id+':'+reviewing;
      if(focusedQuestion!==key){focusedQuestion=key;studio.focusQuestion?.(host,reviewing?'h2':'.speaking-heading h2');}
      if(attempt.recording||uploadBlob){
        mountPlayback();
        // Measure pitch from the saved audio without playing the recording.
        if(attempt.recording&&!playbackUrl&&(!reviewing||doc.getElementById('speaking-pitch-feedback')||env.SpeechReview&&doc.getElementById('speaking-speech-review')))void loadPlayback();
      }
      if(reviewing&&kokoro)mountKokoro();
      if(pending)pollAssessment();else if(reviewing)pollComparison();
      refreshControls();
    }
    function stopComparisonPoll(){env.clearInterval(comparisonTimer);comparisonTimer=null;}
    function providerScores(r) {
      const paired=r?.deliveryComparisons;if(!paired)return '';
      const statuses={pending:'Assessing audio…',assessed:'Complete',unavailable:'Unavailable','not-configured':'Not available'};
      const rows=[['Azure Speech',paired.azure]].map(([name,row])=>{
        const score=trait=>row?.[trait]?.score==null?'—':row[trait].score+'/5';
        const missing=[row?.pronunciation?.score,row?.fluency?.score].filter(score=>score==null).length;
        const expected=catalog.deliveryVersion;
        const earlier=row?.status==='assessed'&&row.deliveryVersion&&expected&&row.deliveryVersion!==expected;
        const assessed=earlier?'Earlier scoring method':row?.status==='assessed'&&missing?(missing===2?'Not assessed':'Partly assessed'):statuses[row?.status]||'Not assessed';
        return '<tr><th scope="row">'+name+'</th><td>'+esc(score('pronunciation'))+'</td><td>'+esc(score('fluency'))+'</td><td>'+esc(assessed)+'</td></tr>';
      }).join('');
      return '<h4>Microsoft Azure scores</h4><p class="speaking-footnote">Pronunciation and oral fluency from your recording</p><div class="speaking-score-table-wrap"><table class="speaking-score-table"><thead><tr><th>Scorer</th><th>Pronunciation</th><th>Oral fluency</th><th>Status</th></tr></thead><tbody>'+rows+'</tbody></table></div><p class="speaking-footnote">Minor slips and natural pauses are not automatic deductions. Microsoft Azure assesses your recording.</p>';
    }
    function pollComparison() {
      if(comparisonTimer||attempt?.result?.deliveryComparisons?.azure?.status!=='pending')return;
      const id=attempt.id,ticket=serial,user=owner,until=now()+180000;
      comparisonTimer=env.setInterval(async()=>{
        if(!valid(ticket,user)||!visible||attempt?.id!==id||now()>until){stopComparisonPoll();return;}
        if(doc.hidden||busy||comparisonBusy)return;
        comparisonBusy=true;
        try {
          const updated=await api('/attempts/'+id+'?review=1');
          if(!valid(ticket,user)||!visible||attempt?.id!==id)return;
          attempt.result=updated.result;
          const panel=doc.getElementById('speaking-provider-scores');if(panel)panel.innerHTML=providerScores(updated.result);
          const scores=doc.getElementById('speaking-score-cards');
          if(scores)scores.innerHTML=scoreCards(updated.result,false,savedDelivery(updated.result));
          if(updated.result?.deliveryComparisons?.azure?.status!=='pending')stopComparisonPoll();
        } catch {stopComparisonPoll();}
        finally {comparisonBusy=false;}
      },3000);
    }
    function describeImageCoaching(r) {
      if(attempt?.question.type!=='di'||r.scoringMode==='local'||r.score_provisional===true)return '';
      const c=r.coaching;
      const valid=c&&Array.isArray(c.changes)&&typeof c.revisedResponse==='string';
      const update=!valid||(catalog.describeFeedbackVersion&&c.version!==catalog.describeFeedbackVersion);
      const refresh=update&&!retryBlocked(attempt)?'<button type="button" class="portal-button" data-speaking-action="refresh-di-feedback">'+(valid?'Update image feedback':'Get image feedback')+'</button>':'';
      if(!valid&&retryBlocked(attempt))return '';
      if(!valid)return '<div class="speaking-delivery-callout speaking-image-feedback-pending"><div><strong>Personalised image feedback</strong><p>Get a quoted strength, specific changes and your next practice step for this saved response. Your existing scores and recording are retained.</p></div>'+refresh+'</div>';
      const focus={accuracy:'Accuracy',selection:'Selecting key features',grouping:'Grouping ideas',relationship:'Connecting ideas',expression:'Clear expression',none:'Keep these strengths'};
      return '<section class="speaking-image-coaching" aria-labelledby="speaking-image-coaching-title"><div class="speaking-section-head"><div><span class="speaking-kicker">Describe Image feedback</span><h3 id="speaking-image-coaching-title">Keep · Change · Try</h3><p class="speaking-footnote">'+esc(focus[c.priority]||'Your next practice focus')+'</p></div>'+refresh+'</div>'
        +(c.strength?'<article class="speaking-coaching-keep"><h4>Keep</h4><blockquote>“'+esc(c.strength.quote)+'”</blockquote><p>'+esc(c.strength.why)+'</p></article>':'')
        +(c.changes.length?'<section class="speaking-coaching-change"><h4>Change</h4>'+c.changes.map(change=>'<article><span class="speaking-kicker">You said</span><blockquote>“'+esc(change.quote)+'”</blockquote><span class="speaking-kicker">Try saying</span><p class="speaking-coaching-rewrite">'+esc(change.rewrite)+'</p><p>'+esc(change.why)+'</p></article>').join('')+'</section>':'<p class="speaking-success-note">No essential content change was identified. Keep the accurate, connected description.</p>')
        +'<article class="speaking-coaching-try"><h4>Try next</h4><p>'+esc(c.nextTry)+'</p><p class="speaking-footnote">'+esc(c.tip)+'</p></article>'
        +'<details class="speaking-inner-details"><summary>Your improved response</summary><p>'+esc(c.revisedResponse)+'</p><p class="speaking-footnote">A suggested revision of your words. Content coaching uses the transcript; pronunciation and fluency use your saved audio assessment.</p></details></section>';
    }
    function reviewTranscript(text,focus){
      if(!text||!focus.size)return esc(text||'Transcript unavailable.');
      const tokens=text.split(/([\p{L}\p{N}]+(?:['’‘‐‑-][\p{L}\p{N}]+)*)/gu);
      return tokens.map(token=>focus.has(token.toLowerCase().replace(/[’‘]/g,"'"))
        ?'<mark class="speaking-focus-word">'+esc(token)+'</mark>':esc(token)).join('');
    }
    function priorityWords(trait,miscues,playerId,focus){
      const q=attempt.question;
      const text=q.type==='ra'?q.text:q.type==='rs'?q.reference:attempt.transcript;
      if(!text)return '';
      const normalized=value=>String(value||'').trim().toLowerCase().replace(/[’‘]/g,"'").replace(/[.,!?;:]+$/,'');
      const flagged=new Map(),missing=new Set(),extras=new Set();
      for(const cue of miscues){
        const word=normalized(cue.word);
        if(cue.errorType==='Omission')missing.add(word);
        if(cue.errorType==='Insertion')extras.add(word);
      }
      // Use only saved Azure practice cues, never infer articulation from the text.
      for(const item of trait.words||[])flagged.set(normalized(item.word),null);
      for(const cue of trait.evidence||[]){
        if(cue?.kind==='practice-cue')flagged.set(normalized(cue.phrase),cue);
      }
      if(!missing.size&&!flagged.size)return '';
      const important=contentWords(text);
      const candidates=[...new Set([...missing,...flagged.keys()])]
        .filter(word=>important.has(word)&&(!extras.has(word)||missing.has(word))).slice(0,5);
      if(!candidates.length)return '';
      const labels=candidates.map(word=>{
        if(!missing.has(word))focus.add(word);
        const cue=flagged.get(word);
        const replay=cue&&playerId&&!missing.has(word)?imageSample?.replayLink(playerId,cue.start,cue.end,'Replay '+word):'';
        return '<span class="replacement">'+(replay||'<strong>'+esc(word)+'</strong>')+' · '+
          (missing.has(word)?'Possible omission':'Check clarity')+'</span>';
      }).join('');
      return '<section class="speaking-practice-words"><h4>Key words to practise first</h4>'+
        '<div class="speaking-word-diff">'+labels+'</div>'+
        '<p>Start with these key words from the Azure review. Listen back, then repeat each phrase with clear sounds and natural stress.</p></section>';
    }
    function feedback(r,{pronunciation:pronunciationCurrent,fluency:fluencyCurrent,stale:staleDelivery},focus) {
      const contentPending=contentNeedsReview(r);
      if(contentPending) r={...r,total:null,overview:r.quickRecovery?'We could not confirm a mark for this recording.':'Your transcript is saved. A reliable content assessment is still needed.',
        strengths:[],improvements:[],coverage:(r.coverage||[]).map(c=>({...c,status:'unverified',feedback:'Content accuracy has not been verified.'}))};
      const list=items=>'<ul>'+items.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>';
      const pronunciationReady=hasScore(pronunciationCurrent),fluencyReady=hasScore(fluencyCurrent);
      const deliveryReady=pronunciationReady&&fluencyReady;
      const patternSummary=trait=>trait?.pattern&&trait.reason?'<p><strong>Overall delivery:</strong> '+esc(trait.reason)+'</p>':'';
      const playerId=attempt?.recording?'speaking-playback':undefined;
      const simpleDelivery=(label,trait)=>'<section>'+(imageSample?.deliveryFeedback(label,trait,{playerId,type:attempt.question.type})||'<h4>'+esc(label)+'</h4><p>'+esc(trait.coaching||trait.reason||trait.descriptor)+'</p>')+'</section>';
      const fluencyReplay=Array.isArray(fluencyCurrent?.evidence)
        ? fluencyCurrent.evidence.filter(item=>item&&item.kind!=='acoustic-observation'&&Number.isFinite(item.start)&&Number.isFinite(item.end)).map(item=>'<p><strong>'+esc(Math.floor(item.start))+'–'+esc(Math.ceil(item.end))+
          's</strong> “'+esc(item.phrase)+'”'+(item.impact?' · '+esc(item.impact):'')+acousticMeasurements(item.praat)+'</p>').join('')
        : '';
      const evidence=r.deliveryEvidence||{};
      const coverageLimited=r.deliveryScale===90&&evidence.fluencyCoverageHold===true;
      const blocked=retryBlocked(attempt);
      const retryPronunciation=!blocked&&coverageLimited&&r.fluencyLabel==='Fluency'&&!pronunciationReady&&
        catalog.deliveryAssessmentAvailable!==false;
      const evidenceNote=evidence.coverage!==null&&evidence.coverage!==undefined&&Number.isFinite(Number(evidence.coverage))
        ? '<div class="speaking-delivery-summary"><span>Matched <strong>'+esc(evidence.matchedWords)+' / '+esc(evidence.referenceWords)+' words</strong></span><span>Audio <strong>'+esc(evidence.durationSeconds)+'s</strong></span></div>'
        : (Number.isFinite(Number(evidence.spokenWords))?'<div class="speaking-delivery-summary"><span>Spoken words <strong>'+esc(evidence.spokenWords)+'</strong></span><span>Audio <strong>'+esc(evidence.durationSeconds)+'s</strong></span></div>':'');
      const serviceUnavailable=/unavailable|not configured|assessment is needed/i.test(r.deliveryStatus||'');
      const pace=fluencyReady&&!r.contentGate&&!contentPending&&paceEligible(evidence)
        ? '<div id="speaking-pace" aria-live="polite">'+paceFeedback(evidence,attempt.reviewWords)+'</div>' : '';
      const insufficientSpeech=evidence.sufficient===false&&!serviceUnavailable&&!r.deliveryFailureTraits?.length;
      const unavailableTitle=r.deliveryFailureTraits?.length?'Some audio feedback could not be verified':insufficientSpeech?'Not enough speech for a reliable delivery score':'Audio assessment unavailable';
      const unavailableMessage=blocked?blockedNotice:insufficientSpeech?(deliveryLabel(r.deliveryStatus)||'The saved recording does not contain enough speech to assess pronunciation and oral fluency reliably.')
        :catalog.deliveryAssessmentAvailable===false?'Your recording and content feedback are saved. Please contact your teacher to restore audio assessment.'
        :'We could not complete pronunciation and oral fluency assessment. Your recording and content feedback are saved. You can retry this recording without recording again.';
      const retryDelivery=blocked||insufficientSpeech||(coverageLimited&&!retryPronunciation)?'<button class="portal-button" data-speaking-action="reattempt">Record a new attempt</button>':
        attempt?.recording&&(r.quickRecovery||catalog.deliveryAssessmentAvailable!==false)?'<button class="portal-button" data-speaking-action="submit">'+(retryPronunciation?'Retry pronunciation':'Retry audio assessment')+'</button>':'';
      const deliveryStatus=r.quickRecovery
        ? contentPending?'':r.contentGate?'<p class="speaking-footnote">This answer earned no Content marks. Pronunciation and fluency do not earn marks on this answer.</p>'
          : '<div class="speaking-delivery-coaching">'+(pronunciationReady?simpleDelivery('Pronunciation',pronunciationCurrent):'')+(fluencyReady?simpleDelivery(r.fluencyLabel==='Fluency'?'Fluency':'Oral fluency',fluencyCurrent):'')+'</div>'
            +(deliveryReady?'':'<div class="speaking-delivery-callout"><div><strong>Audio marks are incomplete</strong><p>'+esc(blocked?blockedNotice:retryPronunciation?'Too little speech was recognised to assess Fluency. You can retry Pronunciation using the saved recording.':coverageLimited?'Too little of the recording could be recognised to assess fluency.':insufficientSpeech?'The recording has too little speech to assess both audio marks.':'Your saved recording can be reviewed again for any missing audio marks.')+'</p></div>'+retryDelivery+'</div>')
        : staleDelivery&&!blocked
        ? '<div class="speaking-delivery-callout"><div><strong>Delivery scoring has been recalibrated</strong><p>Update this saved recording to use the current pronunciation and oral-fluency method.</p></div><button class="portal-button" data-speaking-action="submit">Update audio score</button></div>'
        : deliveryReady
          ? '<div class="speaking-delivery-coaching">'
              +'<section><span class="speaking-kicker">Pronunciation focus</span><h4>'+esc(pronunciationCurrent.descriptor||'Pronunciation')+'</h4>'+patternSummary(pronunciationCurrent)+'<p>'+esc(pronunciationCurrent.coaching||'Keep your speech clear and make stressed syllables easy to hear.')+'</p>'+(pronunciationCurrent.pattern?'':'<h4>Practise and check</h4><p>'+esc(pronunciationCurrent.words?.length?'Start with these flagged words: '+pronunciationCurrent.words.map(w=>w.word).join(', ')+'. Compare them with a dictionary recording, mark the stressed syllable, then say each word three times and use it in a sentence.':'Choose one sentence from your recording. Compare it with a clear model, mark the stressed syllables, and repeat it three times.')+' Listen back for clear vowels, audible word endings and emphasis on key words. A flagged word is a practice cue; check it against your recording before assuming an error.</p>')+'</section>'
              +'<section><span class="speaking-kicker">Fluency focus</span><h4>'+esc(fluencyCurrent.descriptor||'Oral fluency')+'</h4>'+patternSummary(fluencyCurrent)+fluencyReplay+'<p>'+esc(fluencyCurrent.coaching||'Keep a steady pace and group words into natural phrases.')+'</p>'+(fluencyCurrent.pattern?'':'<h4>Try this next</h4><p>Choose a 20–30 second response. Mark / between ideas, speak each phrase in one smooth run, and pause at the marks. Record it twice; listen for fewer mid-phrase stops and restarts, keeping a comfortable pace.</p>')+'</section>'
            +'</div>'
            +(!staleDelivery&&!contentPending&&!r.contentGate?imageSample?.voiceReview?.(fluencyCurrent.voiceReview,playerId,attempt.question.type)||'':'')
            +(pronunciationCurrent.words?.length?'<details class="speaking-inner-details"><summary>Words worth practising</summary><div class="speaking-word-diff">'+pronunciationCurrent.words.map(w=>'<span class="replacement">'+esc(w.word)+'</span>').join('')+'</div></details>':'')
          : '<div class="speaking-delivery-callout'+(insufficientSpeech?' speaking-delivery-insufficient':'')+'"><div><strong>'+esc(unavailableTitle)+'</strong><p>'+esc(unavailableMessage)+'</p></div>'+retryDelivery+'</div>'+(!serviceUnavailable?evidenceNote:'');
      const contentFallback=contentPending
        ? '<div class="speaking-delivery-callout speaking-content-fallback"><div><strong>'+(blocked?'Content review unavailable':'Content review pending')+'</strong><p>'+esc(blocked?blockedNotice:r.quickRecovery?'Your recording is saved. Retry the review without recording again.':'The semantic reviewer could not complete this assessment. Your transcript and audio feedback are retained; retry content review without re-recording.')+'</p></div>'
          +(blocked?'':'<button class="portal-button" data-speaking-action="submit">Retry content review</button>')+'</div>'
        : '';
      const imageCoaching=describeImageCoaching(r);
      const hasImageCoaching=attempt?.question.type==='di'&&r.coaching&&Array.isArray(r.coaching.changes)&&!contentPending;
      const wordChanges=attempt.question.type==='rs'?null:r.changes;
      const mistakes=wordChanges?.filter(c=>c.kind!=='correct')||[];
      const comparison=wordChanges
        ? '<div class="speaking-comparison"><h4>Word accuracy</h4>'
          +(mistakes.length?'<div class="speaking-word-diff speaking-word-errors">'+mistakes.map(c=>'<span class="'+c.kind+'" title="'+esc(c.kind)+'">'+(c.kind==='replacement'?esc(c.actual)+' → '+esc(c.expected):c.kind==='omission'?'Missing: '+esc(c.expected):'Extra: '+esc(c.actual))+'</span>').join('')+'</div>':'<p class="speaking-success-note">All reference words matched.</p>')
          +'<details class="speaking-inner-details"><summary>View full word-by-word comparison</summary><div class="speaking-word-diff">'+wordChanges.map(c=>'<span class="'+c.kind+'" title="'+esc(c.kind)+'">'+(c.kind==='replacement'?esc(c.actual)+' → '+esc(c.expected):c.kind==='omission'?'Missing: '+esc(c.expected):c.kind==='insertion'?'Extra: '+esc(c.actual):esc(c.actual))+'</span>').join('')+'</div></details></div>'
        : '';
      const excerpt=contentPending?'':imageSample?.responseEvidence?.(attempt.question,r,attempt.transcript);
      const scriptedEvidence=r.scriptedContentEvidence;
      const completeness=scriptedEvidence?.completeness;
      const miscues=scriptedEvidence?.miscues||[];
      const wordCheck=!contentPending&&(Number.isFinite(completeness)||miscues.length)
        ? '<details class="speaking-inner-details"><summary>Azure word check</summary>'
          +(Number.isFinite(completeness)?'<p>Completeness <strong>'+esc(completeness)+'/100</strong></p>':'')
          +(miscues.length?list(miscues.map(({word,errorType})=>(errorType==='Omission'?'Possible omission: ':'Possible extra word: ')+word)):'')
          +'</details>' : '';
      const providerComparison=r.deliveryComparisons?'<section class="speaking-provider-scores" id="speaking-provider-scores" aria-live="polite">'+providerScores(r)+'</section>':'';
      return '<div class="speaking-result-head"><div><span class="speaking-kicker">Your result</span><h3>'+esc(r.overview)+'</h3></div><span class="speaking-result-label">Practice score</span></div>'
        +providerComparison
        +contentFallback
         + (excerpt?'<section class="speaking-comparison">'+excerpt+'</section>':'')
        +imageCoaching
        +(pronunciationReady&&!contentPending&&!r.contentGate&&r.deliveryProvider==='azure-speech-pronunciation'&&
          evidence.sufficient!==false&&!coverageLimited&&!blocked?priorityWords(pronunciationCurrent,miscues,playerId,focus):'')
        +pace
        +deliveryStatus
        +(r.contentGate?'':acousticObservationCoaching(fluencyCurrent?.evidence,playerId))
        +(hasImageCoaching?'':'<div class="speaking-feedback-grid">'
          +(r.strengths?.length?'<section><h4>Content strengths</h4>'+list(r.strengths)+'</section>':'')
          +(r.improvements?.length?'<section><h4>'+(r.quickRecovery?'What to practise next for Content':'Highest-value content improvement')+'</h4>'+list(r.quickRecovery?r.improvements.slice(0,1):r.improvements)+'</section>':'')
        +'</div>')
        +(r.coverage?'<details class="speaking-inner-details speaking-content-breakdown"><summary>View detailed content coverage</summary><div class="speaking-coverage">'+r.coverage.map(c=>'<article><span class="speaking-status '+c.status+'">'+esc(c.status)+'</span><h4>'+esc(c.point)+'</h4>'+(!contentPending&&typeof c.evidence==='string'&&c.evidence&&attempt.transcript?.includes(c.evidence)?'<blockquote>“'+esc(c.evidence)+'”</blockquote>':'')+'<p>'+esc(c.feedback)+'</p></article>').join('')+'</div></details>':'')
        +comparison
        +wordCheck
        +learningVideos()
        +'<p class="speaking-result-disclaimer">'+esc(deliveryLabel(r.deliveryAssessment)||'These practice scores cover content and delivery. Pearson determines official exam scores.')+'</p>';
    }
    function learningVideos() {
      const videos=[
        ['DDE0VhMDPIo','BBC Learning English — Word stress','Listen for the stressed syllable, then repeat five words in short sentences.'],
        ['7tsljuK4f2E',"Rachel’s English — Linking consonants to vowels",'Copy five short phrases, joining words smoothly without rushing.'],
        ['m3g51xfopIE',"Rachel’s English — Imitation exercises",'Use a 10–15 second clip: listen, imitate the rhythm, record yourself, and compare.'],
        ['LDkvRFCm8No','BBC Learning English — Speaking more fluently','Watch the advice, then practise a one-minute everyday explanation twice.']
      ];
      return '<details class="speaking-inner-details"><summary>Improve everyday pronunciation and fluency — YouTube lessons</summary><p>General English lessons. Aim for clear, comfortable speech; you do not need to change your accent. Practise for 10 minutes daily.</p><ul>'+videos.map(([id,title,exercise])=>'<li><a href="https://www.youtube.com/watch?v='+id+'" target="_blank" rel="noopener noreferrer">'+esc(title)+'</a><p>'+esc(exercise)+'</p></li>').join('')+'</ul></details>';
    }
    function refreshControls() {
      const retryMic=doc.getElementById('speaking-record'),skip=doc.getElementById('speaking-skip'),skipAudio=doc.getElementById('speaking-skip-audio'),finish=doc.getElementById('speaking-finish'),retrySave=doc.getElementById('speaking-upload-retry'),retryAssess=doc.getElementById('speaking-assess-retry');
      for(const button of host?.querySelectorAll?.('[data-speaking-action="submit"], [data-speaking-action="refresh-di-feedback"]')||[])button.disabled=busy;
      for(const button of host?.querySelectorAll?.('[data-speaking-pronounce]')||[])button.disabled=!canPronounce();
      const levelPanel=doc.getElementById('speaking-level-panel');if(levelPanel)levelPanel.hidden=!stream;
      const referenceAllowed=canHearReference();
      const sampleButton=doc.getElementById('ra-sample');
      if(sampleButton)sampleButton.hidden=!referenceAllowed||!!uploadBlob;
      for(const word of host?.querySelectorAll?.('[data-speaking-action="pronounce-word"]')||[])word.disabled=!referenceAllowed;
      const referenceModel=doc.getElementById('speaking-reference-player');
      if(referenceModel){
        if(!referenceAllowed)referenceModel.pause?.();
        doc.getElementById('speaking-reference-model').hidden=!referenceAllowed;
      }
      if(skip)skip.hidden=phase!=='preparing'||attempt?.question.type==='rts';
      if(skipAudio){
        skipAudio.hidden=!canSkipPrompt();
        skipAudio.disabled=busy;
      }
      const readyStart=doc.getElementById('speaking-ready-start'),replay=doc.getElementById('speaking-replay-prompt');
      if(readyStart){readyStart.hidden=phase!=='ready';readyStart.disabled=busy;}
      if(replay){replay.hidden=!(phase==='ready'&&attempt?.question.audioUrl);replay.disabled=busy;}
      const respond=doc.getElementById('speaking-respond');
      if(respond){respond.hidden=!(attempt?.question.type==='rts'&&modeOf(attempt)==='timed'&&!attempt.recording&&!uploadBlob&&['listening','preparing','error'].includes(phase));respond.disabled=busy;}
      for(const button of host?.querySelectorAll?.('[data-speaking-move], [data-speaking-action="list"], [data-speaking-action="reattempt"]')||[]){
        const questions=navigationQuestions(),index=questions.findIndex(q=>q.id===selectedQuestionId());
        const direction=Number(button.dataset.speakingMove);
        button.disabled=busy||navigationPending||!!uploadBlob||phase==='saving'||(button.dataset.speakingMove!==undefined&&(index<0||index+direction<0||index+direction>=questions.length));
      }
      if(finish){finish.hidden=phase!=='recording';finish.disabled=busy;}
      if(retrySave)retrySave.hidden=!(uploadBlob&&!attempt?.recording&&!busy);
      if(retryAssess){retryAssess.hidden=!(!retryBlocked(attempt)&&attempt?.recording&&attempt?.status!=='submitted'&&attempt?.assessment?.status!=='pending'&&!uploadBlob&&!busy);retryAssess.textContent=phase==='error'||attempt?.assessment?.status==='error'?'Retry assessment':'Submit saved recording';}
      if(retryMic){
        const technicalRetry=['idle','error','paused'].includes(phase)&&!attempt?.recording&&!uploadBlob;
        retryMic.hidden=!technicalRetry;
        retryMic.textContent=phase==='paused'?'Resume practice':phase==='idle'?'Start question':stream&&attempt?.question.audioUrl?'Play prompt':'Retry microphone';
        retryMic.disabled=busy;
      }
      const phaseNode=doc.getElementById('speaking-phase');
      if(phaseNode)phaseNode.textContent={
        paused:'Practice paused — resume when ready',
        idle:attempt?.assessment?.status==='pending'?'Feedback pending — response saved':attempt?.recording?'Response saved':'Ready to start',
        permission:'Microphone check',
        'loading-prompt':'Preparing prompt audio',
        ready:'Ready when you are',
        'lead-in':'Audio starts in',
        listening:'Listening',
        preparing:'Preparation',
        cue:'Get ready',
        recording:'● Recording',
        saving:'Submitting response',
        error:attempt?.recording?'Assessment interrupted':'Attempt interrupted'
      }[phase]||'';
      const clock=doc.getElementById('speaking-clock');if(clock)clock.textContent=modeOf(attempt)==='untimed'&&phase!=='recording'?'Untimed':phase==='paused'?(readClock()?.phase==='listening'?'Audio paused':time((readClock()?.remaining||0)/1000)):['recording','preparing','lead-in'].includes(phase)?time((deadline-now())/1000):'';
    }
    function countdown(seconds,next) {
      deadline=now()+seconds*1000;
      env.clearInterval(clockId);refreshControls();
      clockId=env.setInterval(()=>{
        refreshControls();
        if(now()>=deadline){env.clearInterval(clockId);next();}
      },200);
    }
    function prepare(){if(!visible){clearAudio();phase='idle';return;}
      if(modeOf(attempt)==='untimed'){phase='ready';env.clearInterval(clockId);message('Take your time. Select Start recording when you are ready.');refreshControls();return;}
      if(attempt.question.type==='rs')return cueRecording();
      const seconds=restoringClock?.phase==='preparing'?restoringClock.remaining/1000:attempt.question.preparation||0;restoringClock=null;forgetClock();
      phase='preparing';if(timedListeningTask())message('You have '+seconds+' seconds to prepare. Listen for the beep, then start speaking.');
      if(seconds)countdown(seconds,startResponse);else startResponse();
    }
    function cueRecording(){
      env.clearInterval(clockId);
      const ticket=serial,user=owner,id=attempt.id;phase='cue';refreshControls();
      startCue.play(id+':'+captureGeneration,()=>{if(valid(ticket,user)&&visible&&!doc.hidden&&attempt?.id===id&&phase==='cue')record();});
    }
    function startResponse(){
      if(timedListeningTask())return cueRecording();
      return record();
    }
    const canHearReference=()=>!busy&&['idle','ready','preparing','error','paused'].includes(phase);
    function record() {
      closePreview();
      referencePlayer?.stop();
      doc.getElementById('speaking-reference-player')?.pause?.();
      env.clearInterval(clockId);if(!visible||doc.hidden||!stream){clearAudio();phase='idle';refreshControls();return;}
      if(stream.getAudioTracks?.().some(track=>track.readyState==='ended')){clearAudio();phase='error';message('Microphone disconnected. Reconnect it, then use Retry microphone.');refreshControls();return;}
      stopPronunciation();
      forgetClock();const id=attempt.id,user=owner,session=token(),chunks=[],capturedStream=stream;let capturedBytes=0;
      let completeCapture;captureCompletion={id,promise:new Promise(resolve=>{completeCapture=resolve;})};
      let activeRecorder;
      // Some browsers advertise a format that their recorder cannot initialise.
      // Try each supported format, then the browser's native default.
      const formats=['audio/webm;codecs=opus','audio/mp4','audio/webm'];
      for(const mime of [...formats,null]) {
        try {
          if(mime&&typeof env.MediaRecorder.isTypeSupported==='function'&&!env.MediaRecorder.isTypeSupported(mime))continue;
          const candidate=new env.MediaRecorder(capturedStream,mime?{mimeType:mime,audioBitsPerSecond:64000}:undefined);
          const output=(candidate.mimeType||mime||'').split(';')[0];
          if(output&&!['audio/webm','audio/mp4','audio/wav','audio/mpeg'].includes(output))continue;
          candidate.ondataavailable=e=>{if(e.data.size){chunks.push(e.data);capturedBytes+=e.data.size;if(capturedBytes>=2.8*1024*1024&&candidate.state==='recording'){message('Recording capacity reached. Saving your response…');candidate.stop();}}};
          candidate.onstop=async()=>{
            env.clearInterval(clockId);stopLevel();capturedStream.getTracks().forEach(t=>t.stop());if(stream===capturedStream)stream=null;
            if(owner!==user||identity()!==user||token()!==session){completeCapture(false);return;}
            const type=(candidate.mimeType||chunks[0]?.type||mime||'audio/webm').split(';')[0];
            const captured=new env.Blob(chunks,{type});
            if(captured.size<100){if(attempt?.id===id){phase='error';message('No audio was captured. Check microphone access, then use Retry microphone.');refreshControls();}completeCapture(false);return;}
            if(attempt?.id===id){uploadBlob=captured;phase='saving';releasePlayback();playbackUrl=env.URL.createObjectURL(captured);mountPlayback();refreshControls();}
            completeCapture(await uploadRecording(id,user,captured,{session}));
          };
          candidate.onerror=()=>{message('Recording was interrupted. Saving any captured audio…');if(candidate.state==='recording')candidate.stop();else{completeCapture(false);clearAudio();phase='error';refreshControls();}};
          candidate.start(1000);activeRecorder=candidate;break;
        }catch{chunks.length=0;}
      }
      if(!activeRecorder){completeCapture(false);clearAudio();phase='error';message('This browser could not start recording. Open the portal in Safari or Chrome, allow microphone access, then use Retry microphone.');refreshControls();return;}
      recorder=activeRecorder;phase='recording';message('Recording has started. Speak now. It will submit automatically when the response time ends.');countdown(attempt.question.seconds,()=>finishRecording(activeRecorder));
    }
    function finishRecording(activeRecorder=recorder) {
      if(activeRecorder?.state!=='recording'||phase!=='recording')return;
      env.clearInterval(clockId);
      phase='saving';message('Submitting your response…');refreshControls();activeRecorder.stop();
    }
    function canSkipPrompt() {
      const awaitingStart=phase==='idle'&&modeOf(attempt)==='untimed';
      const awaitingPrompt=['permission','lead-in','loading-prompt','listening','error'].includes(phase);
      return !!attempt?.question.audioUrl&&!attempt.recording&&!promptSkipped&&(awaitingStart||awaitingPrompt);
    }
    function skipPrompt() {
      if(busy||!canSkipPrompt())return;
      promptSkipped=true;
      stopPrompt();releasePromptSource();env.clearInterval(clockId);forgetClock();
      if(phase==='idle'){
        message('Prompt audio skipped. Select Start question when you are ready.');
        refreshControls();
        doc.getElementById('speaking-record')?.focus?.({preventScroll:true});
      }
      else if(stream)prepare();
      else if(phase==='error')begin();
      else refreshControls();
    }
    async function playPrompt(ticket,user) {
      stopPrompt();promptSkipped=false;const savedId=attempt.id,url=attempt.question.audioUrl;
      phase=url.startsWith('/api/speaking/attempts/')?'loading-prompt':'listening';refreshControls();
      const current=()=>valid(ticket,user)&&visible&&!promptSkipped&&attempt?.id===savedId&&['loading-prompt','lead-in','listening'].includes(phase);
      const failed=error=>{if(!current())return;env.clearInterval(clockId);stopPrompt();phase='error';message(error.name==='NotAllowedError'?'Your browser blocked automatic prompt audio. Use Play prompt once to continue this attempt.':'The prompt could not play. Use Play prompt to retry.');refreshControls();};
      try{
        let source=url;
        if(url.startsWith('/api/speaking/attempts/')){
          if(promptAttemptId!==savedId||!promptSource){
            releasePromptSource();const request=new AbortController();promptRequest=request;
            const response=await env.fetch(url,{headers:{'x-session-token':token()},cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(90000)])});
            if(!response.ok)throw Error('The situation audio could not load. Use Play prompt to retry.');
            const blob=await response.blob();if(!current())return;
            promptSource=env.URL.createObjectURL(blob);promptAttemptId=savedId;promptRequest=null;
          }
          source=promptSource;
        }
        if(!current())return;phase='listening';const audio=new env.Audio(source);promptAudio=audio;
        const active=()=>current()&&promptAudio===audio&&phase==='listening';
        audio.onended=()=>{if(active()){stopPrompt();prepare();}};
        audio.onerror=()=>{if(active()){clearAudio();phase='error';message('The prompt recording could not load. Retry when ready.');refreshControls();}};
        const play=()=>{
          if(!current()||promptAudio!==audio)return;
          phase='listening';if(timedListeningTask())message('Listen to the recording. Preparation begins when it finishes.');refreshControls();
          return Promise.resolve().then(()=>{if(active())return audio.play();}).then(()=>{if(active())refreshControls();}).catch(failed);
        };
        const savedClock=restoringClock;restoringClock=null;
        if(savedClock?.phase==='listening'){audio.currentTime=savedClock.audioTime||0;forgetClock();await play();}
        else if(timedPromptTask()){const seconds=savedClock?.phase==='lead-in'?savedClock.remaining/1000:5;forgetClock();phase='lead-in';message('Get ready to listen. Audio begins after the countdown.');countdown(seconds,play);}
        else await play();
      }catch(error){failed(error);}
    }
    async function begin(respondNow=false) {
      if(busy||attempt.recording||uploadBlob||!['idle','error','paused'].includes(phase))return;
      referencePlayer?.stop();
      restoringClock=readClock();startCue.unlock();
      if(!env.navigator.mediaDevices?.getUserMedia||!env.MediaRecorder){phase='error';message('Microphone recording is unavailable in this browser. Open this HTTPS portal directly in Safari or Chrome.');refreshControls();return;}
      if(stream&&attempt.question.audioUrl){levelContext?.resume().catch(()=>{});return respondNow?record():promptSkipped||['preparing','ready'].includes(restoringClock?.phase)?prepare():playPrompt(serial,owner);}
      try{const Context=env.AudioContext||env.webkitAudioContext;if(Context){levelContext ||= new Context();levelContext.resume().catch(()=>{});}}catch{}
      const ticket=serial,user=owner,capture=++captureGeneration;phase='permission';message('Allow microphone access when your browser asks.');refreshControls();
      const requestedAt=now();env.clearInterval(permissionTimer);
      permissionTimer=env.setInterval(()=>{if(now()-requestedAt<20000)return;env.clearInterval(permissionTimer);if(capture!==captureGeneration)return;captureGeneration++;stopLevel();phase='error';message('Microphone access is still waiting. Allow the microphone in your browser’s site settings, then use Retry microphone.');refreshControls();},500);
      try{
        const mic=await env.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
        if(capture!==captureGeneration||!valid(ticket,user)||!visible||doc.hidden){mic.getTracks().forEach(t=>t.stop());if(capture===captureGeneration){phase='idle';refreshControls();}return;}
        env.clearInterval(permissionTimer);stream=mic;monitorMicrophone();
        for(const track of mic.getAudioTracks?.()||[])track.onended=()=>{if(stream===mic){message('Microphone disconnected. Any captured response will be saved.');if(recorder?.state==='recording')recorder.stop();else{clearAudio();phase='error';refreshControls();}}};
        if(respondNow)record();else if(promptSkipped||['preparing','ready'].includes(restoringClock?.phase))prepare();else if(attempt.question.audioUrl)await playPrompt(ticket,user);else prepare();
      }catch(e){if(capture!==captureGeneration)return;clearAudio();phase='error';message(e.name==='NotAllowedError'?'Microphone access was not allowed. Allow Microphone in your browser’s settings for this site, then retry. If using an in-app browser, open the portal in Safari or Chrome.':e.name==='NotFoundError'?'No microphone was found. Connect a microphone and retry.':e.name==='NotReadableError'?'The microphone is busy or unavailable. Close other apps using it, then retry.':'Audio could not start. Check your microphone and try again.');refreshControls();}
    }
    async function recoverUploads(user=owner,session=token()) {
      if(!user||reviewQuestionId||env.navigator?.onLine===false)return;
      for(const {id,blob} of await pendingRecording('list',user)){
        if(!visible||reviewQuestionId||owner!==user||identity()!==user||token()!==session)return;
        if(attempt?.id===id&&busy)continue;
        await uploadRecording(id,user,blob,{recover:true,session});
      }
    }
    function uploadRecording(id=attempt?.id,user=owner,blob=uploadBlob,{recover=false,session=token()}={}) {
      const key=recordingPrefix(user)+id,existing=uploadRequests.get(key);
      if(existing)return existing;
      const authorized=()=>owner===user&&identity()===user&&token()===session;
      const selected=()=>authorized()&&attempt?.id===id;
      const current=()=>visible&&selected();
      if(!id||!authorized())return Promise.resolve(false);
      if(!blob||blob.size<100){if(current()){phase='error';message('No usable recording was captured. Use Retry microphone.');}return Promise.resolve(false);}
      if(blob.size>3*1024*1024){if(current()){phase='error';message('The captured response is too large to save. Download it for teacher review.');}return Promise.resolve(false);}
      const locked=current();
      if(locked){busy=true;phase='saving';message('Saving your response…');refreshControls();}
      const task=(async()=>{
        let saved,fromServer=false,durable=false;
        const until=now()+assessmentLimitMs;
        try{
          durable=await pendingRecording('put',user,id,blob);
          if(!authorized())return false;
          if(recover){
            const previous=await api('/attempts/'+id,undefined,false,Math.max(1,until-now()));
            if(previous.recording){saved=previous;fromServer=true;}
          }
          saved ||= await api('/attempts/'+id+'/recording',blob,true,Math.max(1,until-now()));
          if(saved?.assessment?.status==='pending')saved.assessmentUntil=until;
          if(!saved?.recording)throw Error('The portal did not confirm this upload.');
          await pendingRecording('delete',user,id);
          if(current()){
            attempt=saved;releasePlayback();uploadBlob=null;
            if(!fromServer){playbackBlob=blob;playbackUrl=env.URL.createObjectURL(blob);}
            phase='idle';message(saved.assessment?.status==='complete'?'Response saved.':'Response saved. Feedback is being prepared; you can move to another question.');render();
          }
        }catch(e){
          if(current()){
            uploadBlob=blob;phase='error';
            message(e.message+(durable?' Your recording is saved on this device and will retry when you reconnect.':' Your recording is on this page; use Retry saving response before leaving.'));
            render();
          }
          return false;
        }finally{if(locked&&selected()){busy=false;if(visible)refreshControls();}}
        // Current attempts queue scoring on upload. Keep older saved attempts compatible.
        if(authorized()&&!saved.assessment&&!saved.result&&saved.status!=='submitted')requestAssessment(saved,user).catch(()=>{});
        return true;
      })().finally(()=>{if(uploadRequests.get(key)===task)uploadRequests.delete(key);});
      uploadRequests.set(key,task);
      return task;
    }
    function assessmentFinished(a){
      let text=a.assessment?.error||'';
      const imageRetry=imageRetries.delete(a.id),contentRetry=contentRetries.delete(a.id);
      if(retryBlocked(a))text=blockedNotice;
      else if(imageRetry)text=a.result?.coachingStatus==='assessed'?'Your image feedback has been updated.':'Image coaching could not be completed. Your existing scores, words and recording are retained. Try updating the feedback again later.';
      else if(contentRetry)text=(!a.result||contentNeedsReview(a.result))?'Content review is still unavailable. Your audio feedback is saved; retry later.':'Content review completed. Your saved recording was reused.';
      if(a.status==='submitted'&&typeof env.CustomEvent==='function')env.dispatchEvent?.(new env.CustomEvent('pte:attempt-completed',{detail:{engine:'speaking',questionId:a.questionId}}));
      return text;
    }
    function stopAssessmentPoll(){env.clearInterval(assessmentTimer);assessmentTimer=null;assessmentPolling=false;}
    function pollAssessment(){
      if(assessmentTimer||attempt?.assessment?.status!=='pending'||!visible)return;
      const id=attempt.id,user=owner,ticket=serial,session=token(),until=attempt.assessmentUntil??now()+assessmentLimitMs;
      const current=()=>assessmentTimer===timer&&visible&&valid(ticket,user)&&token()===session&&attempt?.id===id;
      const timer=assessmentTimer=env.setInterval(async()=>{
        if(!current())return;
        const left=until-now();
        if(left<=0){
          stopAssessmentPoll();
          notice='Your response is saved. Reopen this attempt to check for additional marks.';
          attempt={...attempt,assessment:{...attempt.assessment,status:'error',error:notice}};
          phase='error';render();return;
        }
        if(assessmentPolling||assessmentRequests.has(user+':'+id))return;
        assessmentPolling=true;
        try{
          const saved=await api('/attempts/'+id+(reviewQuestionId?'?review=1':''),undefined,false,Math.min(left,4000));
          if(!current())return;
          if(saved.assessment?.status==='pending'){
            // Retain completed traits if another provider stops responding.
            attempt={...saved,assessmentUntil:until};
            return;
          }
          stopAssessmentPoll();attempt=saved;phase=saved.assessment?.status==='error'?'error':'idle';notice=assessmentFinished(saved);render();
        }catch(e){if(current())message('Your response is saved. Feedback is still pending; reopen this attempt to check it.');}
        finally{if(current())assessmentPolling=false;}
      },1000);
    }
    function requestAssessment(saved,user,refreshDescribeFeedback=false,retryAssessment=false){
      const key=user+':'+saved.id,existing=assessmentRequests.get(key);if(existing)return existing;
      if(owner!==user||identity()!==user)return Promise.resolve();
      if(retryBlocked(saved)){if(attempt?.id===saved.id)message(blockedNotice);return Promise.resolve(saved);}
      if(refreshDescribeFeedback)imageRetries.add(saved.id);
      else if(contentNeedsReview(saved.result))contentRetries.add(saved.id);
      saved.assessment={status:'pending'};
      saved.assessmentUntil=now()+assessmentLimitMs;
      if(attempt?.id===saved.id){attempt=saved;phase='idle';message('Response saved. Feedback is being prepared; you can move to another question.');render();}
      const task=api('/attempts/'+saved.id+'/submit',{background:true,...(refreshDescribeFeedback?{refreshDescribeFeedback:true}:retryAssessment?{retryAssessment:true}:{})},false,assessmentLimitMs).then(a=>{
        if(owner===user&&identity()===user&&attempt?.id===saved.id){
          if(a.assessment?.status==='pending')a.assessmentUntil=saved.assessmentUntil;
          else stopAssessmentPoll();
          attempt=a;phase='idle';notice=a.assessment?.status==='pending'?'Your response is saved. You can move while feedback is prepared.':assessmentFinished(a);render();}
        return a;
      }).catch(e=>{
        if(owner===user&&identity()===user&&attempt?.id===saved.id){stopAssessmentPoll();attempt.assessment={status:'error',error:e.message};phase='error';message(e.message+' Your recording is saved; use Retry assessment.');render();}
        throw e;
      }).finally(()=>{if(assessmentRequests.get(key)===task)assessmentRequests.delete(key);});
      assessmentRequests.set(key,task);return task;
    }
    function saveTranscript() {
      const a=attempt,editor=doc.getElementById('speaking-transcript'),user=owner,text=editor?.value;
      if(!a||a.status==='submitted'||text===undefined)return Promise.resolve();cacheDraft();
      const task=saveQueue.catch(()=>{}).then(async()=>{if(identity()!==user||owner!==user)return;if(a.transcript===text)return;const saved=await api('/attempts/'+a.id+'/transcript',{text,revision:a.revision});a.transcript=saved.transcript;a.revision=saved.revision;if(attempt?.id===a.id){attempt.transcript=saved.transcript;attempt.revision=saved.revision;}try{const local=JSON.parse(env.localStorage.getItem(localKey(a))||'null');if(local?.text===text)env.localStorage.removeItem(localKey(a));}catch{}});saveQueue=task;return task;
    }
    async function submit(refreshDescribeFeedback=false) {
      if(busy||!attempt)return;
      if(['permission','lead-in','listening','preparing','cue','recording','saving'].includes(phase)||uploadBlob){message('The timed response is still in progress.');return;}
      if(attempt.assessment?.status==='pending'){message('Feedback is already being prepared for this saved response.');pollAssessment();return;}
      if(!attempt.recording&&!refreshDescribeFeedback){message('No saved recording is available for assessment.');return;}
      try{await requestAssessment(attempt,owner,refreshDescribeFeedback,true);}catch{}
    }
    async function click(e) {
      const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;
      if(d.emphasisToggle!==undefined&&attempt?.question.type==='ra'){
        const enabled=b.getAttribute('aria-pressed')!=='true';
        b.setAttribute('aria-pressed',String(enabled));
        try{env.localStorage.setItem(hintKey(),enabled?'on':'off');}catch{}
        return;
      }
      if(d.raPreview)return previewPassage(d.raPreview);
      if(d.speakingPronounce!==undefined){if(canPronounce())pronounce(b);return;}
      if(d.speakingMode&&!attempt&&['timed','untimed'].includes(d.speakingMode)){practiceMode=d.speakingMode;try{env.localStorage.setItem('ipt-speaking-mode:'+owner,practiceMode);}catch{}const opened=library();host.querySelector('.practice-timed-switch')?.focus({preventScroll:true});return opened;}
      if(d.speakingPage!==undefined&&!attempt){filters().page=Number(d.speakingPage)||0;renderLibraryList();return;}
      if(d.speakingAction==='clear-filters'&&!attempt){libraryFilters.delete(activeType);return library();}
      if(d.speakingMove!==undefined&&!(e.detail>1))return moveQuestion(Number(d.speakingMove));
      if(d.speakingQuestion){
        closePreview();
        if(!attempt&&!reviewQuestionId)rememberQuestionList(d.speakingQuestion,'practise');
        return openSelectedQuestion(d.speakingQuestion,{fresh:true});
      }
      if(d.speakingFeedback||d.speakingAttempt){
        const feedback=!!d.speakingFeedback,questionId=d.speakingFeedbackQuestion||d.speakingResumeQuestion;
        if(!attempt&&!reviewQuestionId&&questionId)rememberQuestionList(questionId,feedback?'feedback':'resume');
        if(attempt&&!reviewQuestionId&&!await prepareNavigation())return;
        return resume(d.speakingFeedback||d.speakingAttempt,{capture:false,feedback,questionId});
      }
      const action=d.speakingAction;
      if(action==='pronounce-word'&&canHearReference())return pronounce(b);
      if(action==='reattempt')return openSelectedQuestion(attempt.questionId,{fresh:true});
      if(action==='load-review-prompt')return loadReviewPrompt(b);
      if(action==='load-recording'){
        b.disabled=true;
        try{await loadPlayback();}finally{b.disabled=false;}
        return;
      }
      if(action==='zoom-image')return imageViewer.open(doc.getElementById('speaking-image-dialog'),attempt?.question||catalog.questions.find(q=>q.id===reviewQuestionId));
      if(action==='practice'){leave();env.switchSection('practice-hub');return;}
      if(action==='reload')return open(activeType);
      if(action==='refresh-di-feedback')return submit(true);
      if(action==='record')return begin();
      if(action==='replay-prompt'&&phase==='ready')return playPrompt(serial,owner);
      if(action==='skip-audio')return skipPrompt();
      if(action==='ready-record'&&phase==='ready'&&!busy){
        if(attempt.question.type==='ra'&&!stream){closePreview();phase='idle';return begin(true);}
        if(attempt.question.type==='rs'){const ticket=serial,user=owner,id=attempt.id;phase='cue';refreshControls();startCue.unlock();return startCue.play(id+':'+captureGeneration,()=>{if(valid(ticket,user)&&visible&&attempt?.id===id&&phase==='cue')record();});}return record();}
      if(action==='skip'&&phase==='preparing')return startResponse();
      if(action==='respond'&&attempt?.question.type==='rts'&&modeOf(attempt)==='timed'&&!attempt.recording&&!uploadBlob&&!busy){
        if(!['listening','preparing','error'].includes(phase))return;
        stopPrompt();env.clearInterval(clockId);phase='idle';return stream?record():begin(true);
      }
      if(action==='finish')return finishRecording();
      if(action==='upload-retry')return uploadRecording();if(action==='submit')return submit();
      if(action==='list'){if(navigationPending||phase==='saving'||busy||uploadBlob){message('Wait for your response to save before opening your question list.');return;}navigationPending=true;refreshControls();try{if(!reviewQuestionId&&!await prepareNavigation())return;stopAssessmentPoll();stopComparisonPoll();attempt=null;reviewQuestionId='';releasePromptSource();releasePlayback();await library();}catch(e){message(e.message);}finally{navigationPending=false;refreshControls();}return;}
      if(action==='save'){try{await saveTranscript();message('Transcript saved to your account.');}catch(e){message(e.message);}return;}
      if(action==='transcribe'){if(busy)return;if(doc.getElementById('speaking-transcript')?.value.trim()){message('Your transcript already contains words. Review them, or clear and save it before transcribing.');return;}busy=true;refreshControls();message('Transcribing. Please keep the words you actually said.');const id=attempt.id,user=owner;try{await saveTranscript();const a=await api('/attempts/'+id+'/transcribe',{});if(owner===user&&identity()===user&&attempt?.id===id){attempt=a;render();message('Check the transcript against your recording before assessment.');}}catch(e){message(e.message);}finally{busy=false;refreshControls();}}
    }
    async function change(e) {
      if(e.target.id==='speaking-status'&&!attempt){filters().status=e.target.value;refreshFilteredList();return;}
      if(e.target.id==='speaking-prediction'&&!attempt){filters().prediction=e.target.value;refreshFilteredList();return;}
      if(e.target.id==='speaking-image-category'&&!attempt){filters().category=e.target.value;refreshFilteredList();return;}
      if(e.target.id!=='speaking-file')return;const file=e.target.files?.[0];if(!file||busy||attempt.recording)return;
      if(!['audio/webm','audio/mp4','audio/wav','audio/mpeg'].includes(file.type.split(';')[0])||file.size>3*1024*1024){message('Choose a WebM, MP4, WAV or MP3 audio file under 3 MB.');return;}
      uploadBlob=file;await uploadRecording();
    }
    doc.addEventListener('visibilitychange',()=>{if(doc.hidden&&visible){cacheDraft();const interrupted=['listening','loading-prompt','lead-in','ready','preparing','permission','cue'].includes(phase);clearAudio();if(interrupted){phase='error';message('This practice attempt was interrupted when the tab was hidden. Return here and use Retry microphone to restart the question flow.');}refreshControls();}});
    env.addEventListener?.('online',()=>recoverUploads().catch(()=>{}));
    env.addEventListener?.('beforeunload',()=>{cacheDraft();clearAudio();});
    return {open,leave,reset};
  }
  return {createController,paceFeedback,emphasisWords,pitchSamples,esc,time,imageCategories,imageCategory,filterQuestions};
});
