(function (env) {
  'use strict';

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const finite = Number.isFinite;
  const span = analysis => finite(analysis.semitones) ? analysis.semitones.toFixed(1) + ' ST' : 'Range unavailable';
  const clock = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const mounted = new WeakMap();

  function mount(root, {audio, analysis, words = [], comparisons = [], practise, onReady}) {
    mounted.get(root)?.();
    if (!audio || !analysis?.frames?.length || !(analysis.duration > 0)) return;
    const {duration, frames} = analysis;
    const controller = new AbortController();
    const {signal} = controller;
    const listen = (node, event, handler) => node.addEventListener(event, handler, {signal});
    const ui = document.createElement('section');
    ui.className = 'speech-review';
    ui.innerHTML = `
      <div class="sr-row"><h4>Pitch review</h4><span class="sr-range"></span></div>
      <div class="sr-row sr-layers">
        <label><input type="checkbox" class="sr-intensity"> Intensity</label>
        <label><input type="checkbox" class="sr-pauses"> Pauses</label>
        <label><input type="checkbox" class="sr-labels" checked> Words</label>
        <label><input type="checkbox" class="sr-keys" checked> Key words</label>
        <label><input type="checkbox" class="sr-issues" checked> Pronunciation</label>
        <label>Zoom <select class="sr-zoom"><option value="1">Full</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option></select></label>
      </div>
      <div class="sr-plot">
        <canvas aria-label="Pitch in semitones relative to your median over time" role="img"></canvas>
        <div class="sr-region" hidden></div><div class="sr-cursor"></div>
      </div>
      <div class="sr-reading sr-note"></div>
      <input class="sr-seek" aria-label="Seek in recording" type="range" min="0" step="0.01" value="0">
      <div class="sr-row">
        <button type="button" class="sr-play">Play</button><span class="sr-time"></span>
        <label>Speed <select class="sr-speed"><option value=".5">0.5×</option><option value=".75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option></select></label>
        <button type="button" class="sr-loop" aria-pressed="false">Loop</button>
        <button type="button" class="sr-clear" hidden>Clear selection</button>
      </div>
      <div class="sr-note">Select a point to play or drag across the graph to repeat a section. Zero is your median pitch in semitones (ST).</div>
      <div class="sr-layer-note sr-note"></div>
      <label class="sr-model">Compare with <select class="sr-compare"><option value="">My recording only</option></select></label>
      <div class="sr-overlay sr-note" role="status"></div>
      <div class="sr-error" role="status"></div>
      <div class="sr-transcript">
        <h4>Word review</h4><div class="sr-key sr-note"></div>
        <div class="sr-words"></div>
        <div class="sr-row sr-focus" hidden>
          <strong></strong><button type="button" class="sr-word">Replay word</button>
          <button type="button" class="sr-phrase">Replay phrase</button>
          <button type="button" class="sr-practise">Practise word</button>
        </div>
      </div>`;
    root.replaceChildren(ui);
    const get = name => ui.querySelector('.sr-' + name);
    const canvas = ui.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    const seek = get('seek'), play = get('play'), loop = get('loop'), region = get('region');
    const timed = w => finite(w.start) && finite(w.end) && w.start >= 0 && w.start < duration && w.end > w.start;
    const aligned = words.filter(timed);
    const ordered = [...aligned].sort((a,b) => a.start - b.start);
    const tokens = new Map();
    const left = 39;
    let width, height, right, start = 0, visible = duration, overlay, selection, drag, current, focus, raf;
    let repeat = false, request = 0;
    seek.max = duration;
    get('range').textContent = 'Your range · ' + span(analysis);
    get('keys').parentElement.hidden=!words.some(w=>w.important);
    get('issues').parentElement.hidden=!words.some(w=>w.flagged);
    listen(get('keys'),'change',e=>ui.classList.toggle('sr-no-keys',!e.target.checked));
    listen(get('issues'),'change',e=>ui.classList.toggle('sr-no-issues',!e.target.checked));
    get('labels').parentElement.hidden = !aligned.length;
    get('labels').checked = !!aligned.length;
    get('model').hidden = !comparisons.length;
    get('transcript').hidden = !words.length;
    get('practise').hidden = typeof practise !== 'function';
    get('key').textContent = [
      !aligned.length ? 'Word timing unavailable.' : 'Select a timed word to hear it.',
      words.some(w => w.important) && 'Bold words carry key meaning.',
      words.some(w => w.flagged) && 'Solid underline indicates pronunciation to review.',
      words.some(w => w.weak && !w.flagged) && 'Dotted underline suggests more emphasis.'
    ].filter(Boolean).join(' ');
    const x = t => left + (t - start) / visible * (right - left);
    const position = e => start + visible * clamp((e.clientX - canvas.getBoundingClientRect().left - left) / (right - left), 0, 1);
    const time = () => clamp(audio.currentTime || 0, 0, duration);
    function selectionBox() {
      const range = drag || selection;
      region.hidden = !range || range.end < start || range.start > start + visible;
      if (!region.hidden) {
        const a = clamp(x(range.start), left, right);
        region.style.left = a + 'px';
        region.style.width = (clamp(x(range.end), left, right) - a) + 'px';
      }
      get('clear').hidden = !selection;
    }

    function draw() {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height || !ctx) return;
      const ratio = Math.min(2, env.devicePixelRatio || 1);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.scale(ratio, ratio);
      right = width - 18;
      const bottom = height - (get('labels').checked ? 48 : 24);
      const limit = Math.ceil([analysis, overlay].filter(Boolean).reduce((peak, a) =>
        a.frames.reduce((p, f) => finite(f.st) ? Math.max(p, Math.abs(f.st)) : p, peak), 8) / 4) * 4;
      const y = st => 14 + (bottom - 14) * (1 - st / limit) / 2;
      const ink = getComputedStyle(ui).color;
      ctx.font = '12px system-ui';
      ctx.fillStyle = ctx.strokeStyle = ink;
      ctx.textAlign = 'right';
      for (const st of [limit, limit/2, 0, -limit/2, -limit]) {
        ctx.fillText((st > 0 ? '+' : '') + st, left - 8, y(st) + 4);
        ctx.globalAlpha = st === 0 ? .28 : .12;
        ctx.fillRect(left, y(st), right - left, 1);
        ctx.globalAlpha = 1;
      }
      const ticks = width > 440 ? 5 : 3;
      ctx.textAlign = 'center';
      for (let i = 0; i <= ticks; i++) {
        const t = start + i * visible / ticks;
        ctx.fillText(visible < 6 ? t.toFixed(1) + 's' : clock(t), x(t), height - 6);
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, 0, right-left, bottom);
      ctx.clip();
      if (get('pauses').checked) {
        let quiet;
        ctx.fillStyle = 'rgba(169,121,34,.18)';
        for (const frame of frames) {
          if (!finite(frame.st) && (!finite(frame.db) || frame.db < -40)) quiet ??= frame.t;
          else if (quiet != null) {
            if (frame.t - quiet >= .3 && quiet > .05) ctx.fillRect(x(quiet), 0, x(frame.t) - x(quiet), bottom);
            quiet = null;
          }
        }
      }
      function trace(data, color, intensity = false) {
        ctx.strokeStyle = color;
        ctx.lineWidth = intensity ? 1 : 2;
        ctx.setLineDash(data === overlay ? [3,4] : []);
        ctx.beginPath();
        let gap = true;
        for (const f of data.frames) {
          const t = f.t * duration / data.duration;
          if (t < start - .1 || t > start + visible + .1) continue;
          if (!finite(intensity ? f.db : f.st)) { gap = true; continue; }
          const h = intensity ? bottom * clamp(-f.db / 60, 0, 1) : y(f.st);
          if (gap) ctx.moveTo(x(t), h);
          else ctx.lineTo(x(t), h);
          gap = false;
        }
        ctx.stroke();
      }
      if (get('intensity').checked) trace(analysis, '#738398', true);
      if (overlay) trace(overlay, '#088677');
      trace(analysis, '#8061dc');
      ctx.restore();
      if (get('labels').checked) {
        let occupied = 0;
        for (const w of ordered) {
          const center = x((w.start + w.end) / 2);
          const half = ctx.measureText(w.word).width / 2;
          if (center - half < occupied || center + half > width) continue;
          ctx.fillText(w.word, center, bottom + 17);
          occupied = center + half + 9;
        }
      }
      selectionBox();
      get('layer-note').textContent = [
        get('intensity').checked && 'Grey line shows intensity from −60 to 0 dBFS.',
        get('pauses').checked && 'Shading marks possible pauses of at least 0.3 seconds.'
      ].filter(Boolean).join(' ');
    }

    function sync() {
      if (signal.aborted) return;
      let t = time();
      if (selection && !audio.paused && !drag && t >= selection.end) {
        if (repeat) audio.currentTime = t = selection.start;
        else {
          // Do not constrain the native audio player after a one-shot replay.
          t = selection.end;
          setSelection(null);
          audio.pause();
          audio.currentTime = t;
        }
      }
      if (!drag && (t < start || t > start + visible)) {
        start = clamp(t - visible * .15, 0, duration - visible);
        draw();
      }
      seek.value = t;
      get('time').textContent = clock(t) + ' / ' + clock(duration);
      play.textContent = audio.paused ? 'Play' : 'Pause';
      get('cursor').style.left = clamp(x(t),left,right) + 'px';
      const active = ordered.find(w => t >= w.start && t < w.end);
      if (active !== current) {
        tokens.get(current)?.removeAttribute('aria-current');
        const button = tokens.get(active);
        button?.setAttribute('aria-current','true');
        const panel = get('words');
        if (button && !audio.paused && (button.offsetTop < panel.scrollTop ||
            button.offsetTop + button.offsetHeight > panel.scrollTop + panel.clientHeight)) {
          panel.scrollTop = button.offsetTop - panel.clientHeight / 2;
        }
        current = active;
      }
    }
    function tick() {
      if (!ui.isConnected) return destroy();
      sync();
      if (!audio.paused && !signal.aborted) raf = env.requestAnimationFrame(tick);
    }
    function setSelection(range, looping = false) {
      selection = range;
      repeat = looping;
      loop.setAttribute('aria-pressed', String(repeat));
      selectionBox();
    }
    async function listenFrom(t) {
      get('error').textContent = '';
      try {
        audio.currentTime = t;
        await audio.play();
      } catch (error) {
        if (error.name !== 'AbortError') get('error').textContent = 'Playback unavailable. Try the original recording.';
      }
    }
    listen(audio, 'play', () => { env.cancelAnimationFrame(raf); tick(); });
    listen(audio, 'pause', () => { env.cancelAnimationFrame(raf); sync(); });
    listen(audio, 'timeupdate', sync);
    listen(audio, 'seeking', () => {
      if (selection && (time() < selection.start - .01 || time() > selection.end + .01)) setSelection(null);
    });
    listen(audio, 'ended', () => {
      if (repeat && selection) listenFrom(selection.start);
    });
    listen(play, 'click', () => {
      if (!audio.paused) return audio.pause();
      const t = time();
      listenFrom(selection && (t < selection.start || t >= selection.end) ? selection.start : t >= duration ? 0 : t);
    });
    listen(loop, 'click', () => {
      if (repeat) return setSelection(null);
      setSelection(selection || {start:0, end:duration}, true);
      listenFrom(selection.start);
    });
    listen(get('clear'), 'click', () => setSelection(null));
    listen(seek, 'input', () => { setSelection(null); audio.currentTime = Number(seek.value); sync(); });
    listen(get('speed'), 'change', e => { audio.playbackRate = Number(e.target.value); });
    listen(get('zoom'), 'change', e => {
      visible = duration / Number(e.target.value);
      start = clamp(time() - visible/2, 0, duration - visible);
      draw(); sync();
    });
    for (const node of ui.querySelectorAll('[type=checkbox]')) listen(node, 'change', draw);
    listen(canvas, 'pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      audio.pause();
      canvas.setPointerCapture(e.pointerId);
      const t = position(e);
      drag = {origin:t, start:t, end:t};
    });
    function move(e) {
      if (!drag || !e.isPrimary) return;
      const t = position(e);
      drag.start = Math.min(drag.origin,t);
      drag.end = Math.max(drag.origin,t);
      selectionBox();
    }
    function inspect(e) {
      const t=position(e);
      const word=ordered.find(w=>t>=w.start&&t<w.end);
      const f=frames[Math.min(frames.length-1,Math.max(0,Math.round(t/.025)-1))];
      get('reading').textContent=[t.toFixed(2)+' s',word?.word,finite(f?.st)?f.st.toFixed(1)+' ST':'No pitch detected',
        get('intensity').checked&&finite(f?.db)&&f.db.toFixed(1)+' dBFS'].filter(Boolean).join(' · ');
    }
    listen(canvas, 'pointermove', e=>{move(e);inspect(e);});
    listen(canvas, 'pointerdown', inspect);
    listen(canvas, 'pointerleave', e=>{if(e.pointerType==='mouse')get('reading').textContent='';});
    listen(canvas, 'pointercancel', () => { drag = null; selectionBox(); });
    listen(canvas, 'pointerup', e => {
      if (!drag || !e.isPrimary) return;
      move(e);
      const {start:a, end:b} = drag;
      drag = null;
      const range = b - a > .1 && x(b) - x(a) > 4;
      setSelection(range ? {start:a, end:b} : null, range);
      listenFrom(a);
    });

    function replay(phrase) {
      if (!timed(focus)) return;
      let a = ordered.indexOf(focus), b = a;
      const joined = i => !/[.!?;,]$/.test(ordered[i].punctuation||ordered[i].word) && ordered[i+1].start - ordered[i].end < .45;
      if (phrase) {
        while (a > 0 && focus.start - ordered[a-1].start < 3 && joined(a-1)) a--;
        while (b+1 < ordered.length && ordered[b+1].end - focus.end < 3 && joined(b)) b++;
      }
      setSelection({start:ordered[a].start, end:Math.min(duration,ordered[b].end)});
      listenFrom(selection.start);
    }
    for (const word of words) {
      const available = timed(word);
      const token = document.createElement(available || practise ? 'button' : 'span');
      if (token.tagName === 'BUTTON') token.type = 'button';
      token.textContent = word.word;
      if (word.important) token.classList.add('sr-important');
      if (word.flagged || word.weak) token.classList.add(word.flagged ? 'sr-flagged' : 'sr-weak');
      if (token.tagName === 'BUTTON') {
        token.setAttribute('aria-label', [available ? 'Replay' : 'Select', word.word, word.important && 'key word',
          word.flagged ? 'review pronunciation' : word.weak && 'review emphasis'].filter(Boolean).join(' '));
        listen(token, 'click', () => {
          tokens.get(focus)?.removeAttribute('aria-pressed');
          token.setAttribute('aria-pressed','true');
          focus = word;
          get('focus').hidden = false;
          get('focus').querySelector('strong').textContent = [word.word,available?word.start.toFixed(2)+'–'+word.end.toFixed(2)+' s':'Word timing unavailable',
            finite(word.range)&&word.range.toFixed(1)+' ST movement',word.important&&'Key word',
            word.flagged?'Review pronunciation':word.weak&&'Try more emphasis'].filter(Boolean).join(' · ');
          get('word').hidden = get('phrase').hidden = !available;
          if (available) replay(false);
          else { setSelection(null); audio.pause(); }
        });
      }
      tokens.set(word, token);
      get('words').append(token, (word.punctuation||'')+' ');
    }
    listen(get('phrase'), 'click', () => replay(true));
    listen(get('word'), 'click', () => replay(false));
    listen(get('practise'), 'click', () => {
      audio.pause();
      setSelection(null);
      practise(focus);
    });
    comparisons.forEach((c,i) => get('compare').add(new Option(c.label, String(i))));
    listen(get('compare'), 'change', async e => {
      const ticket = ++request;
      const note = get('overlay');
      const item = comparisons[e.target.value];
      overlay = null;
      draw();
      note.textContent = item ? 'Loading comparison…' : '';
      if (!item) return;
      try {
        const data = await item.load();
        if (ticket !== request || signal.aborted) return;
        if (!(data?.duration > 0) || !data.frames?.some(f => finite(f.st))) throw Error();
        overlay = data;
        note.textContent = 'Solid purple is your voice. Dotted teal is ' + item.label + ' (' + span(data) +
          '). Each line uses its own median. Durations are scaled to fit, so words may not line up.';
        draw();
      } catch {
        if (ticket === request && !signal.aborted) {
          note.textContent = 'Comparison unavailable. Try another recording.';
          get('compare').value = '';
        }
      }
    });
    const observer = new ResizeObserver(() => { draw(); sync(); });
    observer.observe(canvas);
    function destroy() {
      if (signal.aborted) return;
      observer.disconnect();
      controller.abort();
      env.cancelAnimationFrame(raf);
      mounted.delete(root);
      ui.remove();
    }
    mounted.set(root,destroy);
    draw();
    if (audio.paused) sync();
    else tick();
    onReady?.((from, to) => {
      if (signal.aborted || !timed({start:from, end:to})) return;
      setSelection({start:from, end:Math.min(to,duration)});
      return listenFrom(from);
    });
    return destroy;
  }
  env.SpeechReview = {mount};
})(window);
