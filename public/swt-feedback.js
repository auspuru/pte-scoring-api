/* Shared, deterministic presentation of SWT feedback. No scoring decisions here. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SwtStudentFeedback = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const list = value => Array.isArray(value) ? value : [];
  // Normalise spacing without discarding the end of an explanation or repair.
  // These cards expand with their text, including saved assessment feedback.
  const compact = value => clean(value).replace(/\s+/g, ' ');
  const deductionsOnly = data => data.language_feedback === 'deductions-only' || data.scoring_version === '20.3.18';
  function build(data) {
    const traits = data.trait_scores || {};
    const content = data.content_details || {};
    const assessment = content.summary_assessment || {};
    const synthesis = assessment.synthesis || {};
    const fragments = synthesis.quality === 'fragments';
    const synthesisNeedsWork = ['partial', 'limited', 'assembly', 'fragments'].includes(synthesis.quality);
    const grammar = list((data.grammar_details || {}).grammar_annotations);
    const vocabulary = list((data.vocabulary_details || {}).vocabulary_annotations);
    const provisional = data.score_provisional === true
      || (!data.form_gate_triggered && (data.mode === 'local' || content.source === 'local_fallback'));
    const degraded = data.ai_feedback_degraded === true;
    const contentGated = data.content_gate_triggered === true || (data.score_gate || {}).status === 'zero_content'
      || (Number(traits.content) === 0 && Number(traits.form) >= 1);
    const formValid = contentGated || Number(traits.form) >= 1;
    const semanticFull = content.full_content_eligible === true
      || (content.full_content_eligible == null
        && assessment.relationships_clear === true
        && !list(assessment.missing_dependencies).length
        && ['captured', 'clearly_implied', 'not_applicable'].includes(assessment.conclusion_status));
    const contentFull = formValid && !contentGated && Number(traits.content) >= (traits.content_max || 4);
    const full = contentFull && !provisional && semanticFull && !synthesisNeedsWork
      && Number(traits.grammar) >= 2 && Number(traits.vocabulary) >= 2;
    const correctionOnly = deductionsOnly(data);
    const priorities = [];
    const optional = [];
    const add = (title, detail) => priorities.push({ title, detail: compact(detail) });
    const languageDetail = (annotations, fallback) => {
      const issues = annotations.filter(a => a && a.affects_score === true && clean(a.meaning_effect));
      return compact(issues.slice(0, 2).map(a => '“' + clean(a.phrase) + '” → “' + clean(a.fix) + '”. ' + clean(a.meaning_effect)).join(' ') || fallback);
    };
    if (!formValid) {
      add('Make it one sentence within 5–75 words', clean((data.form_details || {}).reason || data.form_reason) || 'Join your ideas into one complete sentence, check the word count, and end with sentence punctuation.');
    } else if (contentGated) {
      add('Capture the passage’s central message', clean(assessment.next_step) || clean(content.feedback_note) || clean(content.notes) || 'Re-read the passage and state its main claim accurately. Content 0 awards no task points; this does not mean every language trait contains errors.');
    } else if (provisional) {
      add('Request a complete assessment', 'The meaning and connections could not be fully assessed. Please try again.');
    } else {
      if (Number(traits.content) < (traits.content_max || 4)) {
        const dependencies = list(assessment.missing_dependencies).filter(d => d && clean(d.missing_context));
        if (fragments) {
          add('Turn the separate phrases into one clear claim',
            clean(synthesis.explanation) || 'Choose the main idea and connect it to the most important supporting idea in one sentence.');
        } else if (dependencies.length) {
          const first = dependencies[0];
          add('Connect the idea to its missing context',
            (clean(first.effect) ? '“' + compact(first.effect) + '” needs this context: ' : '') + clean(first.missing_context));
        } else if (synthesisNeedsWork) {
          add('Combine and briefly rephrase the main ideas',
            clean(synthesis.explanation) || 'Combine the main ideas in a short clause and keep accurate source terms.');
        } else {
          add(['missing', 'incorrect'].includes(assessment.conclusion_status) ? 'Include the passage’s final message' : 'Strengthen the main idea and its connections',
            clean(assessment.relationship_explanation) || clean(content.feedback_note) || clean(content.notes) || 'Check how your supporting ideas connect to the main message. Include any context those ideas depend on.');
        }
      }
      if (Number(traits.grammar) < 2) add(correctionOnly ? 'Correct the grammar error' : 'Correct the grammar affecting meaning',
        languageDetail(grammar, correctionOnly ? 'See the grammar corrections in your feedback.' : 'Review the quoted wording in your feedback. A deduction should identify how the sentence changes or obscures the intended meaning.'));
      if (Number(traits.vocabulary) < 2) add(correctionOnly ? 'Correct the word choice' : 'Use wording that preserves the meaning',
        languageDetail(vocabulary, correctionOnly ? 'See the word-choice corrections in your feedback.' : 'Review the quoted word choices against the passage. Replace any wording that changes the original message.'));
      if (full) add('Keep this approach', 'Your summary connects the essential ideas. Simple English and accurate source terms work well.');
      for (const a of correctionOnly ? [] : [...grammar, ...vocabulary]) {
        if (!a || a.affects_score !== false || !clean(a.phrase) || !clean(a.fix)) continue;
        if (optional.some(item => item.phrase === a.phrase && item.fix === a.fix)) continue;
        const reason = clean(a.meaning_effect) || clean(a.rationale).replace(/^Optional refinement\s*[—–-]\s*no score deduction\.\s*/i, '');
        if (reason) optional.push({ phrase: clean(a.phrase), fix: clean(a.fix), reason });
      }
    }
    const summary = !formValid ? 'The form requirements need attention before this response can receive a complete score.'
      : contentGated ? 'Content is 0, so no task points are awarded. Form and language diagnostics remain separate.'
      : provisional ? 'The assessment of meaning and connections is incomplete.'
      : degraded && data.mode === 'local' ? 'This score was produced by the local practice engine. Detailed AI semantic annotations are unavailable, but the local score remains usable.'
      : full ? 'Your summary connects the main message and its essential support.'
      : contentFull ? 'Your summary earned full Content.'
      : compact(clean(content.feedback_note) || clean(content.notes) || 'Review the priorities below to see what held this response back and what to change next.');
    return { summary, priorities: priorities.slice(0, 3), optional: optional.slice(0, 8), full, provisional, degraded, formValid, contentGated, contentFull };
  }
  // Recompute presentation from traits, including previously saved attempts.
  // Earlier V1.4 reviews discarded the independent percentage but retained
  // verified traits. Display the existing content-capped task conversion.
  // Never promote a local fallback, mutate history or write a new grade.
  const taskScore = (raw,content) => Math.min([10,38,65,79,90][content],Math.round(10 + raw / 9 * 80));
  function savedPracticeView(data,passageHash,text=data?.text) {
    const t=data?.trait_scores, d=data?.content_details;
    if (data?.practice_version!=='1.4' || data.practiceStandard?.status!=='review' ||
        data.practiceStandard.display!=null || data.item_score_90!=null || data.overall_score!=null ||
        data.score_provisional!==false || data.ai_feedback_degraded!==false || data.llm_used!==true ||
        data.mode!=='openai' || data.score_gate?.status!=='valid' || data.form_gate_triggered || data.content_gate_triggered ||
        !passageHash || data.source_identity?.passage_sha256!==passageHash ||
        !clean(text) || !clean(d?.practice_quote) || !text.includes(d.practice_quote) ||
        !clean(d.practice_action) || !clean(d.summary_assessment?.relationship_explanation) ||
        d.source!=='openai' || data.max_raw_score!==9 || t?.form!==1 ||
        !Number.isInteger(t.content) || t.content<1 || t.content>4) return data;
    for (const [name,max] of Object.entries({content:4,form:1,grammar:2,vocabulary:2})) {
      if (t[name+'_max']!==max || !Number.isFinite(t[name]) || t[name]<0 || t[name]>max) return data;
    }
    const raw=data.raw_score;
    if (!Number.isFinite(raw) || Math.abs(t.content+t.form+t.grammar+t.vocabulary-raw)>1e-6) return data;
    const score=Math.min(taskScore(raw,t.content),d.cohesion==='weak'?79:90);
    if (data.practice_estimate_90!=null && data.practice_estimate_90!==score) return data;
    return {...data,item_score_90:score,overall_score:score,
      practiceStandard:{status:'ready',display:score,resolution:'saved-traits'}};
  }
  // Never trust a historical band label or a raw total as proof of completeness.
  function presentation(data) {
    const feedback = build(data);
    const t = data.trait_scores || {};
    const contentDetails = data.content_details || {};
    const assessment = contentDetails.summary_assessment || {};
    const synthesisNeedsWork = ['partial', 'limited', 'assembly', 'fragments'].includes(assessment.synthesis?.quality);
    const content = Math.max(0, Math.min(4, Number(t.content) || 0));
    const raw = (!feedback.formValid || content === 0) ? 0 : ['content', 'form', 'grammar', 'vocabulary'].reduce((n, k) => n + (Number(t[k]) || 0), 0);
    const directOnly = data.practice_version === '1.4';
    const estimate = Number.isFinite(data.item_score_90) ? data.item_score_90
      : directOnly ? null
      : feedback.formValid ? taskScore(raw,Math.floor(content)) : 10;
    const fullEligible = !feedback.provisional && !synthesisNeedsWork && (contentDetails.full_content_eligible === true
      || (contentDetails.full_content_eligible == null && feedback.full
        && assessment.relationships_clear === true
        && !list(assessment.missing_dependencies).length));
    let headline = fullEligible ? 'Complete, well-connected summary' : 'Review the missing content or connection';
    if (!feedback.formValid) headline = 'Form requirements not met';
    else if (feedback.contentGated) headline = 'Content requirements not met';
    else if (feedback.provisional) headline = 'Assessment incomplete';
    else if (feedback.degraded && data.mode === 'local') headline = 'Local practice result';
    else if (feedback.contentFull && synthesisNeedsWork) headline = 'Full Content marks';
    else if (assessment.synthesis?.quality === 'fragments') headline = 'Connect the separate phrases into one clear claim';
    else if (content <= 1) headline = 'Incomplete summary — limited content';
    else if (directOnly && content >= 3 && synthesisNeedsWork) headline = 'Review how the main ideas connect';
    else if (synthesisNeedsWork) headline = 'Improve how you combine and rephrase the ideas';
    else if (content <= 2) headline = 'Incomplete summary — key ideas or connections missing';
    else if (content < 4) headline = 'Mostly complete — strengthen the missing connection';
    return { headline, score: feedback.provisional ? null : estimate, max: 90,
      label: 'Practice score', raw, estimate,
      secondary: data.practiceStandard?.status === 'review' ? 'See the task feedback for your marks.' : feedback.provisional ? 'Assessment incomplete — submit again for a confirmed result.'
        : feedback.degraded && data.mode === 'local' ? 'Local practice score. Detailed feedback is unavailable.'
        : 'For practice only. Pearson provides official PTE scores.' };
  }
  return { build, presentation, deductionsOnly, savedPracticeView };
});
