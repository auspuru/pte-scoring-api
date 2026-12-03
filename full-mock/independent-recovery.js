'use strict';

const { randomUUID } = require('node:crypto');
const { digest } = require('./paper');
const { aggregate, availableMarks, COMPLETION_POLICY, inputHash, nativeValid, partialValid } = require('./aggregation');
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
const itemStatuses = new Set(['queued','assessing','approval-expired','recording-unavailable','assessment-unavailable','outcome-unconfirmed','billing-blocked','verified','published']);
const returnedFailures = new Set(['400','401','402','403','404','408','409','413','422','429','500','502','503','504',
  'AZURE_RECOGNITION','ESSAY_PROVIDER_HTTP','ESSAY_TRUNCATED','ESSAY_OUTPUT_FORMAT','MOCK_CONTENT_HTTP','MOCK_CONTENT_TRUNCATED',
  'MOCK_CONTENT_OUTPUT','MOCK_CONTENT_REFUSAL','invalid_response','unverified_review','unintelligible_audio',
  'assessment_fields','assessment_evidence','scoring_evidence','feedback_contract','relevance_score','relevance_candidate',
  'relevance_quote','scoring_quote','coverage_quote','phrase_quote','feedback_quote','revision_quote']);
const localFailures = new Set(['ESSAY_PROVIDER_CONFIG','ESSAY_PROVIDER_UNAVAILABLE','ESSAY_PROVIDER_SCHEMA','MOCK_CONTENT_UNAVAILABLE','MOCK_CONTENT_SCHEMA','quiet_audio']);
const safeFailures = new Set([...timeoutCodes,...returnedFailures,...localFailures,'ESSAY_CALL_BUDGET','provider_http','validation',
  'billing_hard_limit_reached','insufficient_quota','invalid_api_key']);
const safeCode = value => typeof value==='string'||typeof value==='number'
  ? (safeFailures.has(String(value))?String(value):null) : null;
const billingCodes = new Set(['insufficient_quota','billing_hard_limit_reached']);
const providerCodes = new Set([...billingCodes,'rate_limit_exceeded','invalid_api_key','model_not_found']);
const safeProviderCode = value => providerCodes.has(value)?value:null;
const operationId = value => typeof value==='string'&&/^[a-z0-9-]{12,100}$/.test(value);
const deliveryKeys = ['pronunciation','fluency'];
const deliveryNames = {pronunciation:'Pronunciation',fluency:'Oral Fluency'};

function approvedPlan(config) {
  if (!config) return null;
  const plan = typeof config === 'string' ? JSON.parse(config) : config;
  const prefix = plan?.paper+'/';
  if (!plan || typeof plan.owner !== 'string' || !/^[a-z0-9._@-]{1,80}$/.test(plan.owner) ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(plan.attempt) ||
      !operationId(plan.operation) || !/^full-mock-\d+$/.test(plan.paper) ||
      (plan.continuationOf!==undefined&&(!operationId(plan.continuationOf)||plan.continuationOf===plan.operation)) ||
      (plan.reconcileVerifiedPartial!==undefined&&typeof plan.reconcileVerifiedPartial!=='boolean') ||
      (plan.reconcileVerifiedPartial===true&&!plan.continuationOf) ||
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

function sameQuestions(operation,questionIds,{sameOrder=false}={}) {
  if (Object.keys(operation.items||{}).length!==questionIds.length||!questionIds.every(id=>Object.hasOwn(operation.items,id)))return false;
  return !sameOrder||!Array.isArray(operation.questionIds)||
    operation.questionIds.length===questionIds.length&&operation.questionIds.every((id,index)=>id===questionIds[index]);
}

function beforeContinuation(record,state,plan,operation,at) {
  const assessment=state.assessment;
  if (operation.version!==VERSION||operation.status!=='held'||operation.operation!==plan.continuationOf||
      operation.continuationOf||Object.keys(assessment.independentRecoveryHistory||{}).length||
      !Number.isFinite(operation.finishedAt)||operation.finishedAt>at||operation.lease?.expiresAt>at||
      operation.snapshotHash!==assessment.snapshotHash||operation.evidenceHash!==evidenceHash(state)||
      operation.confirmedHash!==confirmedHash(state)||!sameQuestions(operation,plan.questions)) return null;
  const targets=beforeTargets(record,state,plan,at);
  if (!targets)return null;
  return plan.questions.every(id=>{
    const previous=operation.items[id],target=targets[id],stageName=unavailable[target.type].stage;
    const receipt=previous.stages?.[stageName];
    return previous.type===target.type&&previous.index===target.index&&previous.inputHash===target.inputHash&&
      previous.status==='assessment-unavailable'&&previous.priorJob&&previous.priorExclusion&&digest(previous.priorJob)===digest(target.priorJob)&&
      digest(previous.priorExclusion)===digest(target.priorExclusion)&&receipt?.status==='failed'&&
      String(receipt.failureCode)==='429'&&receipt.uncertain===false&&receipt.providerDispatched!==false&&
      !billingCodes.has(receipt.providerCode)&&Object.values(previous.stages).every(stage=>stage&&stage.status!=='running'&&!stage.uncertain&&!stage.recoveryBlocked);
  })?targets:null;
}

function sharedBillingRejection(snapshot,item) {
  const configuration=snapshot.configuration;
  const version=snapshot.scoringSources.files['speaking-pearson-content.js']?.version;
  const audioOpenAi=typeof version==='string'&&require('../speaking-pearson-content').singleReviewVersion(version)===version;
  if (configuration.essay?.provider!=='openai'||!audioOpenAi&&configuration.speakingContent?.provider!=='openai')return null;
  const stage=item?.stages?.[unavailable[item?.type]?.stage];
  return stage?.status==='failed'&&stage.uncertain===false&&stage.providerDispatched!==false&&
    ['402','403','429'].includes(String(stage.failureCode))&&billingCodes.has(stage.providerCode)?stage.providerCode:null;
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
  const providerCode = safeProviderCode(thrown?.providerCode) || safeProviderCode(interrupted?.receipt.providerCode) || safeProviderCode(item.billingHold);
  const elapsedWithoutReceipt = failure && failure!=='provider' && timeoutCodes.has(failure);
  const confirmedDelivery = stage==='delivery' && Object.values(interrupted?.receipt.traits||{}).some(trait=>Number.isInteger(trait?.score));
  const explicitResponse = returnedFailures.has(failure) || confirmedDelivery;
  const stoppedBeforeAssessment = !interrupted && !thrown && ['queued','approval-expired','recording-unavailable','billing-blocked'].includes(item.status);
  const providerReached = explicitResponse ? true : stoppedBeforeAssessment || localFailures.has(failure) ? false : null;
  const certainty = elapsedWithoutReceipt || failure==='provider' || thrown?.uncertain ||
      (!thrown && (interrupted?.receipt.uncertain || stageStatus==='running')) ||
      item.status==='outcome-unconfirmed' && providerReached===null
    ? 'unconfirmed' : providerReached!==null || failure==='validation' ? 'confirmed' : 'unknown';
  return {stage,stageStatus,failure,certainty,providerReached,...(providerCode?{providerCode}:{})};
}

function exceptionDiagnostic(error,item) {
  const {code,uncertain} = require('../mock-recovery-policy').failure(error??{});
  const nested = safeCode(error?.cause?.code), typed = safeCode(code);
  const failure = nested&&nested!=='provider'&&timeoutCodes.has(nested)?nested:
    (typed==='provider'?safeCode(error?.name)||typed:typed||safeCode(error?.name));
  const stage = lastInterruptedStage(item.stages)?.stage || stageOrder.find(([name])=>name===error?.stage)?.[1] || null;
  return {stage,failure,providerCode:safeProviderCode(error?.providerCode),uncertain:uncertain||!!failure&&failure!=='provider'&&timeoutCodes.has(failure)};
}

function beforeReconciliation(paper,state,plan,at) {
  const assessment=state.assessment, operation=assessment?.independentRecovery;
  if (paper.id!==plan.paper||paper.version!==plan.paperVersion||state.id!==plan.attempt||state.status!=='submitted'||
      assessment?.status!=='complete'||state.instructorReview||!availableMarks(state)||digest(paper)!==state.paperHash||
      assessment.lease?.expiresAt>at||operation?.lease?.expiresAt>at||
      Object.values(state.deliveryReassessments||{}).some(entry=>ACTIVE_DELIVERY.has(entry.status))) return null;
  if (operation?.version!==VERSION||operation.status!=='partial'||operation.operation!==plan.operation||
      operation.continuationOf!==plan.continuationOf||operation.snapshotHash!==assessment.snapshotHash||
      !Number.isFinite(operation.finishedAt)||operation.finishedAt>at||!sameQuestions(operation,plan.questions,{sameOrder:true})) return null;
  const historic=assessment.independentRecoveryHistory?.[plan.continuationOf];
  if (historic?.version!==VERSION||historic.operation!==plan.continuationOf||historic.status!=='held'||
      historic.snapshotHash!==operation.snapshotHash||historic.evidenceHash!==operation.evidenceHash||
      historic.confirmedHash!==operation.confirmedHash||!sameQuestions(historic,plan.questions)) return null;

  const targets = plan.questions.map(id=>{
    const index=paper.questions.findIndex(row=>row.id===id), candidate=paper.questions[index];
    const item=operation.items[id], response=state.responses[index+1];
    if (!candidate||candidate.question.type!==item.type||index!==item.index||!response?.sealed||
        item.inputHash!==inputHash(response)||item.priorJob?.inputHash!==item.inputHash||
        item.priorJob.snapshotHash!==operation.snapshotHash||item.priorExclusion?.inputHash!==item.inputHash||
        item.priorExclusion.snapshotHash!==operation.snapshotHash||!historic.items[id].priorJob||!historic.items[id].priorExclusion||
        digest(item.priorJob)!==digest(historic.items[id].priorJob)||
        digest(item.priorExclusion)!==digest(historic.items[id].priorExclusion)) return null;
    return {id,item,candidate,response};
  });
  if (targets.some(target=>!target)) return null;
  const sgd=targets.find(target=>target.item.type==='sgd'), essay=targets.find(target=>target.item.type==='essay');
  if (sgd?.item.status!=='assessment-unavailable'||essay?.item.status!=='published'||
      !assessment.items[sgd.id]||!assessment.exclusions?.[sgd.id]||Object.hasOwn(assessment.exclusions,essay.id)||
      digest(assessment.items[sgd.id])!==digest(sgd.item.priorJob)||
      digest(assessment.exclusions[sgd.id])!==digest(sgd.item.priorExclusion)||
      !validExclusion(state,sgd.candidate,sgd.response,assessment.items[sgd.id])) return null;
  const essayJob=assessment.items[essay.id], snapshot=assessment.snapshot;
  const version=snapshot.scoringSources?.files?.['full-mock/adapters.js']?.version;
  if (version!==adapterVersion||essayJob?.inputHash!==essay.item.inputHash||essayJob.snapshotHash!==operation.snapshotHash||
      essayJob.status!=='assessed'||essayJob.result?.version!==version||
      !nativeValid(essayJob.result,snapshot.nativeMaxima?.[essay.id]||maxima(essay.candidate.question))) return null;

  // Reconstruct the pre-continuation evidence with only the verified Essay restored
  // to its archived state. The current Essay result remains intact when publishing SGD.
  const original={...state,assessment:{...assessment,items:{...assessment.items,[essay.id]:essay.item.priorJob},
    exclusions:{...assessment.exclusions,[essay.id]:essay.item.priorExclusion}}};
  if (operation.evidenceHash!==evidenceHash(original)||operation.confirmedHash!==confirmedHash(original)) return null;
  const report=aggregate(paper,state);
  if (!report.ready||report.assessedCount!==64||report.excludedCount!==1||
      !report.items.some(row=>row.id===sgd.id&&row.status==='excluded')) return null;
  return {sgd,version,report,operationHash:digest(operation),currentEvidence:evidenceHash(state)};
}

function savedPartialResult(assessment,{sgd,version},recording) {
  const pearson=require('../speaking-pearson-content');
  const contentVersion=assessment.snapshot.scoringSources.files['speaking-pearson-content.js']?.version;
  const expected=assessment.snapshot.nativeMaxima?.[sgd.id]||maxima(sgd.candidate.question);
  const stages=sgd.item.stages, delivery=stages?.delivery, content=stages?.content?.value;
  if (typeof contentVersion!=='string'||pearson.singleReviewVersion(contentVersion)!==contentVersion||
      !/^[a-f0-9]{64}$/.test(recording?.hash)||!pearson.confirmed(content,recording,{singleReview:contentVersion})||
      delivery?.status!=='partial'||delivery.uncertain!==false||delivery.failureCode||delivery.recoveryBlocked||
      delivery.audioQuality==='insufficient-speech'||
      !delivery.traits||Object.keys(delivery.traits).length!==1||
      Object.entries(stages).some(([key,stage])=>key!=='delivery'&&(stage?.status!=='complete'||stage.uncertain||stage.recoveryBlocked))) return null;
  const [trait]=Object.keys(delivery.traits), score=delivery.traits[trait]?.score;
  if (!deliveryKeys.includes(trait)||!Number.isFinite(score)||score<0||score>expected[trait]) return null;
  const unavailableTraits=deliveryKeys.filter(key=>key!==trait);
  const scores={content:content.total,pronunciation:null,fluency:null,[trait]:score};
  const result={status:'assessed',version,scores,maxima:expected,total:content.total+score,maximum:expected.content+expected[trait],
    unavailableTraits,partialDelivery:COMPLETION_POLICY,nativeVersion:content.version,recordingHash:recording.hash};
  return partialValid(result,expected,stages,'sgd')?result:null;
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
      const providerCode=safeProviderCode(receipt.providerCode);
      return [{stage,status:receipt.status,failure:safeCode(receipt.failureCode),uncertain:receipt.uncertain===true,
        ...(providerCode?{providerCode}:{})}];
    });
    const savedTraits=item.reconciliation?.unavailableTraits;
    const unavailableTraits=Array.isArray(savedTraits)?deliveryKeys.filter(key=>savedTraits.includes(key)):[];
    return [[id,{id,number,type:item.type,status:itemStatuses.has(item.status)?item.status:'unknown',...diagnosis(item),receipts,
      ...(unavailableTraits.length?{unavailableTraits,unavailableNames:unavailableTraits.map(key=>deliveryNames[key])}:{})}]];
  }))};
}

function createRunner({store,now,assemble,validate,assess,config}) {
  let plan;
  try { plan = approvedPlan(config); }
  catch { console.warn('[full-mock-independent-recovery]',JSON.stringify({code:'invalid-approval'})); }
  let running, settled = false;
  async function reconcile(record) {
    const at=now(), diagnostic=code=>console.warn('[full-mock-independent-recovery]',JSON.stringify({code}));
    if (at>=plan.expiresAt) return diagnostic('receipt-approval-expired');
    const {paper,state}=record, operation=state.assessment?.independentRecovery;
    if (operation?.operation===plan.operation&&operation.status==='published') return;
    const before=beforeReconciliation(paper,state,plan,at);
    if (!before) return diagnostic('receipt-evidence-mismatch');
    try { validate(state); } catch { return diagnostic('receipt-snapshot-unavailable'); }
    const {sgd}=before, {id}=sgd;
    let audio;
    try { audio=await assemble(plan.owner,plan.attempt,sgd.candidate.question,sgd.response,{getChunk:store.getChunk}); }
    catch { return diagnostic('receipt-recording-unavailable'); }
    if (audio?.status!=='ready') return diagnostic('receipt-recording-unavailable');
    const result=savedPartialResult(state.assessment,before,audio.recording);
    if (!result) return diagnostic('receipt-partial-unverified');
    let code;
    await store.update(plan.owner,plan.attempt,current=>{
      const updatedAt=now(), currentOperation=current.assessment?.independentRecovery;
      code=null;
      if (currentOperation?.operation===plan.operation&&currentOperation.status==='published') return current;
      if (updatedAt>=plan.expiresAt) { code='receipt-approval-expired';return current; }
      const match=beforeReconciliation(paper,current,plan,updatedAt);
      if (!match||match.operationHash!==before.operationHash||match.currentEvidence!==before.currentEvidence) {
        code='receipt-evidence-changed';return current;
      }
      try { validate(current); } catch { code='receipt-snapshot-unavailable';return current; }
      const updated=structuredClone(current), assessment=updated.assessment, saved=assessment.independentRecovery;
      const item=saved.items[id];
      assessment.items[id]={status:'assessed', inputHash:item.inputHash, snapshotHash:saved.snapshotHash, result,
        stages:item.stages, assessedAt:updatedAt};
      delete assessment.exclusions[id];
      item.status='published';
      item.reconciliation={method:'saved-receipts',at:updatedAt,resultHash:digest(result),
        unavailableTraits:result.unavailableTraits};
      saved.status='published';
      saved.reconciledAt=updatedAt;

      const after=aggregate(paper,updated);
      if (!after.ready||after.assessedCount!==65||after.excludedCount!==0||
          after.partialCount!==match.report.partialCount+1||
          !after.items.some(row=>row.id===id&&row.status==='assessed'&&row.unavailableTraits?.length===1)||
          digest(after.items.filter(row=>row.id!==id))!==digest(match.report.items.filter(row=>row.id!==id))) {
        code='receipt-report-unverified';return current;
      }
      return updated;
    });
    if (code) diagnostic(code);
  }
  async function process() {
    const at = now(), record = await store.get(plan.owner,plan.attempt);
    if (!record) return;
    if (plan.reconcileVerifiedPartial===true) {
      await reconcile(record);
      settled=true;
      return;
    }
    const lease = randomUUID();
    let claimed = false;
    const fresh = await store.update(plan.owner,plan.attempt,state=>{
      claimed = false;
      const assessment = state.assessment;
      let operation = assessment?.independentRecovery;
      const continuing=operation&&operation.operation!==plan.operation&&operation.operation===plan.continuationOf;
      if (operation&&!continuing) {
        if (FINAL.has(operation.status)||operation.operation!==plan.operation||operation.continuationOf!==plan.continuationOf||
            !sameQuestions(operation,plan.questions,{sameOrder:true})) { settled=true;return state; }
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
        if (at>=plan.expiresAt||plan.continuationOf&&!continuing) { settled=true;return state; }
        const items=continuing?beforeContinuation(record,state,plan,operation,at):beforeTargets(record,state,plan,at);
        if (!items) { if(continuing)settled=true;return state; }
        validate(state);
        if(continuing)assessment.independentRecoveryHistory={[operation.operation]:operation};
        operation = assessment.independentRecovery = {version:VERSION,operation:plan.operation,status:'running',
          ...(continuing?{continuationOf:plan.continuationOf}:{}),questionIds:[...plan.questions],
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
      for (const id of plan.questions) {
        const item=operation.items[id];
        if (item.status !== 'queued') continue;
        let picked=false;
        await save(saved=>{
          picked=false;
          const target=saved.items[id],first=plan.questions[0];
          if(target.status!=='queued')return;
          const billing=id!==first&&sharedBillingRejection(fresh.assessment.snapshot,saved.items[first]);
          if(billing){target.status='billing-blocked';target.billingHold=billing;return;}
          if(now()>=plan.expiresAt){target.status='approval-expired';return;}
          target.status='assessing';picked=true;
        });
        if(!picked)continue;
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
