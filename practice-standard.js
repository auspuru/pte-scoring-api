'use strict';

// Local practice only. The server passes fresh, validated assessments after form/content gates.
const floors = {swt:[9,4,7,3,8,4],essay:[26,6,19,4,23,5],sst:[12,4,8,3,10,4]};
const text = value => typeof value === 'string' && !!value.trim();
function review(reason='The assessment needs more evidence.') {
  return {status:'review',display:null,earned_standard:null,reason};
}
function place(task,estimate,raw,content,core,developed,reason,accurateAssembly=false) {
  const [max,cap,low,cLow,high,cHigh] = floors[task];
  if (!Number.isInteger(estimate) || estimate<1 || estimate>90 ||
      !Number.isInteger(content) || content<1 || content>cap ||
      !Number.isFinite(raw) || raw<content+1 || raw>max-cap+content ||
      (task!=='swt' && !Number.isInteger(raw)) ||
      typeof core!=='boolean' || typeof developed!=='boolean' || (developed&&!core) || !text(reason)) return review();
  const minimum = developed && raw>=high && content>=cHigh ? 85 :
    core && raw>=low && content>=cLow ? 69 : 1;
  const maximum = minimum===85 ? 90 : minimum===69 ? 84 : 68;
  // Full diagnostic marks plus corroborated high-band evidence can close the
  // last four points for any summary. Never inspect authorship or a sample key.
  const completeSummary = (task==='swt'||task==='sst') && minimum===85 &&
    raw===max && content===cap && estimate>=86;
  // Accurate assembly is in the upper part of the 69–84 practice band.
  // Compare the final adjustment to the original estimate exactly once.
  const lowerBound = task==='swt' && minimum===69 && accurateAssembly ? 75 : minimum;
  const display = completeSummary ? 90 : Math.max(lowerBound,Math.min(maximum,estimate));
  const standard = minimum===1?'below 69':minimum;
  // Keep existing within-band and small corrections. Only a former hold
  // reconciles two comparable /90 values, once, before publication.
  if (Math.abs(display-estimate)>4) {
    return {status:'ready',display:Math.round((display+estimate)/2),earned_standard:standard,
      resolution:'midpoint',reason};
  }
  return {status:'ready',display,earned_standard:standard,reason};
}
function swt(practice,grade,raw,content) {
  if (!Number.isInteger(practice?.initialContent) || practice.initialContent<1 || practice.initialContent>4) return review();
  const a=grade.summary_assessment;
  if (!a || !text(practice.quote) || !text(a.relationship_explanation) ||
      ![a.main_idea_accurate,a.relationships_clear,a.material_meaning_change,grade.sentence_complete].every(v=>typeof v==='boolean') ||
      (!Array.isArray(a.supporting_spans) && !Array.isArray(a.supporting_evidence)) || !Array.isArray(a.missing_dependencies)) return review();
  const core=grade.sentence_complete && a.main_idea_accurate && a.relationships_clear &&
    !a.material_meaning_change && a.conclusion_status!=='incorrect' &&
    (text(a.main_idea_evidence) || a.main_idea_span?.length===2) &&
    (a.supporting_evidence?.some(text) || a.supporting_spans?.some(s=>s?.length===2) || false);
  const synthesis=a.synthesis?.quality ?? a.synthesis_quality;
  const complete=!a.missing_dependencies.length &&
    ['captured','clearly_implied','not_applicable'].includes(a.conclusion_status);
  const developed=core && complete && synthesis==='effective';
  // Apply the existing assembly uplift only with corroborating evidence.
  const assemblyOnly=raw===8 && content===3 && synthesis==='assembly' && complete &&
    grade.sentence_complete && a.main_idea_accurate && !a.material_meaning_change;
  return place('swt',practice.score,raw,content,core,developed,a.relationship_explanation,
    assemblyOnly && core && grade.cohesion!=='weak');
}
function essay(result) {
  if (!result.practiceQuality || result.scoreGate?.status!=='valid' || !result.scores.content || !result.scores.form) return result;
  const coverage=result.promptCoverage;
  const examples=result.scoringEvidence?.developmentEvidence;
  const s=result.scores;
  let decision=review();
  const gap=result.feedbackIssues?.some(i=>i.category==='reasoning' && i.priority==='major' && i.affectsScore);
  if (coverage?.length && coverage.every(i=>i.status==='missing'||text(i.evidence)) &&
      text(result.taskRelevance?.evidence) && Array.isArray(examples) && examples.every(text) &&
      (!result.promptRequirements?.length || result.promptRequirements.length===coverage.length)) {
    const core=result.taskRelevance.status==='relevant' && coverage.every(i=>i.status==='addressed') && examples.length>0;
    const developed=core && !gap && s.coherence>=5 && examples.length>=coverage.length;
    decision=place('essay',result.practiceQuality.score,s.total,s.content,core,developed,
      [result.taskRelevance.evidence,...coverage.map(i=>i.evidence||i.requirement),...examples].join(' '));
  }
  const q=result.practiceQuality;
  return {...result,practiceStandard:decision,practiceQuality:decision.display===null?null:
    decision.display===q.score?q:{...q,score:decision.display,raw:decision.display}};
}
function sst(result,originalContent) {
  if (!result.sstV14 || result.gated) return result;
  const {meaning,links}=result.sstV14.ratings||{};
  const reason=result.feedback?.content;
  const core=meaning>=75 && links>=75;
  const developed=meaning>=95 && links>=95;
  const decision=!Number.isInteger(originalContent) || originalContent<1 || originalContent>4 ||
    ![meaning,links].every(v=>Number.isFinite(v) && v>=0 && v<=100) ||
    !text(reason) || reason.trim().split(/\s+/).length<3 ? review() :
    place('sst',result.itemScore90,result.total,result.scores?.content,core,developed,reason);
  return {...result,practiceStandard:decision,itemScore90:decision.display,
    sstV14:{...result.sstV14,quality90:decision.display}};
}
module.exports={place,swt,essay,sst};
