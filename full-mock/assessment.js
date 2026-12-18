'use strict';
const { randomUUID } = require('node:crypto');
const { scoringSnapshot } = require('./audit');
const { questionForRtsPolicy } = require('./rubrics');
const { digest, deepFreeze, loadPaper, registeredPapers } = require('./paper');
const { aggregate, inputHash, nativeValid, partialValid, availableMarks, needsAllQuestions, recoveringExclusions, ALL_QUESTIONS_POLICY, COMPLETION_POLICY } = require('./aggregation');
const { SPOKEN, createAdapters, maxima, VERSION: adapterVersion } = require('./adapters');
const { fail } = require('./store');
const media = require('./recording');
const { DEADLINE_MS, deadlineEnabled, deadlineDue, releaseDeadline } = require('./exclusions');
const weighting = require('./profiles');
const VERSION = 'full-mock-assessment-2026-10-29.1';
const SWT_COMPATIBILITY = require('../content/full-mock/swt-policy-upgrade-pins.json');
const PREVIOUS_SWT_SOURCES = require('../content/full-mock/swt-policy-previous-sources.json');
const SWT_VOCABULARY_UPGRADE = require('../content/full-mock/swt-vocabulary-upgrade-pins.json');
const { previousPolicy, formPreviousPolicy } = require('../swt-scoring-policy');
const writingDescriptorPins = require('../content/full-mock/writing-descriptors-compatible-pins.json');
function legacyConfiguration(env = process.env) {
  const content = env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001';
  const essay = require('../essay-provider').configuration(env);
  return {
    transcription: { provider: 'openai', model: env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-4o-mini-transcribe' },
    speakingContent: { provider: 'anthropic', model: content, reviewModel: 'claude-sonnet-4-6', describeImagePolicy: require('../describe-image-academy').VERSION },
    delivery: { provider: 'azure-speech-pronunciation', model: 'provider-managed', locale: env.AZURE_SPEECH_LOCALE || 'en-AU', version: require('../speaking-delivery').VERSION },
    swt: { provider: 'anthropic', model: env.SWT_CLAUDE_MODEL || 'claude-sonnet-4-6', reviewModel: env.SWT_REVIEW_MODEL || env.SWT_CLAUDE_MODEL || 'claude-sonnet-4-6' },
    essay: { ...essay, reviewModel: essay.provider === 'openai' ? essay.model : env.CLAUDE_REASSESSMENT_MODEL || 'claude-sonnet-4-6', reasoningEffort: env.ESSAY_OPENAI_REASONING_EFFORT || 'medium' },
    sst: { provider: 'anthropic', model: content }
  };
}
function configuration(env = process.env, contentModel = require('../mock-content-provider').MODEL, essayModel = require('../mock-content-provider').MODEL) {
  const previous = legacyConfiguration(env);
  const contentProvider = require('../mock-content-provider');
  const content = contentProvider.configuration(contentModel);
  const essay = { ...previous.essay, provider:'openai', model:essayModel, reviewModel:essayModel,
    reasoningEffort:essayModel === contentProvider.LUNA_MODEL ? contentProvider.LUNA_REASONING_EFFORT : contentProvider.REASONING_EFFORT };
  return { ...previous,
    speakingContent:{...previous.speakingContent,...content,reviewModel:content.model},
    swt:{...previous.swt,...content,reviewModel:content.model},
    essay,
    sst:{...content}
  };
}
function claudeConfiguration(env = process.env, contentModel = require('../mock-content-provider').MODEL) {
  return { ...configuration(env, contentModel), sst:{provider:'anthropic',model:env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001'} };
}
function validateProviderConfiguration(config) {
  const allowed = configuration({});
  if (!config || Object.keys(config).sort().join() !== Object.keys(allowed).sort().join()) throw Error('Concrete provider configuration is required.');
  for (const [name, fields] of Object.entries(allowed)) {
    if (!config[name] || Object.keys(config[name]).sort().join() !== Object.keys(fields).sort().join()
      || Object.values(config[name]).some(value => typeof value !== 'string' || !value.trim() || value.length > 200 || /sk-|Bearer\s|https?:/i.test(value))) throw Error('Only provider/model metadata belongs in an assessment snapshot.');
  }
}
function maximaForPaper(paper) {
  return Object.fromEntries(paper.questions.map(candidate => [candidate.id, maxima(candidate.question)]));
}
function buildSnapshot(config, scoringSources, paperHash, nativeMaxima) {
  return deepFreeze({ schemaVersion: 1, version: VERSION, configuration: structuredClone(config), scoringSources,
    paperHash, nativeMaxima, weighting: structuredClone(weighting.SNAPSHOT), calibration: 'uncalibrated', official: false });
}
function snapshot(config = configuration(), root = require('node:path').resolve(__dirname, '..'), paper = loadPaper()) {
  validateProviderConfiguration(config);
  return buildSnapshot(config, scoringSnapshot(root), digest(paper), maximaForPaper(paper));
}
function stateFor(value) { return { version: VERSION, snapshot: structuredClone(value), snapshotHash: digest(value), status: 'not-requested', run: 0, items: {} }; }
// Exact production baselines may adopt these audited transport/recovery fixes.
// Native graders, models, weights, paper and saved successful grades stay pinned.
const COMPATIBLE_BASES = [
  [require('../content/full-mock/unattended-recovery-compatible-sources.json'), '3206f5b41431719469205fab45e5ac5447b3b4ddcc4a470e437b1af6cdfb46c2'],
  [require('../content/full-mock/practice-queue-compatible-sources.json'), 'a5f44654e3b334187b9a39b6ad87d34d8372a045c55c74e635cca1bd1c035771'],
  [require('../content/full-mock/tester-guide-compatible-sources.json'), '8fe1413d7881be3a14a0835747cc8bd86c4c09ed2e97c0d6bcd358f4109367e3'],
  [require('../content/full-mock/content-provider-compatible-sources.json'), '9b13a955f7ab351a65742fe33c14b8a33f6b53bcfa6d16547c62cd478f359b11'],
  [require('../content/full-mock/automatic-recovery-compatible-sources.json'), 'f49a6e3c4385918f9e83820c330518e13fb0e3eb202fb1ae1dbe9e847108a4ef'],
  [require('../content/full-mock/assessment-completion-compatible-sources.json'), 'ddaf791fda201c7b3424f6dc298472fd646d623a8b4bd8b104d8eea998b712d0'],
  [require('../content/full-mock/navigation-compatible-sources.json'), '348f9fb6beac5e43e1cc1d58ff4125414a44864799bd53354d6c194a375e6749'],
  [require('../content/full-mock/access-compatible-sources.json'), '275016a6cdf793dbd6ef7a0750bc10294a601d87ab8e4e0faa74418ea2419556'],
  [require('../content/full-mock/media-compatible-sources.json'), '50f715d2da0f112e96756269018adcbb9b642701f361d31958f2fa990947d88b'],
  [require('../content/full-mock/account-compatible-sources.json'), 'c79dfc773e68390d473d08bf4e37544cb549bbf5d4e383b2245fc35dc7532e41'],
  [require('../content/full-mock/alerts-compatible-sources.json'), '7fe217fe37f2b2e2803d911b1de3db15ccb8170f57523502508f2e0b46e2d42d'],
  [require('../content/full-mock/practice-mode-compatible-sources.json'), 'f4e704c74e86c0e43d31c4c4167c3bc637540737ba08de68ba0fa79fd46baaf4'],
  [require('../content/full-mock/question-content-compatible-sources.json'), '97cebe2ecb2d51a2da15d0aea1004dbd33d7ab1c79ded0174afbc38893fbb458'],
  [require('../content/full-mock/feedback-compatible-sources.json'), '85e89a7ca24556fc4b2d579d179492d67c66d995e5bc6c7e2f8635b18121e20e']
];
// This projection is used only to finish frozen attempts with their OLD
// adapters/configuration. It cannot turn a Claude grade into a GPT grade.
// Exact hashes prevent future source drift from inheriting this exception.
const CONTENT_WIRING_HASHES = {
  'server.js':'937a9f1e0cf80786c104e3d73302ca93d9dd31a0fa39698193ae3f887ea25491',
  'full-mock/audit.js':'d85b73b2572bff1ef78354a49daf0521fff84bdf14b5d0ff25ef5503d231c5ba',
  'mock-content-provider.js':'3efa737c0e2a8ae047bd24b0c140f6cc2c67e2329cb3184950ef38bb1f5e8492',
  'mock-content-assessment.js':'f418438dd65ac47a81ee93faf62dbae5e5c7d7aa92c0ee4e30cb0d8eaa984253'
};
function practiceModeSources(current) {
  const baseline=require('../content/full-mock/practice-mode-compatible-sources.json');
  if(digest(baseline)!=='f4e704c74e86c0e43d31c4c4167c3bc637540737ba08de68ba0fa79fd46baaf4'||current.files['speaking-lab.js']?.sha256!=='973a90665f61eb44041e8132cc825c9a42d39be971701b3cbe3867c1d8c41308')return current;
  const projected=structuredClone(current);projected.files['speaking-lab.js']=structuredClone(baseline.files['speaking-lab.js']);return projected;
}
function accountSources(current) {
  const [baseline,expected]=COMPATIBLE_BASES.find(([value])=>value===require('../content/full-mock/account-compatible-sources.json'));
  if(digest(baseline)!==expected||current.files['server.js']?.sha256!=='6343f2feba3d4ec580508e43771d9c0acbc74837aae84ec5dd1dff4dfd24a222')return current;
  const projected=structuredClone(current);projected.files['server.js']=structuredClone(baseline.files['server.js']);return projected;
}
function transportSources(current) {
  const files = current.files, [baseline,baselineHash] = COMPATIBLE_BASES.find(([value])=>value===require('../content/full-mock/content-provider-compatible-sources.json'));
  if (digest(baseline) !== baselineHash
    || Object.entries(CONTENT_WIRING_HASHES).some(([name,sha]) => files[name]?.sha256 !== sha)) return current;
  const projected = structuredClone(current);
  for (const name of Object.keys(CONTENT_WIRING_HASHES)) {
    if (baseline.files[name]) projected.files[name] = structuredClone(baseline.files[name]);
    else delete projected.files[name];
  }
  // Practice-only changes share source files with the frozen mock dependency
  // manifest. The native Reading scorer and transcription function are unchanged.
  // Only this reviewed pair of exact source revisions may project to the old pins.
  const [practice,practiceHash]=COMPATIBLE_BASES.find(([value])=>value===require('../content/full-mock/tester-guide-compatible-sources.json'));
  if(digest(practice)===practiceHash &&
    files['public/reading-practice.js']?.sha256==='b3dab5bb17ec4028c6ea80e447fb0cf316fd7582badcfbc466279eeb9913d862' &&
    files['speaking-lab.js']?.sha256==='15e7b543c49ab8e290b5f430a6e9ebd5e7c46da3b147311a62d562ce10a13150') {
    for(const name of ['public/reading-practice.js','speaking-lab.js'])projected.files[name]=structuredClone(practice.files[name]);
  }
  return projected;
}
// The November import only seeds standalone practice. Keep the exact deployed
// assessment sources available to saved attempts.
function previousSwtImportSnapshot(current) {
  const pins = require('../content/full-mock/swt-nov23-import-compatible-pins.json');
  if (!Object.entries(pins.currentFiles).every(([name, sha]) => current.scoringSources.files[name]?.sha256 === sha)) return null;
  const sources = structuredClone(current.scoringSources);
  for (const [name, sha] of Object.entries(pins.previousFiles)) sources.files[name].sha256 = sha;
  if (digest(sources) !== pins.previousDigest) return null;
  return { ...current, scoringSources: sources };
}
// Match the exact pre-RTS release before following its historical compatibility chain.
// Standalone SWT exam reporting changes practice transport only. Map the
// exact reviewed source pair to the deployed RTS release.
function previousExamReportsSnapshot(current) {
  const pins = require('../content/full-mock/swt-exam-report-compatible-pins.json');
  if (!Object.entries(pins.currentFiles).every(([name, sha]) => current.scoringSources.files[name]?.sha256 === sha)) return null;
  const sources = structuredClone(current.scoringSources);
  for (const [name, sha] of Object.entries(pins.previousFiles)) sources.files[name].sha256 = sha;
  if (digest(sources) !== require('../content/full-mock/rts-content-upgrade-pins.json').currentDigest) return null;
  return { ...current, scoringSources: sources };
}
// These exact practice-only changes share files with the frozen mock inventory.
function previousPracticeIndexSnapshot(current, pins = require('../content/full-mock/practice-index-compatible-pins.json')) {
  if (!Object.entries(pins.currentFiles).every(([name, sha]) => current.scoringSources.files[name]?.sha256 === sha)) return null;
  const sources = structuredClone(current.scoringSources);
  for (const [name, sha] of Object.entries(pins.previousFiles)) sources.files[name].sha256 = sha;
  if (digest(sources) !== pins.previousDigest) return null;
  return { ...current, scoringSources: sources };
}
const transcriptSearchPins = require('../content/full-mock/practice-transcript-search-compatible-pins.json');
const passageSearchPins = require('../content/full-mock/practice-passage-search-compatible-pins.json');
const rtsPracticeRepairPins = require('../content/full-mock/rts-practice-repair-compatible-pins.json');
const sstPracticeRecoveryPins = require('../content/full-mock/sst-practice-recovery-compatible-pins.json');
const submittedAnswerHistoryPins = require('../content/full-mock/submitted-answer-history-compatible-pins.json');
const summaryProviderPins = require('../content/full-mock/summary-provider-compatible-pins.json');
const practiceProviderPins = require('../content/full-mock/practice-provider-compatible-pins.json');
const sstCoachingPins = require('../content/full-mock/sst-coaching-compatible-pins.json');
const swtReviewPins = require('../content/full-mock/swt-review-compatible-pins.json');
const sstTranscriptReviewPins = require('../content/full-mock/sst-transcript-review-compatible-pins.json');
const sstVocabularyPins = require('../content/full-mock/sst-vocabulary-compatible-pins.json');
const fluencyPins = require('../content/full-mock/contextual-fluency-compatible-pins.json');
const praatPins = require('../content/full-mock/praat-fluency-compatible-pins.json');
const fluencySecondReviewPins = require('../content/full-mock/fluency-second-review-compatible-pins.json');
const summaryHighlightPins = require('../content/full-mock/summary-highlights-compatible-pins.json');
const quickRecoveryFluencyPins = require('../content/full-mock/quick-recovery-fluency-compatible-pins.json');
const practiceFeedbackPins = require('../content/full-mock/practice-feedback-compatible-pins.json');
const practiceQuestionFirstPins = require('../content/full-mock/practice-question-first-compatible-pins.json');
const legacyReportPins = require('../content/full-mock/legacy-report-compatible-pins.json');
const speakingMockRepeatPins = require('../content/full-mock/speaking-mock-repeat-compatible-pins.json');
const singleReviewAzurePins = require('../content/full-mock/single-review-azure-compatible-pins.json');
const strictAzureDeliveryPins = require('../content/full-mock/strict-azure-delivery-compatible-pins.json');
const nativeAzurePins = require('../content/full-mock/native-azure-feedback-compatible-pins.json');
const rtsPracticeBandPins = require('../content/full-mock/rts-practice-bands-compatible-pins.json');
const sharedDeliveryReplayPins = require('../content/full-mock/shared-delivery-replay-compatible-pins.json');
const rtsPracticeScoringPins = require('../content/full-mock/rts-practice-scoring-compatible-pins.json');
const deliveryDeadlinePins = require('../content/full-mock/delivery-reassessment-deadline-compatible-pins.json');
const contextualReassessmentPins = require('../content/full-mock/contextual-reassessment-compatible-pins.json');
const deliveryTraitRecoveryPins = require('../content/full-mock/delivery-trait-recovery-compatible-pins.json');
const savedFullMockReceiptPins = require('../content/full-mock/saved-full-mock-receipt-compatible-pins.json');
const confirmedRateLimitPins = require('../content/full-mock/confirmed-rate-limit-recovery-compatible-pins.json');
const deadlinePins = require('../content/full-mock/background-scoring-deadline-compatible-pins.json');
const independentRecoveryPins = require('../content/full-mock/independent-full-mock-recovery-compatible-pins.json');
const historicalRecoveryPins = require('../content/full-mock/historical-exclusion-recovery-compatible-pins.json');
const completeCoveragePins = require('../content/full-mock/complete-mock-recovery-compatible-pins.json');
const reportRecoveryPins = require('../content/full-mock/report-recovery-compatible-pins.json');
const deliveryActivationPins = require('../content/full-mock/delivery-v2-activation-compatible-pins.json');
const speakingVersionPins = require('../content/full-mock/speaking-version-compatible-pins.json');
const evidenceReviewPins = require('../content/full-mock/combined-delivery-compatible-pins.json');
const deliveryReviewPins = require('../content/full-mock/contextual-delivery-compatible-pins.json');
const allFluencyReviewPins = require('../content/full-mock/all-fluency-review-compatible-pins.json');
const fluencyValidationPins = require('../content/full-mock/fluency-validation-compatible-pins.json');
const fluencyRecoveryPins = require('../content/full-mock/fluency-recovery-compatible-pins.json');
const naturalPausePins = require('../content/full-mock/natural-pause-compatible-pins.json');
const speakingReplayPins = require('../content/full-mock/speaking-replay-compatible-pins.json');
const practiceClipReplayPins = require('../content/full-mock/practice-clip-replay-compatible-pins.json');
const freshFullMockReassessmentPins = require('../content/full-mock/fresh-speaking-reassessment-compatible-pins.json');
const reassessmentPolicyPins = require('../content/full-mock/reassessment-policy-compatible-pins.json');
const pearsonPronunciationGuidePins = require('../content/full-mock/pearson-pronunciation-guide-compatible-pins.json');
const imageFeedbackPins = require('../content/full-mock/practice-image-feedback-compatible-pins.json');
const practiceNextPins = require('../content/full-mock/practice-next-compatible-pins.json');
const retiredAudioReviewPins = require('../content/full-mock/retired-audio-review-compatible-pins.json');
const mockPronScorePins = require('../content/full-mock/mock-pronscore-compatible-pins.json');
const pronunciationCompositePins = require('../content/full-mock/pronunciation-composite-compatible-pins.json');
const recentSourcePins = [
  require('../content/full-mock/practice-trait-evidence.json'),
  require('../content/full-mock/practice-lexical-review.json'),
  require('../content/full-mock/practice-recovery-low.json'),
  require('../content/full-mock/swt-long-retry.json'),
  require('../content/full-mock/swt-practice-recovery.json'),
  require('../content/full-mock/recording-pause.json'),
  require('../content/full-mock/two-retries.json'),
  ...require('../content/full-mock/portal-enrolment-compatible-pins.json'),
  require('../content/full-mock/practice-review-words-compatible-pins.json'),
  require('../content/full-mock/spoken-spelling-compatible-pins.json'),
  pronunciationCompositePins,
  // Vocabulary transport and individual practice timing do not change mock scoring.
  ...require('../content/full-mock/reading-vocabulary-timing-compatible-pins.json'),
  // Keep the exact post-Kokoro snapshot and its predecessor available to saved attempts.
  ...require('../content/full-mock/kokoro-practice-compatible-pins.json'),
  require('../content/full-mock/rajdeep-publication-compatible-pins.json'),
  ...mockPronScorePins,
  require('../content/full-mock/practice-score-privacy-compatible-pins.json'),
  require('../content/full-mock/mock-prosody-compatible-pins.json'),
  require('../content/full-mock/portal-audit-fixes-compatible-pins.json'),
  require('../content/full-mock/verified-interruption-compatible-pins.json'),
  require("../content/full-mock/practice-list-navigation-compatible-pins.json"),
  require('../content/full-mock/read-only-practice-compatible-pins.json'),
  require('../content/full-mock/practice-prosody-retry-compatible-pins.json'),
  require('../content/full-mock/practice-prosody-fluency-compatible-pins.json'),
  ...require('../content/full-mock/practice-swt-first-assessment-compatible-pins.json'),
  require('../content/full-mock/full-mock-recording-review-compatible-pins.json'),
  require('../content/full-mock/essay-practice-sample-compatible-pins.json'),
  require('../content/full-mock/essay-coverage-retry-compatible-pins.json'),
  require('../content/full-mock/durable-essay-budget-compatible-pins.json'),
  require('../content/full-mock/essay-openai-output-budget-compatible-pins.json'),
  require('../content/full-mock/confirmed-unusable-audio-compatible-pins.json'),
  require('../content/full-mock/full-mock-pending-content-compatible-pins.json'),
  require('../content/full-mock/writing-mock-swt-budget-compatible-pins.json'),
  require('../content/full-mock/writing-mock-swt-recovery-compatible-pins.json'),
  require('../content/full-mock/practice-prosody-feedback-compatible-pins.json'),
  retiredAudioReviewPins,
  nativeAzurePins.prosodySdk,
  nativeAzurePins,
  strictAzureDeliveryPins,
  require('../content/full-mock/practice-recording-worker-compatible-pins.json'),
  require('../content/full-mock/speaking-assessment-window-compatible-pins.json'),
  require('../content/full-mock/speaking-recording-upload-compatible-pins.json'),
  require('../content/full-mock/release-verification-compatible-pins.json'),
  require('../content/full-mock/luna-snapshot-activation-compatible-pins.json'),
  require('../content/full-mock/luna-activation-compatible-pins.json'),
  require('../content/full-mock/luna-transport-preparation-compatible-pins.json')
];
function previousReviewedSnapshot(current, pins) {
  if (!Object.entries(pins.currentFiles).every(([name, sha]) => current.scoringSources.files[name]?.sha256 === sha)) return null;
  const sources = structuredClone(current.scoringSources);
  for (const [name, entry] of Object.entries(pins.previousFiles)) {
    if (entry) sources.files[name] = structuredClone(entry);
    else delete sources.files[name];
  }
  if (digest(sources) !== pins.previousDigest) return null;
  return { ...current, scoringSources:sources };
}
function previousRtsSnapshot(current) {
  for (const pins of recentSourcePins) current = previousReviewedSnapshot(current, pins) ?? current;
  current = previousReviewedSnapshot(current, freshFullMockReassessmentPins) ?? current;
  current = previousReviewedSnapshot(current, practiceClipReplayPins) ?? current;
  current = previousReviewedSnapshot(current, reassessmentPolicyPins) ?? current;
  current = previousReviewedSnapshot(current, pearsonPronunciationGuidePins) ?? current;
  current = previousReviewedSnapshot(current, rtsPracticeBandPins) ?? current;
  current = previousReviewedSnapshot(current, sharedDeliveryReplayPins) ?? current;
  current = previousReviewedSnapshot(current, rtsPracticeScoringPins) ?? current;
  current = previousReviewedSnapshot(current, deliveryDeadlinePins) ?? current;
  current = previousReviewedSnapshot(current, contextualReassessmentPins) ?? current;
  current = previousReviewedSnapshot(current, deliveryTraitRecoveryPins) ?? current;
  current = previousReviewedSnapshot(current, savedFullMockReceiptPins) ?? current;
  current = previousReviewedSnapshot(current, confirmedRateLimitPins) ?? current;
  current = previousReviewedSnapshot(current, deadlinePins) ?? current;
  current = previousReviewedSnapshot(current, independentRecoveryPins) ?? current;
  current = previousReviewedSnapshot(current, historicalRecoveryPins) ?? current;
  current = previousReviewedSnapshot(current, completeCoveragePins) ?? current;
  current = previousReviewedSnapshot(current, reportRecoveryPins) ?? current;
  current = previousReviewedSnapshot(current, deliveryActivationPins) ?? current;
  current = previousReviewedSnapshot(current, speakingVersionPins) ?? current;
  current = previousReviewedSnapshot(current, evidenceReviewPins) ?? current;
  current = previousReviewedSnapshot(current, deliveryReviewPins) ?? current;
  current = previousReviewedSnapshot(current, allFluencyReviewPins) ?? current;
  current = previousReviewedSnapshot(current, fluencyValidationPins) ?? current;
  current = previousReviewedSnapshot(current, fluencyRecoveryPins) ?? current;
  current = previousReviewedSnapshot(current, naturalPausePins) ?? current;
  current = previousReviewedSnapshot(current, speakingReplayPins) ?? current;
  current = previousReviewedSnapshot(current, pearsonPronunciationGuidePins) ?? current;
  current = previousReviewedSnapshot(current, singleReviewAzurePins) ?? current;
  current = previousReviewedSnapshot(current, practiceNextPins) ?? current;
  current = previousReviewedSnapshot(current, speakingMockRepeatPins) ?? current;
  current = previousReviewedSnapshot(current, imageFeedbackPins) ?? current;
  current = previousReviewedSnapshot(current, legacyReportPins) ?? current;
  current = previousReviewedSnapshot(current, practiceQuestionFirstPins) ?? current;
  current = previousReviewedSnapshot(current, practiceFeedbackPins) ?? current;
  current = previousReviewedSnapshot(current, summaryHighlightPins) ?? current;
  current = previousReviewedSnapshot(current, quickRecoveryFluencyPins) ?? current;
  current = previousReviewedSnapshot(current, writingDescriptorPins) ?? current;
  current = previousReviewedSnapshot(current, fluencySecondReviewPins) ?? current;
  current = previousReviewedSnapshot(current, praatPins) ?? current;
  current = previousReviewedSnapshot(current, fluencyPins) ?? current;
  current = previousReviewedSnapshot(current, sstVocabularyPins) ?? current;
  current = previousReviewedSnapshot(current, sstTranscriptReviewPins) ?? current;
  current = previousReviewedSnapshot(current, swtReviewPins) ?? current;
  current = previousReviewedSnapshot(current, sstCoachingPins) ?? current;
  current = previousReviewedSnapshot(current, SWT_VOCABULARY_UPGRADE) ?? current;
  current = previousPracticeIndexSnapshot(current, practiceProviderPins) ?? current;
  current = previousPracticeIndexSnapshot(current, summaryProviderPins) ?? current;
  current = previousPracticeIndexSnapshot(current, sstPracticeRecoveryPins) ?? current;
  current = previousPracticeIndexSnapshot(current, submittedAnswerHistoryPins) ?? current;
  current = previousPracticeIndexSnapshot(current, rtsPracticeRepairPins) ?? current;
  current = previousPracticeIndexSnapshot(current, passageSearchPins) ?? current;
  current = previousPracticeIndexSnapshot(current, transcriptSearchPins) ?? current;
  current = previousPracticeIndexSnapshot(current) ?? current;
  current = previousSwtImportSnapshot(current) ?? current;
  current = previousExamReportsSnapshot(current) ?? current;
  const pins = require('../content/full-mock/rts-content-upgrade-pins.json');
  if (digest(current.scoringSources) !== pins.currentDigest) return null;
  const sources = structuredClone(current.scoringSources);
  for (const [file, entry] of Object.entries(pins.previousFiles)) {
    if (entry) sources.files[file] = entry;
    else delete sources.files[file];
  }
  if (digest(sources) !== SWT_COMPATIBILITY.teachingSamples.currentDigest) return null;
  return { ...current, scoringSources: sources };
}
function compatibleTransportUpgrade(saved, current, visited = new Set()) {
  // Several audited upgrade paths converge on the same historical snapshot.
  // A comparison need only explore each exact snapshot once.
  const currentHash = digest(current);
  if (visited.has(currentHash)) return false;
  visited.add(currentHash);
  // Source projections preserve the frozen provider and model for each task.
  for (const pins of recentSourcePins) {
    const previous = previousReviewedSnapshot(current, pins);
    if (previous && (digest(saved) === digest(previous) || compatibleTransportUpgrade(saved, previous, visited))) return true;
  }
  if (saved.configuration?.sst?.provider !== current.configuration.sst.provider
    || saved.configuration?.sst?.model !== current.configuration.sst.model) return false;
  const beforeFreshFullMockReassessment = previousReviewedSnapshot(current, freshFullMockReassessmentPins);
  if (beforeFreshFullMockReassessment) return digest(saved) === digest(beforeFreshFullMockReassessment) || compatibleTransportUpgrade(saved, beforeFreshFullMockReassessment, visited);
  const beforePracticeClipReplay = previousReviewedSnapshot(current, practiceClipReplayPins);
  if (beforePracticeClipReplay) return digest(saved) === digest(beforePracticeClipReplay) || compatibleTransportUpgrade(saved, beforePracticeClipReplay, visited);
  const beforeReassessmentPolicy = previousReviewedSnapshot(current, reassessmentPolicyPins);
  if (beforeReassessmentPolicy) return digest(saved) === digest(beforeReassessmentPolicy) || compatibleTransportUpgrade(saved, beforeReassessmentPolicy, visited);
  // Older papers retain their saved delivery version under the shared scorer.
  const beforeRtsPracticeBands = previousReviewedSnapshot(current, rtsPracticeBandPins);
  if (beforeRtsPracticeBands) return digest(saved) === digest(beforeRtsPracticeBands) || compatibleTransportUpgrade(saved, beforeRtsPracticeBands, visited);
  const beforeSharedDeliveryReplay = previousReviewedSnapshot(current, sharedDeliveryReplayPins);
  if (beforeSharedDeliveryReplay) return digest(saved) === digest(beforeSharedDeliveryReplay) || compatibleTransportUpgrade(saved, beforeSharedDeliveryReplay, visited);
  const beforePearsonPronunciationGuide = previousReviewedSnapshot(current, pearsonPronunciationGuidePins);
  if (beforePearsonPronunciationGuide) return digest(saved) === digest(beforePearsonPronunciationGuide) || compatibleTransportUpgrade(saved, beforePearsonPronunciationGuide, visited);
  // The RTS practice policy changes neither Full Mock scoring nor transcription.
  const beforeRtsPracticeScoring = previousReviewedSnapshot(current, rtsPracticeScoringPins);
  if (beforeRtsPracticeScoring) return digest(saved) === digest(beforeRtsPracticeScoring) || compatibleTransportUpgrade(saved, beforeRtsPracticeScoring, visited);
  const beforeDeliveryDeadline = previousReviewedSnapshot(current, deliveryDeadlinePins);
  if (beforeDeliveryDeadline) return digest(saved) === digest(beforeDeliveryDeadline) || compatibleTransportUpgrade(saved, beforeDeliveryDeadline, visited);
  const beforeContextualReassessment = previousReviewedSnapshot(current, contextualReassessmentPins);
  if (beforeContextualReassessment) return digest(saved) === digest(beforeContextualReassessment) || compatibleTransportUpgrade(saved, beforeContextualReassessment, visited);
  const beforeDeliveryTraitRecovery = previousReviewedSnapshot(current, deliveryTraitRecoveryPins);
  if (beforeDeliveryTraitRecovery) return digest(saved) === digest(beforeDeliveryTraitRecovery) || compatibleTransportUpgrade(saved, beforeDeliveryTraitRecovery, visited);
  const beforeSavedFullMockReceipt = previousReviewedSnapshot(current, savedFullMockReceiptPins);
  if (beforeSavedFullMockReceipt) return digest(saved) === digest(beforeSavedFullMockReceipt) || compatibleTransportUpgrade(saved, beforeSavedFullMockReceipt, visited);
  const beforeConfirmedRateLimit = previousReviewedSnapshot(current, confirmedRateLimitPins);
  if (beforeConfirmedRateLimit) return digest(saved) === digest(beforeConfirmedRateLimit) || compatibleTransportUpgrade(saved, beforeConfirmedRateLimit, visited);
  const beforeDeadline = previousReviewedSnapshot(current, deadlinePins);
  if (beforeDeadline) return digest(saved) === digest(beforeDeadline) || compatibleTransportUpgrade(saved, beforeDeadline, visited);
  const beforeIndependentRecovery = previousReviewedSnapshot(current, independentRecoveryPins);
  if (beforeIndependentRecovery) return digest(saved) === digest(beforeIndependentRecovery) || compatibleTransportUpgrade(saved, beforeIndependentRecovery, visited);
  const beforeHistoricalRecovery = previousReviewedSnapshot(current, historicalRecoveryPins);
  if (beforeHistoricalRecovery) return digest(saved) === digest(beforeHistoricalRecovery) || compatibleTransportUpgrade(saved, beforeHistoricalRecovery, visited);
  const beforeCompleteCoverage = previousReviewedSnapshot(current, completeCoveragePins);
  if (beforeCompleteCoverage) return digest(saved) === digest(beforeCompleteCoverage) || compatibleTransportUpgrade(saved, beforeCompleteCoverage, visited);
  const beforeReportRecovery = previousReviewedSnapshot(current, reportRecoveryPins);
  if (beforeReportRecovery) return digest(saved) === digest(beforeReportRecovery) || compatibleTransportUpgrade(saved, beforeReportRecovery, visited);
  const beforeDeliveryActivation = previousReviewedSnapshot(current, deliveryActivationPins);
  if (beforeDeliveryActivation) return digest(saved) === digest(beforeDeliveryActivation) || compatibleTransportUpgrade(saved, beforeDeliveryActivation, visited);
  const beforeSpeakingVersions = previousReviewedSnapshot(current, speakingVersionPins);
  if (beforeSpeakingVersions) return digest(saved) === digest(beforeSpeakingVersions) || compatibleTransportUpgrade(saved, beforeSpeakingVersions, visited);
  const beforeEvidenceReview = previousReviewedSnapshot(current, evidenceReviewPins);
  if (beforeEvidenceReview) return digest(saved) === digest(beforeEvidenceReview) || compatibleTransportUpgrade(saved, beforeEvidenceReview, visited);
  const beforeDeliveryReview = previousReviewedSnapshot(current, deliveryReviewPins);
  if (beforeDeliveryReview) return digest(saved) === digest(beforeDeliveryReview) || compatibleTransportUpgrade(saved, beforeDeliveryReview, visited);
  const beforeAllFluencyReview = previousReviewedSnapshot(current, allFluencyReviewPins);
  if (beforeAllFluencyReview) return digest(saved) === digest(beforeAllFluencyReview) || compatibleTransportUpgrade(saved, beforeAllFluencyReview, visited);
  const beforeFluencyValidation = previousReviewedSnapshot(current, fluencyValidationPins);
  if (beforeFluencyValidation) return digest(saved) === digest(beforeFluencyValidation) || compatibleTransportUpgrade(saved, beforeFluencyValidation, visited);
  const beforeFluencyRecovery = previousReviewedSnapshot(current, fluencyRecoveryPins);
  if (beforeFluencyRecovery) return digest(saved) === digest(beforeFluencyRecovery) || compatibleTransportUpgrade(saved, beforeFluencyRecovery, visited);
  const beforeNaturalPauses = previousReviewedSnapshot(current, naturalPausePins);
  if (beforeNaturalPauses) return digest(saved) === digest(beforeNaturalPauses) || compatibleTransportUpgrade(saved, beforeNaturalPauses, visited);
  const beforeSpeakingReplay = previousReviewedSnapshot(current, speakingReplayPins);
  if (beforeSpeakingReplay) return digest(saved) === digest(beforeSpeakingReplay) || compatibleTransportUpgrade(saved, beforeSpeakingReplay, visited);
  const beforeSingleReviewAzure = previousReviewedSnapshot(current, singleReviewAzurePins);
  if (beforeSingleReviewAzure) return digest(saved) === digest(beforeSingleReviewAzure) || compatibleTransportUpgrade(saved, beforeSingleReviewAzure, visited);
  // Standalone Reading navigation shares a pinned source file with the native scorer.
  const beforePracticeNext = previousReviewedSnapshot(current, practiceNextPins);
  if (beforePracticeNext) return digest(saved) === digest(beforePracticeNext) || compatibleTransportUpgrade(saved, beforePracticeNext, visited);
  const beforeSpeakingMockRepeat = previousReviewedSnapshot(current, speakingMockRepeatPins);
  if (beforeSpeakingMockRepeat) return digest(saved) === digest(beforeSpeakingMockRepeat) || compatibleTransportUpgrade(saved, beforeSpeakingMockRepeat, visited);
  const beforeImageFeedback = previousReviewedSnapshot(current, imageFeedbackPins);
  if (beforeImageFeedback) return digest(saved) === digest(beforeImageFeedback) || compatibleTransportUpgrade(saved, beforeImageFeedback, visited);
  const beforeLegacyReport = previousReviewedSnapshot(current, legacyReportPins);
  if (beforeLegacyReport) return digest(saved) === digest(beforeLegacyReport) || compatibleTransportUpgrade(saved, beforeLegacyReport, visited);
  const beforePracticeQuestionFirst = previousReviewedSnapshot(current, practiceQuestionFirstPins);
  if (beforePracticeQuestionFirst) return digest(saved) === digest(beforePracticeQuestionFirst) || compatibleTransportUpgrade(saved, beforePracticeQuestionFirst, visited);
  const beforePracticeFeedback = previousReviewedSnapshot(current, practiceFeedbackPins);
  if (beforePracticeFeedback) return digest(saved) === digest(beforePracticeFeedback) || compatibleTransportUpgrade(saved, beforePracticeFeedback, visited);
  // Earlier contextual results keep the score and evidence policy they were issued with.
  const beforeSummaryHighlights = previousReviewedSnapshot(current, summaryHighlightPins);
  if (beforeSummaryHighlights) return digest(saved) === digest(beforeSummaryHighlights) || compatibleTransportUpgrade(saved, beforeSummaryHighlights, visited);
  const beforeQuickRecovery = previousReviewedSnapshot(current, quickRecoveryFluencyPins);
  if (beforeQuickRecovery) return digest(saved) === digest(beforeQuickRecovery) || compatibleTransportUpgrade(saved, beforeQuickRecovery, visited);
  const beforeWritingDescriptors = previousReviewedSnapshot(current, writingDescriptorPins);
  if (beforeWritingDescriptors) return digest(saved) === digest(beforeWritingDescriptors) || compatibleTransportUpgrade(saved, beforeWritingDescriptors, visited);
  const beforeSecondReview = previousReviewedSnapshot(current, fluencySecondReviewPins);
  if (beforeSecondReview) return digest(saved) === digest(beforeSecondReview) || compatibleTransportUpgrade(saved, beforeSecondReview, visited);
  // Existing contextual-Fluency snapshots retain their exact audio-only policy.
  const beforePraat = previousReviewedSnapshot(current, praatPins);
  if (beforePraat) return digest(saved) === digest(beforePraat) || compatibleTransportUpgrade(saved, beforePraat, visited);
  // Pending attempts with the exact earlier source inventory retain Azure Fluency.
  const beforeFluency = previousReviewedSnapshot(current, fluencyPins);
  if (beforeFluency && (digest(saved) === digest(beforeFluency) || compatibleTransportUpgrade(saved, beforeFluency, visited))) return true;
  const beforeSstVocabulary = previousReviewedSnapshot(current, sstVocabularyPins);
  if (beforeSstVocabulary && (digest(saved) === digest(beforeSstVocabulary) || compatibleTransportUpgrade(saved, beforeSstVocabulary, visited))) return true;
  const beforeSstTranscriptReview = previousReviewedSnapshot(current, sstTranscriptReviewPins);
  if (beforeSstTranscriptReview && (digest(saved) === digest(beforeSstTranscriptReview) || compatibleTransportUpgrade(saved, beforeSstTranscriptReview, visited))) return true;
  const beforeSwtReview = previousReviewedSnapshot(current, swtReviewPins);
  if (beforeSwtReview && (digest(saved) === digest(beforeSwtReview) || compatibleTransportUpgrade(saved, beforeSwtReview, visited))) return true;
  const beforeSstCoaching = previousReviewedSnapshot(current, sstCoachingPins);
  if (beforeSstCoaching && (digest(saved) === digest(beforeSstCoaching) || compatibleTransportUpgrade(saved, beforeSstCoaching, visited))) return true;
  // Pending SWT responses use the policy recorded in the frozen snapshot.
  const beforeSwtVocabulary = previousReviewedSnapshot(current, SWT_VOCABULARY_UPGRADE);
  if (beforeSwtVocabulary && (digest(saved) === digest(beforeSwtVocabulary) || compatibleTransportUpgrade(saved, beforeSwtVocabulary, visited))) return true;
  const beforePracticeProvider = previousPracticeIndexSnapshot(current, practiceProviderPins);
  if (beforePracticeProvider && (digest(saved) === digest(beforePracticeProvider) || compatibleTransportUpgrade(saved, beforePracticeProvider, visited))) return true;
  const beforeSummaryProvider = previousPracticeIndexSnapshot(current, summaryProviderPins);
  if (beforeSummaryProvider && (digest(saved) === digest(beforeSummaryProvider) || compatibleTransportUpgrade(saved, beforeSummaryProvider, visited))) return true;
  const beforeSstPracticeRecovery = previousPracticeIndexSnapshot(current, sstPracticeRecoveryPins);
  if (beforeSstPracticeRecovery && (digest(saved) === digest(beforeSstPracticeRecovery) || compatibleTransportUpgrade(saved, beforeSstPracticeRecovery, visited))) return true;
  const beforeSubmittedAnswerHistory = previousPracticeIndexSnapshot(current, submittedAnswerHistoryPins);
  if (beforeSubmittedAnswerHistory && (digest(saved) === digest(beforeSubmittedAnswerHistory) || compatibleTransportUpgrade(saved, beforeSubmittedAnswerHistory, visited))) return true;
  const beforeRtsPracticeRepair = previousPracticeIndexSnapshot(current, rtsPracticeRepairPins);
  if (beforeRtsPracticeRepair && (digest(saved) === digest(beforeRtsPracticeRepair) || compatibleTransportUpgrade(saved, beforeRtsPracticeRepair, visited))) return true;
  const beforePassageSearch = previousPracticeIndexSnapshot(current, passageSearchPins);
  if (beforePassageSearch && (digest(saved) === digest(beforePassageSearch) || compatibleTransportUpgrade(saved, beforePassageSearch, visited))) return true;
  const beforeTranscriptSearch = previousPracticeIndexSnapshot(current, transcriptSearchPins);
  if (beforeTranscriptSearch && (digest(saved) === digest(beforeTranscriptSearch) || compatibleTransportUpgrade(saved, beforeTranscriptSearch, visited))) return true;
  const beforePracticeIndex = previousPracticeIndexSnapshot(current);
  if (beforePracticeIndex && (digest(saved) === digest(beforePracticeIndex) || compatibleTransportUpgrade(saved, beforePracticeIndex, visited))) return true;
  const beforeImport = previousSwtImportSnapshot(current);
  if (beforeImport && (digest(saved) === digest(beforeImport) || compatibleTransportUpgrade(saved, beforeImport, visited))) return true;
  const beforeReports = previousExamReportsSnapshot(current);
  if (beforeReports && (digest(saved) === digest(beforeReports) || compatibleTransportUpgrade(saved, beforeReports, visited))) return true;
  const beforeRts = previousRtsSnapshot(current);
  if (beforeRts && (digest(saved) === digest(beforeRts) || compatibleTransportUpgrade(saved, beforeRts, visited))) return true;

  // The teaching examples changed without changing the SWT scorer. Project
  // the exact release back through the standalone practice rewrite release.
  const teachingSamples = SWT_COMPATIBILITY.teachingSamples;
  if (digest(current.scoringSources) === teachingSamples.currentDigest) {
    const sources = structuredClone(current.scoringSources);
    for (const [name, sha256] of Object.entries(teachingSamples.previousFiles)) sources.files[name].sha256 = sha256;
    if (digest(sources) === SWT_COMPATIBILITY.practiceRewrites.currentDigest) {
      const previous = { ...current, scoringSources: sources };
      if (digest(saved) === digest(previous) || compatibleTransportUpgrade(saved, previous, visited)) return true;
    }
  }

  // The practice rewrite endpoint shares server.js with Full Mock. Only this
  // exact source revision can project back to the previous release.
  const rewrites = SWT_COMPATIBILITY.practiceRewrites;
  if (digest(current.scoringSources) === rewrites.currentDigest) {
    const sources = structuredClone(current.scoringSources);
    for (const [file, hash] of Object.entries(rewrites.previousHashes)) sources.files[file].sha256 = hash;
    if (digest(sources) === SWT_COMPATIBILITY.currentDigest) {
      const previous = { ...current, scoringSources: sources };
      if (digest(saved) === digest(previous) || compatibleTransportUpgrade(saved, previous, visited)) return true;
    }
  }

  // The exact audited release also runs the previous SWT policy for saved
  // snapshots. This projection does not migrate their grades or providers.
  if (digest(current.scoringSources) === SWT_COMPATIBILITY.currentDigest
    && digest(PREVIOUS_SWT_SOURCES) === SWT_COMPATIBILITY.previousDigest) {
    const previous = { ...current, scoringSources: PREVIOUS_SWT_SOURCES };
    if (digest(saved) === digest(previous) || compatibleTransportUpgrade(saved, previous, visited)) return true;
  }

  // Only standalone practice repairs malformed completed DI reviews. Default
  // mock requests/graders and the exported transcription function are unchanged.
  const practiceReview=require('../content/full-mock/di-practice-review-compatible-sources.json');
  if(digest(current.scoringSources)===practiceReview.currentDigest&&digest(practiceReview.previous)===practiceReview.previousDigest){
    const prior={...current,scoringSources:practiceReview.previous};
    if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
  }

  const diUpgrade=require('../content/full-mock/di-number-context-upgrade-pins.json');
  const diBefore=require('../content/full-mock/di-number-context-previous-sources.json');
  if([require('../describe-image-academy').VERSION,require('../describe-image-academy').LEGACY_VERSION].includes(saved.configuration.speakingContent.describeImagePolicy)
    &&digest(diBefore)===diUpgrade.previousDigest
    &&Object.keys(current.scoringSources.files).sort().join()===diUpgrade.currentFiles.join()
    &&Object.entries(diUpgrade.changed).every(([name,sha])=>current.scoringSources.files[name]?.sha256===sha)
    &&Object.entries(diBefore.files).every(([name,pin])=>name in diUpgrade.changed||digest(current.scoringSources.files[name])===digest(pin))){
    const prior={...current,scoringSources:structuredClone(diBefore),configuration:{...current.configuration,
      speakingContent:{...current.configuration.speakingContent,describeImagePolicy:saved.configuration.speakingContent.describeImagePolicy}}};
    if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
  }

  const listeningUpgrade=require('../content/full-mock/listening-skill-compatible-sources.json');
  if(digest(current.scoringSources)===listeningUpgrade.currentDigest&&digest(listeningUpgrade.previous)===listeningUpgrade.previousDigest){
    const prior={...current,scoringSources:listeningUpgrade.previous};
    if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
  }
  // Staff authentication changes transport only. Bind the exact source pair
  // so pending attempts keep their original graders and confirmed results.
  const staffPins=require('../content/full-mock/staff-login-compatible-pins.json');
  if(current.scoringSources.files['server.js']?.sha256===staffPins.newServer
    &&current.scoringSources.files['full-mock/assessment.js']?.sha256===staffPins.newAssessment){
    const sources=structuredClone(current.scoringSources);
    sources.files['server.js'].sha256=staffPins.oldServer;
    sources.files['full-mock/assessment.js'].sha256=staffPins.oldAssessment;
    if(digest(sources)===staffPins.oldSourcesDigest){
      const prior={...current,scoringSources:sources};
      if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
    }
  }
  // Retain the exact pre-selection transport for frozen attempts. Graders,
  // models, paper contents and recorded results do not change in this upgrade.
  const selectionPins=require('../content/full-mock/paper-selection-compatible-pins.json');
  if(current.scoringSources.files['full-mock/store.js']?.sha256===selectionPins.newStore
    &&current.scoringSources.files['full-mock/assessment.js']?.sha256===selectionPins.newAssessment){
    const sources=structuredClone(current.scoringSources);
    sources.files['full-mock/store.js'].sha256=selectionPins.oldStore;
    sources.files['full-mock/assessment.js'].sha256=selectionPins.oldAssessment;
    if(digest(sources)===selectionPins.oldSourcesDigest){
      const prior={...current,scoringSources:sources};
      if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
    }
  }
  // Skipping audio on an individual Reading reattempt changes only its UI.
  // Project this exact source pair to the previous frozen snapshot so saved
  // Full Mocks can finish with their original graders and confirmed marks.
  const audioSkipPins=require('../content/full-mock/audio-skip-compatible-pins.json');
  if(current.scoringSources.files['public/reading-practice.js']?.sha256===audioSkipPins.newReading
    &&current.scoringSources.files['full-mock/assessment.js']?.sha256===audioSkipPins.newAssessment){
    const sources=structuredClone(current.scoringSources);
    sources.files['full-mock/assessment.js'].sha256=audioSkipPins.oldAssessment;
    if(digest(sources)===audioSkipPins.currentReadingSourcesDigest){
      const prior={...current,scoringSources:sources};
      if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
    }
    sources.files['public/reading-practice.js'].sha256=audioSkipPins.oldReading;
    if(digest(sources)===audioSkipPins.oldSourcesDigest){
      const prior={...current,scoringSources:sources};
      if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
    }
  }
  // New attempts use one continuous Azure request per recording. Project only
  // this exact source upgrade when validating older, chunk-scored attempts.
  const wholeRecordingPins=require('../content/full-mock/whole-recording-upgrade-pins.json');
  if(current.scoringSources.files['full-mock/adapters.js']?.sha256===wholeRecordingPins.newAdapter
    &&current.scoringSources.files['full-mock/assessment.js']?.sha256===wholeRecordingPins.newAssessment){
    const sources=structuredClone(current.scoringSources);
    sources.files['full-mock/adapters.js'].sha256=wholeRecordingPins.oldAdapter;
    sources.files['full-mock/assessment.js'].sha256=wholeRecordingPins.oldAssessment;
    const previous={...current,scoringSources:sources};
    if(digest(saved)===digest(previous)||compatibleTransportUpgrade(saved, previous, visited))return true;
  }
  // Pausing changes clocks, recording transport and the Reading mock player,
  // but leaves frozen scoring rules and successful assessments untouched.
  // Only this exact deployed source pair may project to its previous snapshot.
  const pauseBefore=require('../content/full-mock/pause-previous-sources.json');
  const pauseFiles={
    'full-mock/api.js':'e6a83754194feeea73c8034afd797862ffe7019b3f1fb91beab80bd5516686c8',
    'full-mock/session.js':'42ce3ff414bb37fbfcb8e7ca4917a44ff83a3e07d90597c85856d69aaeef486e',
    'public/reading-mock-tools.js':'6766b45368eb780a587dcac94cb2520fdd28520ce7a7b76dade61a93ad5dfee1',
    'public/reading-practice.js':'6ccd25fa306b632394b5ffa48ee714e80081e09a4c8aabb7e000032592c00498'
  };
  if(digest(pauseBefore)==='d9ff0f99245c924a8f162bd2091b2c9ea3bff382f75ad53495b07ebd4ce593bf'
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(pauseBefore.files).sort().join()
    &&Object.entries(pauseFiles).every(([name,sha])=>current.scoringSources.files[name]?.sha256===sha)
    &&Object.entries(pauseBefore.files).every(([name,pin])=>name==='full-mock/assessment.js'||name in pauseFiles
      ||digest(current.scoringSources.files[name])===digest(pin))){
    const projected={...current,scoringSources:structuredClone(pauseBefore)};
    if(digest(saved)===digest(projected)||compatibleTransportUpgrade(saved, projected, visited))return true;
  }
  // A saved mock may predate the SST validation fix. Permit only the exact
  // deployed source set and the two reviewed files changed by that fix.
  const priorSstForm=require('../content/full-mock/sst-form-previous-sources.json');
  if(digest(priorSstForm)==='440337cbe7def5558d2c6d146c69d1a0f7257457bac2948a5982fc7435860f8b'
    &&current.scoringSources.files['writing-lab-scoring.js']?.sha256!==priorSstForm.files['writing-lab-scoring.js']?.sha256
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(priorSstForm.files).sort().join()
    &&Object.entries(priorSstForm.files).every(([file,pin])=>['full-mock/assessment.js','writing-lab-scoring.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const projected={...current,scoringSources:structuredClone(priorSstForm)};
    if(digest(saved)===digest(projected)||compatibleTransportUpgrade(saved, projected, visited))return true;
  }
  // Keep pre-switch GPT SST attempts on their frozen provider and exact source
  // snapshot; only new attempts use Claude for SST.
  const priorSst=require('../content/full-mock/sst-claude-previous-sources.json');
  if(digest(priorSst)==='9d5cf711521135f63e40339094d9dfb34f1744d6db3ef493f26710fb88c6de35'
    &&(current.configuration.sst.provider==='openai' && current.configuration.sst.model==='gpt-6.1-sol'
      ||current.configuration.speakingContent.provider==='anthropic')
    &&current.scoringSources.files['server.js']?.sha256!==priorSst.files['server.js']?.sha256
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(priorSst.files).sort().join()
    &&Object.entries(priorSst.files).every(([file,pin])=>['full-mock/assessment.js','server.js','writing-lab.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const projected={...current,scoringSources:structuredClone(priorSst)};
    if(digest(saved)===digest(projected)||compatibleTransportUpgrade(saved, projected, visited))return true;
  }
  // Existing attempts remain on the policy they captured. Project this
  // reviewed expansion of the bands to the immediately preceding source set
  // for snapshot validation only; the worker still uses the saved policy.
  const priorAllSpeaking=require('../content/full-mock/all-speaking-bands-compatible-sources.json');
  const deliveryPolicy=require('../speaking-delivery');
  if(digest(priorAllSpeaking)==='381d71114cab2b31e54a8d75be2957d64b71b1a6f1231e0f45d1eea0e146ebeb'
    &&current.configuration.delivery.version===deliveryPolicy.VERSION
    &&current.scoringSources.files['speaking-delivery.js']?.sha256==='b4b046add57ba7f7f0031fc4c6db9d618fdc5abee1db452e693bd1c4970c5ad7'
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(priorAllSpeaking.files).sort().join()
    &&Object.entries(priorAllSpeaking.files).every(([file,pin])=>['full-mock/assessment.js','speaking-delivery.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of ['full-mock/assessment.js','speaking-delivery.js'])sources.files[file]=structuredClone(priorAllSpeaking.files[file]);
    const projectedVersion=saved.configuration.delivery.version===deliveryPolicy.VERSION
      ?deliveryPolicy.VERSION:deliveryPolicy.FREE_RESPONSE_VERSION;
    const prior={...current,configuration:{...current.configuration,delivery:{...current.configuration.delivery,
      version:projectedVersion}},scoringSources:sources};
    if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
  }
  // The explicit reassessment controller changed after the last deployment.
  // Project only that reviewed controller and this validator to the exact
  // previous release, then apply its already-audited snapshot compatibility
  // rules. Native scorers and every other source must match byte for byte.
  const priorReassessment=require('../content/full-mock/reassessment-current-bands-compatible-sources.json');
  if(digest(priorReassessment)==='8dba2e203eb75222a58b2fbf5af75bd9c95fb86f816f580c554a22079d3ee758'
    &&current.scoringSources.files['full-mock/delivery-reassessment.js']?.sha256==='f88c111dc01558160462e708fbf1a174d2ed33959f1c161dd46f00f412c4e34f'
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(priorReassessment.files).sort().join()
    &&Object.entries(priorReassessment.files).every(([file,pin])=>['full-mock/assessment.js','full-mock/delivery-reassessment.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of ['full-mock/assessment.js','full-mock/delivery-reassessment.js'])sources.files[file]=structuredClone(priorReassessment.files[file]);
    const prior={...current,scoringSources:sources};
    if(digest(saved)===digest(prior)||compatibleTransportUpgrade(saved, prior, visited))return true;
  }
  // Existing Full Mocks retain their original acoustic bands when pending
  // delivery work resumes. This exact projection is for validation only;
  // the worker passes the saved delivery policy to the Azure adapter.
  const deliveryBandsBaseline=require('../content/full-mock/delivery-bands-compatible-sources.json');
  const deliveryBandsPins={'speaking-delivery.js':'e0065e9fc096530358d936e3354d02d91d3d73bc11f6976ec98d1df37c379c4c',
    'full-mock/adapters.js':'1f985cc0859c56d177f78aeb15e1316efd84a9641e752eafbb2c73ba97cfd4dd',
    'full-mock/delivery-reassessment.js':current.scoringSources.files['full-mock/delivery-reassessment.js']?.sha256};
  if(digest(deliveryBandsBaseline)==='d1e945dae7b97024da23f8b00d1e6e6c3e10058c74637b23266a2f81fa8e1d1f'
    &&['d25837e3c0809e390a1c0bd9d3f48e6b4dea5bf8b527c00b5a332e52524cfecf','f88c111dc01558160462e708fbf1a174d2ed33959f1c161dd46f00f412c4e34f'].includes(deliveryBandsPins['full-mock/delivery-reassessment.js'])
    &&[require('../speaking-delivery').PREVIOUS_VERSION,require('../speaking-delivery').FREE_RESPONSE_VERSION,require('../speaking-delivery').VERSION].includes(saved.configuration.delivery.version)
    &&[require('../speaking-delivery').FREE_RESPONSE_VERSION,require('../speaking-delivery').VERSION].includes(current.configuration.delivery.version)
    &&Object.entries(deliveryBandsPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(deliveryBandsBaseline.files).sort().join()
    &&Object.entries(deliveryBandsBaseline.files).every(([file,pin])=>[...Object.keys(deliveryBandsPins),'full-mock/assessment.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(deliveryBandsPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(deliveryBandsBaseline.files[file]);
    current={...current,configuration:{...current.configuration,delivery:{...current.configuration.delivery,
      version:saved.configuration.delivery.version}},scoringSources:sources};
    if(digest(saved.scoringSources)===digest(deliveryBandsBaseline))return digest(saved)===digest(current);
  }
  // The explicit SWT/SST retry accepts the exact pre-upgrade source set. It
  // changes recovery eligibility, not the frozen grader, answer or weights.
  const writingBaseline=require('../content/full-mock/writing-retry-compatible-sources.json');
  const writingPins={'full-mock/exclusions.js':'e2ccb984ff76df986b3b661f2cbffff3732b4d1373a43f8b400872eaf489c183'};
  if(digest(writingBaseline)==='d16c926624c8afdaf56c8aa11600afce802bea56a44a3c6584b02d1a31639aa7'
    &&digest(saved.scoringSources)===digest(writingBaseline)
    &&Object.entries(writingPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(writingBaseline.files).sort().join()
    &&Object.entries(writingBaseline.files).every(([file,pin])=>[...Object.keys(writingPins),'full-mock/assessment.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(writingPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(writingBaseline.files[file]);
    return digest(saved)===digest({...current,scoringSources:sources});
  }
  // Allow this bounded retry control to read the exact pre-recovery frozen
  // source manifest. Native graders, paper, provider models and marks stay pinned.
  const creditBaseline=require('../content/full-mock/credit-recovery-compatible-sources.json');
  const creditPins={'full-mock/api.js':'0062761943bf43a420fdb1b89b9d0c41d86823a7a2d0bf352ebe794d81cfde9d',
    'full-mock/exclusions.js':'e2ccb984ff76df986b3b661f2cbffff3732b4d1373a43f8b400872eaf489c183'};
  if(digest(creditBaseline)==='0ce0c3aa2bf5072ff2cc4ca63dfc6e90dd79b24c29117b2fe1472cdff61cf14c'
    &&Object.entries(creditPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(creditBaseline.files).sort().join()
    &&Object.entries(creditBaseline.files).every(([file,pin])=>[...Object.keys(creditPins),'full-mock/assessment.js'].includes(file)
      ||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(creditPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(creditBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(creditBaseline))return digest(saved)===digest(current);
  }
  // Explicit admin resends may adopt available-mark publication for one saved
  // attempt. Existing attempts are never migrated by a read or deployment.
  const earlierBaseline=require('../content/full-mock/earlier-recordings-compatible-sources.json');
  const earlierPins={"full-mock/delivery-reassessment.js":"d9bb5485265457c79211200996ab6a3a85e07b359d2020d94e1980bd628276c6"};
  if(digest(earlierBaseline)==='83cd2cb86c8a001d0d185cfd1c7a5ac528ca56b6774946bde489c2b84af9e962'&&Object.entries(earlierPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(earlierBaseline.files).sort().join()
    &&Object.entries(earlierBaseline.files).every(([file,pin])=>[...Object.keys(earlierPins),'full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(earlierPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(earlierBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(earlierBaseline))return digest(saved)===digest(current);
  }

  // Speaking publication adds protected admin wiring and a scoped queue scan.
  // Frozen Full Mock graders, models and weights remain pinned exactly.
  const speakingBaseline=require('../content/full-mock/speaking-publication-compatible-sources.json');
  const speakingPins={"server.js":"5d68f9fb63e3e835bbedbad0a8ee3220b98fc9184449b10eade435734b7f6cd8"};
  if(digest(speakingBaseline)==='60b5f9e435f71b8c70c5d23cec66c6117b4857d5fe8eeee698624bc6cbf0f486'&&Object.entries(speakingPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(speakingBaseline.files).sort().join()
    &&Object.entries(speakingBaseline.files).every(([file,pin])=>[...Object.keys(speakingPins),'full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(speakingPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(speakingBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(speakingBaseline))return digest(saved)===digest(current);
  }

  // This exact release adds an explicit, snapshot-bound available-marks policy
  // for new attempts. Older attempts retain their original completion rules.
  const availableBaseline=require('../content/full-mock/available-marks-compatible-sources.json');
  const availablePins={"full-mock/adapters.js":"ec18ac8f954632f91432158fdcae9a6079ac183e80e226b3f99ec0b9cd590fec","full-mock/aggregation.js":"d1cd8b4bdcd50c6a94f3006fbef7a02c0d024a6f57b4a08a4984688d98d17497","full-mock/api.js":"87d1847fa810c357945f36b34692b42be87f942333d6dd8d633805414d008b63","full-mock/delivery-reassessment.js":"5e9acff80ed42df1598ba43f7fe3554dea8b647355c620eb8b00f83c0aaea1fa","full-mock/exclusions.js":"5f30710de5bcb527b5ad614b6728d996c1093309aa180889037d4ed482cf2b8a","full-mock/report.js":"2f0a97c79231ffa071e4aaa45fbf8ab655cd4dbbb438e1b5046b60dee9a973c8","full-mock/session.js":"35d81a57f61193d1a94c22ae74cd31cae2cde56e861fd20ec66ae2a050ab5e58","full-mock/store.js":"d338b7204dfc26f3469402d1cef10948ed6a138ade399fe33d64c66722917b32"};
  if(digest(availableBaseline)==='34e5c0e7efcdf5ed3e7c4114e259bf2bf88e794f92e28b58b687a539628bb2c0'&&Object.entries(availablePins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(availableBaseline.files).sort().join()
    &&Object.entries(availableBaseline.files).every(([file,pin])=>[...Object.keys(availablePins),'full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(availablePins),'full-mock/assessment.js'])sources.files[file]=structuredClone(availableBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(availableBaseline))return digest(saved)===digest(current);
  }

  // Exact delivery-publication amendment: prior instructor exclusions retain
  // their original inputs and history; native graders and weights do not change.
  const publicationBaseline=require('../content/full-mock/azure-publication-compatible-sources.json');
  const publicationPins={"full-mock/delivery-reassessment.js":"6c260da8f359d6346051b231e249afec3f9cf6a3b8d282d0f781f1d19aa37604"};
  if(digest(publicationBaseline)==='36f57f111a2c0d6eb26630c7fef30078107e1a9fc263a94d7255f7a3f7763f1e'&&Object.entries(publicationPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(publicationBaseline.files).sort().join()
    &&Object.entries(publicationBaseline.files).every(([file,pin])=>[...Object.keys(publicationPins),'full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(publicationPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(publicationBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(publicationBaseline))return digest(saved)===digest(current);
  }

  // Exact opt-in background/batch delivery transport; frozen native graders stay pinned.
  const batchBaseline=require('../content/full-mock/azure-batch-compatible-sources.json');
  const batchPins={"full-mock/delivery-reassessment.js":"78fca47bf5aa7c3ec6cda8d931333ba665f7f6959e1cbf613082015b401a2162","azure-continuous-delivery.js":"63533d41e2a176c765ff82e4b9c301fe6e9ad4d431d699afa3917cdc7701aa65","full-mock/api.js":"a95b1dd3bb77f9c54f934923276fe4d60dedb6d2bf513ab67235a0d374385952"};
  if(digest(batchBaseline)==='4437c577163cc57a6da18b06cd42deb12aabec2b6dad5f2021c5915649af77e8'&&Object.entries(batchPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(batchBaseline.files).sort().join()
    &&Object.entries(batchBaseline.files).every(([file,pin])=>[...Object.keys(batchPins),'full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(batchPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(batchBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(batchBaseline))return digest(saved)===digest(current);
  }

  // Opt-in Azure replacement controls: project only these exact audited sources.
  // Ordinary graders and all other dependencies must still match the prior lock.
  const deliveryBaseline=require('../content/full-mock/delivery-reassessment-compatible-sources.json');
  const deliveryPins={"full-mock/api.js":"66657f2811a9c399be3fec46be4eed3d712fc5a8d5ffbfa848fc6fd991350cdd","full-mock/audit.js":"c114a950b4c7d858146b50fb88851cc804ef6a8911f67369046a56b852258203","full-mock/delivery-reassessment.js":"c34254f9365e156f5022e054dbae15bd083e9b80902282e0230552d98c5a225f","azure-continuous-delivery.js":"d3a0cb04f88afcfb70016d657f346e74eb9d999617d8667cc2ff227c5b3aad65"};
  if(digest(deliveryBaseline)==='e6769e6c4f35be8731171fafa2c4721609b8cf24b9b3779d04cca5329fd7eddd'&&Object.entries(deliveryPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&Object.keys(current.scoringSources.files).length===Object.keys(deliveryBaseline.files).length+2
    &&Object.entries(deliveryBaseline.files).every(([file,pin])=>[...Object.keys(deliveryPins),'full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of Object.keys(deliveryPins)){
      if(deliveryBaseline.files[file])sources.files[file]=structuredClone(deliveryBaseline.files[file]);else delete sources.files[file];
    }
    sources.files['full-mock/assessment.js']=structuredClone(deliveryBaseline.files['full-mock/assessment.js']);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(deliveryBaseline))return digest(saved)===digest(current);
  }

  // Shared practice-library presentation only. Require this exact reviewed
  // Reading revision and every other native dependency pin before projecting.
  const libraryBaseline=require('../content/full-mock/library-compatible-sources.json');
  if(digest(libraryBaseline)==='1d664c50e459243e94949cb5298f9e7e9992191443b1ff9d2531fa3e03c64ee0'
    &&current.scoringSources.files['public/reading-practice.js']?.sha256==='d7e67dea4258894ebbe63c64fa1463700ad7146c334f85ce1c486a2aeb263bef'
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(libraryBaseline.files).sort().join()
    &&Object.entries(libraryBaseline.files).every(([file,pin])=>['public/reading-practice.js','full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of ['public/reading-practice.js','full-mock/assessment.js'])sources.files[file]=structuredClone(libraryBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(libraryBaseline))return digest(saved)===digest(current);
  }

  // Approved individual Reading workspace: only this exact UI revision may
  // project to the deployed source pins. Native score/feedback functions are
  // byte-identical, and all other dependency pins must match the frozen record.
  const workspaceBaseline=require('../content/full-mock/practice-workspace-compatible-sources.json');
  if(digest(workspaceBaseline)==='90a2253fad8fe48e7cff88512863e4075722cba754f9a6a34c097dbe046feb87'
    &&current.scoringSources.files['public/reading-practice.js']?.sha256==='33da5a971faaf84561f23afe000b9891e3d8e9041575be0eb29eb0956f521832'
    &&Object.keys(current.scoringSources.files).sort().join()===Object.keys(workspaceBaseline.files).sort().join()
    &&Object.entries(workspaceBaseline.files).every(([file,pin])=>['public/reading-practice.js','full-mock/assessment.js'].includes(file)||digest(current.scoringSources.files[file])===digest(pin))){
    const sources=structuredClone(current.scoringSources);
    for(const file of ['public/reading-practice.js','full-mock/assessment.js'])sources.files[file]=structuredClone(workspaceBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(workspaceBaseline))return digest(saved)===digest(current);
  }
  // Exact opt-in instructor recovery/publication wiring. Old papers keep
  // their native graders, models, weights, answers and confirmed stages.
  const reviewBaseline=require('../content/full-mock/admin-review-compatible-sources.json');
  const reviewPins={"full-mock/api.js":"9643c74eb5e52295e2c78fd37f81a6d9ff9f47fa67c8c3ee6798fc903617bae1","full-mock/aggregation.js":"95b6aa39dc1f070d22ad95ecb65e19d391dacdac406b6291130797ed10d1e8af","full-mock/exclusions.js":"cf2fccd5f69eb17b8f100253b94b7e2ad6c994c89f6e5c4bc4488f9fc8cf7e98","full-mock/report.js":"87662d144407dd632ee54da6ffa77c08e232dfded2b712521c8c1c3239a83668","full-mock/audit.js":"b92fe040ae104387d589d493ff3f5513c20ce4f3f1219729f7b1ccb4a0e584d7","mock-result-review.js":"6b129f42dfebb0b46fb0f99d582398540ea1b96c3c0a37f1c459fc3841581878"};
  if(digest(reviewBaseline)==='b09d0448de9e4e8cbcb0d3a064b0a3423610cea4cccfdca6c110ccd9aeeae02e'&&Object.entries(reviewPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(reviewPins),'full-mock/assessment.js']){
      if(reviewBaseline.files[file])sources.files[file]=structuredClone(reviewBaseline.files[file]);else delete sources.files[file];
    }
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(reviewBaseline))return digest(saved)===digest(current);
  }

  // Audio URLs, practice snapshots and fixed HIW playback only. Native score
  // functions, frozen paper contents and provider configuration are unchanged.
  // Explicit post-change pins include this file, so future drift is not waived.
  const audioBaseline=require('../content/full-mock/audio-refresh-compatible-sources.json');
  const audioPins=require('../content/full-mock/audio-refresh-transport-pins.json');
  const audioFiles=['full-mock/assessment.js','public/reading-mock-tools.js','speaking-lab.js'];
  if(digest(audioBaseline)==='6ab41da7fb52b6dc3a10ef2a89ef6a2ad1286e75f0d0f7265c36e86726d681ca'
    &&Object.keys(audioPins).sort().join()===audioFiles.slice().sort().join()
    &&Object.entries(audioPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)
    &&digest(saved.scoringSources)!==digest(current.scoringSources)){
    const sources=structuredClone(current.scoringSources);
    for(const file of audioFiles)sources.files[file]=structuredClone(audioBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(audioBaseline))return digest(saved)===digest(current);
  }
  // Only this reviewed image transport change may adopt the previous sources.
  // Saved papers, native graders, configuration and successful marks remain pinned.
  const imageBaseline=require('../content/full-mock/image-clarity-compatible-sources.json');
  const imagePins={"full-mock/paper.js":"0c172feefc2d7e447338ef10c11fc23405a53b9c65508550fe665ccdfc1fd8df","full-mock/api.js":"74d400fa1438bc2ea0573af567d969f0375f1b5f864eef163108dbd904c56a53"};
  if(digest(imageBaseline)==='034193be33c2bbb80ec52c53682539afaa6a4929e33114cd54245bc82dcdd5c0' && Object.entries(imagePins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(imagePins),'full-mock/assessment.js'])sources.files[file]=structuredClone(imageBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(imageBaseline))return digest(saved)===digest(current);
  }

  // Exact audio-evidence/publication upgrade. Preserve frozen models, native
  // score functions, successful jobs and snapshots; no arbitrary source drift.
  const unclearBaseline=require('../content/full-mock/unclear-audio-compatible-sources.json');
  const unclearPins={"full-mock/adapters.js":"b60ac3338309a30713914e855167ecd97d3c0df2a777a67981d28a9a69e04a2c","full-mock/exclusions.js":"9ba8608328b13b462d495b5b37ca3b9fe7ae65d5f8bddfc664b16710544fde04","full-mock/report.js":"f4b1c12767df25591c6badd5cf2364073bce0cdefec45875948e16240a996b7f"};
  if(digest(unclearBaseline)==='a19d40afbfc52a9ec1812adc05640071193589d74244aefa31d00e54747db64b'&&Object.entries(unclearPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)){
    const sources=structuredClone(current.scoringSources);
    for(const file of [...Object.keys(unclearPins),'full-mock/assessment.js'])sources.files[file]=structuredClone(unclearBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(unclearBaseline))return digest(saved)===digest(current);
  }

  // Email registration/recovery only; retain the preceding session-security
  // snapshot and its historical compatibility chain for existing attempts.
  const emailBaseline=require('../content/full-mock/account-email-compatible-sources.json');
  if(digest(emailBaseline)==='43da96ca5a5e6fda029c7eaa6279dd3e24da91b8f9bad49247c148d7564e8f75'
    &&current.scoringSources.files['server.js']?.sha256==='49b249ffed4307e4daef7a6414c79bc89142ff307e3b1b930730c9b8d4e803f1'){
    const sources=structuredClone(current.scoringSources);
    for(const file of ['server.js','full-mock/assessment.js'])sources.files[file]=structuredClone(emailBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(emailBaseline))return digest(saved)===digest(current);
  }
  // Session revocation changes authentication transport only. Project this exact
  // reviewed server revision onto its prior snapshot; native graders stay pinned.
  const securityBaseline=require('../content/full-mock/session-security-compatible-sources.json');
  if(digest(securityBaseline)==='24f1c9275df50097c21f4b6b589ce981472a42b1e41c36d195200ae4e49787d7'
    &&current.scoringSources.files['server.js']?.sha256==='9a9f5d3eb297d1e49a97578eb1dac69dd9772b628af624a54381f42f64be5816'){
    const sources=structuredClone(current.scoringSources);
    for(const file of ['server.js','full-mock/assessment.js'])sources.files[file]=structuredClone(securityBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)===digest(securityBaseline))return digest(saved)===digest(current);
  }
  // Account/cache transport only; keep old saved attempts on their pinned graders.
  const storageBaseline = require('../content/full-mock/reading-storage-compatible-sources.json');
  if (digest(storageBaseline) === '047313cb885ef75e3804813682ca58561e75ffa5efbeb45377b278267a63efd9' && current.scoringSources.files['public/reading-practice.js']?.sha256 === '73894747029a2abb151e8de0dab2dbd6191b6a3e22246d49ac8109a33f7caa48') {
    const sources = structuredClone(current.scoringSources);
    for (const file of ['public/reading-practice.js','full-mock/assessment.js']) sources.files[file] = structuredClone(storageBaseline.files[file]);
    current = { ...current, scoringSources: sources };
    if (digest(saved.scoringSources) === digest(storageBaseline)) return digest(saved) === digest(current);
  }

  // Presentation-only Reading history update; exact projection preserves older saved graders.
  const historyBaseline = require('../content/full-mock/reading-history-compatible-sources.json');
  if (digest(historyBaseline) === '62360edb16bfb5e718b7441b6f1d94def84c0957803bba130b261f6d10295113' && current.scoringSources.files['public/reading-practice.js']?.sha256 === '278d9167c25e2a48edfe01f6b6fb026feba9ed47671a493b077de4e9df9c3bb4') {
    const sources = structuredClone(current.scoringSources);
    for (const file of ['public/reading-practice.js','full-mock/assessment.js']) sources.files[file] = structuredClone(historyBaseline.files[file]);
    current = { ...current, scoringSources: sources };
    if (digest(saved.scoringSources) === digest(historyBaseline)) return digest(saved) === digest(current);
  }

  // Reviewed exam-flow/volume transport only. Old saved attempts retain their
  // question clocks, canonical papers, native graders and confirmed marks.
  const flowBaseline = require('../content/full-mock/exam-flow-compatible-sources.json');
  const flowPins = {"full-mock/api.js": "06285adb9e42f4623d2378cfe1e67b6807e01124cfe0cf2900f64cb925f9c134", "full-mock/session.js": "bbfcaf22b86e780a7351136b6f7b8f1bc6404109e62260c1ecd957aff3a88a50", "full-mock/store.js": "0726a6228d628ca13dee22ae39d4efb27f6b889c32c9d28bd21c8d035a768630", "public/reading-mock-tools.js": "09f39d17f156b62a05a7a86677c21671cd8833bd00e4f03b7851353b0039a1ae", "public/reading-practice.js": "19241f159f7c5d08b6775f5a9ca7a643976faf67c341e8b2beba33e5f8a9d22a"};
  if (digest(flowBaseline) === 'cb2c5f11942309a543e5983e26c3fc284e8d62f2b348c09aa1eee37b00f9b7cb'
    && Object.entries(flowPins).every(([file, sha]) => current.scoringSources.files[file]?.sha256 === sha)) {
    const sources = structuredClone(current.scoringSources);
    for (const file of [...Object.keys(flowPins), 'full-mock/assessment.js']) sources.files[file] = structuredClone(flowBaseline.files[file]);
    current = { ...current, scoringSources: sources };
    if (digest(saved.scoringSources) === digest(flowBaseline)) return digest(saved) === digest(current);
  }
  // Registry/selected-paper wiring only. Project the exact reviewed revisions
  // before the retained historical compatibility chain; native graders do not change.
  const multiBaseline = require('../content/full-mock/multi-paper-compatible-sources.json');
  const multiPins = { 'full-mock/paper.js': 'b0135ccb3cfae07eca84a94a71a8d295b9df4a6c7523e64310c9f129b105724c', 'full-mock/api.js': 'f5e15c09db0973bd722c716e701e97101025fb8ce25f200c118bcbd97b372208' };
  if (digest(multiBaseline) === '453923d43a08b881e3110faa002dd371ebd9b1d3152e051938e95f7eb492bcdc'
    && Object.entries(multiPins).every(([file, sha]) => current.scoringSources.files[file]?.sha256 === sha)) {
    const sources = structuredClone(current.scoringSources);
    for (const file of [...Object.keys(multiPins), 'full-mock/assessment.js']) sources.files[file] = structuredClone(multiBaseline.files[file]);
    current = { ...current, scoringSources: sources };
    if (digest(saved.scoringSources) === digest(multiBaseline)) return digest(saved) === digest(current);
  }
  // Only these reviewed recovery/publication changes may project to the exact
  // preceding sources. Native scores, models, weights and frozen papers stay pinned.
  const automaticBaseline=require('../content/full-mock/automatic-final-question-compatible-sources.json');
  const automaticPins={"full-mock/store.js":"611a7d3e714b256a1ed9a253d234f2f439d64aabb79b1eccafb0599c57577c47","full-mock/exclusions.js":"ba95a1cff0e1eb6a9b4404a969f7753cc41d325289b4f6066182be0e3675827f","full-mock/report.js":"40c4de49dabcf6b9e0271e94d38a1d077cd03e1e16f20244cbce9d923bafa962"};
  if(digest(automaticBaseline)==='e0cf7ab9c7b9b26b0bbbd7e00be93b62cc9a47558928e546a838130d95853f39'&&Object.entries(automaticPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)){
    const sources=structuredClone(current.scoringSources);
    for(const file of Object.keys(automaticPins))sources.files[file]=structuredClone(automaticBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)==='e0cf7ab9c7b9b26b0bbbd7e00be93b62cc9a47558928e546a838130d95853f39'){
      const before=automaticBaseline.files,after=sources.files;
      if(Object.keys(before).sort().join()!==Object.keys(after).sort().join()
        ||Object.keys(before).some(name=>name!=='full-mock/assessment.js'&&digest(before[name])!==digest(after[name])))return false;
      return digest({...saved,scoringSources:sources})===digest(current);
    }
  }

  // Explicit final-RS instructor exclusion changes support/report metadata only.
  // Project only these reviewed revisions; every native grader stays pinned.
  const instructorBaseline=require('../content/full-mock/instructor-delivery-compatible-sources.json');
  const instructorPins={"full-mock/api.js":"62e6070977272f8048a7d1775d5027347e797e231283f2f682445a39bab86807","full-mock/aggregation.js":"beff601c82209621acc5c3cf887e262872af57358abd101958249420f44a390a","full-mock/exclusions.js":"70b5eddcffe990db57e91b363263d58ed5cc8741bd050656cd40a00727217b30","full-mock/report.js":"9b72b59d3acd64c1152987a03fc78150547dc2a8a42a85773b5e8c70d61ec683"};
  if(digest(instructorBaseline)==='2e52b3e9138572c77b25dce4449226743d670ddef70de98e91d7ede4f2b6ec94'&&Object.entries(instructorPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)){
    const sources=structuredClone(current.scoringSources);
    for(const file of Object.keys(instructorPins))sources.files[file]=structuredClone(instructorBaseline.files[file]);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)==='2e52b3e9138572c77b25dce4449226743d670ddef70de98e91d7ede4f2b6ec94'){
      const before=instructorBaseline.files,after=sources.files;
      if(Object.keys(before).sort().join()!==Object.keys(after).sort().join()
        ||Object.keys(before).some(name=>name!=='full-mock/assessment.js'&&digest(before[name])!==digest(after[name])))return false;
      return digest({...saved,scoringSources:sources})===digest(current);
    }
  }
  // Exact display-only SWT projection: preserve every old scorer, model,
  // frozen paper and successful grade while permitting the reviewed report.
  const swtBaseline=require('../content/full-mock/swt-report-compatible-sources.json');
  if(digest(swtBaseline)==='c1e09ab7a00a95a17f6333180c8d85383775863ae0ebb0729d6f9802fc2800bc'
    &&current.scoringSources.files['full-mock/report.js']?.sha256==='edfa78b2080259f118e37b4da059037330e68043f73999e915c777740d27309e'){
    const sources=structuredClone(current.scoringSources);
    sources.files['full-mock/report.js']=structuredClone(swtBaseline.files['full-mock/report.js']);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)==='c1e09ab7a00a95a17f6333180c8d85383775863ae0ebb0729d6f9802fc2800bc'){
      const before=swtBaseline.files,after=sources.files;
      if(Object.keys(before).sort().join()!==Object.keys(after).sort().join()
        ||Object.keys(before).some(name=>name!=='full-mock/assessment.js'&&digest(before[name])!==digest(after[name])))return false;
      return digest({...saved,scoringSources:sources})===digest(current);
    }
  }
  // Portal dates change account eligibility, not saved mock grades. Only this
  // reviewed server revision may project to the immediately preceding sources.
  const accessDateBaseline=require('../content/full-mock/portal-access-compatible-sources.json');
  if(digest(accessDateBaseline)==='715019270d27e1e59160b5b94728b481fe176a94863f60d40d80eb1fc705730b'
    &&current.scoringSources.files['server.js']?.sha256==='045f22095439a1d950a717cc58c9b657852d93df904121041d6f65824fc7ef32'){
    const sources=structuredClone(current.scoringSources);
    sources.files['server.js']=structuredClone(accessDateBaseline.files['server.js']);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)==='715019270d27e1e59160b5b94728b481fe176a94863f60d40d80eb1fc705730b'){
      const before=accessDateBaseline.files,after=sources.files;
      if(Object.keys(before).sort().join()!==Object.keys(after).sort().join()
        ||Object.keys(before).some(name=>name!=='full-mock/assessment.js'&&digest(before[name])!==digest(after[name])))return false;
      return digest({...saved,scoringSources:sources})===digest(current);
    }
  }
  // This exact player projection adds only the saved DI title. Normalize it
  // before the older transport projections; graders and frozen papers stay pinned.
  const titleBaseline=require('../content/full-mock/image-title-compatible-sources.json');
  if(digest(titleBaseline)==='1cac95ab20ebb7e900f07792220c85370ad11efa999eff0c52d3b7cada8f931f'
    &&current.scoringSources.files['full-mock/paper.js']?.sha256==='fd69d2f6e9a54ed460374792cd40b2bacda688a0463a8d42747445ccf485c286'){
    const sources=structuredClone(current.scoringSources);
    sources.files['full-mock/paper.js']=structuredClone(titleBaseline.files['full-mock/paper.js']);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)==='1cac95ab20ebb7e900f07792220c85370ad11efa999eff0c52d3b7cada8f931f'){
      const before=titleBaseline.files,after=sources.files;
      if(Object.keys(before).sort().join()!==Object.keys(after).sort().join()
        ||Object.keys(before).some(name=>name!=='full-mock/assessment.js'&&digest(before[name])!==digest(after[name])))return false;
      return digest({...saved,scoringSources:sources})===digest(current);
    }
  }
  // Explicit instructor audio exclusions are additive metadata. These exact
  // revisions preserve every native grader, model, weight and original result.
  const exclusionBaseline=require('../content/full-mock/audio-exclusion-compatible-sources.json');
  const exclusionPins={"full-mock/audit.js":"cb14bda7e8a6a1a5ab12a56058ab044dc670f3c42da1084041d5d28c9f79b494","full-mock/aggregation.js":"f4b7a071e74520288d799a7a0477c01be1b603f3d72477ce3434353c356f1863","full-mock/exclusions.js":"28e5e0f7b6ac5897efa49cdc2be05c418dee7034ad5eaef021f38f80d705fafe","full-mock/api.js":"043f78fd660ae2f96c19b42f7d491203555d17904c2a025ba2111f4ac9c6634d","full-mock/report.js":"a85fda2fe0d90a75b044837fcf06f045edba283b0c210fc20827de2234eaaee1","server.js":"f7a1a04a570e13bcac8e158ca6744fb71e14b7986080e1229038c69b6530b742"};
  if(digest(exclusionBaseline)==='2a399fe767a214a45ca3584fad8b9e7fd03c4dbcb4d53d6f15e66e9b9e446ce1' && Object.entries(exclusionPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)) {
    const sources=structuredClone(current.scoringSources);
    for(const file of Object.keys(exclusionPins)) {
      if(exclusionBaseline.files[file])sources.files[file]=structuredClone(exclusionBaseline.files[file]);
      else delete sources.files[file];
    }
    // Assessment orchestration already permits reviewed transport revisions.
    sources.files['full-mock/assessment.js']=structuredClone(exclusionBaseline.files['full-mock/assessment.js']);
    current={...current,scoringSources:sources};
    if(digest(saved)===digest(current))return true;
  }
  // Reviewed DI practice catalogue/snapshot changes do not affect a frozen
  // Full Mock grader or its transcription function. Normalize only this exact
  // source pair before the existing historical compatibility projections.
  const diBaseline=require('../content/full-mock/di-reference-compatible-sources.json');
  if(digest(diBaseline)==='c305c6a6c5289f2416157300be3bc8620f21e7b5676c9d6b1924a31bb18ef65e' && current.scoringSources.files['speaking-lab.js']?.sha256==='e145fd88f91c38823251827571279c0762a76ce0bed6ddc8f9d020dfbf745de5') {
    const sources=structuredClone(current.scoringSources);
    sources.files['speaking-lab.js']=structuredClone(diBaseline.files['speaking-lab.js']);
    current={...current,scoringSources:sources};
    if(digest(saved.scoringSources)==='c305c6a6c5289f2416157300be3bc8620f21e7b5676c9d6b1924a31bb18ef65e') {
      const before=diBaseline.files,after=sources.files;
      if(Object.keys(before).sort().join()!==Object.keys(after).sort().join()
        ||Object.keys(before).some(name=>name!=='full-mock/assessment.js'&&digest(before[name])!==digest(after[name])))return false;
      return digest({...saved,scoringSources:sources})===digest(current);
    }
  }
  // Reviewed recovery scheduling/failure metadata only. Project these exact
  // transport revisions before comparing frozen native scoring dependencies.
  const recoveryBaseline=require('../content/full-mock/unattended-recovery-compatible-sources.json');
  const recoveryPins={'server.js':'aaefe394b205162a28edac3a6d2de2aaa2effe771dea9e79ed7e933b49269684','full-mock/adapters.js':'03c75d443499754f79bb413d7259a5e3d1256bb2662e96a1251876a040767ed7','public/writing-lab-report.js':'a7af66b3c6a2ea981ad765989d1515ca6253d701de70a880d7be6967405a7236'};
  if(digest(recoveryBaseline)==='3206f5b41431719469205fab45e5ac5447b3b4ddcc4a470e437b1af6cdfb46c2'&&Object.entries(recoveryPins).every(([file,sha])=>current.scoringSources.files[file]?.sha256===sha)){
    const sources=structuredClone(current.scoringSources);
    for(const file of Object.keys(recoveryPins))sources.files[file]=structuredClone(recoveryBaseline.files[file]);
    current={...current,scoringSources:sources};
  }

  // Reviewed queue/UI changes only; native Reading scoring and clocks are
  // unchanged. Project this exact source revision before legacy comparisons.
  if(digest(saved.scoringSources)!==digest(recoveryBaseline)&&current.scoringSources.files['public/reading-practice.js']?.sha256==='002b102f1b879cc979538f85b3cdffcecb05bcf6097206ea9bfb74873f8b357b') {
    const sources=structuredClone(current.scoringSources);
    sources.files['public/reading-practice.js'].sha256='b3dab5bb17ec4028c6ea80e447fb0cf316fd7582badcfbc466279eeb9913d862';
    current={...current,scoringSources:sources};
  }
  const feedbackOnly=['3206f5b41431719469205fab45e5ac5447b3b4ddcc4a470e437b1af6cdfb46c2','85e89a7ca24556fc4b2d579d179492d67c66d995e5bc6c7e2f8635b18121e20e','a5f44654e3b334187b9a39b6ad87d34d8372a045c55c74e635cca1bd1c035771'].includes(digest(saved.scoringSources));
  if(!feedbackOnly)current={...current,scoringSources:practiceModeSources(current.scoringSources)};
  const practiceModeOnly=digest(saved.scoringSources)==='f4e704c74e86c0e43d31c4c4167c3bc637540737ba08de68ba0fa79fd46baaf4';
  // This baseline already contains the latest account transport. Older baselines
  // still use the exact account projection below; no scorer or model is relaxed.
  const questionContentBase = COMPATIBLE_BASES.find(([value])=>value===require('../content/full-mock/question-content-compatible-sources.json'));
  const contentOnly = feedbackOnly || digest(questionContentBase[0]) === questionContentBase[1] && digest(saved.scoringSources) === questionContentBase[1];
  if (!contentOnly && !practiceModeOnly) current={...current,scoringSources:accountSources(current.scoringSources)};
  const accountBase=COMPATIBLE_BASES.find(([value])=>value===require('../content/full-mock/account-compatible-sources.json'));
  const [practice,practiceHash]=COMPATIBLE_BASES.find(([value])=>value===require('../content/full-mock/tester-guide-compatible-sources.json'));
  if(contentOnly||practiceModeOnly){
    // Only the frozen paper loader and the worker's paper lookup changed.
  }else if(digest(accountBase[0])===accountBase[1]&&digest(saved.scoringSources)===accountBase[1]){
    // This exact account-only upgrade keeps all native sources and saved marks.
  }else if(digest(practice)===practiceHash&&digest(saved.scoringSources)===practiceHash){
    const sources=structuredClone(current.scoringSources);
    if(sources.files['public/reading-practice.js']?.sha256==='b3dab5bb17ec4028c6ea80e447fb0cf316fd7582badcfbc466279eeb9913d862'&&
      sources.files['speaking-lab.js']?.sha256==='15e7b543c49ab8e290b5f430a6e9ebd5e7c46da3b147311a62d562ce10a13150'){
      for(const name of ['public/reading-practice.js','speaking-lab.js'])sources.files[name]=structuredClone(practice.files[name]);
    }
    current={...current,scoringSources:sources};
  }else current = {...current,scoringSources:transportSources(current.scoringSources)};
  const baseline = COMPATIBLE_BASES.find(([value, hash]) => digest(value) === hash && digest(saved.scoringSources) === hash)?.[0];
  if (!baseline) return false;
  const allowed = new Set(['full-mock/access.js','full-mock/api.js','full-mock/assessment.js','full-mock/recording.js','full-mock/store.js','full-mock/report.js']);
  // Alert wiring does not change a grader. Permit only the reviewed before/after
  // server pair, rather than allowing arbitrary future changes to server.js.
  if(baseline.files['server.js'].sha256==='14980c74f5a99b1ef65b656550a790b2469c5ed86cd0c4c2e1eff3c590768d8e'
    && current.scoringSources.files['server.js'].sha256===ALERT_SERVER_SHA256)allowed.add('server.js');
  const before = baseline.files, after = current.scoringSources.files;
  // Allow exactly the versioned content-loader revision. Native graders, the
  // saved paper hash, its maxima, configuration and successful marks stay pinned.
  if (before['full-mock/paper.js']?.sha256 === '042f2b4cc8c48b359f8514804c22f9717d81c9c381429a8645df53fb659a0ce7'
    && after['full-mock/paper.js']?.sha256 === 'b2d7c30ef08994db7e01aa71a644243ebe66a1b0d10a0590099d03c8f72de8e6') allowed.add('full-mock/paper.js');
  // Only the audited practice-navigation revision may change this shared file.
  // Its exported transcription function is byte-for-byte unchanged.
  if (before['speaking-lab.js']?.sha256 === '76cd004fe38a26819d0621a985a12c439daaeaebaeda6f58b92e4120c40a7cb1'
    && after['speaking-lab.js']?.sha256 === '759f6aa54529eb5979aae0bb87b4663fabcf9ea0da3b3c61ecbf7972fadaf479') allowed.add('speaking-lab.js');
  // This exact revision changes only assessment completion options: independent
  // delivery evidence, explicit DI review and the Essay time budget. Retain marks.
  if (before['full-mock/adapters.js']?.sha256 === '940e500ccad7169994e3637557b3511c37e64489e626bdb803b13056559326f2'
    && after['full-mock/adapters.js']?.sha256 === '41132b2eee6c0fd9402b6f6ee3831118f951fc48547037f8f2412f63fe280e76') allowed.add('full-mock/adapters.js');
  if (Object.keys(before).sort().join() !== Object.keys(after).sort().join()
    || Object.keys(before).some(name => !allowed.has(name) && digest(before[name]) !== digest(after[name]))) return false;
  return digest({ ...saved, scoringSources:current.scoringSources }) === digest(current);
}
const ALERT_SERVER_SHA256='a952f788eb10c493a3614796bf5b5d8f9af985a51f23e6ffb681e6cd22886459';
function recoverableUploadDelay(job, response) {
  const segments = media.retainedSegments(response);
  return job?.status === 'pending' && ['late-recording','interrupted-recording','recording-not-ready'].includes(job.reason)
    && segments.length === 1 && !segments[0].lateActivation && media.completeSegment(segments[0]);
}
const {DELAYS:RECOVERY_DELAYS,MAX_BACKGROUND_RECOVERY_ROUNDS}=require('../mock-recovery-policy');
const RECOVERY_REASONS = new Set(['transcription-unavailable','content-unavailable','delivery-unavailable','writing-unavailable']);
function canRecover(job, requireAll=false, retryAudio=false) {
  const reason=job?.result?.reason||job?.reason;
  return job?.status === 'failed' && (RECOVERY_REASONS.has(reason) || requireAll && reason==='assessment-unavailable')
    && !job.uncertain && !job.recoveryBlocked && !Object.values(job.stages || {}).some(stage => !stage || stage.uncertain || stage.recoveryBlocked || stage.status==='running' || !retryAudio && (stage.audioQuality==='insufficient-speech' || ['quiet_audio','unintelligible_audio'].includes(stage.failureCode)) || stage.failureCode!=null&&require('../mock-recovery-policy').failure({status:stage.failureCode}).blocked);
}
function hasRecoverableItems(assessment,requireAll) {
  const recovery=assessment.excludedRecovery;
  if(recovery?.status==='reopened')return recovery.questionIds.some(id=>!assessment.exclusions?.[id]&&
    require('./exclusions').certainExcludedFailure(assessment,assessment.items[id]).eligible);
  return Object.entries(assessment.items).some(([id,job])=>
    canRecover(job,requireAll,assessment.recovery?.bounded)&&assessment.exclusions?.[id]?.previousJobHash!==digest(job));
}
function scheduleRecovery(assessment, at, requireAll=false) {
  const recovery = assessment.recovery;
  if (!recovery) return; // Older held attempts require an explicit request to arm recovery.
  delete recovery.nextAt;
  if (assessment.status === 'complete') { recovery.status = 'complete'; return; }
  if (assessment.status === 'processing') return;
  if (!hasRecoverableItems(assessment,requireAll)) { recovery.status = 'held'; return; }
  if(recovery.bounded && recovery.retries>=2){recovery.status='held';return;}
  if (recovery.retries >= (requireAll?MAX_BACKGROUND_RECOVERY_ROUNDS:RECOVERY_DELAYS.length)) {
    recovery.status = requireAll?'held':'exhausted';
    return;
  }
  const providerDelay = Math.max(0,...Object.values(assessment.items).filter(job=>job.status==='failed')
    .flatMap(job=>Object.values(job.stages||{})).filter(stage=>!stage?.recoveryBlocked&&!stage?.uncertain)
    .map(stage=>Number.isFinite(stage?.retryAfterMs)?stage.retryAfterMs:0));
  recovery.status = 'scheduled';
  recovery.nextAt = at + Math.max(RECOVERY_DELAYS[requireAll?Math.min(recovery.retries,3):recovery.retries],providerDelay);
  if(recovery.bounded){
    recovery.firstFailureAt ??= at;
    recovery.nextAt=Math.max(at+providerDelay,recovery.firstFailureAt+(recovery.retries?120000:30000));
  }
}
function createEngine({ store, adapters = createAdapters(), providerConfiguration = configuration(), previousAdapters, previousProviderConfiguration,
  historicalAdapters = [], legacyAdapters, legacyProviderConfiguration, independentRecovery = null, prosodyDelivery = false,
  now = Date.now, assemble = media.assemble, concurrency = 2, paper = loadPaper(), papers = registeredPapers() } = {}) {
  const useProsody=prosodyDelivery;
  const currentConfiguration=useProsody?{...providerConfiguration,delivery:{...providerConfiguration.delivery,
    locale:'en-US',version:require('../speaking-delivery').PRONSCORE_PROSODY_VERSION}}:providerConfiguration;
  const currentSnapshot = snapshot(currentConfiguration, undefined, paper), jobs = new Map(); let sweep, closing = false, recovering = false; const recoveryErrors = new Set();
  const deadlineSignals = new Map();
  const historical = historicalAdapters.filter(value => value?.adapters && value?.providerConfiguration);
  const previousConfiguration = previousAdapters && previousProviderConfiguration;
  const legacy = legacyAdapters && legacyProviderConfiguration;
  for (const config of [previousConfiguration, legacy, ...historical.map(entry => entry.providerConfiguration)].filter(Boolean)) validateProviderConfiguration(config);
  const { scoringSources } = currentSnapshot;
  const preRtsSources = previousRtsSnapshot(currentSnapshot)?.scoringSources;
  // New attempts use the active paper. In-flight attempts continue against the
  // explicitly retained frozen paper, rather than adopting replacement questions.
  const trustedPapers = new Map([...papers, paper].map(value => [digest(value), value]));
  const trustedSnapshots = new Map([...trustedPapers].map(([paperHash, paperValue]) => {
    const isActivePaper = paperHash === currentSnapshot.paperHash;
    const nativeMaxima = isActivePaper ? currentSnapshot.nativeMaxima : maximaForPaper(paperValue);
    const build = config => buildSnapshot(config, scoringSources, paperHash, nativeMaxima);
    const current = isActivePaper ? currentSnapshot : build(currentConfiguration);
    const previous = previousConfiguration ? build(previousConfiguration) : null;
    const beforeProsody=useProsody?build(providerConfiguration):null;
    const beforePronunciationComposite=useProsody?build({...currentConfiguration,delivery:{
      ...currentConfiguration.delivery,version:require('../speaking-delivery').PRACTICE_PROSODY_VERSION
    }}):null;
    const archived = historical.map(entry => ({ adapters:entry.adapters, snapshot:build(entry.providerConfiguration), resumeWithoutSnapshot:entry.resumeWithoutSnapshot }));
    const resume = archived.find(entry => entry.resumeWithoutSnapshot === true)
      ?? { snapshot:previous ?? beforeProsody ?? current, adapters:previous ? previousAdapters : adapters };
    const preRts = preRtsSources ? deepFreeze({ ...resume.snapshot, scoringSources:preRtsSources }) : null;
    return [paperHash, { current, hash: digest(current), compatibleAdapters: new Map(), preRts, preRtsHash: preRts && digest(preRts),
      preRtsAdapters:resume.adapters, previous, beforeProsody, beforePronunciationComposite, historical:archived, legacy:legacy ? build(legacy) : null }];
  }));
  const independent = require('./independent-recovery').createRunner({store,now,assemble,validate,assess:assessWithSnapshot,
    config:paper.module==='listening'?null:independentRecovery});
  function validate(state) {
    const saved = state.assessment, trusted = trustedSnapshots.get(state.paperHash);
    if (trusted && saved && digest(saved.snapshot) === saved.snapshotHash && saved.version === VERSION && saved.snapshot.paperHash === state.paperHash) {
      if (saved.snapshotHash === trusted.hash) return adapters;
      if (saved.snapshotHash === trusted.preRtsHash) return trusted.preRtsAdapters;
      const cached = trusted.compatibleAdapters.get(saved.snapshotHash);
      if (cached) return cached;
      // Reuse a verified match for subsequent scoring stages of the same
      // frozen snapshot. Its integrity is still checked on every read.
      const candidates = [[trusted.current, adapters], [trusted.beforePronunciationComposite, adapters], [trusted.beforeProsody, adapters], [trusted.previous, previousAdapters],
        ...(trusted.historical || []).map(value => [value.snapshot, value.adapters]), [trusted.legacy, legacyAdapters]];
      for (const [candidate, adapter] of candidates) {
        if (candidate && (saved.snapshotHash===digest(candidate)||compatibleTransportUpgrade(saved.snapshot,candidate))) {
          trusted.compatibleAdapters.set(saved.snapshotHash,adapter);
          return adapter;
        }
      }
    }
    throw fail('This attempt uses a different assessment version. Its saved answers and results are retained.', 409);
  }
  async function finalizeDeadline(uid, id, saved) {
    const record = saved || await store.get(uid, id);
    if (!record) throw fail('Attempt not found.',404);
    if (!deadlineDue(record.state, now())) return record.state;
    const state = await store.update(uid, id, current => {
      if (deadlineDue(current, now())) {
        validate(current);
        releaseDeadline(current, record.paper, now());
      }
      return current;
    });
    if (state.assessment?.deadlinePublication) deadlineSignals.get(uid + ':' + id)?.();
    return state;
  }
  async function request(uid, id, { retry = false } = {}) {
    const saved = await store.get(uid, id); if (!saved) throw fail('Attempt not found.', 404);
    const state = await store.update(uid, id, state => {
      if (state.status !== 'submitted') throw fail('Submit the test before requesting assessment.');
      const trusted = trustedSnapshots.get(state.paperHash);
      if (!state.assessment && trusted) {
        // New attempts already have a snapshot. Pre-snapshot attempts retain the old RTS rubric.
        const previous = trusted.preRts;
        if (!previous) throw fail('The historical assessment version could not be verified.', 409);
        state.assessment = stateFor(previous);
      }
      validate(state);
      if(require('../mock-result-review').held(state))throw fail('This report is awaiting instructor review and publication.');
      if (state.assessment.deadlinePublication || releaseDeadline(state, saved.paper, now())) return state;
      if(retry&&(needsAllQuestions(state)||recoveringExclusions(state)))return state;
      if (state.assessment.status === 'processing' || state.assessment.status === 'complete' && aggregate(saved.paper, state).ready) return state;
      if(retry&&Object.values(state.assessment.items).some(job=>job.status!=='assessed'&&Object.values(job.stages||{}).some(stage=>stage.uncertain)))throw fail('An earlier assessment request must be confirmed before it can be repeated. Your saved responses are retained.',409);
      if (state.assessment.run && !retry) return state;
      state.assessment.recovery ||= { version:1, retries:0 };
      if(!state.assessment.run && needsAllQuestions(state) && saved.paper.questions.length===65)state.assessment.recovery.bounded=true;
      state.assessment.recovery.status = 'armed'; delete state.assessment.recovery.nextAt; delete state.assessment.recovery.automaticRun;
      delete state.assessment.recovery.finalQuestionReview;
      state.assessment.status = 'processing'; state.assessment.run++; state.assessment.requestedAt = now(); return state;
    });
    if (state.assessment.status === 'processing') queue(uid, id);
    return state;
  }
  async function retryUnavailable(uid,id,body={}) {
    const {operation,evidenceHash:expected,questionIds,confirmRetry}=body;
    if(!/^[a-zA-Z0-9:_-]{8,100}$/.test(operation||'') || !/^[a-f0-9]{64}$/.test(expected||'')
      || !Array.isArray(questionIds) || !questionIds.length || questionIds.length>65
      || new Set(questionIds).size!==questionIds.length || questionIds.some(value=>typeof value!=='string')
      || confirmRetry!==true)throw fail('Confirm the exact unavailable questions to retry.',400);
    const record=await store.get(uid,id);if(!record)throw fail('Attempt not found.',404);
    const exclusions=require('./exclusions');
    const requestHash=digest({expected,questionIds:[...questionIds].sort(),confirmRetry});
    const state=await store.update(uid,id,state=>{
      validate(state);
      const a=state.assessment,previous=a.retryUnavailableOperations?.[operation];
      if(previous){if(previous.requestHash!==requestHash)throw fail('This operation belongs to a different retry.',409);return state;}
      if(state.status!=='submitted'||a.status!=='complete'||a.deadlinePublication||a.lease?.expiresAt>now()
        ||require('../mock-result-review').held(state)||!aggregate(record.paper,state).ready)
        throw fail('Inspect the settled published attempt before retrying unavailable scores.',409);
      if(exclusions.evidenceHash(state)!==expected)throw fail('Saved evidence changed. Inspect the attempt again.',409);
      for(const questionId of questionIds){
        const index=record.paper.questions.findIndex(candidate=>candidate.id===questionId);
        if(index<0||!exclusions.retryableUnavailable(state,record.paper.questions[index],state.responses[index+1],a.items[questionId]))
          throw fail('Only saved, certain provider failures can be retried.',409);
      }
      const beforeResponsesHash=digest(state.responses.map(inputHash));
      const beforeConfirmedHash=digest(Object.fromEntries(Object.entries(a.items).filter(([,job])=>job.status==='assessed')));
      a.retryUnavailableOperations||={};
      a.retryUnavailableOperations[operation]={requestHash,at:now(),questionIds:[...questionIds],beforeEvidenceHash:expected,
        beforeResponsesHash,beforeConfirmedHash,priorExclusions:Object.fromEntries(questionIds.map(key=>[key,a.exclusions[key]]))};
      a.excludedRecovery={version:exclusions.EXCLUDED_RECOVERY_VERSION,status:'reopened',snapshotHash:a.snapshotHash,
        at:now(),questionIds:[...questionIds],operation,
        priorExclusions:a.retryUnavailableOperations[operation].priorExclusions,
        priorJobs:Object.fromEntries(questionIds.map(key=>[key,a.items[key]]))};
      for(const questionId of questionIds)delete a.exclusions[questionId];
      a.recovery||={version:1,retries:0};a.recovery.retries=0;a.recovery.status='armed';
      delete a.recovery.nextAt;delete a.recovery.automaticRun;
      a.status='processing';a.run++;a.requestedAt=now();
      return state;
    });
    if(state.assessment.status==='processing')queue(uid,id);
    return state;
  }
  async function reopenUnavailable(uid,id) {
    const record=await store.get(uid,id);
    if(!record||record.paper.module==='listening')return;
    const exclusions=require('./exclusions');
    if(!exclusions.pendingExcludedRecovery(record.state)||record.state.assessment.lease?.expiresAt>now())return;
    const ready=new Map(),recordingChecks={};
    for(const key of exclusions.recoverableExcludedQuestions(record.state,record.paper)){
      const index=record.paper.questions.findIndex(candidate=>candidate.id===key);
      const response=record.state.responses[index+1],question=record.paper.questions[index].question;
      const fingerprint=inputHash(response);
      if(SPOKEN.has(question.type)){
        const audio=await assemble(uid,id,question,response,{getChunk:store.getChunk});
        if(audio.status!=='ready'){
          const code=['recording-integrity','recording-decode'].includes(audio.reason)?audio.reason:'recording-unavailable';
          recordingChecks[key]={inputHash:fingerprint,jobHash:digest(record.state.assessment.items[key]),code};
          continue;
        }
      }
      ready.set(key,fingerprint);
    }
    const state=await store.update(uid,id,current=>{
      const a=current.assessment;
      if(!exclusions.pendingExcludedRecovery(current)||a.lease?.expiresAt>now())return current;
      const markChecked=(status,details={})=>{
        a.excludedRecovery={version:exclusions.EXCLUDED_RECOVERY_VERSION,status,snapshotHash:a.snapshotHash,at:now(),...details};
        return current;
      };
      try{validate(current);}catch(error){
        if(error.status===409)return markChecked('snapshot-unavailable');
        throw error;
      }
      const questionIds=exclusions.recoverableExcludedQuestions(current,record.paper)
        .filter(key=>ready.get(key)===a.items[key].inputHash);
      if(!questionIds.length)return markChecked('no-eligible-questions',{recordingChecks});
      markChecked('reopened',{questionIds,recordingChecks,priorExclusions:Object.fromEntries(questionIds.map(key=>[key,a.exclusions[key]])),
        priorJobs:Object.fromEntries(questionIds.map(key=>[key,a.items[key]]))});
      for(const key of questionIds)delete a.exclusions[key];
      a.recovery={version:1,retries:0,status:'armed'};
      a.status='processing';a.run++;a.requestedAt=now();
      return current;
    });
    if(state.assessment?.status==='processing')queue(uid,id);
  }
  async function wakeMedia(uid, id) {
    const record = await store.get(uid, id); if (!record?.state.assessment) return;
    if (deadlineDue(record.state, now())) return finalizeDeadline(uid, id, record);
    const needsMedia = state => !state.assessment.deadlinePublication && !require('../mock-result-review').held(state)
      && !recoveringExclusions(state) && record.paper.questions.some((candidate, index) => {
        const job=state.assessment.items[candidate.id],response=state.responses[index+1];
        return SPOKEN.has(candidate.question.type) && ['pending','assessed'].includes(job?.status)
          && !require('./exclusions').validExclusion(state,candidate,response,job)
          && (job.inputHash!==inputHash(response)||recoverableUploadDelay(job,response));
      });
    if (!needsMedia(record.state)) return record.state;
    const state = await store.update(uid,id,state=>{
      validate(state);
      if(needsMedia(state))state.assessment.status='processing';
      return state;
    });
    if(state.assessment.status==='processing')queue(uid,id);
    return state;
  }
  function queue(uid, id) {
    const key = uid + ':' + id; if (closing || jobs.has(key) || jobs.size >= concurrency) return jobs.get(key);
    const task = work(uid, id); jobs.set(key, task); task.catch(() => {}).finally(() => jobs.delete(key)); return task;
  }
  async function work(uid, id) {
    const lease = randomUUID(); let claimed = false;
    let state = await store.update(uid, id, state => {
      claimed = false; validate(state);
      if (state.status !== 'submitted' || state.assessment.status !== 'processing' || state.assessment.lease?.expiresAt > now()) return state;
      state.assessment.recovery ||= { version:1, retries:0, status:'armed' };
      state.assessment.lease = { id: lease, expiresAt: now() + 180000 }; claimed = true; return state;
    });
    if (!claimed) return;
    const activeAdapters = validate(state);
    const record = await store.get(uid, id), savedPaper = record.paper, attemptHash = state.assessment.snapshotHash;
    if (digest(savedPaper) !== state.paperHash) throw fail('Saved paper integrity failed.', 503);
    if (deadlineDue(state, now())) return finalizeDeadline(uid, id, record);
    const timed = deadlineEnabled(state) && Number.isFinite(state.submittedAt);
    const remaining = () => Math.max(0, state.submittedAt + DEADLINE_MS - now());
    let expired = false, deadlineTimer;
    // A provider may outlive its timeout. Release the worker slot at the
    // deadline even when a writing service has not returned a promise result.
    const expiry = timed && new Promise(resolve => {
      const expire = () => { expired = true; resolve(); };
      deadlineSignals.set(uid + ':' + id, expire);
      deadlineTimer = setTimeout(expire, remaining());
      deadlineTimer.unref?.();
    });
    async function save(update) {
      if (expired) throw fail('Assessment has already closed.');
      const saved = await store.update(uid, id, current => {
        validate(current); if (current.assessment.lease?.id !== lease) throw fail('The assessment worker was replaced.');
        if (releaseDeadline(current, savedPaper, now())) return current;
        update(current); current.assessment.lease.expiresAt = now() + 180000; return current;
      });
      // Throw only after the final report commits, so an in-flight adapter
      // cannot continue from a rejected checkpoint or overwrite that report.
      if (saved.assessment.deadlinePublication) throw fail('Assessment has already closed.');
      return saved;
    }
    const heartbeat = setInterval(() => save(() => {}).catch(() => {}), 15000); heartbeat.unref?.();
    // A lost database acknowledgement must not turn a completed provider
    // response into a grading failure. Only replay fenced storage operations.
    async function localIO(operation) {
      for (let retry = 0; ; retry++) {
        try { return await operation(); }
        catch (error) {
          if (retry >= 2 || error?.status < 500) throw error;
          await new Promise(resolve => setTimeout(resolve, retry ? 200 : 50));
        }
      }
    }
    // Run local marks and writing alongside the two speech workers. Each
    // question is scheduled once and retains the existing retry budget.
    const external = [], writing = [], local = [];
    savedPaper.questions.forEach(({question:{type}}, position) => {
      if (!timed || SPOKEN.has(type)) external.push(position);
      else if (['swt','essay','sst'].includes(type)) writing.push(position);
      else local.push(position);
    });
    let interrupted = false;
    async function itemWorker(positions) {
      while (!closing && !expired && positions.length && !deadlineDue(state,now())) {
        const position = positions.shift();
        try { await assessItem(position); }
        catch {
          if (expired || deadlineDue(state,now())) return;
          // A missing read or interrupted write is not evidence about the
          // answer. Let the other items finish before resuming this run.
          interrupted = true;
          console.warn('[mock-assessment] item interrupted', { id, number:position+1 });
        }
      }
      async function assessItem(position) {
        const candidate = savedPaper.questions[position], q = candidate.question;
        const saved = await localIO(() => store.get(uid, id)), response = saved.state.responses[position + 1];
        if (!response?.sealed) return;
        const fingerprint = inputHash(response), previous = saved.state.assessment.items[candidate.id];
        const budgetRecovery = state.assessment.essayBudgetRecovery;
        const recoveringEssay = budgetRecovery?.run === state.assessment.run;
        if (recoveringEssay && !budgetRecovery.questionIds.includes(candidate.id)) return;
        const reopening=recoveringExclusions(state);
        if(reopening&&(!state.assessment.excludedRecovery.questionIds.includes(candidate.id)
          ||previous?.inputHash!==fingerprint||previous.snapshotHash!==attemptHash
          ||!state.assessment.excludedRecovery.operation&&previous.status==='failed'&&!require('./exclusions').certainExcludedFailure(state.assessment,previous).eligible))return;
        if (require('./exclusions').validExclusion(saved.state, candidate, response, previous)) return;
        if (previous?.inputHash === fingerprint && previous.snapshotHash === attemptHash && previous.status === 'assessed') return;
        if (!recoveringEssay&&!reopening&&state.assessment.recovery?.automaticRun === state.assessment.run && previous?.inputHash === fingerprint
          && previous.snapshotHash === attemptHash && previous.status === 'failed' && !canRecover(previous,needsAllQuestions(state),state.assessment.recovery?.bounded)) return;
        if(savedPaper.module!=='listening'&&previous?.inputHash===fingerprint&&previous.snapshotHash===attemptHash
          &&media.recoveryStatus(response,previous)?.status==='unrecoverable'
          && !(state.assessment.recovery?.bounded && ['quiet_audio','unintelligible_audio','insufficient-speech'].includes(media.recoveryStatus(response,previous).code)))return;
        if(require('../mock-result-review').held(state)&&!state.instructorReview.rounds.at(-1)?.targets.includes(candidate.id))return;
        const stages = previous?.inputHash === fingerprint && previous.snapshotHash === attemptHash ? previous.stages : {};
        // Transcription and delivery can checkpoint concurrently. Snapshot
        // each patch before waiting, and never let an older save finish last.
        let writes = Promise.resolve(), writeFailed = false;
        const persist = patch => {
          const receipt = structuredClone(patch);
          const pending = writes.then(() => localIO(() => save(current => {
            if (current.assessment.run !== state.assessment.run || current.assessment.snapshotHash !== attemptHash ||
                current.assessment.status !== 'processing' || inputHash(current.responses[position + 1]) !== fingerprint)
              throw fail('Saved assessment changed while grading.');
            const prior = current.assessment.items[candidate.id];
            const matches = prior?.inputHash === fingerprint && prior.snapshotHash === attemptHash;
            if (matches && prior.status === 'assessed') return;
            current.assessment.items[candidate.id] = { ...(matches ? prior : {}), inputHash:fingerprint, snapshotHash:attemptHash, ...receipt };
          })));
          writes = pending.catch(() => { writeFailed = true; });
          return pending;
        };
        // A replacement worker cannot know whether an in-flight provider
        // request finished. Keep its evidence for review without dispatching.
        // Finished stages and optional Azure feedback cannot invalidate an
        // already complete delivery. Same-run failed stages are guarded by
        // the adapter, including partial marks allowed by older snapshots.
        const unresolved = Object.entries(stages || {}).some(([name,stage]) => {
          if (!stage || stage.status === 'complete' || (name === 'nativeAzure' && stages.delivery?.status === 'complete')) return false;
          return stage.status === 'running' || (stage.uncertain && stage.attemptedRun !== state.assessment.run);
        });
        if (previous?.status === 'processing' && unresolved) {
          await persist({status:'failed',result:null,reason:'assessment-unavailable',uncertain:true,recoveryBlocked:true});
          return;
        }
        try {
          await persist({ status: 'processing', stages });
          let recording;
          if (SPOKEN.has(q.type) && response.segments.some(value => !value.cancelled && value.chunkCount !== 0)) {
            const audio = await assemble(uid, id, q, response, { getChunk: store.getChunk });
            if (audio.status !== 'ready') {
              const recordingInterruption=audio.reason==='interrupted-recording'&&audio.recording
                ? {version:require('./exclusions').INTERRUPTED_VERSION,recordingHash:audio.recording.hash,
                  assemblyVersion:audio.recording.assemblyVersion,seconds:audio.recording.seconds}
                : null;
              await persist({status:'pending',result:null,reason:audio.reason||'recording-not-ready',recordingInterruption});
              return;
            }
            recording = audio.recording;
          }
          if(!Number.isFinite(previous?.assessmentStartedAt)||previous.inputHash!==fingerprint||previous.snapshotHash!==attemptHash)
            await persist({assessmentStartedAt:now()});
          const swtPolicyVersion = state.assessment.snapshot.scoringSources.files['swt-scoring-policy.js']?.version;
          if (expired || deadlineDue(state,now())) return;
          const value = await assessWithSnapshot(activeAdapters, state, q, response, { recording, previous: stages, run: state.assessment.run,
            ...(timed ? {backgroundRequestMs:Math.max(1,Math.min(remaining(),require('../mock-recovery-policy').BACKGROUND_REQUEST_MS))} : {}),
            ...(reopening?{requireCompleteResult:true}:{}),
            describeImagePolicy:state.assessment.snapshot.configuration.speakingContent.describeImagePolicy,
            deliveryPolicy:state.assessment.snapshot.configuration.delivery.version, ...(needsAllQuestions(state)?{completionPolicy:ALL_QUESTIONS_POLICY}:availableMarks(state)?{completionPolicy:COMPLETION_POLICY}:{}),
            legacyDelivery:![currentSnapshot.scoringSources.files['full-mock/adapters.js']?.sha256, pronunciationCompositePins.previousFiles['full-mock/adapters.js'].sha256, mockPronScorePins[0].previousFiles['full-mock/adapters.js'].sha256, retiredAudioReviewPins.previousFiles['full-mock/adapters.js']?.sha256, nativeAzurePins.previousFiles['full-mock/adapters.js'].sha256, deliveryDeadlinePins.previousFiles['full-mock/adapters.js']?.sha256, deliveryTraitRecoveryPins.previousFiles['full-mock/adapters.js']?.sha256, confirmedRateLimitPins.previousFiles['full-mock/adapters.js']?.sha256, deadlinePins.previousFiles['full-mock/adapters.js']?.sha256, independentRecoveryPins.previousFiles['full-mock/adapters.js']?.sha256, historicalRecoveryPins.previousFiles['full-mock/adapters.js']?.sha256, completeCoveragePins.previousFiles['full-mock/adapters.js']?.sha256, reportRecoveryPins.previousFiles['full-mock/adapters.js']?.sha256, speakingVersionPins.previousFiles['full-mock/adapters.js']?.sha256, evidenceReviewPins.previousFiles['full-mock/adapters.js']?.sha256, deliveryReviewPins.previousFiles['full-mock/adapters.js']?.sha256, naturalPausePins.previousFiles['full-mock/adapters.js']?.sha256, singleReviewAzurePins.previousFiles['full-mock/adapters.js']?.sha256, quickRecoveryFluencyPins.previousFiles['full-mock/adapters.js']?.sha256, writingDescriptorPins.previousFiles['full-mock/adapters.js']?.sha256, fluencySecondReviewPins.previousFiles['full-mock/adapters.js']?.sha256, praatPins.previousFiles['full-mock/adapters.js']?.sha256, fluencyPins.previousFiles['full-mock/adapters.js']?.sha256, sstVocabularyPins.previousFiles['full-mock/adapters.js']?.sha256, sstCoachingPins.previousFiles['full-mock/adapters.js']?.sha256, SWT_VOCABULARY_UPGRADE.previousFiles['full-mock/adapters.js']?.sha256, PREVIOUS_SWT_SOURCES.files['full-mock/adapters.js'].sha256, require('../content/full-mock/di-number-context-previous-sources.json').files['full-mock/adapters.js'].sha256].includes(state.assessment.snapshot.scoringSources.files['full-mock/adapters.js']?.sha256),
            sstCoaching:!!state.assessment.snapshot.scoringSources.files['sst-coverage.js'],
            sstVocabularyAccuracy:!!state.assessment.snapshot.scoringSources.files['sst-vocabulary-policy.js'],
            legacySstForm: state.assessment.snapshot.scoringSources.files['writing-lab-scoring.js']?.version !== currentSnapshot.scoringSources.files['writing-lab-scoring.js']?.version,
            legacyEssayGrammar: state.assessment.snapshot.scoringSources.files['public/essay-scoring.js']?.version !== currentSnapshot.scoringSources.files['public/essay-scoring.js']?.version,
            legacySwt: ![previousPolicy.POLICY_VERSION, formPreviousPolicy.POLICY_VERSION, currentSnapshot.scoringSources.files['swt-scoring-policy.js']?.version].includes(swtPolicyVersion),
            swtPolicyVersion,
            checkpoint: value => persist({ status: 'processing', stages: value }) });
          const { stages: evidence = stages, ...result } = value;
          if (!['assessed','pending','failed'].includes(result.status) || result.status === 'assessed' && (result.version !== adapterVersion || !(nativeValid(result, maxima(q)) || !reopening && availableMarks(state) && partialValid(result,maxima(q),evidence,q.type)))) throw Error('Invalid native assessment result.');
          await persist({ status: result.status, result, stages: evidence, assessedAt: now() });
        } catch (error) {
          await writes;
          if (writeFailed) throw error;
          const issue=require('../mock-recovery-policy').failure(error);
          await persist({status:'failed',result:null,reason:'assessment-unavailable',failureCode:issue.code,
            ...(needsAllQuestions(state)||reopening?{recoveryBlocked:issue.blocked,uncertain:issue.uncertain}:{})});
        }
      }
    }
    try {
      const workers = Promise.all([itemWorker(external), itemWorker(external), itemWorker(writing), itemWorker(local)]);
      await (timed ? Promise.race([workers, expiry]) : workers);
      if (expired || deadlineDue(state, now())) return finalizeDeadline(uid, id, record);
      if (interrupted) {
        // Leave processing active and release only our own lease. The next
        // sweep resumes the same run and skips previously committed grades.
        await localIO(() => store.update(uid, id, current => {
          if (current.assessment?.lease?.id === lease) delete current.assessment.lease;
          return current;
        }));
        return;
      }
      state = await save(current => {
        const assessment=current.assessment;
        const reopened=recoveringExclusions(current);
        const coverageRequired=needsAllQuestions(current)||reopened;
        const exclusions=require('./exclusions');
        if(require('../mock-result-review').held(current)){
          if(!closing){
            const round=current.instructorReview.rounds.at(-1);
            if(round)round.completedAt=now();
            current.instructorReview.status='awaiting-publication';
            assessment.status='needs-attention';
            assessment.recovery={...assessment.recovery,status:'instructor-review'};
            delete assessment.recovery.nextAt;
          }
          return;
        }
        if(!closing&&!reopened&&!deadlineEnabled(current)){
          assessment.status='needs-attention';
          if(assessment.recovery.bounded && assessment.recovery.retries>=2)exclusions.releaseFailures(current,savedPaper,now());
          if((!assessment.recovery.bounded||assessment.recovery.retries>=2)&&exclusions.releaseUnclearAudio(current,savedPaper,now(),{leaseId:lease})&&assessment.status==='complete')return;
        }
        if(!closing&&!reopened&&!deadlineEnabled(current))exclusions.releaseInterrupted(current,savedPaper,now(),{leaseId:lease});
        if(!closing&&!coverageRequired&&!deadlineEnabled(current)&&(savedPaper.module==='listening'||assessment.recovery.retries>=RECOVERY_DELAYS.length||
            !hasRecoverableItems(assessment))){
          exclusions.releaseAvailable(current,savedPaper,now(),{leaseId:lease});
        }
        if(!closing&&reopened){
          const recovery=assessment.excludedRecovery;
          for(const [id,original] of Object.entries(recovery.priorJobs||{})){
            const attempted=assessment.items[id];
            if(attempted?.status==='assessed'||(!recovery.operation&&assessment.recovery.retries<MAX_BACKGROUND_RECOVERY_ROUNDS
              &&exclusions.certainExcludedFailure(assessment,attempted).eligible))continue;
            const index=savedPaper.questions.findIndex(candidate=>candidate.id===id);
            const excluded=recovery.priorExclusions[id];
            if(index<0||excluded?.previousJobHash!==digest(original)
              ||original.inputHash!==inputHash(current.responses[index+1]))continue;
            assessment.unavailableReassessmentJobs||={};
            assessment.unavailableReassessmentJobs[id]=attempted;
            recovery.unavailableJobs||={};
            recovery.unavailableJobs[id]=attempted;
            if(recovery.operation){
              const operation=assessment.retryUnavailableOperations[recovery.operation];
              operation.unavailableJobs||={};
              operation.unavailableJobs[id]=attempted;
            }
            assessment.items[id]=original;
            assessment.exclusions[id]=excluded;
          }
        }
        assessment.status=aggregate(savedPaper,current).ready?'complete':closing?'processing':'needs-attention';
        if(reopened&&assessment.status==='complete')Object.assign(assessment.excludedRecovery,{status:'published',finishedAt:now()});
        if(!closing){
          assessment.finishedAt=now();
          scheduleRecovery(assessment,now(),coverageRequired);
          if(!coverageRequired&&!deadlineEnabled(current)){
            exclusions.releaseExhausted(current,savedPaper,now(),{leaseId:lease});
          }
        }
      });
      await store.update(uid, id, current => { if (current.assessment.lease?.id === lease) delete current.assessment.lease; return current; });
      const result = aggregate(savedPaper, state);
      console.info('[full-mock-assessment]', JSON.stringify({ uid, id, status:state.assessment.status, assessedCount:result.assessedCount, pendingReasons:[...new Set(Object.values(state.assessment.items).filter(item => item.status !== 'assessed').map(item => item.result?.reason || item.reason || item.status))] }));
      if (!result.ready && !closing) {
        const pending = savedPaper.questions.flatMap((question, index) => {
          const job = state.assessment.items[question.id];
          if (job?.status !== 'failed') return [];
          const stages = Object.entries(job.stages || {}).filter(([, stage]) => stage?.status === 'failed')
            .map(([name, stage]) => ({name, code:stage.failureCode, uncertain:stage.uncertain === true, blocked:stage.recoveryBlocked === true}));
          return [{number:index+1, task:question.question.type, reason:job.result?.reason || job.reason, stages}];
        });
        console.info('[full-mock-pending]', JSON.stringify({ id, nextRetryAt:state.assessment.recovery?.nextAt, pending }));
      }
    } finally {
      clearInterval(heartbeat);
      clearTimeout(deadlineTimer);
      deadlineSignals.delete(uid + ':' + id);
    }
  }
  async function results(uid, id) {
    const record = await store.get(uid, id); if (!record) throw fail('Attempt not found.', 404);
    if (record.state.assessment && digest(record.state.assessment.snapshot) !== record.state.assessment.snapshotHash) throw fail('Saved assessment integrity failed.', 503);
    return aggregate(record.paper, await finalizeDeadline(uid, id, record));
  }
  async function resumeAutomatically(uid, id) {
    const record=await store.get(uid,id);if(!record)return false;
    let audioReleased=false;
    const state = await store.update(uid, id, state => {
      const a = state.assessment, r = a?.recovery;
      const reopened=recoveringExclusions(state);
      if(require('../mock-result-review').held(state))return state;
      if(!reopened&&state.status==='submitted'&&a?.status==='needs-attention'){
        validate(state);
        const exclusions=require('./exclusions');
        if (releaseDeadline(state,record.paper,now())) return state;
        if(a.lease?.expiresAt>now())return state;
        if(id==='525b61d4-5d4e-442c-b9ca-16c4a2c8d317' && uid==='sikander23' && needsAllQuestions(state)
          && record.paper.questions.length===65 && r?.version===1 && !r.bounded && !state.instructorReview){
          r.bounded=true;
          scheduleRecovery(a,now(),true);
        }
        const needsReview=exclusions.needsUnclearAudioReview(a);
        if(r?.bounded && r.retries>=2){
          if (!deadlineEnabled(state)) exclusions.releaseFailures(state,record.paper,now());
          if(aggregate(record.paper,state).ready){
            a.status='complete';a.finishedAt=now();r.status='complete';delete r.nextAt;audioReleased=true;return state;
          }
          r.status='held';delete r.nextAt;return state;
        }
        if(!r?.bounded&&!deadlineEnabled(state))audioReleased=exclusions.releaseUnclearAudio(state,record.paper,now());
        if(needsReview)a.unusableAudioReview=exclusions.UNCLEAR_AUDIO_VERSION;
        if(audioReleased&&a.status==='complete')return state;
      }
      if (state.status === 'submitted' && a?.status === 'needs-attention' && r?.status === 'held'
        && a.snapshot.configuration.essay.provider === 'openai'
        && !a.essayBudgetRecovery && !state.instructorReview && !reopened) {
        const questionIds = record.paper.questions.flatMap((candidate, index) => {
          const job = a.items[candidate.id], response = state.responses[index + 1];
          const writing = job?.stages?.writing;
          return candidate.question.type === 'essay' && response?.sealed && job?.status === 'failed'
            && writing?.status === 'failed' && writing.failureCode === 'ESSAY_OPENAI_OUTPUT_LIMIT' && writing.uncertain === false
            && !job.uncertain && job.inputHash === inputHash(response) && job.snapshotHash === a.snapshotHash
            && !a.exclusions?.[candidate.id] ? [candidate.id] : [];
        });
        if (questionIds.length) {
          validate(state);
          a.status = 'processing';
          a.run++;
          a.requestedAt = now();
          a.essayBudgetRecovery = { run: a.run, questionIds };
          return state;
        }
      }
      const coverageRequired=needsAllQuestions(state)||reopened;
      if(!coverageRequired&&!deadlineEnabled(state)&&state.status==='submitted'&&a?.status==='needs-attention'&&r?.status==='exhausted'){
        validate(state);require('./exclusions').releaseExhausted(state,record.paper,now());return state;
      }
      if(coverageRequired&&state.status==='submitted'&&a?.status==='needs-attention'&&r?.status==='scheduled'&&r.retries>=MAX_BACKGROUND_RECOVERY_ROUNDS){
        r.status='held';delete r.nextAt;return state;
      }
      if (state.status !== 'submitted' || a?.status !== 'needs-attention' || r?.status !== 'scheduled'
        || !Number.isFinite(r.nextAt) || r.nextAt > now() || !coverageRequired && r.retries >= RECOVERY_DELAYS.length) return state;
      validate(state);
      if (!hasRecoverableItems(a,coverageRequired)) { r.status = 'held'; delete r.nextAt; return state; }
      a.status = 'processing'; a.run++; a.requestedAt = now();
      r.retries++; r.status = 'running'; r.automaticRun = a.run; delete r.nextAt;
      return state;
    });
    if(audioReleased){
      const {ready,assessedCount,excludedCount}=aggregate(record.paper,state);
      console.info('[full-mock-unusable-audio-recovery]',JSON.stringify({id,ready,assessedCount,excludedCount}));
    }
    if (state.assessment?.status === 'processing') queue(uid, id);
    return state.assessment?.status === 'processing';
  }
  let checkedAlert=false;
  async function recover() {
    if (closing || recovering) return; recovering = true;
    try {
      if(!checkedAlert && paper.module!=='listening'){
        const uid='sikander23',id='525b61d4-5d4e-442c-b9ca-16c4a2c8d317';
        try{
          const saved=await store.get(uid,id);
          if(saved?.state.assessment?.status==='needs-attention')await resumeAutomatically(uid,id);
          checkedAlert=true;
        }catch{console.warn('[full-mock-recovery] alert inspection unavailable');checkedAlert=true;}
      }
      for (const row of await store.assessmentQueue(now())) {
        try {
          if (row.status === 'deadline') await finalizeDeadline(row.uid, row.id);
          else if (jobs.size >= concurrency) continue;
          else if (row.status === 'not-requested') await request(row.uid,row.id);
          else if (row.status === 'recover-exclusions') await reopenUnavailable(row.uid,row.id);
          else if (row.status === 'needs-attention') { if (!await resumeAutomatically(row.uid, row.id)) await wakeMedia(row.uid, row.id); }
          else queue(row.uid, row.id);
        } catch (error) {
          if (!recoveryErrors.has(row.id)) {
            recoveryErrors.add(row.id); if (recoveryErrors.size > 1000) recoveryErrors.delete(recoveryErrors.values().next().value);
            console.warn('[full-mock-recovery]', JSON.stringify({id:row.id, code:error.status || 'unavailable'}));
          }
        }
      }
      if(!closing)await independent.wake();
    } finally { recovering = false; }
  }
  function start() { closing = false; if (!sweep) {
    sweep = setInterval(() => recover().catch(() => {}), 10000); sweep.unref?.(); recover().catch(() => {});
    console.info('[full-mock-recovery]', JSON.stringify({event:'monitor_ready',maxAutomaticRetries:RECOVERY_DELAYS.length,backoffMs:RECOVERY_DELAYS}));
  } }
  function stop() { closing = true; clearInterval(sweep); sweep = null; return drain(); }
  async function drain() { await Promise.allSettled([...jobs.values()]); await independent.drain(); }
  function snapshotFor(selected) {
    const trusted = trustedSnapshots.get(digest(selected));
    if (!trusted) throw fail('Unknown frozen assessment paper.', 409);
    return trusted.current;
  }
  async function assessWithSnapshot(adapter, state, q, response, options) {
    const question = questionForRtsPolicy(q, state.assessment.snapshot);
    const pin = state.assessment.snapshot.scoringSources.files['speaking-fluency.js'];
    const fluencyHashes = [pearsonPronunciationGuidePins, sharedDeliveryReplayPins, quickRecoveryFluencyPins, fluencySecondReviewPins, praatPins, fluencyPins].map(pins => pins.currentFiles['speaking-fluency.js']);
    const contentVersion = state.assessment.snapshot.scoringSources.files['speaking-pearson-content.js']?.version;
    const fluencyPolicy = require('../speaking-fluency').azureContentPolicyFor(contentVersion)
      ?? (pin && fluencyHashes.includes(pin.sha256) ? pin.version : undefined);
    const singleEssayReview = state.assessment.snapshot.scoringSources.files['essay-assessment-service.js']?.version === require('../essay-assessment-service').SINGLE_REVIEW_VERSION;
    const configuredDelivery=state.assessment.snapshot.configuration.delivery.version;
    const savedDelivery=require('../speaking-delivery').prosodyPolicy(configuredDelivery)
      ? configuredDelivery : state.assessment.snapshot.scoringSources.files['speaking-delivery.js']?.version;
    const nativeAzureFeedback=[nativeAzurePins.currentFiles,nativeAzurePins.prosodySdk.currentFiles].some(files=>
      state.assessment.snapshot.scoringSources.files['azure-continuous-delivery.js']?.sha256===files['azure-continuous-delivery.js']);
    const result = await adapter.assess(question, response, { ...options, fluencyPolicy, singleEssayReview,savedDelivery,backgroundAssessment:true,
      ...(state.assessment.snapshot.scoringSources.files['speaking-intonation.js'] ?
        {intonationPolicy:state.assessment.snapshot.scoringSources.files['full-mock/intonation-aggregate.js']?.version ?? 'praat-delivery-v1'}:{}),
      nativeAzureFeedback,
      ...(q.type==='essay'?{durableEssay:true}:{}) });
    if (q.type !== 'rts' || result.status !== 'assessed') return result;
    return { ...result, contentPolicyVersion: question.rtsContentPolicyVersion };
  }
  async function recoverDelivery(state,q,response,{recording,previous,checkpoint}) {
    const adapter=validate(state);
    const content=previous.content?.value;
    if(content?.version===require('../speaking-pearson-content').VERSION&&!previous.delivery?.traits?.pronunciation){
      delete previous.content;
    }
    const run=1+Math.max(0,...Object.values(previous).map(stage=>stage?.attemptedRun||0));
    const completionPolicy = needsAllQuestions(state) ? ALL_QUESTIONS_POLICY : availableMarks(state) ? COMPLETION_POLICY : undefined;
    return assessWithSnapshot(adapter,state,q,response,{recording,previous,checkpoint,run,completionPolicy,requireCompleteResult:completionPolicy!==COMPLETION_POLICY,recoverMissingDelivery:true,backgroundRequestMs:480000,
      describeImagePolicy:state.assessment.snapshot.configuration.speakingContent.describeImagePolicy,
      deliveryPolicy:state.assessment.snapshot.configuration.delivery.version});
  }
  async function reassessCurrent(state, q, response, { recording, checkpoint, snapshotHash }) {
    validate(state);
    const trusted = trustedSnapshots.get(state.paperHash);
    if (trusted.hash !== snapshotHash) throw fail('The current scoring policy changed. Start a new review for unsent recordings.', 409);
    const snapshot = trusted.current;
    return assessWithSnapshot(adapters, { assessment:{ snapshot } }, q, response, {
      recording, checkpoint, completionPolicy:ALL_QUESTIONS_POLICY, requireCompleteResult:true,
      backgroundRequestMs:480000, describeImagePolicy:snapshot.configuration.speakingContent.describeImagePolicy,
      deliveryPolicy:snapshot.configuration.delivery.version
    });
  }
  async function prepareContent(state,q,response,{recording,previous,checkpoint}) {
    const adapter=validate(state);
    if (state.assessment.snapshot.scoringSources.files['speaking-fluency.js']?.version === require('../speaking-fluency').QUICK_RECOVERY_VERSION)
      throw fail('This mock requires the full speaking assessment for the saved recording.',409);
    const run=1+Math.max(0,...Object.values(previous||{}).map(stage=>Number.isInteger(stage?.attemptedRun)?stage.attemptedRun:0));
    return assessWithSnapshot(adapter,state,q,response,{recording,previous,checkpoint,run,describeImagePolicy:state.assessment.snapshot.configuration.speakingContent.describeImagePolicy,completionPolicy:COMPLETION_POLICY,contentOnly:true});
  }
  return { snapshot: currentSnapshot, snapshotFor, prepareContent, recoverDelivery, reassessCurrent, review:(uid,id,body)=>require('../mock-result-review').fullAction({store,uid,id,body,at:now(),validate,queue}),request,retryUnavailable, wakeMedia, finalizeDeadline, results, recover, start, stop, drain, jobs, validate, independent };
}
module.exports = { canRecover, VERSION, configuration, claudeConfiguration, legacyConfiguration, snapshot, stateFor, createEngine };
