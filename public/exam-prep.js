(() => {
  const illustrations = [
    '<path d="M14 40V30a22 22 0 0 1 44 0v10" stroke-width="5"/><path d="M17 31a19 19 0 0 1 38 0"/><rect x="10" y="31" width="14" height="23" rx="6" fill="#37b69c"/><rect x="48" y="31" width="14" height="23" rx="6" fill="#37b69c"/><path d="M18 32v21m36-21v21M55 55q0 7-17 6"/><rect x="31" y="58" width="11" height="6" rx="3" fill="#ffba61"/>',
    '<rect x="25" y="8" width="22" height="37" rx="11" fill="#56c6ac"/><path d="M19 33a17 17 0 0 0 34 0M36 51v10m-11 0h22M26 19h6m-6 7h6m-6 7h6m8-14h6m-6 7h6m-6 7h6"/><circle cx="36" cy="39" r="2" fill="#ffbb62" stroke="none"/>',
    '<rect x="5" y="23" width="44" height="27" rx="4" fill="white"/><path d="M11 30h31M11 36h31" stroke-dasharray="2 4" stroke-width="3"/><path d="M17 43h18" stroke="#00a987" stroke-width="4"/><rect x="54" y="25" width="13" height="23" rx="6.5" fill="#ffbb62"/><path d="M60.5 26v6"/>',
    '<path d="M10 27Q36 4 62 27" stroke-width="6"/><path d="M18 36Q36 20 54 36M26 45Q36 36 46 45" stroke="#13a98d" stroke-width="6"/><circle cx="36" cy="55" r="5" fill="#ffbb62"/>',
    '<path d="M10 29h11l16-13v40L21 43H10z" fill="#52c7ac"/><path d="M21 29v14"/><circle cx="51" cy="36" r="14" fill="white"/><path d="M45 30l12 12m0-12L45 42" stroke="#cd6b1c" stroke-width="4"/>',
    '<rect x="12" y="12" width="36" height="48" rx="4" fill="#42bda7"/><rect x="17" y="10" width="33" height="46" rx="3" fill="white"/><path d="M12 19h8m-8 10h8m-8 10h8m-8 10h8m7-29h15m-15 8h15m-15 8h9"/><path d="M57 21l8 3-12 31-8 7v-10z" fill="#ffbb62"/><path d="M45 52l8 3m3-29 7 3"/>',
    '<rect x="8" y="13" width="56" height="37" rx="4" fill="white"/><path d="M30 50v8m12-8v8M21 59h30"/><path d="M19 32h2m4-7v14m5-19v23m5-16v9m5-13v16" stroke="#009e81" stroke-width="3"/><path d="M47 25v13l10-7z" fill="#ffbb62"/>'
  ];
  const icon = n => `<svg aria-hidden="true" viewBox="0 0 72 72" stroke="#174e50" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" fill="none"><circle cx="36" cy="36" r="34" fill="#dcf4ed" stroke="none"/>${illustrations[n]}</svg>`;
  const supplies = [
    ['Headphones','Connect your headphones and put them on.'],
    ['Microphone','Check that your microphone is unmuted.'],
    ['Keyboard and mouse','Make sure both are connected and working.'],
    ['Internet connection','Use a stable connection throughout the test.'],
    ['Quiet environment','Close the door and silence notifications.'],
    ['Pen and paper','Keep a pen and blank paper within reach.']
  ];
  function mount(host, options) {
  const {title: paperTitle, sections = [], mic, micElement, isVerified, onStart, onCancel} = options;
  const title = String(paperTitle).replace(/^IPT Brisbane\s*[—–-]\s*/i, "");
  const audio = mic || options.audio;
  const items = supplies.map((v,i)=>[...v,i]).filter(([, ,i]) => i > 1 || (i===0 ? audio : mic));
  const checked = items.map(() => false);
  const nativeVolume = micElement?.querySelector('#sm-volume,#fm-volume');
  let level = Number(nativeVolume?.value ?? options.volume ?? .7);
  const volume = test => `<label class="prepVolume">Volume <input type="range" min="0" max="100" value="${Math.round(level*100)}" aria-label="Headphone volume"><output>${Math.round(level*100)}%</output>${test?'<button type="button">Play test sound</button>':''}</label>`;
  let dispose = () => {};
  function setup(step,el,setEnabled){
    const get = s => el.querySelector(s);
    if(step === 2){
      el.innerHTML = '<div class="checks">'+items.map(([name,detail,index],i)=>`<label>${icon(index)}<span><strong>${name}</strong>${detail}</span><input type="checkbox" ${checked[i]?'checked':''}></label>`).join('')+'</div>';
      el.querySelectorAll('.checks input').forEach((c,i)=> c.onchange = () => {
        checked[i] = c.checked;
        setEnabled(checked.every(Boolean));
      });
      setEnabled(checked.every(Boolean));
      return;
    }
    let ctx, gone = false;
    function bindVolume(){
      get('.prepVolume input').oninput = e => {
        level = e.target.valueAsNumber/100;
        get('.prepVolume output').textContent = e.target.value+'%';
        if(nativeVolume){
          nativeVolume.value=level;
          nativeVolume.dispatchEvent(new Event('input',{bubbles:true}));
          nativeVolume.dispatchEvent(new Event('change',{bubbles:true}));
        }
        options.onVolume?.(level);
      };
    }
    if(step === 3){
      if(nativeVolume) level = Number(nativeVolume.value);
      el.innerHTML = `<div class="setupGuide"><img src="/assets/exam-setup.webp" alt="Student sitting upright at a desktop computer with a headset"><section>
      <div>${icon(0)}<span><strong>Fit your headset</strong>Cover both ears and sit upright with the screen at eye level.</span></div>
      <div>${icon(1)}<span><strong>Position the microphone</strong>Keep it two fingers from the corner of your mouth, clear of your breath.</span></div>
      <div>${icon(2)}<span><strong>Arrange your desk</strong>Centre the keyboard in front of you. Keep the mouse beside it and your wrists relaxed.</span></div>
      ${volume(true)}</section></div>`;
      if(!mic) get('.setupGuide section>div:nth-child(2)').remove();
      bindVolume();
      const test = get('.prepVolume button');
      test.onclick = async () => {
        try {
          ctx ||= new AudioContext();
          await ctx.resume();
          if(gone) return;
          const signal = ctx.createOscillator(), gain = ctx.createGain(), now = ctx.currentTime;
          signal.connect(gain).connect(ctx.destination);
          signal.frequency.value = 440;
          signal.frequency.setValueAtTime(660,now+.32);
          gain.gain.value = 0;
          gain.gain.linearRampToValueAtTime(level*.15,now+.04);
          gain.gain.linearRampToValueAtTime(0,now+.8);
          signal.start(); signal.stop(now+.8); test.disabled = true;
          signal.onended = () => test.disabled = false;
        } catch { test.textContent = 'Retry sound'; }
      };
      dispose = () => { gone=true; ctx?.close(); };
      setEnabled(true);
      return;
    }
  }
  const labels = ['','Welcome','Checklist','Equipment','Audio test','Overview','Ready'];
  const headings = ['','','Test checklist','Set up your equipment','Test your microphone and audio','Examination overview','Ready to begin?'];
  const steps = [1,2,...(audio?[3]:[]),...(mic?[4]:[]),5,6];
  const escape = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const duration = sections.length && sections.every(s=>Number(s.seconds)>0)
    ? 'About '+Math.ceil(sections.reduce((sum,s)=>sum+Number(s.seconds),0)/60)+' minutes' : '';
  function overview(){
    const count=s=>Object.values(s.items||{}).reduce((n,c)=>n+Number(c),0);
    const total=sections.reduce((n,s)=>n+count(s),0);
    return `<div class="overview">
      <div class="summary"><strong>${total?total+' questions':''}</strong><span>${duration}</span></div>
      <div class="subjects ${sections.length===1?'single':''}">
        ${sections.map(s=>`<section><div class="heading"><strong>${escape(s.name)}</strong>
          <span>${s.seconds>0?'~'+Math.ceil(s.seconds/60)+' min':''}</span></div>
          <div class="count">${count(s)?count(s)+' questions':''}</div>
          <ul>${Object.entries(s.items||{}).map(([name,n])=>`<li><span>${escape(name.replace(/^Multiple Choice — /,'').replace(/^Fill in the Blanks — /,'').replace('Summarize','Summarise'))}</span><b>${escape(n)}</b></li>`).join('')}</ul></section>`).join('')}
      </div>
      <div class="guidance"><div><strong>Timing</strong>
      ${options.intro?'The personal introduction is unscored. ':''}
      ${escape(options.timing || (mic?'Watch the countdown for each task and wait for the recording cue before speaking.':'Watch the countdown for the current task or section.'))}</div>
      <div><strong>Test controls</strong> ${escape(options.controls || 'Use the fullscreen control to expand the test. Select Save and Exit where available to resume later.')}</div></div>
    </div>`;
  }

  const root=document.createElement('div');
  root.className='ipt-prep';
  root.innerHTML='<div class="steps"></div><div class="prep-stage"><div class="prep-content"></div><div class="prep-mic" hidden></div><div class="prep-status" role="status"></div><div class="bar"></div></div>';
  const find=s=>root.querySelector(s);
  const pane=find('.prep-content'), bar=find('.bar'), equipment=find('.prep-mic'), status=find('.prep-status');
  const notice=micElement?.querySelector('#fm-notice,#sm-notice');
  const place=notice && document.createComment('Equipment status');
  if(place) notice.before(place);
  if(micElement) equipment.append(micElement);
  host.replaceChildren(root);
  let polling, closed=false, busy=false;
  function stop(){
    clearInterval(polling);
    dispose();
    dispose=()=>{};
  }
  function cleanup(){
    closed=true;
    stop();
    if(place) place.after(notice);
    root.remove();
  }
  function show(index){
    stop();
    const step=steps[index];
    root.dataset.step=step;
    find('.steps').innerHTML=steps.map((n,i)=>`<span class="${i<=index?'active':''}" ${i===index?'aria-current="step"':''}><b>${i<index?'✓':i+1}</b>${labels[n]}</span>`).join('<i></i>');
    if(place) {
      if(step===6) {
        notice.textContent='';
        status.append(notice);
      } else place.after(notice);
    }
    if(!notice) status.textContent='';
    equipment.hidden=step!==4;
    bar.hidden=step===1;
    bar.innerHTML=`<button type="button" class="secondary ipt-back">Back</button><small class="push">Step ${index+1} of ${steps.length} · Untimed</small><button type="button" class="primary ipt-next">${step===6?'Start Test':'Next →'}</button>`;
    if(step===1){
      bar.replaceChildren();
      pane.innerHTML=`<div class="hero"><div><div class="tag">PTE Academic / ${(options.sectional ?? (sections.length<3))?'Sectional':'Full'} mock</div><h1>Welcome to<br>${escape(title)}</h1>
      <p>Check your equipment and get familiar with the test before the clock starts.</p>
      <b>${duration}</b>${sections.length?(duration?' · ':'')+sections.length+' section'+(sections.length>1?'s':''):''}<br>
      <button type="button" class="primary ipt-next">Begin Preparation →</button><br>
      <small>Take as long as you need to prepare.</small><br><button type="button" class="ipt-back">Back</button></div>
      <img src="/assets/exam-welcome.webp" alt="Student using a desktop computer and headset"></div>`;
    } else {
      pane.innerHTML='<h1>'+headings[step]+'</h1><div class="prep-body"></div>';
    }
    const next=find('.ipt-next'), back=find('.ipt-back'), body=find('.prep-body');
    const verified=()=>!mic || Boolean(isVerified?.());
    if(step===2 || step===3) setup(step,body,ok=>next.disabled=!ok);
    if(step===4){
      body.innerHTML='<div class="sentence"><strong>Read this sentence aloud</strong> “On a clear morning, you can see the river and the city skyline from the top of the hill.”</div>';
      function update(){
        if(!root.isConnected){cleanup();return;}
        next.disabled=!verified();
        back.disabled=Boolean(options.isBusy?.());
      }
      update();
      polling=setInterval(update,120);
    }
    if(step===5) body.innerHTML=overview();
    if(step===6) body.innerHTML=`<div class="centre"><span class="done">✓</span><div class="tag">${escape(title)}</div><h2>Your preparation is complete</h2><p>Select Start Test when you are ready to begin. Read the instructions carefully before answering each question.</p></div>`;
    back.onclick=()=>{ if(!busy && !(step===4 && options.isBusy?.())) index?show(index-1):onCancel(); };
    next.onclick=async()=>{
      if(busy || next.disabled) return;
      if(step>=4 && !verified()){show(steps.indexOf(4));return;}
      if(step!==6){show(index+1);return;}
      busy=next.disabled=back.disabled=true;
      try {
        const result=await onStart();
        if(!closed && result===false && mic) show(steps.indexOf(4));
      } catch {
        (notice||status).textContent='Unable to start. Check your connection and try again.';
      } finally {
        busy=next.disabled=back.disabled=false;
      }
    };
    const heading=pane.querySelector('h1');
    heading.tabIndex=-1;
    heading.focus({preventScroll:true});
    root.scrollIntoView({block:'nearest'});
  }
  show(0);
  return cleanup;
  }
  window.IPTPrep={mount};
})();
