(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./writing-lab-report'));
  else root.WritingV12Report = factory(root.WritingLabReport);
})(typeof window === 'object' ? window : this, function(report) {
  'use strict';

  function project(summary, attempt, questions = attempt?.questions) {
    if (attempt?.kind !== 'mock' || attempt.module !== 'writing' || attempt.status !== 'submitted' ||
        !summary.weighting?.fullProfile) return summary;
    if (attempt.writingV12Fallback === true) return {...summary, writingV12Fallback:true};
    const saved = attempt.writingV12;
    if (!saved && !attempt.writingV12Pending && !attempt.writingV12Enabled) return summary;
    const pending = () => ({...summary, score90:null, writingV12Pending:true, weighting:null,
      byType:summary.byType.map(g=>({...g,score90:null}))});
    if (!summary.complete || attempt.writingV12Pending || saved?.version !== '1.2' ||
        !Number.isInteger(saved.score90) || saved.score90 < 10 || saved.score90 > 90 ||
        !Array.isArray(saved.items) || saved.items.length !== questions.length) return pending();
    const quality = new Map();
    for (const item of saved.items) {
      if (!Number.isInteger(item?.index) || !questions[item.index] || quality.has(item.index) ||
          !Number.isFinite(item.quality90) || item.quality90 < 0 || item.quality90 > 90) return pending();
      quality.set(item.index,item.quality90);
    }
    const byType = summary.byType.map(group=>{
      const {type, label, marked, count, total, maximum} = group;
      const value = type === 'wfd' ? 90*total/maximum :
        questions.reduce((sum,q,i)=>sum+(q.type===type ? quality.get(i) : 0),0)/count;
      return {type,label,marked,count,total,maximum,score90:Math.round(value)};
    });
    return {...summary, score90:saved.score90, byType, weighting:null, writingV12:true,
      itemQuality90:questions.map((_,i)=>Math.round(quality.get(i)))};
  }
  function summarize(questions,results,attempt) {
    return project(report.summarize(questions,results,attempt),attempt,questions);
  }
  return {project,summarize};
});
