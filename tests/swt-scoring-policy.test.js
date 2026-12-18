'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const policy = require('../swt-scoring-policy');
const fixtures = require('./swt-meaning-fixtures.json');
const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

// These are deterministic policy/integration checks using human-labelled
// semantic assessments. They do not claim to test a live model's judgments.
function judgment(fixture = fixtures[1], changes = {}) {
  return {
    sentence_complete: true, content_score: 4, summary_assessment: structuredClone(fixture.assessment),
    per_idea_scores: { what: 1, why: 1, how: 1, result: 1 },
    grammar_score: 2, vocabulary_score: 2, grammar_annotations: [],
    vocabulary_annotations: [], cohesion: 'strong', source: 'claude', ...changes
  };
}

function annotation(phrase, fix, impact = 'none', effect = '') {
  return { phrase, fix, meaning_impact: impact, meaning_effect: effect,
    severity: 'major', type: 'grammar', rationale: 'Suggested light correction.' };
}

test('Smart quotes and pasted whitespace preserve the score and retain exact original citations', () => {
  const normal = "Caffeine improves bees' memory of flower scents, supporting pollination and plant survival.";
  const original = normal.replace(/ /g, '\u00a0 ').replace("bees'", 'bees’');
  const raw = judgment();
  Object.assign(raw.summary_assessment, { main_idea_evidence: "Caffeine improves bees' memory of flower scents",
    supporting_evidence: ['supporting pollination and plant survival'] });
  raw.grammar_annotations = [annotation("bees' memory", 'the memory of bees')];
  const result = policy.applyScoringPolicy(raw, original);
  assert.equal(result.needs_semantic_review, false);
  assert.equal(result.content_score, 4);
  assert.equal(result.grammar_score, 2);
  assert(original.includes(result.grammar_annotations[0].phrase));
  assert(original.includes(result.summary_assessment.main_idea_evidence));
  raw.summary_assessment.main_idea_evidence = 'Caffeine damages memory and prevents pollination';
  const fabricated = policy.applyScoringPolicy(raw, original);
  assert.equal(fabricated.needs_semantic_review, true);
  assert(fabricated.assessment_issues.includes('main_idea_evidence'));
});

function functionSource(name) {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf('\n}', start) + 2;
  assert(start >= 0 && end > start, `Missing server function ${name}`);
  return source.slice(start, end);
}

async function grade(fixture, semanticJudgment, { passageId, getPassage, queuedSwt=false } = {}) {
  let route;
  const context = {
    require: require('node:module').createRequire(path.resolve('server.js')),
    openaiSummaryProvider:{configuration:{model:'fixture'}},
    ...policy, swtSourceIdentity: policy.sourceIdentity, swtItemScore90: policy.itemScore90,
    annotationEvidence: require('../swt-feedback-evidence').annotationEvidence,
    SwtForm: require('../swt-form-policy'), SWT_SCORING_CRITERIA: policy.SCORING_CRITERIA,
    SWT_CONTENT_MAX: 4, SWT_MAX_RAW: 9, DEBUG: false,
    EXTERNAL_SPELLCHECK_ENABLED: false,
    console, setTimeout, clearTimeout,
    app: { post: (_, handler) => { route = handler; } },
    PassageAPI: { getById: getPassage }, studentPassage: require('../swt-reference').studentPassage,
    detectVerbatim: () => ({ verbatimRate: 0, isVerbatim: false, longestRun: 0 }),
    analyzeSwaps: () => ({ safeSwaps: [], structuralChanges: [], dangerousSwaps: [],
      safeSwapCount: 0, structuralCount: 0, dangerousSwapCount: 0,
      totalParaphraseCredit: 0, academicWordsUsed: [], novelWords: [], novelWordRate: 0 }),
    detectFirstPerson: () => ({ detected: false, isProblematic: false, hasPerspectiveShift: false, issues: [] }),
    checkSpelling: () => ({ count: 1, errors: ['recieved'],
      suggestions: [{ misspelled: 'recieved', suggestion: 'received' }] }),
    judgeWrittenSummary: async () => semanticJudgment && structuredClone(semanticJudgment),
    stripHtml: text => text,
    checkKeyPoint: () => ({ present: true }),
    estimateSkillContributions: () => ({}),
    generateVocabSuggestions: () => []
  };
  vm.createContext(context);
  const functions = ['clampNumber', 'roundToTenth', 'countKeyElements', 'coverageToContentScore',
    'validateForm', 'buildFeedbackCard', 'checkGrammar', 'grammarScoreFromJudgment', 'scoreVocabulary',
    'rawToPTEDynamic', 'rawToBandDynamic', 'pteToRaw', 'buildPenaltiesList',
    'detectStrongLocalContradiction', 'judgeContentLocal', 'swtReviewAnnotations'];
  vm.runInContext(functions.map(functionSource).join('\n'), context);
  const start = source.indexOf("async function gradePracticeSwt(");
  const end = source.indexOf('// Friendly config route', start);
  vm.runInContext(source.slice(start, end), context);
  let response;
  let status = 200;
  const version=[policy.POLICY_VERSION,'fixture',...Object.values(policy.sourceIdentity(fixture.passage,
    {key:{},sample:fixture.summary}))].join(':');
  await route({ queuedSwt, body: { version, text: fixture.summary, type: 'swt', prompt: fixture.passage, passageId,
    keyPoints: { what: 'Main message', why: 'Reason', how: 'Mechanism', result: 'Conclusion' } } },
  { status(code) { status = code; return this; }, json(body) { response = body; return this; } });
  assert.equal(status, 200, JSON.stringify(response));
  return response;
}

test('Standalone grading returns the passage reference used for the assessment when the bank changes', async () => {
  const fixture = fixtures[1];
  const original = { id: 'snapshot-test', text: fixture.passage, title: 'First version',
    keyElements: { what: 'First version idea' }, sampleResponse: fixture.summary };
  const revised = { ...original, text: 'A different source for the same question.', title: 'Second version',
    keyElements: { what: 'Second version idea' }, sampleResponse: 'Another reference.' };
  let reads = 0;
  const result = await grade(fixture, judgment(fixture), { passageId: original.id,
    getPassage: async () => ++reads === 1 ? original : revised });
  assert.equal(reads, 1);
  assert.equal(result.passage_current.title, original.title);
  assert.equal(result.passage_current.sampleResponse, original.sampleResponse);
  assert.equal(result.passage_current.keyElements.what, original.keyElements.what);
  assert.equal(result.source_identity.passage_sha256, policy.sourceIdentity(original.text).passage_sha256);
});

for (const fixture of fixtures) {
  test(`${fixture.topic}: supplied full-score assessment reaches 9/9 through the grading route`, async () => {
    const result = await grade(fixture, judgment(fixture));
    assert.equal(result.trait_scores.content, 4);
    assert.equal(result.trait_scores.grammar, 2);
    assert.equal(result.trait_scores.vocabulary, 2);
    assert.equal(result.raw_score, 9);
    assert.equal(result.band, 'Band 9');
    assert.equal(result.score_provisional, false);
  });
}

test('An optional geothermal wording correction stays out of current student feedback', async () => {
  // Supplied semantic labels test policy/presentation, not model accuracy.
  // The live fixtures separately exercise how Claude interprets the sentence.
  const cases = require('./fixtures/swt-grammar-regressions');
  const { build, presentation } = require('../public/swt-feedback');
  for (const c of cases.slice(0, 2)) {
    const raw = judgment();
    raw.content_score = 3;
    Object.assign(raw.summary_assessment, {
      main_idea_evidence: 'geothermal energy is the solution for increasing energy demands',
      supporting_evidence: ["60% of Kenya's power comes from hydroelectric sources but these are proving increasingly unreliable", 'water is converted into steam'],
      relationship_explanation: 'The response preserves demand, unreliable hydropower and the heat-to-steam mechanism.',
      synthesis: { quality: 'partial', evidence: 'locals have been utilizing geothermal energy for centuries in various ways',
        explanation: 'The local-use detail makes the summary less focused.' }
    });
    raw.practice = require('../swt-practice-v14').verified({
      practice_percent:88,practice_excerpt:raw.summary_assessment.main_idea_evidence,
      practice_action:'Keep the heat-to-steam explanation.'
    },c.text,3);
    raw.grammar_annotations = c === cases[0] ? [annotation('which used to', 'which is used to')] : [];
    const result = await grade({ summary: c.text, passage: c.p.text }, raw);
    assert.equal(result.trait_scores.grammar, 2);
    assert.equal(result.trait_scores.content, 3, 'Optional grammar advice must not force full Content');
    assert.equal(result.overall_score, 79);
    const feedback = build(result);
    assert(!feedback.priorities.some(x => /grammar/i.test(x.title)));
    assert.deepEqual(feedback.optional, []);
    assert.equal(presentation(result).estimate, 79);
  }
});

test('Clear grammar and vocabulary errors each cost one mark and retain their explanation', async () => {
  const summary = 'The results shows that bees remember flower scents, so the researchers did a decision to study pollination.';
  const raw = judgment();
  Object.assign(raw.summary_assessment, {
    main_idea_evidence: 'bees remember flower scents',
    supporting_evidence: ['the researchers did a decision to study pollination'],
    synthesis: { quality: 'effective', explanation: 'The answer links the finding to the decision.' }
  });
  raw.grammar_annotations = [{ ...annotation('The results shows', 'The results show'), type: 'grammar_error',
    rationale: 'Results means more than one, so use show.' }];
  raw.vocabulary_annotations = [{ ...annotation('did a decision', 'made a decision'), type: 'vocabulary_error',
    rationale: 'We say make a decision.' }];
  const current = policy.applyScoringPolicy(raw, summary);
  assert.equal(current.grammar_score, 1);
  assert.equal(current.vocabulary_score, 1);
  assert.equal(current.grammar_annotations[0].meaning_effect, 'Results means more than one, so use show.');
  assert.equal(policy.applyScoringPolicy(current, summary).grammar_score, 1);
  const previous = policy.previousPolicy.applyScoringPolicy(raw, summary);
  assert.equal(previous.grammar_score, 2);
  assert.equal(previous.vocabulary_score, 2);

  raw.vocabulary_annotations[0].meaning_impact = 'obscured';
  raw.vocabulary_annotations[0].meaning_effect = 'The word choice leaves the decision unclear.';
  assert.equal(policy.applyScoringPolicy(raw, summary).vocabulary_score, 0);
  raw.vocabulary_annotations[0].phrase = 'words absent from the answer';
  assert.equal(policy.applyScoringPolicy(raw, summary).vocabulary_score, 2);
});

test('The standalone result reports the actual assessment model without changing reviewed feedback', async () => {
  const raw = judgment(); raw.assessment_model = 'claude-sonnet-4-6';
  const result = await grade(fixtures[1],raw);
  assert.equal(result.scoring_model,'claude-sonnet-4-6');
  assert.equal(result.content_details.notes,raw.summary_assessment.relationship_explanation);
  assert.equal(result.trait_scores.content,4);
});

test('Explicit discontinued geothermal operation remains a meaning error even with valid grammar', async () => {
  const c = require('./fixtures/swt-grammar-regressions')[2];
  const raw = judgment(); raw.content_score = 2;
  Object.assign(raw.summary_assessment, { main_idea_accurate: false,
    main_idea_evidence: 'East Africa can no longer use geothermal heat to generate electricity',
    supporting_evidence: ['underground steam formerly drove turbines but no longer does'],
    relationships_clear: false, material_meaning_change: true,
    relationship_explanation: 'The passage presents an available mechanism; the response explicitly claims it no longer works.',
    synthesis: { quality: 'limited', evidence: c.text, explanation: 'The central proposition is contradicted.' }
  });
  const result = await grade({ summary: c.text, passage: c.p.text }, raw);
  assert.equal(result.trait_scores.grammar, 2);
  assert.equal(result.trait_scores.content, 2);
  assert(result.overall_score <= 65);
});

test('Article, agreement and spelling feedback never deduct marks without meaning impact', async () => {
  const fixture = fixtures[3];
  const result = await grade(fixture, judgment(fixture, {
    grammar_score: 1,
    grammar_annotations: [annotation('Brain clears', 'The brain clears'),
      annotation('an significant aspect', 'a significant aspect')]
  }));
  assert.equal(result.trait_scores.grammar, 2);
  assert.equal(result.raw_score, 9);
  assert(result.grammar_details.grammar_annotations.every(a => a.affects_score === false));
  assert(result.grammar_details.grammar_annotations.every(a => /no score deduction/.test(a.rationale)));
});

test('Standalone feedback retains complete corrections and their exact submitted spans', async () => {
  const fixture = fixtures[1];
  const words = fixture.summary.match(/\S+/g);
  const fix = 'a detailed correction '.repeat(12).trim();
  const reason = 'A detailed explanation of the correction. '.repeat(15).trim();
  const corrections = words.slice(0, 24).map((phrase, index) => ({
    ...annotation(phrase, fix, 'changed', reason),
    type: 'grammar_error', rationale: reason, phrase_span: [index + 1, index + 1]
  }));
  const validVocab = { ...annotation(words[24], fix), type: 'vocabulary_error',
    rationale: reason, phrase_span: [25, 25] };
  const result = await grade(fixture, judgment(fixture, {
    grammar_annotations: [...corrections, { ...corrections[0], phrase_span: [2, 2] }],
    vocabulary_annotations: [validVocab, { ...validVocab, phrase_span: [1000, 1000] }]
  }));
  const grammar = result.grammar_details.grammar_annotations;
  const vocabulary = result.vocabulary_details.vocabulary_annotations;
  assert.equal(grammar.length, 24);
  assert.equal(vocabulary.length, 1);
  assert.equal(grammar[23].phrase, words[23]);
  assert.equal(grammar[11].phrase, 'caffeine');
  assert.deepEqual(grammar[23].phrase_span, [24, 24]);
  assert.equal(grammar[23].fix, fix);
  assert.equal(grammar[23].meaning_effect, reason);
  assert.equal(vocabulary[0].rationale, reason);
  assert.equal(result.trait_scores.grammar, 1);
  assert.equal(result.trait_scores.vocabulary, 1);
});

test('Caffeine wording is optional feedback when the causal message remains intact', async () => {
  const fixture = fixtures[1];
  const result = await grade(fixture, judgment(fixture, {
    vocabulary_score: 1.5, synonym_appropriateness: 'some_inappropriate',
    vocabulary_annotations: [annotation('the smell of caffeine', 'caffeine in nectar')]
  }));
  assert.equal(result.trait_scores.vocabulary, 2);
  assert.equal(result.raw_score, 9);
});

test('One relevant support is sufficient; checklist counts cannot block a connected summary', async () => {
  const fixture = fixtures[1];
  const j = judgment(fixture, { content_score: 3, per_idea_scores: { what: 1, why: 0, how: 0, result: 0 } });
  j.summary_assessment.supporting_evidence = [fixture.assessment.supporting_evidence[0]];
  const result = await grade(fixture, j);
  assert.equal(result.trait_scores.content, 4);
  assert.equal(result.raw_score, 9);
});

test('Missing cause lowers content even when every diagnostic idea is marked present', async () => {
  const fixture = { ...fixtures[1], summary: 'Caffeine is useful for bees and certain plants, and researchers are excited; therefore, this improves pollination and plant survival.' };
  const j = judgment(fixture);
  j.summary_assessment.main_idea_evidence = 'Caffeine is useful for bees and certain plants';
  j.summary_assessment.supporting_evidence = ['this improves pollination and plant survival'];
  j.summary_assessment.missing_dependencies = [{ effect: 'this improves pollination',
    missing_context: 'Caffeine improves flower-scent memory and subsequent flower visits.',
    explanation: 'The summary does not explain what changes in bees or how pollination follows.' }];
  j.summary_assessment.relationships_clear = false;
  j.summary_assessment.relationship_explanation = j.summary_assessment.missing_dependencies[0].explanation;
  const result = await grade(fixture, j);
  assert(result.trait_scores.content < 4);
  assert.equal(result.trait_scores.grammar, 2);
  assert.equal(result.raw_score, Object.values({ content: result.trait_scores.content,
    form: result.trait_scores.form, grammar: result.trait_scores.grammar,
    vocabulary: result.trait_scores.vocabulary }).reduce((a, b) => a + b, 0));
  assert.notEqual(result.band, 'Band 9');
});

test('Contradiction and missing conclusion cannot be rescued by idea counts', () => {
  for (const change of [{ material_meaning_change: true }, { main_idea_accurate: false },
    { conclusion_status: 'missing' }, { conclusion_status: 'incorrect' }]) {
    const j = judgment();
    Object.assign(j.summary_assessment, change);
    assert(policy.applyScoringPolicy(j, fixtures[1].summary).content_score < 4);
  }
});

test('The grading route keeps an evidenced synthesis cap despite complete idea coverage and correct language', async () => {
  for (const [quality, expected] of [['partial', 3], ['limited', 2]]) {
    const fixture = fixtures[1], j = judgment(fixture);
    j.summary_assessment.synthesis = { quality, evidence: fixture.assessment.main_idea_evidence,
      explanation: 'Labelled synthesis limitation: the selected excerpt is not efficiently integrated with the other ideas.' };
    const result = await grade(fixture, j);
    assert.equal(result.trait_scores.content, expected);
    assert.equal(result.raw_score, expected + 5);
    assert.equal(result.trait_scores.grammar, 2);
    assert.equal(result.trait_scores.vocabulary, 2);
    assert.equal(result.content_details.full_content_eligible, false);
    assert.equal(result.content_details.summary_assessment.synthesis.quality, quality);
    assert.equal(result.score_provisional, false);
  }
});

test('An opening-only response stays at most Content 1 even with an optimistic proposed score', () => {
  for (const mainAccurate of [true, false]) {
    const j = judgment();
    j.summary_assessment.main_idea_accurate = mainAccurate;
    j.summary_assessment.supporting_evidence = [];
    const result = policy.applyScoringPolicy(j, fixtures[1].summary);
    assert(result.content_score <= 1);
    assert.equal(result.grammar_score, 2);
    assert.equal(result.full_content_eligible, false);
  }
});

test('A connector-only edit cannot become a duplicate Grammar deduction', () => {
  const j = judgment(fixtures[1], { grammar_score: 1,
    grammar_annotations: [annotation('therefore, it is beneficial', 'additionally, it is beneficial', 'changed',
      'The preliminary judge alleged a causal meaning issue.')] });
  const result = policy.applyScoringPolicy(j, fixtures[1].summary);
  assert.equal(result.grammar_score, 2);
  assert.equal(result.grammar_annotations[0].affects_score, false);
});

test('A miscopied pronoun in a long evidence citation cannot lower an otherwise accurate London summary', () => {
  const summary = 'Although London faced historical setbacks and continues to struggle with high living costs and overloaded infrastructure, deregulation and regulatory advantages have allowed its financial center to surpass global rivals in fund management, foreign exchange trading, and secondary bonds.';
  const j = judgment();
  Object.assign(j.summary_assessment, {
    main_idea_evidence: "London's financial center to surpass global rivals in fund management, foreign exchange trading, and secondary bonds",
    supporting_evidence: ['deregulation and regulatory advantages have allowed its financial center to surpass global rivals']
  });
  const result = policy.applyScoringPolicy(j, summary);
  assert.equal(result.content_score, 4);
  assert.equal(result.needs_semantic_review, false);
  assert(summary.includes(result.summary_assessment.main_idea_evidence));
  j.summary_assessment.main_idea_evidence = 'Invented evidence that has no faithful equivalent anywhere in this student summary';
  const invented = policy.applyScoringPolicy(j, summary);
  assert.equal(invented.needs_semantic_review, true);
  assert.equal(invented.full_content_eligible, false);
});

test('Grammar meaning changes deduct independently of content omissions', async () => {
  const fixture = { ...fixtures[1], summary: 'Caffeine helps plants remember the bees, which improves pollination and survival.' };
  const j = judgment(fixture, { grammar_score: 1,
    grammar_annotations: [annotation('plants remember the bees', 'bees remember flower scents', 'changed',
      'The construction assigns remembering to plants instead of bees.')] });
  j.summary_assessment.main_idea_accurate = false;
  j.summary_assessment.material_meaning_change = true;
  const result = await grade(fixture, j);
  assert.equal(result.trait_scores.grammar, 1);
  assert(result.trait_scores.content < 4);
  assert.notEqual(result.band, 'Band 9');
});

test('A material word-choice error keeps its graded deduction rather than being forced to zero', async () => {
  const fixture = { ...fixtures[1], summary: fixtures[1].summary.replace('useful', 'harmful') };
  const j = judgment(fixture, { vocabulary_score: 1,
    vocabulary_annotations: [annotation('harmful', 'useful', 'changed', 'Harmful reverses the stated benefit to bees and plants.')] });
  j.summary_assessment.main_idea_accurate = false;
  j.summary_assessment.material_meaning_change = true;
  const result = await grade(fixture, j);
  assert.equal(result.trait_scores.vocabulary, 1);
  assert(result.trait_scores.content < 4);
});

test('Invented error quotations and severity labels cannot deduct grammar', () => {
  const j = judgment(fixtures[1], { grammar_score: 0,
    grammar_annotations: [annotation('words the student never wrote', 'correction', 'changed', 'Claimed meaning change.')] });
  assert.equal(policy.applyScoringPolicy(j, fixtures[1].summary).grammar_score, 2);
});

test('Missing semantic assessment is provisional and cannot earn full content', async () => {
  const j = judgment();
  delete j.summary_assessment;
  const result = await grade(fixtures[1], j);
  assert(result.trait_scores.content < 4);
  assert.equal(result.score_provisional, true);
  assert.notEqual(result.band, 'Band 9');
});

test('Unexplained claims of grammar meaning change require review rather than a certified top score', () => {
  const j = judgment(fixtures[3], { grammar_score: 0,
    grammar_annotations: [annotation('an significant aspect', 'a significant aspect', 'changed')] });
  const result = policy.applyScoringPolicy(j, fixtures[3].summary);
  assert.equal(result.grammar_score, 2);
  assert.equal(result.needs_semantic_review, true);
  assert.equal(result.full_content_eligible, false);
});

test('Offline fallback returns a usable conservative local score without pretending AI feedback exists', async () => {
  const result = await grade(fixtures[1], null);
  assert.equal(result.score_provisional, true);
  assert.equal(result.ai_feedback_degraded, true);
  assert.equal(result.mode, 'local');
  assert.equal(result.trait_scores.grammar, 2);
  assert(result.trait_scores.content < 4);
  assert(Number.isFinite(result.overall_score));
  assert.notEqual(result.band, 'Band 9');
});

test('Existing one-sentence and word-limit form gates still apply', async () => {
  for (const summary of ['Caffeine helps bees. It improves memory.', 'Caffeine helps bees',
    'CAFFEINE IMPROVES BEES MEMORY OF FLOWERS.',
    Array(76).fill('word').join(' ') + '.']) {
    const result = await grade({ ...fixtures[1], summary }, judgment());
    assert.equal(result.form_gate_triggered, true);
    assert.equal(result.raw_score, 0);
  }
});

test('Existing user benchmarks receive full local grammar for meaning-preserving slips', () => {
  const context = { roundToTenth: n => Math.round(n * 10) / 10,
    detectFirstPerson: () => ({}) };
  vm.createContext(context);
  vm.runInContext(functionSource('checkGrammar'), context);
  const existing = require('../passages.json').filter(p => p.officialCalibration);
  for (const passage of existing) {
    assert.equal(context.checkGrammar(passage.officialCalibration.response, passage.text).score, 2, passage.title);
  }
});

test('Content caps apply equally to PTE estimates and bands while raw totals stay honest', async () => {
  for (let content = 0; content <= 3; content++) {
    const j = judgment();
    j.content_score = content;
    j.summary_assessment.conclusion_status = 'missing';
    j.summary_assessment.relationships_clear = false;
    j.summary_assessment.missing_dependencies = [{ effect: 'the effect', missing_context: 'the necessary cause', explanation: 'The selected effect is disconnected.' }];
    const result = await grade(fixtures[1], j);
    assert.equal(result.trait_scores.content, content);
    assert.equal(result.raw_score, content === 0 ? 0 : content + 5);
    assert.equal(result.overall_score, [10, 38, 65, 79][content]);
    if (content === 0) {
      assert.equal(result.score_gate.status, 'zero_content');
      for (const trait of ['form', 'grammar', 'vocabulary']) assert.equal(result.trait_scores[trait], 0);
      assert.equal(result.diagnostic_trait_scores.form, 1);
      assert.equal(result.diagnostic_trait_scores.grammar, 2);
      assert.equal(result.diagnostic_trait_scores.vocabulary, 2);
    }
    assert.equal(result.band, ['Band 5', 'Band 6', 'Band 7', 'Band 8'][content]);
  }
});

test('Standalone practice uses the verified direct estimate independently of raw marks',async()=>{
  const {prepare,verified}=require('../swt-practice-v13');
  const format=require('../swt-judge-format');
  const request=prepare(format.request('Example passage','test',{checkSentence:true}));
  assert.ok(request.tools[0].input_schema.required.includes('practice_percent'));
  assert.ok(!format.request('Other task','test',{checkSentence:true}).tools[0].input_schema.required.includes('practice_percent'));
  const fixture=fixtures[1], quote=fixture.summary.split(' ').slice(0,3).join(' ');
  const raw={practice_excerpt:quote,practice_action:'Connect the finding to its cause.',practice_percent:74};
  assert.equal(verified(raw,fixture.summary,0).score,1);
  assert.equal(verified(raw,'Unrelated answer',3),null);
  assert.equal(verified({...raw,practice_percent:101},fixture.summary,3),null);
  const scores=[];
  const conflict=await grade(fixture,judgment(fixture,{practice:verified(raw,fixture.summary,4)}));
  assert.equal(conflict.practiceStandard.resolution,'midpoint');
  assert.equal(conflict.overall_score,76);
  assert.equal(conflict.raw_score,9);
  for(const practice_percent of [94,96]){
    const practice=verified({...raw,practice_percent},fixture.summary,4);
    const result=await grade(fixture,judgment(fixture,{practice}));
    assert.equal(result.practice_percent,practice_percent===94?94:100);
    assert.equal(result.practice_version,'1.4');
    assert.equal(result.item_score_90,practice_percent===94?85:90);
    assert.equal(result.overall_score,result.item_score_90);
    assert.equal(result.content_details.practice_quote,quote);
    scores.push(result.raw_score);
  }
  assert.equal(scores[0],scores[1]);
});

test('Standalone Luna request carries direct scoring and grounded advice in one call',async()=>{
 const provider=require('../mock-content-provider');
 const fixture=fixtures[1],raw=judgment(fixture);
 const quote=fixture.summary.split(' ').slice(0,4).join(' ');
 let calls=0;
 const openaiSummaryProvider=provider.createProvider({apiKey:'test',model:provider.LUNA_MODEL,fetch:async(url,init)=>{
   const input=JSON.parse(init.body);calls++;
   assert.equal(input.model,provider.LUNA_MODEL);
   assert.match(input.instructions,/Do not convert rubric totals/);
   assert.match(input.instructions,/standalone SWT V1.4/);
   assert.equal(JSON.parse(input.input[0].content).summary,fixture.summary);
   assert.match(input.instructions, /"assembly".*84–88 for practice_percent/);
   assert.ok(input.tools[0].parameters.required.includes('practice_excerpt'));
   return {ok:true,json:async()=>({status:'completed',output:[{type:'function_call',name:input.tools[0].name,
     status:'completed',arguments:JSON.stringify({...raw,practice_percent:74,practice_excerpt:quote,practice_action:'Explain the link.'})}]})};
 }});
 const judge=vm.runInNewContext('(async '+functionSource('judgeWrittenSummary')+')',{
   require:require('module').createRequire(path.resolve('server.js')),process:{env:{OPENAI_API_KEY:'test'}},
   openaiSummaryProvider,buildJudgingPrompt:policy.buildJudgingPrompt,formatKeyElementsHint:()=>'',POLICY_VERSION:policy.POLICY_VERSION
 });
 const result=await judge(fixture.summary,fixture.passage,{});
 assert.equal(calls,1);assert.equal(result.practice.score,67);
 assert.equal(result.practice.quote,quote);
});

test('Practice percentage scales once across the entire 1–90 display range',()=>{
 const {verified}=require('../swt-practice-v13');
 const grade=n=>verified({practice_percent:n,practice_excerpt:'Some words',practice_action:'Keep this connection.'},'Some words here.',3);
 for(const [n,expected] of [[0,1],[1,1],[5,5],[50,45],[73.8,66],[74,67],[75,68],[90,81],[100,90]])assert.equal(grade(n).score,expected);
 for(const n of [-1,101,NaN,Infinity,null,'74'])assert.equal(grade(n),null);
});

test('Independent work: the verified survey finding reaches the same score in grading and feedback', async () => {
  const passage = require('../content/user-swt-predictions-part1').find(p => p.id === 910108);
  const summary = 'Millions of people work independently, rather than in structured payroll jobs, and it has never been well measured in official statistics; moreover, to better understand the independent workforce the McKinsey Global Institute surveyed some 8,000 respondents across Europe and the United States and found that up to 162 million people engage in some form of independent work; furthermore, independent workers largely fit into four segments: free agents, casual earners, reluctants, and the financially strapped.';
  const fixture = { summary, passage: passage.text };
  const { materialiseEvidence } = require('../swt-judgment-service');
  const { verified } = require('../swt-practice-v14');
  const { presentation } = require('../public/swt-feedback');
  const quote = 'up to 162 million people';
  const action = 'Keep the survey finding and condense the four labels into the reasons people work independently.';
  const raw = judgment(fixture, { content_score: 3, source: 'openai', scoring_protocol: policy.POLICY_VERSION,
    summary_assessment: {
      main_idea_span: [1,21], main_idea_accurate: true, supporting_spans: [[23,57]],
      relationships_clear: true, material_meaning_change: false, missing_dependencies: [],
      conclusion_status: 'captured', synthesis_quality: 'assembly', synthesis_span: [59,74],
      relationship_explanation: 'The survey shows how widespread the work is. The final clause repeats the list of labels.'
    } });
  for (const [percent, expected] of [[71,70],[78,73],[79,75],[84,76],[88,79],[90,81]]) {
    const assessment = materialiseEvidence(raw, summary, passage.text);
    assessment.practice = verified({practice_percent:percent, practice_excerpt:quote, practice_action:action}, summary, 3);
    const result = await grade(fixture, assessment, {passageId:passage.id, getPassage:async () => passage});
    assert.equal(result.word_count, 74);
    assert.equal(result.score_provisional, false);
    assert.equal(result.trait_scores.content, 3);
    assert.equal(result.raw_score, 8);
    assert.equal(result.content_details.summary_assessment.synthesis.quality, 'assembly');
    assert.equal(result.content_details.practice_action, action);
    assert.equal(result.practiceStandard.status, 'ready');
    assert.equal(result.practiceStandard.display, expected);
    assert.equal(result.item_score_90, expected);
    assert.equal(result.overall_score, expected);
    assert.equal(result.feedback_card.verdict.pte, expected);
    assert.equal(presentation(result).score, expected);
    assert.equal(result.penalties_applied.some(p => p.type === 'content_gate'), false);
    assert.equal(result.practice_estimate_90,undefined);
    assert.equal(Math.round(result.practice_percent * 0.9), expected);
  }
});

test('An SWT save belongs to the signed-in learner and returns the recorded timestamp', async t => {
  const f = await require('./helpers/auth-server').fixture(t);
  const username = 'summary-test';
  const registration = await f.request('/api/test/seed-account', {
    username, email:'summary@example.test', password:'Synthetic-pass-123'
  });
  const token = registration.body.token;
  assert.ok(token);
  const { passages } = (await f.request('/api/passages')).body;
  const passage = passages.find(p => p.id === 910108) || passages[0];
  const payload = { type:'swt', passageId:passage.id, prompt:passage.text,
    text:'Researchers surveyed workers to estimate how many people earn income independently.' };
  const submit = userId => f.request('/api/grade', {...payload,userId}, token);
  assert.equal((await submit('other-user')).status, 403);
  const unavailable = await submit(username);
  assert.equal(unavailable.status,422);
  assert.equal(unavailable.body.item_score_90,undefined);
  // This deterministic form result is complete without an external examiner.
  payload.text='Too short.';
  const response = await submit(username);
  assert.equal(response.body.raw_score,0);
  assert.equal(response.body.item_score_90,1);
  assert.equal(response.status, 200);
  assert.equal(response.body.saved, true);
  assert.ok(Number.isFinite(Date.parse(response.body.saved_at)));
  const profile = (await f.request('/api/sync/'+username,undefined,token)).body.data;
  assert.equal(profile.stats.totalAttempts, 1);
  assert.equal(profile.history[passage.id][0].timestamp, response.body.saved_at);
  assert.equal(profile.history[passage.id][0].text, payload.text);
});

test('Queued SWT produces identical marks and feedback from identical evidence',async()=>{
  const fixture=fixtures[1];
  const options={passageId:2,getPassage:async()=>({id:2,text:fixture.passage,
    keyElements:{},title:'Synthetic',sampleResponse:fixture.summary})};
  for(const content_score of [2,4]){
    const direct=await grade(fixture,judgment(fixture,{content_score}),options);
    const queued=await grade(fixture,judgment(fixture,{content_score}),{...options,queuedSwt:true});
    assert.deepEqual(JSON.parse(JSON.stringify(queued)),JSON.parse(JSON.stringify(direct)));
  }
});

test('SWT practice caps both initial and retry calls at two minutes',async()=>{
 const deadlines=[];
 const judge=vm.runInNewContext('(async '+functionSource('judgeWrittenSummary')+')',{
   require:require('module').createRequire(path.resolve('server.js')),process:{env:{OPENAI_API_KEY:'test'}},
   openaiSummaryProvider:{configuration:{model:'test'},call:async(_,options)=>{
     deadlines.push(options.timeoutMs);throw Error('synthetic provider timeout');
   }},buildJudgingPrompt:policy.buildJudgingPrompt,formatKeyElementsHint:()=>'',POLICY_VERSION:policy.POLICY_VERSION
 });
 for(const budget of [undefined,120000,124000]){
   await assert.rejects(judge(fixtures[1].summary,fixtures[1].passage,{},budget),/synthetic provider timeout/);
 }
 assert.deepEqual(deadlines,[120000,120000,120000]);
});
