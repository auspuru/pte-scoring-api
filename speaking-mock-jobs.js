'use strict';
const path=require('node:path'),report=require('./speaking-mock-report'),scoring=require('./speaking-scoring');
const {createJobs,createWorker,stage:runStage,disposition,hash}=require('./scoring-jobs');
const academy=require('./visual-academy-client');
const submission=require('./speaking-mock-submission');
const completion=require('./speaking-mock-completion');
const delivery=require('./speaking-delivery');
const fluency=require('./speaking-fluency');
const rtsContent=require('./situation-content-policy-developed');
const pearson=require('./speaking-pearson-content');
const {createWindow}=require('./speaking-assessment-window');
const VERSION='progressive-speaking-v1';
const RECOVERY_DELAYS=[600000,1800000,7200000,21600000];
const heldStages=row=>Object.entries(row.data.stages||{}).filter(([,stage])=>stage?.status==='needs_attention');
const contentValidationOnly=row=>{
  const stages=heldStages(row);
  return stages.length===1&&stages[0][0]==='content'&&stages[0][1].failure==='validation';
};
const automaticCycles=row=>(row.data.repairs||[]).filter(r=>r.operation.startsWith('automatic:')).length;
const NATIVE_AZURE_RECOVERY='native-azure-recovery-v3';
const canRetryOldAzureSetup=data=>data.nativeAzureStarted&&!data.nativeAzureCompleted&&
  data.stages?.azure?.failure==='provider'&&
  data.repairs?.some(repair=>repair.operation==='native-azure-recovery-v2');
function confirmedPartialAzure(data,response){
  const azure=response?.azure,stage=data.stages?.azure;
  const validation=stage?.failure==='validation'&&stage.detail?.code==='confirmed_delivery_validation';
  const queued=data.repairs?.some(repair=>repair.operation===NATIVE_AZURE_RECOVERY);
  const {missing}=report.deliveryTraits(response,'azure',data.fluencyPolicy,data.deliveryBandPolicy);
  const missingNativeTrait=delivery.prosodyPolicy(data.deliveryBandPolicy)&&data.nativeAzureCompleted&&
    (validation||queued)&&missing.length===1&&
    (missing[0]==='fluency'||data.deliveryBandPolicy===delivery.PRONSCORE_PROSODY_VERSION);
  return ((!data.nativeAzureStarted&&(validation||queued))||canRetryOldAzureSetup(data)||missingNativeTrait)
    &&!!fluency.contentVersionFor(data.fluencyPolicy)&&azure?.recordingHash===data.recordingHash&&missing.length===1;
}
const complete=a=>a?.status==='submitted'&&!require('./mock-result-review').held(a)&&!submission.blocked(a)&&report.summarize(a).azure.status==='assessed';
const identity=(a,index)=>hash({version:VERSION,id:a.id,index,recording:a.responses[index].recording.hash,question:a.questions[index],
  profile:a.assessmentProfile?.diBackend||'academy',...(a.assessmentProfile?.fluencyPolicy?{fluencyPolicy:a.assessmentProfile.fluencyPolicy}:{}),...prosodyProfile(a.assessmentProfile),
  ...(require('./speaking-intonation').isHolistic(a.assessmentProfile?.intonationPolicy)?{intonationPolicy:a.assessmentProfile.intonationPolicy}:{})});
const missing=(a,i)=>{const result=report.questionResult({...a,status:'submitted'},a.questions[i],a.responses[i],i,'azure');return !result.excluded&&result.total===null;};
const prosodyProfile=profile=>delivery.prosodyPolicy(profile?.deliveryBandPolicy)?{deliveryBandPolicy:profile.deliveryBandPolicy}:{};
function questionJob(question,response,index,profile,patch={}){
  return {index,recordingHash:response.recording.hash,questionHash:hash(question),diBackend:profile?.diBackend||'academy',
    ...(question.type==='rts'?{rtsContentPolicyVersion:rtsContent.forSavedQuestion(question,profile?.rtsContentPolicyVersion).rtsContentPolicyVersion}:{}),
    deliveryPolicy:profile?.deliveryPolicy||delivery.PREVIOUS_VERSION,...prosodyProfile(profile),
    ...(profile?.fluencyPolicy?{fluencyPolicy:profile.fluencyPolicy}:{}),
    ...(profile?.completionPolicy?{completionPolicy:profile.completionPolicy}:{}),patch,stages:{},version:VERSION};
}
function retainMarks(question,response,patch,policy,bandPolicy){
  const marks={...patch};
  if(report.validResponseContent(question,response,policy))delete marks.content;
  if(response?.transcriptionStatus==='assessed'||response?.transcript?.trim()){
    delete marks.transcript;
    delete marks.transcriptionStatus;
  }
  for(const provider of ['azure','gpt']){
    if(!marks[provider])continue;
    const prior=report.deliveryTraits(response,provider,policy,bandPolicy);
    if(prior.missing.length===0){delete marks[provider];continue;}
    const next={...marks[provider]};
    const incoming=report.deliveryTraits({...response,[provider]:next},provider,policy,bandPolicy);
    if(prior.missing.length<2&&prior.missing.every(name=>incoming[name]===null)){delete marks[provider];continue;}
    for(const name of ['pronunciation','fluency'])if(prior[name]!==null&&response[provider]?.[name])next[name]=response[provider][name];
    marks[provider]=next;
  }
  return marks;
}
// Retain only bounded diagnostic codes, never model prose or learner answers.
function contentRejection(value,question){
  const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v)?v:undefined;
  return {code:safe(value?.contentReviewIssue)||safe(value?.contentStatus)||'invalid-content',
    ...(safe(value?.scoringMode)?{mode:value.scoringMode}:{}),
    ...(question?{questionId:safe(question.id)||'unavailable',questionType:safe(question.type)||'unavailable',questionHash:hash(question),sourceFacts:Array.isArray(question.facts)?question.facts.length:0}:{})};
}
async function reviewPearsonContent(question,recording,grade=pearson.grade,{validationRetry=false,singleReview=false,timeoutMs,remainingTimeout,savedTranscript}={}){
  const review=require('./speaking-mock-reference-repair').prepare(question);
  const options={scoreRepeatTranscript:question.type==='rs',...(singleReview?{singleReview}:{}),
    ...(validationRetry?{validationRetry:true}:{}),...(timeoutMs?{timeoutMs}:{}),
    ...(savedTranscript?{savedTranscript}:{}),...(remainingTimeout?{remainingTimeout}:{})};
  const content=await grade(review.question,recording,options);
  return content&&review.reference?{...content,reviewReference:review.reference}:content;
}
async function reviewPearsonDelivery(question,response,{reviewFluency,now=Date.now,timeoutMs}={}){
  const {recording,content}=response;
  let failure;
  const review=reviewFluency||fluency.assessRecording;
  const result=await fluency.apply(recording,{fluency:{}},{
    question,transcript:content.transcript,policyVersion:fluency.QUICK_RECOVERY_VERSION,
    review:async(...args)=>{try{return await review(...args);}catch(error){failure=error;throw error;}},
    previous:response.azure,...(timeoutMs?{timeoutMs}:{})
  });
  if(failure)throw failure;
  return {...result,status:'assessed',recordingHash:recording.hash,assessedAt:now(),
    deliveryVersion:fluency.QUICK_RECOVERY_VERSION,deliveryProvider:'openai-pearson',
    pronunciation:report.pearsonPronunciation(response)};
}
function createMockJobs({pool,directory,store,transcribe,assessGpt,assessAzure,
  assessNativeAzure=assessAzure===delivery.assessRecording?require('./azure-continuous-delivery').assessRecording:assessAzure,
  reviewFluency,callModel,gradeResponse,gradePearsonContent,quietRecording=completion.quiet,academyClient=null,includeLegacy=true,now=Date.now}={}){
  const retryPolicy=require('./mock-recovery-policy');
  const retiredStages=(question,content)=>!academyClient||report.validContent(question,content)?['gpt','academy']:['gpt'];
  const knownDeliveryFailure=stage=>[429,500,502,503,504].includes(Number(stage.failure))||
    stage.failure==='validation'&&stage.detail?.code==='confirmed_delivery_validation';
  const stage=(ctx,name,call,options)=>runStage(ctx,name,()=>ctx.window.run(call,{
    provider:!['recording','fixture'].includes(name)
  }),{strictFailures:true,...options,...(ctx.data.instructorRetry||ctx.data.completionPolicy?.version===completion.VERSION?{maxAttempts:1}:{})});
  const jobs=createJobs({pool,directory:path.join(directory,'answer-jobs'),table:'speaking_answer_jobs',now});let cursor='',sweeping=false,sweeper;
  const deliveryFailure=value=>{
    const traits=Object.entries(value?.deliveryReviewFailures||{});
    if(!traits.length)return null;
    const issue=traits.find(([,failure])=>failure.uncertain)?.[1]||traits.find(([,failure])=>failure.blocked)?.[1]||traits[0][1];
    return {...issue,status:typeof issue.code==='number'?issue.code:undefined,traits:traits.map(([name])=>name)};
  };
  async function assessQuestion(saved,ctx){
    const remaining=()=>ctx.window.remaining();
    const d=ctx.data;
    if(!saved?.response?.recording||saved.response.recording.hash!==d.recordingHash||hash(saved.question)!==d.questionHash){
      await ctx.save(data=>{data.stages.recording={status:'needs_attention',failure:saved?.response?.recording?'saved-input-changed':'missing-recording'};});
      return {status:'needs_attention'};
    }
    const q=saved.question,original=saved.response,recording=original.recording;
    if(d.fluencyPolicy!==saved.profile?.fluencyPolicy||d.deliveryBandPolicy!==prosodyProfile(saved.profile).deliveryBandPolicy)return {status:'needs_attention'};
    const profile={assessmentProfile:saved.profile};
    const deliveryTraits=(value,provider)=>report.deliveryTraits(value,provider,d.fluencyPolicy,d.deliveryBandPolicy);
    const contentQuestion=rtsContent.forSavedQuestion(q,saved.profile?.rtsContentPolicyVersion);
    if(q.type==='rts'&&contentQuestion.rtsContentPolicyVersion!==(d.rtsContentPolicyVersion??rtsContent.LEGACY_VERSION))return {status:'needs_attention'};
    const available=[completion.VERSION,completion.REQUIRED_VERSION].includes(d.completionPolicy?.version)
      &&hash(saved.profile?.completionPolicy||null)===hash(d.completionPolicy);
    const requireAll=available&&d.completionPolicy.version===completion.REQUIRED_VERSION;
    if(report.validExclusion(d.assessmentExclusion,q,original,d.index,ctx.row.group_id))return{status:'ready'};
    const response=()=>({...original,...ctx.data.patch,recording});
    const contentValid=value=>report.validResponseContent(q,value,d.fluencyPolicy);
    const ready=()=>report.questionResult({...profile,status:'submitted'},q,response(),d.index,'azure').total!==null;
    const unavailableAudio=async reason=>{
      await ctx.save(data=>{data.patch.assessmentOutcome=completion.receipt(q,response(),reason,now());});
      return {status:reason==='quiet-audio'||requireAll&&reason==='unintelligible-audio'?'ready':'needs_attention'};
    };
    await ctx.save(data=>{for(const name of retiredStages(q,response().content))if(data.stages[name])data.stages[name]={...data.stages[name],status:'retired',retirement:'azure-only-v1'};});
    if(gradeResponse){await stage(ctx,'fixture',()=>gradeResponse(contentQuestion,recording,response()),{now,accept:(data,value)=>Object.assign(data.patch,retainMarks(q,response(),value,d.fluencyPolicy,d.deliveryBandPolicy)),valid:ready});return disposition(ctx.data,ready(),now);}
    if(available&&!response().transcript&&response().transcriptionStatus!=='assessed'&&!ctx.data.audioChecked){
      if(requireAll){
        const quiet=await stage(ctx,'recording',()=>quietRecording(recording),{now,valid:value=>typeof value==='boolean',accept:(data,value)=>{
          if(value===false)data.audioChecked=true;
        }});
        if(quiet===true)return unavailableAudio('quiet-audio');
        if(!ctx.data.audioChecked)return disposition(ctx.data,false,now);
      }else {
        try{if(await ctx.window.run(()=>quietRecording(recording)))return unavailableAudio('quiet-audio');await ctx.save(data=>{data.audioChecked=true;});}
        catch{return unavailableAudio('recording-unavailable');}
      }
    }
    const singleReview=fluency.contentVersionFor(d.fluencyPolicy);
    if(singleReview||d.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION){
      const savedBand=singleReview?saved.profile?.deliveryBandPolicy??delivery.STRICT_VERSION:delivery.STRICT_VERSION;
      const bandPolicy=reviewFluency===null&&delivery.contextualBands(savedBand)?delivery.STRICT_VERSION:savedBand;
      const useNative=singleReview&&typeof assessNativeAzure==='function'&&(ctx.data.nativeAzureStarted||
        confirmedPartialAzure(ctx.data,response())||(saved.profile?.nativeAzureFeedback&&delivery.strictAzurePolicy(bandPolicy)));
      const scoreNative=async()=>{
        const retryProsody=delivery.prosodyPolicy(d.deliveryBandPolicy)&&
          ctx.data.repairs?.some(repair=>repair.operation===NATIVE_AZURE_RECOVERY)&&!ctx.data.nativeProsodyRetried;
        if(ctx.data.nativeAzureCompleted&&!retryProsody&&!ctx.data.acousticReceipt||!deliveryTraits(response(),'azure').missing.length)return;
        await stage(ctx,'azure',async()=>{
          await ctx.save(data=>{data.nativeAzureStarted=true;if(retryProsody)data.nativeProsodyRetried=true;});
          return assessNativeAzure(recording,{question:q,intonationPolicy:saved.profile?.intonationPolicy,bandPolicy,nativeFeedback:true,contentIndependent:true,timeoutMs:remaining(),
            acousticReceipt:ctx.data.acousticReceipt,
            checkpointAcoustic:receipt=>ctx.save(data=>{data.acousticReceipt=receipt;})});
        },{now,accept:(data,value)=>{
          if(!value)return;
          delete data.acousticReceipt;
          data.nativeAzureCompleted=true;
          if(value.nativeFeedback)data.patch.azureNativeDiagnostics={...value.nativeFeedback,recordingHash:recording.hash};
          Object.assign(data.patch,retainMarks(q,response(),{azure:{...value,status:'assessed',recordingHash:recording.hash,assessedAt:now()}},d.fluencyPolicy,d.deliveryBandPolicy));
        },valid:()=>!deliveryTraits(response(),'azure').missing.length,
        validationDetail:()=>({code:'confirmed_delivery_validation',traits:deliveryTraits(response(),'azure').missing})});
      };
      if(useNative&&hash(Buffer.from(recording.data||'','base64'))!==recording.hash)return {status:'needs_attention'};
      const nativeTask=useNative?scoreNative():null;
      const objective=requireAll&&singleReview&&['ra','rs'].includes(q.type);
      if((objective||reviewFluency===null)&&!contentValid(response())){
        if(hash(Buffer.from(recording.data||'','base64'))!==recording.hash){await nativeTask;return {status:'needs_attention'};}
        if(response().transcriptionStatus!=='assessed')await stage(ctx,'transcription',()=>transcribe(recording,{timeoutMs:remaining()}),{
          now,valid:value=>typeof value==='string'&&value.length<=6000,accept:(data,value)=>{
            if(typeof value==='string'&&value.length<=6000){
              data.patch.transcript=scoring.tokens(value).length?value.trim():'';
              data.patch.transcriptionStatus='assessed';
            }
          }
        });
        if(response().transcriptionStatus!=='assessed'){await nativeTask;return disposition(ctx.data,false,now);}
        if(!response().transcript?.trim()){await nativeTask;return unavailableAudio('unintelligible-audio');}
        if(objective){
          const transcript=response().transcript, mark=scoring.exact(q,transcript,{requireMeaningfulRepeat:true});
          await ctx.save(data=>{data.patch.content={...mark,transcript,version:singleReview,status:'assessed',
            scoringMode:'deterministic-transcript',contentStatus:'assessed',recordingHash:recording.hash,
            contentReview:{method:'blind-transcript-exact',marks:[mark.total]}};});
          if(!contentValid(response())){await nativeTask;return {status:'needs_attention'};}
        }
      }
      const validationRetry=ctx.data.stages.content?.validationRetry===true;
      const savedTranscript=reviewFluency===null?{recordingHash:recording.hash,text:response().transcript}:undefined;
      const scoreContent=()=>contentValid(response())?undefined:stage(ctx,'content',()=>reviewPearsonContent(contentQuestion,recording,gradePearsonContent,{
        validationRetry,singleReview,timeoutMs:remaining(),remainingTimeout:remaining,savedTranscript}),{
        now,valid:value=>contentValid({content:value,recording}),accept:(data,value)=>{
          if(contentValid({content:value,recording})){
            Object.assign(data.patch,{content:value,transcript:value.transcript,transcriptionStatus:'assessed'});
            delete data.contentRejection;
          }else data.contentRejection=contentRejection(value,q);
        }
      });
      if(nativeTask){
        await Promise.all([scoreContent(),nativeTask]);
        // Native audio and independent content are scored concurrently. Only
        // compare their transcripts after both receipts match the recording.
        const current=response();
        if(require('./speaking-intonation').isHolistic(saved.profile?.intonationPolicy)&&
            contentValid(current)&&current.azure?.recordingHash===recording.hash&&current.azure.voiceReview){
          const reviewed=structuredClone(current.azure);
          require('./speaking-intonation').confirmRestarts(reviewed,current.content.transcript);
          if(reviewed.fluency?.intonation?.restart&&!current.azure.fluency?.intonation?.restart)
            await ctx.save(data=>{data.patch.azure=reviewed;});
        }
        return disposition(ctx.data,ready(),now);
      }
      await scoreContent();
      if(contentValid(response())&&response().content.total>0){
        const traits=deliveryTraits(response(),'azure'),pronunciation=report.pearsonPronunciation(response());
        if(singleReview||reviewFluency===null){
          const azure=response().azure;
          // Reuse a partial contextual review only when its Azure evidence
          // belongs to this recording and its cached marks match the report.
          const previousReview=traits.missing.length===1&&!traits.manualTraits.length&&
            azure?.deliveryProvider==='azure-speech-pronunciation'&&azure.recordingHash===recording.hash&&
            azure.deliveryVersion===bandPolicy&&azure.deliveryEvidence?.sufficient===true&&azure.reviewEvidence?.azure&&
            ['pronunciation','fluency'].every(name=>azure[name]&&(azure[name].score??null)===traits[name])
            ?azure:undefined;
          const coverageBlocks=()=>!delivery.contextualBands(bandPolicy)&&
            response().azure?.deliveryEvidence?.fluencyCoverageHold===true;
          if(traits.missing.length)await stage(ctx,'azure',()=>assessAzure(recording,{
            question:q,transcript:response().content.transcript,transcribe,contentIndependent:true,acousticEvidence:true,timeoutMs:remaining(),remainingTimeout:remaining,strictReviewErrors:true,
            intonationPolicy:saved.profile?.intonationPolicy,bandPolicy,previousReview,chunkCache:ctx.data.azureChunks||{},
            checkpointChunk:(key,value)=>ctx.save(data=>{data.azureChunks||={};data.azureChunks[key]={...data.azureChunks[key],...value};})
          }),{
            now,resultFailure:deliveryFailure,accept:(data,value)=>{
              if(value)Object.assign(data.patch,retainMarks(q,response(),{azure:{...value,status:'assessed',recordingHash:recording.hash,assessedAt:now()}},d.fluencyPolicy,d.deliveryBandPolicy));
            },
            valid:()=>ready()||coverageBlocks(),
            validationDetail:()=>({code:'confirmed_delivery_validation',traits:deliveryTraits(response(),'azure').missing})
          });
          if(!ready()&&coverageBlocks())return {status:'needs_attention'};
          return disposition(ctx.data,ready(),now);
        }
        if(traits.fluency===null){
          // Keep this stage key so instructor retry can find the existing delivery receipt.
          await stage(ctx,'azure',()=>reviewPearsonDelivery(q,response(),{reviewFluency,now,timeoutMs:remaining()}),{
            now,accept:(data,value)=>Object.assign(data.patch,retainMarks(q,response(),{azure:value},d.fluencyPolicy,d.deliveryBandPolicy)),
            valid:()=>deliveryTraits(response(),'azure').fluency!==null
          });
        }else if(traits.pronunciation===null&&pronunciation){
          await ctx.save(data=>{data.patch.azure={...response().azure,pronunciation};});
        }
        if(deliveryTraits(response(),'azure').fluency!==null&&!pronunciation)return {status:'needs_attention'};
      }
      return disposition(ctx.data,ready(),now);
    }
    if(!response().transcript&&response().transcriptionStatus!=='assessed')await stage(ctx,'transcription',()=>transcribe(recording,{timeoutMs:remaining()}),{now,valid:v=>typeof v==='string',accept:(data,v)=>{if(typeof v==='string'){data.patch.transcript=v;data.patch.transcriptionStatus='assessed';}}});
    if(response().transcriptionStatus!=='assessed'&&!response().transcript)return disposition(ctx.data,false,now);
    if(available&&!response().transcript?.trim()&&!contentValid(response()))return unavailableAudio('unintelligible-audio');
    const text=response().transcript||'',tasks=[];
    const contentGated=()=>report.validContent(q,response().content)&&response().content.total===0;
    if(academyClient&&q.type==='di'&&text.trim()&&d.diBackend!=='portal-gpt'){
      if(!report.validContent(q,response().content))tasks.push((async()=>{
        try{
          if(!ctx.data.remote&&ctx.data.remotePrepared){try{const found=await academyClient.poll(ctx.data.remotePrepared,recording.hash,{remainingTimeout:remaining});if(found.inputReady!==false||found.status==='ready')await ctx.save(data=>{data.remote=data.remotePrepared;});}catch(error){if(error.status!==404)throw error;}}
          if(!ctx.data.remote){const requested=ctx.data.remotePrepared&&ctx.data.remoteRequest?.requested||['content'];
            const id=hash({job:ctx.row.id,requested});await ctx.save(data=>{data.remoteRequest={id,requested};});
            const receipt=await academyClient.submit({id,requested,question:q,recording,transcript:text,expected:ctx.data.remotePrepared,remainingTimeout:remaining,onPrepared:receipt=>ctx.save(data=>{data.remotePrepared=receipt;})});await ctx.save(data=>{data.remote=receipt;});}
          const remote=await academyClient.poll(ctx.data.remote,recording.hash,{remainingTimeout:remaining});
          await ctx.save(data=>{const content=academy.contentResult(remote.content,remote.feedback);if(content)data.patch.content=content;data.remoteStatus=remote.status;data.remoteFailures=(remote.failures||[]).filter(f=>f.stage==='content');data.stages.academy={status:content?'ready':data.remoteFailures.length?'needs_attention':'waiting'};});
        }catch(error){await ctx.save(data=>{const attempts=(data.stages.academy?.attempts||0)+1;data.stages.academy={status:attempts>=(ctx.data.instructorRetry?1:5)||[400,401,403,409].includes(error.status)?'needs_attention':'retry_wait',attempts,failure:'academy_transport',code:error.status||503,nextAt:now()+Math.min(60000,5000*attempts)};});}
      })());
    }else{
      if(!report.validContent(q,response().content))tasks.push(stage(ctx,'content',async()=>{
        const review=require('./speaking-mock-reference-repair').prepare(contentQuestion);
        let uncertain;
        // The legacy grader can repair validation failures, but an unconfirmed
        // paid request must be held by the durable stage before it is repeated.
        const model=typeof callModel==='function'?async(prompt,context)=>{
          if(uncertain)throw uncertain;
          try{return await callModel(prompt,{...context,timeoutMs:remaining()});}
          catch(error){if(retryPolicy.failure(error||{}).uncertain)uncertain=error;throw error;}
        }:callModel;
        const value=await scoring.grade(review.question,text,model,{academyDescribeImage:true});
        if(uncertain)throw uncertain;
        return review.reference?{...value,reviewReference:review.reference}:value;
      },{now,valid:v=>report.validContent(q,v),accept:(data,v)=>{if(report.validContent(q,v)){data.patch.content=v;delete data.contentRejection;}else data.contentRejection=contentRejection(v);}}));
    }
    if(!contentGated()&&deliveryTraits(response(),'azure').missing.length)tasks.push(stage(ctx,'azure',async()=>{
      const baseline=await assessAzure(recording,{question:q,transcript:text,transcribe,contentIndependent:true,timeoutMs:remaining(),remainingTimeout:remaining,strictReviewErrors:true,
        bandPolicy:d.deliveryPolicy||delivery.PREVIOUS_VERSION,chunkCache:ctx.data.azureChunks||{},checkpointChunk:(key,value)=>ctx.save(data=>{data.azureChunks||={};data.azureChunks[key]={...data.azureChunks[key],...value};})});
      return fluency.supportedVersion(d.fluencyPolicy)
        ?fluency.apply(recording,baseline,{question:q,transcript:text,policyVersion:d.fluencyPolicy,review:reviewFluency,previous:response().azure,timeoutMs:remaining()}):baseline;
    },{now,resultFailure:deliveryFailure,accept:(data,v)=>{
      if(v)Object.assign(data.patch,retainMarks(q,response(),{azure:{...v,status:'assessed',recordingHash:recording.hash,assessedAt:now()}},d.fluencyPolicy,d.deliveryBandPolicy));
    },valid:()=>!deliveryTraits(response(),'azure').missing.length}));
    await Promise.allSettled(tasks);
    return disposition(ctx.data,ready(),now);
  }
  const worker=createWorker({store:jobs,now,concurrency:3,onSettled:row=>publish(row.owner,row.group_id),run:async ctx=>{
    ctx.window=createWindow({now,startedAt:Number(ctx.row.updated_at)});
    const saved=await ctx.window.run(()=>store.getResponse(ctx.row.owner,ctx.row.group_id,ctx.data.index));
    if(saved&&completion.cutoffMatches(ctx.row.group_id,ctx.data.index,saved.question,saved.response,saved.profile))
      return {status:'ready'};
    return assessQuestion(saved,ctx);
  }});
  async function assessCurrent({owner,id,question,recording,index,profile,checkpoint,resume,window=createWindow({now})}){
    const response={recording},data=questionJob(question,response,index,profile);
    if(resume){
      const saved=resume.data;
      if(!saved||saved.recordingHash!==data.recordingHash||saved.questionHash!==data.questionHash||hash(saved.completionPolicy||null)!==hash(data.completionPolicy||null)||saved.fluencyPolicy!==data.fluencyPolicy)throw Object.assign(Error('Saved reassessment checkpoint changed.'),{status:409});
      Object.assign(data,structuredClone(saved));
      for(const name of resume.stages)data.stages[name]={status:'pending',attempts:0};
    }
    // Persist this explicit assessment's stages in its proposal. The normal
    // job store and saved grades remain independent of the proposal.
    data.instructorRetry=true;
    const ctx={row:{owner,group_id:id},data,window,async save(change){change(data);await checkpoint(data);}};
    const {status}=await assessQuestion({question,response,profile},ctx);
    return {status,patch:data.patch,stages:data.stages};
  }
  function canRecover(a,row,held=heldStages(row)){
    if(Object.values(row.data.stages||{}).some(stage=>stage?.status==='calling'||stage?.failure==='uncertain_provider_outcome'))return false;
    const localRetry=(name,stage)=>name==='azure'&&stage.failure==='ACOUSTIC_RETRY'&&
      row.data.acousticReceipt?.recordingHash===row.data.recordingHash&&
      row.data.acousticReceipt?.policy===a.assessmentProfile?.intonationPolicy&&
      Array.isArray(row.data.acousticReceipt?.segments);
    if(!held.length||held.some(([name,stage])=>!localRetry(name,stage)&&(retryPolicy.failure({status:stage.code||stage.failure,code:stage.detail?.code,uncertain:stage.failure==='uncertain_provider_outcome'}).blocked
      ||a.assessment?.recoveryFromPublication&&stage.failure!=='validation'&&![500,502,503,504].includes(Number(stage.code||stage.failure))
      ||a.assessment?.recoveryFromPublication&&name==='azure'&&row.data.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION&&stage.failure==='validation'
      ||name==='azure'&&(!knownDeliveryFailure(stage)||row.data.patch?.azure?.deliveryEvidence?.sufficient===false||row.data.nativeAzureCompleted))))return false;
    return !held.some(([name])=>name==='academy')||!(row.data.remoteFailures||[]).some(f=>
      f.uncertain||f.code==='uncertain_provider_outcome'||!f.retryable&&![429,500,502,503,504].includes(Number(f.code||f.status)));
  }
  function canRecoverNative(a,row,held=heldStages(row)){
    if(typeof assessNativeAzure!=='function')return false;
    const {index,recordingHash,questionHash,fluencyPolicy,patch}=row.data;
    const question=a.questions[index],response=a.responses[index];
    return a.status==='submitted'&&row.status==='needs_attention'&&!row.data.repairs?.some(repair=>repair.operation===NATIVE_AZURE_RECOVERY)&&
      !require('./mock-result-review').held(a)&&
      !completion.pendingCurrentReview(a)&&!row.data.assessmentExclusion&&!report.exclusionFor(a,question,index)&&
      held.length===1&&held[0][0]==='azure'&&
      (canRecover(a,row,held)||
        (delivery.prosodyPolicy(row.data.deliveryBandPolicy)&&held[0][1].failure==='validation'||canRetryOldAzureSetup(row.data))&&
        !Object.values(row.data.stages).some(stage=>stage?.status==='calling'||stage?.failure==='uncertain_provider_outcome'))&&question&&
      response?.recording?.hash===recordingHash&&hash(question)===questionHash&&
      confirmedPartialAzure(row.data,{...response,...retainMarks(question,response,patch,fluencyPolicy,row.data.deliveryBandPolicy)});
  }
  async function recoverHeld(uid,a){
    const review=require('./mock-result-review'),onHold=review.held(a);
    if(onHold){
      if(a.instructorReview.publication||a.instructorReview.rounds?.some(round=>!round.completedAt))return;
      try{review.verify(require('./speaking-mock-deadline-release').candidate(a,await hydrate(uid,a)), 'speaking');}
      catch{return;}
    }
    for(const row of await jobs.list(uid,a.id)){
      if(row.status!=='needs_attention'||row.data.assessmentExclusion||report.exclusionFor(a,a.questions[row.data.index],row.data.index))continue;
      const held=heldStages(row);
      const nativeRecovery=!onHold&&canRecoverNative(a,row,held);
      const cycles=automaticCycles(row);
      // Bring the first two known-safe retries inside the ten-minute target.
      // Approval and uncertain-provider checks below still govern eligibility.
      const expedited=!onHold&&!a.practiceSet&&a.status==='submitted'&&Number.isFinite(a.finishedAt);
      const delay=nativeRecovery?0:(contentValidationOnly(row)||expedited)&&cycles<2?[60000,180000][cycles]:RECOVERY_DELAYS[cycles];
      if(delay===undefined||Number(row.updated_at)+delay>now())continue;
      if(!nativeRecovery&&!canRecover(a,row,held))continue;
      const stages=held.map(([name])=>name),operation=nativeRecovery?NATIVE_AZURE_RECOVERY:'automatic:'+cycles;
      try{
        if(onHold){
          if(!stages.includes('academy'))await jobs.retry(uid,row.id,{stages,operation,acknowledgeUncertain:false});
        }else if(nativeRecovery)await retryNativeAzure(uid,a,row);
        else await repair(uid,a.id,{jobId:row.id,stages,operation,acknowledgeUncertain:false});
      }
      catch(error){if(error.status!==409)console.warn('[speaking-jobs] Deferred recovery will resume.');}
    }
  }
  async function retryNativeAzure(uid,attempt,row){
    if(!attempt||!row||row.group_id!==attempt.id||!canRecoverNative(attempt,row))
      throw Object.assign(Error('This saved Azure response is not eligible for a missing-mark retry.'),{status:409});
    await jobs.retry(uid,row.id,{stages:['azure'],operation:NATIVE_AZURE_RECOVERY});
    await worker.wake();
    return {status:'queued',jobId:row.id};
  }
  async function resumeExhaustedReview(uid,a){
    const review=require('./mock-result-review');
    const exhausted=current=>current?.status==='submitted'&&!submission.blocked(current)&&review.held(current)
      &&!current.instructorReview.publication;
    if(!exhausted(a))return a;
    return store.update(uid,a.id,async current=>{
      if(!exhausted(current))return current;
      const byId=new Map((await jobs.list(uid,a.id)).map(row=>[row.id,row]));
      const hydrated=await hydrate(uid,current);
      const plan=review.speakingPlan(current,hydrated,[...byId.values()],now());
      if(plan.busy||plan.integrityIssue)return current;
      try{review.verify(require('./speaking-mock-deadline-release').candidate(current,hydrated),'speaking');}
      catch{return current;}
      if(!reviewReady(current,hydrated)){
        if(current.instructorReview.rounds?.length!==review.LIMIT)return current;
        const eligible=new Map(plan.questions.flatMap(question=>{
          const row=byId.get(question.jobId);
          // The review plan already verifies the owner-scoped question and recording hashes.
          return question.retryable&&row&&row.data.fluencyPolicy===current.assessmentProfile?.fluencyPolicy
            &&question.stages.includes('content')&&canRecover(current,row)
            &&automaticCycles(row)<RECOVERY_DELAYS.length?[[row.id,row]]:[];
        }));
        if(!eligible.size)return current;
        let replayed=false;
        for(const round of current.instructorReview.rounds)for(const target of round.targets||[]){
          const row=eligible.get(target.jobId);
          if(!row||target.stages.length!==1||target.stages[0]!=='content'||row.data.stages.content?.status!=='needs_attention'
            ||row.data.repairs?.some(repair=>repair.operation===target.operation))continue;
          await jobs.retry(uid,row.id,{...target,instructorRetry:true,acknowledgeUncertain:false});
          eligible.delete(row.id);
          replayed=true;
        }
        // The original, already authorised round may have been saved just before a restart.
        if(replayed)return current;
      }
      const original=current.instructorReview;
      current.instructorReviewHistory||={};
      current.instructorReviewHistory[original.operation]={...original,resumedAt:now()};
      delete current.instructorReview;
      return current;
    });
  }
  async function reopenIncomplete(uid,a,row){
    const data=row.data,index=data.index,q=a.questions[index],response=a.responses[index];
    if(row.status!=='ready'||row.owner!==uid||row.group_id!==a.id||data.assessmentExclusion||!completion.active(a)
      ||hash(data.completionPolicy||null)!==hash(a.assessmentProfile.completionPolicy)
      ||!q||data.questionHash!==hash(q)||!response?.recording||data.recordingHash!==response.recording.hash
      ||data.fluencyPolicy!==a.assessmentProfile.fluencyPolicy)return;
    const candidate={...response,...retainMarks(q,response,data.patch,data.fluencyPolicy,data.deliveryBandPolicy)};
    if(!completion.validOutcome(q,candidate)||completion.quietOutcome(q,candidate)
      ||report.questionResult(a,q,candidate,index,'azure').total!==null)return;
    const academyStage=data.stages?.academy;
    const poll=academyClient&&data.remote&&academyStage?.status==='waiting';
    const transportRetry=academyClient&&academyStage?.status==='retry_wait'&&[500,502,503,504].includes(academyStage.code);
    const retiredAcademy=!academyClient&&academyStage&&academyStage.status!=='retired';
    const otherHeld=Object.entries(data.stages||{}).some(([name,stage])=>name!=='academy'&&['calling','needs_attention'].includes(stage?.status));
    await jobs.reopenSpeakingJob(row,!otherHeld&&(poll||transportRetry||retiredAcademy)
      ?{status:'retry_wait',runAfter:retiredAcademy?now():Math.max(now(),academyStage.nextAt||0)}
      :{status:'needs_attention'});
  }
  async function repair(uid,id,body={}){
    if(body.mode==='native-azure-recovery-v1')return retryNativeAzure(uid,await store.get(uid,id,{omitMockAudio:true}),await jobs.get(uid,body.jobId));
    if(body.mode==='score-deadline')return scoreDeadline(uid,id,body);
    if(body.mode==='instructor-review')return reviewAction(uid,id,body);
    if(body.mode==='release-deadline')return releaseDeadline(uid,id,body);
    if(require('./mock-result-review').held(await store.get(uid,id)))
      throw Object.assign(Error('Use the instructor review controls for this report.'),{status:409});
    const {jobId,stage:stageName,stages:stageNames,operation,acknowledgeUncertain=false}=body;
    const row=await jobs.get(uid,jobId);
    if(!row||row.group_id!==id)throw Object.assign(Error('Job not found.'),{status:404});
    const attempt=await store.get(uid,id);
    if(row.data.assessmentExclusion||attempt&&report.exclusionFor(attempt,attempt.questions[row.data.index],row.data.index))
      throw Object.assign(Error('This question is excluded from the overall assessment.'),{status:409});
    const selected=stageNames||[stageName];
    if(!Array.isArray(selected)||!selected.length||selected.length>6||selected.some(name=>!['recording','transcription','content','azure','academy'].includes(name)))
      throw Object.assign(Error('Invalid repair stage.'),{status:400});
    if(academyClient&&selected.includes('academy')&&row.data.remote&&row.data.remoteFailures?.length){
      const remote=await academyClient.poll(row.data.remote,row.data.recordingHash);
      if(remote.inputReady===false){
        const saved=await store.getResponse(uid,id,row.data.index);
        await academyClient.submit({id:row.data.remote.id,requested:row.data.remoteRequest.requested,question:saved.question,
          recording:saved.response.recording,transcript:row.data.patch.transcript||saved.response.transcript,expected:row.data.remote});
      }
      await academyClient.retry(row.data.remote,{stages:row.data.remoteFailures.map(f=>f.stage),operation,acknowledgeUncertain});
    }
    await jobs.retry(uid,jobId,{stages:selected,operation,acknowledgeUncertain});
    await worker.wake();
    return {status:'queued',jobId};
  }
  async function ensure(uid,a){
    if(!a||completion.pendingCurrentReview(a))return;
    if(completion.deadlineDue(a,now())&&!complete(a))return publish(uid,a.id,a);
    if(a.lease?.expiresAt>now())return;
    a=await resumeExhaustedReview(uid,a);
    if(require('./mock-result-review').held(a)){await recoverHeld(uid,a);await worker.wake();return;}
    if(a.status==='submitted'&&a.assessment?.status==='ready'){
      if(submission.blocked(a)||complete(a))return;
      a=await store.update(uid,a.id,current=>{
        if(current.status==='submitted'&&current.assessment?.status==='ready'&&!submission.blocked(current)&&!complete(current)
          &&!require('./mock-result-review').held(current)&&!(current.lease?.expiresAt>now())){
          current.assessment.status='processing';
          current.assessment.recoveryFromPublication=true;
          current.grading={...current.grading,status:'pending'};
        }
        return current;
      });
      if(a.assessment?.status==='ready'||a.lease?.expiresAt>now())return;
    }
    const previousJobs=a.assessment?.recoveryFromPublication?new Map((await jobs.list(uid,a.id)).map(row=>[row.id,row])):null;
    for(let i=0;i<a.questions.length;i++){const r=a.responses[i];if(a.questions[i].type==='intro'||!r?.recording||!missing(a,i))continue;
    const id=identity(a,i);
    if(previousJobs&&!previousJobs.has(id))continue;
    const patch={};for(const name of ['transcript','transcriptionStatus','content','gpt','azure'])if(r[name]!=null)patch[name]=r[name];
    const profile={...a.assessmentProfile,completionPolicy:completion.active(a)?a.assessmentProfile.completionPolicy:null};
    const row=previousJobs?.get(id)||await jobs.enqueue({id,owner:uid,groupId:a.id,inputHash:hash({recording:r.recording.hash,question:a.questions[i]}),data:questionJob(a.questions[i],r,i,profile,patch)});
    await reopenIncomplete(uid,a,row);
    await jobs.retire(uid,row.id,retiredStages(a.questions[i],{...a.responses[i],...row.data.patch}.content));
  }await recoverHeld(uid,a);await publish(uid,a.id);await worker.wake();}
  async function hydrate(uid,a,savedRows){if(!a)return a;const result=structuredClone(a),rows=savedRows??await jobs.list(uid,a.id);for(const row of rows){const d=row.data,i=d?.index;if(!a.questions[i]||!a.responses?.[i]?.recording?.hash||completion.replacement(a,i)||completion.excludedAtCutoff(a,i)||a.responses[i].recording.hash!==d.recordingHash||hash(a.questions[i])!==d.questionHash||d.fluencyPolicy!==a.assessmentProfile?.fluencyPolicy||d.deliveryBandPolicy!==prosodyProfile(a.assessmentProfile).deliveryBandPolicy)continue;
    Object.assign(result.responses[i],retainMarks(a.questions[i],result.responses[i],d.patch,d.fluencyPolicy,d.deliveryBandPolicy));}
    return result;
  }
  async function reviewAction(uid,id,body){
    const saved=await store.update(uid,id,async a=>{
      if(!a)throw Object.assign(Error('Mock attempt not found.'),{status:404});
      if(typeof body.operation==='string'&&Object.values(a.instructorReviewHistory||{}).some(previous=>
        previous.operation===body.operation||previous.rounds.some(round=>round.operation===body.operation)))
        throw Object.assign(Error('Automatic scoring has resumed for this attempt.'),{status:409});
      const hydrated=await hydrate(uid,a);
      const publishing=body.action==='publish'&&!(a.instructorReview?.status==='published'&&a.instructorReview.publication?.operation===body.operation);
      const hold=()=>Object.assign(Error('Final results require every response to be assessed or confirmed too quiet.'),{status:409});
      if(publishing&&!reviewReady(a,hydrated))throw hold();
      const next=require('./mock-result-review').applySpeaking(a,hydrated,await jobs.list(uid,id),body,now());
      if(publishing&&next.instructorReview.publication.questionIds.length)throw hold();
      return next;
    });
    if(body.action==='analyse'){
      for(const round of saved.instructorReview.rounds)if(!round.completedAt)for(const target of round.targets){
        const row=await jobs.get(uid,target.jobId);if(row?.data.repairs?.some(r=>r.operation===target.operation))continue;
        if(academyClient&&target.stages.includes('academy')&&row.data.remote&&row.data.remoteFailures?.length){
          const remote=await academyClient.poll(row.data.remote,row.data.recordingHash);
          if(remote.inputReady===false){const saved=await store.getResponse(uid,id,row.data.index);await academyClient.submit({id:row.data.remote.id,requested:row.data.remoteRequest.requested,question:saved.question,recording:saved.response.recording,transcript:row.data.patch.transcript||saved.response.transcript,expected:row.data.remote});}
          if(remote.status!=='ready')await academyClient.retry(row.data.remote,{stages:row.data.remoteFailures.map(f=>f.stage),operation:target.operation,acknowledgeUncertain:false});
        }
        await jobs.retry(uid,target.jobId,{...target,instructorRetry:true,acknowledgeUncertain:false});
      }
      await worker.wake();
    }
    return api.diagnostics(uid,id);
  }
  async function scoreDeadline(uid,id,body){
    await store.update(uid,id,async a=>{if(!a)throw Object.assign(Error('Mock attempt not found.'),{status:404});return require('./speaking-mock-deadline-score').apply(a,await hydrate(uid,a),await jobs.list(uid,id),body,now());});
    return api.diagnostics(uid,id);
  }
  async function releaseDeadline(uid,id,body){
    await store.update(uid,id,async a=>{
      if(!a)throw Object.assign(Error('Mock attempt not found.'),{status:404});
      if(!submission.validRelease(a))throw Object.assign(Error('Unattempted questions cannot be excluded. Use the saved continuation or deadline scoring controls.'),{status:409});
      return require('./speaking-mock-deadline-release').apply(a,await hydrate(uid,a),await jobs.list(uid,id),body,now());
    });
    return api.diagnostics(uid,id);
  }
  async function publish(uid,id,attempt){
    const a=attempt??await store.get(uid,id,{omitMockAudio:true});
    if(!a||require('./mock-result-review').held(a)||completion.pendingCurrentReview(a)||a.status!=='submitted'||a.assessment?.status==='ready'&&complete(a))return a;
    const candidate=await hydrate(uid,a);
    if(!complete(candidate)&&!completion.deadlineDue(a,now()))return a;
    let published=false;const saved=await store.update(uid,id,current=>{published=false;
      if(current.status!=='submitted'||require('./mock-result-review').held(current)||completion.pendingCurrentReview(current)||current.assessment?.status==='ready'&&complete(current)
        ||current.finishedAt!==candidate.finishedAt||hash(current.questions)!==hash(candidate.questions)||hash(current.assessmentProfile||null)!==hash(candidate.assessmentProfile||null))return current;
      for(let i=0;i<current.questions.length;i++){
        const patch=candidate.responses[i],response=current.responses[i];
        if(!patch||!response||response.recording?.hash!==patch.recording?.hash)continue;
        const {recording,manualDeliveryOverrides,...marks}=patch;
        Object.assign(response,retainMarks(current.questions[i],response,marks,current.assessmentProfile?.fluencyPolicy,current.assessmentProfile?.deliveryBandPolicy));
      }
      // Publish the remaining verified marks and exclusions in one write.
      // A concurrent worker must see the same frozen report on its next CAS.
      report.closePending(current,now());
      if(complete(current)){current.grading={status:'complete'};current.assessment={...current.assessment,status:'ready',version:VERSION,publishedAt:now()};delete current.lease;published=true;}return current;});
    if(published){const scores=report.summarize(saved);console.info('[speaking-mock-published]',JSON.stringify({attemptId:id,questionCount:saved.questionCount,provider:scores.provider,azure:scores.azure.overallScore,accountedFor:scores.azure.assessedCount+scores.azure.excludedCount,assessedCount:scores.azure.assessedCount,excludedCount:scores.azure.excludedCount}));}
    return saved;
  }
  async function status(uid,a,{hydrated,storedRows}={}){
    if(require('./mock-result-review').held(a)){
      const candidate=hydrated??await hydrate(uid,a),progress=report.assessmentProgress(candidate,now());
      return {status:'awaiting-instructor',ready:false,accountedFor:progress.assessedCount+progress.excludedCount,total:a.questionCount,delayed:true,...progress};
    }
    if(submission.blocked(a))return submission.progress(a);
    if(a.status==='submitted'&&complete(a))return {status:'ready',ready:true,accountedFor:a.questionCount,total:a.questionCount,...report.assessmentProgress(a,now())};
    const candidate=hydrated??await hydrate(uid,a),rows=storedRows??await jobs.list(uid,a.id);
    const progress=report.assessmentProgress(candidate,now());
    const held=rows.some(row=>row.status==='needs_attention'&&!report.exclusionFor(candidate,candidate.questions[row.data.index],row.data.index));
    return {status:held?'delayed':'preparing',ready:false,accountedFor:progress.assessedCount+progress.excludedCount,
      total:a.questionCount,delayed:held||progress.delayedItems.length>0,...progress};
  }
  async function sweep(){
    if(sweeping)return;
    sweeping=true;
    try{
      const rows=await store.scanForScoring(cursor,20,{includePrematureSpeaking:true});
      cursor=rows.length?rows.at(-1).data.id:'';
      for(const {username,data} of rows){
        if(!includeLegacy&&data.assessmentProfile?.mode!=='progressive-v1')continue;
        try{
          const attempt=submission.due(data,now())
            ?await store.update(username,data.id,current=>submission.reconcile(current,now()))
            :data;
          await ensure(username,attempt);
        }catch(error){
          if(error.status!==409)console.warn('[speaking-jobs] Saved attempt recovery will retry.');
        }
      }
    }finally{sweeping=false;}
  }
  const sweepInBackground=()=>sweep().catch(()=>console.warn('[speaking-jobs] Recovery scan will retry.'));
  function reviewReady(a,hydrated){
    const candidate=require('./speaking-mock-deadline-release').candidate(a,hydrated);
    return !submission.blocked(candidate)&&report.summarize(candidate).azure.status==='assessed';
  }
  function diagnosticsAttempt(saved){
    const fields=['pending','missing','unattempted'];
    const validQuestions=Array.isArray(saved.questions)&&saved.questions.every(question=>question&&typeof question.type==='string');
    const validResponses=Array.isArray(saved.responses);
    const validSubmission=fields.every(field=>saved.submission?.[field]==null||Array.isArray(saved.submission[field]));
    const submission=saved.submission&&!validSubmission?{...saved.submission}:saved.submission;
    if(!validSubmission)for(const field of fields){if(!Array.isArray(submission[field]))submission[field]=[];}
    const attempt={...saved,submission,questions:validQuestions?saved.questions:[],responses:validResponses?saved.responses:[]};
    return {attempt,verifiable:validQuestions&&validResponses&&validSubmission};
  }
  function questionDiagnostics(attempt,verifiable){
    let number=0,unavailable=false;
    const questions=attempt.questions.flatMap((question,index)=>{
      if(question.type==='intro')return [];
      const response=attempt.responses[index],recording=!!response?.recording?.hash;
      let row;
      try{
        row=report.questionResult(attempt,question,response,index,'azure');
        if(!verifiable&&!recording&&row.status==='unanswered')row=null;
      }catch{}
      if(!row){
        unavailable=true;
        row={index,questionId:question.id,type:question.type,status:'unavailable',content:null,pronunciation:null,fluency:null,total:null,missing:['saved-evidence']};
      }
      return [{...row,number:++number,recording}];
    });
    return {questions,unavailable,assessedCount:questions.filter(row=>row.total!==null).length,excludedCount:questions.filter(row=>row.excluded).length};
  }
  const api={ensure,hydrate,status,publish,jobs,recover:sweep,repair,assessCurrent,
    async diagnostics(uid,id){
      let saved;
      try{saved=await store.get(uid,id,{omitMockAudio:true});}
      catch(error){
        const code=typeof error?.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(error.code)?error.code:'unavailable';
        console.warn('[speaking-diagnostics] Could not read saved attempt.',code);
        throw error;
      }
      if(!saved)return null;
      const {attempt:a,verifiable}=diagnosticsAttempt(saved);
      let rows=[],hydrated=a,recoveryNotice;
      try{
        const storedRows=await jobs.list(uid,id);
        rows=storedRows.filter(row=>row?.data&&Number.isInteger(row.data.index));
        if(storedRows.length===rows.length)hydrated=await hydrate(uid,a,rows);
        else recoveryNotice='Some saved assessment receipts could not be verified. The retained marks are shown.';
      }catch{
        recoveryNotice='Assessment job details could not be loaded. The retained marks are shown.';
      }
      const {questions,assessedCount,excludedCount,unavailable}=questionDiagnostics(hydrated,verifiable);
      let controls={};
      let progress={status:'delayed',ready:false,total:saved.questionCount??questions.length};
      if(!verifiable||unavailable)recoveryNotice||='Part of the saved scoring evidence is unavailable. Review the saved recordings before retrying.';
      if(!recoveryNotice){
        try{
          const at=now();
          const release=require('./speaking-mock-deadline-release').inspect(a,hydrated,rows,at);
          const review=require('./mock-result-review').speakingPlan(a,hydrated,rows,at);
          review.requireComplete=true;
          if(review.canPublish&&!reviewReady(a,hydrated)){
            review.canPublish=false;
            review.problem||='Final results require every response to be assessed or confirmed too quiet.';
          }
          progress=await status(uid,a,{hydrated,storedRows:rows});
          controls={inputsHash:release.inputsHash,confirmedHash:release.confirmedHash,deadlineRelease:{...release,eligible:false},
            deadlineScore:require('./speaking-mock-deadline-score').inspect(a,hydrated,rows,at),review};
        }catch{
          recoveryNotice='Saved recovery evidence could not be verified. Scoring details are available for inspection.';
        }
      }
      return {owner:uid,attemptId:id,...progress,accountedFor:assessedCount+excludedCount,
        assessedCount,excludedCount,questions,...controls,...(recoveryNotice?{recoveryNotice}:{}),
        jobs:rows.map(r=>{
          const q=hydrated.questions[r.data.index],response=hydrated.responses[r.data.index];
          const closed=completion.excludedAtCutoff(hydrated,r.data.index);
          const scheduleRecovery=!closed&&r.status==='needs_attention'&&automaticCycles(r)<RECOVERY_DELAYS.length&&canRecover(a,r)&&!require('./mock-result-review').held(a);
          const outcome=closed?'assessment-unavailable':q&&response?.assessmentOutcome&&completion.validOutcome(q,response)?response.assessmentOutcome.reason:null;
          return {id:r.id,index:r.data.index,status:closed?'ready':r.status,recoveryScheduled:scheduleRecovery,nativeRecoveryEligible:!!canRecoverNative(a,r),...(outcome?{outcome}:{}),
          ...(r.data.assessmentExclusion?{exclusion:{note:r.data.assessmentExclusion.note,operation:r.data.assessmentExclusion.operation}}:{}),
          updatedAt:Number(r.updated_at),stages:Object.fromEntries(Object.entries(r.data.stages||{}).filter(([,stage])=>stage&&typeof stage==='object').map(([name,s])=>[name,
            {status:s.status,attempts:s.attempts||0,code:s.failure||null,
              ...(Number.isFinite(s.durationMs)?{durationMs:s.durationMs}:{}),...(s.status==='retry_wait'&&s.nextAt?{nextAt:s.nextAt}:{}),...(s.detail?{detail:s.detail}:name==='content'&&r.data.contentRejection?
              {detail:contentRejection({contentReviewIssue:r.data.contentRejection.code,scoringMode:r.data.contentRejection.mode},a.questions[r.data.index])}:{})}])),
          remoteFailures:Array.isArray(r.data.remoteFailures)?r.data.remoteFailures.filter(Boolean):[]};
        })};
    },
    async start(){
      await jobs.initialise();
      await worker.start();
      sweeper=setInterval(sweepInBackground,15000);
      sweeper.unref?.();
      await sweepInBackground();
    },
    async stop(){clearInterval(sweeper);await worker.stop();},wait:worker.wait
  };return api;
}
module.exports={VERSION,complete,identity,createMockJobs,reviewPearsonContent,reviewPearsonDelivery};
