(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    const getUserId=()=>typeof currentUserId==='undefined'?'':currentUserId;
    root.FullMock=api.createController(root,{getUserId});
    root.ListeningMock=api.createController(root,{getUserId,kind:'listening'});
  }
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';
  // Generated from frozen papers by node scripts/build-exam-preparation.js.
  const prepProfiles = [
  {
    "intro": true,
    "sections": [
      {
        "name": "Speaking",
        "items": {
          "Read Aloud": 6,
          "Repeat Sentence": 10,
          "Describe Image": 5,
          "Retell Lecture": 2,
          "Answer Short Question": 5,
          "Summarize Group Discussion": 2,
          "Respond to a Situation": 2
        }
      },
      {
        "name": "Writing",
        "items": {
          "Summarize Written Text": 2,
          "Write Essay": 1
        }
      },
      {
        "name": "Reading",
        "items": {
          "Fill in the Blanks — Dropdown": 5,
          "Multiple Choice — Multiple Answers": 2,
          "Reorder Paragraphs": 2,
          "Fill in the Blanks — Drag and Drop": 4,
          "Multiple Choice — Single Answer": 2
        }
      },
      {
        "name": "Listening",
        "items": {
          "Summarize Spoken Text": 1,
          "Multiple Choice — Multiple Answers": 2,
          "Fill in the Blanks — Type In": 2,
          "Highlight Correct Summary": 2,
          "Multiple Choice — Single Answer": 2,
          "Select Missing Word": 1,
          "Highlight Incorrect Words": 2,
          "Write from Dictation": 3
        }
      }
    ]
  },
  {
    "intro": false,
    "sections": [
      {
        "name": "Speaking",
        "items": {
          "Repeat Sentence": 10,
          "Retell Lecture": 2,
          "Answer Short Question": 5,
          "Summarize Group Discussion": 2
        }
      },
      {
        "name": "Listening tasks",
        "items": {
          "Summarize Spoken Text": 1,
          "Multiple Choice — Multiple Answers": 2,
          "Fill in the Blanks — Type In": 2,
          "Highlight Correct Summary": 2,
          "Multiple Choice — Single Answer": 2,
          "Select Missing Word": 1,
          "Highlight Incorrect Words": 2,
          "Write from Dictation": 3
        }
      }
    ]
  }
];
  const prepPapers = {
    "full-mock-1@1": [0,2033,2400,1500,2100],
    "full-mock-1@2": [0,2033,2400,1500,2100],
    "full-mock-1@3": [0,2033,2400,1500,2100],
    "full-mock-1@4": [0,2033,2400,1500,2100],
    "full-mock-1@5": [0,2033,2400,1500,2100],
    "full-mock-1@6": [0,2033,2400,1500,2100],
    "full-mock-2@1": [0,2077,2400,1500,2100],
    "full-mock-2@2": [0,2077,2400,1500,2100],
    "full-mock-2@3": [0,2077,2400,1500,2100],
    "full-mock-2@4": [0,2077,2400,1500,2100],
    "full-mock-2@5": [0,2077,2400,1500,2100],
    "full-mock-2@6": [0,2077,2400,1500,2100],
    "full-mock-3@1": [0,2103,2400,1500,2100],
    "full-mock-3@2": [0,2103,2400,1500,2100],
    "full-mock-3@3": [0,2103,2400,1500,2100],
    "full-mock-3@4": [0,2103,2400,1500,2100],
    "full-mock-3@5": [0,2103,2400,1500,2100],
    "full-mock-4@1": [0,2059,2400,1500,2100],
    "full-mock-5@1": [0,2145,2400,1500,2100],
    "listening-mock-1@1": [1,1053,2100],
    "listening-mock-2@1": [1,1145,2100],
    "listening-mock-3@1": [1,1158,2100]
  };
  // End generated
  function paperPreparation(paper) {
    const profile = prepPapers[paper.id + '@' + paper.version];
    if (!profile) return null;
    const { sections, intro } = prepProfiles[profile[0]];
    return { intro, sections: sections.map((part,i) => ({ ...part, seconds: profile[i + 1] })) };
  }
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const speech = type => ['intro', 'ra', 'rs', 'di', 'rl', 'asq', 'sgd', 'rts'].includes(type);
  const clock = value => { const n = Math.max(0, Math.ceil(value / 1000)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); };
  const words = text => String(text || '').trim().split(/\s+/u).filter(Boolean).length;
  const reports = typeof module === 'object' && module.exports ? require('./full-mock-report') : globalThis.FullMockReport;
  function renderQuestion(q, answer = []) {
    const values = Array.isArray(answer) ? answer : [];
    if (speech(q.type)) return (q.text ? '<p class="fm-passage">' + esc(q.text) + '</p>' : '') + (q.type === 'di' && q.title ? '<h2 class="fm-image-title">' + esc(q.title) + '</h2>' : '') + (q.image ? '<button type="button" class="fm-image-button" data-fm="image" aria-label="Enlarge question image"><img id="fm-image" class="fm-image" width="730" height="500" alt="'+esc(q.title||'Visual for this Describe Image question')+'"></button><button type="button" class="portal-button" data-fm="image">Enlarge image</button><dialog id="fm-image-dialog" class="fm-image-dialog" aria-label="Full-size question image"><header><h3>'+esc(q.title||'Question image')+'</h3><button type="button" class="portal-button" data-fm="close-image">Close</button></header><p>Scroll to view all parts of the image.</p><div class="fm-image-viewport" tabindex="0" aria-label="Full-size image; scroll to see details"><img alt="'+esc(q.title||'Question image')+'"></div></dialog>' : '')
      + (globalThis.examVisual?.(q) || '')
      + '<div class="fm-record-status" id="fm-record-status" role="status" aria-live="polite">Preparing</div><meter id="fm-level" min="0" max="1" value="0" aria-label="Microphone input level"></meter>';
    if (['swt', 'essay', 'sst', 'wfd'].includes(q.type)) return (q.text ? '<div class="fm-passage">' + esc(q.text).replace(/\n/g, '<br>') + '</div>' : '')
      + '<label class="fm-editor-label" for="fm-text">Your response</label><textarea id="fm-text" data-fm-text maxlength="12000" spellcheck="false" autocomplete="off" rows="10">' + esc(values[0] || '') + '</textarea><p id="fm-word-count">' + words(values[0]) + ' words</p>';
    if (q.type === 'reorder') {
      const order = values.length ? values : q.items.map(item => item.key);
      return '<p>Move the paragraphs into order. You can drag them or use the arrow buttons.</p><ol class="fm-reorder">' + order.map((key, index) => {
        const box = q.items.find(item => item.key === key); if (!box) return '';
        return '<li draggable="true" data-fm-box="' + esc(key) + '"><p>' + esc(box.text) + '</p><div><button type="button" data-fm="up" data-index="' + index + '" aria-label="Move paragraph ' + (index + 1) + ' up"' + (!index ? ' disabled' : '') + '>↑</button><button type="button" data-fm="down" data-index="' + index + '" aria-label="Move paragraph ' + (index + 1) + ' down"' + (index === order.length - 1 ? ' disabled' : '') + '>↓</button></div></li>';
      }).join('') + '</ol>';
    }
    if (['dropdown', 'wordbank', 'lfi'].includes(q.type)) {
      const passage = q.passage.split(/(\[\[\d+\]\])/g).map(part => {
        const marker = part.match(/^\[\[(\d+)\]\]$/); if (!marker) return esc(part);
        const index = Number(marker[1]) - 1;
        if (q.type === 'lfi') return '<label class="fm-gap"><span class="fm-sr">Blank ' + (index + 1) + '</span><input data-fm-answer="' + index + '" value="' + esc(values[index] || '') + '" maxlength="500" autocomplete="off" spellcheck="false"></label>';
        return '<label class="fm-gap" data-fm-gap="' + index + '"><span class="fm-sr">Blank ' + (index + 1) + '</span><select data-fm-answer="' + index + '"><option value="">Select…</option>' + (q.options?.[index] || q.bank).map(word => '<option value="' + esc(word) + '"' + (values[index] === word ? ' selected' : '') + '>' + esc(word) + '</option>').join('') + '</select></label>';
      }).join('');
      return '<div class="fm-passage fm-cloze">' + passage + '</div>' + (q.bank ? '<div class="fm-word-bank" aria-label="Word bank">' + q.bank.map(word => '<span draggable="true" data-fm-word="' + esc(word) + '">' + esc(word) + '</span>').join('') + '</div>' : '');
    }
    if (q.type === 'hiw') return '<div class="fm-hiw" aria-label="Transcript">' + q.passage.split(/\s+/u).map((word, index) => '<button type="button" data-fm="highlight" data-index="' + index + '" aria-pressed="' + values.includes(index) + '">' + esc(word) + '</button>').join(' ') + '</div>';
    const multiple = ['mcma', 'lmcma'].includes(q.type);
    return (q.passage ? '<p class="fm-passage">' + esc(q.passage) + '</p>' : '') + '<fieldset class="fm-choices"><legend>' + esc(q.prompt || 'Select the best response.') + '</legend>'
      + (q.choices || []).map((choice, index) => '<label><input type="' + (multiple ? 'checkbox' : 'radio') + '" name="fm-choice" data-fm-choice="' + index + '"' + (values.includes(index) ? ' checked' : '') + '><span>' + esc(choice) + '</span></label>').join('') + '</fieldset>';
  }
  function createPendingStore(env,kind='full') {
    let opened;
    function database() {
      if (!opened) opened = new Promise((resolve, reject) => {
        if (!env.indexedDB) { reject(Error('Website storage is required to keep your test responses safe.')); return; }
        const request = env.indexedDB.open(kind==='listening'?'ipt-listening-mock-v1':'ipt-full-mock-v1', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('pending', { keyPath: 'key' });
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || Error('Website storage could not open.'));
      }).catch(error => { opened = null; throw error; });
      return opened;
    }
    async function write(method, key, value) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('pending', 'readwrite');
        const store = tx.objectStore('pending'); if (method === 'delete') store.delete(key); else store.put({ key, value });
        tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error || Error('Your device could not save this response.'));
      });
    }
    async function list(prefix) {
      const db = await database();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('pending', 'readonly'), result = [], request = tx.objectStore('pending').openCursor();
        request.onsuccess = () => { const cursor = request.result; if (!cursor) { resolve(result); return; } if (cursor.key.startsWith(prefix)) result.push(cursor.value); cursor.continue(); };
        request.onerror = () => reject(request.error);
      });
    }
    return { put: (key, value) => write('put', key, value), delete: key => write('delete', key), list };
  }
  function createController(env, { getUserId = () => env.currentUserId || '', pending, kind='full' } = {}) {
    pending ||= createPendingStore(env,kind);
    const doc = env.document, OWNER = kind==='listening'?'listening-mock':'full-mock',apiBase=kind==='listening'?'/api/listening-mocks':'/api/full-mocks',mockLabel=kind==='listening'?'Listening Mock':'Full Mock';
    let cleanupPrep, host, owner = '', generation = 0, attempt = null, claim = null, stream = null, context = null, analyser = null,
      timer = null, poller = null, historyTimer = null, flushing = false, flushRequested = false, loadingState = false, advancing = false, capture = null,
      output = null, outputUrl = null, imageUrl = null, played = '', rendering = '', draft = [], sequence = -1,
      sample = null, sampleUrl = null, sampleRecorder = null, samplePlayback = null, sampleTimer = null, samplePlayed = false, sampleBusy = false, equipmentStarting = false, micDetected = false, equipmentReady = false, setupPaper = '',
      anchor = 0, anchorAt = 0, lastClock = 0, saveTimer = null, readingLevel = 0, preparingSegment = false, cued = '',
      report = null, reviewId = '', reportLoading = false, reportRequest = 0, assessmentRetrying = false, volume = 1;
    try { const saved = env.localStorage?.getItem('ipt-exam-volume'); if (saved != null && Number.isFinite(Number(saved))) volume = Math.max(0, Math.min(1, Number(saved))); } catch {}
    const volumeControl = () => '<label class="fm-volume">Volume <input type="range" id="fm-volume" min="0" max="1" step="0.05" value="' + volume + '" aria-label="Mock volume"></label>';
    const volatile = new Map(), segmentCounts = new Map(), catalogPapers = new Map();
    const reviewUrls = new Map(), reviewLoads = new Map(), imageFeedback = new Map();
    const uid = () => String(getUserId() || '').trim().toLowerCase();
    const valid = ticket => ticket === generation && uid() === owner;
    const monotonic = () => env.performance?.now?.() ?? Date.now();
    const serverNow = () => anchor + monotonic() - anchorAt;
    const prefix = () => owner + ':full-mock:';
    const random = () => env.crypto.randomUUID();
    function sessionToken() {
      try { return env.sessionStorage.getItem('pte_impersonate_token') || env.sessionStorage.getItem('pte_session_token') || env.localStorage.getItem('pte_session_token') || ''; } catch { return ''; }
    }
    function notice(message, error = false) { const node = doc.getElementById('fm-notice'); if (node) { node.textContent = message + ([...volatile.keys()].some(key => key.startsWith(prefix())) && !message.includes('Keep this tab open') ? ' Keep this tab open until responses upload; device storage is unavailable.' : ''); node.setAttribute('role', error ? 'alert' : 'status'); } }
    async function queuePut(key, value) {
      try { await pending.put(key, value); if ((volatile.get(key)?.value.sequence ?? -1) <= (value.sequence ?? -1)) volatile.delete(key); }
      catch (error) {
        volatile.set(key, { key, value });
        if (key.startsWith(prefix()) && owner === uid()) { notice('Device storage is full or unavailable. Keep this tab open while responses upload.', true); logEvent('local-storage-failure'); }
      }
    }
    async function queueList(key) {
      let records = [];
      try { records = await pending.list(key); } catch { notice('Device storage is unavailable. Keep this tab open while responses upload.', true); }
      return [...new Map([...records, ...[...volatile.values()].filter(row => row.key.startsWith(key))].map(row => [row.key, row])).values()];
    }
    async function queueDelete(key) { volatile.delete(key); await pending.delete(key); }
    async function api(route, body, options = {}) {
      if (uid() !== owner) throw Error('Your account changed.');
      const expectedOwner = owner;
      const headers = { 'x-session-token': sessionToken(), ...(claim ? { 'x-full-mock-control': claim.controlToken } : {}), ...options.headers };
      if (body !== undefined) headers['Content-Type'] = options.raw ? options.mime : 'application/json';
      let reply;
      try { reply = await env.fetch(apiBase + route, { method: options.method || (body === undefined ? 'GET' : 'POST'), headers,
        body: body === undefined ? undefined : options.raw ? body : JSON.stringify(body), cache: 'no-store', signal: env.AbortSignal?.timeout?.(options.timeout ?? 20000) }); }
      catch { throw Object.assign(Error(attempt?.status === 'submitted' ? 'Connection interrupted. Your submitted answers are saved. Retry when connected.' : 'Connection interrupted. Responses on this device will retry when connected; the exam clock continues.'), { network: true }); }
      let data;
      try { data = await reply.json(); }
      catch (error) { if (reply.ok) throw error; }
      if (uid() !== expectedOwner || owner !== expectedOwner) throw Error('Your account changed.');
      if (!reply.ok) throw Object.assign(Error(data?.error || 'This action could not finish.'), { status: reply.status });
      return data;
    }
    async function earlierListeningAttempts() {
      if (kind !== 'listening') return [];
      try {
        const rows = await api('/legacy-attempts');
        return Array.isArray(rows) ? rows.filter(row => row?.id) : null;
      } catch (error) {
        if ([401,403].includes(error.status)) throw error;
        return null;
      }
    }
    function accept(value) {
      if (!value?.id || attempt && (value.id !== attempt.id || value.index < attempt.index)) return;
      // A slow heartbeat must not rewind the displayed clock when its response
      // arrives after newer local ticks or another request's acknowledgement.
      if (!lastClock || value.serverNow > lastClock) { anchor = Math.max(value.serverNow, lastClock ? serverNow() : value.serverNow); anchorAt = monotonic(); lastClock = value.serverNow; }
      const changed = attempt?.current?.token !== value.current?.token || attempt?.status !== value.status || !!attempt?.pause !== !!value.pause;
      attempt = value;
      if (changed) render();
    }
    function desktopLayout(task) {
      if (!task && !attempt?.current) return '';
      const progress = Math.min(100, Math.max(0, (attempt?.index || 0) * 100 / (attempt?.scoredQuestionCount || 1)));
      return (task ? ' data-mock-layout="' + esc(task) + '"' : '') + ' style="--mock-progress:' + progress + '%"';
    }
    function shell(html, task) {
      host.innerHTML = '<div class="fm-shell"' + desktopLayout(task) + '>' + html + '</div>'; host.onclick = click; host.oninput = input; host.onchange = input;
      host.ondragstart = dragStart; host.ondragover = event => event.preventDefault(); host.ondrop = drop;
      const detail = host.querySelector('#fm-review-detail');
      if (detail) env.SpeakingSample?.bindReplay?.(detail, {resolveAudio:resolveReviewAudio});
    }
    async function open(options = {}) {
      reset(); owner = uid(); if (!owner) return;
      host = doc.getElementById('fullMockPane'); const ticket = ++generation;
      shell('<p role="status">Loading '+mockLabel+'…</p>');
      try {
        const [catalog, history, earlierAttempts] = await Promise.all([api('/catalog'), api('/attempts'), earlierListeningAttempts()]); if (!valid(ticket)) return;
        const legacy = earlierAttempts || [];
        (catalog.papers || []).forEach(paper => catalogPapers.set(paper.id, { ...paper, preparation: paperPreparation(paper) }));
        if (options.attemptId) {
          if (history.some(row => row.id === options.attemptId && row.status === 'submitted')) { await resume(options.attemptId, 'submitted'); return; }
          shell('<h1>Continue your mock</h1><p>Your saved timer continues while you reconnect.</p><button class="portal-button primary" data-fm="resume" data-id="' + esc(options.attemptId) + '">Continue</button><p id="fm-notice" role="status"></p>'); return;
        }
        if(options.paperId){if(!catalogPapers.has(options.paperId))throw Error('This paper is unavailable.');setup(options.paperId);return;}
        const listening=kind==='listening';
        const earlier=legacy.length?'<h2>Earlier Listening attempts</h2><p>These saved attempts retain their original questions and results.</p>'+legacy.map(row=>'<article class="fm-card"><h3>'+esc(row.title)+'</h3><p>'+esc(row.questionCount)+' questions · '+esc(row.status==='active'?'In progress':row.score90==null?'Assessing':row.score90+' /90')+'</p><button type="button" class="portal-button" data-fm="legacy" data-id="'+esc(row.id)+'">'+(row.status==='active'?'Continue':'Open saved result')+'</button></article>').join(''):'';
        shell('<header class="fm-hub-header"><span class="fm-eyebrow">IPT BRISBANE · '+(listening?'LISTENING':'FULL MOCK')+'</span><h1>'+(listening?(options.historyOnly?'Listening mock attempts':'Listening Mock Tests'):'Full Mock Tests')+'</h1><p>'+(listening?'Speaking tasks that contribute to Listening, followed by the Listening section.':'A continuous test covering Speaking, Writing, Reading and Listening.')+'</p></header>'
          + (options.historyOnly?'':catalog.available ? catalog.papers.map(paper => '<article class="fm-card"><span class="fm-badge">'+(listening?'Listening':'Full Mock')+'</span><h2>' + esc(paper.title) + '</h2><p>'+esc(paper.questionCount)+' scored questions · '+esc(paper.taskTypeCount)+' task types'+(listening?' · about '+esc(paper.minutes)+' minutes':' · unscored introduction')+'</p><p>Use headphones and a working microphone. Audio plays once, answers save as you work, and you cannot return to earlier questions.</p><button type="button" class="portal-button primary" data-fm="setup" data-paper="' + esc(paper.id) + '">Check equipment</button></article>').join('') : '<p>Mocks are being prepared. Your saved attempts remain available.</p>')
          + '<h2>Saved attempts</h2><div id="fm-history">' + reports.history(history,{module:kind}) + '</div>' + earlier+'<p id="fm-notice" role="status"></p>');
        if (listening) {
          if (!earlierAttempts) notice('Earlier Listening attempts could not be loaded. Reopen this page to retry.', true);
          const list = host.querySelector('#fm-history');
          const current = () => valid(ticket) && list && host.contains(list);
          const queue = history.filter(row => row.status === 'submitted' && (!row.ready || row.provisional));
          let previous = reports.history(history,{module:kind});
          async function refresh() {
            if (!current()) return;
            const row = queue.shift();
            try {
              const update = await api('/attempts/' + encodeURIComponent(row.id) + '/summary');
              if (!current()) return;
              if (update?.id === row.id && update.status === 'submitted') {
                Object.assign(row, {provisional:false}, update);
                const html = reports.history(history,{module:kind});
                if (html !== previous) { list.innerHTML = html; previous = html; }
              }
            } catch (error) {
              if (!current() || [401,403].includes(error.status)) return;
              if (error.status === 404) return schedule();
            }
            if (!row.ready || row.provisional) queue.push(row);
            schedule();
          }
          function schedule() {
            if (!queue.length) return;
            const held = queue.every(row => ['needs-attention','awaiting-instructor','version-mismatch'].includes(row.assessmentStatus));
            historyTimer = env.setTimeout(refresh, held ? 60000 : Math.max(5000, 30000 / queue.length));
          }
          if (queue.length) historyTimer = env.setTimeout(refresh, 5000);
        }
      } catch (error) { if (valid(ticket)) { shell('<h1>'+mockLabel+'</h1><p id="fm-notice" role="alert"></p><button class="portal-button" data-fm="reload">Retry</button>'); notice(error.message, true); } }
    }
    async function microphone() {
      if (stream?.getAudioTracks().some(track => track.readyState !== 'ended')) return;
      stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); stream = null;
      const ticket = generation;
      if (!env.MediaRecorder || !env.navigator?.mediaDevices?.getUserMedia) throw Error('Use a browser with microphone recording support over a secure connection.');
      const obtained = await env.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
      if (!valid(ticket)) { obtained.getTracks().forEach(track => track.stop()); throw Error('Your account changed.'); }
      stream = obtained;
      const Context = env.AudioContext || env.webkitAudioContext;
      if (Context) { context ||= new Context(); await context.resume(); analyser = context.createAnalyser(); analyser.fftSize = 512; context.createMediaStreamSource(stream).connect(analyser); }
      stream.getAudioTracks().forEach(track => { track.onended = () => {
        if (!attempt) {
          clearSample(); equipmentControls();
          notice('Microphone disconnected. Reconnect it and record a new sample.', true);
          return;
        }
        logEvent('microphone-interrupted'); stopCapture(); notice('Microphone interrupted. Reconnect your microphone; the exam clock continues.', true); const button = doc.getElementById('fm-mic-resume'); if (button) button.hidden = false; }; });
    }
    function mime() { return ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find(type => env.MediaRecorder.isTypeSupported?.(type)) || ''; }
    function recorder() { const type = mime(); return new env.MediaRecorder(stream, type ? { mimeType: type } : undefined); }
    function meter() {
      if (!analyser) return 0;
      const values = new Uint8Array(analyser.fftSize); analyser.getByteTimeDomainData(values);
      const wave = sampleRecorder && doc.getElementById('fm-wave')?.getContext?.('2d');
      if (wave) {
        wave.clearRect(0, 0, 520, 46);
        wave.lineWidth = 2; wave.strokeStyle = '#006b63'; wave.beginPath();
        values.forEach((level, index) => wave.lineTo(index * 520 / values.length, 23 + (level - 128) * 0.35));
        wave.stroke();
      }
      const rms = Math.sqrt(values.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / values.length);
      readingLevel = Math.min(1, rms * 5); if (sampleRecorder?.state === 'recording' && rms > 0.012) micDetected = true; return rms;
    }
    function clearSample() {
      const active = sampleRecorder; sampleRecorder = null; env.clearTimeout(sampleTimer); sampleTimer = null;
      if (active?.state === 'recording') active.stop();
      if (samplePlayback) { samplePlayback.onplay = samplePlayback.onended = samplePlayback.onerror = null; samplePlayback.pause?.(); samplePlayback = null; }
      if (sampleUrl) env.URL.revokeObjectURL(sampleUrl);
      sampleUrl = null; sample = null; samplePlayed = false; sampleBusy = false; equipmentReady = false;
    }
    function verified() {
      return !sampleBusy && samplePlayed && equipmentReady && !!sample?.size && micDetected &&
        !!doc.getElementById('fm-heard')?.checked && !!stream?.getAudioTracks().some(track => track.readyState !== 'ended');
    }
    function equipmentControls() {
      const confirmation = doc.getElementById('fm-heard'), record = doc.getElementById('fm-sample-button');
      if (confirmation) confirmation.disabled = !samplePlayed || sampleBusy || equipmentStarting;
      if (record) record.disabled = sampleBusy || equipmentStarting;
      const stop = doc.getElementById('fm-stop-sample');
      if (stop) stop.hidden = sampleRecorder?.state !== 'recording';
    }
    function leavePrep() {
      cleanupPrep?.(); cleanupPrep = null;
    }
    function setup(paperId) {
      clearSample(); setupPaper = paperId; micDetected = false; readingLevel = 0;
      const paper = catalogPapers.get(paperId);
      if (!paper?.preparation || !env.IPTPrep?.mount) {
        shell('<p role="alert">Reload the portal to load the preparation screens for this paper.</p>');
        return;
      }
      host.innerHTML = '<div class="fm-prep-host"></div>';
      const micElement = doc.createElement('div');
      micElement.innerHTML = '<p>Play the sample to the end. It stays on this device.</p>'
        + '<canvas id="fm-wave" width="520" height="46" aria-label="Microphone waveform"></canvas>'
        + '<label class="fm-meter">Microphone level<meter id="fm-level" min="0" max="1" value="0"></meter></label>' + volumeControl()
        + '<button type="button" class="portal-button" data-fm="sample" id="fm-sample-button">Record a 10-second sample</button>'
        + '<button type="button" class="portal-button" data-fm="stop-sample" id="fm-stop-sample" hidden>Stop recording</button>'
        + '<div id="fm-sample"></div><label class="fm-check"><input id="fm-heard" type="checkbox" disabled> I can hear my recorded voice clearly.</label><p id="fm-notice" role="status"></p>';
      cleanupPrep = env.IPTPrep.mount(host.firstChild, {
        title: paper.title, sections: paper.preparation.sections, intro: paper.preparation.intro,
        mic: true, micElement, isVerified: verified, isBusy: () => sampleBusy || equipmentStarting, onStart: begin,
        timing: (kind === 'listening' ? 'Speaking tasks have individual timers.' : 'Speaking and writing have individual timers. Reading shares one clock.') +
          ' Summarise Spoken Text includes playback. Remaining listening questions share a clock.',
        controls: 'Use the fullscreen control to expand the test. Select Pause mock when available to save your place.',
        onCancel: () => { if (!equipmentStarting) return open(); }
      });
      env.clearInterval(timer);
      timer = env.setInterval(() => {
        meter(); const node = doc.getElementById('fm-level'); if (node) node.value = readingLevel;
      }, 100);
    }
    async function sampleAudio() {
      if (sampleBusy || equipmentStarting) return;
      const button = doc.getElementById('fm-sample-button');
      clearSample(); sampleBusy = true; micDetected = false; readingLevel = 0;
      const confirmation = doc.getElementById('fm-heard'); if (confirmation) confirmation.checked = false;
      doc.getElementById('fm-sample').replaceChildren(); equipmentControls();
      const ticket = generation;
      try {
        await pending.put(prefix() + 'storage-check', { kind: 'check' }); await pending.delete(prefix() + 'storage-check');
        await microphone(); if (!valid(ticket)) return; const chunks = [], active = recorder(); sampleRecorder = active;
        active.ondataavailable = value => { if (value.data.size) chunks.push(value.data); };
        active.onstop = () => {
          if (!valid(ticket) || sampleRecorder !== active) return;
          sampleRecorder = null; sampleBusy = false;
          sample = new env.Blob(chunks, { type: active.mimeType || mime() });
          if (sample.size) {
            sampleUrl = env.URL.createObjectURL(sample);
            const node = doc.getElementById('fm-sample'); if (node) node.innerHTML = '<audio controls src="' + sampleUrl + '" aria-label="Your microphone sample"></audio>';
            const playback = samplePlayback = node?.querySelector('audio'); if (playback) playback.volume = volume;
            if (playback) {
              const current = () => valid(ticket) && samplePlayback === playback;
              playback.onplay = () => { if (!current()) return; samplePlayed = false; equipmentReady = false; confirmation.checked = false; equipmentControls(); notice('Playing your sample…'); };
              playback.onended = () => { if (!current()) return; samplePlayed = true; equipmentControls(); notice(micDetected ? 'If you heard your voice clearly, confirm below to begin.' : 'No clear sound detected. Check your microphone and record again.', !micDetected); };
              playback.onerror = () => { if (!current()) return; samplePlayed = false; equipmentReady = false; confirmation.checked = false; equipmentControls(); notice('The sample could not play. Check your headset and record another sample.', true); };
            }
          }
          equipmentControls(); notice(sample.size && micDetected ? 'Sample recorded. Play it and confirm the sound.' : 'No clear sound detected. Check your microphone and record again.', !sample.size || !micDetected);
        };
        active.onerror = () => { if (!valid(ticket) || sampleRecorder !== active) return; clearSample(); equipmentControls(); notice('The sample could not be recorded. Check your microphone and try again.', true); };
        active.start(300); equipmentControls(); sampleTimer = env.setTimeout(() => { if (active.state === 'recording') active.stop(); }, 10000); notice('Speak clearly for 10 seconds…');
      } catch (error) { if (valid(ticket) && doc.getElementById('fm-sample-button') === button) { clearSample(); equipmentControls(); notice(error.message || 'Microphone access was not granted.', true); } }
    }
    async function unlockAudio() {
      output ||= new env.Audio(); output.volume = volume; output.preload = 'auto';
      const bytes = new Uint8Array(524), view = new DataView(bytes.buffer);
      for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) [...value].forEach((letter, index) => { bytes[offset + index] = letter.charCodeAt(0); });
      view.setUint32(4, 516, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, 480, true);
      const url = env.URL.createObjectURL(new env.Blob([bytes], { type: 'audio/wav' })); output.src = url;
      try { await output.play(); output.pause(); } finally { env.URL.revokeObjectURL(url); }
      if (context?.state === 'suspended') await context.resume();
    }
    async function establishClaim() {
      const key = prefix() + attempt.id + ':control'; let previous;
      try { previous = JSON.parse(env.sessionStorage.getItem(key) || 'null'); } catch {}
      claim = { pageId: random(), controlToken: random(), recoveryToken: random(), previousRecoveryToken: previous?.recoveryToken };
      // Retain the recovery secret even if the server's acknowledgement is lost.
      env.sessionStorage.setItem(key, JSON.stringify(claim));
      try { const value = await api('/attempts/' + attempt.id + '/claim', claim); accept(value); }
      catch (error) { if (error.status === 409) { if (previous) env.sessionStorage.setItem(key, JSON.stringify(previous)); else env.sessionStorage.removeItem(key); } throw error; }
    }
    async function begin() {
      if (equipmentStarting || !verified()) return false;
      const ticket = generation;
      equipmentStarting = true; equipmentControls();
      try {
        if (!env.PortalExamMode?.prepare) throw Error('Reload the portal to start this mock in fullscreen.');
        const ready = await env.PortalExamMode.prepare(OWNER, host, { immediate:true });
        if (!ready || !valid(ticket)) return false;
        await unlockAudio(); if (!valid(ticket)) return false;
        if (!verified()) throw Error('Reconnect your microphone and repeat the sound check.');
        let id;
        const paperId = setupPaper, key = prefix() + 'starting:' + paperId;
        id = env.sessionStorage.getItem(key) || random(); env.sessionStorage.setItem(key, id);
        const value = await api('/attempts', { id, paperId, checks: { microphone: true, playback: true } });
        if (!valid(ticket)) return;
        if (value.paperId !== paperId) throw Error('The server returned a different mock. Your saved attempts are retained; return to Mock Tests and select your paper again.');
        env.sessionStorage.removeItem(key); attempt = value; await establishClaim(); if (valid(ticket)) { leavePrep(); clearSample(); startPlayer(); return true; }
      } catch (error) { if (valid(ticket)) { env.PortalExamMode?.set(OWNER, false, host); notice(error.message, true); } return false; }
      finally { if (valid(ticket)) { equipmentStarting = false; equipmentControls(); } }
    }
    async function resume(id, knownStatus = 'active') {
      const ticket = generation;
      // Unlock while the Continue click still has user activation. A submitted
      // report never requires browser audio or microphone support.
      const unlocking = knownStatus === 'submitted' ? null : unlockAudio().then(() => null, error => error);
      try {
        const value = await api('/attempts/' + id); if (!valid(ticket)) return; attempt = value;
        if (knownStatus !== 'submitted'&&!value.pause) {
          if (!env.PortalExamMode?.prepare) throw Error('Reload the portal to continue this mock in fullscreen.');
          const ready = await env.PortalExamMode.prepare(OWNER, host, { immediate:true });
          if (!ready || !valid(ticket)) return;
        }
        if(value.pause){render();return;}
        if (value.status === 'active') { if (unlocking) { const error = await unlocking; if (error) throw error; } else await unlockAudio(); if (!valid(ticket)) return; if (speech(value.question?.type)) await microphone(); if (!valid(ticket)) return; await establishClaim(); if (valid(ticket)) startPlayer(); }
        else { accept(value); render(); await flush(); await syncReport(); }
      } catch (error) { if (valid(ticket)) { env.PortalExamMode?.set(OWNER, false, host); notice(error.message, true); } }
    }
    function startPlayer() {
      if (attempt?.status !== 'active') { render(); return; }
      if(attempt.pause){render();return;}
      render(); env.PortalExamMode?.set(OWNER, true, host, {
        onEvent:event => logEvent(event.reason),
        onLock:() => { if (capture?.recorder) stopCapture(); output?.pause(); },
        onResume:() => { played = ''; tick(); }
      });
      env.clearInterval(timer); env.clearInterval(poller);
      timer = env.setInterval(tick, 100); poller = env.setInterval(() => { sync(); flush(); }, 1200); tick(); flush();
    }
    async function sync() {
      if (!attempt || loadingState || !claim) return; loadingState = true; const ticket = generation;
      try { const value = await api('/attempts/' + attempt.id + '/pulse', {}); if (valid(ticket)) { accept(value); if (value.status === 'submitted') render(); } }
      catch (error) {
        if (valid(ticket) && error.status === 409) {
          stopCapture(); stopPrompt(); env.clearInterval(timer); env.clearInterval(poller); claim = null; rendering = '';
          env.PortalExamMode?.set(OWNER, false, host);
          shell('<h1>This player connection was replaced</h1><p>The exam clock continues and saved responses are retained. Use the current tab, or reconnect here after its connection closes.</p><button class="portal-button" data-fm="resume" data-id="' + esc(attempt.id) + '">Reconnect</button><p id="fm-notice" role="alert"></p>');
        }
        if (valid(ticket)) notice(error.message, true);
      }
      finally { loadingState = false; }
    }
    function clearReviewMedia() {
      host?.querySelectorAll('#fm-review-detail audio').forEach(node => { node.pause?.(); node.removeAttribute('src'); node.load?.(); });
      for (const url of reviewUrls.values()) env.URL.revokeObjectURL(url);
      reviewUrls.clear(); reviewLoads.clear(); reportRequest++;
    }
    async function syncReport(force = false) {
      if (attempt?.status !== 'submitted' || reportLoading || !force && report?.ready && !report.provisional && !report.mediaPending) return;
      reportLoading = true; const ticket = generation, id = attempt.id;
      try {
        const next = await api('/attempts/' + id + '/report');
        if (!valid(ticket) || attempt?.id !== id || attempt.status !== 'submitted') return;
        if (!report) {
          report = next; reviewId = next.items.find(row => row.status !== 'assessed')?.id || next.items[0].id;
          shell(reports.page(report, reviewId));
        } else if (JSON.stringify(report) !== JSON.stringify(next)) {
          const previousItem = report.items.find(row => row.id === reviewId); report = next;
          doc.getElementById('fm-report-overview').innerHTML = reports.overview(report);
          doc.getElementById('fm-report-priorities').innerHTML = reports.priorities(report);
          const summaryOpen = doc.querySelector('.fm-task-summary')?.open;
          doc.getElementById('fm-report-breakdown').innerHTML = reports.breakdown(report);
          if (summaryOpen) doc.querySelector('.fm-task-summary').open = true;
          doc.getElementById('fm-review-navigation').innerHTML = reports.selector(report, reviewId);
          const currentItem = report.items.find(row => row.id === reviewId);
          if (JSON.stringify(previousItem) !== JSON.stringify(currentItem)) { clearReviewMedia(); doc.getElementById('fm-review-detail').innerHTML = reports.review(currentItem, imageFeedback.get(imageFeedbackKey(currentItem))); }
          const mediaStatus = doc.getElementById('fm-report-media-status');
          mediaStatus.hidden = !report.mediaPending;
          mediaStatus.textContent = report.mediaPending ? 'Saving ' + report.mediaPending + ' recording(s)… Keep this tab open.' : '';
          doc.querySelector('[data-fm="retry"]').hidden = !report.mediaPending;
          doc.querySelector('[data-fm="assessment-retry"]').hidden = !report.retryAvailable;
        }
      } catch (error) { if (valid(ticket)) notice(error.message, true); }
      finally { if (valid(ticket)) reportLoading = false; }
    }
    function selectReview(id) {
      const item = report?.items.find(row => row.id === id); if (!item) return;
      clearReviewMedia(); reviewId = item.id;
      doc.getElementById('fm-review-navigation').innerHTML = reports.selector(report, reviewId);
      doc.getElementById('fm-review-detail').innerHTML = reports.review(item, imageFeedback.get(imageFeedbackKey(item)));
      doc.getElementById('fm-review-title')?.focus?.({ preventScroll:true });
    }
    const imageFeedbackKey = item => JSON.stringify([attempt?.id, item?.id, item?.transcript]);
    function updateImageFeedback() {
      const panel = doc.getElementById('fm-image-feedback'), item = report?.items.find(row => row.id === reviewId);
      if (panel && item) panel.outerHTML = reports.imageFeedbackPanel(item, imageFeedback.get(imageFeedbackKey(item)));
    }
    async function requestImageFeedback() {
      const item = report?.items.find(row => row.id === reviewId);
      if (!item?.feedback.imageFeedbackAvailable) return;
      const id = attempt.id, ticket = generation, token = sessionToken(), key = imageFeedbackKey(item), saved = imageFeedback.get(key);
      if (saved?.pending || saved?.coaching) return;
      const current = () => valid(ticket) && attempt?.id === id && sessionToken() === token;
      imageFeedback.set(key, {pending:true}); updateImageFeedback();
      try {
        const {coaching} = await api('/attempts/' + encodeURIComponent(id) + '/review/' + encodeURIComponent(item.question.id) + '/image-feedback', {}, {timeout:100000});
        if (current()) imageFeedback.set(key, {coaching});
      } catch (error) { if (current()) imageFeedback.set(key, {error:error.message}); }
      if (current()) updateImageFeedback();
    }
    function resolveReviewAudio(playerId) {
      const item = report?.items.find(row => row.id === reviewId);
      const segment = item?.recordings[0];
      if (attempt?.status !== 'submitted' || owner !== uid() || !segment?.ready || segment.reviewRequired ||
          item.recordings.length !== 1 || segment.id !== item.replaySegment || playerId !== 'fm-review-recording-' + segment.id) return;
      const button = doc.getElementById(playerId)?.parentElement?.querySelector('[data-fm="review-media"][data-kind="recording"]');
      if (button) return loadReviewMedia(button);
    }
    async function loadReviewMedia(button) {
      const item = report?.items.find(row => row.id === reviewId); if (!item) return;
      const kind = button.dataset.kind, segment = button.dataset.segment, asset = button.dataset.asset;
      if (kind === 'recording' ? !item.recordings.some(row => row.id === segment && row.ready) : !['prompt','image'].includes(kind) || (kind === 'prompt' ? item.question.audio?.id : item.question.image?.id) !== asset) return;
      const ticket = generation, request = reportRequest, selected = reviewId, id = attempt.id, token = sessionToken();
      const current = () => valid(ticket) && request === reportRequest && selected === reviewId && attempt?.id === id && sessionToken() === token;
      const targetId = kind === 'recording' ? 'fm-review-recording-' + segment : 'fm-review-' + kind;
      const target = doc.getElementById(targetId); if (!target || !current()) return;
      if (reviewUrls.has(targetId)) return target.querySelector('audio,img');
      if (reviewLoads.has(targetId)) return reviewLoads.get(targetId);
      button.disabled = true;
      const load = (async () => {
        try {
          const route = apiBase+'/attempts/' + encodeURIComponent(id) + '/review/' + encodeURIComponent(item.question.id) + (kind === 'recording' ? '/recordings/' + encodeURIComponent(segment) : '/media/' + encodeURIComponent(asset));
          const reply = await env.fetch(route, { headers:{ 'x-session-token':token }, cache:'no-store', signal:env.AbortSignal?.timeout?.(20000) });
          if (!reply.ok) throw Error('Review media could not load. Retry when connected.');
          const blob = await reply.blob();
          if (!current()) return;
          const url = env.URL.createObjectURL(blob); reviewUrls.set(targetId, url);
          const node = doc.createElement(kind === 'image' ? 'img' : 'audio'); node.src = url;
          if (kind === 'image') { node.className = 'fm-image'; node.alt = 'Question visual'; }
          else { node.controls = true; node.preload = 'metadata'; node.setAttribute('aria-label', kind === 'recording' ? 'Your saved recording' : 'Question audio'); }
          target.replaceChildren(node); button.textContent = kind === 'image' ? 'Question image loaded' : 'Audio ready below';
          if (kind === 'recording') {
            const part = item.recordings.find(row => row.id === segment);
            const extension = {'audio/webm':'webm', 'audio/mp4':'mp4', 'audio/wav':'wav', 'audio/mpeg':'mp3', 'audio/ogg':'ogg'}[blob.type.split(';')[0]];
            const link = doc.createElement('a');
            link.className = 'portal-button';
            link.href = url;
            link.download = 'full-mock-q' + item.number + '-part' + part.number + (extension ? '.' + extension : '');
            link.textContent = 'Download original recording';
            target.appendChild(link);
          }
          if (kind === 'recording' && env.MockSpeechFeedback && !item.recordings.find(row => row.id === segment)?.reviewRequired) {
            const intonation = doc.createElement('p');
            intonation.setAttribute('role', 'status');
            intonation.textContent = 'Checking pitch variation…';
            target.appendChild(intonation);
            const voiceReview=item.recordings.length===1&&item.replaySegment===segment&&item.status==='assessed'&&!item.feedback?.gated?item.feedback?.criteria?.find(row=>row.key==='fluency')?.delivery?.voiceReview:null;
            if(env.SpeakingSample?.showPitch)void env.SpeakingSample.showPitch(env.MockSpeechFeedback,blob,intonation,{voiceReview,type:item.type});
            else void env.MockSpeechFeedback.show(blob, intonation);
          }
          return node;
        } catch (error) { if (current()) { button.disabled = false; notice(error.message, true); } }
      })();
      reviewLoads.set(targetId, load);
      try { return await load; }
      finally { if (reviewLoads.get(targetId) === load) reviewLoads.delete(targetId); }
    }
    async function retryAssessment(button) {
      if (assessmentRetrying || !report?.retryAvailable) return;
      assessmentRetrying = true; button.disabled = true; const ticket = generation;
      try { await api('/attempts/' + attempt.id + '/assessment', { retry:true }); if (valid(ticket)) { notice('Incomplete assessment requested. Saved successful stages are retained.'); await syncReport(true); } }
      catch (error) { if (valid(ticket)) notice(error.message, true); }
      finally { if (valid(ticket)) { assessmentRetrying = false; button.disabled = false; } }
    }
    function render() {
      if (!attempt) return;
      if (attempt.status === 'submitted') {
        stopCapture(); stopPrompt(); env.clearInterval(timer); env.clearInterval(poller); poller = env.setInterval(() => { flush(); syncReport(); }, 5000); env.PortalExamMode?.set(OWNER, false, host);
        stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); stream = null;
        if (!report) shell('<h1>Test submitted</h1><p role="status">Loading your saved report…</p><p>Keep this tab open until pending recordings finish uploading.</p><p id="fm-save-status" role="status"></p><p id="fm-notice" role="status"></p><button class="portal-button" data-fm="retry">Retry pending saves and report</button><button class="portal-button" data-fm="reload">Saved attempts</button>');
        syncReport(); return;
      }
      if(attempt.pause){stopCapture();stopPrompt();rendering='paused:'+attempt.pause.id;env.clearInterval(timer);env.clearInterval(poller);env.PortalExamMode?.set(OWNER,false,host);
        shell('<section class="fm-transition"><span class="fm-eyebrow">'+mockLabel.toUpperCase()+' PAUSED</span><h1>'+esc(attempt.title)+'</h1><p>Question '+(attempt.index||'Introduction')+' of '+attempt.scoredQuestionCount+'. Your remaining time, answer and recorded audio are saved.</p><p id="fm-save-status" role="status">Saving any final recording segment…</p><p id="fm-notice" role="status"></p><button type="button" class="portal-button primary" data-fm="unpause">Continue mock</button></section>');flush();return;}
      if (attempt.transition) {
        const part = attempt.transition, key = 'transition:' + part.id;
        if (rendering === key) return;
        stopCapture(); stopPrompt(); rendering = key;
        shell('<section class="fm-transition" aria-labelledby="fm-part-title"><span class="fm-eyebrow">PART ' + part.part + ' OF '+(part.partCount||3)+'</span><h1 id="fm-part-title">' + esc(part.title) + '</h1><p>Read the instructions before you begin.</p><ul>' + part.details.map(text => '<li>' + esc(text) + '</li>').join('') + '</ul><p>You cannot return to a completed question or an earlier part.</p><p>Timing begins when you select Begin section.</p>' + volumeControl() + '<p id="fm-notice" role="status"></p><button type="button" class="portal-button primary" data-fm="begin-section">Begin section →</button></section>', part.section === 'reading' ? null : 'section');
        return;
      }
      if (rendering === attempt.current.token) return;
      stopCapture(); stopPrompt(); rendering = attempt.current.token; played = ''; cued = ''; sequence = attempt.draftSequence; draft = structuredClone(attempt.draft || []);
      const q = attempt.question;
      const sectionName = ({ 'speaking-writing': kind === 'listening' ? 'Speaking' : 'Speaking & Writing', reading: 'Reading', listening: 'Listening' })[attempt.current.section] || mockLabel;
      shell((attempt.preview ? '<div class="fm-preview-tools"><button type="button" class="fm-text-button" data-fm="end">Finish test early</button></div>' : '') + '<header class="fm-exam-header"><img class="fm-brand" src="/assets/ipt-brisbane-logo.webp" alt="IPT Brisbane" width="52"><div class="fm-exam-title"><span class="fm-eyebrow">'+esc(attempt.title || mockLabel)+'</span><strong>' + esc(q.type === 'intro' ? 'Personal Introduction · Not scored' : q.name) + '</strong></div><div class="fm-exam-meta"><span class="fm-badge">'+esc(sectionName)+'</span><span>' + (attempt.index === 0 ? 'Introduction' : 'Question ' + attempt.index + ' of '+attempt.scoredQuestionCount) + '</span><span class="fm-timer"><small id="fm-clock-label">Time remaining</small><strong id="fm-time" aria-label="Time remaining"></strong></span>' + volumeControl() + '</div></header><main class="fm-exam-body"><p class="fm-instruction">' + esc(q.instruction) + '</p>'
        + (q.audio ? '<section class="fm-prompt"><span id="fm-audio-status" role="status">Audio will play automatically.</span><button type="button" class="portal-button" data-fm="audio" id="fm-audio-resume" hidden>Resume remaining audio</button></section>' : '')
        + '<div id="fm-question">' + renderQuestion(q, draft) + '</div>' + (speech(q.type) ? '<button class="portal-button" data-fm="mic" id="fm-mic-resume" hidden>Reconnect microphone</button>' : '') + '<p id="fm-save-status" class="fm-save-status" role="status">Responses save automatically.</p><p id="fm-notice" role="status"></p></main><footer class="fm-exam-footer"><div>' + (speech(q.type) ? '<button class="fm-text-button" data-fm="skip" hidden>Skip this item</button>' : '') + '</div><div><button type="button" class="portal-button" id="fm-pause" data-fm="pause">Pause mock</button> <button class="portal-button primary" id="fm-next" data-fm="next">' + (attempt.index === attempt.scoredQuestionCount ? 'Submit test' : 'Next') + ' →</button></div></footer>', ['dropdown','mcma','reorder','wordbank','mcsa'].includes(q.type) ? null : q.type);
      recoverDraft(rendering).catch(error => notice(error.message, true)); loadMedia(rendering); if (speech(q.type)) prepareSegment(rendering);
      doc.getElementById('fm-question')?.querySelector('textarea,input,select,button')?.focus({ preventScroll: true });
      host.scrollTop = 0; env.scrollTo?.({ top:0, left:0, behavior:'auto' });
    }
    async function recoverDraft(token) {
      const records = await queueList(prefix() + attempt.id + ':draft:');
      const saved = records.find(row => row.value.itemToken === token)?.value;
      if (saved && saved.sequence > sequence && rendering === token) { draft = saved.answer; sequence = saved.sequence; doc.getElementById('fm-question').innerHTML = renderQuestion(attempt.question, draft); }
    }
    function stopPrompt() { doc.getElementById('fm-image-dialog')?.close?.(); if (output) { output.pause(); output.removeAttribute?.('src'); output.load?.(); } if (outputUrl) env.URL.revokeObjectURL(outputUrl); outputUrl = null; if (imageUrl) env.URL.revokeObjectURL(imageUrl); imageUrl = null; }
    async function mediaBlob(asset, token) {
      const reply = await env.fetch(apiBase+'/attempts/' + attempt.id + '/media/' + asset, { headers: { 'x-session-token': sessionToken() }, cache: 'no-store' });
      if (!reply.ok) throw Error('Question media could not load. Your clock continues; the interruption is recorded for review.');
      const blob = await reply.blob(); if (rendering !== token) return null; return blob;
    }
    async function loadMedia(token) {
      try {
        const q = attempt.question;
        if (q.image) { const blob = await mediaBlob(q.image.id, token); if (blob) { imageUrl = env.URL.createObjectURL(blob); doc.getElementById('fm-image').src = imageUrl; } }
        if (q.audio && serverNow() < attempt.current.promptEndsAt) {
          const blob = await mediaBlob(q.audio.id, token); if (blob) { output ||= new env.Audio(); output.volume = volume; outputUrl = env.URL.createObjectURL(blob); output.src = outputUrl; output.preload = 'auto'; output.onended = () => { if (rendering === token) { played = token; updateAudioStatus('Audio completed.'); } }; output.onerror = () => audioFailure(); }
        }
      } catch (error) { if (rendering === token) { logEvent('media-failure'); notice(error.message, true); } }
    }
    function updateAudioStatus(message) { const node = doc.getElementById('fm-audio-status'); if (node) node.textContent = message; }
    function audioFailure() { logEvent('media-failure'); updateAudioStatus('Audio interrupted.'); const node = doc.getElementById('fm-audio-resume'); if (node) node.hidden = false; }
    async function playPrompt() {
      if (!attempt?.question.audio || !outputUrl || !output || played === rendering || env.PortalExamMode?.isLocked?.(OWNER)) return;
      const token = rendering, audio = output, url = outputUrl;
      if (serverNow() >= attempt.current.promptEndsAt) { played = rendering; updateAudioStatus('Audio completed.'); return; }
      played = rendering;
      try {
        if (audio.readyState < 1) await new Promise((resolve, reject) => { const timeout = env.setTimeout(() => reject(Error('Audio load timed out.')), 10000); audio.onloadedmetadata = () => { env.clearTimeout(timeout); resolve(); }; audio.onerror = () => { env.clearTimeout(timeout); reject(Error('Audio interrupted.')); }; });
        if (rendering !== token || outputUrl !== url || !attempt?.current || env.PortalExamMode?.isLocked?.(OWNER)) return;
        if (serverNow() >= attempt.current.promptEndsAt) { updateAudioStatus('Audio completed.'); return; }
        audio.currentTime = attempt.resumedAudio?.index===attempt.index?Math.max(0,attempt.resumedAudio.positionSeconds+(serverNow()-attempt.resumedAudio.at)/1000):Math.max(0, (serverNow() - attempt.current.promptAt) / 1000); await audio.play();
        if (rendering === token) { updateAudioStatus('Playing — listen once.'); doc.getElementById('fm-audio-resume').hidden = true; }
      } catch { if (rendering === token) { played = token; audioFailure(); } }
    }
    function reconnectRequired() {
      const reconnect = doc.getElementById('fm-mic-resume');
      if (!reconnect) return false;
      if (!stream?.getAudioTracks().some(track => track.readyState !== 'ended')) reconnect.hidden = false;
      return !reconnect.hidden;
    }
    async function prepareSegment(token) {
      if (advancing || preparingSegment || capture || reconnectRequired() || !stream || attempt?.status !== 'active' || attempt.current?.token !== token || env.PortalExamMode?.isLocked?.(OWNER)) return;
      preparingSegment = true;
      try {
        const used = attempt.recordingSegments?.length || segmentCounts.get(token);
        const permit = used ? { id: random(), token: random() } : attempt.recordingPermit;
        const preparedRecorder = recorder(), selectedMime = (preparedRecorder.mimeType || mime() || 'audio/webm').split(';')[0];
        const value = { kind: 'segment', id: attempt.id, itemToken: token, segmentId: permit.id, segmentToken: permit.token, mime: selectedMime, count: 0 };
        const ownerPrefix = prefix(), ticket = generation, key = ownerPrefix + value.id + ':segment:' + value.segmentId;
        await queuePut(key, value); segmentCounts.set(token, (segmentCounts.get(token) || 0) + 1);
        if (advancing || rendering !== token || !valid(ticket) || reconnectRequired()) { await finishCapture(value, ownerPrefix); return; }
        capture = { ...value, key, ownerPrefix, ticket, preparedRecorder, recorder: null, persisted: [], lastSoundAt: null, stopped: false };
        flush();
      } catch (error) { notice(error.message, true); logEvent('local-storage-failure'); }
      finally { preparingSegment = false; }
    }
    function record() {
      if (advancing || !capture || capture.recorder || capture.stopped || !stream || env.PortalExamMode?.isLocked?.(OWNER)) return;
      const current = capture, media = current.preparedRecorder || recorder(); current.recorder = media; current.lastSoundAt = serverNow();
      media.ondataavailable = event => {
        if (!event.data.size) return;
        for (let offset = 0; offset < event.data.size; offset += 256 * 1024) {
          const index = current.count++, blob = event.data.slice(offset, offset + 256 * 1024, current.mime);
          const key = current.ownerPrefix + current.id + ':chunk:' + current.segmentId + ':' + String(index).padStart(4, '0');
          current.persisted.push(queuePut(key, { kind: 'chunk', id: current.id, itemToken: current.itemToken, segmentId: current.segmentId, segmentToken: current.segmentToken, mime: current.mime, sequence: index, blob }));
        }
        flush();
      };
      media.onstop = async () => {
        try { await Promise.all(current.persisted); await finishCapture(current, current.ownerPrefix); }
        catch (error) { if (valid(current.ticket)) { notice(error.message, true); logEvent('local-storage-failure'); } }
      };
      media.onerror = () => { if (valid(current.ticket) && capture === current) { logEvent('microphone-interrupted'); stopCapture(); notice('Recording interrupted. Saved audio will retry; reconnect to continue.', true); const button = doc.getElementById('fm-mic-resume'); if (button) button.hidden = false; } };
      // Batch a few seconds per upload so slow database round trips cannot
      // build a backlog faster than the microphone produces audio.
      media.start(5000);
    }
    function beep() { try { if (!context) return; const tone = context.createOscillator(), gain = context.createGain(); tone.frequency.value = 1000; gain.gain.value = 0.07 * volume; tone.connect(gain); gain.connect(context.destination); tone.start(); tone.stop(context.currentTime + 0.12); } catch {} }
    async function finishCapture(current, ownerPrefix) {
      await queuePut(ownerPrefix + current.id + ':finish:' + current.segmentId, { kind: 'finish', id: current.id, itemToken: current.itemToken, segmentId: current.segmentId, segmentToken: current.segmentToken, chunks: current.count }); await flush();
    }
    function stopCapture() { if (!capture) return; capture.stopped = true; if (capture.recorder?.state === 'recording') capture.recorder.stop(); else if (!capture.recorder) finishCapture(capture, capture.ownerPrefix).catch(() => {}); capture = null; }
    async function pauseMock(){
      if(capture?.recorder?.state==='recording'||(attempt?.current&&speech(attempt.question.type)&&serverNow()>=attempt.current.responseAt))return;
      if(advancing||attempt?.status!=='active'||attempt.pause)return;
      advancing=true;const ticket=generation,id=attempt.id,audioPositionSeconds=output&&!output.paused?output.currentTime:null;
      output?.pause();
      try{const body={...(audioPositionSeconds!=null?{audioPositionSeconds}:{})};
        if(attempt.current&&!speech(attempt.question.type)){body.draft=structuredClone(draft);body.sequence=++sequence;}
        const value=await api('/attempts/'+id+'/pause',body);if(!valid(ticket))return;accept(value);stopCapture();void flush();
      }catch(error){if(valid(ticket)){notice(error.message,true);played='';tick();}}
      finally{advancing=false;}
    }
    async function unpauseMock(){
      if(advancing||!attempt?.pause)return;advancing=true;const ticket=generation,id=attempt.id,pauseId=attempt.pause.id;
      try{if(!env.PortalExamMode?.prepare)throw Error('Reload the portal to continue this mock in fullscreen.');
        const ready=await env.PortalExamMode.prepare(OWNER,host,{immediate:true});if(!ready||!valid(ticket))return;
        await unlockAudio();if(!valid(ticket))return;
        // A paused speaking item must stay paused during the permission prompt.
        if(speech(attempt.question?.type)) await microphone();
        if(!valid(ticket))return;
        await establishClaim();if(!valid(ticket))return;
        const value=await api('/attempts/'+id+'/resume',{pauseId});if(!valid(ticket))return;accept(value);
        if(valid(ticket))startPlayer();
      }catch(error){
        if(valid(ticket)){
          env.PortalExamMode?.set(OWNER,false,host);
          notice(error.message,true);
        }
      }
      finally{advancing=false;}
    }
    function tick() {
      if (!attempt || attempt.status !== 'active' || attempt.pause || attempt.transition || !attempt.current) return;
      const now = serverNow(), current = attempt.current, q = attempt.question;
      const phase = now < (current.promptAt ?? 0) ? 'instructions' : q.audio && now < current.promptEndsAt ? 'listening' : now < current.responseAt ? 'preparing' : speech(q.type) ? 'recording' : 'answering';
      const pauseButton=doc.getElementById('fm-pause');
      if(pauseButton){
        pauseButton.disabled=phase==='recording';
        pauseButton.title=pauseButton.disabled?'Finish your recording before pausing.':'';
      }
      const preparationEndsAt = current.responseAt - (q.startCueMs || 0);
      const clockLabel = doc.getElementById('fm-clock-label'); if (clockLabel) clockLabel.textContent = phase === 'preparing' ? 'Preparation' : current.section === 'reading' ? 'Reading section' : current.section === 'listening' && q.type !== 'sst' ? 'Listening section' : speech(q.type) ? (phase === 'recording' ? 'Recording' : 'Time remaining') : 'This question';
      const time = doc.getElementById('fm-time'); if (time) time.textContent = clock(phase === 'preparing' ? preparationEndsAt - now : current.endsAt - now);
      meter(); const level = doc.getElementById('fm-level'); if (level) level.value = readingLevel;
      const status = phase === 'instructions' ? 'Audio begins in ' + clock(current.promptAt - now) : phase === 'preparing' ? now < preparationEndsAt ? 'Preparation time: ' + clock(preparationEndsAt - now) : 'Get ready' : { listening: 'Listening', recording: 'Recording' }[phase] || phase;
      const label = doc.getElementById('fm-record-status'); if (label) {
        // During the audio lead-in, the player already announces this countdown.
        label.hidden = !!q.audio && phase === 'instructions';
        const text = reconnectRequired() ? 'Reconnect your microphone' : status;
        if (label.textContent !== text) label.textContent = text;
      }
      if (q.audio && phase === 'instructions') updateAudioStatus(status);
      if (env.PortalExamMode?.isLocked?.(OWNER)) {
        if (capture?.recorder) stopCapture(); output?.pause(); if (now >= current.endsAt) sync(); return;
      }
      if (q.audio && now >= current.promptAt && now < current.promptEndsAt && outputUrl && played !== rendering) playPrompt();
      if (!advancing && speech(q.type) && !capture && now < current.endsAt) prepareSegment(rendering);
      if (q.startCueMs && cued !== rendering && now >= current.responseAt - q.startCueMs && now < current.responseAt) { cued = rendering; beep(); }
      if (!advancing && speech(q.type) && phase === 'recording' && now < current.endsAt) {
        record();
        if (capture?.recorder?.state === 'recording') {
          if (readingLevel > 0.06) capture.lastSoundAt = now;
          if (q.silenceTimeoutSeconds && now - capture.lastSoundAt > q.silenceTimeoutSeconds * 1000) advance(false, true);
        }
      }
      const next = doc.getElementById('fm-next'); if (next) next.disabled = advancing || speech(q.type) && now < current.responseAt;
      const skip = host.querySelector('[data-fm="skip"]'); if (skip) skip.hidden = now >= current.responseAt ||
        ![doc.getElementById('fm-audio-resume'), doc.getElementById('fm-mic-resume')].some(button => button && !button.hidden);
      if (now >= current.endsAt) { stopCapture(); sync(); }
    }
    async function persistDraft() {
      if (!attempt?.current) return;
      const value = { kind: 'draft', id: attempt.id, itemToken: rendering, answer: structuredClone(draft), sequence: ++sequence };
      await queuePut(prefix() + value.id + ':draft:' + value.itemToken, value);
      const label = doc.getElementById('fm-save-status'); if (label) label.textContent = volatile.has(prefix() + value.id + ':draft:' + value.itemToken) ? 'Waiting to upload · keep this tab open.' : 'Saved on this device · uploading…';
      env.clearTimeout(saveTimer); saveTimer = env.setTimeout(flush, 350);
      return value;
    }
    async function flush() {
      if (!owner || uid() !== owner) return;
      if (flushing) { flushRequested = true; return; }
      flushing = true;
      flushRequested = false;
      const expectedOwner = owner; let saved = false;
      try {
        const records = await queueList(prefix());
        const rank = { segment: 0, chunk: 1, draft: 2, finish: 3 };
        records.sort((a, b) => rank[a.value.kind] - rank[b.value.kind] || a.key.localeCompare(b.key));
        let failed = false;
        for (const row of records) {
          if (uid() !== expectedOwner || owner !== expectedOwner) break;
          const value = row.value, base = '/attempts/' + value.id;
          try {
          if (value.kind === 'segment') await api(base + '/segments', value);
          else if (value.kind === 'chunk') await api(base + '/segments/' + value.segmentId + '/' + value.sequence, value.blob, { method: 'PUT', raw: true, mime: value.mime, headers: { 'x-full-mock-item': value.itemToken, 'x-full-mock-segment': value.segmentToken } });
          else if (value.kind === 'finish') await api(base + '/segments/' + value.segmentId + '/finish', value);
          else if (value.kind === 'draft') {
            try { await api(base + '/draft', value); }
            catch (error) { if (error.status !== 409) throw error; await api(base + '/recover', value); }
          } else continue;
          saved = true;
          const current = (await queueList(row.key)).find(entry => entry.key === row.key);
          if (current && current.value.sequence === value.sequence && current.value.chunks === value.chunks) await queueDelete(row.key);
          } catch (error) { failed = true; notice(error.message, true); if (!error.status || [401, 429, 503].includes(error.status)) break; }
        }
        const label = doc.getElementById('fm-save-status'); if (label) label.textContent = failed ? 'Some responses are still pending. Keep this tab open to retry.' : (await queueList(prefix())).length ? 'Responses are uploading…' : 'All pending responses saved.';
      } catch (error) { notice(error.message, true); }
      finally {
        flushing = false;
        if (saved && owner === expectedOwner && attempt?.status === 'submitted') syncReport(true);
        // A final recorder event can queue work after Pause stops the upload timer.
        if (flushRequested) void flush();
      }
    }
    async function commitDraft(acceptDisplayedOrder = false) {
      if (!attempt?.current || speech(attempt.question.type)) return;
      // Next submits the order the student can see, even when no box moved.
      // Finishing early and expired untouched questions remain unanswered.
      if (acceptDisplayedOrder && attempt.question.type === 'reorder' && !draft.length) draft = attempt.question.items.map(item => item.key);
      const packet = await persistDraft(), key = prefix() + attempt.id + ':draft:' + attempt.current.token;
      await api('/attempts/' + attempt.id + '/draft', packet);
      const queued = (await queueList(key)).find(row => row.key === key);
      if (queued?.value.sequence === packet.sequence) await queueDelete(key);
    }
    async function advance(skip = false, automatic = false) {
      if (advancing || !attempt?.current || env.PortalExamMode?.isLocked?.(OWNER)) return;
      advancing = true; const id = attempt.id, token = attempt.current.token, ticket = generation;
      const next = doc.getElementById('fm-next'); if (next) { next.disabled = true; next.textContent = 'Moving on…'; }
      const editor = doc.getElementById('fm-question'); if (editor) editor.inert = true;
      try {
        // Recording chunks already have their own durable retry queue. Do not
        // make navigation wait for every earlier upload on a slow connection.
        stopCapture();
        if (!valid(ticket)) return; await commitDraft(true); if (!valid(ticket)) return;
        const value = await api('/attempts/' + id + '/next', { itemToken: token, skip }); accept(value);
      } catch (error) { notice(error.message, true); }
      finally {
        advancing = false; const current = doc.getElementById('fm-question'); if (current) current.inert = false;
        const next = doc.getElementById('fm-next'); if (next) next.textContent = (attempt?.index === attempt?.scoredQuestionCount ? 'Submit test' : 'Next') + ' →';
        if (valid(ticket)) { tick(); void flush(); }
      }
    }
    async function finishPreview() {
      if (advancing || attempt?.status !== 'active' || !env.confirm('Finish this '+mockLabel.toLowerCase()+' now? Unanswered questions will be submitted without an answer.')) return;
      advancing = true; const id = attempt.id, ticket = generation;
      const editor = doc.getElementById('fm-question'); if (editor) editor.inert = true;
      try { stopCapture(); await commitDraft(); if (!valid(ticket)) return; await flush(); if (valid(ticket)) accept(await api('/attempts/' + id + '/end', { confirm:true })); }
      finally { advancing = false; const current = doc.getElementById('fm-question'); if (current) current.inert = false; }
    }
    function input(event) {
      const element = event.target;
      if (element.id === 'fm-review-select') { selectReview(element.value); return; }
      if (element.id === 'fm-heard') { if (!element.disabled) equipmentReady = element.checked && samplePlayed; equipmentControls(); return; }
      if (element.id === 'fm-volume') { volume = Math.max(0, Math.min(1, Number(element.value))); if (output) output.volume = volume; if (samplePlayback) samplePlayback.volume = volume; try { env.localStorage?.setItem('ipt-exam-volume', String(volume)); } catch {} return; }
      if (!attempt?.current) return;
      if (element.matches('[data-fm-text]')) { draft = [element.value]; const label = doc.getElementById('fm-word-count'); if (label) label.textContent = words(element.value) + ' words'; }
      else if (element.matches('[data-fm-answer]')) draft[Number(element.dataset.fmAnswer)] = element.value;
      else if (element.matches('[data-fm-choice]')) draft = [...host.querySelectorAll('[data-fm-choice]:checked')].map(node => Number(node.dataset.fmChoice));
      else return;
      persistDraft().catch(error => { notice(error.message, true); logEvent('local-storage-failure'); });
    }
    function reorder(from, to) {
      const values = draft.length ? [...draft] : attempt.question.items.map(item => item.key);
      if (from < 0 || to < 0 || from >= values.length || to >= values.length) return;
      values.splice(to, 0, values.splice(from, 1)[0]); draft = values; doc.getElementById('fm-question').innerHTML = renderQuestion(attempt.question, draft); persistDraft().catch(error => notice(error.message, true));
    }
    function dragStart(event) {
      const word = event.target.closest('[data-fm-word]'), box = event.target.closest('[data-fm-box]');
      if (word) event.dataTransfer.setData('application/x-ipt-full-mock', JSON.stringify({ word: word.dataset.fmWord }));
      if (box) event.dataTransfer.setData('application/x-ipt-full-mock', JSON.stringify({ box: box.dataset.fmBox }));
    }
    function drop(event) {
      event.preventDefault(); let value; try { value = JSON.parse(event.dataTransfer.getData('application/x-ipt-full-mock')); } catch { return; }
      const gap = event.target.closest('[data-fm-gap]'), box = event.target.closest('[data-fm-box]');
      if (gap && attempt.question.bank?.includes(value.word)) { const select = gap.querySelector('select'); select.value = value.word; input({ target: select }); }
      if (box && value.box) { const values = draft.length ? draft : attempt.question.items.map(item => item.key); reorder(values.indexOf(value.box), values.indexOf(box.dataset.fmBox)); }
    }
    async function click(event) {
      const button = event.target.closest('[data-fm]'); if (!button || button.disabled) return;
      try {
        switch (button.dataset.fm) {
          case 'legacy':env.switchSection?.('listening-legacy-history',{labRequest:{attemptId:button.dataset.id}});break;
          case 'image': {
            const dialog=doc.getElementById('fm-image-dialog');
            if(imageUrl&&dialog?.showModal){const picture=dialog.querySelector('img');picture.src=imageUrl;picture.style.width=Math.max(1600,doc.getElementById('fm-image')?.naturalWidth||0)+'px';dialog.showModal();}
            break;
          }
          case 'close-image': doc.getElementById('fm-image-dialog')?.close?.(); break;
          case 'setup': setup(button.dataset.paper); break;
          case 'sample': await sampleAudio(); break;
          case 'begin-section': {
            if (advancing || !attempt?.transition || env.PortalExamMode?.isLocked?.(OWNER)) break;
            const part = attempt.transition, ticket = generation; advancing = true; button.disabled = true;
            try {
              await unlockAudio(); if (part.part === 1) await microphone();
              if (!valid(ticket)) break;
              accept(await api('/attempts/' + attempt.id + '/begin-section', { transitionId: part.id }));
            } catch (error) { if (valid(ticket)) notice(error.message, true); }
            finally { advancing = false; if (button.isConnected) button.disabled = false; tick(); }
            break;
          }
          case 'mic': await microphone(); button.hidden = true; logEvent('recording-resumed'); break;
          case 'stop-sample': if (sampleRecorder?.state === 'recording') sampleRecorder.stop(); break;
          case 'resume': await resume(button.dataset.id, button.dataset.status || 'active'); break;
          case 'pause': await pauseMock(); break;
          case 'unpause': await unpauseMock(); break;
          case 'next': await advance(); break;
          case 'skip': await advance(true); break;
          case 'audio': played = ''; await playPrompt(); break;
          case 'retry': await flush(); if (attempt?.status === 'submitted') await syncReport(true); else if (attempt) { const value = await api('/attempts/' + attempt.id); accept(value); render(); } break;
          case 'assessment-retry': await retryAssessment(button); break;
          case 'review-media': await loadReviewMedia(button); break;
          case 'image-feedback': await requestImageFeedback(); break;
          case 'review-type': selectReview(report?.items.find(row => row.type === button.dataset.type)?.id); break;
          case 'review-previous': case 'review-next': { const index = report?.items.findIndex(row => row.id === reviewId), delta = button.dataset.fm === 'review-next' ? 1 : -1; if (index != null) selectReview(report.items[index + delta]?.id); break; }
          case 'reload': await open(); break;
          case 'up': reorder(Number(button.dataset.index), Number(button.dataset.index) - 1); break;
          case 'down': reorder(Number(button.dataset.index), Number(button.dataset.index) + 1); break;
          case 'highlight': { const index = Number(button.dataset.index); draft = draft.includes(index) ? draft.filter(value => value !== index) : [...draft, index]; button.setAttribute('aria-pressed', String(draft.includes(index))); await persistDraft(); break; }
          case 'end': await finishPreview(); break;
        }
      } catch (error) { notice(error.message, true); }
    }
    function logEvent(reason) { if (attempt && owner === uid()) api('/attempts/' + attempt.id + '/events', { reason }).catch(() => {}); }
    function reset() {
      generation++; env.clearTimeout(historyTimer); clearReviewMedia(); stopCapture(); stopPrompt(); env.clearInterval(timer); env.clearInterval(poller); env.clearTimeout(saveTimer);
      leavePrep(); clearSample(); equipmentStarting = false; catalogPapers.clear(); setupPaper = '';
      stream?.getTracks().forEach(track => { track.onended = null; track.stop(); }); stream = null;
      context?.close?.().catch?.(() => {}); context = null; analyser = null;
      env.PortalExamMode?.set(OWNER, false, host); attempt = null; claim = null; rendering = ''; anchor = 0; lastClock = 0; loadingState = false; advancing = false;
      report = null; reviewId = ''; reportLoading = false; assessmentRetrying = false; imageFeedback.clear();
      host?.replaceChildren();
    }
    env.addEventListener?.('online', () => { flush(); sync(); });
    env.addEventListener?.('beforeunload', event => { if (attempt?.status === 'active') { stopCapture(); event.preventDefault(); event.returnValue = ''; } });
    doc.addEventListener?.('visibilitychange', () => { if (attempt?.status === 'active' && doc.hidden) logEvent('tab-hidden'); });
    env.addEventListener?.('blur', () => { if (attempt?.status === 'active') logEvent('window-blur'); });
    return { open, reset, leave: reset, flush };
  }
  return { createController, createPendingStore, renderQuestion, clock, words };
});
