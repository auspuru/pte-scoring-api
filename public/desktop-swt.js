// Project the existing review. Keep its actual nodes, source highlights, exact
// corrections, form gates, event handlers and draft state intact.
(() => {
  'use strict';
  const body=document.body;
  let screen;
  const opened=new Set();
  function restore() {
    for (const detail of opened) detail.open=false;
    opened.clear();
  }
  function update() {
    const active=body.dataset.section==='swt' && screen?.classList.contains('active');
    if (!active) return restore();
    // The native review renders the full saved list, including overlapping
    // corrections that cannot all be underlined in one sentence.
    for (const detail of opened) if (!screen.contains(detail)) opened.delete(detail);
    for (const detail of screen.querySelectorAll('.swt-scored-corrections details')) {
      if (!detail.open && !opened.has(detail)) {
        opened.add(detail);
        detail.open=true;
      }
    }
  }
  const review=new MutationObserver(update);
  function watch() {
    review.disconnect();
    const next=body.dataset.section==='swt' ? document.getElementById('swtResultsScreen') : null;
    if (screen!==next) restore();
    screen=next;
    if (!screen) return;
    review.observe(screen,{attributes:true,attributeFilter:['class'],childList:true,subtree:true});
    update();
  }
  new MutationObserver(watch).observe(body,{attributes:true,attributeFilter:['data-section']});
  watch();
})();
