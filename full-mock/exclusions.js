'use strict';
const { digest } = require('./paper');
const { fail } = require('./store');
const VERSION = 'full-mock-audio-exclusion-2026-11-01.1';
const SELECTED_VERSION = 'full-mock-instructor-recordings-v1';
const DELIVERY_VERSION = 'full-mock-instructor-delivery-exclusion-2026-11-02.1';
const AUTOMATIC_VERSION = 'full-mock-final-question-release-2026-11-02.1';
const UNCLEAR_AUDIO_VERSION = 'full-mock-unclear-audio-release-2026-11-04.1';
const INTERRUPTED_VERSION = 'full-mock-verified-interruption-v1';
const INTERRUPTION_ASSEMBLY_VERSION = 'full-mock-recording-2026-10-29.2';
const TRANSCRIPTION_VERSION = 'full-mock-instructor-transcription-exclusion-2026-11-04.1';
const AVAILABLE_VERSION = 'full-mock-available-marks-exclusion-2026-11-06.1';
const EXCLUDED_RECOVERY_VERSION = 'full-mock-excluded-recovery-v2';
const DEADLINE_VERSION = 'mock-submission-deadline-v1';
const TARGET_MS = 10 * 60 * 1000;
const DEADLINE_MS = 15 * 60 * 1000;
const automaticRetries = require('../mock-recovery-policy').DELAYS.length;
const spoken = new Set(['ra','rs','di','rl','asq','sgd','rts']);
const failedStage = {'transcription-unavailable':'transcription','content-unavailable':'content','delivery-unavailable':'delivery','writing-unavailable':'writing'};
const recoveryStages = ['transcription','content','delivery','writing'];
const validationFailures = new Set(['validation','invalid_response','unverified_review']);
const writingValidationFailures = new Set(['ESSAY_TRUNCATED','ESSAY_OUTPUT_FORMAT','relevance_score','relevance_candidate','feedback_contract',
  'relevance_quote','scoring_quote','coverage_quote','phrase_quote','feedback_quote','revision_quote','assessment_fields','assessment_evidence','scoring_evidence']);
const returnedFailures = new Set(['429','500','502','503','504']);
const visibleFailures = new Set([...validationFailures,...writingValidationFailures,...returnedFailures,'provider','400','401','403','404','409','413','422','insufficient_quota','billing_hard_limit_reached','invalid_api_key']);
const recordingBlockers = new Set(['recording-unavailable','recording-integrity','recording-decode']);
const explicitValidation=(stage,code)=>validationFailures.has(code)||stage==='writing'&&writingValidationFailures.has(code);
const inputHash = response => require('./aggregation').inputHash(response);
const automaticOperation = (state,candidate,response,job) => 'automatic-final:'+digest({attempt:state.id,question:candidate.id,input:inputHash(response),snapshot:state.assessment.snapshotHash,job:digest(job)}).slice(0,40);
const unclearOperation = (state,candidate,response,job) => 'unclear-audio:'+digest({attempt:state.id,question:candidate.id,input:inputHash(response),snapshot:state.assessment.snapshotHash,job:digest(job)}).slice(0,40);
const responseIdentity = response => digest({token:response.token,sealed:response.sealed,reason:response.reason,answer:response.answer});
const interruptedOperation = (state,candidate,response,job) => 'verified-interruption:'+digest({attempt:state.id,question:candidate.id,input:inputHash(response),snapshot:state.assessment.snapshotHash,job:digest(job)}).slice(0,40);
function verifiedInterruption(state,candidate,response,job) {
  const a=state.assessment,proof=job?.recordingInterruption;
  return spoken.has(candidate.question.type)&&response?.sealed&&job?.status==='pending'&&job.reason==='interrupted-recording'
      &&job.inputHash===inputHash(response)&&job.snapshotHash===a.snapshotHash&&!job.result&&!job.uncertain&&!job.recoveryBlocked
      &&!Object.keys(job.stages||{}).length&&proof?.version===INTERRUPTED_VERSION&&/^[a-f0-9]{64}$/.test(proof.recordingHash)
      &&proof.assemblyVersion===INTERRUPTION_ASSEMBLY_VERSION&&Number.isFinite(proof.seconds)&&proof.seconds>0&&proof.seconds<=candidate.question.seconds+0.5
    && require('./recording').recoveryStatus(response,job)?.code==='interrupted-recording';
}
function recordingEligible(state, candidate, response, job) {
  const media = require('./recording');
  const segments = media.retainedSegments(response);
  return !!(spoken.has(candidate.question.type) && response.sealed && segments.length && segments.every(media.completeSegment)
    && (!job || ['pending','failed','assessed'].includes(job.status) && job.inputHash === inputHash(response)
      && job.snapshotHash === state.assessment.snapshotHash));
}
function recordingBusy(state) {
  return state.assessment.independentRecovery?.status === 'running' ||
    Object.values(state.deliveryReassessments || {}).some(op => ['queued','running','paused','confirmation-pending'].includes(op.status));
}
function deadlineEnabled(state) {
  return state.assessment?.deadlinePolicy === DEADLINE_VERSION && !state.instructorReview
    && !state.assessment.excludedRecovery && !recordingBusy(state);
}
function deadlineDue(state, at) {
  return state?.status === 'submitted' && deadlineEnabled(state) && !state.assessment.deadlinePublication
    && state.assessment.status !== 'complete' && Number.isFinite(state.submittedAt)
    && Number.isFinite(at) && at >= state.submittedAt + DEADLINE_MS;
}
function deadlineOperation(state, id, value) {
  return digest({attempt:state.id, id, input:value.inputHash, response:value.responseIdentity,
    snapshot:value.snapshotHash, job:value.previousJobHash, submittedAt:state.submittedAt, at:value.at});
}
// Called under the attempt's compare-and-swap. Preserve all original jobs,
// including partially completed stages, without converting any of them to zero.
function releaseDeadline(state, paper, at) {
  if (!deadlineDue(state, at)) return false;
  const {aggregate} = require('./aggregation');
  const result = aggregate(paper, state);
  const a = state.assessment;
  if (!a.snapshot || !a.snapshotHash || !a.items) throw fail('Saved assessment integrity failed.',503);
  const skipped = {};
  for (const [index, item] of result.items.entries()) {
    if (item.status === 'assessed' || item.status === 'excluded') continue;
    const response = state.responses[index+1], job = a.items[item.id];
    if (!response?.sealed || a.exclusions?.[item.id] || job?.snapshotHash && job.snapshotHash !== a.snapshotHash)
      throw fail('Saved assessment integrity failed.',503);
    const value = skipped[item.id] = {
      version:DEADLINE_VERSION, reason:'deadline-skipped', at, snapshotHash:a.snapshotHash,
      inputHash:inputHash(response), responseIdentity:responseIdentity(response), previousJobHash:digest(job || null),
      note:'Skipped because assessment was incomplete at 15 minutes. This question does not count towards your score.'
    };
    value.operation = deadlineOperation(state, item.id, value);
  }
  a.exclusions = {...a.exclusions, ...skipped};
  a.deadlinePublication = {version:DEADLINE_VERSION, at, deadlineAt:state.submittedAt + DEADLINE_MS,
    snapshotHash:a.snapshotHash, skippedCount:Object.keys(skipped).length};
  a.status = 'complete';
  a.finishedAt = at;
  delete a.lease;
  a.recovery = {...a.recovery, status:'complete'};
  delete a.recovery.nextAt;
  if (!aggregate(paper, state).ready) throw fail('Unable to verify the completed report.',503);
  return true;
}
function validExclusion(state, candidate, response, job) {
  const value = state.assessment?.exclusions?.[candidate.id];
  if (value?.version === DEADLINE_VERSION) {
    const publication = state.assessment.deadlinePublication;
    // Late audio is retained for review. It cannot re-open the final report.
    return !!(publication?.version === DEADLINE_VERSION && publication.snapshotHash === state.assessment.snapshotHash
      && publication.at === value.at && publication.deadlineAt === state.submittedAt + DEADLINE_MS
      && value.at >= publication.deadlineAt && value.reason === 'deadline-skipped'
      && response?.sealed && value.responseIdentity === responseIdentity(response)
      && value.snapshotHash === publication.snapshotHash && value.previousJobHash === digest(job || null)
      && value.operation === deadlineOperation(state, candidate.id, value));
  }
  if(value?.version===SELECTED_VERSION){
    const ledger=state.assessment.exclusionOperations?.[value.operation];
    return !!(value.reason==='instructor-recording-exclusion' && ledger?.attemptId===state.id
      && ledger.selectedHashes?.[candidate.id]===digest(value) && recordingEligible(state,candidate,response,job)
      && value.inputHash===inputHash(response) && value.snapshotHash===state.assessment.snapshotHash
      && value.previousJobHash===digest(job || null));
  }
  if(value?.version===INTERRUPTED_VERSION)return !!(value.reason==='interrupted-recording'&&verifiedInterruption(state,candidate,response,job)
    &&value.inputHash===job.inputHash&&value.snapshotHash===job.snapshotHash&&value.previousJobHash===digest(job)
    &&value.operation===interruptedOperation(state,candidate,response,job)&&Number.isFinite(value.at)&&typeof value.note==='string'&&value.note.length>=10);
  if(value?.version==='bounded-v1')return !!(state.assessment.recovery?.bounded && state.assessment.recovery.retries>=2
    && value.reason==='automatic-recovery-exhausted' && job?.status==='failed' && response?.sealed
    && value.inputHash===inputHash(response) && value.snapshotHash===state.assessment.snapshotHash
    && value.previousJobHash===digest(job) && value.operation===automaticOperation(state,candidate,response,job));
  if(value?.reason==='instructor-review-unavailable')return require('../mock-result-review').fullExclusion(state,candidate,response,job,value);
  if(require('./aggregation').needsAllQuestions(state) &&
    ![VERSION, UNCLEAR_AUDIO_VERSION].includes(value?.version)) return false;
  if (value?.version === AVAILABLE_VERSION) return !!(require('./aggregation').availableMarks(state)
    && response?.sealed && job && value.responseIdentity === responseIdentity(response) && value.snapshotHash === state.assessment.snapshotHash
    && value.previousJobHash === digest(job) && typeof value.inputHash === 'string' && typeof value.note === 'string'
    && value.note.length >= 10 && Number.isFinite(value.at) && value.operation === 'available-marks:'+digest({attempt:state.id,question:candidate.id,input:value.inputHash,snapshot:value.snapshotHash,job:value.previousJobHash}).slice(0,40));
  const supported = value && response && job && (value.version === VERSION && value.reason === 'unusable-audio' && candidate.question.type === 'asq'
    || value.version === DELIVERY_VERSION && value.reason === 'instructor-delivery-exclusion' && candidate.question.type === 'rs'
    || value.version === TRANSCRIPTION_VERSION && value.reason === 'instructor-transcription-exclusion' && candidate.question.type === 'asq'
    || value.version === UNCLEAR_AUDIO_VERSION && value.reason === 'automatic-unusable-audio'
      && value.operation === unclearOperation(state,candidate,response,job)
    || value.version === AUTOMATIC_VERSION && value.reason === 'automatic-recovery-exhausted' && value.retries === automaticRetries
      && value.operation === automaticOperation(state,candidate,response,job));
  return !!supported
    && response?.sealed && job?.status === 'failed' && value.inputHash === inputHash(response)
    && value.snapshotHash === state.assessment.snapshotHash && value.previousJobHash === digest(job)
    && typeof value.note === 'string' && value.note.length >= 10 && !!value.operation && Number.isFinite(value.at);
}
function reviewedPartialDelivery(assessment,job) {
  const pearson=require('../speaking-pearson-content');
  const version=assessment.snapshot?.scoringSources?.files?.['speaking-pearson-content.js']?.version;
  const content=job.stages?.content,delivery=job.stages?.delivery,value=content?.value;
  return ['assessment-unavailable','delivery-unavailable'].includes(job.result?.reason||job.reason)
    && typeof version==='string' && pearson.singleReviewVersion(version)===version
    && content?.status==='complete' && /^[a-f0-9]{64}$/.test(value?.recordingHash)
    && typeof value.transcript==='string' && !!value.transcript.trim() && value.total>0
    && pearson.confirmed(value,{hash:value.recordingHash},{singleReview:version})
    && delivery?.status==='partial' && delivery.uncertain===false && !delivery.recoveryBlocked
    && delivery.audioQuality!=='insufficient-speech' && (delivery.failureCode==null
      || returnedFailures.has(String(delivery.failureCode)) || validationFailures.has(delivery.failureCode));
}
function retryableUnavailable(state, candidate, response, job) {
  const excluded=state.assessment?.exclusions?.[candidate.id];
  if (excluded?.version!==AVAILABLE_VERSION || excluded.reason!=='assessment-unavailable'
    || !validExclusion(state,candidate,response,job) || job?.status!=='failed' || job.uncertain || job.recoveryBlocked
    || job.inputHash!==inputHash(response) || job.snapshotHash!==state.assessment.snapshotHash) return false;
  const latest=state.assessment.unavailableReassessmentJobs?.[candidate.id];
  if(latest?.inputHash===job.inputHash&&latest.snapshotHash===job.snapshotHash
    && (latest.uncertain||latest.recoveryBlocked||Object.values(latest.stages||{}).some(stage=>stage?.uncertain||stage?.recoveryBlocked)))return false;
  const stages=Object.values(job.stages||{});
  // Older SWT/SST adapters converted provider errors into a provisional local
  // grade. Full Mock rejected that grade, so the persisted stage has the
  // generic code "provider" even when the underlying request was a 429.
  // An instructor may retry only that exact unscored, certain writing stage.
  const writingFallback=['swt','sst'].includes(candidate.question.type)
    &&(job.result?.reason||job.reason)==='writing-unavailable'
    &&stages.length===1 &&job.stages?.writing?.status==='failed'
    &&job.stages.writing.failureCode==='provider' &&job.stages.writing.uncertain===false
    &&!job.stages.writing.recoveryBlocked;
  return (certainExcludedFailure(state.assessment,job).eligible||writingFallback)
    && stages.every(stage=>stage && stage.status!=='running' && !stage.uncertain && !stage.recoveryBlocked);
}
function recoveryCheck(code,stage,failure){
  return {eligible:code.startsWith('eligible-'),code,...(stage?{stage}:{}),...(visibleFailures.has(failure)?{failure}:{})};
}
function certainExcludedFailure(assessment,job){
  if(job?.status!=='failed')return recoveryCheck('no-certain-failure');
  const stages=job.stages||{},reason=job.result?.reason||job.reason;
  const blocked=stage=>stage?.recoveryBlocked||stage?.failureCode!=null&&require('../mock-recovery-policy').failure({status:stage.failureCode}).blocked;
  const uncertain=stage=>stage?.uncertain||stage?.status==='running';
  const matched=Object.hasOwn(failedStage,reason)?failedStage[reason]:undefined;
  const fallback=recoveryStages.find(name=>stages[name]?.status==='failed');
  const reviewed=reviewedPartialDelivery(assessment,job);
  const stageName=matched||(reviewed?'delivery':fallback);
  const stage=stages[stageName],failure=stage?.failureCode==null?undefined:String(stage.failureCode);
  if(job.uncertain||Object.values(stages).some(uncertain))return recoveryCheck('uncertain-provider-outcome',stageName,failure);
  if(job.recoveryBlocked||Object.values(stages).some(blocked))return recoveryCheck('blocked-provider-outcome',stageName,failure);
  if(Object.values(stages).some(value=>!value))return recoveryCheck('no-certain-failure',stageName,failure);
  if(Object.values(stages).some(value=>['failed','partial'].includes(value.status)&&String(value.failureCode)==='provider'))
    return recoveryCheck('ambiguous-provider-outcome',stageName,failure);
  if(reviewed)return recoveryCheck('eligible-reviewed-partial','delivery',failure);
  if(stage?.status!=='failed'||stage.uncertain!==false)return recoveryCheck('no-certain-failure',stageName,failure);
  if(failure==='429')return recoveryCheck('eligible-rate-limit',stageName,failure);
  if(returnedFailures.has(failure))return recoveryCheck('eligible-http-retry',stageName,failure);
  if(explicitValidation(stageName,failure))return recoveryCheck('eligible-validation',stageName,failure);
  return recoveryCheck(failure==null?'ambiguous-provider-outcome':'no-certain-failure',stageName,failure);
}
// Only reopen exclusions the portal created for a definite, retryable
// failure. Confirmed marks, instructor exclusions and media holds stay intact.
function pendingExcludedRecovery(state) {
  const a=state.assessment,previous=a?.excludedRecovery;
  return state.status==='submitted'&&a?.status==='complete'&&!a.deadlinePublication&&
    (!previous||previous.status==='no-eligible-questions'&&previous.version!==EXCLUDED_RECOVERY_VERSION)&&
    !state.instructorReview&&!state.paperId?.startsWith('listening-mock-')&&
    Object.values(a.exclusions||{}).some(row=>row?.version===AVAILABLE_VERSION&&row.reason==='assessment-unavailable');
}
function classifyExcludedRecovery(state,paper,candidate,index) {
  const a=state.assessment,id=candidate.id,response=state.responses[index+1],job=a?.items?.[id],exclusion=a?.exclusions?.[id];
  if(!exclusion&&a?.excludedRecovery?.status==='reopened'&&a.excludedRecovery.questionIds?.includes(id)){
    if(job?.status==='failed')return certainExcludedFailure(a,job);
    return recoveryCheck(recordingBlockers.has(job?.reason)?job.reason:'review-in-progress');
  }
  if(paper.module==='listening'||exclusion?.version!==AVAILABLE_VERSION||exclusion.reason!=='assessment-unavailable')
    return recoveryCheck('not-automatic-exclusion');
  if(state.instructorReview)return recoveryCheck('instructor-review');
  if(state.status!=='submitted'||a.status!=='complete')return recoveryCheck('review-in-progress');
  if(a.excludedRecovery?.status==='snapshot-unavailable')return recoveryCheck('snapshot-unavailable');
  if(!response?.sealed||!Array.isArray(response.segments)||!validExclusion(state,candidate,response,job)||
      exclusion.inputHash!==inputHash(response)||job.inputHash!==exclusion.inputHash||job.snapshotHash!==a.snapshotHash)
    return recoveryCheck('receipt-mismatch');
  const check=certainExcludedFailure(a,job);
  if(!check.eligible)return check;
  const type=candidate.question.type;
  if(!spoken.has(type))return ['swt','essay','sst'].includes(type)&&typeof response.answer?.[0]==='string'&&!!response.answer[0].trim()
    ? check : recoveryCheck('response-unavailable',check.stage,check.failure);
  if(check.code==='eligible-reviewed-partial'&&job.stages.content.value.maximum!==require('./adapters').maxima(candidate.question).content)
    return recoveryCheck('receipt-mismatch',check.stage,check.failure);
  const segments=response.segments.filter(segment=>!segment.cancelled&&segment.chunkCount!==0);
  if(segments.length!==1||!segments.every(segment=>segment.finished&&!segment.lateActivation&&segment.chunkCount>0&&
      Object.keys(segment.chunks||{}).length===segment.chunkCount&&Object.values(segment.chunks).every(chunk=>chunk?.stored)))
    return recoveryCheck('recording-unavailable',check.stage,check.failure);
  const marker=a.excludedRecovery;
  const preflight=marker?.version===EXCLUDED_RECOVERY_VERSION&&marker.snapshotHash===a.snapshotHash&&marker.recordingChecks?.[id];
  return preflight?.inputHash===job.inputHash&&preflight.jobHash===digest(job)&&recordingBlockers.has(preflight.code)
    ? recoveryCheck(preflight.code,check.stage,check.failure) : check;
}
function recoverableExcludedQuestions(state,paper) {
  if(!pendingExcludedRecovery(state))return [];
  return paper.questions.filter((candidate,index)=>classifyExcludedRecovery(state,paper,candidate,index).eligible).map(candidate=>candidate.id);
}
function recoveryProjection(a){
  const marker=a.excludedRecovery;
  if(!marker)return null;
  const status=['reopened','published','no-eligible-questions','snapshot-unavailable'].includes(marker.status)?marker.status:'unknown';
  return {version:marker.version===EXCLUDED_RECOVERY_VERSION?marker.version:null,status,at:Number.isFinite(marker.at)?marker.at:null,
    ...(Number.isFinite(marker.finishedAt)?{finishedAt:marker.finishedAt}:{})};
}
// Record the exact assessment and input at publication. Later audio uploads are
// retained but cannot silently change this report; an explicit reassessment can.
function releaseAvailable(state,paper,at,{leaseId}={}) {
  const a=state.assessment;
  if (!require('./aggregation').availableMarks(state) || state.status!=='submitted'
    || a.lease?.expiresAt>at && a.lease.id!==leaseId) return false;
  const result=require('./aggregation').aggregate(paper,state), pending=result.items.filter((row,index)=>{
    if(['assessed','excluded'].includes(row.status))return false;
    const job=a.items[row.id],reason=job?.result?.reason||job?.reason;
    return paper.module==='listening'||!spoken.has(row.type)
      ||!require('./recording').permanentFailure(reason)
      &&require('./recording').recoveryStatus(state.responses[index+1],job)?.code!=='interrupted-recording';
  });
  if (!pending.length) return false;
  for (const row of pending) {
    const index=paper.questions.findIndex(q=>q.id===row.id),candidate=paper.questions[index],response=state.responses[index+1],job=a.items[row.id];
    if (!response?.sealed || !job || job.status==='processing' || job.snapshotHash!==a.snapshotHash || job.inputHash!==inputHash(response)) return false;
  }
  a.exclusions||={};a.exclusionOperations||={};
  for (const row of pending) {
    const index=paper.questions.findIndex(q=>q.id===row.id),candidate=paper.questions[index],response=state.responses[index+1],job=a.items[row.id];
    const segments=(response.segments||[]).filter(s=>!s.cancelled&&s.chunkCount!==0);
    const empty=['unintelligible_audio','quiet_audio'].includes(job.stages?.transcription?.failureCode) && job.stages.transcription.uncertain===false;
    const quiet=job.stages?.transcription?.failureCode==='quiet_audio';
    const missing=spoken.has(candidate.question.type)&&!segments.length;
    const incomplete=spoken.has(candidate.question.type)&&segments.some(s=>!s.finished||!s.chunkCount||Object.keys(s.chunks||{}).length!==s.chunkCount);
    const reason=missing?'recording-missing':empty?'unintelligible-audio':incomplete?'recording-incomplete':'assessment-unavailable';
    const note=missing?'No recording was available when this report was prepared. The question does not contribute to the score.':quiet?'This recording was too quiet to assess. The question does not contribute to the score.':empty?'No intelligible speech was recognised in this recording. The question does not contribute to the score.':incomplete?'The recording was incomplete when this report was prepared. The question does not contribute to the score.':'The assessment was unavailable when this report was prepared. The saved response is retained and the question does not contribute to the score.';
    const savedInput=inputHash(response),previousJobHash=digest(job),operation='available-marks:'+digest({attempt:state.id,question:row.id,input:savedInput,snapshot:a.snapshotHash,job:previousJobHash}).slice(0,40);
    a.exclusions[row.id]={version:AVAILABLE_VERSION,reason,note,operation,at,inputHash:savedInput,responseIdentity:responseIdentity(response),snapshotHash:a.snapshotHash,previousJobHash};
    a.exclusionOperations[operation]={at,questionIds:[row.id],automatic:true,inputHash:savedInput,previousJobHash};
  }
  return true;
}
function deliveryEligible(state, paper, candidate, response, job) {
  if (candidate.question.type !== 'rs' || !response?.sealed || job?.status !== 'failed'
    || job.inputHash !== inputHash(response) || job.snapshotHash !== state.assessment?.snapshotHash
    || (job.result?.reason || job.reason) !== 'delivery-unavailable'
    || job.stages?.transcription?.status !== 'complete' || job.stages?.content?.status !== 'complete'
    || job.stages?.delivery?.status !== 'partial' || job.stages.delivery.uncertain || job.stages.delivery.recoveryBlocked
    || !response.segments.some(segment => !segment.cancelled && segment.chunkCount > 0)
    || !response.segments.filter(segment => !segment.cancelled && segment.chunkCount !== 0).every(segment => segment.finished
      && Object.keys(segment.chunks||{}).length === segment.chunkCount && Object.values(segment.chunks).every(chunk => chunk.stored))
    || validExclusion(state, candidate, response, job)) return false;
  const result = require('./aggregation').aggregate(paper, state);
  // An instructor can release the final held RS only. This cannot remove a
  // whole task, hide several missing items, or replace a confirmed result.
  return paper.questions.length === 65 && result.assessedCount === 64 && result.excludedCount === 0;
}
function evidenceHash(state) {
  return digest({ paperHash:state.paperHash, snapshotHash:state.assessment?.snapshotHash,
    responses:state.responses.map(inputHash), items:state.assessment?.items || {}, exclusions:state.assessment?.exclusions || {} });
}
// Discover older held attempts once. The release check still validates the
// paper, saved input, complete media and a scored sample of the same task.
function needsUnclearAudioReview(assessment) {
  return assessment?.status==='needs-attention'&&assessment.recovery?.status==='held'&&
    assessment.unusableAudioReview!==UNCLEAR_AUDIO_VERSION&&
    Object.values(assessment.items||{}).some(job=>job.status==='failed'&&
      job.stages?.transcription?.status==='failed'&&job.stages.transcription.uncertain===false&&
      ['unintelligible_audio','quiet_audio'].includes(job.stages.transcription.failureCode));
}
// Use only explicit audio-quality evidence bound to complete saved media.
function unclearRecording(state,paper,result,candidate) {
  const a=state.assessment;
  if(!candidate||!spoken.has(candidate.question.type))return null;
  const response=state.responses[paper.questions.indexOf(candidate)+1],job=a.items[candidate.id];
  if(!response?.sealed||job?.status!=='failed'||job.inputHash!==inputHash(response)||job.snapshotHash!==a.snapshotHash)return null;
  const reason=job.result?.reason||job.reason,stages=job.stages||{};
  const empty=reason==='transcription-unavailable'&&stages.transcription?.status==='failed'
    &&['unintelligible_audio','quiet_audio'].includes(stages.transcription.failureCode)&&stages.transcription.uncertain===false;
  const insufficient=reason==='delivery-unavailable'&&stages.transcription?.status==='complete'
    &&stages.content?.status==='complete'&&stages.delivery?.status==='partial'
    &&stages.delivery.audioQuality==='insufficient-speech'&&stages.delivery.uncertain===false;
  if(!empty&&!insufficient||Object.values(stages).some(s=>!s||s.status==='running'||s.uncertain||s.recoveryBlocked
    ||s.failureCode!=null&&require('../mock-recovery-policy').failure({status:s.failureCode}).blocked))return null;
  const segments=(response.segments||[]).filter(s=>!s.cancelled&&s.chunkCount!==0);
  if(!segments.length||!segments.every(s=>s.finished&&s.chunkCount>0&&Object.keys(s.chunks||{}).length===s.chunkCount&&Object.values(s.chunks||{}).every(c=>c?.stored)))return null;
  if(!result.items.some(item=>item.type===candidate.question.type&&item.status==='assessed'))return null;
  return {candidate,response,job,note:empty
    ? stages.transcription.failureCode==='quiet_audio'
      ? 'This recording was too quiet to assess and was excluded automatically.'
      : 'This recording was excluded automatically because speech recognition returned no intelligible words.'
    : 'This recording was excluded automatically because there was insufficient usable speech for delivery assessment.'};
}
// Called inside the validated assessment transaction after both retry rounds.
function releaseFailures(state,paper,at){
  const a=state.assessment;
  const result=require('./aggregation').aggregate(paper,state);
  for(const [i,candidate] of paper.questions.entries()){
    const job=a.items[candidate.id],response=state.responses[i+1];
    if(!response?.sealed || !require('./assessment').canRecover(job,true,true)
      || job.inputHash!==inputHash(response)||job.snapshotHash!==a.snapshotHash
      || a.exclusions?.[candidate.id] || !result.items.some(row=>row.status==='assessed'))continue;
    if(spoken.has(candidate.question.type)){
      const parts=response.segments.filter(s=>!s.cancelled&&s.chunkCount!==0);
      if(!parts.length||parts.some(s=>!s.finished||!(s.chunkCount>0)||Object.keys(s.chunks||{}).length!==s.chunkCount||Object.values(s.chunks).some(c=>!c?.stored)))continue;
    }
    const operation=automaticOperation(state,candidate,response,job);
    a.exclusions||={};
    a.exclusions[candidate.id]={version:'bounded-v1',operation,at,reason:'automatic-recovery-exhausted',
      note:'Assessment remained unavailable after two retries. Your response is saved and this question does not count towards your score.',
      inputHash:job.inputHash,snapshotHash:a.snapshotHash,previousJobHash:digest(job)};
    a.exclusionOperations||={};
    a.exclusionOperations[operation]={at,automatic:true,questionIds:[candidate.id],retries:a.recovery.retries};
  }
}
function releaseUnclearAudio(state,paper,at,{leaseId}={}) {
  const a=state.assessment;
  if(state.status!=='submitted'||a?.status!=='needs-attention'||a.lease?.expiresAt>at&&a.lease.id!==leaseId)return false;
  const result=require('./aggregation').aggregate(paper,state);
  const pending=result.items.filter(row=>!['assessed','excluded'].includes(row.status));
  if(paper.questions.length!==65||!pending.length)return false;
  const exclusions=pending.map(row=>unclearRecording(state,paper,result,paper.questions.find(item=>item.id===row.id))).filter(Boolean);
  if(!exclusions.length)return false;
  for(const {candidate,response,job,note} of exclusions){
    const before=evidenceHash(state),operation=unclearOperation(state,candidate,response,job);
    a.exclusions||={};
    a.exclusions[candidate.id]={version:UNCLEAR_AUDIO_VERSION,reason:'automatic-unusable-audio',operation,at,
      note:note+' The original recording is retained and the question is left out of the score.',
      inputHash:inputHash(response),snapshotHash:a.snapshotHash,previousJobHash:digest(job)};
    a.exclusionOperations||={};
    a.exclusionOperations[operation]={requestHash:digest({version:UNCLEAR_AUDIO_VERSION,question:candidate.id,evidence:before}),at,beforeEvidenceHash:before,afterEvidenceHash:evidenceHash(state),questionIds:[candidate.id],automatic:true};
  }
  if(require('./aggregation').aggregate(paper,state).ready){
    a.status='complete';a.finishedAt=at;a.recovery={...a.recovery,status:'complete'};delete a.recovery.nextAt;
  }
  return true;
}
// Only a worker-verified interruption can release the last unresolved item.
function releaseInterrupted(state,paper,at,{leaseId}={}) {
  const a=state.assessment;
  if(state.status!=='submitted'||paper.module==='listening'||paper.questions.length!==65
    ||!a||require('../mock-result-review').held(state)||a.lease?.expiresAt>at&&a.lease.id!==leaseId)return false;
  const result=require('./aggregation').aggregate(paper,state);
  const pending=result.items.filter(row=>!['assessed','excluded'].includes(row.status));
  if(pending.length!==1||!result.items.some(row=>row.status==='assessed'&&row.type===pending[0].type))return false;
  const index=paper.questions.findIndex(q=>q.id===pending[0].id),candidate=paper.questions[index];
  if(!candidate||a.exclusions?.[candidate.id])return false;
  const response=state.responses[index+1],job=a.items[candidate.id];
  if(!verifiedInterruption(state,candidate,response,job))return false;
  const operation=interruptedOperation(state,candidate,response,job),previousJobHash=digest(job);
  a.exclusions||={};
  a.exclusions[candidate.id]={version:INTERRUPTED_VERSION,reason:'interrupted-recording',failureCode:'interrupted-recording',at,operation,
    note:'The recording was interrupted. The timing between saved segments cannot be verified for fluency scoring. The original recording is retained and this question is excluded.',
    inputHash:job.inputHash,snapshotHash:job.snapshotHash,previousJobHash};
  if(!require('./aggregation').aggregate(paper,state).ready){delete a.exclusions[candidate.id];return false;}
  a.exclusionOperations||={};
  a.exclusionOperations[operation]={at,questionIds:[candidate.id],automatic:true,inputHash:job.inputHash,previousJobHash};
  return true;
}
// Called only inside a validated, owner-bound store transaction. The worker may
// finish its own lease; a scanner must never release another worker's lease.
function releaseExhausted(state,paper,at,{leaseId}={}) {
  const a=state.assessment,r=a?.recovery;
  if(state.status!=='submitted'||a?.status!=='needs-attention'||r?.status!=='exhausted'
    ||a.lease?.expiresAt>at&&a.lease.id!==leaseId)return false;
  const before=evidenceHash(state);
  if(r.finalQuestionReview?.version===AUTOMATIC_VERSION&&r.finalQuestionReview.evidenceHash===before)return false;
  const hold=code=>{r.finalQuestionReview={version:AUTOMATIC_VERSION,status:'held',code,evidenceHash:before,at};return false;};
  if(r.version!==1||r.retries!==automaticRetries)return hold('budget-not-verified');
  const result=require('./aggregation').aggregate(paper,state);
  if(paper.questions.length!==65||result.assessedCount!==64||result.excludedCount!==0)return hold('multiple-or-incomplete-items');
  const row=result.items.find(item=>item.status!=='assessed'),candidate=paper.questions.find(item=>item.id===row?.id);
  const index=paper.questions.indexOf(candidate),response=state.responses[index+1],job=a.items[candidate?.id];
  if(!candidate||!response?.sealed||job?.status!=='failed'||job.inputHash!==inputHash(response)||job.snapshotHash!==a.snapshotHash)return hold('unverified-input');
  const type=candidate.question.type,reason=job.result?.reason||job.reason,stageName=failedStage[reason],stage=job.stages?.[stageName];
  if(!stageName||!(spoken.has(type)?stageName!=='writing'&&(type!=='asq'||stageName==='transcription'):['swt','essay','sst'].includes(type)&&stageName==='writing'))return hold('unsupported-failure');
  if(!['failed','partial'].includes(stage?.status)||stage.uncertain!==false||stage.status==='failed'&&stage.failureCode==null
    ||Object.values(job.stages||{}).some(value=>!value||value.status==='running'||value.uncertain||value.recoveryBlocked
      ||value.failureCode!=null&&require('../mock-recovery-policy').failure({status:value.failureCode}).blocked))return hold('uncertain-or-blocked-stage');
  if(spoken.has(type)){
    const segments=(Array.isArray(response.segments)?response.segments:[]).filter(value=>!value.cancelled&&value.chunkCount!==0);
    if(!segments.length||!segments.every(segment=>segment.finished&&segment.chunkCount>0&&Object.keys(segment.chunks||{}).length===segment.chunkCount
      &&Object.values(segment.chunks||{}).every(chunk=>chunk?.stored)))return hold('incomplete-recording');
  }
  if(!result.items.some(item=>item.type===type&&item.status==='assessed'))return hold('whole-task-exclusion');
  const operation=automaticOperation(state,candidate,response,job);
  a.exclusions||={};a.exclusions[candidate.id]={version:AUTOMATIC_VERSION,reason:'automatic-recovery-exhausted',operation,at,retries:r.retries,
    note:'This question was excluded automatically because its assessment could not be completed after automatic recovery was exhausted. The saved response and completed assessment stages are retained.',
    inputHash:inputHash(response),snapshotHash:a.snapshotHash,previousJobHash:digest(job)};
  a.exclusionOperations||={};a.exclusionOperations[operation]={requestHash:digest({version:AUTOMATIC_VERSION,question:candidate.id,evidence:before}),at,beforeEvidenceHash:before,afterEvidenceHash:evidenceHash(state),questionIds:[candidate.id],automatic:true};
  a.status='complete';a.finishedAt=at;r.status='complete';delete r.nextAt;
  r.finalQuestionReview={version:AUTOMATIC_VERSION,status:'released',operation,questionId:candidate.id,evidenceHash:evidenceHash(state),at};
  return true;
}
function eligible(state, candidate, response, job) {
  return candidate.question.type === 'asq' && response?.sealed && job?.status === 'failed'
    && job.inputHash === inputHash(response) && job.snapshotHash === state.assessment?.snapshotHash
    && (job.result?.reason || job.reason) === 'transcription-unavailable'
    && job.stages?.transcription?.status === 'failed' && !job.stages.transcription.uncertain
    && response.segments.some(segment => !segment.cancelled && segment.chunkCount > 0)
    && response.segments.filter(segment => !segment.cancelled && segment.chunkCount !== 0).every(segment => segment.finished
      && Object.keys(segment.chunks||{}).length === segment.chunkCount && Object.values(segment.chunks).every(chunk => chunk.stored))
    && !validExclusion(state, candidate, response, job);
}
function transcriptionEligible(state,paper,candidate,response,job) {
  const stage=job?.stages?.transcription;
  if(!eligible(state,candidate,response,job)||stage?.uncertain!==false||stage.recoveryBlocked
    ||stage.failureCode==null||require('../mock-recovery-policy').failure({status:stage.failureCode}).blocked
    ||Object.values(job.stages||{}).some(s=>!s||s.status==='running'||s.uncertain||s.recoveryBlocked))return false;
  const result=require('./aggregation').aggregate(paper,state);
  return paper.questions.length===65&&result.assessedCount===64&&result.excludedCount===0;
}
function createSupport({ store, validate, now = Date.now }) {
  function inspectRecord(owner, record, {snapshotUnavailable=false}={}) {
    const { state, paper } = record;
    const result = require('./aggregation').aggregate(paper, state);
    const review=snapshotUnavailable?null:require('../mock-result-review').fullPlan(state,paper,now(),owner);
    const reopened=state.assessment.excludedRecovery?.status==='reopened'?state.assessment.excludedRecovery.questionIds:[];
    const recordingQuestions = paper.module==='listening' ? [] : paper.questions.flatMap((candidate,index)=>{
      const response=state.responses[index+1],job=state.assessment.items[candidate.id],row=result.items[index];
      const media=require('./recording'), segments=media.retainedSegments(response);
      if (!spoken.has(row.type) || !segments.length) return [];
      return [{id:candidate.id,number:index+1,type:row.type,status:row.status,exclusion:row.exclusion||null,
        recordingEligible:!snapshotUnavailable&&!recordingBusy(state)&&!require('../mock-result-review').held(state)
          && !state.assessment.exclusions?.[candidate.id] && recordingEligible(state,candidate,response,job),
        recordings:segments.map((segment,i)=>({id:segment.id,number:i+1,ready:media.completeSegment(segment),
          expectedChunks:segment.chunkCount??null,storedChunks:Object.values(segment.chunks||{}).filter(chunk=>chunk.stored).length}))}];
    });
    return { recordingQuestions, owner, attemptId:state.id, title:state.title, submittedAt:state.submittedAt, paperHash:state.paperHash,
      snapshotHash:state.assessment.snapshotHash, evidenceHash:evidenceHash(state), ready:result.ready,
      responsesHash:digest(state.responses.map(inputHash)), confirmedHash:digest(Object.fromEntries(Object.entries(state.assessment.items).filter(([, job]) => job.status === 'assessed'))),
      status:state.assessment.status, assessedCount:result.assessedCount, excludedCount:result.excludedCount,partialCount:result.partialCount,
      accountedFor:result.accountedCount, total:paper.questions.length,
      review,snapshotUnavailable,
      recovery:structuredClone(state.assessment.recovery || {}), excludedRecovery:recoveryProjection(state.assessment),
      independentRecovery:require('./independent-recovery').projection(state),
      busy:state.assessment.status === 'processing' || state.assessment.lease?.expiresAt > now(),
      questions:paper.questions.map((candidate, index) => {
        const job = state.assessment.items[candidate.id], response = state.responses[index + 1], row = result.items[index];
        const failure=row.status==='assessed'?null:require('../mock-result-review').fullQuestionStatus(row.type,response,job);
        return { id:candidate.id, number:index + 1, type:candidate.question.type, status:row.status,
          reviewStatus:row.status==='assessed'||row.status==='excluded'?row.status:failure.status,
          recordings:require('./recording').retainedSegments(response).map((segment,position)=>({
            id:segment.id,number:position+1,ready:require('./recording').completeSegment(segment),
            expectedChunks:segment.chunkCount??null,storedChunks:Object.values(segment.chunks||{}).filter(chunk=>chunk.stored).length
          })),
          inputHash:inputHash(response), eligible:!snapshotUnavailable&&eligible(state,candidate,response,job),
          deliveryEligible:!snapshotUnavailable&&deliveryEligible(state,paper,candidate,response,job),
          transcriptionEligible:!snapshotUnavailable&&transcriptionEligible(state,paper,candidate,response,job),
          reason:row.status==='excluded'?(job?.result?.reason||job?.reason||null):failure?.code||null,
          failureDetail:row.status==='excluded'?null:failure?.reason||null, exclusion:row.exclusion || null,
          retryableUnavailable:!snapshotUnavailable&&retryableUnavailable(state,candidate,response,job),
          automaticRecovery:row.exclusion||reopened.includes(candidate.id)
            ? (snapshotUnavailable?recoveryCheck('snapshot-unavailable'):classifyExcludedRecovery(state,paper,candidate,index)) : null,
          transcription:job?.stages?.transcription ? { status:job.stages.transcription.status, code:job.stages.transcription.failureCode || null, uncertain:!!job.stages.transcription.uncertain } : null };
      }).filter(row => row.status !== 'assessed') };
  }
  async function read(owner, id, {inspection=false}={}) {
    const record = await store.get(owner, id);
    if (!record) throw fail('Attempt not found.', 404);
    if (record.state.status !== 'submitted' || !record.state.assessment) throw fail('Only a submitted assessed attempt can be reviewed.', 409);
    try{validate(record.state);}catch(error){
      if(inspection&&error.status===409)return {...record,snapshotUnavailable:true};
      throw error;
    }
    return record;
  }
  async function inspect(owner, id) {
    const record=await read(owner,id,{inspection:true});
    return inspectRecord(owner,record,{snapshotUnavailable:record.snapshotUnavailable});
  }
  async function exclude(owner, id, body = {}, kind = 'audio') {
    const delivery = kind === 'delivery';
    const recordings = !delivery && body.mode === 'selected-recordings';
    const transcription = !delivery && body.mode === 'failed-transcription';
    const { operation, questionIds, note, evidenceHash:expected, confirmUnusableAudio, confirmInstructorExclusion } = body;
    if (!/^[a-zA-Z0-9:_-]{8,100}$/.test(operation || '') || !/^[a-f0-9]{64}$/.test(expected || '')
      || !Array.isArray(questionIds) || !questionIds.length || (!recordings && questionIds.length > 4) || new Set(questionIds).size !== questionIds.length
      || questionIds.some(value => typeof value !== 'string') || typeof note !== 'string' || note.trim().length < 10 || note.length > 600
      || (recordings ? confirmInstructorExclusion !== true : delivery || transcription ? questionIds.length !== 1 || confirmInstructorExclusion !== true : confirmUnusableAudio !== true)) throw fail(recordings ? 'Confirm the selected recordings and include an explanatory note.' : delivery || transcription ? 'Confirm the one failed question and an instructor exclusion note.' : 'Confirm the exact questions, reviewed unusable audio and an explanatory note.', 400);
    const record = await read(owner, id), requestHash = digest({ questionIds:[...questionIds].sort(), note:note.trim(), expected,
      ...(recordings ? {kind:'selected-recordings',confirmInstructorExclusion} : delivery || transcription ? {kind:transcription?'failed-transcription':kind,confirmInstructorExclusion} : {confirmUnusableAudio}) });
    record.state = await store.update(owner, id, state => {
      validate(state);
      if (require('../mock-result-review').held(state)) throw fail('Use Publish results to finish the instructor review.');
      const previous = state.assessment.exclusionOperations?.[operation];
      if (previous) {
        if (previous.requestHash !== requestHash) throw fail('This operation belongs to a different review.', 409);
        return state;
      }
      if (state.assessment.status === 'processing' || state.assessment.lease?.expiresAt > now()) throw fail('Assessment work is active. Inspect again when it has settled.', 409);
      if (evidenceHash(state) !== expected) throw fail('Saved evidence changed. Inspect again before excluding a recording.', 409);
      const selected = questionIds.map(id => record.paper.questions.find(candidate => candidate.id === id));
      if (recordings) {
        const review = require('../mock-result-review');
        if (record.paper.module==='listening' || recordingBusy(state)) throw fail('Wait for active recording reviews to finish.',409);
        if (state.instructorReview && !review.publicationValid(state,'full')) throw fail('The previous publication could not be verified.',409);
        for (const candidate of selected) {
          if (!candidate || state.assessment.exclusions?.[candidate.id] ||
              !recordingEligible(state,candidate,state.responses[record.paper.questions.indexOf(candidate)+1],state.assessment.items[candidate.id]))
            throw fail('Select only retained recordings that are not already excluded.',409);
        }
      } else {
        if (selected.some(candidate => !candidate || !(delivery ? deliveryEligible(state, record.paper, candidate, state.responses[record.paper.questions.indexOf(candidate) + 1], state.assessment.items[candidate.id]) : transcription ? transcriptionEligible(state,record.paper,candidate,state.responses[record.paper.questions.indexOf(candidate)+1],state.assessment.items[candidate.id]) : eligible(state, candidate, state.responses[record.paper.questions.indexOf(candidate) + 1], state.assessment.items[candidate.id])))) throw fail(delivery || transcription ? 'Only the final confirmed failed question can be excluded; all other 64 questions must be assessed.' : 'Only missing Answer Short Question assessments with retained audio can be excluded.', 409);
        // Keep a genuine scored sample for this task type. Never invent a fraction
        // or silently remove an entire task's published contribution.
        if (!record.paper.questions.some(candidate => candidate.question.type === (delivery ? 'rs' : 'asq') && !questionIds.includes(candidate.id)
          && require('./aggregation').aggregate(record.paper, state).items.find(row => row.id === candidate.id)?.status === 'assessed')) throw fail('A verified assessment for this task must remain.', 409);
      }
      const at = now(), before = evidenceHash(state);
      state.assessment.exclusions ||= {};
      for (const candidate of selected) {
        const response = state.responses[record.paper.questions.indexOf(candidate) + 1], job = state.assessment.items[candidate.id];
        state.assessment.exclusions[candidate.id] = { version:recordings ? SELECTED_VERSION : delivery ? DELIVERY_VERSION : transcription ? TRANSCRIPTION_VERSION : VERSION, reason:recordings ? 'instructor-recording-exclusion' : delivery ? 'instructor-delivery-exclusion' : transcription ? 'instructor-transcription-exclusion' : 'unusable-audio', operation, at, note:note.trim(),
          inputHash:inputHash(response), snapshotHash:state.assessment.snapshotHash, previousJobHash:digest(job || null) };
      }
      state.assessment.exclusionOperations ||= {};
      state.assessment.exclusionOperations[operation] = { requestHash, at, beforeEvidenceHash:before, afterEvidenceHash:evidenceHash(state), questionIds:[...questionIds] };
      if (recordings) {
        Object.assign(state.assessment.exclusionOperations[operation], {attemptId:state.id,
          selectedHashes:Object.fromEntries(questionIds.map(key=>[key,digest(state.assessment.exclusions[key])]))});
        if (state.instructorReview) state.instructorReview.publication.exclusionsHash=require('../scoring-jobs').hash(state.assessment.exclusions);
      }
      const result = require('./aggregation').aggregate(record.paper, state);
      if (result.ready) {
        state.assessment.status = 'complete'; state.assessment.finishedAt = at;
        state.assessment.recovery = { ...state.assessment.recovery, status:'complete' };
        delete state.assessment.recovery.nextAt;
      }
      return state;
    });
    return inspectRecord(owner, record);
  }
  return { inspect, exclude:(owner,id,body)=>exclude(owner,id,body), excludeDelivery:(owner,id,body)=>exclude(owner,id,body,'delivery') };
}
module.exports = { DEADLINE_VERSION, TARGET_MS, DEADLINE_MS, deadlineEnabled, deadlineDue, releaseDeadline, releaseFailures, VERSION, DELIVERY_VERSION, AUTOMATIC_VERSION, UNCLEAR_AUDIO_VERSION, INTERRUPTED_VERSION, TRANSCRIPTION_VERSION, AVAILABLE_VERSION, EXCLUDED_RECOVERY_VERSION, validExclusion, retryableUnavailable, pendingExcludedRecovery, certainExcludedFailure, classifyExcludedRecovery, recoverableExcludedQuestions, evidenceHash, releaseAvailable, needsUnclearAudioReview, releaseUnclearAudio, releaseInterrupted, releaseExhausted, eligible, deliveryEligible, transcriptionEligible, createSupport };
