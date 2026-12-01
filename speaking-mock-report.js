'use strict';
const scoring=require('./speaking-scoring');
const {confirmed}=require('./speaking-content-recovery');
const manual=require('./speaking-manual-delivery');
const {hash}=require('./scoring-jobs');
const completion=require('./speaking-mock-completion');
const fluency=require('./speaking-fluency');
const pearson=require('./speaking-pearson-content');

const VERSION='speaking-task-weighted-azure-2026-11-11.1';
const INSUFFICIENT_SPEECH_NOTE='This response has too little speech for reliable pronunciation and fluency estimates. Its saved content points count; no delivery points are awarded in this practice result.';
// Pearson's rounded average Speaking contributions total 101, not 100.
// Normalise their relative weights; never silently change RTS from 13 to 12.
const WEIGHTS=Object.freeze({ra:9,rs:16,di:31,rl:13,sgd:19,rts:13});
const LABELS={ra:'Read Aloud',rs:'Repeat Sentence',di:'Describe Image',rl:'Retell Lecture',sgd:'Summarise Group Discussion',rts:'Respond to a Situation'};
const unavailable=value=>['unavailable','unassessed','pending','processing','failed','error','source-limited'].includes(value?.status)
  ||['local','unavailable'].includes(value?.scoringMode)||value?.score_provisional===true||value?.needs_semantic_review===true;
const number=value=>typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
const bounded=(value,maximum)=>Number.isFinite(value)&&value>=0&&value<=maximum;
function contentMaximum(q){return q.type==='ra'?(scoring.tokens(q.text).length||null):q.type==='rs'?3:Object.hasOwn(WEIGHTS,q.type)?6:null;}
function validContent(q,result){
  const maximum=contentMaximum(q);
  return maximum!==null&&confirmed(result)&&!unavailable(result)&&result.maximum===maximum&&Number.isInteger(result.total)&&bounded(result.total,maximum);
}
function validResponseContent(q,response,policy){
  return validContent(q,response?.content)&&(policy!==fluency.QUICK_RECOVERY_VERSION||
    pearson.confirmed(response.content,response.recording)&&typeof response.content.transcript==='string'&&
    (response.transcript===undefined||response.transcript===response.content.transcript));
}
function pearsonPronunciation(response){
  const content=response?.content,trait=content?.pronunciation;
  return pearson.confirmed(content,response?.recording)&&Number.isInteger(trait?.score)&&bounded(trait.score,5)&&
    content.contentReview.pronunciationMarks?.filter(mark=>mark===trait.score).length>=2?trait:null;
}
function validExclusion(value,q,response,index,attemptId){
  return !!(value&&q&&['feedback-unavailable','deadline-unattempted'].includes(value.reason)&&value.authorizedBy==='administrator'
    &&value.attemptId===attemptId&&value.index===index&&value.questionId===q.id
    &&typeof value.operation==='string'&&/^[a-zA-Z0-9:_-]{1,100}$/.test(value.operation)
    &&typeof value.note==='string'&&value.note.trim()&&value.note.length<=500&&Number.isFinite(value.excludedAt)
    &&value.questionHash===hash(q)&&(value.reason==='deadline-unattempted'
      ?response?.deadlineUnattempted===true&&response.reason==='deadline-unattempted'&&!response.recording&&value.responseHash===hash(response)
      :response?.recording?.hash&&value.recordingHash===response.recording.hash));
}
function exclusionFor(a,q,index){
  if(completion.replacement(a,index))return null;
  const value=a.assessmentExclusions?.[index];
  if(value?.reason==='instructor-review-unavailable')return require('./mock-result-review').speakingExclusion(a,q,a.responses?.[index],index,value)?value:null;
  return validExclusion(value,q,a.responses?.[index],index,a.id)&&(value.reason!=='deadline-unattempted'||require('./speaking-mock-submission').validRelease(a))?value:null;
}
function deliveryTraits(response,provider,policy){
  const original=response?.[provider],strict=policy===fluency.QUICK_RECOVERY_VERSION;
  const effective=strict?original:manual.effective(response,provider),values={},missing=[],manualTraits=[];
  for(const name of ['pronunciation','fluency']){
    const trait=effective?.[name],override=trait?.manualOverride===true,score=number(trait?.score);
    const fresh=!original?.recordingHash||original.recordingHash===response?.recording?.hash;
    const vetted=!strict||
      original?.deliveryProvider==='openai-pearson'&&original.recordingHash===response?.recording?.hash&&!!original.recordingHash&&
      (name==='fluency'?trait?.fluencyPolicy===policy:pearsonPronunciation(response)?.score===score);
    const valid=vetted&&Number.isInteger(score)&&bounded(score,5)&&(trait.maximum==null||number(trait.maximum)===5)&&!unavailable(trait)
      &&(override||original?.status==='assessed'&&!unavailable(original)&&fresh&&original.deliveryEvidence?.sufficient!==false);
    values[name]=valid?score:null;
    if(!valid)missing.push(name);else if(override)manualTraits.push(name);
  }
  return {...values,missing,manualTraits};
}
function confirmedInsufficientSpeech(q,response,provider){
  // This is a terminal practice-credit policy, not an invented acoustic grade.
  // Only a successful, recording-matched Azure assessment can establish it.
  const result=response?.[provider],evidence=result?.deliveryEvidence;
  if(provider!=='azure'||result?.status!=='assessed'||unavailable(result)
    ||!response?.recording?.hash||result.recordingHash!==response.recording.hash
    ||response.transcriptionStatus!=='assessed'||!response.transcript?.trim()
    ||evidence?.sufficient!==false||!Number.isFinite(evidence.durationSeconds)||evidence.durationSeconds<=0
    ||!Number.isInteger(evidence.spokenWords)||evidence.spokenWords<1||result.deliveryFailureTraits?.length)return false;
  for(const name of ['pronunciation','fluency'])if(!bounded(result[name]?.raw,100)||unavailable(result[name]))return false;
  const expected=require('./speaking-delivery').deliveryEvidence(q,response.transcript,evidence.durationSeconds,{contentIndependent:true});
  return !expected.sufficient&&expected.spokenWords===evidence.spokenWords;
}
function questionResult(a,q,response,index,provider){
  const cmax=contentMaximum(q),maximum=cmax===null?null:cmax+10;
  const base={index,questionId:q.id,type:q.type,maximum,contentMaximum:cmax,content:null,pronunciation:null,fluency:null,total:null,manualTraits:[]};
  const exclusion=exclusionFor(a,q,index);
  if(exclusion)return {...base,status:'excluded',excluded:true,exclusion:{reason:exclusion.reason,note:exclusion.note},missing:[]};
  if(cmax===null)return {...base,status:'pending',missing:['question-rubric']};
  if(require('./speaking-mock-deadline-score').credited(a,index))return {...base,status:'unanswered',deadlineUnattempted:true,unansweredNote:require('./speaking-mock-deadline-score').NOTE,content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  // A deliberate skip is an unanswered test item, including when an older
  // available-marks report froze it as a missing-recording omission. An active
  // upload receipt still takes precedence: it is missing evidence, not a skip.
  const pendingRecording=[...(a.submission?.pending||[]),...(a.submission?.missing||[]),...(a.submission?.unattempted||[])].includes(index);
  if(!response?.recording&&!response?.transcript?.trim()&&response?.skipped===true&&!pendingRecording)
    return {...base,status:'unanswered',unansweredNote:'This question was skipped. It counts as zero in the mock score.',content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  const available=provider==='azure'&&(completion.active(a)||completion.replacement(a,index));
  const outcome=available&&completion.validOutcome(q,response)?response.assessmentOutcome:null;
  const skipped=available&&a.status==='submitted'&&(!response?.recording||completion.frozenMissing(a,index)&&!completion.replacement(a,index))?'recording-missing':outcome&&outcome.reason!=='available'?outcome.reason:null;
  if(skipped)return {...base,status:'excluded',excluded:true,exclusion:{reason:skipped,note:completion.notes[skipped]},missing:[]};
  // An explicit skip, or an unvisited item when the timer submitted the test,
  // is zero. An unexplained hole in an already visited response stays pending.
  if(!response?.recording&&[...(a.submission?.pending||[]),...(a.submission?.missing||[]),...(a.submission?.unattempted||[])].includes(index))return {...base,status:'pending',missing:['recording']};
  const unanswered=!response?.recording&&!response?.transcript?.trim()
    &&(response?.skipped===true||response==null&&Number.isInteger(a.index)&&index>=a.index);
  if(unanswered)return {...base,status:'unanswered',content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  if(!response?.recording)return {...base,status:'pending',missing:['recording']};
  const policy=a.assessmentProfile?.fluencyPolicy;
  if(!validResponseContent(q,response,policy))return {...base,status:'pending',missing:['content']};
  const content=response.content.total;
  if(content===0)return {...base,status:'content-gated',content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  const traits=deliveryTraits(response,provider,policy);
  if(available&&outcome&&traits.missing.length){
    const present=['pronunciation','fluency'].filter(key=>traits[key]!==null);
    return {...base,...traits,status:'available-marks',content,missing:[],unavailableTraits:traits.missing,
      maximum:cmax+5*present.length,nativeMaximum:maximum,total:content+present.reduce((n,key)=>n+traits[key],0)};
  }
  if(traits.missing.length&&policy!==fluency.QUICK_RECOVERY_VERSION&&confirmedInsufficientSpeech(q,response,provider)){
    const pronunciation=traits.pronunciation??0,fluency=traits.fluency??0;
    return {...base,...traits,content,pronunciation,fluency,status:'insufficient-speech',missing:[],
      total:content+pronunciation+fluency,deliveryNote:INSUFFICIENT_SPEECH_NOTE,deliveryCreditPolicy:'minimum-speech-no-credit-v1'};
  }
  return {...base,...traits,content,status:traits.missing.length?'pending':'scored',
    total:traits.missing.length?null:content+traits.pronunciation+traits.fluency};
}
function providerReport(a,provider){
  const rows=a.questions.flatMap((q,index)=>q.type==='intro'?[]:[questionResult(a,q,a.responses?.[index],index,provider)]);
  const included=rows.filter(r=>!r.excluded),excluded=rows.filter(r=>r.excluded);
  const missingTypes=Object.keys(WEIGHTS).filter(type=>!included.some(r=>r.type===type));
  const supported=included.every(r=>r.maximum!==null&&Object.hasOwn(WEIGHTS,r.type));
  const coverageValid=Number.isInteger(a.questionCount)&&a.questionCount===rows.length&&rows.length>0;
  const byType=[...new Set(included.map(r=>r.type))].map(type=>{
    const items=included.filter(r=>r.type===type),marked=items.filter(r=>r.total!==null),maximum=items.reduce((n,r)=>n+(r.maximum||0),0);
    const total=marked.reduce((n,r)=>n+r.total,0),sum=key=>marked.reduce((n,r)=>n+r[key],0);
    return {type,label:LABELS[type]||type,count:items.length,marked:marked.length,total,maximum,
      content:{total:sum('content'),maximum:items.reduce((n,r)=>n+(r.contentMaximum||0),0)},
      pronunciation:{total:sum('pronunciation'),maximum:5*items.filter(r=>!r.unavailableTraits?.includes('pronunciation')).length},fluency:{total:sum('fluency'),maximum:5*items.filter(r=>!r.unavailableTraits?.includes('fluency')).length},
      weight:WEIGHTS[type]||0,performancePercent:marked.length===items.length&&maximum>0?100*total/maximum:null};
  });
  const weightTotal=byType.reduce((n,g)=>n+g.weight,0);
  for(const group of byType)group.normalizedWeight=weightTotal?100*group.weight/weightTotal:0;
  const complete=a.status==='submitted'&&supported&&coverageValid&&(weightTotal>0||completion.active(a))&&included.every(r=>r.total!==null);
  const ratio=complete&&weightTotal>0?byType.reduce((n,g)=>n+g.weight*g.total/g.maximum,0)/weightTotal:null;
  const scoringProvider=a.assessmentProfile?.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION?'openai-pearson':provider==='gpt'?'openai':'azure';
  return {status:complete?'assessed':'pending',version:VERSION,scope:'task-weighted-speaking',provider:scoringProvider,
    overallScore:ratio!==null?Math.round(10+80*ratio):null,maximum:90,performancePercent:ratio!==null?100*ratio:null,...(complete&&ratio===null?{unavailable:true}:{}),
    questionCount:included.length,originalQuestionCount:rows.length,assessedCount:included.filter(r=>r.total!==null).length,
    excludedCount:excluded.length,excludedQuestions:excluded.map(r=>({index:r.index,number:a.questions.slice(0,r.index+1).filter(q=>q.type!=='intro').length,questionId:r.questionId,title:a.questions[r.index].title,note:r.exclusion.note})),
    deadlineUnattemptedCount:rows.filter(r=>r.deadlineUnattempted).length,
    deadlinePublicationNote:require('./speaking-mock-deadline-score').valid(a)?a.deadlineZeroPublication.note:null,
    unansweredCount:rows.filter(r=>r.status==='unanswered').length,contentGatedCount:rows.filter(r=>r.status==='content-gated').length,
    insufficientSpeechCount:rows.filter(r=>r.status==='insufficient-speech').length,
    partialCount:rows.filter(r=>r.unavailableTraits?.length).length,
    manualOverrideCount:rows.filter(r=>r.manualTraits.length).length,
    missingQuestions:included.filter(r=>r.total===null).map(r=>({index:r.index,missing:r.missing})),
    coverageValid,supported,fullProfile:missingTypes.length===0,missingTypes,weightTotal,byType,questions:rows};
}
function summarize(a,{includeArchived=false}={}){
  const azure=providerReport(a,'azure');
  return {version:VERSION,scope:'speaking-sectional',weights:{...WEIGHTS},
    calibration:'uncalibrated',conversion:'round(10 + 80 × weighted task accuracy)',
    assessment:'Provisional Speaking practice estimate. Pearson item difficulty and proprietary scaling are not available.',
    provider:azure.provider,requiredProviders:['azure'],...(includeArchived?{openai:providerReport(a,'gpt')}:{}),azure};
}
module.exports={VERSION,WEIGHTS,LABELS,contentMaximum,validContent,validResponseContent,pearsonPronunciation,validExclusion,exclusionFor,deliveryTraits,questionResult,providerReport,summarize};
