'use strict';
const {randomUUID}=require('node:crypto'),{hash}=require('./scoring-jobs'),{DELAYS,MAX_BACKGROUND_RECOVERY_ROUNDS,retryState}=require('./mock-recovery-policy');
const input=(a,i)=>hash({question:a.questions[i],answer:a.answers[i],completed:a.completed[i]});
const persistent = a => a.kind==='mock' || a.kind==='reading-swt';
const leaseMs = (a,index) => ({essay:660000,swt:960000,sst:600000}[a.questions[index]?.type] ?? 180000);
const ESSAY_BUDGET_VERSION = '2026-12-07.2';
const ESSAY_COVERAGE_RETRY_VERSION = '2026-12-07.1';
// Only the approved pre-rollout question may replace a legacy lost lease.
const legacyAttempt = 'a4dc02daadaf83fa545e75ef31c2dde47796d13c93185be83f957d32565c7b01';
function canReplaceLease(a,index,at) {
  const old=a.assessmentRecovery?.[index];
  return !!old && a.kind==='mock' && a.status==='submitted' && !!a.completed[index]
    && a.results[index]==null && !!old.lease && Number.isFinite(old.expiresAt) && old.expiresAt<=at
    && (old.status==='calling' || (old.status==='held' && old.uncertain===true && old.code==='uncertain_provider_outcome'))
    && !old.replacedLease && old.attempts<MAX_BACKGROUND_RECOVERY_ROUNDS
    && (old.replaceOnExpiry===true || (index===1 && a.questions[index]?.type==='swt' && hash(a.id)===legacyAttempt))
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
function createRecovery({store,now=Date.now,isConfirmed}) {
  async function claim(uid,id,index){
    const lease=randomUUID();let receipt;
    await store.update(uid,id,a=>{
      receipt=undefined;
      if(!a||!a.completed[index])throw unavailable();
      if(isConfirmed(a,index))return a;
      a.assessmentRecovery||={};const prior=a.assessmentRecovery[index],fingerprint=input(a,index);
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
      else if(a.kind==='mock' && !prior?.replacedLease && ['swt','sst','essay'].includes(a.questions[index]?.type))
        receipt.replaceOnExpiry=true;
      if (a.questions[index]?.type === 'essay') {
        receipt.essayBudgetVersion = ESSAY_BUDGET_VERSION;
        receipt.essayCoverageRetryVersion = ESSAY_COVERAGE_RETRY_VERSION;
      }
      a.assessmentRecovery[index]={...receipt,status:'calling',startedAt:now(),expiresAt:now()+leaseMs(a,index)};return a;
    });
    return receipt;
  }
  async function save(uid,id,index,receipt,result){
    return store.update(uid,id,a=>{
      const state=a?.assessmentRecovery?.[index];
      if(state?.lease!==receipt.lease||input(a,index)!==receipt.fingerprint)throw unavailable();
      if(!isConfirmed(a,index))a.results[index]=result;
      a.assessmentRecovery[index]=isConfirmed(a,index)?{...receipt,status:'complete',completedAt:now()}:{...receipt,...assessmentRetry(a,{code:'validation'},receipt.attempts,now(),receipt)};
      return a;
    });
  }
  async function fail(uid,id,index,receipt,error){
    if(!receipt)return;
    // An essay budget can expire after a paid request has been dispatched.
    const interrupted=['UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_ABORTED',
      'ECONNRESET','ETIMEDOUT','ABORT_ERR','ESSAY_ASSESSMENT_TIMEOUT','SWT_TIMEOUT'].includes(error?.cause?.code || error?.code);
    const failure=interrupted ? {code:error.code || error.cause?.code,uncertain:true} : error;
    await store.update(uid,id,a=>{
      if(a?.assessmentRecovery?.[index]?.lease===receipt.lease&&input(a,index)===receipt.fingerprint&&!isConfirmed(a,index))a.assessmentRecovery[index]={...receipt,...assessmentRetry(a,failure,receipt.attempts,now(),receipt)};
      return a;
    });
  }
  return{claim,save,fail};
}
module.exports={canReplaceLease,createRecovery,input,persistent,canRearmEssay,ESSAY_BUDGET_VERSION};
