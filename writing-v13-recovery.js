'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {summarize}=require('./public/writing-lab-report');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const target='6920a0898b204959a7a738464a75572845c2a8fdeb26c83e5df05a7047011e71';
const paper='1329f2e3695a398e1847807d6d4afedff802005e387d44252f2eb3a710b3cb47';
const fingerprint=a=>digest([a.id,a.testId,a.finishedAt,a.writingVersion,a.questions,a.answers,a.results]);
function matches(uid,id){
  return createHash('sha256').update(uid+':'+id).digest('hex')===target;
}
function eligible(a,now){
  return a?.status==='submitted' && a.kind==='mock' && a.module==='writing' && !a.practiceSet &&
    a.testId==='writing-prediction-mock-05' && a.title==='Writing Prediction Mock 05' &&
    Number.isFinite(a.finishedAt) && Math.floor(a.finishedAt/60000)===Date.parse('2026-12-17T05:36:00Z')/60000 &&
    a.writingVersion==='1.3' && a.writingV12Enabled===true && !a.writingV12 &&
    (a.writingV12Fallback===true || a.writingV12Claim?.expiresAt<=now) &&
    (!a.writingV12Claim || a.writingV12Claim.expiresAt<=now) &&
    a.questions?.length===7 && digest(a.questions.map(q=>[q.type,q.title,q.text]))===paper &&
    a.answers?.length===7 && a.results?.length===7 &&
    a.questions.every((q,i)=>typeof a.answers[i]==='string' && a.results[i] &&
      !a.results[i].error && !a.results[i].hold && !a.results[i].sstCoveragePending) &&
    summarize(a.questions,a.results,a).complete;
}
// Only the background scanner supplies the authenticated storage owner.
// Keep the original fallback in place until a complete replacement is durable.
async function run({store,uid,id,examiner,now=Date.now,project}){
  if(!matches(uid,id))return 'held';
  const token=randomUUID();
  const claimed=await store.update(uid,id,a=>{
    if(a?.id!==id || a.verificationRecovery || !eligible(a,now()))return a;
    return {...a,verificationRecovery:{token,state:'claimed',hash:fingerprint(a),startedAt:now(),
      previousClaim:a.writingV12Claim,previousFallback:a.writingV12Fallback}};
  });
  const op=claimed?.verificationRecovery;
  if(op?.token!==token)return 'held';
  const input=structuredClone(claimed);
  delete input.writingV12Fallback;
  input.writingV12Claim={token,expiresAt:op.startedAt+600000};
  let result;
  try { result=await examiner(input); } catch { result=null; }
  const valid=result?.version==='1.3' && Number.isInteger(result.score90) &&
    result.score90>=10 && result.score90<=90 && Array.isArray(result.items) && result.items.length===7 &&
    claimed.questions.every((_,i)=>result.items[i]?.index===i && Number.isFinite(result.items[i].quality90)
      && result.items[i].quality90>=0 && result.items[i].quality90<=90);
  await store.update(uid,id,a=>{
    if(a?.verificationRecovery?.token!==token || a.verificationRecovery.state!=='claimed')return a;
    const ok=valid && now()<input.writingV12Claim.expiresAt && eligible(a,now()) && fingerprint(a)===op.hash;
    const next={...a,verificationRecovery:{...op,state:ok?'verified':'held',finishedAt:now()}};
    if(ok){
      delete next.writingV12Fallback;
      delete next.writingV12Claim;
      next.writingV12={version:'1.3',score90:result.score90,items:result.items.map(({index,quality90})=>({index,quality90}))};
    }
    return next;
  });
  const saved=await store.get(uid,id);
  if(saved?.verificationRecovery?.token!==token || saved.verificationRecovery.state!=='verified' ||
     fingerprint(saved)!==op.hash || !valid)return 'held';
  const report=project(saved).report;
  return report.complete && report.writingV12 && report.score90===result.score90 &&
    report.byType.length===4 && report.byType.every(g=>Number.isFinite(g.score90))?'published':'held';
}
module.exports={matches,run};
