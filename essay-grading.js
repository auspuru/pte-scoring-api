'use strict';
const { createHash } = require('node:crypto');
const policy = require('./public/essay-scoring');
const feedbackPolicy = require('./public/essay-feedback');
const { assessEssay, SINGLE_REVIEW_VERSION } = require('./essay-assessment-service');

function assessmentIdentity(question,essay,options) {
  return [options.legacyEssayGrammar ? policy.LEGACY_VERSION : policy.VERSION,
    options.feedbackV3 ? feedbackPolicy.VERSION : 'legacy',
    options.singleReview ? SINGLE_REVIEW_VERSION : 'independent-review',
    question,essay,options.revisionContext || null,options.durableEssay === true,options.independentRecoveryId ?? null];
}

function createEssayGrader(call, { onAttemptError = () => {}, onAssessment = () => {}, legacyEssayGrammar = true } = {}) {
  const cache = new Map(), pending = new Map();
  const assessmentCache = new Map(), assessmentPending = new Map();
  const validationFailures = new Map();

  async function getAssessment(question, essay, options = {}) {
    const key = createHash('sha256').update(JSON.stringify(assessmentIdentity(question,essay,options))).digest('hex');
    const blocked = validationFailures.get(key);
    if (blocked && blocked.expires > Date.now()) {
      const error = new Error('Essay evidence validation needs repair.');
      error.code = blocked.code; error.retryable = false; throw error;
    }
    validationFailures.delete(key);
    const hit = assessmentCache.get(key);
    if (hit && hit.expires > Date.now()) return structuredClone(hit.assessment);
    if (hit) assessmentCache.delete(key);

    if (!assessmentPending.has(key)) {
      const task = (async () => {
        let assessed, calls = 0;
        const stages = [];
        const started = Date.now();
        const measuredCall = async (prompt, callOptions) => {
          calls++;
          const callStarted = Date.now();
          const timing = {stage:callOptions?.stage || 'sample', startMs:callStarted-started};
          stages.push(timing);
          try { const result = await call(prompt, callOptions); timing.status='complete'; return result; }
          catch(error) {timing.status='failed';timing.code=error.code || error.name || 'unknown';throw error;}
          finally {timing.durationMs=Date.now()-callStarted;}
        };
        try { assessed = await assessEssay(question, essay, measuredCall, { onAttemptError, ...options }); }

        catch (error) {
          if (error.evidenceRepairExhausted || error.feedbackRepairExhausted || error.feedbackSemanticConflict) {
            error.retryable = false;
            validationFailures.set(key, { code: error.code || 'evidence_validation', expires: Date.now() + 60000 });
            while (validationFailures.size > 100) validationFailures.delete(validationFailures.keys().next().value);
          }
          onAssessment({feedbackVersion:options.feedbackV3 ? feedbackPolicy.VERSION : 'legacy',durationMs:Date.now()-started,providerCalls:calls,stages,status:'failed',code:error.code || 'unknown'});
          throw error;
        }
        onAssessment({feedbackVersion:options.feedbackV3 ? feedbackPolicy.VERSION : 'legacy',durationMs:Date.now()-started,providerCalls:calls,stages,status:'complete'});
        assessmentCache.set(key, {
          assessment: structuredClone(assessed.assessment),
          expires: Date.now() + 20 * 60 * 1000
        });
        while (assessmentCache.size > 100) assessmentCache.delete(assessmentCache.keys().next().value);
        return assessed.assessment;
      })();
      assessmentPending.set(key, task);
      task.finally(() => assessmentPending.delete(key)).catch(() => {});
    }
    return structuredClone(await assessmentPending.get(key));
  }

  async function prepareSample(question, essay, assessment, sampleBand) {
    if (assessment.scoreGate?.status === 'zero_form') {
      return {
        sampleStatus: 'unavailable',
        sampleKind: 'unavailable',
        sampleResponse: '',
        sampleWordCount: 0,
        sampleBand,
        sampleSourceIdeas: [],
        sampleNote: 'Revise the response into valid essay form first; then rescore it for a Band ' + sampleBand + '-style sample.'
      };
    }

    if (assessment.taskRelevance?.status === 'off_topic') {
      const nextSteps = assessment.promptCoverage.map(item => item.nextStep).filter(Boolean);
      return policy.normalizeSample({
        sampleStatus: 'needs-ideas', sampleResponse: '', sampleSourceIdeas: [],
        sampleNote: 'Add ideas that answer this question before a sample can preserve your own viewpoint. ' + nextSteps.join(' ')
      }, essay, assessment, { sampleBand });
    }

    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const retry = lastError
          ? '\nVALIDATION RETRY: ' + (lastError.validationHint || 'Return a complete sample result consistent with the already-final assessment.')
          : '';
        const raw = await call(policy.buildSamplePrompt(question, essay, assessment, sampleBand) + retry);
        return policy.normalizeSample(raw, essay, assessment, { allowUnavailable: false, sampleBand });
      } catch (error) {
        lastError = error;
        onAttemptError({ attempt: attempt + 1, stage: 'sample', code: error.code || error.name || 'unknown' });
      }
    }

    return {
      sampleStatus: 'unavailable',
      sampleKind: 'unavailable',
      sampleResponse: '',
      sampleWordCount: 0,
      sampleBand,
      sampleSourceIdeas: [],
      sampleNote: 'Your score and feedback are ready. The Band ' + sampleBand + ' learning sample could not be prepared consistently; retry it later.'
    };
  }

  async function grade(question, essay, sampleBand = '9', options = {}) {
    options = { legacyEssayGrammar, ...options };
    question = String(question || '').trim();
    essay = String(essay || '').trim();
    sampleBand = policy.normalizeSampleBand(sampleBand);
    if (options.includeSample === false && (options.feedbackV3 || options.singleReview)) {
      const assessment = await getAssessment(question, essay, options);
      // Invalid Form cannot have an optional learning sample yet. This result
      // also predates structured feedback, so use the existing unavailable form.
      if (assessment.scoreGate?.status === 'zero_form') return {...assessment,...await prepareSample(question,essay,assessment,sampleBand)};
      return {...assessment,sampleStatus:'not-requested',sampleKind:'not-requested',sampleResponse:'',sampleSourceIdeas:[],sampleWordCount:0,sampleBand,sampleNote:'Request an optional learning sample when you need one.'};
    }
    const key = createHash('sha256').update(JSON.stringify([...assessmentIdentity(question,essay,options),sampleBand])).digest('hex');
    const hit = cache.get(key);
    const saved = hit && hit.expires > Date.now() ? structuredClone(hit.result) : null;
    if (saved && (saved.sampleStatus !== 'unavailable' || saved.scoreGate?.status === 'zero_form')) return saved;
    if (!saved) cache.delete(key);

    if (!pending.has(key)) {
      const task = (async () => {
        const assessment = saved || await getAssessment(question, essay, options);
        const sample = await prepareSample(question, essay, assessment, sampleBand);
        const result = { ...assessment, ...sample };
        cache.set(key, { result: structuredClone(result), expires: Date.now() + 20 * 60 * 1000 });
        while (cache.size > 100) cache.delete(cache.keys().next().value);
        return result;
      })();
      pending.set(key, task);
      task.finally(() => pending.delete(key)).catch(() => {});
    }
    return structuredClone(await pending.get(key));
  }

  async function sample(question, essay, assessment, sampleBand) {
    const key = 'sample:' + createHash('sha256').update(JSON.stringify([question,essay,assessment,sampleBand])).digest('hex');
    if (!pending.has(key)) {
      const task = prepareSample(question,essay,assessment,sampleBand);
      pending.set(key,task);
      task.finally(() => pending.delete(key)).catch(() => {});
    }
    return structuredClone(await pending.get(key));
  }

  return { grade, sample };
}

function essayResultForClient(result, clientVersion, sampleContractVersion = '') {
  if (!result) return result;
  let output=result;
  // Compatibility for an already-open browser running the pre-zero-content
  // validator. That validator needs diagnostic trait values as its input, then
  // applies the Content=0 hard gate itself. Current clients receive the
  // canonical already-zeroed result.
  if (result.scoreGate?.status === 'zero_content' && clientVersion !== policy.VERSION && clientVersion !== result.scoring_version
      && result.diagnosticScores && Number(result.diagnosticScores.content) === 0) {
    output={...structuredClone(result),scores:{...result.diagnosticScores,total:0},
      scoring_version:String(result.scoring_version || policy.VERSION)+'-compat',compatibility:'legacy-zero-content-input'};
  }
  // Already-open tabs can still run the cached validator from before optional
  // samples existed, even though its rubric VERSION is identical. Translate
  // only the sample transport status; never rescore or generate a paid sample.
  if (output.sampleStatus === 'not-requested' && sampleContractVersion !== policy.SAMPLE_CONTRACT_VERSION) {
    output={...structuredClone(output),sampleStatus:'unavailable',sampleKind:'unavailable',
      sampleNote:'Your score and feedback are ready. A learning sample has not been requested; use the sample button if you want one.',
      compatibility:[output.compatibility,'legacy-optional-sample-input'].filter(Boolean).join(';')};
  }
  return output;
}

module.exports = { createEssayGrader, essayResultForClient };
