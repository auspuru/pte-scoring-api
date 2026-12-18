'use strict';
const express=require('express'),path=require('node:path'),fs=require('node:fs/promises'),crypto=require('node:crypto');
const bank=require('./content/speaking-bank'),scoring=require('./speaking-scoring'),delivery=require('./speaking-delivery');
const {createStore}=require('./writing-lab-store');
const contextualFluency=require('./speaking-fluency');
const pearsonContent=require('./speaking-pearson-content');
const describeAcademy=require('./describe-image-academy');
const practiceImageFeedback=require('./speaking-practice-image-feedback');
const rtsPrompts=require('./rts-prompts');
const rtsContent=require('./situation-content-policy-developed');
const diReferences=require('./di-practice-references');
const {createPromptNarrator}=require('./speaking-practice-prompts');
const approvedAudio=require('./approved-audio');
const kokoro=require('./speaking-kokoro-coaching');
const {createJobs,createWorker,hash}=require('./scoring-jobs');
const {deliveryTrait,azureScore90,studentEvidence}=require('./speaking-feedback-view');
const PRACTICE_PROSODY_LOCALE='en-US';
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const contentVersionFor=a=>contextualFluency.contentVersionFor(a.fluencyPolicy);
const usesStrictAzure=a=>!!contentVersionFor(a)&&delivery.strictAzurePolicy(a.deliveryBandPolicy);
const usesRecordingContent=a=>contentVersionFor(a)||a.fluencyPolicy===contextualFluency.QUICK_RECOVERY_VERSION;
const confirmedRecordingContent=a=>pearsonContent.confirmed(a.result,a.recording,{singleReview:contentVersionFor(a)});
function savedAzureDelivery(a){
  const cached=a.result?.deliveryComparisons?.azure;
  return a.recording?.hash&&cached?.status==='assessed'&&cached.recordingHash===a.recording.hash
    &&cached.deliveryProvider==='azure-speech-pronunciation'&&!cached.score_provisional
    &&(!delivery.prosodyPolicy(a.deliveryBandPolicy)||cached.deliveryVersion===a.deliveryBandPolicy)?cached:null;
}
function azureTrait(assessed,name){
  const trait=assessed?.[name],score=trait?.score;
  if(assessed?.deliveryVersion===delivery.PRONSCORE_PROSODY_VERSION&&name==='pronunciation'&&
      (!Number.isFinite(trait?.pronScore)||trait.raw!==trait.pronScore||trait.raw<0||trait.raw>100))return null;
  return assessed?.deliveryEvidence?.sufficient!==false&&!assessed?.deliveryFailureTraits?.includes(name)
    &&!trait?.score_provisional&&!['unavailable','pending','failed','error'].includes(trait?.status)
    &&Number.isInteger(score)&&score>=0&&score<=5&&(trait.maximum==null||trait.maximum===5)?trait:null;
}
function fluencyMonotone(azure){
  const fluency=azure?.fluency;
  if(fluency?.monotone!==undefined)return fluency.monotone;
  // Earlier pilot snapshots stored the intonation evidence on Pronunciation.
  if(Number.isFinite(fluency?.raw)&&fluency.raw===azure.pronunciation?.prosody)return azure.pronunciation.monotone;
  return null;
}
function needsAzureDelivery(azure){
  if(delivery.prosodyPolicy(azure?.deliveryVersion)){
    if(azure.deliveryEvidence?.sufficient===false)return false;
    return !azureTrait(azure,'pronunciation')||
      (!azure.deliveryEvidence?.fluencyCoverageHold&&!azureTrait(azure,'fluency'));
  }
  return azure?.deliveryEvidence?.sufficient!==false&&
    (!azure?.deliveryEvidence?.fluencyCoverageHold||delivery.contextualBands(azure.deliveryVersion))&&
    (!azureTrait(azure,'pronunciation')||!azureTrait(azure,'fluency'));
}
// A failed contextual review can leave a valid acoustic mark on the saved
// recording. Display it as an estimate while keeping contextual retry state.
function practiceDeliveryTrait(assessed,name,type){
  const confirmed=azureTrait(assessed,name);
  if(confirmed||type!=='rts'||assessed?.deliveryEvidence?.sufficient!==true
    ||!delivery.contextualBands(assessed.deliveryVersion)||!assessed.deliveryFailureTraits?.includes(name))return confirmed;
  const trait=assessed[name],raw=trait?.raw;
  if(trait?.score_provisional||!Number.isFinite(raw)||raw<0||raw>100)return null;
  const evidence=assessed.deliveryEvidence;
  if(name==='fluency'&&(evidence.fluencyCoverageHold||evidence.azureRecognizedFraction<.5))return null;
  const score=delivery.band5(raw,assessed.deliveryVersion,{trait:name,type});
  return {score,maximum:5,status:'scored',descriptor:delivery.descriptor(name,score),
    coaching:'Estimated from the saved recording. '+delivery.coaching(name,{score,words:trait.words})};
}
// Never retry an uncertain/failed provider request or a valid abstention.
async function gradePracticeContent(q,text,callModel,{describeImagePolicy}={}){
  if (rtsContent.forQuestion(q) === rtsContent) {
    const { withRtsPracticeRepair } = require('./rts-practice-repair');
    return scoring.grade(q, text, withRtsPracticeRepair(callModel));
  }
  if(q.type!=='di')return scoring.grade(q,text,callModel);
  const grade = review => describeAcademy.grade(q,text,review,{contentPolicy:describeImagePolicy});
  let completed=false,previousReview;
  const first=await grade(async(prompt,context)=>{
    const raw=await callModel(prompt,context);completed=true;previousReview=raw;return raw;
  });
  const repairable=new Set(['shape','inconsistent-score','evidence','source-contradiction','optional-polish-deduction','unverified-source-deduction','unrealistic-detail-requirement','accuracy-evidence','score-evidence','unsupported-deduction']);
  if(!completed||first.contentStatus!=='unavailable'||!repairable.has(first.contentReviewIssue))return first;
  const validationRepair={issue:first.contentReviewIssue,previousReview};
  const repaired=await grade((prompt,context)=>callModel(prompt+describeAcademy.repairNote(validationRepair),{...context,validationRepair}));
  return {...repaired,contentRepair:{version:'practice-content-repair-v1',attempts:2,initialIssue:first.contentReviewIssue,status:repaired.contentStatus==='assessed'?'recovered':repaired.contentStatus}};
}

const hasPrompt=q=>['rs','rl','sgd','rts'].includes(q.type)&&!(q.type==='rts'&&q.audioPrompt===false);
function question(q,reveal=false) {
  return {id:q.id,type:q.type,name:q.name,title:q.title,instruction:q.instruction,preparation:q.preparation,seconds:q.seconds,
    ...(['ra','rts'].includes(q.type)?{text:q.text}:{}),
    ...(hasPrompt(q)?(approvedAudio.publicAudio(q)||rtsPrompts.publicAudio(q,'/speaking-audio')||{audioUrl:'/speaking-audio/'+q.id+'.mp3?v='+bank.version}):{}),
    ...(q.imageUrl?{imageUrl:q.imageUrl,...require('./di-image-display').forQuestion(q)}:q.visual?{imageUrl:'/speaking-image/'+q.id+'.svg'}:{}),
    ...(q.predictionSource?{predictionSource:q.predictionSource}:{}),
    ...(reveal?{sample:q.type==='di'?practiceImageFeedback.example(q):q.sample,reference:q.text,
      facts:q.type==='di'?practiceImageFeedback.evidence(q).facts:q.facts,visual:q.visual}:{})};
}
function assessmentForClient(a){
  return a.assessment&&a.practiceReviewBlocked?{...a.assessment,retryBlocked:true}:a.assessment||null;
}
function present(a) {
  const q=attemptQuestion(a),shown=question(q,a.status==='submitted');
  if(q.type==='rts'&&!shown.audioUrl)shown.audioUrl='/api/speaking/attempts/'+a.id+'/prompt';
  return {practiceMode:a.practiceMode||'timed',id:a.id,questionId:a.questionId,status:a.status,startedAt:a.startedAt,transcript:a.transcript||'',revision:a.revision||0,
    recording:a.recording?{mime:a.recording.mime,bytes:Buffer.byteLength(a.recording.data,'base64')}:null,
    assessment:assessmentForClient(a),
    ...(delivery.prosodyPolicy(a.deliveryBandPolicy)?{fluencyLabel:'Fluency'}:{}),
    transcribed:!!a.transcription,result:azureResult(a,q),question:shown};
}
// Only the owner-scoped single-attempt GET needs word timings for replay.
function practiceReviewWords(a,view){
  if(a.status!=='submitted'||a.practiceReviewBlocked||a.assessment?.status!=='complete'||
      !view.result?.pronunciation||!confirmedRecordingContent(a)||!(view.result.total>0))return [];
  const azure=savedAzureDelivery(a),trait=azureTrait(azure,'pronunciation'),evidence=azure?.deliveryEvidence;
  if(!trait||trait.manualOverride||trait.provider==='openai'||azure.retainedPronunciation||
      evidence?.sufficient!==true||evidence.fluencyCoverageHold||!Number.isFinite(evidence.durationSeconds)||
      (evidence.azureRecognizedFraction!=null&&(!Number.isFinite(evidence.azureRecognizedFraction)||evidence.azureRecognizedFraction<.5)))return [];
  let source=trait.practiceWords;
  if(!Array.isArray(source)){
    // Older attempts may retain the Azure timeline or just a few replay cues.
    const timeline=azure.reviewEvidence?.azure?.words;
    if(Array.isArray(timeline)&&timeline.length){
      source=timeline.slice(0,650).filter(item=>Number.isFinite(item?.accuracy)&&item.accuracy>=0&&item.accuracy<=100&&
        ['None','Mispronunciation'].includes(item.errorType)).map(item=>({...item,flagged:delivery.pronunciationWordCue(item)}));
    }else if(delivery.strictAzurePolicy(azure.deliveryVersion)&&Array.isArray(trait.evidence)){
      source=trait.evidence.filter(cue=>['strength','practice-cue'].includes(cue?.kind))
        .map(cue=>({word:cue.phrase,start:cue.start,end:cue.end,flagged:cue.kind==='practice-cue'}));
    }else return [];
  }
  const words=[];
  for(const item of source.slice(0,650)){
    const {word,start,end,flagged}=item||{};
    if(typeof word!=='string'||word.length>100||!/^([\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*)$/u.test(word)||
        !Number.isFinite(start)||start<0||!Number.isFinite(end)||end<=start||
        end>Math.min(evidence.durationSeconds+.05,130)||typeof flagged!=='boolean')continue;
    words.push({word,start,end,flagged});
  }
  return words.sort((a,b)=>a.start-b.start);
}
function attemptQuestion(a){
  const q=diReferences.forAttempt(a,rtsPrompts.forAttempt(a,bank.questions.find(q=>q.id===a.questionId)));
  // Attempts started before the policy was versioned must finish under the original rules.
  return rtsContent.forSavedQuestion(q,q?.rtsContentPolicyVersion??a.result?.contentPolicyVersion);
}
// Align replay links to the saved Azure word timeline, not estimated model timestamps.
// This is a presentation-only correction: marks, reasons and saved evidence are unchanged.
function alignedPracticeReplay(trait,reviewEvidence,name){
  if(!trait||!Array.isArray(trait.evidence)||!Array.isArray(reviewEvidence?.azure?.words))return trait;
  const normalize=value=>String(value||'').toLowerCase().replace(/[’‘]/g,"'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g)||[];
  const words=reviewEvidence.azure.words.filter(w=>Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>w.start&&w.start>=0)
    .sort((a,b)=>a.start-b.start).flatMap(w=>normalize(w.word).map(token=>({...w,token})));
  return {...trait,evidence:trait.evidence.map(row=>{
    if(!row||row.kind==='acoustic-observation')return row;
    const phrase=normalize(row.phrase);
    const unlinked=()=>({...row,start:null,end:null});
    if(!phrase.length||!Number.isFinite(row.start)||!Number.isFinite(row.end))return unlinked();
    const matches=[];
    for(let i=0;i+phrase.length<=words.length;i++){
      const span=words.slice(i,i+phrase.length);
      if(span.every((w,j)=>scoring.spokenKey(w.token)===scoring.spokenKey(phrase[j])&&(!j||w.start-span[j-1].end<=1.5))){
        const start=span[0].start,end=span[span.length-1].end;
        matches.push({start,end,distance:Math.abs(start-row.start)+Math.abs(end-row.end)});
      }
    }
    matches.sort((a,b)=>a.distance-b.distance);
    const best=matches[0];
    if(!best||matches.length>1&&(best.distance>3||matches[1].distance-best.distance<.5))return unlinked();
    if(name==='fluency'){
      // Keep the original disruption/pause window only if the quoted words
      // actually overlap it. A word match alone cannot locate a pause.
      return best.end>row.start&&best.start<row.end?row:unlinked();
    }
    return {...row,start:best.start,end:best.end};
  })};
}
function azureResult(a,q){
  const source=scoring.resultForClient(a.result,a.transcript||'');if(!source)return null;
  const imageFeedback={overview:'Describe Image content reviewed.',strengths:[],improvements:[],quote:undefined,coverage:undefined,
    coaching:source.coaching?.version===practiceImageFeedback.VERSION ? source.coaching : undefined,
    coachingStatus:source.coachingStatus};
  if(usesRecordingContent(a)){
    const confirmed=confirmedRecordingContent(a);
    const contentGate=confirmed&&a.result.total===0;
    const image=confirmed&&q.type==='di';
    const azure=savedAzureDelivery(a);
    const strictAzure=usesStrictAzure(a);
    const prosodyFluency=delivery.prosodyPolicy(a.deliveryBandPolicy);
    const prosodyScore90=strictAzure&&azure?.prosodyLocale===PRACTICE_PROSODY_LOCALE&&azure.deliveryEvidence?.sufficient!==false
      ? azureScore90(prosodyFluency?azureTrait(azure,'fluency')?.raw:azure.pronunciation?.prosody) : null;
    const monotone=prosodyFluency?fluencyMonotone(azure):azure?.pronunciation?.monotone;
    const retainedPronunciation=a.deliveryBandPolicy===delivery.PRONSCORE_PROSODY_VERSION?null:azure?.retainedPronunciation;
    const engine=require('./speaking-intonation');
    const holistic=engine.isHolistic(a.intonationPolicy)&&a.deliveryBandPolicy===delivery.PRONSCORE_PROSODY_VERSION;
    function practiceTrait(name){
      const trait=practiceDeliveryTrait(azure,name,q.type);
      if(!trait||trait.manualOverride||!holistic||!Number.isFinite(trait.raw))return trait;
      const scoring=require('./full-mock/intonation-aggregate');
      const raw=scoring.responseRaw(name,engine.effectiveRaw(trait,a.intonationPolicy),
        a.intonationPolicy,azure?.deliveryEvidence?.intonationShadow,q.type,confirmed?a.result.total:null);
      return {...trait,raw,score:scoring.midpoint(name,raw)};
    }
    const pronunciation=deliveryTrait(alignedPracticeReplay(retainedPronunciation||practiceTrait('pronunciation'),azure?.reviewEvidence,'pronunciation'),{strictAzure});
    const pronScore=azure?.pronunciation?.pronScore??azure?.azurePronunciationComparison?.pronunciationComposite;
    if(!holistic&&!azure?.voiceReview&&pronunciation&&Number.isFinite(pronScore)&&pronScore>=0&&pronScore<=100)pronunciation.pronScore=pronScore;
    return {quickRecovery:true,contentGate,total:confirmed?source.total:null,maximum:source.maximum,
      scoringMode:confirmed?'ai':'unavailable',contentStatus:confirmed?'assessed':'unavailable',
      ...(strictAzure ? {deliveryScale:90} : {}),
      ...(prosodyFluency?{fluencyLabel:'Fluency'}:{}),
      ...(!confirmed&&q.type==='di'?{score_provisional:true}:{}),
      assessment:source.assessment,
      ...(image ? imageFeedback
        : {overview:source.overview,strengths:source.strengths||[],improvements:source.improvements||[],
          quote:confirmed?source.quote:null,changes:confirmed?source.changes:undefined}),
      ...(confirmed&&!contentGate?(contentVersionFor(a)||azure?{
        deliveryVersion:azure?.deliveryVersion??a.deliveryBandPolicy??delivery.STRICT_VERSION,deliveryProvider:'azure-speech-pronunciation',
        deliveryStatus:azure?.deliveryStatus||'Azure audio assessment unavailable',
        deliveryEvidence:studentEvidence(azure?.deliveryEvidence),deliveryFailureTraits:azure?.deliveryFailureTraits??null,
        pronunciation,
        scriptedContentEvidence:azure?.scriptedContentEvidence,
        fluency:deliveryTrait(alignedPracticeReplay(azure?.retainedFluency||practiceTrait('fluency'),azure?.reviewEvidence,'fluency'),{strictAzure,voiceReview:!azure?.retainedFluency&&!retainedPronunciation&&azure?.voiceReview}),
        ...(strictAzure ? {prosodyMonotone:prosodyScore90!=null&&typeof monotone==='boolean'?monotone:null} : {}),
        ...(strictAzure&&!prosodyFluency?{prosodyScore90}:{})
      }:{
        deliveryVersion:contextualFluency.VERSION,deliveryProvider:'openai',
        pronunciation:deliveryTrait(source.pronunciation),
        fluency:deliveryTrait(source.fluency?.fluencyPolicy===a.fluencyPolicy?source.fluency:null)
      }):{})};
  }
  const cached=source.deliveryComparisons?.azure;
  const native=(source.deliveryProvider==='azure-speech-pronunciation'||/^azure-/.test(source.deliveryVersion||''))?source:cached?.status==='assessed'&&(!cached.recordingHash||cached.recordingHash===a.recording?.hash)?cached:null;
  const out=q.type==='di'&&Number.isInteger(source.total)&&!source.score_provisional ? {...source,...imageFeedback} : {...source};
  for(const key of ['pronunciation','fluency','deliveryVersion','deliveryProvider','deliveryModel','deliveryEvidence','deliveryStatus','deliveryAssessment','deliveryRubricVersion','deliveryCalibration','deliveryObservation','deliveryFailureTraits'])out[key]=native?.[key]??null;
  if(native)out.deliveryProvider='azure-speech-pronunciation';
  for(const key of ['pronunciation','fluency']){
    const trait=out[key];
    const raw=trait?.raw??(key==='pronunciation'?trait?.accuracy:null);
    const projected=deliveryTrait(trait);
    if(projected){
      const score90=Number.isFinite(projected.score)?azureScore90(raw)??(
        Number.isFinite(trait.score90)&&trait.score90>=0&&trait.score90<=90?trait.score90:null):null;
      if(!Array.isArray(trait.words))delete projected.words;
      if(!Array.isArray(trait.evidence))delete projected.evidence;
      else for(const row of projected.evidence){
        if(row.praat)continue;
        const measured=trait.evidence.find(e=>e?.start===row.start&&e?.end===row.end&&e?.phrase===row.phrase)?.praat;
        if(measured)row.praat=Object.fromEntries(['pauseSeconds','pitchSpanSemitones','intensityDeltaDb']
          .filter(name=>Number.isFinite(measured[name])).map(name=>[name,measured[name]]));
      }
      const pronScore=key==='pronunciation'?trait.pronScore??native?.azurePronunciationComparison?.pronunciationComposite:null;
      if(Number.isFinite(pronScore)&&pronScore>=0&&pronScore<=100)projected.pronScore=pronScore;
      out[key]={...projected,...(score90==null?{}:{score90}),...(trait.pattern?{pattern:true}:{})};
    }
  }
  out.deliveryEvidence=studentEvidence(out.deliveryEvidence);
  for(const field of ['voiceReview','intonationShadow','deliveryCalibration','deliveryRubricVersion','deliveryComparisons','deliveryComparisonHistory','deliveryRequestedModel','reviewEvidence','nativeFeedback','nativeAzure','azurePronunciationComparison','rawAzure'])delete out[field];
  if(!native&&a.recording)out.deliveryStatus=/gpt|openai/i.test([source.deliveryProvider,source.deliveryVersion,source.deliveryStatus].filter(Boolean).join(' '))?'Azure speech assessment is needed for this saved recording.':source.deliveryStatus||'Azure speech assessment is needed for this saved recording.';
  return out;
}
async function transcribeRecording(recording,{apiKey=process.env.OPENAI_API_KEY,fetch:request=fetch,timeoutMs=60000}={}) {
  if(!apiKey)throw fail('Automatic transcription is not configured. Enter the exact words you said; content feedback still works.',503);
  const suffix={'audio/webm':'webm','audio/mp4':'mp4','audio/wav':'wav','audio/mpeg':'mp3'}[recording.mime];
  if(!suffix)throw fail('Use a WebM, MP4, WAV or MP3 recording for automatic transcription.');
  const form=new FormData();form.append('model',process.env.OPENAI_TRANSCRIPTION_MODEL||'gpt-4o-mini-transcribe');
  form.append('file',new Blob([Buffer.from(recording.data,'base64')],{type:recording.mime}),'response.'+suffix);
  form.append('language','en');
  // Never supply the reference answer: it could bias the transcript toward words not spoken.
  let response;try{response=await request('https://api.openai.com/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+apiKey},body:form,signal:AbortSignal.timeout(timeoutMs)});}catch{throw Object.assign(fail('Automatic transcription could not be confirmed.',503),{uncertain:true});}
  if(!response.ok){
    const body=await response.json().catch(()=>({}));
    // Log only provider status/codes, never keys, audio, transcripts or raw error messages.
    const code=String(body.error?.code||body.error?.type||'unknown').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80);
    console.warn('[speaking-transcription]',JSON.stringify({status:response.status,code}));
    const reason=response.status===401?'The transcription API key is invalid or expired. The administrator needs to update it.'
      :response.status===403?'The transcription API key does not have access. The administrator needs to check its permissions.'
      :code==='insufficient_quota'?'The transcription account has no available API credit. The administrator needs to check API billing and usage limits.'
      :response.status===429?'The transcription service is busy. Please wait a moment and retry.'
      :response.status===400||response.status===422?'The transcription service could not read this audio. Try a new recording or upload a WAV or MP3 file.'
      :response.status===404?'The configured transcription model is unavailable. The administrator needs to check the model setting.'
      :'Automatic transcription is temporarily unavailable. Please retry.';
    throw Object.assign(fail(reason+' Your recording is saved; you can enter your spoken words manually to get content feedback. [Transcription '+(response.status||503)+': '+code+']',503),{providerStatus:response.status});
  }
  const data=await response.json();if(typeof data.text!=='string'||data.text.length>6000)throw fail('The transcript could not be read. Enter your spoken words manually.',503);
  return data.text;
}
function installSpeakingLab(app,{pool,directory,verifyToken,getAccount,callModel,transcribe=transcribeRecording,transcriptionAvailable=!!process.env.OPENAI_API_KEY,assessDelivery=delivery.assessRecording,reviewFluency,gradePearsonContent=pearsonContent.grade,deliveryAssessmentAvailable=delivery.isConfigured(),azureComparisonAvailable=delivery.isConfigured(),narratePrompt=createPromptNarrator(path.join(directory||'data','rts-practice-prompts')),generateCoaching=kokoro.createGenerator()}) {
  approvedAudio.install(app);
  const store=createStore(pool,directory,{table:'speaking_lab_attempts'}),router=express.Router();
  const azureJobs=new Map();
  const coachingStore=generateCoaching&&createStore(pool,path.join(directory||'data','coaching-audio'),{table:'speaking_coaching_audio'});
  const coachingJobs=generateCoaching&&createJobs({pool,directory:path.join(directory||'data','coaching-jobs'),table:'speaking_kokoro_jobs'});
  const coachingWorker=coachingJobs&&createWorker({store:coachingJobs,concurrency:1,run:generateComparison});
  const comparisonId=(user,id)=>hash([user,id]);
  let practiceAssessments,recordingAssessments;
  const versionFor=()=>delivery.VERSION;
  const snapshot=(assessed,hash)=>({...assessed,status:'assessed',assessedAt:new Date().toISOString(),recordingHash:hash});
  function queueAzure(uid,a) {
    if(contentVersionFor(a)||!a.recording||!azureComparisonAvailable||a.result?.deliveryComparisons?.azure?.status!=='pending')return;
    const key=uid+':'+a.id;if(azureJobs.has(key))return;
    const hash=a.recording.hash,q=attemptQuestion(a);
    const job=(async()=>{
      let comparison;
      try {const assessed=await assessDelivery(a.recording,{question:q,transcript:a.transcript,transcribe});
        comparison=assessed?snapshot(assessed,hash):{status:'unavailable'};
      } catch {comparison={status:'unavailable',assessedAt:new Date().toISOString(),recordingHash:hash};}
      await store.update(uid,a.id,current=>{
        if(current?.recording?.hash!==hash||!current?.result?.deliveryComparisons)return current;
        current.result.deliveryComparisons.azure=comparison;return current;
      });
    })();
    azureJobs.set(key,job);
    job.catch(()=>console.warn('[speaking-comparison] Azure comparison could not be saved.')).finally(()=>azureJobs.delete(key));
  }
  if(assessDelivery===delivery.assessRecording)console.info('[speaking-delivery-config]',JSON.stringify(delivery.configurationSummary()));
  const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{res.set('Cache-Control','no-store');res.status(e.status||503).json({error:e.status?e.message:'This action could not finish. Your saved work is safe; please retry.'});});
  const get=(uid,id)=>practiceAssessments.get(uid,id);
  router.get('/catalog',(_,res)=>res.json({version:bank.version,contentVersion:scoring.VERSION,describeFeedbackVersion:practiceImageFeedback.VERSION,source:bank.source,transcriptionAvailable,kokoroCoachingAvailable:!!generateCoaching,deliveryAssessment:deliveryAssessmentAvailable?'audio':'teacher',deliveryAssessmentAvailable,deliveryVersion:delivery.VERSION,deliveryVersions:Object.fromEntries([...new Set(bank.questions.map(q=>q.type))].map(type=>[type,delivery.VERSION])),deliveryProvider:'azure',types:bank.types,questions:bank.questions.filter(diReferences.available).map(q=>({id:q.id,type:q.type,title:q.title,seconds:q.seconds,preparation:q.preparation,...(q.topic?{topic:q.topic}:{}),...(q.predictionSource?.sourceId?{predictionSource:{sourceId:q.predictionSource.sourceId,provider:q.predictionSource.provider,week:q.predictionSource.week,weekly:q.predictionSource.weekly,monthly:q.predictionSource.monthly,priority:q.predictionSource.priority}}:{}),...(q.type==='di'?{imageCategory:q.imageCategory||q.visual?.kind||'unclassified'}:{})}))}));
  router.use(async(req,res,next)=>{try{const uid=verifyToken(req.headers['x-session-token']||'');const account=uid&&await getAccount(uid);if(!account||account.blocked)return res.status(401).json({error:'Please sign in to your practice account.'});req.speakingUser=uid;res.set('Cache-Control','no-store');next();}catch{res.status(503).json({error:'Your account could not be checked. Please retry.'});}});
  const rateLimit=require('express-rate-limit');
  const limits={windowMs:600000,max:40,keyGenerator:req=>req.speakingUser,standardHeaders:true,legacyHeaders:false};
  const limiter=rateLimit({...limits,message:{error:'Please wait before starting another speaking action.'}});
  // Protect captured audio from the quota for opening questions and requesting assessments.
  const recordingLimiter=rateLimit({...limits,message:{error:'Too many recording uploads. Wait a few minutes, then retry saving this response.'}});
  router.get('/attempts',wrap(async(req,res)=>{const entries=await store.list(req.speakingUser);res.json(entries.map(a=>({id:a.id,questionId:a.questionId,title:bank.questions.find(q=>q.id===a.questionId)?.title,type:bank.questions.find(q=>q.id===a.questionId)?.type,status:a.status,practiceMode:a.practiceMode||'timed',assessment:assessmentForClient(a),startedAt:a.startedAt,result:a.result?{total:a.result.scoringMode==='local'?null:a.result.total,maximum:a.result.maximum,scoringMode:a.result.scoringMode,score_provisional:a.result.scoringMode==='local'||a.result.score_provisional===true,...(usesStrictAzure(a)?{deliveryScale:90}:{})}:null})));}));
  router.post('/attempts',limiter,wrap(async(req,res)=>{
    const source=bank.questions.find(q=>q.id===req.body?.questionId);if(!source)throw fail('Question not found.',404);
    const current=approvedAudio.current(source);
    const q=current.type==='rts'?{...current,rtsContentPolicyVersion:rtsContent.VERSION}:current;
    const practiceMode=req.body.practiceMode??'timed';if(!['timed','untimed'].includes(practiceMode))throw fail('Choose timed or untimed practice.');
    const a=await store.update(req.speakingUser,req.body.id,old=>{if(old&&(old.questionId!==q.id||(req.body.practiceMode!==undefined&&(old.practiceMode||'timed')!==practiceMode)))throw fail('This attempt belongs to another question or practice mode.',409);if(!old&&!diReferences.available(q))throw fail('This image is awaiting a clearer source. Please choose another question.',422);return old||{id:req.body.id,questionId:q.id,practiceMode,intonationPolicy:require('./speaking-intonation').VERSION,fluencyPolicy:contextualFluency.AZURE_CONTENT_VERSION,deliveryBandPolicy:delivery.PRONSCORE_PROSODY_VERSION,...(q.type==='rs'?{repeatContentPolicy:pearsonContent.PRACTICE_REPEAT_80}:{}),questionSnapshot:structuredClone(q),status:'draft',startedAt:Date.now(),transcript:'',revision:0};});res.json(present(a));
  }));
  router.get('/attempts/:id/prompt',limiter,wrap(async(req,res)=>{const a=await get(req.speakingUser,req.params.id),q=attemptQuestion(a);if(q.type!=='rts')throw fail('Situation audio not found.',404);const file=await narratePrompt(q);res.type('audio/mpeg').set('X-Content-Type-Options','nosniff').sendFile(path.resolve(file));}));
  router.get('/attempts/:id',wrap(async(req,res)=>{
    const a=await get(req.speakingUser,req.params.id);
    const view=present(a),words=practiceReviewWords(a,view);
    if(words.length)view.reviewWords=words;
    res.json(view);
    if(req.query.review!=='1'&&a.assessment?.status!=='pending')queueAzure(req.speakingUser,a);
  }));
  router.post('/attempts/:id/recording',recordingLimiter,express.raw({type:['audio/webm','audio/mp4','audio/wav','audio/mpeg'],limit:'3mb'}),wrap(async(req,res)=>{
    const mime=(req.headers['content-type']||'').split(';')[0].trim();
    if(!Buffer.isBuffer(req.body)||req.body.length<100||!['audio/webm','audio/mp4','audio/wav','audio/mpeg'].includes(mime))throw fail('Upload a valid WebM, MP4, WAV or MP3 recording.');
    const hash=crypto.createHash('sha256').update(req.body).digest('hex');
    const a=await store.update(req.speakingUser,req.params.id,a=>{
      if(!a)throw fail('Attempt not found.',404);
      if(a.recording?.hash===hash)return a;
      if(a.status==='submitted'||a.recording)throw fail('This attempt already has a recording. Reattempt to make a fresh recording.',409);
      a.recording={mime,data:req.body.toString('base64'),hash};
      return recordingAssessments.enqueue(a,req.speakingUser);
    });res.json(present(a));
    if(a.practiceJob)recordingAssessments.wake();
  }));
  router.get('/attempts/:id/recording',wrap(async(req,res)=>{const a=await get(req.speakingUser,req.params.id);if(!a.recording)throw fail('No recording is saved for this attempt.',404);res.set('X-Content-Type-Options','nosniff');res.type(a.recording.mime).send(Buffer.from(a.recording.data,'base64'));}));
  async function coachingAttempt(user,id) {
    const attempt=await store.get(user,id);
    const question=attempt&&attemptQuestion(attempt);
    if(!coachingJobs||!kokoro.TASKS.has(question?.type)||!attempt.recording||attempt.practiceReviewBlocked) {
      throw fail('Kokoro comparison is unavailable for this response.',404);
    }
    return {attempt,question};
  }
  function coachingMetadata({text,version,duration,limit,segments,audioKey}) {
    return {text,version,duration,limit,segments,audioKey};
  }
  function currentComparison(value,attempt,question) {
    return value?.version===kokoro.versionFor(question)&&value.recordingHash===kokoro.recordingHash(attempt.recording)
      &&value.duration<=kokoro.responseLimit(question);
  }
  async function savedCoaching(user,attempt,question,{includeAudio=false}={}) {
    const job=await coachingJobs.get(user,comparisonId(user,attempt.id),{omitComparisonAudio:!includeAudio});
    const current=job?.data.result;
    if(currentComparison(current,attempt,question))return current;
    const legacy=await coachingStore.get(user,attempt.id);
    return currentComparison(legacy,attempt,question)?legacy:null;
  }
  async function generateComparison(ctx) {
    const {owner,group_id:id}=ctx.row;
    const {text,requestId,version,recordingHash}=ctx.data;
    let source;
    try {
      source=await coachingAttempt(owner,id);
    } catch(error) {
      if(error.status===404)return {status:'failed'};
      throw error;
    }
    const {attempt,question}=source;
    if(recordingHash!==kokoro.recordingHash(attempt.recording)||version!==kokoro.versionFor(question))return {status:'failed'};
    if(ctx.data.result?.audioKey===requestId)return {status:'ready'};
    const limit=kokoro.responseLimit(question);
    let audio,duration,segments;
    try {
      const generated=await generateCoaching(text,limit,{fillLimit:question.type==='sgd'});
      audio=Buffer.isBuffer(generated)?generated:generated.audio;
      duration=kokoro.wavDuration(audio);
      if(duration>limit)throw Error('The Kokoro recording exceeded the response limit.');
      segments=kokoro.completeSegments(generated.segments,duration);
    } catch {
      return {status:'failed'};
    }
    await ctx.save(data=>{data.result={text,version,recordingHash,limit,duration,segments,audioKey:requestId,audio:audio.toString('base64')};});
    return {status:'ready'};
  }
  router.get('/attempts/:id/kokoro',wrap(async(req,res)=>{
    const {attempt,question}=await coachingAttempt(req.speakingUser,req.params.id);
    const saved=await savedCoaching(req.speakingUser,attempt,question);
    res.json(saved?coachingMetadata(saved):null);
  }));
  router.get('/attempts/:id/kokoro/audio',wrap(async(req,res)=>{
    const {attempt,question}=await coachingAttempt(req.speakingUser,req.params.id);
    const saved=await savedCoaching(req.speakingUser,attempt,question,{includeAudio:true});
    if(!saved)throw fail('No Kokoro comparison is saved yet.',404);
    if(req.query.key!==undefined&&req.query.key!==saved.audioKey)throw fail('A newer comparison is saved. Reopen this attempt to load it.',409);
    res.type('audio/wav').set('X-Content-Type-Options','nosniff').send(Buffer.from(saved.audio,'base64'));
  }));
  router.post('/attempts/:id/kokoro',limiter,wrap(async(req,res)=>{
    const user=req.speakingUser;
    const {attempt,question}=await coachingAttempt(user,req.params.id);
    const input=req.body?.text??attempt.transcript;
    if(typeof input!=='string'||!input.trim()||input.length>6000)throw fail('Enter up to 6,000 characters for the coaching transcript.');
    const text=input.trim();
    const saved=await savedCoaching(user,attempt,question);
    if(saved?.text===text)return res.json(coachingMetadata(saved));
    const version=kokoro.versionFor(question),recordingHash=kokoro.recordingHash(attempt.recording);
    const inputHash=hash([version,recordingHash,text]);
    const job=await coachingJobs.enqueueComparison({
      id:comparisonId(user,attempt.id),owner:user,groupId:attempt.id,inputHash,
      data:{requestId:crypto.randomUUID(),version,recordingHash,text},
    });
    if(job?.input_hash!==inputHash)throw fail('This attempt already has a comparison in progress.',409);
    if(job.status==='ready')return res.json(coachingMetadata(job.data.result));
    coachingWorker.wake().catch(()=>{});
    res.status(202).json({jobId:job.data.requestId,status:'pending'});
  }));
  router.get('/attempts/:id/kokoro/jobs/:jobId',wrap(async(req,res)=>{
    const user=req.speakingUser;
    const {attempt,question}=await coachingAttempt(user,req.params.id);
    const job=await coachingJobs.get(user,comparisonId(user,attempt.id),{omitComparisonAudio:true});
    if(!job||job.data.requestId!==req.params.jobId||job.data.recordingHash!==kokoro.recordingHash(attempt.recording)
      ||job.data.version!==kokoro.versionFor(question))throw fail('This synthesis request is no longer available. Please retry.',404);
    if(job.status==='failed')throw fail('Kokoro could not finish. Your recording is saved. Please retry.',503);
    if(job.status==='ready')return res.json(coachingMetadata(job.data.result));
    coachingWorker.wake().catch(()=>{});
    res.json({jobId:job.data.requestId,status:'pending'});
  }));
  router.post('/attempts/:id/transcribe',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.speakingUser,req.params.id,async a=>{if(!a)throw fail('Attempt not found.',404);if(a.status==='submitted'||a.assessment?.status==='pending')throw fail('This response is already submitted or being assessed.',409);if(!a.recording)throw fail('Record or upload your response first.');if(a.transcription)return a;if(a.transcript.trim())throw fail('A transcript already exists. Review it or start a fresh attempt.',409);a.transcription=await transcribe(a.recording);a.transcript=a.transcription;a.revision++;return a;});res.json(present(a));
  }));
  router.post('/attempts/:id/transcript',wrap(async(req,res)=>{
    const {text,revision}=req.body||{};if(typeof text!=='string'||text.length>6000||!Number.isInteger(revision))throw fail('Enter a transcript of at most 6,000 characters.');
    const a=await store.update(req.speakingUser,req.params.id,a=>{if(!a)throw fail('Attempt not found.',404);if(a.status==='submitted'||a.assessment?.status==='pending')throw fail('This response is already submitted or being assessed.',409);if(revision!==a.revision)throw fail('A newer transcript is saved. Reopen this attempt before editing.',409);a.transcript=text;a.revision++;return a;});res.json(present(a));
  }));
  async function assessAttempt(uid,id,{refreshDescribeFeedback=false,window}={}) {
    const budget=()=>({timeoutMs:window.remaining(),remainingTimeout:window.remaining});
    const timed=call=>window.run(call,{provider:true});
    const timedReviewer=callModel?(prompt,context)=>timed(()=>callModel(prompt,{...context,...budget()})):callModel;
    let describeReview,contentReview,deliveryReview,fluencyReview;
    async function imageCoaching(question,result,transcript){
      if(result.coaching?.version===practiceImageFeedback.VERSION)return {};
      const coaching=await (describeReview ||= practiceImageFeedback.review(question,transcript,timedReviewer).catch(()=>null));
      return {...(coaching?{coaching}:{}),coachingStatus:coaching?'assessed':'unavailable'};
    }
    if(refreshDescribeFeedback)return store.update(uid,id,async a=>{
      if(!a)throw fail('Attempt not found.',404);
      const q=attemptQuestion(a);
      if(q.type!=='di')throw fail('Image feedback is only available for Describe Image.');
      const confirmed=usesRecordingContent(a)
        ? confirmedRecordingContent(a)
        : a.result?.scoringMode==='ai'&&Number.isInteger(a.result.total)&&!a.result.score_provisional;
      if(a.status!=='submitted'||!confirmed)throw fail('Complete speaking assessment before updating image feedback.',409);
      a.result={...a.result,...await imageCoaching(q,a.result,a.transcript)};
      return a;
    });
    let a=await store.update(uid,id,async a=>{if(!a)throw fail('Attempt not found.',404);if(usesRecordingContent(a)&&!a.recording)throw fail('Record your answer before requesting a Speaking score.');if(!usesRecordingContent(a)&&!a.transcript?.trim()){
      if(a.recording&&!a.transcription){a.transcription=await timed(()=>transcribe(a.recording,budget()));a.transcript=a.transcription;a.revision++;}
      if(!a.transcript?.trim())throw fail('No spoken words were recognised. Review your recording and enter what you said, or record a new attempt.');
    }a.status='submitted';return a;});
    a=await store.update(uid,id,async a=>{
      const q=attemptQuestion(a);
      if(a.fluencyPolicy===contextualFluency.QUICK_RECOVERY_VERSION){
        const previous=pearsonContent.confirmed(a.result,a.recording)?a.result:null;
        let result=previous;
        if(!result||reviewFluency!==null&&result.total>0&&!result.pronunciation){
          const reviewed=await (contentReview ||= timed(()=>gradePearsonContent(q,a.recording,budget())).catch(()=>null));
          if(pearsonContent.confirmed(reviewed,a.recording)){
            result=previous?{...previous,pronunciation:reviewed.pronunciation,
              contentReview:{...previous.contentReview,pronunciationMarks:reviewed.contentReview.pronunciationMarks}}:reviewed;
          }
        }
        if(!result){
          a.result={version:pearsonContent.VERSION,maximum:require('./speaking-mock-report').contentMaximum(q),contentStatus:'unavailable',
            assessment:'Speaking review unavailable',overview:'We could not confirm a mark for this recording. You can retry the review.',improvements:[],strengths:[]};
          return a;
        }
        a.transcript=result.transcript;
        const coaching=q.type==='di'&&result.total>0&&!previous ? imageCoaching(q,result,result.transcript) : null;
        if(reviewFluency===null&&result.total>0&&deliveryAssessmentAvailable&&
            (!result.pronunciation||result.fluency?.fluencyPolicy!==a.fluencyPolicy)&&needsAzureDelivery(savedAzureDelivery(a))){
          try {
            const assessed=await (deliveryReview ||= timed(()=>assessDelivery(a.recording,{question:q,transcript:result.transcript,transcribe,
              contentIndependent:true,bandPolicy:delivery.STRICT_VERSION,...budget()})));
            if(assessed?.deliveryProvider==='azure-speech-pronunciation')result={...result,
              deliveryComparisons:{...result.deliveryComparisons,azure:{
                ...snapshot(assessed,a.recording.hash),
                retainedPronunciation:result.pronunciation,
                retainedFluency:result.fluency?.fluencyPolicy===a.fluencyPolicy?result.fluency:undefined
              }}};
          } catch { /* Keep the verified content and any previously confirmed delivery. */ }
        }else if(reviewFluency!==null&&result.total>0){
          const assessed=await (fluencyReview ||= timed(()=>contextualFluency.apply(a.recording,{fluency:result.fluency||{}},
            {question:q,transcript:result.transcript,policyVersion:a.fluencyPolicy,review:reviewFluency,previous,...budget()})));
          result={...result,...assessed};
        }
        a.result=coaching ? {...result,...await coaching} : result;
        return a;
      }
      if(!a.result || a.result.scoringMode==='local' || (q.type==='di'&&a.result.contentPolicyVersion===describeAcademy.VERSION&&describeAcademy.needsReview(a.result))) {
        const previous=a.result,next=await (contentReview ||= gradePracticeContent(q,a.transcript,timedReviewer));
        if(!previous || next.scoringMode!=='local'||next.version!==previous.version) {
          // Content retries must retain the independent assessment of the same audio.
          const savedDelivery={};
          for(const key of ['pronunciation','fluency','deliveryVersion','deliveryEvidence','deliveryStatus','deliveryAssessment','deliveryProvider','deliveryModel','deliveryObservation','deliveryComparisons','deliveryRubricVersion','deliveryCalibration','deliveryFailureTraits','deliveryComparisonHistory'])
            if(previous&&Object.prototype.hasOwnProperty.call(previous,key))savedDelivery[key]=previous[key];
          a.result={...next,...savedDelivery};
        }
      }
      if(a.result&&a.recording&&deliveryAssessmentAvailable&&(a.result.pronunciation==null||a.result.deliveryVersion!==versionFor(q))) {
        try {
          const cached=a.result.deliveryComparisons?.azure;
          const options={question:q,transcript:a.transcript,transcribe,contentIndependent:true};
          const assessed=cached?.status==='assessed'&&cached.recordingHash===a.recording.hash
            ? cached : await (deliveryReview ||= timed(()=>assessDelivery(a.recording,{...options,...budget()})));
          if(assessed){
            const result=contextualFluency.supportedVersion(a.fluencyPolicy)
              ? await (fluencyReview ||= timed(()=>contextualFluency.apply(a.recording,assessed,{...options,...budget(),policyVersion:a.fluencyPolicy,review:reviewFluency,previous:{...a.result,recordingHash:cached?.recordingHash}}))) : assessed;
            a.result={...a.result,...result,deliveryProvider:'azure-speech-pronunciation',deliveryVersion:assessed.deliveryVersion||delivery.VERSION,
              deliveryComparisons:{...a.result.deliveryComparisons,azure:snapshot(assessed,a.recording.hash)}};
          }
        } catch(error) {
          const code=String(error?.code||error?.name||'delivery_error').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80);
          const status=Number.isInteger(error?.providerStatus)?error.providerStatus:undefined;
          console.warn('[speaking-delivery]',JSON.stringify({code,...(status?{status}:{})}));
          a.result={...a.result,deliveryStatus:'Azure audio assessment temporarily unavailable'};

        }
      } else if(a.result&&a.result.pronunciation==null&&!deliveryAssessmentAvailable) {
        a.result={...a.result,deliveryStatus:'Teacher review — automated audio assessment not configured'};
      }
      return a;
    });
    queueAzure(uid,a);return a;
  }

  function keepDelivery(a,assessed,prosodyLocale){
    const cached=savedAzureDelivery(a);
    if(assessed?.deliveryProvider!=='azure-speech-pronunciation')return a;
    const next=snapshot(assessed,a.recording.hash);
    if(prosodyLocale)next.prosodyLocale=prosodyLocale;
    const prosodyFluency=delivery.prosodyPolicy(next.deliveryVersion);
    if(cached?.deliveryEvidence?.sufficient!==false&&next.deliveryEvidence?.sufficient!==false){
      for(const trait of ['pronunciation','fluency']){
        if(azureTrait(cached,trait)&&(prosodyFluency||!azureTrait(next,trait))){
          next[trait]=cached[trait];
          if(trait==='pronunciation'&&next.prosodyLocale!==cached.prosodyLocale)delete next.prosodyLocale;
          if(prosodyFluency&&trait==='fluency'){
            // Coverage and intonation describe the assessment that supplied the saved mark.
            next.fluency={...next.fluency,monotone:fluencyMonotone(cached)??null};
            if(next.deliveryFailureTraits?.includes('fluency'))next.deliveryStatus=cached.deliveryStatus;
            next.deliveryEvidence={...next.deliveryEvidence,
              azureRecognizedFraction:cached.deliveryEvidence?.azureRecognizedFraction};
            delete next.deliveryEvidence.fluencyCoverageHold;
          }
          next.deliveryFailureTraits=next.deliveryFailureTraits?.filter(name=>name!==trait);
        }
      }
    }
    if(prosodyFluency&&cached?.deliveryEvidence?.fluencyCoverageHold===true&&
        next.deliveryEvidence?.sufficient!==false&&!next.deliveryEvidence?.fluencyCoverageHold&&!azureTrait(next,'fluency')){
      // An inconclusive retry cannot replace the coverage confirmed on this recording.
      next.fluency=cached.fluency;
      next.deliveryEvidence={...next.deliveryEvidence,fluencyCoverageHold:true,
        azureRecognizedFraction:cached.deliveryEvidence.azureRecognizedFraction};
      next.deliveryFailureTraits=[...new Set([...(next.deliveryFailureTraits||[]),'fluency'])];
      next.deliveryStatus=cached.deliveryStatus||next.deliveryStatus;
      delete next.azurePronunciationComparison;
    }
    const count=value=>['pronunciation','fluency'].filter(trait=>azureTrait(value,trait)).length;
    if(!cached||count(next)>=count(cached))a.result.deliveryComparisons={...a.result.deliveryComparisons,azure:next};
    return a;
  }
  async function assessSavedRecording(a,stage,save,{refreshDescribeFeedback}){
    const q=attemptQuestion(a),singleReview=contentVersionFor(a);
    if(!refreshDescribeFeedback){
      a=await save(current=>{current.status='submitted';return current;});
      if(!confirmedRecordingContent(a)){
        const options={singleReview,...(q.type==='rs'&&a.repeatContentPolicy?{repeatContentPolicy:a.repeatContentPolicy}:{}),...(q.type==='rts'?{practiceRts:true}:{})};
        if(reviewFluency===null){
          if(a.contentTranscript?.recordingHash!==a.recording.hash)a=await stage('transcription',budget=>transcribe(a.recording,budget),(current,text)=>{
            if(typeof text==='string')current.contentTranscript={recordingHash:current.recording.hash,text};
            return current;
          });
          if(a.contentTranscript?.recordingHash!==a.recording.hash)return a;
          options.savedTranscript=a.contentTranscript;
        }
        a=await stage('content',budget=>gradePearsonContent(q,a.recording,{...options,...budget}),(current,reviewed)=>{
          if(pearsonContent.confirmed(reviewed,current.recording,options)){
            current.transcript=reviewed.transcript;
            delete current.contentTranscript;
            current.result={...require('./rts-practice-content').cap(q,reviewed),deliveryComparisons:current.result?.deliveryComparisons};
          }else{
            current.result={...current.result,version:singleReview,total:null,scoringMode:'unavailable',
              maximum:require('./speaking-mock-report').contentMaximum(q),contentStatus:'unavailable',
              assessment:'Speaking review unavailable',overview:'We could not confirm a mark for this recording.',
              improvements:[],strengths:[]};
          }
          return current;
        });
      }
      if(a.practiceReviewBlocked||!confirmedRecordingContent(a)||a.result.total===0)return a;
      const azure=savedAzureDelivery(a);
      if(deliveryAssessmentAvailable&&needsAzureDelivery(azure)){
        const contextual=azure?.deliveryEvidence?.sufficient===true&&delivery.contextualBands(azure.deliveryVersion);
        const prosodyLocale=usesStrictAzure(a)?PRACTICE_PROSODY_LOCALE:undefined;
        const options={question:q,...(a.intonationPolicy?{intonationPolicy:a.intonationPolicy}:{}),transcript:a.result.transcript,transcribe,contentIndependent:true,acousticEvidence:true,includePracticeWords:true,includeScriptedContentEvidence:['ra','rs'].includes(q.type),
          bandPolicy:a.deliveryBandPolicy??delivery.STRICT_VERSION,strictReviewErrors:true,
          ...(contextual?{previousReview:azure}:{}),...(prosodyLocale?{locale:prosodyLocale}:{})};
        a=await stage('delivery',budget=>assessDelivery(a.recording,{...options,...budget}),(current,assessed)=>keepDelivery(current,assessed,prosodyLocale));
      }
    }
    if(refreshDescribeFeedback&&(q.type!=='di'||a.status!=='submitted'||!confirmedRecordingContent(a)))
      throw fail('Complete Describe Image assessment before updating image feedback.',409);
    if(q.type==='di'&&confirmedRecordingContent(a)&&a.result.total>0&&a.result.coaching?.version!==practiceImageFeedback.VERSION&&!a.practiceReviewBlocked){
      a=await stage('coaching',budget=>practiceImageFeedback.review(q,a.result.transcript,
        (prompt,context)=>callModel(prompt,{...context,...budget})),(current,coaching)=>{
        current.result={...current.result,...(coaching?{coaching}:{}),coachingStatus:coaching?'assessed':'unavailable'};
        return current;
      },{optional:!refreshDescribeFeedback});
    }
    return a;
  }
  function needsPracticeRetry(a,{refreshDescribeFeedback}){
    if(!a?.recording || a.practiceReviewBlocked)return false;
    const grade=a.result;
    if(refreshDescribeFeedback)return grade?.coachingStatus==='unavailable';
    if(!contentVersionFor(a))return false;
    if(!confirmedRecordingContent(a))return true;
    if(grade.total===0)return false;
    return deliveryAssessmentAvailable&&needsAzureDelivery(savedAzureDelivery(a));
  }
  const {createPracticeAssessment,createRecordingAssessment,practiceAssessmentQueue}=require('./speaking-practice-assessment');
  practiceAssessments=createPracticeAssessment({store,assess:assessAttempt,needsRetry:needsPracticeRetry});
  const recordingEligible=a=>Boolean(a?.recording?.hash&&contentVersionFor(a));
  recordingAssessments=createRecordingAssessment({store,eligible:recordingEligible,assess:assessSavedRecording,
    needsRetry:needsPracticeRetry,scan:practiceAssessmentQueue({pool,directory,initialise:store.initialise})});
  recordingAssessments.start();
  router.post('/attempts/:id/submit',limiter,wrap(async(req,res)=>{
    const uid=req.speakingUser,id=req.params.id;
    const options={refreshDescribeFeedback:req.body?.refreshDescribeFeedback===true,background:req.body?.background===true,
      retryAssessment:req.body?.retryAssessment===true};
    const current=await store.get(uid,id);
    if(!current)throw fail('Attempt not found.',404);
    if(recordingEligible(current)){
      const pending=await recordingAssessments.request(uid,id,options);
      if(options.background){res.status(202).json(present(pending));recordingAssessments.wake();return;}
      const assessed=await recordingAssessments.run(uid,id);
      res.status(assessed.assessment?.status==='pending'?202:200).json(present(assessed));
      return;
    }
    if(contentVersionFor(current))throw fail('Record your answer before requesting a Speaking score.');
    const job=practiceAssessments.request(uid,id,options);
    if(options.background){res.status(202).json(present(await job.pending));return;}
    res.json(present(await job.work));
  }));
  router.use((error,req,res,next)=>{if(error.type==='entity.too.large')return res.status(413).json({error:'Recording is too large. Use a file under 3 MB.'});next(error);});
  app.use('/api/speaking',router);
  app.get('/speaking-image/:id.svg',(req,res)=>{const q=bank.questions.find(q=>q.id===req.params.id&&q.visual&&!q.imageUrl);if(!q)return res.sendStatus(404);res.type('image/svg+xml').set('Cache-Control','public,max-age=3600').send(require('./speaking-visuals').render(q.visual));});
  app.get('/speaking-audio/:id.mp3',wrap(async(req,res)=>{
    const q=bank.questions.find(q=>q.id===req.params.id&&hasPrompt(q));if(!q)throw fail('Recording not found.',404);
    if(q.type==='rts'){
      const audio=rtsPrompts.requestedAudio(q.id,req.query.prompt);if(!audio)throw fail('Prompt recording not found.',404);
      res.type('audio/mpeg').set('Cache-Control',audio.versioned?'public,max-age=31536000,immutable':'public,max-age=3600').sendFile(audio.file);return;
    }
    const folder=path.join(__dirname,'content','speaking-audio'),manifest=require('./content/speaking-audio-manifest')(),entry=manifest[q.id];
    if(!entry||entry.textSha256!==crypto.createHash('sha256').update(q.text).digest('hex'))throw fail('This prompt recording is unavailable. Please retry later.',503);
    res.type('audio/mpeg').set('Cache-Control','public,max-age=3600').sendFile(path.join(folder,q.id+'.mp3'));
  }));
  return {store,waitForAssessments:()=>Promise.all([practiceAssessments.wait(),recordingAssessments.wait()]),stopPracticeAssessments:recordingAssessments.stop,startCoaching:()=>coachingWorker?.start(),stopCoaching:()=>coachingWorker?.stop()};
}
module.exports={installSpeakingLab,transcribeRecording,question,present,attemptQuestion,gradePracticeContent};
