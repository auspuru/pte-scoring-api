'use strict';
const scoring=require('./speaking-scoring');
const {confirmed}=require('./speaking-content-recovery');
const manual=require('./speaking-manual-delivery');
const {hash}=require('./scoring-jobs');
const completion=require('./speaking-mock-completion');
const fluency=require('./speaking-fluency');
const pearson=require('./speaking-pearson-content');
const delivery=require('./speaking-delivery');

const VERSION='speaking-task-weighted-azure-2026-11-11.1';
const MIDPOINT_DELIVERY_SCALE='midpoint-delivery-bands-v1';
const intonation=require('./full-mock/intonation-aggregate');
const PROVISIONAL_AFTER_MS=10*60*1000;
const FAST_PROVISIONAL_AFTER_MS=60*1000;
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
  const singleReview=fluency.contentVersionFor(policy);
  return validContent(q,response?.content)&&(!singleReview&&policy!==fluency.QUICK_RECOVERY_VERSION||
    pearson.confirmed(response.content,response.recording,{singleReview})&&typeof response.content.transcript==='string'&&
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
function deliveryTraits(response,provider,policy,bandPolicy,deliveryScale,intonationPolicy,type){
  const original=response?.[provider],strict=policy===fluency.QUICK_RECOVERY_VERSION;
  const prosodyScoring=delivery.prosodyPolicy(bandPolicy);
  const azureOnly=!!fluency.contentVersionFor(policy);
  const effective=strict?original:manual.effective(response,provider),values={},missing=[],manualTraits=[];
  for(const name of ['pronunciation','fluency']){
    const trait=effective?.[name],override=trait?.manualOverride===true,score=number(trait?.score);
    const fresh=!original?.recordingHash||original.recordingHash===response?.recording?.hash;
    const recordingMatchedAzure=provider==='azure'&&original?.deliveryProvider==='azure-speech-pronunciation'&&
      !!original.recordingHash&&original.recordingHash===response?.recording?.hash;
    const vetted=azureOnly ? override||recordingMatchedAzure : !strict||
      recordingMatchedAzure&&original.deliveryVersion===require('./speaking-delivery').STRICT_VERSION||
      original?.deliveryProvider==='openai-pearson'&&original.recordingHash===response?.recording?.hash&&!!original.recordingHash&&
      (name==='fluency'?trait?.fluencyPolicy===policy:pearsonPronunciation(response)?.score===score);
    const prosodyConfirmed=!prosodyScoring||override||
      recordingMatchedAzure&&original.deliveryVersion===bandPolicy&&bounded(trait?.raw,100)&&
      (name==='fluency'?trait.measure==='prosody':bandPolicy!==delivery.PRONSCORE_PROSODY_VERSION||trait.raw===trait.pronScore);
    const valid=vetted&&prosodyConfirmed&&Number.isInteger(score)&&bounded(score,5)&&(trait.maximum==null||number(trait.maximum)===5)&&!unavailable(trait)
      &&(override||original?.status==='assessed'&&!unavailable(original)&&fresh&&original.deliveryEvidence?.sufficient!==false);
    values[name]=valid?score:null;
    if(valid&&prosodyScoring&&!override){
      const raw=require('./speaking-intonation').effectiveRaw(trait,intonationPolicy);
      values[name]=deliveryScale===MIDPOINT_DELIVERY_SCALE
        ?intonation.midpoint(name,intonation.responseRaw(name,raw,intonationPolicy,
          original?.deliveryEvidence?.intonationShadow,type,response.content?.total))
        :raw/20;
    }
    if(!valid)missing.push(name);else if(override)manualTraits.push(name);
  }
  return {...values,missing,manualTraits};
}
function confirmedInsufficientSpeech(q,response,provider,bandPolicy){
  // This is a terminal practice-credit policy, not an invented acoustic grade.
  // Only a successful, recording-matched Azure assessment can establish it.
  const result=response?.[provider],evidence=result?.deliveryEvidence;
  if(provider!=='azure'||result?.status!=='assessed'||unavailable(result)
    ||!response?.recording?.hash||result.recordingHash!==response.recording.hash
    ||response.transcriptionStatus!=='assessed'||!response.transcript?.trim()
    ||evidence?.sufficient!==false||!Number.isFinite(evidence.durationSeconds)||evidence.durationSeconds<=0
    ||!Number.isInteger(evidence.spokenWords)||evidence.spokenWords<1||result.deliveryFailureTraits?.length)return false;
  if(delivery.prosodyPolicy(bandPolicy)&&
    (result.deliveryVersion!==bandPolicy||result.fluency?.measure!=='prosody'))return false;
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
  // Pre-receipt attempts used the saved question index to identify the unreached tail.
  const legacyUnreached=a.status==='submitted'&&!a.submission&&response==null&&Number.isInteger(a.index)&&index>=a.index&&!completion.active(a);
  if(legacyUnreached)return {...base,status:'unanswered',content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  if(!response?.recording&&!response?.transcript?.trim()&&response?.skipped===true&&!pendingRecording)
    return {...base,status:'unanswered',unansweredNote:'This question was skipped. It counts as zero in the mock score.',content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  if(provider==='azure'&&completion.noSpeechOutcome(q,response)){
    if(completion.requiresComplete(a)){
      const reason=response.assessmentOutcome.reason;
      return {...base,status:'excluded',excluded:true,exclusion:{reason,note:completion.notes[reason]},missing:[]};
    }
    if(completion.active(a)&&response.assessmentOutcome.reason==='quiet-audio')
      return {...base,status:'excluded',excluded:true,exclusion:{reason:'quiet-audio',note:completion.notes['quiet-audio']},missing:[]};
  }
  if(!response?.recording)return {...base,status:'pending',missing:['recording']};
  const policy=a.assessmentProfile?.fluencyPolicy;
  if(!validResponseContent(q,response,policy))return {...base,status:'pending',missing:['content']};
  const content=response.content.total;
  if(content===0)return {...base,status:'content-gated',content:0,pronunciation:0,fluency:0,total:0,missing:[]};
  const bandPolicy=a.assessmentProfile?.deliveryBandPolicy;
  const traits=deliveryTraits(response,provider,policy,bandPolicy,a.assessmentProfile?.deliveryScoreScale,a.assessmentProfile?.intonationPolicy,q.type);
  if(traits.missing.length&&policy!==fluency.QUICK_RECOVERY_VERSION&&confirmedInsufficientSpeech(q,response,provider,bandPolicy)){
    const pronunciation=traits.pronunciation??0,fluency=traits.fluency??0;
    return {...base,...traits,content,pronunciation,fluency,status:'insufficient-speech',missing:[],
      total:content+pronunciation+fluency,deliveryNote:INSUFFICIENT_SPEECH_NOTE,deliveryCreditPolicy:'minimum-speech-no-credit-v1'};
  }
  return {...base,...traits,content,status:traits.missing.length?'pending':'scored',
    total:traits.missing.length?null:content+traits.pronunciation+traits.fluency};
}
function providerReport(a,provider,{provisional=false}={}){
  const requireAll=completion.requiresComplete(a);
  const rows=a.questions.flatMap((q,index)=>q.type==='intro'?[]:[questionResult(a,q,a.responses?.[index],index,provider)]);
  const included=rows.filter(r=>!r.excluded),excluded=rows.filter(r=>r.excluded);
  const pending=included.filter(r=>r.total===null);
  const supported=included.every(r=>r.maximum!==null&&Object.hasOwn(WEIGHTS,r.type));
  const coverageValid=Number.isInteger(a.questionCount)&&a.questionCount===rows.length&&rows.length>0;
  // Provisional credit uses the same question and task denominators as a final
  // report. Pending marks earn nothing until confirmed, including whole tasks.
  const counted=provisional?included.map(row=>{
    if(row.total!==null||row.content===null)return row;
    const unavailableTraits=['pronunciation','fluency'].filter(trait=>row[trait]===null);
    return {...row,unavailableTraits,total:row.content+(row.pronunciation??0)+(row.fluency??0)};
  }):included;
  const missingTypes=Object.keys(WEIGHTS).filter(type=>!counted.some(r=>r.type===type));
  const byType=[...new Set(counted.map(r=>r.type))].map(type=>{
    const items=counted.filter(r=>r.type===type),marked=items.filter(r=>r.total!==null),maximum=items.reduce((n,r)=>n+(r.maximum||0),0);
    const total=marked.reduce((n,r)=>n+r.total,0),sum=key=>marked.reduce((n,r)=>n+(r[key]??0),0);
    return {type,label:LABELS[type]||type,count:items.length,marked:marked.length,total,maximum,
      content:{total:sum('content'),maximum:items.reduce((n,r)=>n+(r.contentMaximum||0),0)},
      pronunciation:{total:sum('pronunciation'),maximum:5*items.length},fluency:{total:sum('fluency'),maximum:5*items.length},
      weight:WEIGHTS[type]||0,performancePercent:marked.length===items.length&&maximum>0?100*total/maximum:null};
  });
  const weightTotal=byType.reduce((n,g)=>n+g.weight,0);
  for(const group of byType)group.normalizedWeight=weightTotal?100*group.weight/weightTotal:0;
  const verifiedExclusions=excluded.every(r=>['quiet-audio','unintelligible-audio'].includes(r.exclusion.reason));
  const complete=a.status==='submitted'&&supported&&coverageValid&&(weightTotal>0||verifiedExclusions)
    &&(!requireAll||verifiedExclusions)&&!pending.length;
  const available=provisional&&supported&&coverageValid&&pending.length>0&&counted.some(r=>r.total!==null&&r.status!=='unanswered');
  const ratio=(complete||available)&&weightTotal>0?byType.reduce((n,g)=>n+g.weight*g.total/g.maximum,0)/weightTotal:null;
  const offset=complete&&provider==='azure'?intonation.adjustment(included
    .filter(row=>row.status==='scored'&&!row.manualTraits?.length)
    .map(row=>a.responses[row.index].azure?.deliveryEvidence?.intonationShadow),a.assessmentProfile?.intonationPolicy,ratio===null?undefined:10+80*ratio,
      included.map(row=>({type:row.type,score:row.content,
        review:row.status==='scored'&&!row.manualTraits?.length?
          a.responses[row.index].azure?.deliveryEvidence?.intonationShadow:null}))):0;
  const scoringProvider=a.assessmentProfile?.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION?'openai-pearson':provider==='gpt'?'openai':'azure';
  return {status:complete?'assessed':available?'provisional':'pending',version:VERSION,scope:'task-weighted-speaking',provider:scoringProvider,
    overallScore:ratio!==null?Math.min(available?89:90,Math.max(10,Math.round(10+80*ratio+offset))):null,maximum:90,performancePercent:ratio!==null?100*ratio:null,...(complete&&ratio===null?{unavailable:true}:{}),
    questionCount:included.length,originalQuestionCount:rows.length,assessedCount:included.filter(r=>r.total!==null).length,
    excludedCount:excluded.length,excludedQuestions:excluded.map(r=>({index:r.index,number:a.questions.slice(0,r.index+1).filter(q=>q.type!=='intro').length,questionId:r.questionId,title:a.questions[r.index].title,note:r.exclusion.note})),
    deadlineUnattemptedCount:rows.filter(r=>r.deadlineUnattempted).length,
    deadlinePublicationNote:require('./speaking-mock-deadline-score').valid(a)?a.deadlineZeroPublication.note:null,
    unansweredCount:rows.filter(r=>r.status==='unanswered').length,contentGatedCount:rows.filter(r=>r.status==='content-gated').length,
    insufficientSpeechCount:rows.filter(r=>r.status==='insufficient-speech').length,
    partialCount:counted.filter(r=>r.unavailableTraits?.length).length,
    manualOverrideCount:rows.filter(r=>r.manualTraits.length).length,
    missingQuestions:pending.map(r=>({index:r.index,missing:r.missing})),
    coverageValid,supported,fullProfile:missingTypes.length===0,missingTypes,weightTotal,byType,questions:rows};
}
function summarize(a,{includeArchived=false,provisional=false}={}){
  const azure=providerReport(a,'azure',{provisional});
  return {version:VERSION,scope:'speaking-sectional',weights:{...WEIGHTS},
    calibration:'uncalibrated',conversion:'round(10 + 80 × weighted task accuracy)',
    assessment:'Provisional Speaking practice estimate. Pearson item difficulty and proprietary scaling are not available.',
    provider:azure.provider,requiredProviders:['azure'],...(includeArchived?{openai:providerReport(a,'gpt')}:{}),azure};
}
const RESPONSE_WAIT_MS=10*60*1000;
function assessmentProgress(a,at,azure=summarize(a).azure){
  const {assessedCount,excludedCount,missingQuestions}=azure;
  const delayedItems=missingQuestions.flatMap(({index,missing})=>{
    const response=a.responses?.[index];
    if(!response?.recording?.hash||!Number.isFinite(response.savedAt)||at-response.savedAt<RESPONSE_WAIT_MS)return [];
    return [{number:a.questions.slice(0,index+1).filter(question=>question.type!=='intro').length,missing}];
  });
  return {assessedCount,excludedCount,pendingCount:missingQuestions.length,delayedItems};
}
function provisionalWait(a){
  return fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy)&&
    !require('./mock-result-review').held(a) ? FAST_PROVISIONAL_AFTER_MS : PROVISIONAL_AFTER_MS;
}
function dueForProvisional(a,now){
  return a.status==='submitted'&&!a.practiceSet&&!require('./mock-result-review').held(a)&&!completion.pendingCurrentReview(a)&&Number.isFinite(a.finishedAt)&&now-a.finishedAt>=provisionalWait(a)
    &&a.submission?.state!=='finalizing';
}
function provisionalReport(a,now,{awaitingPublication=false}={}){
  if(!dueForProvisional(a,now))return null;
  const report=summarize(a,{provisional:true});
  if(awaitingPublication&&report.azure.status==='assessed'&&Number.isFinite(report.azure.overallScore))
    return {...report,azure:{...report.azure,status:'provisional'}};
  return report.azure.status==='provisional'?report:null;
}
module.exports={VERSION,MIDPOINT_DELIVERY_SCALE,WEIGHTS,LABELS,contentMaximum,validContent,validResponseContent,pearsonPronunciation,validExclusion,exclusionFor,deliveryTraits,questionResult,providerReport,summarize,assessmentProgress,provisionalWait,dueForProvisional,provisionalReport};
