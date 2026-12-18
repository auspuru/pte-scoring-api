'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { loadPaper, digest, questionForPlayer, validatePaper } = require('../full-mock/paper');
const { duplicates, hash } = require('../full-mock/audit');
const adapters = require('../full-mock/adapters');
const assessment = require('../full-mock/assessment');
const session = require('../full-mock/session');
const { createStore } = require('../full-mock/store');
const { inputHash } = require('../full-mock/aggregation');
const writing = require('../content/writing-predictions-sep-2026');
const reading = require('../public/reading-predictions-sep-2026');
const speaking = require('../content/speaking-bank');
const previous = loadPaper('full-mock-1', 1), paper = loadPaper('full-mock-1', 2);
const root = path.resolve(__dirname, '..');
const changedTypes = new Set(['ra', 'rs', 'di', 'swt', 'essay', 'dropdown', 'wordbank', 'sst', 'wfd']);

test('Question selection preserves native graders, models, weights and timing; feedback is separately audited', () => {
  const before = require('../content/full-mock/question-content-compatible-sources.json');
  const after = require('../full-mock/audit').scoringSnapshot(root);
  assert.equal(digest(before), '97cebe2ecb2d51a2da15d0aea1004dbd33d7ab1c79ded0174afbc38893fbb458');
  const rtsAdditions = ['situation-content-policy-developed.js'];
  const rtsRevisions = ['speaking-scoring.js', 'speaking-judge-format.js'];
  const swtAdditions = ['content/swt-passage-guides.json', 'content/swt-publication-references.json', 'swt-legacy-policy.js',
    'swt-plain-samples.js', 'content/swt-plain-samples.json', 'swt-feedback-evidence.js'];
  const swtRevisions = ['swt-judge-format.js', 'swt-judgment-service.js', 'swt-reference.js', 'swt-scoring-policy.js', 'mock-content-assessment.js'];
  const transportRevisions = ['mock-content-provider.js'];
  const sstCoachingAdditions = ['content/sst-idea-guide.json', 'sst-coverage.js', 'sst-idea-guide.js', 'sst-vocabulary-policy.js'];
  const sstTranscriptReviewAdditions = ['content/sst-highlight-guide.json', 'sst-highlight-guide.js'];
  const fluencyAdditions = ['speaking-fluency.js', 'speaking-pearson-content.js', 'speaking-pearson-pronunciation.js', 'speaking-praat.js', 'scripts/measure-speaking-praat.py', 'requirements-speaking-praat.txt'];
  const lock = require('../content/full-mock/scoring-lock.json').snapshot;
  const writingRevisions = Object.keys(require('../content/full-mock/writing-descriptors-compatible-pins.json').currentFiles);
  const imageFeedbackRevisions = require('../content/full-mock/practice-image-feedback-compatible-pins.json').currentFiles;
  const speakingMockRepeatRevisions = require('../content/full-mock/speaking-mock-repeat-compatible-pins.json').currentFiles;
  const singleReviewAzureRevisions = require('../content/full-mock/single-review-azure-compatible-pins.json').currentFiles;
  const practiceNextRevisions = require('../content/full-mock/practice-next-compatible-pins.json').currentFiles;
  const combinedDeliveryRevisions = require('../content/full-mock/combined-delivery-compatible-pins.json').currentFiles;
  const contextualDeliveryRevisions = require('../content/full-mock/contextual-delivery-compatible-pins.json').currentFiles;
  const allFluencyReviewRevisions = require('../content/full-mock/all-fluency-review-compatible-pins.json').currentFiles;
  const fluencyValidationRevisions = require('../content/full-mock/fluency-validation-compatible-pins.json').currentFiles;
  const fluencyRecoveryRevisions = require('../content/full-mock/fluency-recovery-compatible-pins.json').currentFiles;
  const naturalPauseRevisions = require('../content/full-mock/natural-pause-compatible-pins.json').currentFiles;
  const speakingReplayRevisions = require('../content/full-mock/speaking-replay-compatible-pins.json').currentFiles;
  const completeCoverageRevisions = require('../content/full-mock/complete-mock-recovery-compatible-pins.json').currentFiles;
  const historicalRecoveryRevisions = require('../content/full-mock/historical-exclusion-recovery-compatible-pins.json').currentFiles;
  const independentRecoveryRevisions = require('../content/full-mock/independent-full-mock-recovery-compatible-pins.json').currentFiles;
  const backgroundDeadlinePins = require('../content/full-mock/background-scoring-deadline-compatible-pins.json');
  const backgroundDeadlineRevisions = backgroundDeadlinePins.currentFiles;
  const backgroundDeadlineAdditions = Object.keys(backgroundDeadlinePins.previousFiles).filter(file=>backgroundDeadlinePins.previousFiles[file]===null);
  assert.deepEqual(backgroundDeadlineAdditions,['mock-recovery-policy.js']);
  const rateLimitPins = require('../content/full-mock/confirmed-rate-limit-recovery-compatible-pins.json');
  const rateLimitRevisions = rateLimitPins.currentFiles;
  const rateLimitAdditions = Object.keys(rateLimitPins.previousFiles).filter(file=>rateLimitPins.previousFiles[file]===null);
  assert.equal(rateLimitPins.previousDigest, '076120137afc2da3b7523d8f12190afbbbea5e5de15646f2c6b8ce9cdfcc12af');
  const savedReceiptPins = require('../content/full-mock/saved-full-mock-receipt-compatible-pins.json');
  const savedReceiptRevisions = savedReceiptPins.currentFiles;
  const savedReceiptAdditions = Object.keys(savedReceiptPins.previousFiles).filter(file=>savedReceiptPins.previousFiles[file]===null);
  assert.equal(savedReceiptPins.previousDigest, 'd5f1479586cc1b6deaa3e99169a45474b2111bb2b496e829b9554d0f7687fe76');
  const deliveryTraitRevisions = require('../content/full-mock/delivery-trait-recovery-compatible-pins.json').currentFiles;
  const contextualReassessmentRevisions = require('../content/full-mock/contextual-reassessment-compatible-pins.json').currentFiles;
  const rtsPracticeBandRevisions = require('../content/full-mock/rts-practice-bands-compatible-pins.json').currentFiles;
  const pearsonPronunciationGuideRevisions = require('../content/full-mock/pearson-pronunciation-guide-compatible-pins.json').currentFiles;
  const nativeAzurePins = require('../content/full-mock/native-azure-feedback-compatible-pins.json');
  const nativeAzureRevisions = {...nativeAzurePins.currentFiles,...nativeAzurePins.prosodySdk.currentFiles};
  const strictAzureDeliveryRevisions = require('../content/full-mock/strict-azure-delivery-compatible-pins.json').currentFiles;
  const retiredAudioReviewPins = require('../content/full-mock/retired-audio-review-compatible-pins.json');
  const retiredAudioReviewRevisions = retiredAudioReviewPins.currentFiles;
  const writingMockSwtRecoveryRevisions = require('../content/full-mock/writing-mock-swt-recovery-compatible-pins.json').currentFiles;
  const practiceProsodyFeedbackRevisions = require('../content/full-mock/practice-prosody-feedback-compatible-pins.json').currentFiles;
  const retiredAudioReviewAdditions = Object.keys(retiredAudioReviewPins.previousFiles).filter(file => retiredAudioReviewPins.previousFiles[file] === null);
  const sharedDeliveryReplayRevisions = require('../content/full-mock/shared-delivery-replay-compatible-pins.json').currentFiles;
  const rtsPracticeScoringRevisions = require('../content/full-mock/rts-practice-scoring-compatible-pins.json').currentFiles;
  const deliveryDeadlineRevisions = require('../content/full-mock/delivery-reassessment-deadline-compatible-pins.json').currentFiles;
  const practiceClipReplayRevisions = require('../content/full-mock/practice-clip-replay-compatible-pins.json').currentFiles;
  const speakingAssessmentWindowRevisions = require('../content/full-mock/speaking-assessment-window-compatible-pins.json').currentFiles;
  const practiceRecordingWorkerRevisions = require('../content/full-mock/practice-recording-worker-compatible-pins.json').currentFiles;
  const freshSpeakingReassessmentRevisions = require('../content/full-mock/fresh-speaking-reassessment-compatible-pins.json').currentFiles;
  const reassessmentPolicyRevisions = require('../content/full-mock/reassessment-policy-compatible-pins.json').currentFiles;
  const reportRecoveryRevisions = require('../content/full-mock/report-recovery-compatible-pins.json').currentFiles;
  const deliveryActivationRevisions = require('../content/full-mock/delivery-v2-activation-compatible-pins.json').currentFiles;
  const speakingVersionRevisions = require('../content/full-mock/speaking-version-compatible-pins.json').currentFiles;
  const lunaPreparationRevisions = require('../content/full-mock/luna-transport-preparation-compatible-pins.json').currentFiles;
  const lunaActivationRevisions = require('../content/full-mock/luna-activation-compatible-pins.json').currentFiles;
  const essayPracticeSampleRevisions = require('../content/full-mock/essay-practice-sample-compatible-pins.json').currentFiles;
  const essayCoverageRetryRevisions = require('../content/full-mock/essay-coverage-retry-compatible-pins.json').currentFiles;
  const durableEssayBudgetRevisions = require('../content/full-mock/durable-essay-budget-compatible-pins.json').currentFiles;
  const essayOutputBudgetRevisions = require('../content/full-mock/essay-openai-output-budget-compatible-pins.json').currentFiles;
  const releaseVerificationRevisions = {
    ...require('../content/full-mock/release-verification-compatible-pins.json').currentFiles,
    ...require('../content/full-mock/speaking-recording-upload-compatible-pins.json').currentFiles
  };
  const recordingReviewRevisions=require('../content/full-mock/full-mock-recording-review-compatible-pins.json').currentFiles;
  const practiceSwtRevisions = Object.assign({}, ...require('../content/full-mock/practice-swt-first-assessment-compatible-pins.json').map(pin => pin.currentFiles));
  const enrolmentRevisions = Object.assign({}, ...require('../content/full-mock/portal-enrolment-compatible-pins.json').toReversed().map(pin => pin.currentFiles));
  const kokoroPracticeRevisions = Object.assign({}, ...require('../content/full-mock/kokoro-practice-compatible-pins.json').toReversed().map(pin => pin.currentFiles));
  for (const [file, sha256] of Object.entries({...imageFeedbackRevisions,...speakingMockRepeatRevisions,...practiceNextRevisions,...singleReviewAzureRevisions,...speakingReplayRevisions,...naturalPauseRevisions,...fluencyRecoveryRevisions,...fluencyValidationRevisions,...allFluencyReviewRevisions,...contextualDeliveryRevisions,...combinedDeliveryRevisions,...speakingVersionRevisions,...deliveryActivationRevisions,...reportRecoveryRevisions,...completeCoverageRevisions,...historicalRecoveryRevisions,...independentRecoveryRevisions,...backgroundDeadlineRevisions,...rateLimitRevisions,...savedReceiptRevisions,...deliveryTraitRevisions,...contextualReassessmentRevisions,...deliveryDeadlineRevisions,...rtsPracticeScoringRevisions,...sharedDeliveryReplayRevisions,...rtsPracticeBandRevisions,...pearsonPronunciationGuideRevisions,...reassessmentPolicyRevisions,...practiceClipReplayRevisions,...freshSpeakingReassessmentRevisions,...lunaPreparationRevisions,...lunaActivationRevisions,...releaseVerificationRevisions,...speakingAssessmentWindowRevisions,...practiceRecordingWorkerRevisions,...strictAzureDeliveryRevisions,...nativeAzureRevisions,...retiredAudioReviewRevisions,...practiceProsodyFeedbackRevisions,...writingMockSwtRecoveryRevisions,...require('../content/full-mock/writing-mock-swt-budget-compatible-pins.json').currentFiles,...require('../content/full-mock/full-mock-pending-content-compatible-pins.json').currentFiles,...require('../content/full-mock/confirmed-unusable-audio-compatible-pins.json').currentFiles,...essayOutputBudgetRevisions,...durableEssayBudgetRevisions,...essayCoverageRetryRevisions,...essayPracticeSampleRevisions,...recordingReviewRevisions,...practiceSwtRevisions,...require('../content/full-mock/practice-prosody-fluency-compatible-pins.json').currentFiles,...require('../content/full-mock/practice-prosody-retry-compatible-pins.json').currentFiles,...require('../content/full-mock/read-only-practice-compatible-pins.json').currentFiles,...require('../content/full-mock/practice-list-navigation-compatible-pins.json').currentFiles,...require('../content/full-mock/verified-interruption-compatible-pins.json').currentFiles,...require('../content/full-mock/portal-audit-fixes-compatible-pins.json').currentFiles,...require('../content/full-mock/mock-prosody-compatible-pins.json').currentFiles,...require('../content/full-mock/practice-score-privacy-compatible-pins.json').currentFiles,...Object.assign({},...require('../content/full-mock/mock-pronscore-compatible-pins.json').toReversed().map(revision=>revision.currentFiles)),...require('../content/full-mock/rajdeep-publication-compatible-pins.json').currentFiles,...kokoroPracticeRevisions,...require('../content/full-mock/reading-vocabulary-timing-compatible-pins.json')[0].currentFiles,...require('../content/full-mock/pronunciation-composite-compatible-pins.json').currentFiles,...require('../content/full-mock/spoken-spelling-compatible-pins.json').currentFiles,...require('../content/full-mock/practice-review-words-compatible-pins.json').currentFiles,...enrolmentRevisions,
    ...require('../content/full-mock/two-retries.json').currentFiles,
    ...require('../content/full-mock/recording-pause.json').currentFiles,
    ...require('../content/full-mock/swt-practice-recovery.json').currentFiles,
    ...require('../content/full-mock/swt-long-retry.json').currentFiles,
    ...require('../content/full-mock/practice-recovery-low.json').currentFiles,
    ...require('../content/full-mock/practice-lexical-review.json').currentFiles,
    ...require('../content/full-mock/practice-trait-evidence.json').currentFiles})) {
    assert.equal(after.files[file].sha256, sha256, file);
    assert.deepEqual(after.files[file], lock.files[file], file);
  }
  // Instructor publication adds an explicitly pinned support controller;
  // every native grader below must still match its retained baseline.
  assert.deepEqual([...Object.keys(before.files),'speaking-intonation.js','full-mock/intonation-aggregate.js','requirements-intonation.txt','public/mock-speech-feedback.js','full-mock/exclusions.js','full-mock/independent-recovery.js','essay-call-budget.js','essay-grading.js','mock-result-review.js','full-mock/delivery-reassessment.js','azure-continuous-delivery.js','listening-mock/aggregation.js','describe-image-academy/number-context.js','describe-image-academy/legacy-scoring-policy.js',...fluencyAdditions,...swtAdditions,...rtsAdditions,...sstCoachingAdditions,...sstTranscriptReviewAdditions,...backgroundDeadlineAdditions,...rateLimitAdditions,...savedReceiptAdditions,...retiredAudioReviewAdditions].sort(), Object.keys(after.files).sort());
  for (const file of [...rtsAdditions, ...rtsRevisions, ...swtAdditions, ...swtRevisions, ...writingRevisions, ...transportRevisions, ...sstCoachingAdditions, ...sstTranscriptReviewAdditions, ...fluencyAdditions, 'full-mock/adapters.js', 'full-mock/assessment.js', 'public/writing-lab-report.js', 'server.js']) {
    assert.deepEqual(after.files[file], lock.files[file], file);
  }
  for(const file of ['full-mock/exclusions.js','full-mock/aggregation.js','full-mock/api.js','full-mock/audit.js','mock-result-review.js','full-mock/delivery-reassessment.js','azure-continuous-delivery.js','listening-mock/aggregation.js','speaking-delivery.js','writing-lab-scoring.js','full-mock/rubrics.js','describe-image-academy/scoring-policy.js','describe-image-feedback/scoring-policy.js','describe-image-academy/number-context.js','describe-image-academy/legacy-scoring-policy.js','describe-image-academy.js'])
    assert.deepEqual(after.files[file],require('../content/full-mock/scoring-lock.json').snapshot.files[file],file);
  // Standalone practice transport can evolve; Full Mock imports only this
  // frozen transcription function from the shared source file.
  assert.equal(hash(require('./helpers/sst-coaching-baseline').transcriptionBeforeBackgroundDeadline()),'6779768323a86f2488ac0621c8dd7f0949ca1348bdf0c23a98d10f64eaa84f4a');
  assert.equal(hash(require('../public/reading-practice').score.toString()),'3998d5c54514d46ffbfddf893667574bee7a06b729f01a1da4a74248962f629b');
  assert.deepEqual(after.files['public/reading-practice.js'],require('../content/full-mock/scoring-lock.json').snapshot.files['public/reading-practice.js']);
  // User-requested section transitions and mixed-practice clocks have exact pins and behavioral timing tests.
  for(const file of ['full-mock/session.js','public/reading-mock-tools.js'])assert.deepEqual(after.files[file],require('../content/full-mock/scoring-lock.json').snapshot.files[file],file);
  // Report-only feedback has its own exact lock and behavioral regressions.
  assert.deepEqual(after.files['full-mock/report.js'],require('../content/full-mock/scoring-lock.json').snapshot.files['full-mock/report.js']);
  for (const file of Object.keys(before.files)) {
    if (![enrolmentRevisions,retiredAudioReviewRevisions,nativeAzureRevisions,strictAzureDeliveryRevisions,sharedDeliveryReplayRevisions,imageFeedbackRevisions,independentRecoveryRevisions,backgroundDeadlineRevisions,rateLimitRevisions,savedReceiptRevisions,essayOutputBudgetRevisions,durableEssayBudgetRevisions,essayCoverageRetryRevisions,essayPracticeSampleRevisions,recordingReviewRevisions].some(revisions=>Object.hasOwn(revisions,file)) && ![...rtsRevisions, ...swtRevisions, ...writingRevisions, ...transportRevisions, 'full-mock/session.js', 'public/reading-mock-tools.js', 'full-mock/paper.js', 'full-mock/assessment.js', 'full-mock/report.js', 'full-mock/adapters.js', 'full-mock/store.js', 'full-mock/aggregation.js', 'full-mock/exclusions.js', 'full-mock/api.js', 'full-mock/audit.js', 'server.js', 'public/writing-lab-report.js', 'speaking-lab.js', 'public/reading-practice.js', 'speaking-delivery.js', 'writing-lab-scoring.js', 'full-mock/rubrics.js', 'describe-image-academy/scoring-policy.js', 'describe-image-feedback/scoring-policy.js','describe-image-academy.js'].includes(file)) assert.deepEqual(after.files[file], before.files[file], file);
  }
});

test('New Full Mocks select predictions while the original paper and exam flow remain intact', () => {
  assert.equal(paper.version, 2);
  assert.equal(digest(previous), 'f1dfe1045d4c657ed3a03c428ca3953f91dc706ff53281598b697a7ce84de173');
  assert.equal(paper.questions.length, 65);
  assert.deepEqual(paper.clockPolicy, previous.clockPolicy);
  assert.deepEqual(paper.introduction, previous.introduction);
  assert.equal(paper.title, previous.title);
  assert.equal(paper.status, previous.status);
  assert.equal(paper.editorial.studentReleaseApproved, previous.editorial.studentReleaseApproved);
  let replaced = 0;
  for (let i = 0; i < paper.questions.length; i++) {
    const candidate = paper.questions[i], before = previous.questions[i], q = candidate.question;
    assert.equal(candidate.id, before.id);
    for (const key of ['id', 'type', 'instruction', 'preparation', 'seconds', 'minutes', 'timeGroup', 'playbackDelaySeconds', 'playOnce', 'startCueMs', 'silenceTimeoutSeconds']) {
      assert.deepEqual(q[key], before.question[key], candidate.id + ': ' + key);
    }
    if (changedTypes.has(q.type)) { replaced++; assert.equal(q.contentOrigin.kind, 'prediction'); }
    else assert.deepEqual(candidate, before);
  }
  assert.equal(replaced, 37);
  assert.deepEqual(validatePaper(paper), []);
  assert.deepEqual(duplicates(paper.questions), []);
});

test('All Writing stimuli and references come from the existing prediction bank', () => {
  const expected = ['pred26-user-swt-15', 'pred26-user-swt-16', 'writing-prediction-essay-1', 'pred26-sst-01', 'pred26-wfd-12', 'pred26-wfd-13', 'pred26-wfd-14'];
  const candidates = paper.questions.filter(c => ['swt', 'essay', 'sst', 'wfd'].includes(c.question.type));
  assert.deepEqual(candidates.map(c => c.question.sourceId), expected);
  for (const { question: q } of candidates) {
    const source = q.type === 'essay' ? require('../content/writing-lab.json').predictionEssays[0] : writing[q.type].find(s => s.id === q.sourceId);
    for (const key of ['title', 'text', 'keyPoints']) if (source[key] !== undefined) assert.deepEqual(q[key], source[key]);
    assert.equal(q.sample, q.type === 'wfd' ? source.text : source.sample);
    assert.equal(q.contentOrigin.sourceFingerprint, digest(source));
    if (q.type === 'swt') assert(q.text.trim().split(/\s+/u).length <= 300);
  }
});

test('Cross-task prediction excerpts and sentences retain honest source attribution', () => {
  for (const { question: q } of paper.questions.filter(c => ['ra', 'rs'].includes(c.question.type))) {
    const sourceType = q.type === 'ra' ? 'swt' : 'wfd';
    const source = writing[sourceType].find(s => s.id === q.sourceId);
    assert(source);
    assert.equal(q.predictionSource.task, sourceType);
    assert.equal(q.predictionSource.targetTask, q.type);
    assert.equal(q.predictionSource.sourceContentStatus, source.predictionSource.contentStatus);
    assert(q.contentOrigin.adaptation);
    if (q.type === 'ra') {
      assert(source.text.startsWith(q.text));
      assert(q.text.trim().split(/\s+/u).length <= 60);
      assert.match(q.text, /[.!?]["”’']?$/u);
    } else assert.equal(q.text, source.text);
    assert.equal(q.sample, q.text);
  }
});

test('Prediction keys, image mappings and recordings stay bound to their displayed stimuli', () => {
  for (const candidate of paper.questions.filter(c => changedTypes.has(c.question.type))) {
    const q = candidate.question;
    if (['dropdown', 'wordbank'].includes(q.type)) {
      const source = reading[q.type].find(s => s.id === q.sourceId);
      assert.equal(q.passage, source.passage);
      assert.deepEqual(q.answers, source.answers);
      if (q.type === 'dropdown') q.options.forEach((options, i) => assert.deepEqual([...options].sort(), [...source.options[i]].sort()));
      else assert.deepEqual([...q.bank].sort(), [...source.bank].sort());
      const grade = adapters.objective(q, q.answers);
      assert.equal(grade.total, grade.maximum);
    }
    if (candidate.audio) {
      const original = require('../content/writing-audio/manifest.json')[q.sourceId];
      assert.equal(candidate.audio.entry.audioSha256, original.audioSha256);
      assert.equal(candidate.audio.entry.textSha256, hash(q.text));
      assert.equal(hash(fs.readFileSync(path.join(root, candidate.audio.path))), original.audioSha256);
    }
    if (candidate.image) {
      const source = speaking.questions.find(s => s.id === q.sourceId);
      assert.equal(q.imageReference.version,'di-image-reference-2026-10-27.1'); // Immutable paper retains its authored reference version.
      assert.equal(q.imageReference.mappingHash,source.imageReference.mappingHash);
      assert.equal(q.imageReference.questionId,source.id);
      assert.deepEqual(q.imageReference.source,source.imageReference.source);
      assert.deepEqual(q.facts, source.facts);
      assert.equal(candidate.image.sha256, source.imageReference.source.sha256);
      assert(fs.readFileSync(path.join(root, candidate.image.path)).equals(fs.readFileSync(path.join(root, 'public', source.imageUrl))));
    }
    const view = questionForPlayer(candidate), json = JSON.stringify(view);
    for (const key of ['answers', 'sample', 'facts', 'keyPoints', 'sourceId', 'predictionSource', 'contentOrigin', 'imageReference', 'path']) assert(!Object.hasOwn(view, key), key);
    assert(!json.includes('content/full-mock/'));
  }
  const positions = paper.questions.filter(c => c.question.type === 'dropdown').flatMap(({ question: q }) => q.answers.map((a, i) => q.options[i].indexOf(a)));
  assert(new Set(positions).size > 1);
});

async function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'full-mock-prediction-rollover-'));
  const store = createStore({ directory }), calls = [], engine = assessment.createEngine({ store, adapters: { assess: async q => { calls.push(structuredClone(q)); return adapters.result(q, adapters.maxima(q)); } } });
  t.after(async () => { await engine.stop(); fs.rmSync(directory, { recursive: true, force: true }); });
  return { store, engine, calls };
}

test('A pending original-paper attempt finishes with its saved questions and marks after the content rollover', async t => {
  const { store, engine, calls } = await fixture(t), id = randomUUID();
  const original = { ...structuredClone(assessment.snapshot(assessment.configuration(), undefined, previous)), scoringSources: require('../content/full-mock/question-content-compatible-sources.json') };
  await store.create('alice', id, previous, (key, at) => session.create(key, previous, at, { preview: true, assessmentSnapshot: original }), 1000);
  const first = previous.questions[0]; let savedMark;
  await store.update('alice', id, state => {
    session.end(state, previous, 1000);
    savedMark = { status: 'assessed', inputHash: inputHash(state.responses[1]), snapshotHash: digest(original), result: adapters.result(first.question, adapters.maxima(first.question)), assessedAt: 900 };
    state.assessment.items[first.id] = savedMark;
    return state;
  });
  await engine.request('alice', id); await engine.drain();
  const record = await store.get('alice', id);
  assert.equal((await engine.results('alice', id)).ready, true);
  assert.equal(calls.length, 64);
  assert.deepEqual(record.paper, previous);
  assert.deepEqual(record.state.assessment.snapshot, original);
  assert.deepEqual(record.state.assessment.items[first.id], savedMark);
  const rts = require('../situation-content-policy-developed');
  for (const q of calls) {
    const frozen = previous.questions.find(c => c.question.id === q.id).question;
    assert.deepEqual(q, q.type === 'rts' ? {...frozen, rtsContentPolicyVersion:rts.LEGACY_VERSION} : frozen);
  }
  await engine.request('alice', id, { retry: true }); await engine.drain();
  assert.equal(calls.length, 64);
  const nextId = randomUUID();
  await store.create('alice', nextId, paper, (key, at) => session.create(key, paper, at, { preview: true, assessmentSnapshot: engine.snapshotFor(paper) }), 2000);
  await store.update('alice', nextId, state => { session.end(state, paper, 2000); return state; });
  await engine.request('alice', nextId); await engine.drain();
  assert.equal((await engine.results('alice', nextId)).ready, true);
  for (const q of calls.slice(64)) {
    const frozen = paper.questions.find(c => c.question.id === q.id).question;
    assert.deepEqual(q, q.type === 'rts' ? {...frozen, rtsContentPolicyVersion:rts.VERSION} : frozen);
  }
  assert.deepEqual(engine.snapshot.configuration, original.configuration);
  assert.deepEqual(engine.snapshot.weighting, original.weighting);
});

for (const field of ['native-source', 'model', 'maxima', 'paper']) test('Content rollover still rejects changed ' + field + ' pins', async t => {
  const { store, engine, calls } = await fixture(t), id = randomUUID();
  const saved = { ...structuredClone(assessment.snapshot(assessment.configuration(), undefined, previous)), scoringSources: structuredClone(require('../content/full-mock/question-content-compatible-sources.json')) };
  if (field === 'native-source') saved.scoringSources.files['speaking-scoring.js'].sha256 = '0'.repeat(64);
  if (field === 'model') saved.configuration.swt.model = 'different-model';
  if (field === 'maxima') saved.nativeMaxima[previous.questions[0].id].content++;
  if (field === 'paper') saved.paperHash = '0'.repeat(64);
  await store.create('alice', id, previous, (key, at) => session.create(key, previous, at, { preview: true }), 1000);
  await store.update('alice', id, state => { session.end(state, previous, 1000); state.assessment = assessment.stateFor(saved); return state; });
  await assert.rejects(engine.request('alice', id), /different assessment version/);
  assert.equal(calls.length, 0);
});
