// Supplementary visuals only. The original stimulus always takes precedence.
(() => {
  const lectures = new Map([
    ['rl-1','trees'], ['rl-2','testing'], ['rl-3','museum'], ['rl-4','waste'], ['rl-5','surveys'],
    ['rl-user-20261104-us-economic-strength','economy'],
    ['rl-user-20261104-earth-mars','planets'],
    ['rl-user-20261104-neuron-intensity','neuron'],
    ['rl-user-20261104-science-scientist','science'],
    ['rl-user-20261125-booklet-012','turtle'],
    ['rl-user-20261125-booklet-039','pollution'],
    ['rl-user-20261125-booklet-001','biology'],
    ['rl-user-20261125-booklet-004','climate'],
    ['rl-user-20261125-booklet-021','happiness'],
    ['rl-user-20261125-booklet-006','software'],
    ['rl-user-20261123-152','music'], ['rl-user-20261123-163','invention'],
    ['rl-user-20261123-064','wind'], ['rl-user-20261123-257','ageing'],
    ['rl-user-wages-debt','shopping'],
    ['rl-user-black-carbon','pollution'],
    ['rl-user-civilisation-ship','ship'],
    ['rl-user-morton-prince','psychology'],
    ['rl-user-20261104-government-blogging','surveys'],
    ['rl-user-20261104-dna-proteins','biology'],
    ['rl-user-20261104-chemical-labels','science'],
    ['rl-user-20261104-joseph-lister','science'],
    ['rl-user-20261123-587','cosmos'],
    ['rl-user-20261123-344','child'],
    ['rl-user-20261123-311','child'],
    ['rl-user-20261123-304','author'],
    ['rl-user-20261123-294','author'],
    ['rl-user-20261123-142','author'],
    ['rl-user-20261123-249','clouds'],
    ['rl-user-20261123-259','happiness'],
    ['rl-user-20261123-248','surveys'],
    ['rl-user-20261123-174','shopping'],
    ['rl-user-20261123-270','shopping'],
    ['rl-user-20261123-233','turtle'],
    ['rl-user-20261123-147','pollution'],
    ['rl-user-20261123-139','cosmos'],
    ['rl-user-20261123-123','child'],
    ['rl-user-20261123-072','science'],
    ['rl-user-20261125-booklet-053','clouds'],
    ['fm1-rl-01','museum'], ['fm1-rl-02','waste'],
    ['fm2-rl-01','shopping'], ['fm2-rl-02','ship'],
    ['fm3-rl-01','pollution'], ['fm3-rl-02','psychology'],
    ['fm4-rl-01','cosmos'], ['fm4-rl-02','child'],
    ['fm5-rl-01','author'], ['fm5-rl-02','clouds'],
    ['lm1-rl-01','trees'], ['lm1-rl-02','testing'],
    ['lm2-rl-01','museum'], ['lm2-rl-02','waste'],
    ['lm3-rl-01','surveys'], ['lm3-rl-02','testing']
  ]);
  window.examVisual = q => {
    if (q.image || q.imageUrl) return '';
    if (q.type === 'sgd') return '<img class="exam-visual" src="/assets/exam-discussion.webp" alt="Three people in discussion">';
    const photo = q.type === 'rl' && lectures.get(q.id);
    return photo ? '<img class="exam-visual" src="/exam-lectures/'+photo+'.webp" alt="">' : '';
  };
})();
