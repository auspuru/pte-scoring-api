// Decorative only. Read the final displayed fraction, never derive a grade.
(() => {
  'use strict';
  const targets = [
    '#swtReadingEstimate .swt-writing-value',
    '#speaking-score-cards .speaking-metric-value',
    '.sm-review-score-strip .sm-trait-score strong',
    '.practice-results .practice-feedback-outcome strong',
    '.results .practice-feedback-outcome strong',
    '.sst-score-strip > div:first-child dd',
    '.ipr-overall',
    '.ipr-traits .ipr-trait:not(.ipr-trait-pending)'
  ].join(',');
  const pending = new Set();
  let frame;
  // A long prompt or saved scroll position must not consume the animation.
  const visible = typeof IntersectionObserver === 'function' && new IntersectionObserver(entries => {
    for (const {target, isIntersecting, intersectionRatio} of entries) {
      if (!isIntersecting || intersectionRatio < 0.5) continue;
      visible.unobserve(target);
      if (target.hasAttribute('data-review-arc')) target.setAttribute('data-score-visible','');
    }
  }, {threshold:0.5});
  function decorate(node) {
    const value = node.querySelector('strong');
    const unit = node.querySelector('small:not(.ipr-trait-detail)');
    const label = value && unit ? value.textContent + unit.textContent : node.textContent;
    const match = label.trim().match(/^(?:Task mark\s*)?(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (!match || +match[2] <= 0 || +match[1] > +match[2]) {
      if (visible) visible.unobserve(node);
      node.removeAttribute('data-score-visible');
      node.removeAttribute('data-review-arc');
      node.style.removeProperty('--review-fill');
      return;
    }
    const fill = +match[1] / +match[2] * 360 + 'deg';
    if (node.style.getPropertyValue('--review-fill') === fill) return;
    node.style.setProperty('--review-fill', fill);
    node.setAttribute('data-review-arc', '');
    node.removeAttribute('data-score-visible');
    if (visible) visible.observe(node);
    else node.setAttribute('data-score-visible','');
  }
  function collect(root) {
    if (root.nodeType !== 1) return;
    if (root.matches(targets)) pending.add(root);
    for (const node of root.querySelectorAll(targets)) pending.add(node);
  }
  function flush() {
    frame = 0;
    for (const node of pending) if (node.isConnected) decorate(node);
    pending.clear();
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      const parent = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      const score = parent?.closest(targets);
      if (score) pending.add(score);
      for (const node of record.addedNodes) collect(node);
      if (visible) for (const node of record.removedNodes) {
        if (node.nodeType!==1 || node.isConnected) continue;
        visible.unobserve(node);
        for (const score of node.querySelectorAll('[data-review-arc]')) visible.unobserve(score);
      }
    }
    if (pending.size && !frame) frame = requestAnimationFrame(flush);
  });
  collect(document.body);
  flush();
  observer.observe(document.body, {subtree:true, childList:true, characterData:true});
})();
