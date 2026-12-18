'use strict';
const express=require('express'),crypto=require('node:crypto'),path=require('node:path'),fs=require('node:fs/promises');
const submission=require('./speaking-mock-submission');
const randomPractice=require('./random-practice');
const bank=require('./content/speaking-mocks'),scoring=require('./speaking-scoring'),azure=require('./speaking-delivery');
const fluency=require('./speaking-fluency');
const mockJobs=require('./speaking-mock-jobs');
const academy=require('./describe-image-academy');
const rtsContent=require('./situation-content-policy-developed');
const manualDelivery=require('./speaking-manual-delivery');
const azureWhole=require('./speaking-mock-azure');
const combined=require('./speaking-mock-combined');
const speakingReport=require('./speaking-mock-report');
const feedbackView=require('./speaking-feedback-view');
const {createStore}=require('./writing-lab-store'),{transcribeRecording}=require('./speaking-lab');
const fail=(message,status=400)=>Object.assign(Error(message),{status});
function timing(a,now=Date.now()){
  if(a.pause)return {phase:'paused'};
  const q=a.questions[a.index];if(!q||a.status!=='active'||submission.blocked(a))return {phase:'finished'};
  if(a.responses[a.index]?.recording||a.responses[a.index]?.skipped)return {phase:'completed'};
  if(!a.questionStartedAt)return {phase:'ready'};
  const audioAt=a.questionStartedAt+3000,playbackDriven=a.questionTimingVersion===2&&!!q.audioSource;
  // New players wait for the actual prompt-end receipt, including loading delays.
  // Existing attempts retain their original fixed timetable.
  if(playbackDriven&&!a.promptFinishedAt)return {audioAt,prepAt:null,cueAt:null,recordingAt:null,endsAt:null,playbackDriven:true,phase:now<audioAt?'instructions':'listening'};
  const prepAt=playbackDriven?a.promptFinishedAt:audioAt+(q.audioSeconds||0)*1000;
  const cueAt=prepAt+q.preparation*1000,recordingAt=cueAt+(q.type==='rs'?q.startCueMs||0:0),endsAt=recordingAt+q.seconds*1000;
  const resumedRecording=!!a.responses[a.index]?.fragments?.length;
  return {audioAt,prepAt,cueAt,recordingAt,endsAt,...(playbackDriven?{playbackDriven:true}:{}),...(resumedRecording?{resumedRecording}:{}),phase:now<audioAt&&!(playbackDriven&&a.promptFinishedAt)?'instructions':now<prepAt?'listening':now<cueAt?'preparing':now<recordingAt?'cue':now<endsAt?'recording':'expired'};
}
function reconcile(a,now=Date.now()){
  return submission.reconcile(a,now,timing);
}
const imageFeedback = require('./mock-image-feedback');
const completion = require('./speaking-mock-completion');

function pearsonContentForStudent(content){
  const {total,maximum,overview,strengths,improvements,quote,changes}=scoring.spokenComparison(content);
  return {total,maximum,overview,strengths,improvements,quote,...(changes?{changes}:{})};
}
function imageFeedbackAvailable(a,q,response,result){
  return Number.isInteger(result.content) && !result.excluded && !!response?.recording && imageFeedback.available(q,response.transcript)
    && speakingReport.validResponseContent(q,response,a.assessmentProfile?.fluencyPolicy);
}
function legacyDeliveryTrait(trait){
  const projected=feedbackView.deliveryTrait(trait);
  if(!projected)return null;
  return {...projected,...(trait.manualOverride===true?{manualOverride:true}:{}),
    evidence:Array.isArray(trait.evidence)?trait.evidence.filter(Boolean).map(item=>{
      const {kind,phrase,start,end,observation,impact,praat}=item;
      const measurements=Object.fromEntries(['pauseSeconds','pitchSpanSemitones','intensityDeltaDb']
        .filter(key=>Number.isFinite(praat?.[key])).map(key=>[key,praat[key]]));
      return {kind,phrase,start,end,observation,impact,...(Object.keys(measurements).length?{praat:measurements}:{})};
    }):[]};
}
function overallAzureForStudent(value){
  if(!value)return null;
  const {status,version,provider,scope,recordingCount,chunkCount,audioSeconds,assessedSeconds,summary,assessment}=value;
  return {status,version,provider,scope,recordingCount,chunkCount,audioSeconds,assessedSeconds,summary,assessment,
    pronunciation:feedbackView.deliveryTrait(value.pronunciation),fluency:feedbackView.deliveryTrait(value.fluency)};
}
function provisionalStatus(report,attempt,at){
  const {assessedCount,excludedCount,originalQuestionCount}=report.azure;
  return {status:'provisional',ready:false,accountedFor:assessedCount+excludedCount,total:originalQuestionCount,...speakingReport.assessmentProgress(attempt,at,report.azure)};
}
function studentReport(report,profile){
  if(!report||!require('./speaking-intonation').isHolistic(profile?.intonationPolicy))return report;
  const {weights,conversion,...shown}=report;
  const {weightTotal,...azure}=shown.azure;
  return {...shown,azure:{...azure,byType:azure.byType.map(({weight,normalizedWeight,...group})=>group)}};
}
function present(a,now=Date.now(),{completeOnly=false,progress,provisional=null}={}){
  if(require('./mock-result-review').held(a)){
    const summary=speakingReport.summarize(a).azure;
    return {serverNow:now,id:a.id,paperId:a.paperId,title:a.title,status:a.status,startedAt:a.startedAt,deadline:a.deadline,index:a.index,questionCount:a.questionCount,
      resultsReady:false,resultStatus:{status:'awaiting-instructor',ready:false,total:a.questionCount,accountedFor:summary.assessedCount+summary.excludedCount},
      speakingReport:null,overall:null,overallAzure:null};
  }
  const submitted=a.status==='submitted';
  const continuationPlan=submitted?require('./speaking-mock-continuation').inspect(a):null;
  const continuation=continuationPlan?.eligible?{continuationPlan}:{};
  if(!provisional&&submission.blocked(a))return {serverNow:now,id:a.id,paperId:a.paperId,title:a.title,status:'submitted',startedAt:a.startedAt,deadline:a.deadline,index:a.index,questionCount:a.questionCount,totalItems:a.questions.length,completedCount:a.completedCount||0,submission:{...submission.progress(a)},grading:{status:a.submission.state},resultsReady:false,resultStatus:submission.progress(a),speakingReport:null,overall:null,overallAzure:null,...continuation};
  if(!provisional&&(submitted||completeOnly)&&!mockJobs.complete(a))return{serverNow:now,id:a.id,paperId:a.paperId,title:a.title,status:a.status,startedAt:a.startedAt,deadline:a.deadline,index:a.index,reattemptOf:a.reattemptOf||null,questionCount:a.questionCount,totalItems:a.questions.length,completedCount:a.completedCount||0,...(a.pause?{pause:{id:a.pause.id,remainingMs:a.pause.remainingMs,partialPending:a.pause.partialPending}}:{}),...(a.resumedAudio?{resumedAudio:a.resumedAudio}:{}),integrity:a.integrity,grading:{status:'processing'},resultsReady:false,resultStatus:progress||{status:'preparing',ready:false,total:a.questionCount},speakingReport:null,overall:null,overallAzure:null,combinedOverall:null,overallFeedback:null,combinedComparisons:null,...continuation,...(a.status==='active'&&a.index<a.questions.length?{question:bank.publicQuestion(a.questions[a.index],false),timing:timing(a,now)}:{})};

  const currentReport=provisional||(submitted?speakingReport.summarize(a):null);
  const prosodyScoring=azure.prosodyPolicy(a.assessmentProfile?.deliveryBandPolicy);
  const readiness=provisional?provisionalStatus(provisional,a,now):{status:'ready',ready:true};
  const hasExclusions=!!currentReport?.azure.excludedCount;
  const savedContent=!provisional&&!hasExclusions&&!a.questions.some(q=>q.type==='di')&&a.combinedOverall?.status==='assessed'&&a.combinedOverall.sourceFingerprint===combined.fingerprint(a)?a.combinedOverall.content:null;
  return {serverNow:now,id:a.id,paperId:a.paperId,title:a.title,status:a.status,startedAt:a.startedAt,deadline:a.deadline,index:a.index,
    ...(a.pause?{pause:{id:a.pause.id,remainingMs:a.pause.remainingMs,partialPending:a.pause.partialPending}}:{}),
    ...(a.resumedAudio?{resumedAudio:a.resumedAudio}:{}),
    reattemptOf:a.reattemptOf||null,questionCount:a.questionCount,totalItems:a.questions.length,completedCount:a.completedCount||0,...continuation,...(submitted?{resultsReady:readiness.ready,resultStatus:readiness}:{}),grading:provisional?{status:'processing'}:a.grading,overall:null,overallAzure:provisional||prosodyScoring?null:overallAzureForStudent(a.overallAzure),combinedOverall:null,combinedRecovery:a.combinedRecovery?{status:a.combinedRecovery.status}:null,
    speakingReport:studentReport(currentReport,a.assessmentProfile),scoreChanges:submitted?require('./speaking-mock-completion').changes(a):[],
    impactFeedback:submitted&&!provisional?require('./mock-feedback').speaking(a,currentReport.azure):null,
    overallFeedback:submitted&&savedContent?{summary:savedContent.summary,strengths:savedContent.strengths||[],nextSteps:savedContent.nextSteps||[]}:null,
    combinedComparisons:null,providerComparisonStatus:null,integrity:a.integrity,
    ...(a.index<a.questions.length?{question:bank.publicQuestion(a.questions[a.index],submitted),timing:timing(a,now)}:{}),
    ...(submitted?{responses:a.questions.map((q,i)=>{
      const r=a.responses[i]||{};
      const result=speakingReport.questionResult(a,q,r,i,'azure');
      const exclusion=result.excluded?result.exclusion:null;
      const quickRecovery=(a.assessmentProfile?.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION||fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy));
      const strictAzure=!!fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy)&&
        azure.strictAzurePolicy(a.assessmentProfile.deliveryBandPolicy);
      const savedDelivery=!quickRecovery&&q.type==='rs'?manualDelivery.effective(r,'azure'):r.azure;
      let savedContent=quickRecovery
        ?speakingReport.validResponseContent(q,r,a.assessmentProfile.fluencyPolicy)?pearsonContentForStudent(r.content):null
        :scoring.resultForClient(r.content,r.transcript||'');
      if(q.type==='di'&&savedContent) savedContent={total:savedContent.total,maximum:savedContent.maximum,overview:savedContent.total===null?'Content review is unavailable for this response.':savedContent.total===0?'This answer received no Content marks.':imageFeedback.overview};
      const legacyDelivery=quickRecovery?null:academy.deliveryForClient(r.content,savedDelivery);
      let delivery=quickRecovery ? Object.fromEntries(['pronunciation','fluency'].map(key=>[key,
        result.status==='content-gated'?{score:0,maximum:5,...(prosodyScoring?{score90:0}:{}),reason:'The response earned no Content marks.'}:
          result[key]===null?null:{...feedbackView.deliveryTrait(savedDelivery?.[key],{strictAzure}),
            ...(prosodyScoring?{score:result[key]}:{})}])) :
        legacyDelivery?{status:legacyDelivery.status,contentGate:legacyDelivery.contentGate,
          pronunciation:legacyDeliveryTrait(legacyDelivery.pronunciation),fluency:legacyDeliveryTrait(legacyDelivery.fluency)}:{};
      if(provisional){
        if(result.content===null)savedContent=null;
        delivery=Object.fromEntries(['pronunciation','fluency'].flatMap(key=>result[key]===null?[]:
          [[key,{...delivery[key],score:result[key],maximum:5}]]));
      }
      if(r.recording&&!exclusion&&result.status!=='content-gated'&&result.status!=='unanswered'&&delivery.pronunciation
        &&(!r.azure?.recordingHash||r.azure.recordingHash===r.recording.hash)){
        if(!provisional&&delivery.fluency&&r.azure?.voiceReview&&r.azure.recordingHash===r.recording.hash&&savedDelivery===r.azure)
          delivery.fluency.voiceReview=feedbackView.studentVoiceReview(r.azure.voiceReview);
        const pronScore90=feedbackView.azureScore90(r.azure?.pronunciation?.pronScore??r.azure?.azurePronunciationComparison?.pronunciationComposite);
        if(!require('./speaking-intonation').isHolistic(a.assessmentProfile?.intonationPolicy)&&pronScore90!==null)delivery.pronunciation.pronScore90=pronScore90;
        for(const key of ['pronunciation','fluency']){
          const trait=savedDelivery?.[key];
          if(!delivery[key]||!trait?.intonation||trait.manualOverride||result.manualTraits?.includes(key))continue;
          const raw=require('./speaking-intonation').effectiveRaw(trait,a.assessmentProfile?.intonationPolicy);
          const displayed=require('./full-mock/intonation-aggregate').responseRaw(key,raw,
            a.assessmentProfile?.intonationPolicy,r.azure?.deliveryEvidence?.intonationShadow,q.type,result.content);
          delivery[key].score90=feedbackView.azureScore90(displayed);
          if(key==='pronunciation'&&!require('./speaking-intonation').isHolistic(a.assessmentProfile?.intonationPolicy))delivery[key].pronScore90=delivery[key].score90;
        }
      }
      const question=bank.publicQuestion(q,true);
      if(q.type==='di'){
        question.sample=imageFeedback.example(q);
        question.facts=imageFeedback.evidence(q).facts;
      }
      return {index:i,question,recording:!!r.recording,transcript:r.transcript||'',skipped:!r.recording,
        ...(strictAzure?{deliveryScale:90}:{}),
        ...(prosodyScoring?{fluencyLabel:'Fluency'}:{}),
        ...(!provisional&&imageFeedbackAvailable(a,q,r,result)?{imageFeedbackAvailable:true}:{}),
        ...(provisional&&result.status==='pending'?{pendingAssessment:true}:{}),
        ...(quickRecovery?{quickRecovery:true,contentGated:result.status==='content-gated'}:{}),
        ...(exclusion?{exclusion:{reason:exclusion.reason,note:exclusion.note}}:{}),
        ...(result.status==='unanswered'?{unanswered:{reason:result.unansweredReason||(result.deadlineUnattempted?'deadline-unattempted':'skipped'),note:result.unansweredNote||'This question was skipped. It counts as zero in the mock score.'}}:{}),
        ...(result.status==='insufficient-speech'?{deliveryOutcome:{status:result.status,note:result.deliveryNote}}:{}),
        content:result.status==='unanswered'?{total:0,maximum:result.contentMaximum,overview:result.unansweredNote||'This question was skipped. It counts as zero in the mock score.',strengths:[],improvements:[result.deadlineUnattempted?'Practise pacing to reach every question before the overall timer expires.':result.unansweredReason==='no-speech'?'Check your microphone and speak during the recording window.':'Attempt every question to earn credit.']}:exclusion?null:savedContent||null,providers:{azure:result.status==='unanswered'?{pronunciation:{score:0,...(prosodyScoring?{score90:0}:{}),reason:result.unansweredNote||'Skipped response.'},fluency:{score:0,...(prosodyScoring?{score90:0}:{}),reason:result.unansweredNote||'Skipped response.'}}:exclusion?null:Object.keys(delivery).length?delivery:null}};
    })}:{})};
}
function installSpeakingMock(app,{pool,directory,verifyToken,getAccount,callModel,transcribe=transcribeRecording,
  assessAzure=azure.assessRecording,assessNativeAzure,reviewFluency,gradeResponse,gradePearsonContent,
  azureAvailable=azure.isConfigured(),
  assessAzureOverall=azureWhole.assess,azureOverallAvailable=azureAvailable&&azure.isConfigured(),backgroundEnabled=false,prosodyScoring=false,academyClient,contentModel,quietRecording,requireAdmin,deliveryReassessment={},now=Date.now}={}){
  require('./approved-audio').install(app);
  const gptAvailable=false;
  const store=createStore(pool,directory,{table:'speaking_mock_attempts'}),router=express.Router(),jobs=new Map(),instance=crypto.randomUUID();
  const reviewImageFeedback=imageFeedback.createReviewer(callModel);
  const progressive=mockJobs.createMockJobs({pool,directory,store,transcribe,assessAzure,assessNativeAzure,reviewFluency,callModel,gradeResponse,gradePearsonContent,quietRecording,academyClient,includeLegacy:backgroundEnabled,now});
  randomPractice.registerSpeaking(app,store);
  const useProgressive=a=>backgroundEnabled||a?.assessmentProfile?.mode==='progressive-v1';
  const view=(a,provisional=speakingReport.provisionalReport(a,now()))=>({...present(a,now(),{completeOnly:useProgressive(a),provisional}),...(a.practiceSet?{practiceSet:a.practiceSet}:{})});
  const profile=(uid,questions,{newAttempt=false}={})=>({assessmentProfile:{deliveryPolicy:azure.VERSION,deliveryBandPolicy:newAttempt&&prosodyScoring?azure.PRONSCORE_PROSODY_VERSION:azure.STRICT_VERSION,fluencyPolicy:gradeResponse&&!gradePearsonContent?fluency.SECOND_REVIEW_VERSION:fluency.AZURE_CONTENT_V2,nativeAzureFeedback:true,
    ...(newAttempt&&prosodyScoring?{deliveryScoreScale:speakingReport.MIDPOINT_DELIVERY_SCALE,intonationPolicy:require('./speaking-intonation').VERSION}:{}),
    ...(questions.some(q=>q.type==='rts')?{rtsContentPolicyVersion:rtsContent.VERSION}:{}),
    ...((backgroundEnabled||!gradeResponse)?{completionPolicy:completion.requiredPolicy(questions),mode:'progressive-v1',owner:uid,
      diBackend:contentModel?'portal-gpt':'academy',...(contentModel?{contentProvider:'openai',contentModel}:{}),requiredProviders:['azure']}: {})}});
  const deliveryReview=require('./speaking-mock-reassessment').create({store,jobStore:progressive.jobs,transcribe,callModel,quietRecording,reviewFluency,gradePearsonContent,assessAzure,now,
    currentProfile:(uid,questions)=>profile(uid,questions).assessmentProfile,assessCurrent:progressive.assessCurrent,...deliveryReassessment});let deliverySweep;
  const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>res.status(e.status||503).json({error:e.status?e.message:'This action could not finish. Your saved mock is safe; please retry.'}));
  if(requireAdmin){const admin=express.Router();admin.use(requireAdmin,(req,res,next)=>{res.set('Cache-Control','no-store');next();});
    admin.get('/:username/attempts',wrap(async(req,res)=>{if(!await getAccount(req.params.username))throw fail('Account not found.',404);res.json({owner:req.params.username,attempts:(await store.list(req.params.username,{omitMockAudio:true})).filter(a=>a.status==='submitted').map(a=>({id:a.id,paperId:a.paperId,submittedAt:a.finishedAt||a.startedAt}))});}));
    function recordingAttemptId(id){
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))throw fail('Mock attempt not found.',404);
      return id.toLowerCase();
    }
    admin.get('/:username/:id/recordings',wrap(async(req,res)=>{
      const {username}=req.params,id=recordingAttemptId(req.params.id);
      const attempt=await store.submittedRecordings(username,id);
      if(!attempt)throw fail('Submitted Speaking mock not found.',404);
      let number=0;
      const recordings=(attempt.hashes||[]).flatMap((hash,index)=>{
        const question=attempt.questions?.[index];
        if(question?.type==='intro')return [];
        number++;
        return /^[a-f0-9]{64}$/.test(hash||'')?[{index,number,type:question?.type||'speaking'}]:[];
      });
      res.json({owner:username,attemptId:id,recordings});
    }));
    admin.get('/:username/:id/recordings/:index',wrap(async(req,res)=>{
      const {username}=req.params,id=recordingAttemptId(req.params.id),index=Number(req.params.index);
      if(!/^\d{1,2}$/.test(req.params.index))throw fail('Recording not found.',404);
      const saved=await store.getResponse(username,id,index,{submittedOnly:true}),recording=saved?.response?.recording;
      if(!recording?.hash||saved.question?.type==='intro')throw fail('Recording not found.',404);
      if(typeof recording.data!=='string'||!['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg'].includes(recording.mime))
        throw fail('Recording could not be verified.',409);
      const bytes=Buffer.from(recording.data,'base64');
      if(!bytes.length||bytes.length>12*1024*1024||crypto.createHash('sha256').update(bytes).digest('hex')!==recording.hash)
        throw fail('Recording could not be verified.',409);
      res.type(recording.mime).set('X-Content-Type-Options','nosniff').send(bytes);
    }));
    admin.get('/:username/:id/scoring/delivery',wrap(async(req,res)=>res.json(await deliveryReview.inspect(req.params.username,req.params.id))));
    for(const action of ['send','publish','discard'])admin.post('/:username/:id/scoring/delivery/'+action,wrap(async(req,res)=>res.json(await deliveryReview[action](req.params.username,req.params.id,req.body||{}))));
    app.use('/api/admin/speaking-mocks',admin);
  }
  const read=(uid,id)=>store.update(uid,id,a=>{if(!a)throw fail('Mock attempt not found.',404);return reconcile(a,now());});
  async function readResults(uid,id){
    const a=await store.get(uid,id,{omitMockAudio:true});if(!a)throw fail('Mock attempt not found.',404);
    // Only an expired active attempt needs a write to submit it. Saved results
    // are read-only; polling must not compete with background assessment saves.
    return submission.due(a,now())?read(uid,id):a;
  }
  async function availableResults(uid,a){
    const at=now();
    if(!speakingReport.dueForProvisional(a,at)||mockJobs.complete(a))return {attempt:a,report:null};
    const candidate=await progressive.hydrate(uid,a);
    const report=speakingReport.provisionalReport(candidate,at,{awaitingPublication:true});
    return report?{attempt:candidate,report}:{attempt:a,report:speakingReport.provisionalReport(a,at)};
  }
  const snapshot=(result,recording)=>({...result,status:'assessed',recordingHash:recording.hash,assessedAt:now()});
  const unavailable=()=>({status:'unavailable'});
  async function score(uid,id,{overallOnly=false,reassessOverall=false,azureOverallOnly=false,operation}={}){
    let claimed=false;
    let a=await store.update(uid,id,a=>{
      claimed=false;
      if(require('./mock-result-review').held(a)||completion.pendingCurrentReview(a)||submission.blocked(a)||a.status!=='submitted'||!['pending','processing'].includes(a.grading?.status))return a;
      if(a.lease&&a.lease.expiresAt>now())return a;
      claimed=true;a.lease={owner:instance,expiresAt:now()+120000};a.grading={status:'processing'};return a;
    });
    if(!claimed)return;
    async function save(fn){return store.update(uid,id,current=>{if(current.lease?.owner!==instance)return current;fn(current);if(current.lease?.owner===instance)current.lease.expiresAt=now()+120000;return current;});}
    const heartbeat=setInterval(()=>save(()=>{}).catch(()=>{}),20000);heartbeat.unref?.();
    async function grade(i){
      if(overallOnly||azureOverallOnly)return;
      const q=a.questions[i],r=a.responses[i];if(!r?.recording||q.type==='intro')return;
      const contentQuestion=rtsContent.forSavedQuestion(q,a.assessmentProfile?.rtsContentPolicyVersion);
      const patch=async value=>{a=await save(current=>{Object.assign(current.responses[i],value);});};
      if(gradeResponse){if(r.content&&r.content.scoringMode!=='local'&&(!azureAvailable||r.azure?.status==='assessed'))return;await patch(await gradeResponse(contentQuestion,r.recording,r));return;}
      const policy=a.assessmentProfile?.fluencyPolicy;
      const deliveryTraits=(response,provider)=>speakingReport.deliveryTraits(response,provider,policy,a.assessmentProfile?.deliveryBandPolicy);
      const singleReview=fluency.contentVersionFor(policy);
      if(singleReview||policy===fluency.QUICK_RECOVERY_VERSION){
        const confirmed=response=>speakingReport.validResponseContent(q,response,policy);
        if(!confirmed(r)){
          const content=await mockJobs.reviewPearsonContent(contentQuestion,r.recording,gradePearsonContent,{singleReview}).catch(()=>null);
          if(!confirmed({...r,content,transcript:content?.transcript})){
            await patch({assessmentOutcome:require('./speaking-mock-completion').receipt(q,r,'assessment-unavailable',now())});
            return;
          }
          await patch({content,transcript:content.transcript,transcriptionStatus:'assessed'});
        }
        const current=a.responses[i];
        if(current.content.total>0&&deliveryTraits(current,'azure').missing.length){
          const azureOnly=singleReview||reviewFluency===null;
          const assessed=azureOnly
            ? await assessAzure(r.recording,{question:q,transcript:current.content.transcript,transcribe,contentIndependent:true,acousticEvidence:true,
              intonationPolicy:a.assessmentProfile?.intonationPolicy,bandPolicy:singleReview?a.assessmentProfile?.deliveryBandPolicy??azure.STRICT_VERSION:azure.STRICT_VERSION})
            : await mockJobs.reviewPearsonDelivery(q,current,{reviewFluency,now});
          if(assessed)await patch({azure:azureOnly?snapshot(assessed,r.recording):assessed});
        }
        await patch({assessmentOutcome:require('./speaking-mock-completion').receipt(q,a.responses[i],'available',now())});
        return;
      }
      if(!r.transcript){
        try{await patch({transcript:await transcribe(r.recording),transcriptionStatus:'assessed'});}
        catch{await patch({transcriptionStatus:'unavailable'});return;}
      }
      const current=a.responses[i],tasks=[];
      const contentGated=speakingReport.validContent(q,current.content)&&current.content.total===0;
      const retainDelivery=(provider,result)=>{
        const value=snapshot(result,r.recording);
        const prior=deliveryTraits({...current,manualDeliveryOverrides:undefined},provider);
        const next=deliveryTraits({recording:r.recording,[provider]:value},provider);
        // A partial retry cannot erase an independently verified companion trait.
        for(const name of ['pronunciation','fluency'])if(next[name]===null&&prior[name]!==null)value[name]=current[provider][name];
        return value;
      };
      const providerFailure=provider=>current[provider]?.status==='assessed'?{...current[provider],retryStatus:'unavailable'}:unavailable();
      if(!speakingReport.validContent(q,current.content)||(q.type==='di'&&academy.needsReview(current.content)))tasks.push(scoring.grade(contentQuestion,current.transcript,callModel,{academyDescribeImage:true}).then(content=>patch({content})));
      if(!contentGated&&azureAvailable&&deliveryTraits(current,'azure').missing.length)tasks.push((async()=>{
        const options={question:q,transcript:current.transcript,transcribe,bandPolicy:a.assessmentProfile?.deliveryPolicy||azure.PREVIOUS_VERSION};
        const baseline=await assessAzure(r.recording,options);
        const result=fluency.supportedVersion(a.assessmentProfile?.fluencyPolicy)
          ?await fluency.apply(r.recording,baseline,{question:q,transcript:current.transcript,policyVersion:a.assessmentProfile.fluencyPolicy,review:reviewFluency,previous:current.azure}):baseline;
        await patch({azure:result?retainDelivery('azure',result):providerFailure('azure')});
      })().catch(()=>patch({azure:providerFailure('azure')})));
      await Promise.allSettled(tasks);
    }
    const overallJob=Promise.resolve();
    const azureOverallJob=(async()=>{
      if(!azureOverallOnly||!azureOverallAvailable||a.overallAzure?.status==='assessed')return;
      const recordings=a.responses.flatMap((r,i)=>a.questions[i].type!=='intro'&&r?.recording?[{mime:r.recording.mime,data:r.recording.data,hash:r.recording.hash}]:[]);
      try{
        const items=a.questions.flatMap((q,i)=>q.type==='intro'?[]:[{index:i,response:a.responses[i]}]);
        const unanswered=items.filter(({response:r})=>!r?.recording&&r?.skipped===true&&!r?.transcript?.trim());
        const unexplained=items.filter(({response:r})=>!r?.recording&&!(r?.skipped===true&&!r?.transcript?.trim()));
        if(items.length!==a.questionCount||unexplained.length)throw Object.assign(Error('A saved response recording is missing.'),{code:'AZURE_COVERAGE',coverage:{recordingCount:recordings.length,expectedCount:a.questionCount,missingQuestions:unexplained.map(r=>r.index)}});
        // Every actual recording is required. Explicit unanswered questions are
        // accounted for by content; they cannot create nonexistent audio files.
        const result=await assessAzureOverall(recordings,{expectedCount:recordings.length});
        if(result?.status!=='assessed'||!Number.isFinite(result.pronunciation?.raw)||!Number.isFinite(result.fluency?.raw))throw Error('Azure overall was not confirmed.');
        await save(current=>{current.overallAzure={...result,questionCount:a.questionCount,unansweredCount:unanswered.length,assessedAt:now(),...(operation?{operation}:{})};});
      }catch(error){
        const failure={code:/^AZURE_[A-Z_]+$/.test(error.code||'')?error.code:'AZURE_OVERALL_UNAVAILABLE',...(Number.isInteger(error.providerStatus)?{providerStatus:error.providerStatus}:{}),
          ...(['NoMatch','InitialSilenceTimeout','BabbleTimeout','EndOfDictation','Error'].includes(error.recognitionStatus)?{recognitionStatus:error.recognitionStatus}:{}),
          ...(error.audioSection?{audioSection:error.audioSection}:{}),...(error.coverage?{coverage:error.coverage}:{})};
        console.warn('[speaking-azure-overall]',JSON.stringify(failure));
        await save(current=>{current.overallAzure={status:'unavailable',failure,summary:'The Azure audio summary could not finish. Your saved recordings and GPT result are unchanged.'};});
      }
    })();
    let cursor=0;
    const worker=async()=>{while(cursor<a.questions.length){const i=cursor++;try{await grade(i);}catch{await save(current=>{current.responses[i]||={};current.responses[i].gradingError=true;});}}};
    try{await Promise.allSettled([overallJob,azureOverallJob,worker(),worker()]);await save(current=>{current.grading={status:'complete'};delete current.lease;});}
    finally{clearInterval(heartbeat);}
  }
  function queue(uid,a,options){
    if(useProgressive(a)&&!options?.overallOnly&&!options?.azureOverallOnly){const task=progressive.ensure(uid,a);task.catch(()=>console.warn('[speaking-mock] Saved answers will resume in the recovery scan.'));return task;}
    if(require('./mock-result-review').held(a))return;
    if(jobs.has(a.id))return jobs.get(a.id);
    if(submission.blocked(a)||a.status!=='submitted'||!['pending','processing'].includes(a.grading?.status)||jobs.size>=2)return;
    const job=score(uid,a.id,options);jobs.set(a.id,job);
    job.catch(()=>console.warn('[speaking-mock] Assessment interrupted; saved stages can resume.')).finally(()=>jobs.delete(a.id));
    return job;
  }
  async function recoverOverall(request={}){
    if(request.provider&&request.provider!=='azure')throw fail('GPT speech scoring has been retired. Use Azure.',410);
    return recoverAzureOverall(request);
  }
  async function recoverAzureOverall({username,attemptId,operation,wait}={}){
    if(!require('./speaking-access').allowed(username)||typeof operation!=='string'||!/^[a-zA-Z0-9:_-]{1,120}$/.test(operation))throw fail('Invalid Azure overall scope.');
    if(!azureOverallAvailable)throw fail('Azure whole-test assessment is not configured.',503);
    let a=await read(username,attemptId);if(a.status!=='submitted')throw fail('Finish the mock before reviewing scores.',409);
    const report=()=>({operation,attemptId,status:a.overallAzure?.status==='assessed'?'complete':'needs-review',
      pronunciation:a.overallAzure?.pronunciation?.raw??null,fluency:a.overallAzure?.fluency?.raw??null,nativeMaximum:100,
      pronunciationBand:a.overallAzure?.pronunciation?.score??null,fluencyBand:a.overallAzure?.fluency?.score??null,
      recordingCount:a.overallAzure?.recordingCount??0,chunkCount:a.overallAzure?.chunkCount??0,version:a.overallAzure?.version||null,
      ...(a.overallAzure?.failure?{failure:a.overallAzure.failure}:{})});
    if(a.overallAzure?.status==='assessed'||a.overallAzureRecovery?.operation===operation){const result=report();console.info('[speaking-azure-overall-recovery]',JSON.stringify({...result,existing:true}));return result;}
    console.info('[speaking-azure-overall-recovery]',JSON.stringify({operation,attemptId,status:'started'}));
    for(let n=0;n<8;n++){
      if(jobs.has(attemptId))await jobs.get(attemptId);
      a=await read(username,attemptId);if(a.overallAzure?.status==='assessed'||a.overallAzureRecovery?.operation===operation)break;
      if(a.lease?.expiresAt>now()||jobs.size>=2){await wait(Math.min(30000,Math.max(1000,(a.lease?.expiresAt||now()+30000)-now()+50)));continue;}
      let scheduled=false;
      a=await store.update(username,attemptId,current=>{scheduled=false;if(current.lease?.expiresAt>now()||current.overallAzureRecovery?.operation===operation)return current;scheduled=true;current.grading={status:'pending'};current.overallAzureRecovery={operation,status:'processing',startedAt:now()};return current;});
      if(!scheduled)continue;
      const job=queue(username,a,{azureOverallOnly:true,operation});if(!job)continue;await job;a=await read(username,attemptId);break;
    }
    const result=report();await store.update(username,attemptId,current=>{if(current.overallAzureRecovery?.operation===operation)current.overallAzureRecovery={...current.overallAzureRecovery,...result,finishedAt:now()};return current;});
    console.info('[speaking-azure-overall-recovery]',JSON.stringify(result));return result;
  }
  router.get('/catalog',(_,res)=>res.json({version:bank.VERSION,papers:bank.catalogue(),gptAvailable,azureAvailable,azureOverallAvailable,speakingScoring:{version:speakingReport.VERSION,calibration:'uncalibrated'},describeImageScoring:{source:'Describe Image Academy',version:academy.VERSION,sourceCommit:academy.SOURCE_COMMIT}}));
  router.use(async(req,res,next)=>{
    try{const uid=verifyToken(req.headers['x-session-token']||''),account=uid&&await getAccount(uid);if(!account||account.blocked)return res.status(401).json({error:'Please sign in to your practice account.'});req.mockUser=uid;res.set('Cache-Control','no-store');next();}
    catch{res.status(503).json({error:'Your account could not be checked. Please retry.'});}
  });
  const limiter=require('express-rate-limit')({windowMs:600000,max:240,keyGenerator:req=>req.mockUser,standardHeaders:true,legacyHeaders:false,message:{error:'Please wait before starting another speaking-mock action.'}});
  router.get('/attempts',wrap(async(req,res)=>{
    const rows=[];
    for(const a of await store.list(req.mockUser,{omitMockAudio:true})){
      // Use the same verified, read-only interim marks as detail and status.
      // Complete, held and not-yet-due attempts never load the job ledger.
      const available=await availableResults(req.mockUser,a);
      const value=view(available.attempt,available.report);
      rows.push({id:a.id,paperId:a.paperId,title:a.title,status:value.status,index:a.index,startedAt:a.startedAt,grading:value.grading,resultsReady:value.resultsReady,resultStatus:value.resultStatus,speakingReport:value.speakingReport,overall:value.overall,overallAzure:value.overallAzure,combinedOverall:value.combinedOverall,completedCount:a.completedCount||0,questionCount:a.questionCount,continuationPlan:value.continuationPlan,pause:value.pause,...(a.practiceSet?{practiceSet:a.practiceSet}:{})});
    }
    res.json(rows);
  }));
  router.post('/attempts',limiter,wrap(async(req,res)=>{
    const config=Object.hasOwn(req.body||{},'practiceSet')?randomPractice.options(req.body.practiceSet):null;
    if(config&&(config.type==='wfd'||req.body.paperId||req.body.questions||req.body.questionIds))throw fail('Choose one speaking task and a question count.');
    const fixed=config?null:bank.papers.find(p=>p.id===req.body?.paperId);if(!config&&!fixed)throw fail('Speaking mock not found.',404);
    const previous=config?await store.list(req.mockUser,{omitMockAudio:true}):[];
    const a=await store.update(req.mockUser,req.body.id,old=>{
      const paperId=config?randomPractice.paperId(config):fixed.id;
      if(old){if(old.paperId!==paperId||config&&(!old.practiceSet||old.practiceSet.type!==config.type||old.practiceSet.count!==config.count||old.practiceSet.setId!==config.setId))throw fail('This attempt belongs to another paper.',409);return old;}
      const paper=config?randomPractice.make(config,previous):fixed;
      const startedAt=now();
      return {...profile(req.mockUser,paper.questions,{newAttempt:true}),id:req.body.id,paperId:paper.id,title:paper.title,...(paper.practiceSet?{practiceSet:paper.practiceSet}:{}),version:bank.VERSION,questionCount:paper.questionCount,questions:structuredClone(paper.questions),responses:[],index:0,status:'active',startedAt,deadline:startedAt+paper.minutes*60000,integrity:{protected:true,events:[]}};
    });res.json(view(a));
  }));
  router.post('/attempts/:id/reattempt',limiter,wrap(async(req,res)=>{
    const original=await read(req.mockUser,req.params.id);
    if(original.status!=='submitted')throw fail('Finish this mock before reattempting it.',409);
    if(req.body?.id===original.id)throw fail('Use a new attempt for the reattempt.',409);
    const previous=original.practiceSet?await store.list(req.mockUser,{omitMockAudio:true}):[];
    const a=await store.update(req.mockUser,req.body?.id,old=>{
      if(old){if(old.reattemptOf!==original.id)throw fail('This attempt belongs to another mock.',409);return old;}
      const startedAt=now();
      const practice=original.practiceSet?randomPractice.make(original.practiceSet,previous):null;
      const questions=practice?.questions||bank.reattemptQuestions(original);
      return {...profile(req.mockUser,questions,{newAttempt:true}),id:req.body.id,paperId:original.paperId,title:original.title,...(practice?{practiceSet:practice.practiceSet}:{}),version:bank.VERSION,questionCount:original.questionCount,
        questions,reattemptOf:original.id,responses:[],index:0,status:'active',startedAt,
        deadline:startedAt+(practice?.minutes||bank.OVERALL_MINUTES)*60000,integrity:{protected:true,events:[]}};
    });res.json(view(a));
  }));
  router.post('/attempts/:id/continue',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);
      return require('./speaking-mock-continuation').apply(a,req.body||{},now());
    });res.json(view(a));
  }));
  router.get('/attempts/:id/status',wrap(async(req,res)=>{
    const a=await readResults(req.mockUser,req.params.id),available=await availableResults(req.mockUser,a);
    if(available.report)return res.json(provisionalStatus(available.report,available.attempt,now()));
    res.json(await progressive.status(req.mockUser,a));
  }));
  router.get('/attempts/:id',wrap(async(req,res)=>{
    const a=await readResults(req.mockUser,req.params.id),available=await availableResults(req.mockUser,a);
    res.json(view(available.attempt,available.report));queue(req.mockUser,a);
  }));
  router.post('/attempts/:id/review/:index/image-feedback',imageFeedback.limit(req=>req.mockUser),wrap(async(req,res)=>{
    const a=await store.get(req.mockUser,req.params.id,{omitMockAudio:true});
    if(!a)throw fail('Mock attempt not found.',404);
    const index=Number(req.params.index),q=a.questions[index],response=a.responses[index]||{};
    if(!Number.isInteger(index)||q?.type!=='di')throw fail('Describe Image response not found.',404);
    if(!mockJobs.complete(a))throw fail('Image feedback is available after the mock report is ready.',409);
    const result=speakingReport.questionResult(a,q,response,index,'azure');
    if(!imageFeedbackAvailable(a,q,response,result))throw fail('This response does not have a verified transcript and Content mark.',409);
    const coaching=await reviewImageFeedback(req.mockUser,a.id,index,q,response.transcript);
    if(!coaching)throw fail('Image feedback could not be completed. Try again later.',503);
    res.json({coaching});
  }));
  router.post('/attempts/:id/pause',limiter,wrap(async(req,res)=>{
    const requestedAt=now();
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);
      if(!a.pause && (req.body?.hasPartial || timing(a,requestedAt).phase==='recording'))throw fail('Finish your recording before pausing.',409);
      return require('./speaking-mock-pause').pause(a,requestedAt,req.body||{});
    });res.json(view(a));
  }));
  router.post('/attempts/:id/resume',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);
      return require('./speaking-mock-pause').resume(a,now(),req.body||{});
    });res.json(view(a));
  }));
  router.post('/attempts/:id/fragments/:index/:pauseId',limiter,express.raw({type:['audio/webm','audio/mp4','audio/wav','audio/mpeg'],limit:'6mb'}),wrap(async(req,res)=>{
    const index=Number(req.params.index),bytes=Buffer.isBuffer(req.body)?req.body:null;
    if(!Number.isInteger(index)||(!bytes&&req.body?.empty!==true))throw fail('Invalid recording fragment.',400);
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);
      return require('./speaking-mock-pause').saveFragment(a,index,req.params.pauseId,bytes,req.get('Content-Type')?.split(';')[0]);
    });res.json(view(a));
  }));
  router.post('/attempts/:id/begin',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{if(!a)throw fail('Mock attempt not found.',404);reconcile(a,now());if(a.status!=='active'||a.pause||submission.blocked(a))throw fail('This mock is paused or finished.',409);if(req.body.index!==a.index)throw fail('A different question is active. Reopen the mock.',409);if(!a.questionStartedAt){a.questionStartedAt=now();if(req.body.timingVersion===2)a.questionTimingVersion=2;}return a;});res.json(view(a));
  }));
  router.post('/attempts/:id/playback',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);reconcile(a,now());
      if(a.status!=='active'||a.pause||submission.blocked(a)||req.body?.index!==a.index||a.questionTimingVersion!==2||!a.questionStartedAt||!a.questions[a.index]?.audioSource)throw fail('This prompt is no longer active.',409);
      if(a.responses[a.index]?.recording||a.responses[a.index]?.skipped)throw fail('This response is locked.',409);
      const earliest=a.questionStartedAt+3000+(a.questions[a.index].audioSeconds||0)*1000;
      if(now()+500<earliest)throw fail('The prompt has not finished yet.',409);
      a.promptFinishedAt||=now();return a;
    });res.json(view(a));
  }));
  router.post('/attempts/:id/skip-audio',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);reconcile(a,now());
      if(a.status!=='active'||a.pause||submission.blocked(a)||!a.reattemptOf||req.body?.index!==a.index||!a.questionStartedAt||!a.questions[a.index]?.audioSource)throw fail('Audio can only be skipped on a reattempted question.',409);
      if(a.responses[a.index]?.recording||a.responses[a.index]?.skipped)throw fail('This response is locked.',409);
      a.questionTimingVersion=2;a.promptFinishedAt||=now();return a;
    });res.json(view(a));
  }));
  router.post('/attempts/:id/recordings/:index',limiter,express.raw({type:['audio/webm','audio/mp4','audio/wav','audio/mpeg'],limit:'6mb'}),wrap(async(req,res)=>{
    const index=Number(req.params.index),mime=String(req.headers['content-type']||'').split(';')[0],data=req.body;
    if(!Number.isInteger(index)||!Buffer.isBuffer(data)||data.length<100||!['audio/webm','audio/mp4','audio/wav','audio/mpeg'].includes(mime))throw fail('Upload a valid saved recording.');
    const hash=crypto.createHash('sha256').update(data).digest('hex');
    const original=await store.getResponse(req.mockUser,req.params.id,index),fragments=original?.response?.fragments||[];
    const fragmentHash=require('./scoring-jobs').hash(fragments);
    const recording=await require('./speaking-mock-pause').mergedRecording(fragments,data,mime);
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);
      if(a.responses[index]?.recording?.hash===hash||a.responses[index]?.recording?.finalHash===hash)return a;
      reconcile(a,now());
      if(a.status!=='active'||a.pause||(submission.blocked(a)&&!submission.canUpload(a,index,now()))||index!==a.index||!a.questionStartedAt||a.responses[index]?.recording)throw fail('This response is locked.',409);
      if(require('./scoring-jobs').hash(a.responses[index]?.fragments||[])!==fragmentHash)throw fail('The saved recording fragments changed. Retry this upload.',409);
      const clock=submission.canUpload(a,index,now())?a.submission.window:timing(a,now());if(!Number.isFinite(clock.recordingAt)||now()<clock.recordingAt)throw fail('The recording period has not begun.',409);
      if(now()>clock.endsAt+90000)throw fail('The recording period has expired. Continue to the next question.',409);
      a.responses[index]={recording,savedAt:now()};a.completedCount=a.responses.filter((r,i)=>r?.recording&&a.questions[i].type!=='intro').length;return reconcile(a,now());
    });res.json(view(a));queue(req.mockUser,a);
  }));
  router.get('/attempts/:id/recordings/:index',wrap(async(req,res)=>{
    const a=await readResults(req.mockUser,req.params.id);
    if(a.status==='submitted'&&!mockJobs.complete(a)&&!(await availableResults(req.mockUser,a)).report)throw fail('Your results are being prepared.',409);
    const full=await store.getResponse(req.mockUser,req.params.id,Number(req.params.index)),r=full?.response;if(!r?.recording)throw fail('Recording not found.',404);
    res.type(r.recording.mime).set('X-Content-Type-Options','nosniff').send(Buffer.from(r.recording.data,'base64'));
  }));
  router.post('/attempts/:id/next',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{
      if(!a)throw fail('Mock attempt not found.',404);reconcile(a,now());
      if(req.body.index<a.index)return a;
      if(a.status!=='active'||a.pause||submission.blocked(a)||req.body.index!==a.index)throw fail('This question is no longer active.',409);
      if(!a.responses[a.index]?.recording&&!req.body.skip)throw fail('Save your response before continuing.');
      a.responses[a.index]||={skipped:true};a.index++;delete a.questionStartedAt;delete a.promptFinishedAt;delete a.questionTimingVersion;delete a.resumedAudio;
      if(a.index===a.questions.length){a.status='submitted';a.finishedAt=now();a.grading={status:'pending'};}return a;
    });res.json(view(a));queue(req.mockUser,a);
  }));
  router.post('/attempts/:id/retry',limiter,wrap(async(req,res)=>{
    const a=await store.update(req.mockUser,req.params.id,a=>{if(!a)throw fail('Mock attempt not found.',404);if(a.status!=='submitted')throw fail('Finish the mock before reviewing scores.',409);if(a.grading?.status!=='processing')a.grading={status:'pending'};return a;});res.json(view(a));queue(req.mockUser,a);
  }));
  router.post('/attempts/:id/integrity',wrap(async(req,res)=>{
    const events=req.body?.events;if(!Array.isArray(events)||events.length>20||events.some(e=>!e||typeof e.id!=='string'||e.id.length>80||!['tab-hidden','window-blur','fullscreen-exit','fullscreen-required','external-paste-blocked','external-drop-blocked'].includes(e.reason)||!Number.isFinite(e.at)))throw fail('Invalid interruption record.');
    const a=await store.update(req.mockUser,req.params.id,a=>{if(!a)throw fail('Mock attempt not found.',404);for(const e of events)if(!a.integrity.events.some(x=>x.id===e.id)&&a.integrity.events.length<200)a.integrity.events.push({id:e.id,reason:e.reason,at:e.at,receivedAt:now()});return a;});res.json(a.integrity);
  }));
  router.use((error,req,res,next)=>error.type==='entity.too.large'?res.status(413).json({error:'The response recording is too large. Use a recording under 6 MB.'}):next(error));
  app.use('/api/speaking-mocks',router);
  app.get('/speaking-mock-audio/:id.mp3',wrap(async(req,res)=>{
    const q=bank.audioQuestions.find(q=>q.id===req.params.id&&q.audioSource)||randomPractice.audioQuestion(req.params.id);if(!q)throw fail('Prompt recording not found.',404);
    if(q.type==='rts'&&(q.promptAudioKey||req.query.prompt!==undefined)){
      const audio=require('./rts-prompts').requestedAudio(q.id,req.query.prompt);if(!audio)throw fail('Prompt recording not found.',404);
      res.type('audio/mpeg').set('Cache-Control',audio.versioned?'public,max-age=31536000,immutable':'public,max-age=3600').sendFile(audio.file);return;
    }
    // Unversioned URLs are retained for saved snapshots. New approved media has
    // its own immutable /practice-audio key and never changes this legacy file.
    const legacy=q.audioSource.folder==='approved'?{folder:'speaking',id:q.id}:q.audioSource;
    const file=path.join(__dirname,'content',legacy.folder==='speaking'?'speaking-audio':'writing-audio',legacy.id+'.mp3');
    await fs.access(file);res.type('audio/mpeg').set('Cache-Control','public,max-age=3600').sendFile(file);
  }));
  return {store,recoverOverall,progressive,deliveryReview,start:async()=>{await progressive.start();await deliveryReview.recover();if(!deliverySweep){deliverySweep=setInterval(()=>deliveryReview.recover().catch(()=>{}),15000);deliverySweep.unref?.();}},stop:async()=>{clearInterval(deliverySweep);deliverySweep=null;await progressive.stop();await deliveryReview.drain();},waitForJobs:async()=>{await Promise.allSettled([...jobs.values()]);await progressive.wait();await deliveryReview.drain();}};
}
module.exports={timing,reconcile,present,installSpeakingMock};
