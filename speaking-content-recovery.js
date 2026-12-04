'use strict';
const crypto=require('node:crypto'),bank=require('./content/speaking-bank'),scoring=require('./speaking-scoring');
const rtsContent=require('./situation-content-policy-developed');
const {QUICK_RECOVERY_VERSION,contentVersionFor}=require('./speaking-fluency');
const {LUNA_MODEL}=require('./mock-content-provider');
const confirmed=r=>Number.isFinite(r?.total)&&r.scoringMode!=='local'&&r.contentStatus!=='unavailable'&&!r.score_provisional&&!r.needs_semantic_review;
const usesSavedRecordingReview=a=>{
 const policy=a.fluencyPolicy||a.assessmentProfile?.fluencyPolicy;
 return policy===QUICK_RECOVERY_VERSION||!!contentVersionFor(policy);
};
const deliveryKeys=['pronunciation','fluency','deliveryVersion','deliveryEvidence','deliveryStatus','deliveryAssessment','deliveryProvider','deliveryModel','deliveryObservation','deliveryComparisons','deliveryRubricVersion','deliveryCalibration','deliveryFailureTraits','deliveryComparisonHistory','deliveryRequestedModel'];
async function recoverLatest(options){
 if(options.kind==='full-mock-writing')return require('./full-mock/writing-reassessment').run(options);
 if(options.kind==='full-mock')return require('./full-mock/content-reassessment').run({...options,callModel:options.mockCallModel||options.callModel});
 if(options.scope==='recent')return recoverRecent({...options,scope:undefined});
 const {username,operation,attemptId,kind,questionTypes,practiceStore,mockStore,callModel,transcribe,logger=console,now=Date.now}=options;
 if(!require('./speaking-access').allowed(username)||!operation||operation.length>120)throw Error('Invalid content repair scope.');
 const reassess=options.reassess===true;
 if(reassess&&(!['mahabir1','sukhpal'].includes(username)||kind!=='mock'||!Number.isFinite(options.startedBefore)||!Array.isArray(questionTypes)||questionTypes.some(type=>!['di','rl','sgd','rts'].includes(type))))throw Error('Invalid reassessment scope.');
 const lists=await Promise.all([practiceStore.list(username),mockStore.list(username)]);
 const completed=lists.flat().find(a=>a.contentRecovery?.operation===operation);
 if(completed){logger.info('[speaking-content-recovery]',JSON.stringify({operation,attemptId:completed.id,status:'already-run'}));return completed.contentRecovery;}
 const choices=lists.flatMap((rows,kind)=>rows.filter(a=>a.status==='submitted'&&(!reassess||a.startedAt<=options.startedBefore)).map(a=>({kind,id:a.id,startedAt:a.startedAt}))).sort((a,b)=>b.startedAt-a.startedAt);
 if(!choices.length){logger.info('[speaking-content-recovery]',JSON.stringify({operation,status:'no-submitted-attempt'}));return;}
 const chosen=attemptId?choices.find(a=>a.id===attemptId&&(!kind||(a.kind===0?'practice':'mock')===kind)):choices.find(a=>!kind||(a.kind===0?'practice':'mock')===kind);
 if(!chosen)throw Error('The requested submitted attempt was not found.');
 const store=chosen.kind===0?practiceStore:mockStore,claim=crypto.randomUUID();let claimed=false;
 let saved=await store.update(username,chosen.id,a=>{claimed=false;
  if(usesSavedRecordingReview(a))
   throw Error('Use the saved recording review to recover this Speaking score.');
  if(a.contentRecovery?.operation===operation)return a;claimed=true;a.contentRecovery={operation,claim,status:'processing',startedAt:now()};return a;});
 if(!claimed){logger.info('[speaking-content-recovery]',JSON.stringify({operation,attemptId:chosen.id,status:'already-run'}));return saved.contentRecovery;}
 const report={operation,attemptId:chosen.id,kind:chosen.kind===0?'practice':'mock',startedAt:chosen.startedAt,reviewed:0,recovered:0,unavailable:0,scores:[],existing:[],issues:[]};
 logger.info('[speaking-content-recovery]',JSON.stringify({...report,status:'started'}));
 try{
  const practiceQuestion=chosen.kind===0?bank.questions.find(q=>q.id===saved.questionId):null;
  const entries=chosen.kind===0
    ? [{index:null,q:(saved.questionSnapshot||practiceQuestion)?.type==='rts'?require('./speaking-lab').attemptQuestion(saved):practiceQuestion,r:saved,result:saved.result}]
    : saved.questions.flatMap((q,index)=>q.type==='intro'?[]:[{
        index,q:rtsContent.forSavedQuestion(q,saved.assessmentProfile?.rtsContentPolicyVersion),
        r:saved.responses[index]||{},result:saved.responses[index]?.content
      }]);
  for(const {index,q,r,result} of entries){
   if(questionTypes&&!questionTypes.includes(q?.type))continue;
   if(chosen.kind===1&&!r.recording){
    if(r.skipped===true&&!r.transcript?.trim()&&q){
     if(confirmed(result)){report.existing.push({index,questionId:q.id,total:result.total,maximum:result.maximum});continue;}
     report.reviewed++;let written=false;
     const maximum=q.type==='rs'?3:q.type==='ra'?scoring.tokens(q.text).length:6;
     await store.update(username,chosen.id,a=>{written=false;const target=a.responses[index];
      if(a.contentRecovery?.claim!==claim||!target||target.recording||target.skipped!==true||confirmed(target.content))return a;
      target.content={total:0,maximum,scoringMode:'unanswered',contentStatus:'assessed',assessment:'Saved unanswered question',
       ...(q.type==='rts'?{contentPolicyVersion:q.rtsContentPolicyVersion}:{}),
       overview:'No response was recorded for this question. It is included as unanswered with zero content credit.',strengths:[],improvements:['Record a response when reattempting this mock.'],zeroEvidence:'saved-skipped-response'};
      written=true;return a;});
     if(written){report.recovered++;report.scores.push({index,questionId:q.id,total:0,maximum,unanswered:true});}else report.unavailable++;
    }else{report.reviewed++;report.unavailable++;report.issues.push({index,type:q?.type,issue:'missing_recording'});}
    continue;
   }
   if(confirmed(result)&&!reassess){report.existing.push({index,questionId:q?.id,total:result.total,maximum:result.maximum});continue;}report.reviewed++;
   if(!q){report.unavailable++;continue;}
   try{
   let text=r.transcript||'';if(!text.trim()&&r.recording&&transcribe)text=await transcribe(r.recording);
   if(!text.trim()){report.unavailable++;report.issues.push({index,type:q.type,issue:'missing_transcript'});continue;}
   const assessed=await scoring.grade(q,text,chosen.kind===1&&options.mockCallModel?options.mockCallModel:callModel,{academyDescribeImage:chosen.kind===1});if(!confirmed(assessed)){report.unavailable++;report.issues.push({index,type:q.type,issue:String(assessed.fallbackReason||'').includes('contradicts')?'score_conflict':assessed.contentReviewIssue||'review_unavailable',diagnostic:assessed.contentReviewDiagnostic});continue;}
   let written=false;
   await store.update(username,chosen.id,a=>{
    written=false;if(a.contentRecovery?.claim!==claim)return a;
    const target=index===null?a:a.responses[index];if(!target||(target.transcript||'')!==(r.transcript||'')||target.recording?.hash!==r.recording?.hash)return a;
    const previous=index===null?target.result:target.content;if(reassess?JSON.stringify(previous)!==JSON.stringify(result):confirmed(previous))return a;
    target.contentScoreHistory=[...(target.contentScoreHistory||[]),{operation,at:now(),previous:previous||null}].slice(-3);
    if(index===null){const delivery=Object.fromEntries(deliveryKeys.filter(k=>Object.hasOwn(previous||{},k)).map(k=>[k,previous[k]]));target.result={...assessed,...delivery};if(!target.transcript){target.transcription=text;target.revision=(target.revision||0)+1;}}
    else{target.content=reassess?{...assessed,scoringProvider:'openai',scoringModel:LUNA_MODEL,reassessmentOperation:operation}:assessed;target.transcriptionStatus='assessed';}
    target.transcript=text;written=true;return a;
   });
   if(written){report.recovered++;report.scores.push({index,questionId:q.id,total:assessed.total,maximum:assessed.maximum});}else report.unavailable++;
   }catch(error){report.unavailable++;report.issues.push({index,type:q.type,issue:'assessment_unavailable',code:String(error.code||error.name||'error').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,60)});}
  }
  report.status=report.unavailable?'needs-review':'complete';
 }catch(e){report.status='interrupted';report.failure=String(e.code||e.name||'error').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,60);}
 await store.update(username,chosen.id,a=>{if(a.contentRecovery?.claim===claim)a.contentRecovery={...a.contentRecovery,...report,finishedAt:now()};return a;});
 logger.info('[speaking-content-recovery]',JSON.stringify(report));return report;
}
// Bounded recovery of a fixed historical window. Each attempt has its own
// operation marker, so restarts cannot regrade it or consume more provider calls.
async function recoverRecent(options){
 const {username,operation,questionTypes,startedAfter,startedBefore,limit=20,practiceStore,mockStore,logger=console}=options;
 if(!require('./speaking-access').allowed(username)||!operation||operation.length>65
   ||!Array.isArray(questionTypes)||!questionTypes.length||questionTypes.some(type=>!['di','rl','sgd','rts'].includes(type))
   ||!Number.isFinite(startedAfter)||!Number.isFinite(startedBefore)||startedBefore<startedAfter
   ||!Number.isInteger(limit)||limit<1||limit>50)throw Error('Invalid historical content repair scope.');
 const lists=await Promise.all([practiceStore.list(username),mockStore.list(username)]);
 const selected=lists.flatMap((rows,i)=>rows.filter(a=>a.status==='submitted'&&!usesSavedRecordingReview(a)&&a.startedAt>=startedAfter&&a.startedAt<=startedBefore
   &&(i===1||questionTypes.includes(bank.questions.find(q=>q.id===a.questionId)?.type)))
   .map(a=>({id:a.id,kind:i===0?'practice':'mock',startedAt:a.startedAt}))).sort((a,b)=>b.startedAt-a.startedAt);
 const report={operation,username,questionTypes,candidates:selected.length,inspected:0,reviewed:0,recovered:0,unavailable:0};
 for(const candidate of selected.slice(0,limit)){
   const result=await recoverLatest({...options,attemptId:candidate.id,kind:candidate.kind,operation:operation+':'+candidate.id});
   report.inspected++;for(const key of ['reviewed','recovered','unavailable'])report[key]+=result?.[key]||0;
 }
 report.status=selected.length>limit?'limited':report.unavailable?'needs-review':'complete';
 logger.info('[speaking-content-recovery-batch]',JSON.stringify(report));return report;
}
module.exports={recoverLatest,recoverRecent,confirmed};
