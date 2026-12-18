'use strict';
const {randomUUID}=require('node:crypto'),{hash}=require('./scoring-jobs'),{DELAYS,MAX_BACKGROUND_RECOVERY_ROUNDS,retryState}=require('./mock-recovery-policy');
const input=(a,i)=>hash({question:a.questions[i],answer:a.answers[i],completed:a.completed[i]});
const persistent = a => a.kind==='mock' || a.kind==='reading-swt';
const SECTION_WINDOW=15*60000, QUESTION_WINDOW=10*60000, PRACTICE_WINDOW=60000;
function deadline(a) {
  if (a?.kind==='reading-swt') return Number.isFinite(a.readingDeadlineAt) ? a.readingDeadlineAt :
    Number.isFinite(a.finishedAt) ? a.finishedAt+SECTION_WINDOW : Infinity;
  if (a?.status!=='submitted' || !Number.isFinite(a.finishedAt)) return Infinity;
  const sealed=Number.isFinite(a.assessmentStartedAt)?a.assessmentStartedAt:a.finishedAt;
  if (a.kind==='mock' && !a.practiceSet) return sealed+SECTION_WINDOW;
  return a.kind==='sst' ? sealed+PRACTICE_WINDOW : Infinity;
}
// Freeze only submitted, unfinished sessions. Compute the score with the same
// native report used for a filtered paper. A verified zero stays in the pool.
function releaseDue(a,at) {
  if (!a || a.sectionRelease || a.sstClosedAt || at<deadline(a)) return false;
  if (a.kind==='sst') return !a.results[0] || a.results[0].score_provisional || a.results[0].needs_semantic_review || a.results[0].sstCoveragePending;
  if (a.kind!=='mock'||a.writingV12||a.verificationRecovery||
      (a.instructorReview && a.instructorReview.status!=='published')||
      (a.sstReassessment && a.sstReassessment.status!=='complete')) return false;
  const report=require('./public/writing-lab-report');
  return a.questions.some((q,i)=>!a.results[i]||report.needsReview(a.results[i],q)) ||
    (a.writingV12Enabled===true && a.module==='writing' && (!a.writingV12Fallback || a.writingVersion==='1.3'));
}
function settle(a,at) {
  if (!releaseDue(a,at)) return a;
  if (a.kind==='sst') {
    a.sstClosedAt=deadline(a);
    return a;
  }
  const report=require('./public/writing-lab-report');
  const questions=[],results=[],skipped=[];
  a.questions.forEach((question,index)=>{
    const result=a.results[index];
    if (!result || report.needsReview(result,question)) {skipped.push(index);return;}
    questions.push(question);
    results.push(result);
  });
  const summary=report.summarize(questions,results,a);
  a.sectionRelease={version:1,at:deadline(a),skipped,assessedCount:questions.length,questionCount:a.questions.length,report:summary};
  return a;
}
function closed(a,at) {
  return !!(a?.sectionRelease || a?.sstClosedAt) || at>=deadline(a);
}
async function boundedAssessment(a,now,operation) {
  const remaining=deadline(a)-now();
  const duration=Math.min(a.kind==='sst'?PRACTICE_WINDOW:QUESTION_WINDOW,remaining);
  const timedOut=()=>Object.assign(Error('Assessment time limit reached.'),{code:'assessment_deadline',uncertain:true});
  if (duration<=0) throw timedOut();
  let timer;
  try {
    return await Promise.race([new Promise((_,reject)=>{timer=setTimeout(()=>reject(timedOut()),duration);}),operation(duration)]);
  } finally {clearTimeout(timer);}
}
const supportsReplacement = (a,index) => persistent(a) && (['swt','sst','essay','wfd'].includes(a.questions[index]?.type)
  || require('./listening-scoring').TYPES.has(a.questions[index]?.type));
const leaseMs = (a,index) => ({essay:660000,swt:960000,sst:600000}[a.questions[index]?.type] ?? 180000);
const ESSAY_BUDGET_VERSION = '2026-12-07.2';
const ESSAY_COVERAGE_RETRY_VERSION = '2026-12-07.1';
// Only the approved pre-rollout question may replace a legacy lost lease.
const legacyAttempt = 'a4dc02daadaf83fa545e75ef31c2dde47796d13c93185be83f957d32565c7b01';
function canReplaceLease(a,index,at) {
  const old=a.assessmentRecovery?.[index];
  return !!old && !old.dispatched && supportsReplacement(a,index) && a.status==='submitted' && !!a.completed[index]
    && (a.results[index]==null || old.reviewHash && old.reviewHash===hash(a.results[index])
      && require('./public/writing-lab-report').needsReview(a.results[index],a.questions[index]))
    && !!old.lease && Number.isFinite(old.expiresAt) && old.expiresAt<=at
    && (old.status==='calling' || (old.status==='held' && old.uncertain===true && old.code==='uncertain_provider_outcome'))
    && !old.replacedLease && old.attempts<MAX_BACKGROUND_RECOVERY_ROUNDS
    && (old.replaceOnExpiry===true || (a.kind==='mock' && index===1 && a.questions[index]?.type==='swt' && hash(a.id)===legacyAttempt))
    && old.fingerprint===input(a,index);
}
function canRearmEssay(a,index) {
  const prior = a.assessmentRecovery?.[index];
  return a.kind === 'mock' && a.status === 'submitted' && a.questions[index]?.type === 'essay'
    && !!a.completed[index] && prior?.uncertain === false && prior.fingerprint === input(a,index)
    && ((prior.status === 'held' && prior.code === 'ESSAY_OPENAI_OUTPUT_LIMIT'
        && prior.essayBudgetVersion !== ESSAY_BUDGET_VERSION)
      || (['retry_wait','held','exhausted'].includes(prior.status) && prior.code === 'feedback_contract'
        && prior.essayBudgetVersion === ESSAY_BUDGET_VERSION && !prior.essayCoverageRetryVersion));
}
function assessmentRetry(a,error,attempts,at,receipt){
  if(receipt.replacedLease) return {...retryState(error,attempts,at),status:'held',nextAt:undefined};
  const state=retryState(error,attempts,at);
  if(!persistent(a)||state.blocked||state.status!=='exhausted')return state;
  if(attempts>=MAX_BACKGROUND_RECOVERY_ROUNDS)return {...state,status:'held'};
  return {...state,status:'retry_wait',nextAt:at+DELAYS.at(-1)};
}
const unavailable=()=>Object.assign(Error('This saved response is awaiting background assessment.'),{status:503,retryable:false});
// Repeat only a fenced persistence operation. The provider has already returned.
// A lost commit acknowledgement can be replayed with the same token safely.
async function persistResult(write) {
  for (const delay of [0,100,500,2000]) {
    if (delay) await new Promise(resolve=>setTimeout(resolve,delay));
    try { return await write(); }
    catch (error) {
      if (delay===2000 || error.retryable===false || error.status<500) throw error;
    }
  }
}
function createRecovery({store,now=Date.now,isConfirmed,enforceDeadline=false}) {
  async function claim(uid,id,index,expectedInput){
    const lease=randomUUID();let receipt;
    await store.update(uid,id,a=>{
      receipt=undefined;
      if(!a||!a.completed[index])throw unavailable();
      if(enforceDeadline && closed(a,now()))return settle(a,now());
      if(isConfirmed(a,index))return a;
      a.assessmentRecovery||={};const prior=a.assessmentRecovery[index],fingerprint=input(a,index);
      if(expectedInput && expectedInput!==fingerprint)throw unavailable();
      const replacing=canReplaceLease(a,index,now());
      if(prior?.fingerprint===fingerprint && !replacing && !canRearmEssay(a,index)){
        if(prior.status==='calling'){
          if(prior.expiresAt<=now())a.assessmentRecovery[index]={...prior,status:'held',uncertain:true,code:'uncertain_provider_outcome'};
          return a;
        }
        if(prior.status==='held'||prior.nextAt>now()||
          prior.status==='exhausted'&&(!persistent(a)||prior.blocked))return a;
        if(persistent(a)&&prior.attempts>=MAX_BACKGROUND_RECOVERY_ROUNDS){
          a.assessmentRecovery[index]={...prior,status:'held'};return a;
        }
      }
      receipt={lease,fingerprint,attempts:prior?.fingerprint===fingerprint?(prior.attempts||0)+1:1};
      if(replacing) receipt.replacedLease=prior.lease;
      else if(supportsReplacement(a,index) && !prior?.replacedLease){
        receipt.replaceOnExpiry=true;
        if(a.results[index]!=null)receipt.reviewHash=hash(a.results[index]);
      }
      if (a.questions[index]?.type === 'essay') {
        receipt.essayBudgetVersion = ESSAY_BUDGET_VERSION;
        receipt.essayCoverageRetryVersion = ESSAY_COVERAGE_RETRY_VERSION;
      }
      a.assessmentRecovery[index]={...receipt,status:'calling',startedAt:now(),expiresAt:now()+leaseMs(a,index)};return a;
    });
    return receipt;
  }
  async function dispatchReading(uid,id,index,receipt){
    await persistResult(()=>store.update(uid,id,a=>{
      if(enforceDeadline && closed(a,now())) throw unavailable();
      const claim=a?.assessmentRecovery?.[index];
      if(claim?.lease!==receipt.lease || a.kind!=='reading-swt' || claim.status!=='calling' ||
         input(a,index)!==receipt.fingerprint || isConfirmed(a,index))throw unavailable();
      claim.dispatched=true;
      claim.replaceOnExpiry=false;
      return a;
    }));
  }
  async function save(uid,id,index,receipt,result){
    return persistResult(()=>store.update(uid,id,a=>{
      if(enforceDeadline && a && closed(a,now()))return settle(a,now());
      const state=a?.assessmentRecovery?.[index];
      if(state?.lease!==receipt.lease||input(a,index)!==receipt.fingerprint)throw unavailable();
      if(isConfirmed(a,index))return a;
      if(state.status==='retry_wait'||state.status==='held'&&state.code==='validation')return a;
      a.results[index]=result;
      a.assessmentRecovery[index]=isConfirmed(a,index)?{...receipt,status:'complete',completedAt:now()}:{...receipt,...assessmentRetry(a,{code:'validation'},receipt.attempts,now(),receipt)};
      return a;
    }));
  }
  async function fail(uid,id,index,receipt,error){
    if(!receipt)return;
    // An essay budget can expire after a paid request has been dispatched.
    const interrupted=['UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_ABORTED',
      'ECONNRESET','ETIMEDOUT','ABORT_ERR','ESSAY_ASSESSMENT_TIMEOUT','SWT_TIMEOUT'].includes(error?.cause?.code || error?.code);
    const failure=interrupted ? {code:error.code || error.cause?.code,uncertain:true} : error;
    await store.update(uid,id,a=>{
      if(enforceDeadline && a && closed(a,now()))return settle(a,now());
      if(a?.assessmentRecovery?.[index]?.lease===receipt.lease&&input(a,index)===receipt.fingerprint&&!isConfirmed(a,index))a.assessmentRecovery[index]={...receipt,...assessmentRetry(a,failure,receipt.attempts,now(),receipt)};
      return a;
    });
  }
  return{claim,dispatchReading,save,fail};
}
module.exports={deadline,releaseDue,settle,closed,boundedAssessment,persistResult,canReplaceLease,createRecovery,input,persistent,canRearmEssay,ESSAY_BUDGET_VERSION};
