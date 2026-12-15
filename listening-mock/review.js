'use strict';

const review = require('../mock-result-review');
const { aggregate } = require('../full-mock/aggregation');
const { digest } = require('../full-mock/paper');

const uid = 'parmeet';
const id = '763d4881-7f24-432a-a745-ad43e2aa1cff';
const operation = 'listening-review-' + id;

function matches(state, paper, now) {
  return state.id === id && state.status === 'submitted' && !state.preview &&
    state.paperId === 'listening-mock-2' && paper.id === state.paperId &&
    paper.version === 1 && paper.module === 'listening' && paper.questions.length === 34 &&
    Number.isFinite(state.submittedAt) && state.submittedAt <= now &&
    state.submittedAt >= Date.parse('2026-12-15T00:00:00Z') &&
    state.submittedAt < Date.parse('2026-12-16T00:00:00Z') &&
    Math.round((state.submittedAt - state.createdAt) / 1000) === 2958;
}

function exactFailures(state, plan) {
  if (!plan.canAnalyse || plan.problem || plan.assessedCount !== 32 ||
      plan.excludedCount || plan.questions.length !== 2) return false;
  return plan.questions.every(row => {
    const job = state.assessment.items[row.id];
    if (row.status !== 'unrecoverable' || row.retryable || !job ||
        Object.values(job.stages || {}).some(stage =>
          !stage || stage.uncertain || stage.recoveryBlocked || stage.status === 'running')) return false;
    const proof = job.recordingInterruption;
    if (job.uncertain || job.recoveryBlocked) return false;
    if (row.number !== 13) return proof?.version === require('../full-mock/exclusions').INTERRUPTED_VERSION &&
      proof.assemblyVersion === require('../full-mock/recording').VERSION &&
      /^[a-f0-9]{64}$/.test(proof.recordingHash) && Number.isFinite(proof.seconds) && proof.seconds > 0 &&
      !job.result && !Object.keys(job.stages || {}).length && row.code === 'interrupted-recording' &&
      job.status === 'pending' && job.reason === row.code;
    const stage = job.stages?.transcription;
    return row.type === 'asq' && row.code === 'unintelligible_audio' &&
      job.status === 'failed' && stage?.status === 'failed' &&
      stage.uncertain === false && stage.failureCode === row.code;
  }) && plan.questions.some(row => row.number === 13);
}

function verifiedReport(paper, state, now) {
  const reports = require('../full-mock/report');
  const summary = reports.summary(paper, state, now);
  if (!summary.ready || summary.assessedCount !== 32 || summary.excludedCount !== 2 ||
      !Number.isFinite(summary.profiles.listening.practiceIndex)) return false;
  const report = reports.buildReport(paper, state, now);
  return report.items.filter(item => item.status === 'excluded' && item.exclusion?.note).length === 2;
}

async function recover({store, assessor}, now = Date.now()) {
  const record = await store.get(uid, id);
  if (!record) return 'absent';
  const {paper} = record;
  let outcome = 'blocked';
  await store.update(uid, id, async state => {
    // A competing write may cause the store to repeat this transform.
    outcome = 'blocked';
    if (!matches(state, paper, now)) return state;
    const a = state.assessment;
    try {
      assessor.validate(state);
      if (aggregate(paper, state).ready) {
        outcome = 'already-published';
        return state;
      }
      if (state.instructorReview || a.status !== 'needs-attention' || a.lease ||
          a.recovery?.status !== 'held' || a.recovery.nextAt != null ||
          Object.keys(a.exclusions || {}).length || digest(state) !== digest(record.state)) return state;
      const plan = review.fullPlan(state, paper, now, uid);
      if (!exactFailures(state, plan)) return state;

      // Keep both review steps local until the normal report gate succeeds.
      let staged = structuredClone(state);
      const local = {
        get: async () => ({paper, state:staged}),
        update: async (_uid, _id, apply) => (staged = await apply(staged))
      };
      const act = body => review.fullAction({
        store:local, uid, id, at:now, body, validate:value => assessor.validate(value),
        queue:() => { throw Error('This review cannot request new assessments.'); }
      });
      await act({action:'analyse', operation, evidenceHash:plan.evidenceHash});
      const publication = review.fullPlan(staged, paper, now, uid);
      if (!publication.canPublish || staged.instructorReview.rounds.length) return state;
      await act({action:'publish', operation:operation + '-publish',
        evidenceHash:publication.evidenceHash, confirmPublish:true,
        note:'This report uses 32 assessed responses. Two recordings were excluded without a zero mark.'});
      if (!verifiedReport(paper, staged, now) ||
          digest(staged.responses) !== digest(state.responses) ||
          digest(staged.assessment.items) !== digest(a.items)) return state;
      outcome = 'published';
      return staged;
    } catch {
      return state;
    }
  });
  if (outcome === 'published') {
    const saved = await store.get(uid, id);
    if (!saved || !verifiedReport(saved.paper, saved.state, now) ||
        digest(saved.state.responses) !== digest(record.state.responses) ||
        digest(saved.state.assessment.items) !== digest(record.state.assessment.items))
      return 'verification-failed';
  }
  return outcome;
}

module.exports = {recover};
