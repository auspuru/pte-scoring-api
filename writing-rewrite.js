'use strict';
const report=require('./public/writing-lab-report');
const scoring=require('./writing-lab-scoring');
const {cardsFor}=require('./writing-coach-cards');
const policy=require('./public/essay-scoring');
const reject=(message,status=409)=>{throw Object.assign(Error(message),{status});};

// Evaluate a draft against the saved question. Never accept a prompt, answer key,
// model selection or student identity from the request body.
async function reviewDraft(a,index,draft,graders){
  const q=a?.questions?.[index], original=a?.results?.[index];
  if(a?.status!=='submitted' || !Number.isInteger(index) || index<0 || !q?.text ||
    !['wfd','sst','essay','swt'].includes(q.type) || (a.kind==='mock'?a.module!=='writing':a.kind!==q.type) ||
    typeof a.answers?.[index]!=='string' || !original || report.needsReview(original,q) || original.sstCoveragePending || original.error || original.hold)
    reject('A final Writing result is required.');
  if(typeof draft!=='string'||!draft.trim()||draft.length>(q.type==='essay'?6000:1500))
    reject('Enter a revision within the task length limits.',400);
  const text=draft.trim();
  if(text===a.answers[index].trim())reject('Make a change before checking your revision.',400);
  let result;
  try {
    if(q.type==='wfd')result=scoring.gradeDictation(q,text);
    else if(q.type==='sst'){
      const call=a.kind==='sst' ? (prompt,options)=>graders.callModel(prompt,{...options,sstPractice:true}) : graders.callModel;
      result=await scoring.grade(q,text,call,{propagateProviderErrors:true,durableSst:true});
    }
    else if(q.type==='swt' && graders.swtGrader)
      result=await scoring.gradeUnifiedSwt(q,text,graders.swtGrader,{durableSwt:true});
    else if(q.type==='essay' && graders.essayGrader){
      const grade=await graders.essayGrader.grade(q.text,text,'9',{feedbackV3:true,includeSample:false,singleReview:true});
      result={...grade,total:grade.scores.total,maximum:policy.MAXIMUM,maxima:policy.MAXIMA,
        gated:!!grade.scoreGate && grade.scoreGate.status!=='valid',reasons:[grade.scoreGate?.reason]};
    } else result=await scoring.grade(q,text,graders.callModel,{propagateProviderErrors:true});
  } catch { reject('The revision could not be checked. Your first result is unchanged.',503); }
  if(!result || report.needsReview(result,q) || result.sstCoveragePending || result.ai_feedback_degraded)
    reject('The revision is still unverified. Your first result is unchanged.',503);
  const changes=[];
  for(const trait of Object.keys(result.maxima||{})){
    const from=original.scores?.[trait], to=result.scores?.[trait];
    if(Number.isFinite(from)&&Number.isFinite(to)&&from!==to)changes.push({trait,from,to});
  }
  return {before:original.total,after:result.total,maximum:result.maximum,changes,cards:cardsFor(q,text,result)};
}
module.exports={reviewDraft};
