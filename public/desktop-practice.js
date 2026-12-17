/* Individual desktop practice only. Enable per browser before opening a session.
   The task controllers retain ownership of drafts, scoring, audio and navigation. */
(() => {
  'use strict';
  let setting = 'all';
  try { setting = localStorage.getItem('ipt.practice.desktop') ?? 'all'; } catch { /* Storage is optional. */ }
  if (!setting || !window.PracticeCatalogue) return;
  const selected = new Set(setting.split(',').map(s => s.trim()));
  const panes = new Map();
  for (const {id, tasks} of PracticeCatalogue.groups) {
    if (!['speaking','writing','listening'].includes(id)) continue;
    for (const {route} of tasks) {
      if (!selected.has('all') && !selected.has(route)) continue;
      panes.set(route, id === 'speaking' ? 'speakingPane' : id === 'listening' ? 'writingLabScreen'
        : route === 'swt' ? 'swtPane' : 'practiceScreen');
    }
  }
  if (!panes.size) return;

  const body = document.body;
  const desktop = matchMedia('(min-width: 1024px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const scoreSelector = '.practice-feedback-scores,.speaking-score-summary,#swtReadingEstimate .swt-writing-value';
  const seen = new WeakSet();
  let host, frame, pending, owner = false, focusOnly = false;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.dataset.practiceFullscreen = '';
  const active = () => focusOnly || (owner && document.fullscreenElement === body);
  function paint() {
    const on = active();
    body.toggleAttribute('data-practice-focus', !!host && on);
    const label = focusOnly ? 'Exit focus mode' : on ? 'Exit full screen' : 'Full screen';
    if (button.textContent !== label) button.textContent = label;
    button.setAttribute('aria-pressed', String(on));
    button.disabled = !!pending || !!(document.fullscreenElement && !on);
  }
  async function leave() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    focusOnly = false;
    if (owner && document.fullscreenElement === body) {
      try { await document.exitFullscreen(); } catch { /* Browser may already be exiting. */ }
    }
    if (document.fullscreenElement !== body) owner = false;
    paint();
    if (!active() && button.classList.contains('desktop-practice-corner')) button.remove();
  }
  function finish(request) {
    if (pending !== request) return;
    clearTimeout(request.timer);
    pending = null;
    owner = document.fullscreenElement === body;
    focusOnly = !!host && !document.fullscreenElement;
    paint();
    if (host && button.isConnected) button.focus({preventScroll:true});
  }
  button.addEventListener('click', async () => {
    if (active()) return leave();
    if (!host || pending || document.fullscreenElement || window.PortalExamMode?.isActive()) return;
    const request = {};
    pending = request;
    // Some embedded browsers neither reject nor fulfil the permission request.
    request.timer = setTimeout(() => finish(request), 1800);
    paint();
    try {
      await body.requestFullscreen();
      if (pending !== request && !pending && !owner && document.fullscreenElement === body) {
        // A cancelled or timed-out request was granted late.
        await document.exitFullscreen();
      }
    } catch { /* Denied requests use the same focus layout. */ }
    finish(request);
  });
  document.addEventListener('keydown', e => {
    if (focusOnly && e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) leave();
  });
  document.addEventListener('fullscreenchange', () => {
    if (pending && document.fullscreenElement === body) finish(pending);
    if (document.fullscreenElement !== body) owner = false;
    if (!active() && button.classList.contains('desktop-practice-corner')) button.remove();
    paint();
  });
  function decorate() {
    frame = null;
    if (!host) return;
    const dock = [...host.querySelectorAll('.practice-question-actions')].find(el => el.getClientRects().length);
    // Keep an exit available even if the question list replaces the toolbar.
    const target = dock || (active() ? host : null);
    if (!target) button.remove();
    button.classList.toggle('desktop-practice-corner', !dock);
    if (target && button.parentNode !== target) target.append(button);
    paint();
    // Reuse the portal's lazy waveform only for the already released review audio.
    // The timed player and its replay restrictions are outside this container.
    if (host.id === 'writingLabScreen' && window.PortalUx?.recording) {
      const question = host.querySelector('.results .practice-feedback-question');
      if (question?.querySelector('audio[controls]') && !question.querySelector('.portal-ux-wave')) {
        window.PortalUx.recording(question);
        const panel = question.querySelector('.portal-ux-wave');
        if (panel) {
          panel.dataset.practiceWave = '';
          panel.querySelector('summary').textContent = 'Explore the question recording';
        }
      }
    }
    if (reduced.matches) return;
    for (const score of host.querySelectorAll(scoreSelector)) {
      if (seen.has(score) || !score.getClientRects().length || !score.animate) continue;
      seen.add(score);
      // Animate a decorative line only. The authoritative result stays visible.
      score.animate([{backgroundSize:'0% 3px'}, {backgroundSize:'100% 3px'}],
        {duration:2200, easing:'cubic-bezier(.2,.65,.3,1)'});
    }
  }
  function schedule() {
    if (!frame && host) frame = requestAnimationFrame(decorate);
  }
  const changes = new MutationObserver(records => {
    if (records.some(r => r.type === 'attributes' ||
        [...r.addedNodes,...r.removedNodes].some(n => n.nodeType === 1 && n !== button))) schedule();
  });
  function sync() {
    const route = body.dataset.section;
    const pane = desktop.matches && panes.has(route) && !body.classList.contains('portal-exam-active')
      && !window.PortalExamMode?.isActive() && document.getElementById(panes.get(route));
    if (!host && !pane) return;
    if (host === pane && body.dataset.practiceDesktop === route) return;
    changes.disconnect();
    const wave = host?.querySelector('[data-practice-wave]');
    if (wave) {
      wave.remove();
      window.PortalUx?.cleanup?.();
    }
    if (frame) cancelAnimationFrame(frame);
    frame = null;
    button.remove();
    host = pane || null;
    if (!host) {
      delete body.dataset.practiceDesktop;
      leave();
      return;
    }
    body.dataset.practiceDesktop = route;
    changes.observe(host, {subtree:true,childList:true,attributes:true,attributeFilter:['hidden','data-view']});
    schedule();
  }
  new MutationObserver(sync).observe(body,{attributes:true,attributeFilter:['data-section','class']});
  desktop.addEventListener('change',sync);
  sync();
})();
