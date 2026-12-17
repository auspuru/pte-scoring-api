// Project the existing review. Keep its actual nodes, source highlights, exact
// corrections, form gates, event handlers and draft state intact.
(() => {
  'use strict';
  const body=document.body;
  let screen, placement;
  const opened=new Set();
  function restore() {
    if (placement) {
      const {source,marker,comparison,summary,label}=placement;
      if (source.parentNode===comparison && marker.isConnected) marker.replaceWith(source);
      else marker.remove();
      if (summary) summary.textContent=label;
      placement=null;
    }
    for (const detail of opened) detail.open=false;
    opened.clear();
  }
  function update() {
    const active=body.dataset.practiceDesktop==='swt' && screen?.classList.contains('active');
    if (!active) return restore();
    const source=screen.querySelector('.swt-result-passage');
    const comparison=screen.querySelector('#swtComparison');
    const answers=comparison?.querySelector(':scope > .swt-review-source-stack');
    if (placement && (placement.source!==source || placement.comparison!==comparison ||
        source.parentNode!==comparison || !answers)) restore();
    if (!placement && source && answers) {
      const marker=document.createComment('Original passage location');
      const summary=source.closest('.swt-reference')?.querySelector(':scope > summary');
      placement={marker,source,comparison,summary,label:summary?.textContent};
      source.before(marker);
      answers.before(source);
      if (summary) summary.textContent='Key phrases and source wording';
    }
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
    const next=body.dataset.practiceDesktop==='swt' ? document.getElementById('swtResultsScreen') : null;
    if (screen!==next) restore();
    screen=next;
    if (!screen) return;
    review.observe(screen,{attributes:true,attributeFilter:['class'],childList:true,subtree:true});
    update();
  }
  new MutationObserver(watch).observe(body,{attributes:true,attributeFilter:['data-practice-desktop']});
  watch();
})();
