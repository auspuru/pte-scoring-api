'use strict';

const report = require('./public/writing-lab-report');
const list = value => Array.isArray(value) ? value : [];
const clean = value => typeof value === 'string' ? value.trim() : '';
const excerpt = text => text.match(/^\S+(?:\s+\S+){0,14}/u)?.[0] || '';
const card = (kind, quote, source, why, revision, drill) => ({ kind, quote, source, why, revision, drill });

function dictation(q, answer, result) {
  // Use the engine's sequence alignment and tie-breaking. Never reinterpret saved credit.
  const check = require('./writing-lab-scoring').gradeDictation(q, answer);
  if (check.total !== result.total || check.maximum !== result.maximum || !check.maximum) return [];
  const ref = clean(q.text);
  const words = check.wordFeedback;
  const first = words.findIndex(w => !w.correct);
  const score = check.total + ' of ' + check.maximum + ' reference words matched in order.';
  if (first < 0) {
    const extra = check.extraWords.join(' ');
    return [card(extra ? 'optional' : 'strength', answer, ref, score,
      extra ? 'For a cleaner transcript, omit the extra words “' + extra + '”. You already earned full credit.' : '',
      'Listen once more and type the sentence from memory.')];
  }
  let end = first + 1;
  while (end < words.length && !words[end].correct) end++;
  const gap = words.slice(first, end).map(w => w.word).join(' ');
  const phrase = words.slice(Math.max(0, first - 2), end + 2).map(w => w.word).join(' ');
  return [card('issue', answer, ref, score + ' The first unmatched part is “' + gap + '” at word ' + (first + 1) + '.',
    'Rebuild this part as “' + phrase + '”.', 'Replay “' + phrase + '”, then type the full sentence once without looking.')];
}

const drills = {
  grammar: 'Read the corrected clause aloud, then write another sentence with the same structure.',
  spelling: 'Cover the correction and type the corrected word twice from memory.',
  vocabulary: 'Use the corrected expression in another sentence on the same topic.',
  coherence: 'Read the two adjacent sentences together. State how the second follows from the first.',
  linguistic: 'Rewrite the quoted idea in one different sentence structure while keeping its meaning.'
};

function cardsFor(q, answer, result) {
  if (!['swt','sst','essay','wfd'].includes(q?.type) || typeof answer !== 'string' ||
      !result || report.needsReview(result, q)) return [];
  answer = answer.trim();
  if (q.type === 'wfd') return dictation(q, answer, result);
  const source = clean(q.text);
  const essay = q.type === 'essay';
  const lead = excerpt(answer);
  const full = result.total === result.maximum;
  const scores = result.scores || {};
  const max = result.maxima || {};
  const short = trait => Number.isFinite(scores[trait]) && scores[trait] < max[trait];
  const practice = essay ? 'Underline the part of the prompt you are answering. Add one sentence explaining why your example supports your position.'
    : 'State the central claim aloud, then explain how one supporting detail connects to it.';
  const goal = {swt:'one complete sentence of 5–75 words', sst:'50–70 words', essay:'200–300 words'}[q.type];
  if (!answer) return [card('issue','','','No response was submitted.', 'Aim for ' + goal + '.', practice)];
  const cards = [];
  if (!full && (result.gated || short('form'))) {
    const reason = list(result.reasons).map(clean).filter(Boolean).join(' ');
    const count = result.wordCount ?? answer.split(/\s+/).length;
    if (result.gated && (result.scoreGate?.status==='zero_content' || /central message|main meaning|off.topic|irrelevant/i.test(reason))) {
      return [card('issue',lead,excerpt(source),reason,
        essay ? 'Answer the prompt directly in your opening sentence.' : 'State the main point before adding supporting detail.', practice)];
    }
    cards.push(card('issue',lead,'',reason || 'Your response contains ' + count + ' words.',
      'Aim for ' + goal + '.', practice));
    if (result.gated) return cards;
  }
  const formCard = cards[0];
  const findings = [...list(result.feedbackIssues), ...list(result.errors),
    ...list(result.optionalRefinements).map(f=>({...f,priority:'optional'}))];
  for (const f of findings) {
    if (!f) continue;
    const quote = clean(f.evidence?.essayQuote || f.phrase);
    const prompt = clean(f.evidence?.promptQuote);
    const why = clean(f.explanation);
    const revision = clean(f.suggestedChange || f.correction);
    if ((!quote && !prompt) || (quote && !answer.includes(quote)) || (prompt && !source.includes(prompt))
        || !why || !revision || revision === quote) continue;
    const trait = f.trait || f.type;
    const optional = full || f.affectsScore === false || f.affects_score === false || f.priority === 'optional' ||
      (Number.isFinite(max[trait]) && !short(trait));
    cards.push(card(optional ? 'optional' : short(trait) ? 'issue' : 'development',
      quote, prompt, why, revision, drills[trait] ||
      (essay ? practice : 'Replace the quoted wording, then check that the revised sentence preserves the source meaning.')));
  }
  if (!full && short('content')) {
    const partial = list(result.sstCoverage?.ideas).find(i => i?.status === 'partial' && clean(i.main)
      && clean(i.evidence) && answer.includes(i.evidence));
    if (partial) cards.push(card('development',partial.evidence,source.includes(partial.main) ? partial.main : '',
      'This part conveys some of the idea. Compare it with the reviewed lecture point below.',
      partial.main, 'Replay this section and express the connection in one short sentence.'));
    const next = clean(result.summary_assessment?.next_step);
    if (next && clean(result.feedback?.content)) cards.push(card('development','','',result.feedback.content,next,practice));
  }
  if (full) cards.unshift(card('strength',lead,'',clean(list(result.strengths)[0]) ||
    'You earned full credit on this task.', '', essay ? 'Outline the reasoning in your strongest paragraph from memory.'
      : 'Cover the source and retell the same idea in your own words.'));
  const rank = {issue:0,development:1,strength:2,optional:3};
  const selected = [];
  for (const c of cards.sort((a,b) => rank[a.kind]-rank[b.kind])) {
    if (selected.some(prev => prev.kind !== 'strength' && prev !== formCard && c.quote && prev.quote &&
        (c.quote.includes(prev.quote) || prev.quote.includes(c.quote)))) continue;
    selected.push(c);
  }
  if (!full && selected.every(c => c.kind === 'optional')) {
    const trait = Object.keys(max).find(short);
    if (!trait) return selected.slice(0,3);
    const evidence = list(result.scoringEvidence?.developmentEvidence).find(q=>clean(q) && answer.includes(q));
    const focus = trait==='coherence' && evidence ? evidence : '';
    selected.unshift(card('development',focus,'',trait[0].toUpperCase()+trait.slice(1)+' received '+scores[trait]+'/'+max[trait]+'.',
      clean(result.feedback?.[trait]) || clean(list(result.improvements)[0]), practice));
  }
  return selected.slice(0,3);
}
module.exports = { cardsFor };
