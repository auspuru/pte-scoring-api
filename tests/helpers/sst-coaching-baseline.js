'use strict';

const assert = require('node:assert/strict');
const { digest } = require('../../full-mock/paper');
const pins = require('../../content/full-mock/sst-coaching-compatible-pins.json');
const swtReviewPins = require('../../content/full-mock/swt-review-compatible-pins.json');
const sstTranscriptReviewPins = require('../../content/full-mock/sst-transcript-review-compatible-pins.json');
const sstVocabularyPins = require('../../content/full-mock/sst-vocabulary-compatible-pins.json');
const contextualFluencyPins = require('../../content/full-mock/contextual-fluency-compatible-pins.json');
const praatFluencyPins = require('../../content/full-mock/praat-fluency-compatible-pins.json');
const fluencySecondReviewPins = require('../../content/full-mock/fluency-second-review-compatible-pins.json');
const quickRecoveryFluencyPins = require('../../content/full-mock/quick-recovery-fluency-compatible-pins.json');
const practiceFeedbackPins = require('../../content/full-mock/practice-feedback-compatible-pins.json');
const practiceQuestionFirstPins = require('../../content/full-mock/practice-question-first-compatible-pins.json');
const legacyReportPins = require('../../content/full-mock/legacy-report-compatible-pins.json');
const imageFeedbackPins = require('../../content/full-mock/practice-image-feedback-compatible-pins.json');
const speakingMockRepeatPins = require('../../content/full-mock/speaking-mock-repeat-compatible-pins.json');
const singleReviewAzurePins = require('../../content/full-mock/single-review-azure-compatible-pins.json');
const speakingReplayPins = require('../../content/full-mock/speaking-replay-compatible-pins.json');
const practiceNextPins = require('../../content/full-mock/practice-next-compatible-pins.json');
const practiceRecordingWorkerPins = require('../../content/full-mock/practice-recording-worker-compatible-pins.json');
const speakingAssessmentWindowPins = require('../../content/full-mock/speaking-assessment-window-compatible-pins.json');
const speakingRecordingUploadPins = require('../../content/full-mock/speaking-recording-upload-compatible-pins.json');
const releaseVerificationPins = require('../../content/full-mock/release-verification-compatible-pins.json');
const lunaSnapshotActivationPins = require('../../content/full-mock/luna-snapshot-activation-compatible-pins.json');
const lunaActivationPins = require('../../content/full-mock/luna-activation-compatible-pins.json');
const lunaPreparationPins = require('../../content/full-mock/luna-transport-preparation-compatible-pins.json');

const summaryHighlightsPins = require('../../content/full-mock/summary-highlights-compatible-pins.json');

function restoreSnapshot(current, snapshotPins) {
  const snapshot = structuredClone(current);
  for (const [file, previous] of Object.entries(snapshotPins.previousFiles)) {
    if (previous) snapshot.scoringSources.files[file] = structuredClone(previous);
    else delete snapshot.scoringSources.files[file];
  }
  assert.equal(digest(snapshot.scoringSources), snapshotPins.previousDigest);
  return snapshot;
}

const writingMockSwtRecoveryPins = require('../../content/full-mock/writing-mock-swt-recovery-compatible-pins.json');
const essayPracticeSamplePins = require('../../content/full-mock/essay-practice-sample-compatible-pins.json');
const essayCoverageRetryPins = require('../../content/full-mock/essay-coverage-retry-compatible-pins.json');
const durableEssayBudgetPins = require('../../content/full-mock/durable-essay-budget-compatible-pins.json');
const essayOutputBudgetPins = require('../../content/full-mock/essay-openai-output-budget-compatible-pins.json');
const confirmedUnusableAudioPins = require('../../content/full-mock/confirmed-unusable-audio-compatible-pins.json');
const fullMockPendingContentPins = require('../../content/full-mock/full-mock-pending-content-compatible-pins.json');
const writingMockSwtBudgetPins = require('../../content/full-mock/writing-mock-swt-budget-compatible-pins.json');
const practiceSwtFirstAssessmentPins = require('../../content/full-mock/practice-swt-first-assessment-compatible-pins.json');
const practiceReleasePins = [require("../../content/full-mock/practice-trait-evidence.json"),require("../../content/full-mock/practice-lexical-review.json"),require("../../content/full-mock/practice-recovery-low.json"),require("../../content/full-mock/swt-long-retry.json"),require("../../content/full-mock/swt-practice-recovery.json"),require("../../content/full-mock/recording-pause.json"),require("../../content/full-mock/two-retries.json"),...require('../../content/full-mock/portal-enrolment-compatible-pins.json'),require('../../content/full-mock/practice-review-words-compatible-pins.json'),require('../../content/full-mock/spoken-spelling-compatible-pins.json'),require('../../content/full-mock/pronunciation-composite-compatible-pins.json'),...require('../../content/full-mock/reading-vocabulary-timing-compatible-pins.json'),...require('../../content/full-mock/kokoro-practice-compatible-pins.json'),require('../../content/full-mock/rajdeep-publication-compatible-pins.json'),...require('../../content/full-mock/mock-pronscore-compatible-pins.json'),require('../../content/full-mock/practice-score-privacy-compatible-pins.json'),require('../../content/full-mock/mock-prosody-compatible-pins.json'),require('../../content/full-mock/portal-audit-fixes-compatible-pins.json'),require('../../content/full-mock/verified-interruption-compatible-pins.json'),require('../../content/full-mock/practice-list-navigation-compatible-pins.json'),require('../../content/full-mock/read-only-practice-compatible-pins.json'),require('../../content/full-mock/practice-prosody-retry-compatible-pins.json'),require('../../content/full-mock/practice-prosody-fluency-compatible-pins.json'),...practiceSwtFirstAssessmentPins,require('../../content/full-mock/full-mock-recording-review-compatible-pins.json'),essayPracticeSamplePins,essayCoverageRetryPins,durableEssayBudgetPins,essayOutputBudgetPins,confirmedUnusableAudioPins,fullMockPendingContentPins,writingMockSwtBudgetPins,writingMockSwtRecoveryPins];
function practiceReleaseBaseline(current,target) {
  const index=practiceReleasePins.indexOf(target);
  assert.ok(index>=0);
  return practiceReleasePins.slice(0,index+1).reduce(restoreSnapshot,current);
}
const confirmedUnusableAudioBaseline=current=>practiceReleaseBaseline(current,confirmedUnusableAudioPins);
const durableEssayBudgetBaseline=current=>practiceReleaseBaseline(current,durableEssayBudgetPins);
const practiceProsodyFeedbackBaseline=current=>restoreSnapshot(
  practiceReleasePins.reduce(restoreSnapshot,current),require('../../content/full-mock/practice-prosody-feedback-compatible-pins.json')
);
const retiredAudioReviewBaseline = current => restoreSnapshot(practiceProsodyFeedbackBaseline(current),require('../../content/full-mock/retired-audio-review-compatible-pins.json'));
const nativeAzurePins = require('../../content/full-mock/native-azure-feedback-compatible-pins.json');
const strictAzureDeliveryBaseline = current => restoreSnapshot(
  restoreSnapshot(restoreSnapshot(retiredAudioReviewBaseline(current),nativeAzurePins.prosodySdk),nativeAzurePins),
  require('../../content/full-mock/strict-azure-delivery-compatible-pins.json'));
const speakingRecordingUploadBaseline = current => restoreSnapshot(restoreSnapshot(restoreSnapshot(strictAzureDeliveryBaseline(current),practiceRecordingWorkerPins),speakingAssessmentWindowPins),speakingRecordingUploadPins);
const releaseVerificationBaseline = current => restoreSnapshot(speakingRecordingUploadBaseline(current),releaseVerificationPins);
const lunaSnapshotActivationBaseline = current => restoreSnapshot(releaseVerificationBaseline(current),lunaSnapshotActivationPins);
const lunaActivationBaseline = current => restoreSnapshot(lunaSnapshotActivationBaseline(current),lunaActivationPins);
const lunaPreparationBaseline = current => restoreSnapshot(lunaActivationBaseline(current),lunaPreparationPins);
const freshSpeakingReassessmentBaseline = current => restoreSnapshot(lunaPreparationBaseline(current),require('../../content/full-mock/fresh-speaking-reassessment-compatible-pins.json'));
const practiceClipReplayBaseline = current => restoreSnapshot(freshSpeakingReassessmentBaseline(current),require('../../content/full-mock/practice-clip-replay-compatible-pins.json'));
const reassessmentPolicyBaseline = current => restoreSnapshot(practiceClipReplayBaseline(current),require('../../content/full-mock/reassessment-policy-compatible-pins.json'));
const pearsonPronunciationGuideBaseline = current => restoreSnapshot(reassessmentPolicyBaseline(current),require('../../content/full-mock/pearson-pronunciation-guide-compatible-pins.json'));
const rtsPracticeBandBaseline = current => restoreSnapshot(pearsonPronunciationGuideBaseline(current),require('../../content/full-mock/rts-practice-bands-compatible-pins.json'));
const sharedDeliveryReplayBaseline = current => restoreSnapshot(rtsPracticeBandBaseline(current),require('../../content/full-mock/shared-delivery-replay-compatible-pins.json'));
const rtsPracticeScoringBaseline = current => restoreSnapshot(sharedDeliveryReplayBaseline(current),require('../../content/full-mock/rts-practice-scoring-compatible-pins.json'));
const deliveryTraitRecoveryBaseline = current => restoreSnapshot(restoreSnapshot(restoreSnapshot(rtsPracticeScoringBaseline(current),require('../../content/full-mock/delivery-reassessment-deadline-compatible-pins.json')),require('../../content/full-mock/contextual-reassessment-compatible-pins.json')),require('../../content/full-mock/delivery-trait-recovery-compatible-pins.json'));
const savedFullMockReceiptBaseline = current => restoreSnapshot(deliveryTraitRecoveryBaseline(current),require('../../content/full-mock/saved-full-mock-receipt-compatible-pins.json'));
const confirmedRateLimitBaseline = current => restoreSnapshot(savedFullMockReceiptBaseline(current),require('../../content/full-mock/confirmed-rate-limit-recovery-compatible-pins.json'));
const backgroundDeadlineBaseline = current => restoreSnapshot(confirmedRateLimitBaseline(current),require('../../content/full-mock/background-scoring-deadline-compatible-pins.json'));
const independentRecoveryBaseline = current => restoreSnapshot(backgroundDeadlineBaseline(current),require('../../content/full-mock/independent-full-mock-recovery-compatible-pins.json'));
const historicalRecoveryBaseline = current => restoreSnapshot(independentRecoveryBaseline(current),require('../../content/full-mock/historical-exclusion-recovery-compatible-pins.json'));
const completeCoverageBaseline = current => restoreSnapshot(historicalRecoveryBaseline(current),require('../../content/full-mock/complete-mock-recovery-compatible-pins.json'));
const reportRecoveryBaseline = current => restoreSnapshot(completeCoverageBaseline(current),require('../../content/full-mock/report-recovery-compatible-pins.json'));
const deliveryActivationBaseline = current => restoreSnapshot(reportRecoveryBaseline(current),require('../../content/full-mock/delivery-v2-activation-compatible-pins.json'));
const speakingVersionBaseline = current => restoreSnapshot(deliveryActivationBaseline(current),require('../../content/full-mock/speaking-version-compatible-pins.json'));
const evidenceReviewBaseline = current => restoreSnapshot(speakingVersionBaseline(current),require('../../content/full-mock/combined-delivery-compatible-pins.json'));
const deliveryReviewBaseline = current => restoreSnapshot(evidenceReviewBaseline(current),require('../../content/full-mock/contextual-delivery-compatible-pins.json'));
const allFluencyReviewBaseline = current => restoreSnapshot(deliveryReviewBaseline(current),require('../../content/full-mock/all-fluency-review-compatible-pins.json'));
const fluencyValidationBaseline = current => restoreSnapshot(allFluencyReviewBaseline(current),require('../../content/full-mock/fluency-validation-compatible-pins.json'));
const fluencyRecoveryBaseline = current => restoreSnapshot(fluencyValidationBaseline(current),require('../../content/full-mock/fluency-recovery-compatible-pins.json'));
const naturalPauseBaseline = current => restoreSnapshot(fluencyRecoveryBaseline(current),require('../../content/full-mock/natural-pause-compatible-pins.json'));
const speakingReplayBaseline = current => restoreSnapshot(naturalPauseBaseline(current), speakingReplayPins);
const singleReviewAzureBaseline = current => restoreSnapshot(speakingReplayBaseline(current), singleReviewAzurePins);
const practiceNextBaseline = current => restoreSnapshot(singleReviewAzureBaseline(current), practiceNextPins);
const speakingMockRepeatBaseline = current => restoreSnapshot(practiceNextBaseline(current), speakingMockRepeatPins);
const imageFeedbackBaseline = current => restoreSnapshot(speakingMockRepeatBaseline(current), imageFeedbackPins);
const legacyReportBaseline = current => restoreSnapshot(imageFeedbackBaseline(current), legacyReportPins);
const practiceQuestionFirstBaseline = current => restoreSnapshot(legacyReportBaseline(current), practiceQuestionFirstPins);
const practiceFeedbackBaseline = current => restoreSnapshot(practiceQuestionFirstBaseline(current), practiceFeedbackPins);
const summaryHighlightsBaseline = current => restoreSnapshot(practiceFeedbackBaseline(current), summaryHighlightsPins);
const quickRecoveryFluencyBaseline = current => restoreSnapshot(summaryHighlightsBaseline(current), quickRecoveryFluencyPins);
const writingDescriptorPins = require('../../content/full-mock/writing-descriptors-compatible-pins.json');
const writingDescriptorBaseline = current => restoreSnapshot(quickRecoveryFluencyBaseline(current), writingDescriptorPins);
const fluencySecondReviewBaseline = current => restoreSnapshot(writingDescriptorBaseline(current), fluencySecondReviewPins);
const praatFluencyBaseline = current => restoreSnapshot(fluencySecondReviewBaseline(current), praatFluencyPins);
const contextualFluencyBaseline = current => restoreSnapshot(praatFluencyBaseline(current), contextualFluencyPins);
const sstVocabularyBaseline = current => restoreSnapshot(contextualFluencyBaseline(current), sstVocabularyPins);
const sstTranscriptReviewBaseline = current => restoreSnapshot(sstVocabularyBaseline(current), sstTranscriptReviewPins);
const swtReviewBaseline = current => restoreSnapshot(sstTranscriptReviewBaseline(current), swtReviewPins);
const sstCoachingBaseline = current => restoreSnapshot(swtReviewBaseline(current), pins);
function transcriptionBeforeBackgroundDeadline() {
  const source = require('../../speaking-lab').transcribeRecording.toString();
  assert.ok(source.includes('fetch:request=fetch,timeoutMs=60000'));
  assert.ok(source.includes('signal:AbortSignal.timeout(timeoutMs)'));
  return source.replace('fetch:request=fetch,timeoutMs=60000','fetch:request=fetch')
    .replace('signal:AbortSignal.timeout(timeoutMs)','signal:AbortSignal.timeout(60000)');
}

module.exports = { practiceProsodyFeedbackBaseline, retiredAudioReviewBaseline, strictAzureDeliveryBaseline, speakingRecordingUploadBaseline, releaseVerificationBaseline, lunaSnapshotActivationBaseline, lunaActivationBaseline, reassessmentPolicyBaseline,
  pearsonPronunciationGuideBaseline, sharedDeliveryReplayBaseline, rtsPracticeScoringBaseline, savedFullMockReceiptBaseline, confirmedRateLimitBaseline, backgroundDeadlineBaseline, transcriptionBeforeBackgroundDeadline, independentRecoveryBaseline, historicalRecoveryBaseline, completeCoverageBaseline, deliveryActivationBaseline, speakingVersionBaseline, fluencyRecoveryBaseline, naturalPauseBaseline, singleReviewAzureBaseline, practiceNextBaseline, speakingMockRepeatBaseline, imageFeedbackBaseline, legacyReportBaseline, practiceQuestionFirstBaseline, practiceFeedbackBaseline, summaryHighlightsBaseline, sstCoachingBaseline, swtReviewBaseline, sstTranscriptReviewBaseline, sstVocabularyBaseline, contextualFluencyBaseline, praatFluencyBaseline, fluencySecondReviewBaseline, quickRecoveryFluencyBaseline };

module.exports.confirmedUnusableAudioBaseline=confirmedUnusableAudioBaseline;
module.exports.durableEssayBudgetBaseline=durableEssayBudgetBaseline;

module.exports.practiceReleaseBaseline=practiceReleaseBaseline;
