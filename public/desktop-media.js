// Display only. Existing practice players remain the sole source of time and phase.
(function () {
  'use strict';
  function install() {
    const body = document.body;
    const selector = '#speaking-clock, #lab .exam-header #timer, #timerDisplay, #practiceTimerElapsed';
    const clocks = new Map();
    function clear(node) {
      node.removeAttribute('data-desktop-ring');
      node.style.removeProperty('--desktop-clock-fill');
      clocks.delete(node);
    }
    function draw(node) {
      const match = /^(\d+):([0-5]\d)$/.exec(node.textContent.trim());
      if (!match || (node.id === 'timerDisplay' &&
          document.getElementById('timerToggle')?.getAttribute('aria-pressed') === 'false')) {
        if (clocks.has(node)) clear(node);
        return;
      }
      const seconds = Number(match[1]) * 60 + Number(match[2]);
      const speaking = node.id === 'speaking-clock';
      const phase = speaking ? document.getElementById('speaking-phase')?.textContent : '';
      const essay = node.id === 'practiceTimerElapsed';
      const elapsed = essay && node.parentElement.querySelector('.practice-timer-target')?.textContent.includes('/');
      const last = clocks.get(node);
      // Variable durations use the first visible value of each phase, including resumed practice.
      const start = last?.phase === phase ? last?.duration : 0;
      const duration = essay ? 1200 : node.id === 'timerDisplay' ? 600 : Math.max(1, start || 0, seconds);
      const left = elapsed ? duration - seconds : seconds;
      const fill = Math.max(0, Math.min(100, 100 * left / duration)).toFixed(2) + '%';
      const state = left <= Math.min(60, duration / 5) ? 'low' : 'running';
      if (last?.fill !== fill) node.style.setProperty('--desktop-clock-fill', fill);
      if (last?.state !== state) node.setAttribute('data-desktop-ring', state);
      clocks.set(node, { phase, duration, fill, state });
    }
    const shownInstructions = new WeakSet();
    function refresh() {
      if (route === 'speaking-di') {
        const help = body.querySelector('#speakingPane .portal-layout-help:has(> .speaking-intro)');
        if (help && !shownInstructions.has(help)) {
          shownInstructions.add(help);
          help.open = true;
        }
      }
      for (const node of clocks.keys()) if (!node.isConnected) clear(node);
      body.querySelectorAll(selector).forEach(draw);
    }
    // The renderer replaces entire cards as well as individual text nodes.
    const updates = new MutationObserver(refresh);
    let route;
    function routeChanged() {
      const current = body.getAttribute("data-practice-desktop");
      if (current === route) return;
      route = current;
      updates.disconnect();
      for (const node of clocks.keys()) clear(node);
      if (!body.hasAttribute('data-practice-desktop')) return;
      refresh();
      updates.observe(body, {subtree:true, childList:true, characterData:true,
        attributes:true, attributeFilter:['aria-pressed']});
    }
    new MutationObserver(routeChanged).observe(body, {attributes:true, attributeFilter:['data-practice-desktop']});
    routeChanged();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once:true });
  else install();
})();
