'use strict';

const { randomUUID } = require('node:crypto');
const { digest } = require('./paper');
const { aggregate, inputHash, nativeValid } = require('./aggregation');
const { validExclusion, evidenceHash } = require('./exclusions');
const { maxima, VERSION: adapterVersion } = require('./adapters');

const VERSION = 'full-mock-independent-recovery-v1';
const HISTORICAL_SETTLE_MS = 10 * 60 * 1000;
const LEASE_MS = 15 * 60 * 1000;
const HEARTBEAT_MS = 20 * 1000;
const FINAL = new Set(['published','partial','held']);
const ACTIVE_DELIVERY = new Set(['queued','running','paused']);
const unavailable = {
  sgd: { stage:'content', reason:'content-unavailable' },
  essay: { stage:'writing', reason:'writing-unavailable' }
};
const timeoutCodes = new Set(['provider','ESSAY_ASSESSMENT_TIMEOUT','ESSAY_CANCELLED','TimeoutError','AbortError','23','20',
  'ETIMEDOUT','ECONNRESET','ABORT_ERR','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_ABORTED']);
const stageOrder = [['writing','writing'], ['delivery','delivery'], ['contextualFluency','delivery'], ['content','content'], ['transcription','transcription']];
const interruptedStages = new Set(['failed','partial','running']);
const itemStatuses = new Set(['queued','assessing','approval-expired','recording-unavailable','assessment-unavailable','outcome-unconfirmed','verified','published']);
const returnedFailures = new Set(['400','401','403','404','408','409','413','422','429','500','502','503','504',
  'AZURE_RECOGNITION','ESSAY_PROVIDER_HTTP','ESSAY_TRUNCATED','ESSAY_OUTPUT_FORMAT','MOCK_CONTENT_HTTP','MOCK_CONTENT_TRUNCATED',
  'MOCK_CONTENT_OUTPUT','MOCK_CONTENT_REFUSAL','invalid_response','unverified_review','unintelligible_audio',
  'assessment_fields','assessment_evidence','scoring_evidence','feedback_contract','relevance_score','relevance_candidate',
  'relevance_quote','scoring_quote','coverage_quote','phrase_quote','feedback_quote','revision_quote']);
const localFailures = new Set(['ESSAY_PROVIDER_CONFIG','ESSAY_PROVIDER_UNAVAILABLE','ESSAY_PROVIDER_SCHEMA','MOCK_CONTENT_UNAVAILABLE','MOCK_CONTENT_SCHEMA','quiet_audio']);
const safeFailures = new Set([...timeoutCodes,...returnedFailures,...localFailures,'ESSAY_CALL_BUDGET','provider_http','validation',
  'billing_hard_limit_reached','insufficient_quota','invalid_api_key']);
const safeCode = value => typeof value==='string'||typeof value==='number'
  ? (safeFailures.has(String(value))?String(value):null) : null;

function approvedPlan(config) {
  if (!config) return null;
  const plan = typeof config === 'string' ? JSON.parse(config) : config;
  const prefix = plan?.paper+'/';
  if (!plan || typeof plan.owner !== 'string' || !/^[a-z0-9._@-]{1,80}$/.test(plan.owner) ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(plan.attempt) ||
      !/^[a-z0-9-]{12,100}$/.test(plan.operation) || !/^full-mock-\d+$/.test(plan.paper) ||
      !Number.isSafeInteger(plan.paperVersion) || plan.paperVersion < 1 || !Number.isSafeInteger(plan.expiresAt) ||
      !Array.isArray(plan.questions) || plan.questions.length !== 2 || new Set(plan.questions).size !== 2 ||
      !plan.questions.every(id => typeof id === 'string' && id.startsWith(prefix) && /^[a-z0-9-]{1,60}$/.test(id.slice(prefix.length))))
    throw Error('Invalid independent Full Mock recovery approval.');
  return plan;
}

function confirmedHash(state) {
  return digest(Object.fromEntries(Object.entries(state.assessment.items).filter(([,job])=>job.status==='assessed')));
}

function beforeTargets(record, state, plan, at) {
  const { paper } = record, assessment = state.assessment;
  if (paper.id !== plan.paper || paper.version !== plan.paperVersion || state.id !== plan.attempt ||
      state.status !== 'submitted' || assessment?.status !== 'complete' || state.instructorReview ||
      assessment.lease?.expiresAt > at || digest(paper) !== state.paperHash ||
      Object.values(state.deliveryReassessments||{}).some(entry=>ACTIVE_DELIVERY.has(entry.status))) return null;
  const report = aggregate(paper,state);
  if (!report.ready || report.assessedCount !== paper.questions.length-plan.questions.length ||
      report.excludedCount !== plan.questions.length) return null;
  const targets = [];
  for (const id of plan.questions) {
    const index = paper.questions.findIndex(row=>row.id===id), candidate = paper.questions[index];
    const type = candidate?.question.type, rule = Object.hasOwn(unavailable,type) ? unavailable[type] : null;
    const response = state.responses[index+1], job = assessment.items[id], exclusion = assessment.exclusions?.[id];
    const stage = job?.stages?.[rule?.stage];
    if (!rule || !response?.sealed || !validExclusion(state,candidate,response,job) ||
        exclusion.reason !== 'assessment-unavailable' || job.status !== 'failed' ||
        (job.result?.reason || job.reason) !== rule.reason || stage?.status !== 'failed' ||
        job.inputHash !== inputHash(response) || exclusion.inputHash !== job.inputHash || job.snapshotHash !== assessment.snapshotHash ||
        at - Math.max(job.assessedAt || 0,exclusion.at) < HISTORICAL_SETTLE_MS ||
        Object.entries(job.stages).some(([name,receipt])=>name!==rule.stage&&(!receipt || receipt.status==='running' || receipt.uncertain || receipt.recoveryBlocked))) return null;
    if (type === 'sgd' && (stage.failureCode !== 'provider' || stage.uncertain || stage.recoveryBlocked || job.uncertain || job.recoveryBlocked)) return null;
    if (type === 'essay' && (!(stage.uncertain || job.uncertain) || !timeoutCodes.has(String(stage.failureCode ?? 'provider')) ||
        typeof response.answer?.[0] !== 'string' || !response.answer[0].trim())) return null;
    targets.push([id,{index,type,status:'queued',inputHash:job.inputHash,priorJob:job,priorExclusion:exclusion}]);
  }
  return new Set(targets.map(([,target])=>target.type)).size===2 ? Object.fromEntries(targets) : null;
}

function lastInterruptedStage(stages) {
  for (const [key,stage] of stageOrder) {
    const receipt = stages?.[key];
    if (interruptedStages.has(receipt?.status)) return {stage,receipt};
  }
  return null;
}

function diagnosis(item) {
  const interrupted = lastInterruptedStage(item.stages);
  const thrown = item.failureDiagnostic;
  const stage = interrupted?.stage || stageOrder.find(([key])=>key===thrown?.stage)?.[1] || null;
  const stageStatus = interrupted?.receipt.status || null;
  const failure = safeCode(thrown?.failure) || safeCode(interrupted?.receipt.failureCode);
  const elapsedWithoutReceipt = failure && failure!=='provider' && timeoutCodes.has(failure);
  const confirmedDelivery = stage==='delivery' && Object.values(interrupted?.receipt.traits||{}).some(trait=>Number.isInteger(trait?.score));
  const explicitResponse = returnedFailures.has(failure) || confirmedDelivery;
  const stoppedBeforeAssessment = !interrupted && !thrown && ['queued','approval-expired','recording-unavailable'].includes(item.status);
  const providerReached = explicitResponse ? true : stoppedBeforeAssessment || localFailures.has(failure) ? false : null;
  const certainty = elapsedWithoutReceipt || failure==='provider' || thrown?.uncertain ||
      (!thrown && (interrupted?.receipt.uncertain || stageStatus==='running')) ||
      item.status==='outcome-unconfirmed' && providerReached===null
    ? 'unconfirmed' : providerReached!==null || failure==='validation' ? 'confirmed' : 'unknown';
  return {stage,stageStatus,failure,certainty,providerReached};
}

function exceptionDiagnostic(error,item) {
  const {code,uncertain} = require('../mock-recovery-policy').failure(error??{});
  const nested = safeCode(error?.cause?.code), typed = safeCode(code);
  const failure = nested&&nested!=='provider'&&timeoutCodes.has(nested)?nested:
    (typed==='provider'?safeCode(error?.name)||typed:typed||safeCode(error?.name));
  const stage = lastInterruptedStage(item.stages)?.stage || stageOrder.find(([name])=>name===error?.stage)?.[1] || null;
  return {stage,failure,uncertain:uncertain||!!failure&&failure!=='provider'&&timeoutCodes.has(failure)};
}

function projection(state) {
  const operation = state.assessment?.independentRecovery;
  if (operation?.version !== VERSION) return null;
  const status = FINAL.has(operation.status)||operation.status==='running'?operation.status:'unknown';
  return {status,items:Object.fromEntries(Object.entries(operation.items||{}).flatMap(([id,item])=>{
    if (!/^full-mock-\d+\/[a-z0-9-]{1,60}$/.test(id)||!item||!Object.hasOwn(unavailable,item.type)) return [];
    const number = Number.isInteger(item.index)&&item.index>=0&&item.index<100 ? item.index+1 : null;
    const receipts=stageOrder.flatMap(([key,stage])=>{
      const receipt=item.stages?.[key];
      if(!receipt||!['running','failed','partial','complete'].includes(receipt.status))return [];
      return [{stage,status:receipt.status,failure:safeCode(receipt.failureCode),uncertain:receipt.uncertain===true}];
    });
    return [[id,{id,number,type:item.type,status:itemStatuses.has(item.status)?item.status:'unknown',...diagnosis(item),receipts}]];
  }))};
}

function createRunner({store,now,assemble,validate,assess,config}) {
  let plan;
  try { plan = approvedPlan(config); }
  catch { console.warn('[full-mock-independent-recovery]',JSON.stringify({code:'invalid-approval'})); }
  let running, settled = false;
  async function process() {
    const at = now(), record = await store.get(plan.owner,plan.attempt);
    if (!record) return;
    const lease = randomUUID();
    let claimed = false;
    const fresh = await store.update(plan.owner,plan.attempt,state=>{
      claimed = false;
      const assessment = state.assessment;
      let operation = assessment?.independentRecovery;
      if (operation) {
        if (FINAL.has(operation.status) || operation.operation !== plan.operation) { settled = true; return state; }
        if (operation.lease?.expiresAt > at || assessment.lease?.expiresAt > at) return state;
        if (operation.evidenceHash !== evidenceHash(state)) {
          operation.status = 'held';
          if (assessment.lease?.id === operation.lease?.id) delete assessment.lease;
          delete operation.lease;
          settled = true;
          return state;
        }
        for (const item of Object.values(operation.items)) if (item.status === 'assessing') item.status = 'outcome-unconfirmed';
      } else {
        if (at >= plan.expiresAt) { settled = true; return state; }
        const items = beforeTargets(record,state,plan,at);
        if (!items) return state;
        validate(state);
        operation = assessment.independentRecovery = {version:VERSION,operation:plan.operation,status:'running',
          evidenceHash:evidenceHash(state),confirmedHash:confirmedHash(state),snapshotHash:assessment.snapshotHash,items,startedAt:at};
      }
      operation.lease = {id:lease,expiresAt:at+LEASE_MS};
      assessment.lease = {...operation.lease};
      claimed = true;
      return state;
    });
    if (!claimed) return;

    const adapter = validate(fresh), operation = fresh.assessment.independentRecovery;
    async function save(update, {finish=false}={}) {
      return store.update(plan.owner,plan.attempt,state=>{
        const saved = state.assessment?.independentRecovery;
        if (saved?.lease?.id !== lease || state.assessment.lease?.id !== lease || saved.lease.expiresAt <= now())
          throw Error('Independent recovery lease expired.');
        if (saved.snapshotHash !== state.assessment.snapshotHash || saved.evidenceHash !== evidenceHash(state))
          throw Error('Independent recovery evidence changed.');
        validate(state);
        update(saved,state);
        if (!finish) {
          saved.lease.expiresAt = now()+LEASE_MS;
          state.assessment.lease.expiresAt = saved.lease.expiresAt;
        }
        return state;
      });
    }
    let renewal;
    const heartbeat = setInterval(()=>{
      if(!renewal)renewal=save(()=>{}).catch(()=>{}).finally(()=>{renewal=null;});
    },HEARTBEAT_MS);
    heartbeat.unref?.();
    try {
      for (const [id,item] of Object.entries(operation.items)) {
        if (item.status !== 'queued') continue;
        if (now() >= plan.expiresAt) { await save(saved=>{saved.items[id].status='approval-expired';}); continue; }
        await save(saved=>{saved.items[id].status='assessing';});
        const {question} = record.paper.questions[item.index], response = fresh.responses[item.index+1];
        let recording;
        if (item.type === 'sgd') {
          const audio = await assemble(plan.owner,plan.attempt,question,response,{getChunk:store.getChunk}).catch(()=>null);
          if (audio?.status !== 'ready') { await save(saved=>{saved.items[id].status='recording-unavailable';}); continue; }
          recording = audio.recording;
        }
        if (now() >= plan.expiresAt) { await save(saved=>{saved.items[id].status='approval-expired';}); continue; }
        const prior = Object.fromEntries(Object.entries(item.priorJob.stages).filter(([,stage])=>stage.status==='complete'));
        let value;
        try {
          value = await assess(adapter,fresh,question,response,{
            recording,previous:prior,run:fresh.assessment.run+1,requireCompleteResult:true,
            independentRecoveryId:digest([plan.owner,plan.attempt,plan.operation,id]),
            describeImagePolicy:fresh.assessment.snapshot.configuration.speakingContent.describeImagePolicy,
            deliveryPolicy:fresh.assessment.snapshot.configuration.delivery.version,
            checkpoint:stages=>save(saved=>{saved.items[id].stages=stages;})
          });
        } catch (error) {
          await save(saved=>{
            const target=saved.items[id];
            target.failureDiagnostic=exceptionDiagnostic(error,target);
            target.status='outcome-unconfirmed';
          });
          continue;
        }
        const expected = fresh.assessment.snapshot.nativeMaxima?.[id] || maxima(question);
        await save(saved=>{
          const target = saved.items[id];
          if (value?.status !== 'assessed' || value.version !== adapterVersion || !nativeValid(value,expected)) {
            if (value?.stages && typeof value.stages==='object' && !Array.isArray(value.stages))
              target.stages={...target.stages,...structuredClone(value.stages)};
            target.status = 'assessment-unavailable';
            return;
          }
          const {stages = prior,...result} = value;
          target.replacement = {status:'assessed',inputHash:item.inputHash,snapshotHash:saved.snapshotHash,result,stages,assessedAt:now()};
          target.status = 'verified';
        });
      }
      await save((saved,state)=>{
        const recoveryItems = Object.entries(saved.items), verified = recoveryItems.filter(([,item])=>item.status==='verified');
        if (confirmedHash(state) !== saved.confirmedHash) throw Error('The previously verified marks have changed.');
        const before = aggregate(record.paper,state);
        for (const [id,item] of verified) {
          state.assessment.items[id] = item.replacement;
          delete state.assessment.exclusions[id];
          item.status = 'published';
          delete item.stages;
          delete item.replacement;
        }
        const after = aggregate(record.paper,state);
        if (!after.ready || after.assessedCount !== before.assessedCount+verified.length ||
            after.excludedCount !== before.excludedCount-verified.length ||
            verified.some(([id])=>!after.items.some(row=>row.id===id&&row.status==='assessed')))
          throw Error('The recovered report did not pass verification.');
        saved.status = verified.length===recoveryItems.length ? 'published' : verified.length ? 'partial' : 'held';
        saved.finishedAt = now();
        delete saved.lease;
        delete state.assessment.lease;
      },{finish:true});
      settled = true;
    } finally {
      clearInterval(heartbeat);
      await renewal;
    }
  }
  function wake() {
    if (!plan || settled || running) return;
    running = process().catch(error=>console.warn('[full-mock-independent-recovery]',JSON.stringify({code:error.status||'unavailable'})))
      .finally(()=>{running=null;});
  }
  return {wake,drain:async()=>{await running;}};
}

module.exports = { VERSION, createRunner, projection };
