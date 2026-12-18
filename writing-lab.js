'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { createStore } = require('./writing-lab-store');
const scoring = require('./writing-lab-scoring');
const { sstIdeas } = require('./sst-idea-guide');
const { sstHighlights } = require('./sst-highlight-guide');
const listeningScoring = require('./listening-scoring');
const report = require('./public/writing-lab-report');
const {deadline,releaseDue,settle,closed,boundedAssessment}=require('./writing-lab-recovery');
const overall = require('./writing-mock-overall');
const essayPolicy = require('./public/essay-scoring');
const ESSAY_MAXIMUM = Object.values(essayPolicy.MAXIMA).reduce((sum, value) => sum + Number(value || 0), 0);
const bank = require('./content/writing-lab.json');
const approvedAudio = require('./approved-audio');
const randomPractice = require('./random-practice');
const predictions = require('./content/writing-predictions-sep-2026');
const { swtHighlights } = require('./swt-highlight-guide');
const { plainSwtSample } = require('./swt-plain-samples');
const AUDIO_VERSION = '20261008-sst-native-minute3';
const MAX_ASSESSMENT_QUEUE = 500;
const clone = value => structuredClone(value);
function roundRobinPairs(items) {
  if (items.length < 2) return [];
  const slots = items.slice();
  if (slots.length % 2) slots.push(null);
  const fixed = slots[0], rotating = slots.slice(1), pairs = [];
  for (let round = 0; round < slots.length - 1; round++) {
    const order = [fixed, ...rotating];
    for (let i = 0; i < order.length / 2; i++) {
      const a = order[i], b = order[order.length - 1 - i];
      if (a && b) pairs.push([a, b]);
    }
    rotating.unshift(rotating.pop());
  }
  return pairs;
}
const predictionSwtPairs = [
  // The first prediction mock begins with the two passages requested by the
  // teacher, then later mocks rotate through all remaining prediction items.
  [predictions.swt[0], predictions.swt[1]],
  ...roundRobinPairs(predictions.swt)
];
// Prediction essays stay unchanged. Every non-essay task comes only from the
// current September 2026 prediction bank; generic practice pools are not used.
const predictionMocks = (bank.predictionEssays || []).map((essay, index) => {
  const number = Number.isInteger(essay.predictionNumber) ? essay.predictionNumber : index + 1;
  const id = 'writing-prediction-mock-' + String(number).padStart(2, '0');
  const swt = (predictionSwtPairs[index] || predictionSwtPairs[index % predictionSwtPairs.length]).map(clone);
  // Prime-step offsets (7 for SST, 3 for WFD) spread prediction-bank items across
  // mocks without clustering. If either bank size changes, verify that a mock
  // still does not repeat the same source question.
  const sst = clone(predictions.sst[(index * 7 + 2) % predictions.sst.length]);
  const wfd = [0, 13, 26].map(offset => {
    const q = clone(predictions.wfd[(index * 3 + offset) % predictions.wfd.length]);
    q.minutes = 4;
    q.timeGroup = 'dictation';
    return q;
  });
  return {
    id,
    title: 'Writing Prediction Mock ' + String(number).padStart(2, '0'),
    category: 'prediction',
    predictionNumber: number,
    predictionSource: predictions.source,
    questions: [
      swt[0],
      swt[1],
      clone({ ...essay, id: id + '-essay', type: 'essay', minutes: 20 }),
      sst,
      ...wfd
    ]
  };
});
const listening = require('./content/listening-mocks');
const allMocks = [...bank.mocks, ...predictionMocks, ...listening.mocks];
const additionalPractice = require('./content/additional-practice-questions.json');
const userPredictionDictation = predictions.wfd.filter(q => q.predictionSource?.contentStatus === 'verbatim-user-provided');
const previousDictation = [...new Map([...bank.mocks.flatMap(m => m.questions.filter(q => q.type === 'wfd')), ...(bank.dictation || [])].map(q => [q.id, q])).values()];
const dictation = [...new Map([...userPredictionDictation, ...previousDictation,
  ...predictions.wfd.filter(q=>approvedAudio.entryFor(q)), ...additionalPractice.filter(q=>q.type==='wfd')].map(q=>[q.id,q])).values()];
// Keep standalone practice additions out of the existing mock papers.
const listeningPractice = [...new Map([...listening.mocks.flatMap(m => m.questions), ...additionalPractice]
  .filter(q => listeningScoring.TYPES.has(q.type)).map(q => [q.id, { ...q, minutes:5 }])).values()];
const spokenPractice = [...predictions.sst, ...additionalPractice.filter(q=>q.type==='sst')];
// These screenshot transcripts already have stable practice IDs.
const existingNewSstIds = new Set([
  'pred26-user-sst-01',
  'pred26-user-sst-02',
  'pred26-user-sst-04',
  'pred26-user-sst-05',
  'pred26-user-sst-12',
  'sst-user-20261124-01'
]);
// Existing WFD sentences featured in the 25 November screenshot batch.
const existingNewWfdIds = new Set([
  'pred26-user-wfd-01', 'pred26-user-wfd-03', 'pred26-user-wfd-04',
  'pred26-user-wfd-08', 'pred26-user-wfd-11', 'pred26-user-wfd-14',
  'pred26-user-wfd-15', 'pred26-user-wfd-19', 'pred26-user-wfd-20',
  'pred26-user-wfd-24', 'pred26-user-wfd-31', 'pred26-user-wfd-32',
  'pred26-user-wfd-33', 'wfd-user-20261124-01'
]);
const individualQuestions = [...spokenPractice, ...dictation, ...listeningPractice];
const bad = (message, status = 400) => Object.assign(Error(message), { status });
function advance(a, at, reason) {
  const previous = a.questions[a.index];
  a.completed[a.index] = { at, reason };
  if (a.index === a.questions.length - 1) { a.status = 'submitted'; a.finishedAt = at; a.deadline = null; }
  else {
    a.index++; a.notes = '';
    const next = a.questions[a.index];
    if (!next.timeGroup || next.timeGroup !== previous.timeGroup) a.deadline = at + next.minutes * 60000;
  }
}
function reconcile(a, now = Date.now()) {
  // Individual response clocks submit the current editor through /answer.
  // Sealing from a background read would discard changes still in its save queue.
  if (a.kind !== 'mock' && a.responseClock === true) return a;
  const scoringStarts=a.status==='active';
  while (a.status === 'active' && !a.pause && a.deadline != null && now >= a.deadline) advance(a, a.deadline, 'Time expired');
  // When an offline clock is reconciled much later, the exam time stays
  // unchanged. The grading window begins when the answers are sealed.
  if(scoringStarts&&a.status==='submitted')a.assessmentStartedAt=now;
  return a;
}
function sstPracticeFeedback(attempt) {
  if (attempt.kind !== 'sst' || attempt.status !== 'submitted') return null;
  if (attempt.practiceFeedback) return attempt.practiceFeedback;
  const form = scoring.formFor('sst', attempt.answers[0] || '');
  return {
    wordCount: form.count,
    form: { score: form.score, maximum: scoring.MAXIMA.sst.form, reasons: form.reasons },
    transcriptIdeas: (attempt.questions[0].keyPoints || []).filter(point => typeof point === 'string' && point.trim())
  };
}
async function saveSstPracticeFeedback(attempt) {
  const feedback = sstPracticeFeedback(attempt);
  if (!feedback) return attempt;
  attempt.practiceFeedback = feedback;
  if (!attempt.results[0] && !feedback.form.score) {
    const question = attempt.questions[0], answer = attempt.answers[0] || '';
    const result = await require('./sst-v14').assess(await scoring.grade(question, answer));
    // Publish confirmed Form marks immediately. Nonempty reviewed responses
    // can still receive semantic coaching in the existing assessment worker.
    attempt.results[0] = { ...result, assessmentType:'SST practice form check',
      ...(answer.trim() && sstIdeas(question) ? {sstCoveragePending:true} : {}) };
  }
  return attempt;
}
function sstAssessmentStatus(attempt) {
  if (attempt.sstClosedAt) return 'unavailable';
  const status = attempt.assessmentRecovery?.[0]?.status;
  return ['held', 'exhausted'].includes(status) ? 'unavailable' : 'pending';
}
function pendingSstPractice(attempt, result) {
  return attempt.kind === 'sst' && (result?.score_provisional === true || result?.needs_semantic_review === true);
}
function reviewedResults(attempt) {
  return attempt.kind === 'sst'
    ? attempt.results.map((result, index) => {
      if (pendingSstPractice(attempt, result)) return null;
      const recovery = attempt.assessmentRecovery?.[index];
      if (result?.sstCoveragePending && (attempt.sstClosedAt||['held','exhausted'].includes(recovery?.status))) {
        const { sstCoveragePending, ...complete } = result;
        return complete;
      }
      return result;
    })
    : attempt.kind === 'mock' ? attempt.results.map((result,index)=>attempt.sectionRelease?.skipped.includes(index)||report.needsReview(result,attempt.questions[index])?null:result) : attempt.results;
}
// Decorate only the response projection, never the durable assessment.
function v12Mock(a) {
  return a?.writingV12Enabled===true && a.kind==='mock' && a.module==='writing' && !a.practiceSet;
}
function examinerInput(a) {
  return require('./scoring-jobs').hash([a.id,a.testId,a.finishedAt,a.writingVersion,a.questions,a.answers,a.completed,a.results]);
}
// Only replace claims explicitly created under this policy. Never restart a
// saved fallback, a known failure, or any historical manual recovery.
function replaceExaminerClaim(a) {
  const claim=a.writingV12Claim;
  return claim?.replaceOnExpiry===true && !claim.dispatched && !a.verificationRecovery && !a.writingV12Fallback && !a.writingV12 &&
    Number.isFinite(claim.expiresAt) && Date.now()>=claim.expiresAt && claim.input===examinerInput(a);
}
function releaseWindow(a) {
  const end=deadline(a);
  return a.kind==='mock' && Number.isFinite(end) && releaseDue(a,end) ? {assessmentEndsAt:end} : {};
}
function v12View(a) {
  if (a.sectionRelease) return {writingV12Pending:false,writingV12Fallback:false};
  if (!v12Mock(a)) return {};
  // Never derive an existing attempt's scoring policy from today's switches.
  const writingVersion=a.writingV12?.version ?? a.writingVersion ?? '1.2';
  if (a.status!=='submitted') return {writingVersion};
  if (a.writingV12) return {writingVersion,writingV12:a.writingV12};
  if (a.writingV12Fallback || process.env.IPT_WRITING_V12==='0' ||
      (a.writingV12Claim && Date.now()>=a.writingV12Claim.expiresAt && !replaceExaminerClaim(a))) return {writingVersion,writingV12Fallback:true};
  return {writingVersion,writingV12Pending:true};
}
function summaryFor(a,results) {
  if (a.sectionRelease) return a.sectionRelease.report;
  const summary = v12Mock(a) ? require('./public/writing-v12-report').summarize(a.questions,results,{...a,...v12View(a)})
    : report.summarize(a.questions,results,a);
  if (process.env.IPT_WRITING_DIAGNOSTICS==='1' && summary.weighting?.profile==='writing') {
    require('./writing-diagnostics').logWeighted(summary);
  }
  return summary;
}
function coached(a,index,result) {
  if ((!v12Mock(a) && process.env.IPT_WRITING_COACH!=='1') || a.status!=='submitted' || !result ||
      result.sstCoveragePending || (a.kind==='mock' && a.module==='listening')) return result;
  try {
    const cards=require('./writing-coach-cards').cardsFor(a.questions[index],a.answers[index],result);
    if (cards.length) return {...result,coachCards:cards};
  } catch {
    console.warn('[writing-coach] Feedback held, returning saved result');
  }
  return result;
}
function present(a) {
  const {verificationRecovery,writingV12Claim,assessmentRecovery,sstReassessment,sstReassessmentHistory,...visible}=a;
  const results = a.status === 'submitted' ? (reviewedResults(a) || []).map((r,i)=>coached(a,i,r)) : a.questions.map(() => null);
  const result = { ...visible, ...v12View(a), ...releaseWindow(a), results, serverNow: Date.now(), report: a.status === 'submitted' ? summaryFor(a,results) : null };
  const feedback = sstPracticeFeedback(a);
  if (feedback) {
    if(Number.isFinite(deadline(a))) result.assessmentEndsAt=deadline(a);
    result.practiceFeedback = feedback;
    result.assessmentStatus = results[0] ? 'complete' : sstAssessmentStatus(a);
  }
  result.overallFeedback = overall.view(a);
  result.impactFeedback = result.sectionRelease || result.writingV12 || result.writingV12Pending ? null : require('./mock-feedback').lab(a, result.report || undefined);
  result.questions = a.questions.map((q,i) => ({ id:q.id, type:q.type, title:q.title, minutes:q.minutes, timeGroup:q.timeGroup,
    ...(listeningScoring.TYPES.has(q.type) ? {maximum:listeningScoring.maximum(q)} : {}),
    ...(a.status === 'submitted' || i === a.index ? {prompt:q.prompt,choices:q.choices,passage:q.passage} : {}),
    ...(q.predictionSource ? { predictionSource:q.predictionSource } : {}),
    ...(a.status === 'submitted' || i <= a.index ? { text:(['sst','wfd'].includes(q.type) || listeningScoring.TYPES.has(q.type)) && a.status !== 'submitted' ? '' : q.text } : {}),
    ...((['sst','wfd'].includes(q.type) || listeningScoring.TYPES.has(q.type)) && (i <= a.index || a.status === 'submitted') ? { audioUrl:approvedAudio.publicAudio(q)?.audioUrl || q.audioUrl || '/writing-audio/' + (q.audioId || q.id) + '.mp3?v=' + AUDIO_VERSION } : {}),
    ...(a.status === 'submitted' ? { sample:a.kind==='sst' && q.type==='sst' ? require('./practice-summary-examples').example('sst',q) : q.sample, keyPoints:q.keyPoints,answer:q.answer,answers:q.answers,explanation:q.explanation,
      ...(q.type === 'swt' ? {teachingSample:plainSwtSample(q.text),swtHighlights:swtHighlights(q.text)} : {}),
      ...(q.type === 'sst' ? {sstIdeas:sstIdeas(q),sstHighlights:sstHighlights(q)} : {}) } : {}) }));
  return result;
}
function installWritingLab(app, { pool, directory, verifyToken, getAccount, callModel, historicalSstModel = callModel, essayGrader = null, swtGrader = null, mockGraders = null, readingPassage = null, loadReadingProgress = null, overallGrader = null, evaluateWritingV12 = null, onMockError = async()=>{}, speakingAllowed = require('./speaking-access').allowed, now = Date.now }) {
  approvedAudio.install(app);
  const router = express.Router(), store = createStore(pool, directory), pending = new Map();
  randomPractice.install(app,{writingStore:store,verifyToken,getAccount,speakingAllowed,pool});
  const shadow = require('./writing-shadow-runner').configuredRunner(directory);
  const reviewer = overall.createReviewer({ store, callModel:overallGrader, now });
  const retryableSwt = (result,question) => !!(swtGrader && question?.type === 'swt' && result
    && (result.score_provisional === true || result.needs_semantic_review === true));
  const {persistent,createRecovery,canReplaceLease,canRearmEssay,input,persistResult}=require('./writing-lab-recovery');
  const retryableResult = (result,question,attempt) => (persistent(attempt) && report.needsReview(result,question)) || retryableSwt(result,question)
    || (attempt.kind === 'sst' && result?.sstCoveragePending === true) || pendingSstPractice(attempt,result);
  const recovery = createRecovery({store,now,enforceDeadline:true,isConfirmed:(a,i)=>!!a.results[i]&&!retryableResult(a.results[i],a.questions[i],a)});
  const sstReassessment = require('./writing-lab-sst-reassessment').createRunner({store,now,
    model:process.env.CLAUDE_MODEL||'claude-haiku-4-5-20251001',
    score:(question,answer)=>scoring.grade(question,answer,historicalSstModel,{sstCoaching:false,sstVocabularyAccuracy:false}),
    onComplete:(uid,attempt)=>reviewer.ensure(uid,attempt)});
  // Claim in the store before calling the examiner. A lost provider response
  // falls back to the saved native result without automatic paid retries.
  // Synthetic tests must explicitly inject a provider, even if the host has a key.
  const examiner=evaluateWritingV12 || (process.env.OPENAI_API_KEY && !process.env.NODE_TEST_CONTEXT
    ? a=>require('./writing-v12').evaluate(a) : null);
  const v12Jobs=new Map();
  async function releaseIfDue(uid,a) {
    return releaseDue(a,now()) ? store.update(uid,a.id,current=>settle(current,now())) : a;
  }
  function ensureV12(uid,a) {
    if (closed(a,now()) || !v12View(a).writingV12Pending || v12Jobs.has(a.id) || (a.writingV12Claim && !replaceExaminerClaim(a))) return;
    const ready=value=>v12Mock(value) && value.status==='submitted' &&
      value.questions.every((q,i)=>value.results[i] && !retryableResult(value.results[i],q,value));
    if (!ready(a)) return;
    const token=require('node:crypto').randomUUID();
    const job=(async()=>{
      const claimed=await store.update(uid,a.id,value=>{
        if (closed(value,now())) return settle(value,now());
        if (!ready(value) || !v12View(value).writingV12Pending ||
            (value.writingV12Claim && !replaceExaminerClaim(value))) return value;
        return {...value,writingV12Claim:{token,expiresAt:Date.now()+600000,
          input:examinerInput(value),replaceOnExpiry:!value.writingV12Claim}};
      });
      if (stopped || closed(claimed,now()) || claimed?.writingV12Claim?.token!==token) return;
      // The durable claim may be resumed after a restart only before dispatch.
      // A failed or unacknowledged examiner call must never be repeated by polling.
      const dispatched=await persistResult(()=>store.update(uid,a.id,value=>{
        if (closed(value,now())) return settle(value,now());
        const claim=value?.writingV12Claim;
        if (claim?.token!==token || !ready(value) || !v12View(value).writingV12Pending ||
            claim.input!==examinerInput(value) || value.verificationRecovery) return value;
        return {...value,writingV12Claim:{...claim,dispatched:true,replaceOnExpiry:false}};
      }));
      if (closed(dispatched,now()) || dispatched?.writingV12Claim?.token!==token || !dispatched.writingV12Claim.dispatched) return;
      const version=claimed.writingVersion ?? '1.2';
      let score=null;
      try {
        const result=await boundedAssessment(claimed,now,()=>examiner?.(structuredClone(claimed)));
        if (['1.2','1.3'].includes(version) && result?.version===version && Number.isInteger(result.score90) && result.score90>=10 && result.score90<=90 &&
            Array.isArray(result.items) && result.items.length===claimed.questions.length &&
            claimed.questions.every((_,i)=>result.items[i]?.index===i && Number.isFinite(result.items[i].quality90) &&
              result.items[i].quality90>=0 && result.items[i].quality90<=90)) {
          score={version,score90:result.score90,items:result.items.map(({index,quality90})=>({index,quality90}))};
        }
      } catch { console.warn('[writing-v12] Examiner unavailable'); }
      const published=await persistResult(()=>store.update(uid,a.id,value=>{
        if (closed(value,now())) return settle(value,now());
        if (value?.writingV12Claim?.token!==token || value.writingV12 || (value.writingVersion ?? '1.2')!==version) return value;
        const {writingV12Claim,...saved}=value;
        return score && ready(value) && !value.writingV12Fallback && process.env.IPT_WRITING_V12!=='0'
            && examinerInput(value)===value.writingV12Claim.input
          ? {...saved,writingV12:score} : {...saved,writingV12Fallback:true};
      }));
      if(Object.values(published?.assessmentRecovery||{}).some(r=>r?.replacedLease))
        console.info('[writing-lab] recovered report',JSON.stringify({attemptId:a.id,ready:!!published.writingV12,fallback:!!published.writingV12Fallback}));
    })().catch(()=>console.warn('[writing-v12] Assessment storage unavailable')).finally(()=>v12Jobs.delete(a.id));
    v12Jobs.set(a.id,job);
  }
  // A submitted answer is immutable. Assess outside the answer-save transaction,
  // and share the same job with the results page to avoid duplicate model calls.
  // Deterministic dictation need not wait behind two slow provider calls.
  // Keep both the durable receipt path and the shared queue bound.
  const queue = [], dictations = [], failedAt = new Map();
  let dictationRunning=false;
  let running = 0;
  const drainingError = () => Object.assign(bad('Assessment will continue automatically.',503),{code:'WRITING_DRAINING'});
  function beginDrain() {
    // Only running jobs may hold a durable lease. Leave queued answers unclaimed
    // for the replacement worker and release HTTP callers waiting on this queue.
    process.off('SIGTERM',beginDrain);
    process.off('SIGINT',beginDrain);
    stopped=true;
    clearInterval(recoveryTimer);
    recoveryTimer=null;
    for (const job of [...queue.splice(0), ...dictations.splice(0)]) job.reject(drainingError());
  }
  function drain() {
    if (stopped) return;
    if (!dictationRunning && dictations.length) {
      dictationRunning=true;
      dictations.shift().run().finally(()=>{dictationRunning=false;drain();});
    }
    while (running < 2 && queue.length) {
      const {run} = queue.shift(); running++;
      run().finally(() => { running--; drain(); });
    }
  }
  function assess(uid, a, index) {
    if (a.results[index] && !retryableResult(a.results[index],a.questions[index],a)) return Promise.resolve(a.results[index]);
    const key = uid + ':' + a.id + ':' + index;
    if (pending.has(key)) return pending.get(key);
    if (stopped) return Promise.reject(drainingError());
    const task = new Promise((resolve, reject) => {
      if (queue.length+dictations.length >= MAX_ASSESSMENT_QUEUE) {
        console.warn('[writing-lab] assessment queue full', { queued: queue.length+dictations.length, limit: MAX_ASSESSMENT_QUEUE });
        reject(bad('Assessment queue full. Please retry shortly.', 503));
        return;
      }
      const local=a.questions[index].type==='wfd' || listeningScoring.TYPES.has(a.questions[index].type);
      const jobs=local ? dictations : queue;
      jobs.push({reject, run:async () => {
        let receipt, assessmentStarted, saving=false;
        try {
          // Reload after waiting in the queue: a review request may have saved it.
          const current = await store.update(uid, a.id, value => {
            if (!value) throw bad('Attempt not found.', 404);
            return value;
          });
          if (stopped) throw drainingError();
          if (!current.completed[index]) throw bad('Submit this answer first.', 409);
          let result = current.results[index];
          if (retryableResult(result,current.questions[index],current)) result = null;
          if (!result) {
            if(persistent(current)||current.kind==='sst'){
              receipt=await recovery.claim(uid,a.id,index,input(current,index));
              if(!receipt){const saved=await store.get(uid,a.id);if(saved?.results[index]&&!retryableResult(saved.results[index],saved.questions[index],saved))return resolve(saved.results[index]);throw Object.assign(Error('Assessment will continue automatically.'),{status:503,retryable:false});}
            }
            if(current.kind==='reading-swt')await recovery.dispatchReading(uid,a.id,index,receipt);
            const question = current.questions[index];
            const durable = persistent(current);
            const graders = durable && mockGraders ? mockGraders : {callModel,essayGrader,swtGrader};
            result=await boundedAssessment(current,now,async remaining=>{
              if (question.type === 'essay' && graders.essayGrader) {
                const unified = await graders.essayGrader.grade(question.text, current.answers[index], '9', {feedbackV3:require('./essay-feedback-rollout').enabledFor(uid),includeSample:false,singleReview:true,durableEssay:durable});
                if(!Number.isInteger(unified?.scores?.total)||unified.scores.total<0||unified.scores.total>ESSAY_MAXIMUM)
                  throw Object.assign(Error('Essay assessment returned no verified score.'),{code:'validation'});
                return {
                  ...require('./public/essay-feedback').scope(unified,{attemptId:a.id+'_'+index}),
                  version: unified.scoring_version || essayPolicy.VERSION,
                  assessmentType: 'Unified essay practice assessment',
                  maxima: { ...essayPolicy.MAXIMA },
                  total: unified.scores.total,
                  maximum: ESSAY_MAXIMUM,
                  gated: unified.scoreGate?.status && unified.scoreGate.status !== 'valid',
                  reasons: unified.scoreGate?.reason ? [unified.scoreGate.reason] : []
                };
              } else if (question.type === 'swt' && graders.swtGrader) {
                return scoring.gradeUnifiedSwt(question,current.answers[index],graders.swtGrader,{durableSwt:durable});
              } else if (current.kind === 'sst') {
                assessmentStarted = performance.now();
                const started=now();
                const reviewed = await require('./sst-v14').grade(question,current.answers[index],(prompt,options)=>{
                  const budget=remaining-(now()-started);
                  if(budget<=0)throw Object.assign(Error('Assessment time limit reached.'),{uncertain:true});
                  return callModel(prompt,{...options,timeoutMs:Math.min(options?.timeoutMs??budget,budget)});
                });
                if (current.results[index]?.sstCoveragePending) {
                  const { sstCoveragePending, ...confirmed } = current.results[index];
                  return { ...confirmed, ...(reviewed.sstCoverage ? {sstCoverage:reviewed.sstCoverage} : {}) };
                }
                return reviewed;
              } else {
                return scoring.grade(question,current.answers[index],question.type==='sst'?callModel:graders.callModel,
                  {propagateProviderErrors:durable,durableSst:durable,durableEssay:durable});
              }
            });
          }
          if (a.kind === 'sst' && pendingSstPractice(a,result))
            console.warn('[writing-lab] SST assessment', { reason:'validation', attempt:receipt?.attempts, durationMs:Math.round(performance.now()-assessmentStarted) });
          saving=!!receipt;
          const updated = receipt ? await recovery.save(uid,a.id,index,receipt,result) : await store.update(uid, a.id, value => {
            if (!value) throw bad('Attempt not found.', 404);
            if (!value.results[index] || retryableResult(value.results[index],value.questions[index],value)) value.results[index] = result;
            return value;
          });
          saving=false;
          if(updated.sectionRelease||updated.sstClosedAt)return resolve(reviewedResults(updated)[index]);
          failedAt.delete(key);
          const scoresReady=updated.status==='submitted'&&updated.questions.every((q,i)=>updated.results[i]&&!retryableResult(updated.results[i],q,updated));
          if (updated.kind === 'mock' && updated.questions[index].type === 'essay' && receipt
            && updated.assessmentRecovery?.[index]?.status === 'complete') {
            console.info('[writing-lab] essay grade saved', JSON.stringify({attemptId:updated.id,question:index+1,scoresReady}));
          }
          if(receipt?.replacedLease) console.info('[writing-lab] interrupted assessment saved',
            JSON.stringify({attemptId:a.id,question:index+1,scoresReady,status:updated.assessmentRecovery[index].status}));
          if(!stopped&&scoresReady)ensureV12(uid,updated);
          if(!stopped&&scoresReady)void reviewer.ensure(uid,updated).catch(()=>{});
          resolve(updated.results[index]);
          if (!stopped && scoresReady && !v12Mock(updated) && shadow && updated.module==='writing' && updated.kind==='mock') {
            try {
              const paper=allMocks.find(m=>m.id===updated.testId);
              if (paper && paper.questions.length===updated.questions.length &&
                  paper.questions.every((q,i)=>q.type===updated.questions[i].type && q.id===updated.questions[i].id))
                shadow.enqueue(uid,updated);
            }
            catch { console.warn('[writing-shadow] Submission held'); }
          }
        } catch (error) {
          if (error?.code==='WRITING_DRAINING') return reject(error);
          if (a.kind === 'sst' && receipt) {
            const failure = require('./mock-recovery-policy').failure(error);
            const reason = failure.uncertain ? 'uncertain_provider_outcome' : failure.blocked ? 'provider_blocked'
              : Number(failure.code) === 429 ? 'provider_rate_limit' : Number(failure.code) >= 500 ? 'provider_unavailable' : 'assessment_error';
            console.warn('[writing-lab] SST assessment', { reason, status:typeof failure.code==='number'?failure.code:undefined,
              attempt:receipt.attempts, durationMs:assessmentStarted==null ? undefined : Math.round(performance.now()-assessmentStarted) });
          }
          // Exhausting storage retries is not a new grading failure. Never
          // resubmit already completed provider work through a generic retry.
          if(receipt)await recovery.fail(uid,a.id,index,receipt,
            saving&&!local ? {code:'grade_write_unacknowledged',uncertain:true} : error).catch(()=>{});
          failedAt.set(key, now()); reject(error);
        }
        finally { pending.delete(key); }
      }});
    });
    pending.set(key, task);
    task.catch(error=>{
      if(error?.code==='WRITING_DRAINING')return;
      if(a.kind==='mock')void Promise.resolve().then(()=>onMockError({engine:a.module==='listening'?'listening':'writing',username:uid,attemptId:a.id,title:a.title,operation:'assessment',code:'ASSESSMENT_FAILED'})).catch(()=>{});
    });
    // Also clean up tasks rejected before they ever enter the worker queue
    // (for example when the bounded queue is full).
    task.finally(() => {
      if (pending.get(key) === task) pending.delete(key);
    }).catch(() => {});
    drain();
    return task;
  }
  function assessSubmitted(uid, a) {
    if(stopped || closed(a,now()))return;
    ensureV12(uid,a);
    if(a.sstReassessment?.status==='queued')sstReassessment.run(uid,a.id).catch(()=>console.warn('[writing-sst-reassessment] Saved review needs attention.'));
    if(a.questions.every((q,i)=>a.results[i]&&!retryableResult(a.results[i],q,a)))reviewer.ensure(uid,a).catch(()=>console.warn('[writing-mock-overall] Saved feedback will recover automatically.'));
    a.questions.forEach((q, index) => {
      const key = uid + ':' + a.id + ':' + index;
      const saved=a.assessmentRecovery?.[index];
      if(saved&&!canReplaceLease(a,index,now())&&!canRearmEssay(a,index)&&(saved.status==='held'||saved.status==='exhausted'&&(!persistent(a)||saved.blocked)
        ||saved.nextAt>now()||saved.status==='calling'&&saved.expiresAt>now()))return;
      if (a.completed[index] && (!a.results[index] || retryableResult(a.results[index],q,a)) && now() - (failedAt.get(key) || -Infinity) > 30000)
        assess(uid, a, index).catch(error => {
          if(error?.code==='WRITING_DRAINING'||a.kind==='sst')return;
          const {code,uncertain}=require('./mock-recovery-policy').failure(error);
          console.warn('[writing-lab] background assessment', {
            attemptId:a.id, question:index+1, task:q.type, code, uncertain
          });
        });
    });
  }
  const readingMockSwt=require('./reading-mock-swt-recovery').createReadingMockSwtRecovery({store,assessSubmitted,getPassage:readingPassage,now});
  const route = fn => async (req,res) => { try { await fn(req,res); } catch(e) {
    console.warn('[writing-lab]', e.status || 503, e.message);
    res.status(e.status || 503).json({ error:e.status ? e.message : 'This action could not be completed. Your saved answers are safe. Please retry.',
      ...(e.retryable === false ? { retryable: false } : {}) });
  } };
  const identify = async req => {
    const uid = verifyToken(req.headers['x-session-token'] || '');
    if (!uid) return null;
    const account = await getAccount(uid);
    return account && !account.blocked ? uid : null;
  };
  router.get('/catalog', route(async(req,res) => res.json({ version:bank.version,
    speakingMocks:await speakingAllowed(verifyToken(req.headers['x-session-token']||''))?require('./content/speaking-mocks').catalogue():[],
    predictionBank:{source:predictions.source,userSource:predictions.userSource,mockCount:predictionMocks.length,unique:{swt:predictions.swt.length,sst:predictions.sst.length,wfd:predictions.wfd.length}},
    spoken:spokenPractice.map(q => ({
      id:q.id, title:q.title, topic:q.topic, minutes:q.minutes,
      ...((q.newInCatalogue || existingNewSstIds.has(q.id)) ? {newInCatalogue:true} : {}),
      audioUrl:approvedAudio.publicAudio(approvedAudio.current(q))?.audioUrl || q.audioUrl || '/writing-audio/'+q.id+'.mp3?v='+AUDIO_VERSION
    })),
    dictation:dictation.map(q => ({ id:q.id,title:q.title,minutes:q.minutes,prediction:!!q.predictionSource,numberOnly:true,
      ...((q.newInCatalogue || existingNewWfdIds.has(q.id)) ? {newInCatalogue:true} : {}),
      audioUrl:approvedAudio.publicAudio(approvedAudio.current(q))?.audioUrl || q.audioUrl || '/writing-audio/'+q.id+'.mp3?v='+AUDIO_VERSION
    })),
    listeningPractice:listeningPractice.map(q=>({id:q.id,type:q.type,title:q.title,minutes:q.minutes,
      ...(q.newInCatalogue ? {newInCatalogue:true} : {})})),
    listeningMocks:require('./listening-mock/papers').catalogue(),
    mocks:allMocks.filter(m=>m.module!=='listening').map(m => ({ id:m.id,title:m.title,category:m.category || 'special',predictionNumber:m.predictionNumber || null,predictionSource:m.predictionSource || null,minutes:report.minutesFor(m.questions),questionCount:m.questions.length,
      tasks:Object.entries(report.labels).flatMap(([type,label]) => {
        const questions=m.questions.filter(q=>q.type===type);
        return questions.length ? [{type,label,count:questions.length,minutes:questions[0].minutes,shared:!!questions[0].timeGroup}] : [];
      }) })) })));
  router.get('/coaching', (_req,res) => res.set('Cache-Control','no-store').json({enabled:process.env.IPT_WRITING_COACH==='1'}));
  router.get('/session', route(async(req,res) => { res.set('Cache-Control','no-store'); res.json({ username:await identify(req) }); }));
  router.use(async(req,res,next) => {
    try {
      req.labUser = await identify(req);
      if (!req.labUser) return res.status(401).json({error:'Please sign in to your existing account to practise.'});
      next();
    } catch (_) { res.status(503).json({error:'Your account could not be checked. Please retry.'}); }
  });
  router.post('/attempts', rateLimit({windowMs:600000,max:120,keyGenerator:req=>req.labUser,standardHeaders:true,legacyHeaders:false,
    message:{error:'Please wait before starting another attempt.'}}));
  router.post('/attempts/:id/score/:index', rateLimit({windowMs:60000,max:20,standardHeaders:true,legacyHeaders:false,
    message:{error:'Please wait a minute before requesting more scores.'}}));
  router.post('/attempts/:id/overall-feedback', rateLimit({windowMs:60000,max:3,keyGenerator:req=>req.labUser,standardHeaders:true,legacyHeaders:false,
    message:{error:'Please wait a minute before requesting more overall feedback.'}}));
  router.get('/reading-mocks/:id/assessment',route(async(req,res)=>{
    const {id}=req.params,owner=req.labUser;
    const receipt=await readingMockSwt.view(owner,id);
    if(!receipt)throw bad('Reading attempt not found.',404);
    if(req.query.readOnly!=='1'&&receipt.results.length<2&&loadReadingProgress){
      const saved=await loadReadingProgress(owner);
      await readingMockSwt.enqueue(owner,saved,{version:3,patches:[{id}]});
    }
    res.set('Cache-Control','no-store').json(receipt);
  }));
  router.get('/attempts', route(async(req,res) => {
    const all = await store.list(req.labUser);
    const entries = [];
    for (const a of all) {
      let current = a.responseClock!==true && a.status==='active' && a.deadline!=null && Date.now()>=a.deadline ? await store.update(req.labUser,a.id, value => saveSstPracticeFeedback(reconcile(value))) : a;
      current=await releaseIfDue(req.labUser,current);
      const summary = summaryFor(current,reviewedResults(current));
      entries.push({ ...v12View(current), ...releaseWindow(current),...(current.sectionRelease?{sectionRelease:current.sectionRelease}:{}),id:current.id,testId:current.testId,title:current.title,kind:current.kind,module:current.module || 'writing',mode:current.mode || 'exam',...(current.timedPractice===true?{timedPractice:true}:{}),supported:current.mode==='practice',playCount:(current.playback||[]).reduce((n,p)=>n+(p?.plays||0),0),status:current.status,startedAt:current.startedAt,
        index:current.index, completed:current.completed.filter(Boolean).length,questions:current.questions.length,finishedAt:current.finishedAt,
        questionIds:current.questions.map(q=>q.id),
        total:summary.complete ? summary.total : null, maximum:summary.maximum, score90:summary.score90,
        ...(current.kind==='sst' && current.results?.[0]?.sstV14?.version==='1.4' ? {practiceVersion:'1.4'} : {}),
        ...(current.kind==='sst' && current.status==='submitted' ? { assessmentStatus: summary.complete ? 'complete' : sstAssessmentStatus(current) } : {}),
        byType:summary.byType, weighting:summary.weighting || null, integrity:current.integrity || null,...(current.practiceSet?{practiceSet:current.practiceSet}:{}) });
    }
    res.set('Cache-Control','no-store'); res.json(entries);
  }));
  router.post('/attempts', route(async(req,res) => {
    const { id, testId, mode, timedPractice, responseClock } = req.body || {};
    if(timedPractice!==undefined&&typeof timedPractice!=='boolean')throw bad('Invalid timed practice setting.');
    if(responseClock!==undefined&&typeof responseClock!=='boolean')throw bad('Invalid response clock setting.');
    if(mode!=null && !['practice','exam'].includes(mode))throw bad('Invalid practice mode.');
    const config=Object.hasOwn(req.body||{},'practiceSet')?randomPractice.options(req.body.practiceSet):null;
    if(config&&(config.type!=='wfd'||testId||req.body.questions||req.body.questionIds))throw bad('Choose Write From Dictation and a question count.');
    const mock = config?randomPractice.make(config,await store.list(req.labUser)):allMocks.find(m => m.id === testId), individual = config?null:individualQuestions.find(q => q.id === testId);
    if (!mock && !individual) throw bad('Question set not found.',404);
    const q = structuredClone(mock ? mock.questions : [individual]).map(approvedAudio.current);
    if (!mock) delete q[0].timeGroup;
    const a = await store.update(req.labUser, id, existing => {
      if (existing) {if(config&&(!existing.practiceSet||existing.practiceSet.type!==config.type||existing.practiceSet.count!==config.count||existing.practiceSet.setId!==config.setId))throw bad('This attempt belongs to another practice set.',409);return saveSstPracticeFeedback(reconcile(existing));}
      return { id,testId:config?mock.id:testId,...(config?{practiceSet:mock.practiceSet}:{}),title:mock?.title || individual.title,module:mock?.module || (mock ? 'writing' : 'listening'),kind:mock ? 'mock' : individual.type,questions:q,index:0,
        mode:mock ? 'exam' : mode || 'exam',
        ...(mock && !config && (mock.module||'writing')==='writing' && process.env.IPT_WRITING_V12!=='0' &&
          ['swt','essay','sst','wfd'].every(type=>q.some(item=>item.type===type)) ? {writingV12Enabled:true,writingVersion:process.env.IPT_WRITING_V13==='0'?'1.2':'1.3',...(!examiner?{writingV12Fallback:true}:{})} : {}),
        ...(!mock&&mode==='practice'&&timedPractice===true?{timedPractice:true}:{}),
        ...(!mock&&responseClock===true?{responseClock:true}:{}),
        status:mock ? 'active' : 'ready',startedAt:Date.now(),deadline:mock ? Date.now()+q[0].minutes*60000 : null,
        answers:q.map(()=>''),notes:'',revisions:q.map(()=>0),completed:q.map(()=>null),results:q.map(()=>null),playback:q.map(()=>null),
        ...(mock ? {integrity:{protected:true,events:[]}} : {}) };
    });
    const visible=await releaseIfDue(req.labUser,a);
    assessSubmitted(req.labUser,visible);
    res.json(present(visible));
  }));
  router.get('/attempts/:id', route(async(req,res) => {
    if (req.query.feedback === '1') {
      const saved = await releaseIfDue(req.labUser,await store.get(req.labUser,req.params.id));
      if (!saved || saved.kind === 'mock' || saved.status !== 'submitted') throw bad('Submitted practice response not found.',404);
      // The saved answer is sealed. A feedback poll can wake missing work
      // after a worker restart without waiting for a provider or a Retry click.
      assessSubmitted(req.labUser, saved);
      return res.set('Cache-Control','no-store').json(present(saved));
    }
    if (req.query.assessment === '1') {
      const saved = await releaseIfDue(req.labUser,await store.get(req.labUser,req.params.id));
      if (!saved || saved.kind !== 'sst' || saved.status !== 'submitted') throw bad('Submitted SST attempt not found.',404);
      assessSubmitted(req.labUser, saved);
      return res.set('Cache-Control','no-store').json(present(saved));
    }
    const a = await store.update(req.labUser,req.params.id,value => { if (!value) throw bad('Attempt not found.',404); return saveSstPracticeFeedback(reconcile(value)); });
    const visible=await releaseIfDue(req.labUser,a);
    if (visible.kind !== 'sst') assessSubmitted(req.labUser, visible);
    res.set('Cache-Control','no-store').json(present(visible));
  }));
  router.post('/attempts/:id/pause', route(async(req,res) => {
    const a=await store.update(req.labUser,req.params.id,value=>{
      if(!value)throw bad('Attempt not found.',404);
      reconcile(value,now());
      if(value.kind!=='mock'||value.status!=='active')throw bad('This mock cannot be paused.',409);
      if(value.pause)return value;
      if(!Number.isFinite(value.deadline)||value.deadline<=now())throw bad('This question has finished.',409);
      value.pause={id:require('node:crypto').randomUUID(),remainingMs:value.deadline-now(),index:value.index,at:now()};
      value.deadline=null;return value;
    });res.json(present(a));
  }));
  router.post('/attempts/:id/resume', route(async(req,res) => {
    const a=await store.update(req.labUser,req.params.id,value=>{
      if(!value)throw bad('Attempt not found.',404);
      if(typeof req.body?.pauseId!=='string'||!req.body.pauseId)throw bad('Select the saved pause before continuing.',409);
      if(!value.pause){if(value.lastResumedPause===req.body?.pauseId)return value;throw bad('This mock is not paused.',409);}
      if(value.kind!=='mock'||value.status!=='active'||value.pause.id!==req.body?.pauseId||value.pause.index!==value.index)throw bad('This pause is no longer current.',409);
      value.deadline=now()+value.pause.remainingMs;value.lastResumedPause=value.pause.id;delete value.pause;return value;
    });res.json(present(a));
  }));
  router.post('/attempts/:id/begin', route(async(req,res) => {
    const a = await store.update(req.labUser,req.params.id,value => {
      if (!value) throw bad('Attempt not found.',404);
      if(value.status === 'ready') {
        const responseClock=value.kind!=='mock'&&value.responseClock===true;
        value.status='active';value.startedAt=responseClock?now():Date.now();
        value.deadline=value.mode==='practice'&&value.kind!=='mock'&&!responseClock&&value.timedPractice!==true?null:value.startedAt+value.questions[0].minutes*60000;
      }
      return saveSstPracticeFeedback(reconcile(value));
    });
    const visible=await releaseIfDue(req.labUser,a);
    assessSubmitted(req.labUser,visible);
    res.json(present(visible));
  }));
  router.post('/attempts/:id/integrity', route(async(req,res) => {
    const events=req.body?.events;
    const allowed=new Set(['tab-hidden','window-blur','fullscreen-exit','fullscreen-required','external-paste-blocked','external-drop-blocked']);
    if(!Array.isArray(events) || !events.length || events.length>20 || events.some(event=>!event || typeof event.id!=='string' || !/^[a-zA-Z0-9-]{1,128}$/.test(event.id) || !allowed.has(event.reason) || !Number.isSafeInteger(event.at) || event.at<0)) throw bad('Invalid interruption record.');
    const a=await store.update(req.labUser,req.params.id,value=>{
      if(!value) throw bad('Attempt not found.',404);
      if(value.kind!=='mock') throw bad('Protected mock required.',409);
      const stored=value.integrity?.events || [], ids=new Set(stored.map(event=>event.id));
      for(const event of events) if(!ids.has(event.id) && stored.length<200) {
        stored.push({id:event.id,reason:event.reason,at:event.at,receivedAt:Date.now(),questionIndex:value.index}); ids.add(event.id);
      }
      value.integrity={protected:true,events:stored}; return value;
    });
    res.set('Cache-Control','no-store'); res.json(a.integrity);
  }));
  router.post('/attempts/:id/answer', route(async(req,res) => {
    const { index,text,revision,next,notes,playback } = req.body || {};
    if (!Number.isInteger(index) || typeof text !== 'string' || text.length>20000 || !Number.isSafeInteger(revision) || revision<1 || (notes != null && (typeof notes !== 'string' || notes.length>10000))) throw bad('Invalid answer.');
    if (playback != null && (!Number.isFinite(playback.position) || playback.position < 0 || playback.position > 600 || typeof playback.finished !== 'boolean' || (playback.plays!=null && (!Number.isSafeInteger(playback.plays)||playback.plays<0||playback.plays>10000)))) throw bad('Invalid playback position.');
    const a = await store.update(req.labUser,req.params.id,value => {
      if(!value) throw bad('Attempt not found.',404);
      reconcile(value);
      // A repeated Next request returns the new state without skipping another item.
      const savingHiwPrompt=value.kind==='hiw'&&value.responseClock===true&&value.status==='ready'&&next===false;
      if((value.status!=='active'&&!savingHiwPrompt) || value.pause || index!==value.index) return saveSstPracticeFeedback(value);
      if(revision <= value.revisions[index]) return value;
      value.answers[index]=text; value.revisions[index]=revision;
      if(typeof notes === 'string') value.notes=notes;
      if (playback && (['sst','wfd'].includes(value.questions[index].type) || listeningScoring.TYPES.has(value.questions[index].type))) {
        value.playback ||= value.questions.map(()=>null);
        const old = value.playback[index];
        // Earlier browser-speech failures could save a finished flag at zero seconds.
        // A recording that never played must remain available to the student.
        value.playback[index] = {...(playback.plays!=null||old?.plays!=null?{plays:Math.max(old?.plays||0,playback.plays||0)}:{}),position:Math.max(old?.position || 0, playback.position),
          finished:(!!old?.finished && old.position > 0) || (playback.finished && playback.position > 0)};
      }
      if(next === true) {
        const responseClock=value.kind!=='mock'&&value.responseClock===true;
        const submittedAt=responseClock?now():Date.now();
        const expired=responseClock&&submittedAt>=value.deadline;
        advance(value,expired?value.deadline:submittedAt,expired?'Time expired':'Submitted');
        if(expired && value.status==='submitted')value.assessmentStartedAt=submittedAt;
      }
      return saveSstPracticeFeedback(value);
    });
    const visible=await releaseIfDue(req.labUser,a);
    assessSubmitted(req.labUser,visible);
    res.json(present(visible));
  }));
  router.post('/attempts/:id/score/:index', route(async(req,res) => {
    const a = await releaseIfDue(req.labUser,await store.update(req.labUser,req.params.id,value => { if(!value) throw bad('Attempt not found.',404); return saveSstPracticeFeedback(reconcile(value)); }));
    const index=Number(req.params.index);
    if(a.status !== 'submitted') throw bad('Finish the attempt before viewing scores.',409);
    if(!Number.isInteger(index) || !a.questions[index]) throw bad('Question not found.',404);
    if(a.sectionRelease?.skipped.includes(index))return res.json({excluded:true,total:null,maximum:null});
    if(a.results[index] && (a.results[index].sstCoveragePending || !retryableResult(a.results[index],a.questions[index],a))) return res.json(coached(a,index,reviewedResults(a)[index]));
    if (a.kind === 'sst') {
      // Older clients assign any successful response directly to the result card.
      // Keep its feedback fields and leave the overall mark absent.
      const practiceFeedback = sstPracticeFeedback(a);
      const { form } = practiceFeedback;
      const assessmentStatus = sstAssessmentStatus(a);
      return res.json({
        assessmentStatus, practiceFeedback, total:null, maximum:report.maximumFor(a.questions[index]),
        scores:{ form:form.score }, maxima:{ form:form.maximum },
        feedback:{ form:form.reasons.join(' ') || (assessmentStatus==='unavailable'
          ? 'Form check complete. The AI score is unavailable.'
          : 'Form check complete. The AI score is being prepared automatically.') },
        improvements:practiceFeedback.transcriptIdeas
      });
    }
    const result=await assess(req.labUser,a,index);
    if(persistent(a)&&retryableResult(result,a.questions[index],a))throw bad('Assessment is continuing in the background.',503);
    res.json(coached(a,index,result));
  }));
  // Draft checks are voluntary, private and never published to practice history.
  const draftsInFlight=new Set();
  router.post('/attempts/:id/rewrite/:index',
    rateLimit({windowMs:600000,max:8,keyGenerator:req=>req.labUser,standardHeaders:true,legacyHeaders:false}),
    route(async(req,res)=>{
      if(process.env.IPT_WRITING_COACH!=='1')throw bad('Draft checks are disabled.',404);
      const uid=req.labUser;
      if(draftsInFlight.has(uid))throw bad('A draft check is already running.',409);
      draftsInFlight.add(uid);
      try {
        const a=await store.get(uid,req.params.id);
        const graders=a?.kind==='mock' && mockGraders ? {...mockGraders,callModel} : {callModel,swtGrader,essayGrader};
        const submitted=a?.status==='submitted' ? {...a,results:reviewedResults(a)} : null;
        const draft=await require('./writing-rewrite').reviewDraft(submitted,Number(req.params.index),req.body?.draft,graders);
        res.set('Cache-Control','no-store').json(draft);
      } finally { draftsInFlight.delete(uid); }
    }));
  router.post('/attempts/:id/overall-feedback', route(async(req,res) => {
    const a = await store.get(req.labUser,req.params.id);
    if (!a) throw bad('Attempt not found.',404);
    if (!overall.eligible(a)) throw bad('Finish a writing mock before requesting overall feedback.',409);
    if (!overallGrader) throw bad('Overall writing feedback is not configured.',503);
    const feedback = await reviewer.ensure(req.labUser,a,{retry:true});
    res.set('Cache-Control','no-store'); res.json(feedback || {status:'processing'});
  }));
  app.use('/api/writing-lab', router);
  let recoveryTimer, recoveryTask, stopped=false, cursor='';
  function recover(){
    if(stopped)return Promise.resolve();if(recoveryTask)return recoveryTask;
    recoveryTask=(async()=>{
      const pageSize=20;
      const rows=await store.scanForScoring(cursor,pageSize,{since:now()-14*86400000});
      cursor=rows.length===pageSize?rows.at(-1).data.id:'';
      for(const row of rows){if(stopped)break;try{let a=row.data;
        if(a.responseClock!==true&&a.status==='active'&&a.deadline!=null&&now()>=a.deadline)a=await store.update(row.username,a.id,value=>reconcile(value,now()));
        if(a.kind==='sst'&&!a.practiceFeedback)a=await store.update(row.username,a.id,saveSstPracticeFeedback);
        if(stopped)break;
        a=await releaseIfDue(row.username,a);
        if(closed(a,now()))continue;
        const repair=require('./writing-v13-recovery');
        if(examiner && process.env.IPT_WRITING_V12!=='0' && !a.verificationRecovery &&
           repair.matches(row.username,a.id) && !v12Jobs.has(a.id) &&
           a.questions.every((q,i)=>a.results[i]&&!retryableResult(a.results[i],q,a))){
          const job=repair.run({store,uid:row.username,id:a.id,examiner,now,project:present})
            .then(outcome=>console.info('[writing-recovery-r1]',outcome))
            .catch(()=>console.warn('[writing-recovery-r1] storage or projection held'))
            .finally(()=>v12Jobs.delete(a.id));
          v12Jobs.set(a.id,job);
        }
        assessSubmitted(row.username,a);
      }catch{console.warn('[writing-lab] Saved mock recovery will be checked again.');}}
    })().finally(()=>{recoveryTask=null;});return recoveryTask;
  }
  const waitForJobs=async()=>{await Promise.allSettled([...pending.values()]);await Promise.allSettled([...v12Jobs.values()]);await reviewer.wait();};
  return { store, recover, waitForJobs, beginDrain, enqueueReadingMockSwt:readingMockSwt.enqueue, async start(){if(recoveryTimer)return;stopped=false;
    // Freeze claims immediately, before HTTP shutdown waits for other engines.
    process.once('SIGTERM',beginDrain);
    process.once('SIGINT',beginDrain);
    recoveryTimer=setInterval(()=>recover().catch(()=>console.warn('[writing-lab] Background recovery will resume.')),15000);recoveryTimer.unref?.();await recover().catch(()=>console.warn('[writing-lab] Background recovery will resume.'));}, async stop(){beginDrain();await recoveryTask?.catch(()=>{});await waitForJobs();} };
}
module.exports = { installWritingLab, advance, reconcile, present, predictionMocks, individualQuestions };
