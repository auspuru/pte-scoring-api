'use strict';
const speech = require('../speaking-scoring');
const writing = require('../writing-lab-scoring');
const listening = require('../listening-scoring');
const reading = require('../public/reading-practice');
const { RUBRICS } = require('./rubrics');
const asq = require('./asq-scoring');
const { nativeValid } = require('./aggregation');
const contextualFluency = require('../speaking-fluency');
const pearsonContent = require('../speaking-pearson-content');
const VERSION = 'full-mock-adapters-2026-10-29.2';
const SPOKEN = new Set(['ra','rs','di','rl','asq','sgd','rts']);
// The assembly path creates canonical 16-bit mono WAV. Only classify an almost
// silent signal; unknown formats and merely short responses are not silence.
function quietRecording(recording, peak=32) {
  if (recording?.mime!=='audio/wav' || typeof recording.data!=='string') return false;
  const wav=Buffer.from(recording.data,'base64');
  if(wav.length<46||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE'||wav.toString('ascii',12,16)!=='fmt '
    ||wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||wav.readUInt16LE(34)!==16||wav.toString('ascii',36,40)!=='data')return false;
  const size=wav.readUInt32LE(40);if(size<2||size%2||size+44!==wav.length)return false;
  for(let offset=44;offset<wav.length;offset+=2)if(Math.abs(wav.readInt16LE(offset))>peak)return false;
  return true;
}
function maxima(q) {
  if (q.type === 'ra') return { content: speech.tokens(q.text).length, pronunciation: 5, fluency: 5 };
  if (SPOKEN.has(q.type)) return q.type === 'asq' ? { content: 1 } : { content: q.type === 'rs' ? 3 : 6, pronunciation: 5, fluency: 5 };
  if (RUBRICS[q.type]?.traits) return { ...RUBRICS[q.type].traits };
  if (q.type === 'wfd') return { content: require('../public/writing-lab-report').tokens(q.text).length };
  return { content: ['mcsa','lmcsa','hcs','smw'].includes(q.type) ? 1 : q.type === 'reorder' ? q.answers.length - 1 : q.answers.length };
}
function result(q, scores, extra = {}) {
  const limits = maxima(q);
  const value = { ...extra, version: VERSION, status: 'assessed', scores, maxima: limits,
    total: Object.values(scores).reduce((sum, score) => sum + score, 0), maximum: Object.values(limits).reduce((sum, score) => sum + score, 0) };
  if (Object.keys(scores).length !== Object.keys(limits).length || !nativeValid(value)) throw Error('Incomplete native assessment.');
  return value;
}
function zero(q, reason) { return result(q, Object.fromEntries(Object.keys(maxima(q)).map(key => [key, 0])), { reason, gated: true }); }
function normalise(q, raw) {
  if (!raw || raw.score_provisional || raw.needs_semantic_review || ['local','unavailable'].includes(raw.scoringMode)) throw Error('The native assessment is not confirmed.');
  const limits = maxima(q);
  if (!raw.maxima || Object.entries(limits).some(([key, max]) => raw.maxima[key] !== max)) throw Error('Native trait maxima changed.');
  const scores = Object.fromEntries(Object.keys(limits).map(key => [key, raw.scores?.[key]]));
  const value = result(q, scores, { nativeVersion: raw.version || raw.scoring_version, native: raw });
  if (q.type === 'swt' && raw.itemScore90 === 10 && raw.gated && value.total === 0 && raw.maximum === value.maximum) {
    return { ...value, gated: true, reason: raw.reasons?.[0] || 'Native Content/Form gate' };
  }
  if (RUBRICS[q.type]?.gates?.some(key => scores[key] === 0)) {
    const gated = zero(q, raw.reasons?.[0] || raw.scoreGate?.reason || 'No marks were awarded because Content or Form was zero.');
    return q.type === 'sst' && raw.sstCoverage ? { ...gated, sstCoverage:raw.sstCoverage } : gated;
  }
  if (value.total !== raw.total || value.maximum !== raw.maximum) throw Error('Native total does not match its traits.');
  return value;
}
function objective(q, answer) {
  if (q.type === 'wfd') return normalise(q, writing.gradeDictation(q, answer[0] || ''));
  if (listening.TYPES.has(q.type)) return normalise(q, listening.grade(q, JSON.stringify(answer)));
  if (['dropdown','wordbank','mcma','mcsa','reorder'].includes(q.type)) {
    const values = q.type === 'mcsa' && answer.length !== 1 ? [] : answer;
    const points = reading.score(q, values);
    return result(q, { content: points.earned }, { nativeVersion: 'portal-reading-native', native: points });
  }
  return null;
}

function deliveryTrait(raw, key, fluencyPolicy) {
  const trait = raw?.[key];
  if (raw?.deliveryEvidence?.sufficient === false || ['unassessed','unavailable'].includes(trait?.status) ||
      !Number.isFinite(trait?.score) || trait.score < 0 || trait.score > 5) return;
  const contextual = require('../speaking-delivery').contextualPronunciation(trait.version) ||
    key === 'fluency' && (trait.fluencyPolicy === require('../speaking-delivery').NATURAL_PAUSES_VERSION ||
      !!fluencyPolicy && trait.fluencyPolicy === fluencyPolicy);
  return { score: trait.score, ...(contextual
    ? { provider:trait.provider, version:trait.version, fluencyModel:trait.fluencyModel, azureBand:trait.azureBand,
      reason:trait.reason, ...(Number.isFinite(trait.raw)?{azureRaw:trait.raw}:{}),
      ...(typeof trait.allowanceApplied==='boolean' ? {allowanceApplied:trait.allowanceApplied} : {}),
      ...(trait.secondReview ? {secondReview:trait.secondReview} : {}) }
    : { provider:raw.deliveryProvider || 'azure', version:raw.deliveryVersion || raw.version, ...(Number.isFinite(trait.raw)?{raw:trait.raw}:{}) }),
    ...(key==='pronunciation'&&['azure-speech-pronunciation','azure'].includes(raw.deliveryProvider)
      && Number.isFinite(trait.pronScore)&&trait.pronScore>=0&&trait.pronScore<=100?{pronScore:trait.pronScore}:{}),
    ...(trait.measure==='prosody'?{measure:'prosody'}:{}),
    evidence: trait.evidence || [],
    descriptor:typeof trait.descriptor === 'string' ? trait.descriptor.slice(0, 2000) : '',
    coaching:typeof trait.coaching === 'string' ? trait.coaching.slice(0, 3000) : '',
    words:Array.isArray(trait.words) ? trait.words.filter(word => word && typeof word.word === 'string').slice(0, 20)
      .map(word => ({ word:word.word.slice(0, 200), errorType:String(word.errorType || '').slice(0, 80) })) : [] };
}

function createAdapters({ transcribe = require('../speaking-lab').transcribeRecording,
  gradeSpeaking = (q, text, call, contentPolicy) => q.type==='di' ? require('../describe-image-academy').grade(q,text,call,{contentPolicy}) : speech.grade(q, text, call, { academyDescribeImage: true }),
  assessDelivery = require('../azure-continuous-delivery').assessRecording,
  assessLegacyDelivery = assessDelivery === require('../azure-continuous-delivery').assessRecording
    ? require('../speaking-delivery').assessRecording : assessDelivery,
  assessNativeDelivery = assessLegacyDelivery===require('../speaking-delivery').assessRecording
    ? require('../azure-continuous-delivery').assessRecording : assessLegacyDelivery,
  speakingContentModel, writingContentModel, swtGrader, essayGrader, reviewFluency, gradePearsonContent = pearsonContent.grade } = {}) {
  async function assess(q, response, { recording, previous = {}, run = 1, checkpoint = async () => {}, completionPolicy, requireCompleteResult=false, deliveryPolicy, describeImagePolicy, legacyDelivery = false, legacySwt = false, swtPolicyVersion, sstCoaching = true, sstVocabularyAccuracy = true, legacySstForm = false, legacyEssayGrammar = false, singleEssayReview = false, durableEssay = false, independentRecoveryId, contentOnly = false, fluencyPolicy, savedDelivery, intonationPolicy, backgroundAssessment=false, backgroundRequestMs, recoverMissingDelivery=false, nativeAzureFeedback=false } = {}) {
    const stages = structuredClone(previous);
    const budget = backgroundAssessment ? {timeoutMs:backgroundRequestMs??require('../mock-recovery-policy').BACKGROUND_REQUEST_MS} : {};
    const failed = reason => ({ status: 'failed', version: VERSION, reason, stages });
    async function stage(name, call, verify = value => value != null) {
      if (stages[name]?.status === 'complete') return stages[name].value;
      // An interrupted process may resume an unfinished request, but never
      // silently repeat a known failed/uncertain provider call in the same run.
      if (stages[name]?.attemptedRun === run) return null;
      if (name === 'writing' && q.type === 'essay' && durableEssay === true && stages[name]?.uncertain) return null;
      stages[name] = { status: 'running', attemptedRun: run, uncertain: true };
      await checkpoint(stages);
      let value, error;
      try {
        value = await call();
        if (!verify(value)) {
          const invalid = Error('Unverified provider output');
          if (value?.scoringMode === 'ai' && value.score_provisional !== true) invalid.code = 'unverified_review';
          throw invalid;
        }
      }
      catch (caught) { error = caught; }
      if (error) {
        const failure = require('../mock-recovery-policy').failure(error);
        const interrupted = ['UND_ERR_SOCKET','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','ECONNRESET','ETIMEDOUT']
          .includes(error.cause?.code || error.code);
        const validation = failure.code === 'provider' && !failure.blocked && !interrupted && typeof error.validationHint === 'string' && !!error.validationHint.trim();
        stages[name] = { status:'failed', attemptedRun:run, uncertain:failure.uncertain || interrupted,
          failureCode:validation?'validation':failure.code, recoveryBlocked:failure.blocked || interrupted,
          ...(failure.providerCode?{providerCode:failure.providerCode}:{}),...(failure.retryAfterMs?{retryAfterMs:failure.retryAfterMs}:{}) };
      } else stages[name] = { status:'complete', attemptedRun:run, value };
      await checkpoint(stages);
      return error ? null : value;
    }
    if (!response?.sealed) return failed('response-not-sealed');
    if (SPOKEN.has(q.type)) {
      const allQuestions=completionPolicy===require('./aggregation').ALL_QUESTIONS_POLICY;
      const segments = response.segments.filter(value => !value.cancelled && value.chunkCount !== 0);
      const explicitlyBlank=allQuestions
        ? response.reason==='skipped'||response.reason==='finished-early'&&response.sealedAt<response.permit?.responseAt
        : ['skipped','finished-early'].includes(response.reason);
      if (!segments.length && explicitlyBlank && completionPolicy !== require('./aggregation').COMPLETION_POLICY) return { ...zero(q, 'Explicitly unanswered'), stages };
      if(allQuestions && !segments.length && response.segments.some(segment=>segment.finished && segment.chunkCount===0 && !segment.cancelled)) {
        return {...zero(q,'The saved recording contains no audio.'),stages};
      }
      if(allQuestions && quietRecording(recording,0)) return {...zero(q,'The saved recording is silent.'),stages};
      if (!recording) return { status: 'pending', version: VERSION, reason: 'recording-not-ready', stages };
      const strict = q.type !== 'asq' && fluencyPolicy === contextualFluency.QUICK_RECOVERY_VERSION;
      const singleReview = q.type === 'asq' ? undefined : contextualFluency.contentVersionFor(fluencyPolicy);
      const bandPolicy=savedDelivery??require('../speaking-delivery').STRICT_VERSION;
      const prosodyDelivery=require('../speaking-delivery').prosodyPolicy(bandPolicy);
      const compositeDelivery=bandPolicy===require('../speaking-delivery').PRONSCORE_PROSODY_VERSION;
      const nativeDelivery=Boolean(nativeAzureFeedback&&singleReview&&bandPolicy===require('../speaking-delivery').STRICT_VERSION);
      if ((strict || singleReview) && contentOnly) return failed('content-unavailable');
      if(completionPolicy===require('./aggregation').COMPLETION_POLICY&&stages.transcription?.status!=='complete'&&quietRecording(recording)){
        stages.transcription={status:'failed',attemptedRun:run,uncertain:false,failureCode:'quiet_audio'};
        return failed('transcription-unavailable');
      }
      const nativeReceipt=nativeDelivery&&stages.delivery?.status!=='complete'&&!stages.delivery?.uncertain&&
        (!stages.nativeAzure?.uncertain||stages.nativeAzure.status==='complete')
        ?stage('nativeAzure',()=>assessNativeDelivery(recording,{question:q,bandPolicy,nativeFeedback:true,...budget}),
          raw=>raw?.deliveryProvider==='azure-speech-pronunciation'&&['pronunciation','fluency'].some(key=>Number.isFinite(raw[key]?.raw)||Number.isInteger(raw[key]?.score)))
        :null;
      const scriptedContent=allQuestions && ['ra','rs'].includes(q.type);
      const transcriptContent = reviewFluency === null && (strict || singleReview);
      const savedContentTranscript = transcriptContent && stages.content?.status === 'complete' ? stages.content.value?.transcript : null;
      const transcript = savedContentTranscript || ((strict || singleReview) && !scriptedContent && !transcriptContent ? null : await stage('transcription', async () => {
        const value = await transcribe(recording,...(backgroundAssessment?[budget]:[]));
        // A successful recogniser response containing no words is audio evidence,
        // unlike a network, account or malformed-provider-response failure.
        if (typeof value === 'string' && !value.trim()) throw Object.assign(Error('No intelligible speech was recognised.'), { code:'unintelligible_audio' });
        return value;
      }, value => typeof value === 'string' && !!value.trim()));
      if ((scriptedContent || transcriptContent || !strict && !singleReview) && !transcript) {await nativeReceipt;return failed('transcription-unavailable');}
      if (q.type === 'asq') {
        const marked = asq.scoreTranscript(q, transcript);
        return { ...result(q, marked.scores, { nativeVersion: marked.version }), stages };
      }
      const repairImage = q.type === 'di' && stages.content?.status === 'failed';
      const contentModel = (repairImage||backgroundAssessment) && typeof speakingContentModel === 'function'
        ? (prompt, context) => speakingContentModel(prompt, { ...context, ...budget,...(repairImage?{recoveryReview:true}:{}) }) : speakingContentModel;
      const transcriptOptions = transcriptContent ? {savedTranscript:{recordingHash:recording.hash,text:transcript}, describeImagePolicy} : {};
      const reviewedContent = () => singleReview ? gradePearsonContent(q, recording, {singleReview,distinguishValidation:true,...budget,...transcriptOptions})
        : strict ? gradePearsonContent(q, recording,{...budget,...transcriptOptions}) : gradeSpeaking(q, transcript, contentModel, describeImagePolicy);
      const content = scriptedContent ? await stage('content',async()=>({...speech.exact(q,transcript,{requireMeaningfulRepeat:true}),transcript}))
        : await stage('content', () => reviewedContent(), value => value && Number.isInteger(value.total) && value.total >= 0 && value.total <= maxima(q).content
        && value.maximum === maxima(q).content && !value.score_provisional && !value.needs_semantic_review
        && (strict || singleReview ? pearsonContent.confirmed(value, recording, {singleReview}) : ['ra','rs'].includes(q.type) || value.scoringMode === 'ai' && value.contentStatus === 'assessed'));
      const nativeRaw=await nativeReceipt;
      if (!content || !scriptedContent && (strict || singleReview) && !pearsonContent.confirmed(content, recording, {singleReview})) return failed('content-unavailable');
      if (content.total === 0) return { ...zero(q, scriptedContent&&content.zeroReason||'Native Content gate'), stages };
      if (contentOnly) {
        const limits=maxima(q);
        return {status:'assessed',version:VERSION,scores:{content:content.total,pronunciation:null,fluency:null},maxima:limits,
          total:content.total,maximum:limits.content,unavailableTraits:['pronunciation','fluency'],partialDelivery:completionPolicy,nativeVersion:content.version,stages};
      }
      const azureOnlyDelivery = strict && reviewFluency === null;
      if (strict && !scriptedContent && !azureOnlyDelivery && !prosodyDelivery) {
        const traits = recoverMissingDelivery ? {...stages.delivery?.traits} : {};
        const fluency = traits.fluency ? null : await stage('contextualFluency', () => contextualFluency.apply(recording, {fluency:{}},
          {question:q,transcript:content.transcript,review:reviewFluency,policyVersion:fluencyPolicy,...budget}),
        value => value?.fluency?.fluencyPolicy === fluencyPolicy && value.fluency.status === 'scored' &&
          Number.isInteger(value.fluency.score) && Boolean(deliveryTrait(value, 'fluency', fluencyPolicy)));
        const pronunciation = content.pronunciation;
        if (!traits.pronunciation && pronunciation?.status === 'scored' && Number.isInteger(pronunciation.score) &&
            pronunciation.score >= 0 && pronunciation.score <= 5 &&
            content.contentReview.pronunciationMarks?.filter(mark => mark === pronunciation.score).length >= 2)
          traits.pronunciation = {...pronunciation,provider:'openai'};
        if (fluency) traits.fluency = deliveryTrait(fluency, 'fluency', fluencyPolicy);
        const failure = traits.fluency ? null : stages.contextualFluency;
        stages.delivery = { status:Object.keys(traits).length === 2 ? 'complete' : 'partial', attemptedRun:run, traits,
          uncertain:!!failure?.uncertain, ...(failure?.failureCode ? {failureCode:failure.failureCode,recoveryBlocked:!!failure.recoveryBlocked} : {}) };
        await checkpoint(stages);
      } else if (stages.delivery?.status !== 'complete' && stages.delivery?.attemptedRun !== run) {
        const traits = { ...(stages.delivery?.traits || {}) }; let raw, error;
        const cacheDelivery = allQuestions || backgroundAssessment;
        const chunks=cacheDelivery?stages.delivery?.chunks||{}:null;
        const previousReview=cacheDelivery?stages.delivery?.review:undefined;
        stages.delivery = {status:'running',attemptedRun:run,traits,uncertain:true,...(chunks?{chunks}:{}),
          ...(previousReview?{review:previousReview}:{})};
        await checkpoint(stages);
        try {
          raw = nativeDelivery ? nativeRaw : prosodyDelivery || singleReview || scriptedContent || azureOnlyDelivery
            ? await assessLegacyDelivery(recording, { question:q, transcript:content.transcript, contentIndependent:true, acousticEvidence:true,...budget,
              ...(compositeDelivery&&intonationPolicy?{intonationPolicy}:{}),
              ...(allQuestions?{reviewShortSpeech:true}:{}),
              ...(cacheDelivery?{chunkCache:chunks,previousReview,
                checkpointChunk:async (hash,value)=>{chunks[hash]={...chunks[hash],...value};await checkpoint(stages);}
              }:{}), bandPolicy:prosodyDelivery ? bandPolicy : azureOnlyDelivery ? require('../speaking-delivery').STRICT_VERSION : bandPolicy })
            : legacyDelivery
            ? await assessLegacyDelivery(recording, { question: q, transcript, transcribe: async () => transcript, contentIndependent: true, bandPolicy:deliveryPolicy,...budget })
            : require('../speaking-delivery').reband(await assessDelivery(recording,...(backgroundAssessment?[budget]:[])), { questionType:q.type, bandPolicy:deliveryPolicy });
          if (!prosodyDelivery && reviewFluency !== null && !legacyDelivery && !traits.fluency && contextualFluency.supportedVersion(fluencyPolicy))
            raw = await contextualFluency.apply(recording, raw, {question:q,transcript,review:reviewFluency,policyVersion:fluencyPolicy,...budget});
        }
        catch (caught) { error = caught; }
        for (const key of ['pronunciation','fluency']) if (traits[key] == null) {
          if ((prosodyDelivery || singleReview || azureOnlyDelivery) && raw?.deliveryProvider !== 'azure-speech-pronunciation') continue;
          const trait = deliveryTrait(raw,key,fluencyPolicy);
          if (!trait) continue;
          if(prosodyDelivery){
            if(!Number.isFinite(trait.raw)||trait.raw<0||trait.raw>100||key==='fluency'&&trait.measure!=='prosody')continue;
            if(compositeDelivery&&(raw.deliveryVersion!==bandPolicy||
                key==='pronunciation'&&trait.raw!==trait.pronScore))continue;
            const aggregatePolicy=require('./intonation-aggregate');
            const effective=compositeDelivery?require('../speaking-intonation').effectiveRaw(raw[key],intonationPolicy):trait.raw;
            const adjusted=compositeDelivery&&!raw[key].manualOverride
              ?aggregatePolicy.responseRaw(key,effective,intonationPolicy,raw.deliveryEvidence?.intonationShadow,q.type,content.total)
              :effective;
            if(adjusted!==trait.raw)trait.adjustedRaw=adjusted;
            trait.score=compositeDelivery&&aggregatePolicy.isHolistic(intonationPolicy)
              ?aggregatePolicy.midpoint(key,adjusted):adjusted/20;
          }
          traits[key] = trait;
        }
        const review=cacheDelivery&&raw?.reviewEvidence&&recording.hash?{...raw,recordingHash:recording.hash}:previousReview;
        const nativeFailure=nativeDelivery&&!nativeRaw?stages.nativeAzure:null;
        stages.delivery = { status: Object.keys(traits).length === 2 ? 'complete' : 'partial', attemptedRun: run, traits, ...(chunks?{chunks}:{}), ...(review&&Object.keys(traits).length<2?{review}:{}), uncertain: error ? require('../mock-recovery-policy').failure(error).uncertain : Boolean(nativeFailure?.uncertain), ...(!error&&raw?.deliveryEvidence?.sufficient===false?{audioQuality:'insufficient-speech'}:{}), ...(error?{failureCode:require('../mock-recovery-policy').failure(error).code,recoveryBlocked:require('../mock-recovery-policy').failure(error).blocked}:nativeFailure?.failureCode?{failureCode:nativeFailure.failureCode,recoveryBlocked:nativeFailure.recoveryBlocked}:{}) };
        if (raw?.voiceReview) stages.delivery.voiceReview=raw.voiceReview;
        if (raw?.deliveryEvidence?.intonationShadow) stages.delivery.intonationShadow = raw.deliveryEvidence.intonationShadow;
        await checkpoint(stages);
      }
      if (stages.delivery?.status !== 'complete') {
        if (stages.delivery?.failureCode === 'ACOUSTIC_RETRY' || requireCompleteResult ||
            completionPolicy !== require('./aggregation').COMPLETION_POLICY) return failed('delivery-unavailable');
        const traits = stages.delivery?.traits || {}, unavailableTraits = ['pronunciation','fluency'].filter(key => traits[key] == null);
        const limits = maxima(q), scores = {content:content.total, pronunciation:traits.pronunciation?.score ?? null, fluency:traits.fluency?.score ?? null};
        const included = Object.keys(limits).filter(key => scores[key] != null);
        return {status:'assessed',version:VERSION,scores,maxima:limits,total:included.reduce((n,key)=>n+scores[key],0),
          maximum:included.reduce((n,key)=>n+limits[key],0),unavailableTraits,partialDelivery:completionPolicy,nativeVersion:content.version,
          ...((strict||singleReview)?{recordingHash:recording.hash}:{}),stages};
      }
      return { ...result(q, { content: content.total, pronunciation: stages.delivery.traits.pronunciation.score, fluency: stages.delivery.traits.fluency.score }, { nativeVersion: content.version }), stages };
    }
    const answer = Array.isArray(response.answer) ? response.answer : [];
    const marked = objective(q, answer); if (marked) return { ...marked, stages };
    const text = String(answer[0] || '');
    if (q.type === 'swt' && !legacySwt && !writing.formFor('swt', text).score) {
      return { ...normalise(q, await writing.gradeUnifiedSwt(q, text, swtGrader, {policyVersion:swtPolicyVersion})), stages };
    }
    if (!text.trim()) return { ...zero(q, 'Explicitly unanswered'), stages };
    const form = writing.formFor(q.type, text);
    if (form.score === 0) {
      const gated = zero(q, form.reasons?.join(' ') || 'Check the required word count and format.');
      if (q.type !== 'sst' || !sstCoaching) return { ...gated, stages };
      const coached = await stage('writing', () => writing.grade(q, text, writingContentModel, {sstVocabularyAccuracy,durableSst:backgroundAssessment}));
      return { ...gated, ...(coached?.sstCoverage ? { sstCoverage:coached.sstCoverage } : {}), stages };
    }
    const raw = await stage('writing', async () => {
      let value;
      if (q.type === 'swt') value = await writing.gradeUnifiedSwt(q, text, swtGrader, {legacy:legacySwt,policyVersion:swtPolicyVersion,durableSwt:backgroundAssessment});
      else if (q.type === 'essay') {
        if (!essayGrader) throw Error('Essay assessment unavailable');
        const assessed = await essayGrader.grade(q.text, text, '9', { feedbackV3: true, includeSample: false,
          ...(singleEssayReview ? {singleReview:true} : durableEssay ? {} : {totalTimeoutMs:240000}), legacyEssayGrammar, durableEssay, independentRecoveryId });
        value = { ...assessed, version: assessed.scoring_version, maxima: maxima(q), total: assessed.scores?.total, maximum: Object.values(maxima(q)).reduce((sum, max) => sum + max, 0) };
      } else value = await writing.grade(q, text, writingContentModel, {sstCoaching,sstVocabularyAccuracy,legacySstForm,durableSst:backgroundAssessment});
      return normalise(q, value);
    });
    return raw ? { ...raw, stages } : failed('writing-unavailable');
  }
  return { assess };
}
module.exports = { VERSION, SPOKEN, quietRecording, maxima, result, zero, normalise, objective, createAdapters };
