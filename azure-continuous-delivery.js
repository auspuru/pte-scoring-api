'use strict';

const delivery = require('./speaking-delivery');
const VERSION = 'azure-continuous-delivery-2026-11-06.1';
const TICKS_PER_SECOND = 10_000_000;

function audibleSpan(wav) {
  const pcm=delivery.pcmData(wav),frameBytes=1600;
  let first, last=0;
  for(let start=0;start<pcm.length;start+=frameBytes){
    const end=Math.min(start+frameBytes,pcm.length);
    let energy=0;
    for(let offset=start;offset+1<end;offset+=2)energy+=pcm.readInt16LE(offset)**2;
    if(Math.sqrt(2*energy/(end-start))<160)continue;
    first??=start;last=end;
  }
  return first===undefined?0:(last-first)/32000;
}

function configuration(env = process.env) {
  const hasKey = !!String(env.AZURE_SPEECH_KEY || '').trim();
  const endpoint = delivery.endpointFromEnv(env);
  let validEndpoint=false;try{const url=new URL(endpoint);validEndpoint=['https:','wss:'].includes(url.protocol)&&!!url.hostname;}catch{}
  const hasLocation = validEndpoint || !!String(env.AZURE_SPEECH_REGION || '').trim();
  return { ready: hasKey && hasLocation, message: hasKey && hasLocation ? '' : 'Azure Speech is not configured for this service. Configure its key and endpoint or region before sending recordings.' };
}
function assessWav(wav, {
  sdk = require('microsoft-cognitiveservices-speech-sdk'),
  key = process.env.AZURE_SPEECH_KEY,
  region = process.env.AZURE_SPEECH_REGION,
  endpoint = delivery.endpointFromEnv(),
  locale = process.env.AZURE_SPEECH_LOCALE || 'en-AU',
  nativeFeedback = false,
  intonationPolicy,
  seconds = delivery.wavSeconds(wav),
  timeoutMs = Math.ceil((seconds + 60) * 1000)
} = {}) {
  if (!key || !endpoint && !region) throw Object.assign(Error('Azure Speech needs its configured key and endpoint or region.'), { code: 'AZURE_CONFIGURATION', uncertain: false, providerStarted: false });
  let config;
  try { if (endpoint) {
    const url = new URL(endpoint); url.protocol = 'wss:';
    config = sdk.SpeechConfig.fromEndpoint(url, key);
  } else config = sdk.SpeechConfig.fromSubscription(key, region);
  } catch {throw Object.assign(Error('Azure Speech configuration could not initialize.'), {code:'AZURE_CONFIGURATION',providerStarted:false,uncertain:false});}
  config.speechRecognitionLanguage = nativeFeedback ? 'en-US' : locale;
  config.outputFormat = sdk.OutputFormat.Detailed;
  const audio = sdk.AudioConfig.fromWavFileInput(wav);
  const recognizer = new sdk.SpeechRecognizer(config, audio);
  return new Promise((resolve, reject) => {
    const segments = [];
    let settled = false;
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      recognizer.close();
      if (error) reject(error);
      else if (segments.length) resolve(segments);
      else reject(Error('Azure continuous Speech returned no usable delivery scores.'));
    }
    const timer = setTimeout(() => finish(Object.assign(
      Error('Azure continuous assessment timed out.'), { uncertain: true, code: 'AZURE_TIMEOUT' }
    )), timeoutMs);
    try {
      // Free responses use Azure's unscripted assessment. The content transcript
      // is separate and is never sent as an acoustic reference.
      const assessment = new sdk.PronunciationAssessmentConfig(
        '', sdk.PronunciationAssessmentGradingSystem.HundredMark,
        require('./full-mock/intonation-aggregate').usesPhonemes(intonationPolicy)
          ? sdk.PronunciationAssessmentGranularity.Phoneme : sdk.PronunciationAssessmentGranularity.Word, false
      );
      if (nativeFeedback) assessment.enableProsodyAssessment = true;
      assessment.applyTo(recognizer);
      recognizer.recognized = (_, event) => {
        if (settled || event.result.reason !== sdk.ResultReason.RecognizedSpeech) return;
        try {
          const detail = JSON.parse(event.result.properties.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult));
          const segment = delivery.extractAssessment(detail);
          const weight = segment.duration / TICKS_PER_SECOND;
          if (!Number.isFinite(segment.accuracy) || !Number.isFinite(segment.fluency) || weight <= 0) {
            return finish(Error('Azure continuous Speech returned an incomplete segment.'));
          }
          segments.push({ ...segment, weight, ...(nativeFeedback ? { transcript:event.result.text } : {}) });
        } catch {
          finish(Error('Azure continuous Speech returned an unreadable segment.'));
        }
      };
      recognizer.canceled = (_, event) => {
        if (event.reason === sdk.CancellationReason.EndOfStream) return;
        finish(Object.assign(Error('Azure continuous Speech canceled the assessment.'), { uncertain: true }));
      };
      recognizer.sessionStopped = () => finish();
      recognizer.startContinuousRecognitionAsync(() => {}, () => finish(Object.assign(
        Error('Azure continuous Speech could not start.'), { uncertain: true }
      )));
    } catch {
      finish(Object.assign(Error('Azure continuous Speech could not initialize.'), {code:'AZURE_ASSESSMENT_SETUP',providerStarted:false}));
    }
  });
}

async function assessRecording(recording, { assess = assessWav, prepare = delivery.splitToWav, timeoutMs, nativeFeedback=false, question, intonationPolicy, bandPolicy, independentTranscript, acousticReceipt, checkpointAcoustic } = {}) {
  const startedAt=Date.now();
  const chunks = await prepare(recording);
  const wav = delivery.pcmWav(Buffer.concat(chunks.map(delivery.pcmData)));
  const seconds = delivery.wavSeconds(wav);
  if (!seconds) throw Error('A nonempty saved recording is required.');
  // A local analysis retry must never buy another recognition or reuse
  // another response's audio. The worker also verifies the original bytes.
  const local = nativeFeedback && bandPolicy===delivery.PRONSCORE_PROSODY_VERSION &&
    require('./speaking-intonation').isHolistic(intonationPolicy);
  const wavHash = local && require('node:crypto').createHash('sha256').update(wav).digest('hex');
  if(acousticReceipt && (!local || !recording.hash || acousticReceipt.recordingHash!==recording.hash ||
      acousticReceipt.wavHash!==wavHash || acousticReceipt.policy!==intonationPolicy ||
      !Array.isArray(acousticReceipt.segments))) {
    throw Object.assign(Error('Saved acoustic retry does not match this recording.'),{status:409});
  }
  const segments = acousticReceipt?.segments ?? await assess(wav, { seconds,...(intonationPolicy?{intonationPolicy}:{}),...(timeoutMs?{timeoutMs}: {}),...(nativeFeedback?{nativeFeedback:true}:{}) });
  if (nativeFeedback) {
    const transcript=segments.map(segment=>segment.transcript||'').join(' ').trim();
    const evidence=delivery.deliveryEvidence(question,transcript,seconds,{contentIndependent:true});
    const assessed=delivery.aggregate(segments,{evidence,bandPolicy,questionType:question?.type});
    if(bandPolicy===delivery.PRONSCORE_PROSODY_VERSION&&Number.isInteger(assessed.pronunciation.score)){
      const words=segments.flatMap(item=>item.words||[]).filter(word=>
        Number.isFinite(word.start)&&Number.isFinite(word.end)&&word.start>=0&&word.end>word.start&&word.end<=seconds);
      assessed.pronunciation.evidence=delivery.pronunciationFeedback(words,{azureOnly:true,usesPronScore:true});
    }
    const recognized=segments.reduce((total,segment)=>total+segment.weight,0);
    const audible=audibleSpan(wav);
    // The whole stream reached Azure and the session finished. Coverage helps
    // explain its result, but does not override a confirmed native score.
    if(audible>0)assessed.deliveryEvidence.azureRecognizedFraction=Math.min(1,recognized/audible);
    if(bandPolicy===delivery.PRONSCORE_PROSODY_VERSION && (intonationPolicy||process.env.PTE_INTONATION_SHADOW==='1')){
      const words=segments.flatMap(item=>item.words||[]).filter(word=>
        !['Omission','Insertion'].includes(word.errorType)&&Number.isFinite(word.start)&&Number.isFinite(word.end));
      try {
        await require('./speaking-intonation').assess(assessed,question,transcript,words,wav,intonationPolicy,
          ()=>require('./speaking-intonation').hasTime(startedAt,timeoutMs),undefined,independentTranscript||'');
      } catch(error) {
        if(local && error.code==='ACOUSTIC_RETRY' && !acousticReceipt && recording.hash && checkpointAcoustic)
          await checkpointAcoustic({recordingHash:recording.hash,wavHash,policy:intonationPolicy,segments});
        throw error;
      }
    }
    const labels=segments.map(segment=>segment.monotone).filter(value=>typeof value==='boolean');
    return {...assessed,nativeFeedback:{locale:'en-US',accuracy:assessed.pronunciation.accuracy,fluency:assessed.fluency.raw,
      prosody:assessed.pronunciation.prosody,monotone:labels.length?labels.includes(true):null}};
  }
  const assessed = delivery.aggregate(segments);
  return {
    version: VERSION, seconds, segments: segments.length,
    recognizedSeconds: Math.round(segments.reduce((total, segment) => total + segment.weight, 0) * 10) / 10,
    pronunciation: { raw: assessed.pronunciation.raw, score: assessed.pronunciation.score },
    fluency: { raw: assessed.fluency.raw, score: assessed.fluency.score }
  };
}

module.exports = { assessWav, assessRecording, configuration };
