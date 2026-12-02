'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createJudgmentService } = require('../swt-judgment-service');
const { applyScoringPolicy } = require('../swt-scoring-policy');
const fixture = require('./swt-meaning-fixtures.json')[1];
const good = () => ({ content_score: 4, summary_assessment: structuredClone(fixture.assessment),
  sentence_complete: true, sentence_evidence: '', sentence_reason: '',
  grammar_score: 2, vocabulary_score: 2, grammar_annotations: [], vocabulary_annotations: [], cohesion: 'strong' });
const service = (call, extra = {}) => createJudgmentService({ call,
  buildPrompt: (text, source, ideas) => JSON.stringify({ text, source, ideas }), policyVersion: 'test',
  isComplete: (j, text) => !applyScoringPolicy(j, text).needs_semantic_review,
  validationIssues: (j, text) => applyScoringPolicy(j, text).assessment_issues, ...extra });
const invoke = svc => svc.judge(fixture.summary, fixture.passage, 'diagnostic ideas');

test('Student and sample requests for the same response share one complete assessment', async () => {
  let calls = 0;
  const svc = service(async () => { calls++; await Promise.resolve(); return good(); });
  const [student, reference] = await Promise.all([invoke(svc), invoke(svc)]);
  assert.deepEqual(student, reference);
  assert.equal(calls, 2);
  student.summary_assessment.relationships_clear = false;
  const repeat = await invoke(svc);
  assert.equal(repeat.summary_assessment.relationships_clear, true, 'Route mutations must not contaminate the cache');
  assert.equal(calls, 2);
});

test('Changed passage, diagnostics or rubric cannot reuse an old assessment', async () => {
  let calls = 0;
  const svc = service(async () => { calls++; return good(); });
  await invoke(svc);
  await svc.judge(fixture.summary, fixture.passage + ' New information.', 'diagnostic ideas');
  await svc.judge(fixture.summary, fixture.passage, 'updated ideas');
  assert.equal(calls, 6);
  const other = service(async () => good(), { policyVersion: 'new' });
  assert.notEqual(svc.keyFor('a', 'b', 'c'), other.keyFor('a', 'b', 'c'));
});

test('An undisputed first score stays pending until the second assessment finishes', async () => {
  let release, started;
  const secondStarted = new Promise(resolve => { started = resolve; });
  const second = new Promise(resolve => { release = resolve; });
  let calls = 0, finished = false;
  const svc = service(async () => {
    if (++calls === 1) return good();
    started(); return second;
  });
  const task = invoke(svc).then(result => { finished = true; return result; });
  await secondStarted;
  assert.equal(finished, false);
  release(good());
  assert.equal((await task).consistency_reviewed, true);
  assert.equal(calls, 2);
});

test('A disputed relationship gets an independent review, not an automatic full-score override', async () => {
  const disputed = good();
  Object.assign(disputed.summary_assessment, { relationships_clear: false, material_meaning_change: true });
  disputed.content_score = 2;
  let calls = 0;
  const svc = service(async prompt => {
    calls++;
    if (calls === 1) return disputed;
    assert.match(prompt, calls === 2 ? /SECOND-PASS CONSISTENCY CHECK/ : /INTERPRETATION DISPUTE/);
    return good();
  });
  const result = await invoke(svc);
  assert.equal(calls, 3);
  assert.equal(result.consistency_reviewed, true);
  assert.equal(applyScoringPolicy(result, fixture.summary).content_score, 4);
});

test('A genuine missing cause confirmed by the review stays below full content', async () => {
  const disputed = good();
  Object.assign(disputed.summary_assessment, { relationships_clear: false,
    missing_dependencies: [{ effect: 'pollination', missing_context: 'The necessary memory mechanism is missing.', explanation:'Pollination needs its causal mechanism in the selected claim.' }] });
  disputed.content_score = 3;
  let calls = 0;
  const svc = service(async () => { calls++; return disputed; });
  const result = applyScoringPolicy(await invoke(svc), fixture.summary);
  assert.equal(calls, 2);
  assert.equal(result.content_score, 3);
  assert.equal(result.grammar_score, 2);
  assert.equal(result.full_content_eligible, false);
});

test('material meaning disputes use the stronger reviewer without adding a paid call or forcing a score', async () => {
  const disputed=good();disputed.content_score=2;
  disputed.summary_assessment.material_meaning_change=true;
  disputed.summary_assessment.relationships_clear=false;
  const stages=[];
  const svc=service(async (prompt,timeout,options)=>{stages.push(options);return disputed;});
  const result=applyScoringPolicy(await invoke(svc),fixture.summary);
  assert.equal(stages.length,2);
  assert.equal(stages[0].semanticReassessment,false);
  assert.equal(stages[1].semanticReassessment,true);
  assert.equal(result.content_score,2);
  assert.equal(result.needs_semantic_review,false);
});

test('Unavailable second review is provisional and is not cached as a confirmed deduction', async () => {
  const disputed = good(); disputed.summary_assessment.relationships_clear = false;
  let calls = 0;
  const svc = service(async () => { calls++; return calls % 3 === 1 ? disputed : null; });
  const result = applyScoringPolicy(await invoke(svc), fixture.summary);
  assert.equal(result.needs_semantic_review, true);
  assert.equal(result.full_content_eligible, false);
  await invoke(svc);
  assert.equal(calls, 6);
});

test('A failed primary call recovers and still receives the independent review in one submission', async () => {
  let calls = 0;
  const svc = service(async () => { calls++; return calls === 1 ? null : calls === 2 ? {} : good(); });
  const result = await invoke(svc);
  assert.equal(result.consistency_reviewed, true);
  assert.equal(applyScoringPolicy(result, fixture.summary).needs_semantic_review, false);
  await invoke(svc);
  await invoke(svc);
  await invoke(svc);
  assert.equal(calls, 3);
});

test('An unresponsive provider is aborted within one budget and cannot leave the next attempt stuck', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  let calls = 0, blocked = true, signal;
  const svc = service(async (prompt, timeout, options) => {
    calls++; signal = options.signal;
    return blocked ? new Promise(() => {}) : good();
  }, { totalTimeoutMs: 25 });
  const pending = Promise.all([invoke(svc), invoke(svc)]);
  await Promise.resolve();
  assert.equal(calls, 1);
  // Real timers can fire just before the millisecond deadline. Advance the
  // clock and timer together so this tests budget exhaustion deterministically.
  t.mock.timers.tick(25);
  const [a, b] = await pending;
  assert.equal(a, null); assert.equal(b, null);
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
  assert.equal(Date.now(), 25);
  blocked = false;
  assert.equal((await invoke(svc)).content_score, 4);
  assert.equal(calls, 3);
});

test('A recovered primary still receives an independent review of its genuine deduction', async () => {
  let calls = 0;
  const disputed = good(); disputed.summary_assessment.relationships_clear = false;
  const svc = service(async () => ++calls === 1 ? null : disputed);
  const result = await invoke(svc);
  assert.equal(calls, 3);
  assert.equal(result.consistency_reviewed, true);
  assert.equal(applyScoringPolicy(result, fixture.summary).needs_semantic_review, false);
  assert.equal(applyScoringPolicy(result, fixture.summary).content_score, 3);
});

test('Missing review annotations recover before returning or caching the final result', async () => {
  let calls = 0;
  const broken = good(); delete broken.grammar_annotations; delete broken.vocabulary_annotations;
  const svc = service(async prompt => {
    calls++;
    if (calls === 2) return broken;
    if (calls === 3) assert.match(prompt, /Correct these invalid fields: grammar_annotations, vocabulary_annotations/);
    return good();
  });
  const result = await invoke(svc);
  assert.equal(calls, 3);
  assert.equal(result.consistency_reviewed, true);
  assert.equal(applyScoringPolicy(result, fixture.summary).needs_semantic_review, false);
  await invoke(svc); assert.equal(calls, 3);
});

test('Both stages can recover once, but repeated invalid reviews stop within four calls', async () => {
  let calls = 0;
  const broken = good(); broken.grammar_annotations = [{ phrase: 'invented evidence' }];
  const svc = service(async () => ++calls === 1 ? null : calls === 2 ? good() : broken);
  const result = await invoke(svc);
  assert.equal(calls, 4);
  assert.equal(result.review_unavailable, true);
  assert.equal(applyScoringPolicy(result, fixture.summary).needs_semantic_review, true);
});

test('An individual timeout leaves room for recovery and review inside the shared deadline', async () => {
  let calls = 0, firstSignal;
  const svc = service(async (prompt, timeout, { signal }) => {
    if (++calls === 1) { firstSignal = signal; return new Promise(() => {}); }
    return good();
  }, { totalTimeoutMs: 300 });
  const result = await svc.judge(fixture.summary, fixture.passage, 'diagnostic ideas', 20);
  assert.equal(firstSignal.aborted, true);
  assert.equal(calls, 3);
  assert.equal(result.consistency_reviewed, true);
});

test('Provider configuration errors are not multiplied by the retry budget', async () => {
  let calls = 0;
  const svc = service(async () => { calls++; throw Object.assign(Error('Invalid schema'), { status: 400 }); });
  assert.equal(await invoke(svc), null); assert.equal(calls, 1);
});

test('Formatting differences preserve verified meaning across both required assessments', async () => {
  let calls = 0;
  const svc = service(async () => { calls++; return good(); });
  const spaced = fixture.summary.replace(/ /g, '  ');
  const result = applyScoringPolicy(await svc.judge(spaced, fixture.passage, 'diagnostic ideas'), spaced);
  assert.equal(calls, 2);
  assert.equal(result.needs_semantic_review, false);
  assert.equal(result.content_score, 4);
  assert(spaced.includes(result.summary_assessment.main_idea_evidence));
  assert(result.summary_assessment.supporting_evidence.every(quote => spaced.includes(quote)));
});

test('Expired and evicted entries cause a fresh assessment', async () => {
  let calls = 0;
  const svc = service(async () => { calls++; return good(); }, { ttlMs: -1 });
  await invoke(svc); await invoke(svc);
  assert.equal(calls, 4);
  const bounded = service(async () => { calls++; return good(); }, { maxEntries: 1 });
  await invoke(bounded);
  await bounded.judge(fixture.summary, fixture.passage, 'different hints');
  await invoke(bounded);
  assert.equal(calls, 10);
});

test('Meaning-changing language allegations are reviewed even when content was marked complete', async () => {
  const j = good();
  j.grammar_annotations = [{ phrase: 'the smell of caffeine', fix: 'caffeine in nectar',
    meaning_impact: 'changed', meaning_effect: 'A preliminary alleged ambiguity.' }];
  let calls = 0;
  const svc = service(async () => ++calls === 1 ? j : good());
  const result = await invoke(svc);
  assert.equal(calls, 3);
  assert.equal(applyScoringPolicy(result, fixture.summary).grammar_score, 2);
});

test('Paraphrased evidence triggers a fresh exact-quote check instead of a false Content deduction', async () => {
  const malformed = good();
  malformed.summary_assessment.main_idea_evidence = 'The main idea [has been] paraphrased by the judge';
  assert.equal(applyScoringPolicy(malformed, fixture.summary).needs_semantic_review, true);
  let calls = 0;
  const svc = service(async prompt => {
    if (++calls === 1) return malformed;
    assert.match(prompt, /Correct these invalid fields: main_idea_evidence/);
    return good();
  });
  const corrected = applyScoringPolicy(await invoke(svc), fixture.summary);
  assert.equal(calls, 2);
  assert.equal(corrected.needs_semantic_review, false);
  assert.equal(corrected.content_score, 4);
});

function indexed(j, summary=fixture.summary) {
  const words=[...summary.matchAll(/\S+/g)];
  const span=quote=>{
    const start=summary.indexOf(quote),end=start+quote.length;
    assert(start>=0);
    return [words.findIndex(w=>w.index<=start&&w.index+w[0].length>start)+1,words.findIndex(w=>w.index<end&&w.index+w[0].length>=end)+1];
  };
  const result=structuredClone(j),a=result.summary_assessment;
  a.main_idea_span=span(a.main_idea_evidence);a.supporting_spans=a.supporting_evidence.map(span);
  return result;
}

test('Indexed citations repair the repeated supporting-evidence failure without changing judgments or traits',async()=>{
  let calls=0;
  const disputed=good();disputed.summary_assessment.relationships_clear=false;
  const reviewed=indexed(good());reviewed.summary_assessment.supporting_evidence=['The judge retyped this incorrectly.'];
  const svc=service(async prompt=>{
    calls++;assert.match(prompt,/Student word data/);
    return calls===1?disputed:reviewed;
  });
  const result=await invoke(svc),actual=applyScoringPolicy(result,fixture.summary),expected=applyScoringPolicy(good(),fixture.summary);
  assert.equal(calls,3);assert(result.consistency_reviewed);assert.equal(actual.needs_semantic_review,false);
  assert(actual.summary_assessment.supporting_evidence.every(quote=>fixture.summary.includes(quote)));
  assert.equal(actual.summary_assessment.supporting_evidence.length,expected.summary_assessment.supporting_evidence.length);
  assert.equal(actual.content_score,expected.content_score);assert.equal(actual.grammar_score,expected.grammar_score);assert.equal(actual.vocabulary_score,expected.vocabulary_score);
  await invoke(svc);assert.equal(calls,3,'Only the complete, verified assessment may be cached');
});

test('Indexed citations preserve original whitespace and cannot fabricate or silently drop invalid evidence',()=>{
  const {materialiseEvidence}=require('../swt-judgment-service');
  const summary='Trees  cool\ncities while protecting residents.';
  const result=materialiseEvidence({summary_assessment:{main_idea_span:[1,3],supporting_spans:[[4,6]]}},summary);
  assert.equal(result.summary_assessment.main_idea_evidence,'Trees  cool\ncities');
  assert.deepEqual(result.summary_assessment.supporting_evidence,['while protecting residents.']);
  for(const span of [[0,3],[3,2],[1,99],[1.5,2],['1',3],[1],null]){
    const j=indexed(good());j.summary_assessment.supporting_spans=[span];
    const checked=applyScoringPolicy(materialiseEvidence(j,fixture.summary),fixture.summary);
    assert.equal(checked.needs_semantic_review,true);assert(checked.assessment_issues.includes('supporting_evidence'));
  }
  const broken=indexed(good());broken.summary_assessment.supporting_spans='bad';
  assert(applyScoringPolicy(materialiseEvidence(broken,fixture.summary),fixture.summary).needs_semantic_review);
});

test('Indexed evidence retains genuine omissions and language deductions rather than forcing full marks',async()=>{
  const deduction=good();deduction.content_score=3;
  deduction.summary_assessment.relationships_clear=false;
  deduction.summary_assessment.missing_dependencies=[{effect:'pollination',missing_context:'The mechanism is missing.',explanation:'The selected effect lacks its necessary mechanism.'}];
  const svc=service(async()=>indexed(deduction));
  const actual=applyScoringPolicy(await invoke(svc),fixture.summary),expected=applyScoringPolicy(deduction,fixture.summary);
  assert.equal(actual.needs_semantic_review,false);assert.equal(actual.content_score,expected.content_score);
  assert.equal(actual.full_content_eligible,false);assert.equal(actual.grammar_score,expected.grammar_score);
});
