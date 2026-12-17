'use strict';

const {MAXIMA} = require('./public/essay-scoring');

// Only project freshly verified standalone grades. Do not rescore saved work.
function withPracticeQuality(result) {
  if (!result?.scores || result.ai_feedback_degraded || result.score_provisional) return result;
  const project = quality => {
    const raw = Math.min(90, 10 + 80 * quality);
    return {...result, practiceQuality:{version:'1.4', raw, score:Math.round(raw)}};
  };
  const gate = result.scoreGate?.status;
  if (gate === 'zero_form' || gate === 'zero_content') return project(0);
  const s = result.scores;
  const coverage = result.promptCoverage;
  if (gate !== 'valid' || !Array.isArray(coverage) || !coverage.length ||
      !Object.entries(MAXIMA).every(([key,max]) => Number.isInteger(s[key]) && s[key]>=0 && s[key]<=max)) return result;
  if (!s.form || !s.content || result.taskRelevance?.status === 'off_topic') return project(0);

  // Use the assessor's verified prompt links, not keyword overlap or length.
  // A local grammar slip is never evidence of an unrelated argument.
  const credit = {addressed:1, partial:0.5, missing:0};
  if (!coverage.every(item => Object.hasOwn(credit,item?.status))) return result;
  const addressed = coverage.reduce((sum,item) => sum + credit[item.status],0) / coverage.length;
  const majorGap = Array.isArray(result.feedbackIssues) && result.feedbackIssues.some(issue =>
    issue?.category === 'reasoning' && issue.priority === 'major' && issue.affectsScore === true);
  const development = (s.content / 6) * (0.75 + 0.25 * addressed) * (majorGap ? 0.9 : 1);
  const relevance = result.taskRelevance?.status === 'minimal' ? Math.min(development,1/6) : development;

  // Organisation and expression help communicate an argument. Their influence
  // falls with relevance so fluent filler cannot substitute for an argument.
  const expression = 0.35*s.coherence/6 + 0.30*s.linguistic/6 + 0.15*s.vocabulary/2
    + 0.12*s.grammar/2 + 0.08*s.spelling/2;
  return project((0.5*relevance + 0.5*Math.sqrt(relevance)*expression) * (0.8 + 0.2*s.form/2));
}

module.exports = {withPracticeQuality};
