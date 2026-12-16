'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

const VERSION = 'azure-delivery-2026-11-06.2';
const STRICT_VERSION = 'azure-delivery-2026-12-02.1';
const PRACTICE_PROSODY_VERSION = 'azure-practice-prosody-v1';
const PRONSCORE_PROSODY_VERSION = 'azure-pronscore-prosody-v1';
const prosodyPolicy = policy => policy === PRACTICE_PROSODY_VERSION || policy === PRONSCORE_PROSODY_VERSION;
const strictAzurePolicy = policy => policy === STRICT_VERSION || prosodyPolicy(policy);
const NATURAL_PAUSES_VERSION = 'azure-delivery-contextual-fluency-v1';
const CONTEXTUAL_DELIVERY_VERSION = 'azure-delivery-contextual-traits-v1';
const EVIDENCE_DELIVERY_VERSION = 'azure-praat-contextual-delivery-v1';
const EVIDENCE_DELIVERY_V2 = 'azure-praat-contextual-delivery-v2';
const EVIDENCE_DELIVERY_V3 = 'azure-praat-contextual-delivery-v3';
const evidenceDelivery = policy => [EVIDENCE_DELIVERY_VERSION,EVIDENCE_DELIVERY_V2,EVIDENCE_DELIVERY_V3].includes(policy);
const contextualPronunciation = policy => policy===CONTEXTUAL_DELIVERY_VERSION||evidenceDelivery(policy);
const contextualBands = policy => policy===NATURAL_PAUSES_VERSION||contextualPronunciation(policy);
const strictBands = policy => strictAzurePolicy(policy) || contextualBands(policy);
const FREE_RESPONSE_VERSION = 'azure-delivery-2026-11-06.1';
const PREVIOUS_VERSION = 'azure-delivery-2026-10-27.1';
const CALIBRATED_TASKS = new Set(['ra','rs','di','rl','sgd','rts']);
const FREE_RESPONSE_TASKS = new Set(['di','rl','sgd','rts']);
const DELIVERY_RUBRIC_VERSION = require('./delivery-rubric').RUBRIC_VERSION;
const CHUNK_SECONDS = 28;
const WAV_MIME = 'audio/wav';
const CONTENT_TYPE = 'audio/wav; codecs=audio/pcm; samplerate=16000';

function endpointFromEnv(env=process.env) {
  const configured=String(env.AZURE_SPEECH_ENDPOINT||'').trim().replace(/\/+$/,'');
  if(configured) {
    const regional=configured.match(/^https:\/\/([a-z0-9-]+)\.api\.cognitive\.microsoft\.com$/i);
    if(regional)return 'https://'+regional[1]+'.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1';
    if(configured.includes('/speech/recognition/')||configured.includes('/stt/speech/recognition/'))return configured;
    return configured+'/stt/speech/recognition/conversation/cognitiveservices/v1';
  }
  const resource=String(env.AZURE_SPEECH_RESOURCE||'').trim();
  if(resource&&!/^[a-zA-Z0-9-]+$/.test(resource)) return '';
  return resource ? 'https://'+resource+'.cognitiveservices.azure.com/stt/speech/recognition/conversation/cognitiveservices/v1' : '';
}

function isConfigured(env=process.env) {
  return !!(String(env.AZURE_SPEECH_KEY||'').trim() && endpointFromEnv(env));
}

function configurationSummary(env=process.env) {
  const endpoint=endpointFromEnv(env);
  let endpointHost='';
  try{endpointHost=endpoint?new URL(endpoint).host:'';}catch{}
  return {
    configured:isConfigured(env),
    hasKey:!!String(env.AZURE_SPEECH_KEY||'').trim(),
    hasEndpoint:!!String(env.AZURE_SPEECH_ENDPOINT||env.AZURE_SPEECH_RESOURCE||'').trim(),
    endpointHost,
    locale:String(env.AZURE_SPEECH_LOCALE||'en-AU').trim()||'en-AU'
  };
}

function band5(raw,policy=VERSION,{trait,type}={}) {
  if(raw==null||raw==='')return null;
  const value=Number(raw);
  if(!Number.isFinite(value)) return null;
  if(![EVIDENCE_DELIVERY_V3,EVIDENCE_DELIVERY_V2,EVIDENCE_DELIVERY_VERSION,CONTEXTUAL_DELIVERY_VERSION,NATURAL_PAUSES_VERSION,STRICT_VERSION,PRACTICE_PROSODY_VERSION,PRONSCORE_PROSODY_VERSION,VERSION,FREE_RESPONSE_VERSION,PREVIOUS_VERSION].includes(policy))throw Error('Unknown Azure delivery calibration.');
  // New attempts use the trait-specific bands for all six speaking tasks.
  // Frozen older attempts and whole-audio diagnostics retain their policy.
  const calibrated=policy===VERSION||strictBands(policy)?CALIBRATED_TASKS.has(type):policy===FREE_RESPONSE_VERSION&&FREE_RESPONSE_TASKS.has(type);
  if(!calibrated){
    if(value>=94)return 5;
    if(value>=84)return 4;
    if(value>=72)return 3;
    if(value>=58)return 2;
    if(value>=40)return 1;
    return 0;
  }
  if(trait!=='pronunciation'&&trait!=='fluency')throw Error('Unknown Azure delivery trait.');
  const topFluency=strictBands(policy)?95:94, advancedFluency=strictBands(policy)?90:89;
  if(value>=(trait==='pronunciation'?97:topFluency))return 5;
  if(value>=(trait==='pronunciation'?94:advancedFluency))return 4;
  if(value>=84)return 3;
  if(value>=75)return 2;
  if(value>=40)return 1;
  return 0;
}

// Whole-recording reassessment returns native Azure raw values. Apply the
// attempt's frozen item policy before proposing a replacement mark, without
// sending the recording to Azure again or changing an existing saved result.
function reband(result,{questionType,bandPolicy=VERSION}={}) {
  if(!result||!['pronunciation','fluency'].every(key=>Number.isFinite(result[key]?.raw)))return result;
  return {...result,bandPolicy,
    pronunciation:{...result.pronunciation,score:band5(result.pronunciation.raw,bandPolicy,{trait:'pronunciation',type:questionType})},
    fluency:{...result.fluency,score:band5(result.fluency.raw,bandPolicy,{trait:'fluency',type:questionType})}};
}

function descriptor(kind,score) {
  if(!Number.isInteger(score)||score<0||score>5)return '';
  const labels=kind==='fluency'
    ? ['Disfluent','Limited','Intermediate','Good','Advanced','Highly proficient']
    : ['Non-English','Intrusive','Intermediate','Good','Advanced','Highly proficient'];
  return labels[score];
}

function coaching(kind,{score,accuracy,fluency,prosody,words=[]}={}) {
  if(!Number.isInteger(score))return '';
  if(kind==='pronunciation'){
    const practice=(words||[]).filter(w=>/[A-Za-z]/.test(w.word)&&!/^(the|and|for|was|are|is|to|of|a|an|in|on|at)$/i.test(w.word)).slice(0,3).map(w=>w.word);
    if(score>=5)return 'Maintain this clarity. Shadow one model sentence once, matching word stress and sentence stress rather than speaking faster.';
    if(score===4&&practice.length===1)return 'Check '+practice[0]+' in the recording. One flagged word does not establish a recurring pronunciation problem. If it is readily understood, treat word practice as optional; focus on a sound only if the same difficulty recurs across phrases.';
    if(score===4)return practice.length?'Check whether the same sound or stress difficulty recurs across phrases. Words worth reviewing: '+practice.join(', ')+'. If these are isolated clear slips, practice is optional. For a recurring difficulty, repeat one phrase and check that it is readily understood.':'Review clarity and useful stress across the whole response. If the message is clear and any slips are isolated, keep those refinements optional.';
    if(score===3)return practice.length?'Work on clarity before speed. Practise '+practice.join(', ')+' slowly, then repeat each inside a short phrase without changing the vowel or final consonant.':'Work on clarity before speed. Use short phrases, open the vowel sounds fully, and make final consonants audible.';
    if(score===2)return 'Slow down slightly and make each stressed syllable clear. Practise one sentence at a time: listen, mark the stressed syllables, then repeat it three times.';
    return 'Build intelligibility first. Use short model sentences, repeat them slowly, and focus on one difficult sound or stressed syllable at a time.';
  }
  if(score>=5)return 'Maintain the same steady pace and phrasing. Keep pausing only at natural idea boundaries.';
  if(score===4)return 'Listen for recurring mid-phrase stops that make ideas hard to follow. Natural pauses and an occasional stumble with smooth recovery are acceptable. If disruption recurs, practise joining one affected phrase, then record it once and check the recovery.';
  if(score===3)return 'Replay one sentence and listen for where an idea ends. Say that sentence again, pausing briefly at the boundary before starting the next idea.';
  if(score===2)return 'Slow down enough to keep phrases connected. Speak in short meaning groups, reduce long silent pauses, and replace repeated restarts with a brief pause and continuation.';
  return 'First build continuous speech. Practise 10–15 second chunks without stopping, then connect two chunks while keeping a comfortable, even pace.';
}

function usefulPracticeWords(words) {
  const stop=/^(the|and|for|was|are|is|to|of|a|an|in|on|at|with|by|as|it)$/i;
  return (words||[]).filter(w=>/[A-Za-z]/.test(w.word)&&!/^\d+(?:[.,]\d+)?$/.test(w.word)&&!stop.test(w.word)).slice(0,5);
}

function round1(value) {
  if(value==null||value==='')return null;
  const n=Number(value);
  return Number.isFinite(n)?Math.round(n*10)/10:null;
}

function tokens(text) {
  return String(text||'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9' ]+/g,' ').split(/\s+/).filter(Boolean);
}

function lcsLength(a,b) {
  if(!a.length||!b.length)return 0;
  const {spokenKey}=require('./speaking-scoring');
  a=a.map(spokenKey);
  b=b.map(spokenKey);
  let previous=new Uint16Array(b.length+1),current=new Uint16Array(b.length+1);
  for(let i=1;i<=a.length;i++){
    for(let j=1;j<=b.length;j++)current[j]=a[i-1]===b[j-1]?previous[j-1]+1:Math.max(previous[j],current[j-1]);
    [previous,current]=[current,previous];current.fill(0);
  }
  return previous[b.length];
}

function deliveryEvidence(question,transcript,durationSeconds,{contentIndependent=false}={}) {
  const spoken=tokens(transcript),type=String(question?.type||''),scripted=['ra','rs'].includes(type);
  const reference=scripted?tokens(question?.text):[],matched=scripted?lcsLength(reference,spoken):null;
  const coverage=scripted&&reference.length?matched/reference.length:null;
  let sufficient=true;
  // Delivery traits need enough continuous speech to be meaningful.
  // These are portal safeguards, not official Pearson cut-offs.
  if(type==='ra')sufficient=durationSeconds>=10&&spoken.length>=18&&(contentIndependent||coverage>=0.50);
  else if(type==='rs')sufficient=durationSeconds>=2&&spoken.length>=4&&(contentIndependent||coverage>=0.50);
  else sufficient=durationSeconds>=6&&spoken.length>=12;
  return {
    sufficient,
    durationSeconds:round1(durationSeconds),
    spokenWords:spoken.length,
    ...(contentIndependent?{evidencePolicy:'content-independent-delivery-v1'}:{}),
    ...(scripted?{referenceWords:reference.length,matchedWords:matched,coverage:round1(coverage*100)}:{})
  };
}

function pcmData(buffer){
  if(!Buffer.isBuffer(buffer)||buffer.length<44||buffer.toString('ascii',0,4)!=='RIFF'||buffer.toString('ascii',8,12)!=='WAVE')throw Error('Invalid PCM recording.');
  let format,pcm;for(let p=12;p+8<=buffer.length;){const tag=buffer.toString('ascii',p,p+4),size=buffer.readUInt32LE(p+4),start=p+8,end=start+size;if(end>buffer.length)throw Error('Invalid PCM chunk.');
    if(tag==='fmt '&&size>=16)format={encoding:buffer.readUInt16LE(start),channels:buffer.readUInt16LE(start+2),sampleRate:buffer.readUInt32LE(start+4),byteRate:buffer.readUInt32LE(start+8),align:buffer.readUInt16LE(start+12),bits:buffer.readUInt16LE(start+14)};
    if(tag==='data')pcm=buffer.subarray(start,end);p=end+(size%2);
  }if(!format||!pcm||format.encoding!==1||format.channels!==1||format.sampleRate!==16000||format.bits!==16||format.align!==2||format.byteRate!==32000||pcm.length%2)throw Error('Unsupported PCM recording.');return pcm;
}
function wavSeconds(buffer) {try{return pcmData(buffer).length/32000;}catch{return 0;}}
function pcmWav(pcm){const b=Buffer.alloc(44+pcm.length);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(pcm.length,40);pcm.copy(b,44);return b;}
function balanceShortTail(chunks){
  if(chunks.length<2||wavSeconds(chunks.at(-1))>=4)return chunks;
  // Azure pronunciation requests allow up to 30 seconds. Retain every PCM
  // sample and every pause; change only a tiny final segment's boundaries.
  const prefix=chunks.slice(0,-2),pcm=Buffer.concat(chunks.slice(-2).map(pcmData));
  if(pcm.length<30*32000)return[...prefix,pcmWav(pcm)];
  const split=Math.floor(pcm.length/4)*2;return[...prefix,pcmWav(pcm.subarray(0,split)),pcmWav(pcm.subarray(split))];
}

function extractAssessment(json) {
  const best=json?.NBest?.[0];
  const assessment=best?.PronunciationAssessment||best||{};
  const words=(best?.Words||[]).map(word=>{
    const detail=word?.PronunciationAssessment||word||{};
    const phonemeScores=Array.isArray(word?.Phonemes)?word.Phonemes.map(phone=>{
      const score=phone?.PronunciationAssessment?.AccuracyScore??phone?.AccuracyScore;
      return validAzureScore(score)?score:null;
    }):[];
    return {
      word:String(word?.Word||'').trim(),
      accuracy:round1(detail.AccuracyScore),
      ...(phonemeScores.length?{phonemeScores}:{}),
      errorType:String(detail.ErrorType||'None'),
      ...(Number.isFinite(word.Offset)&&word.Offset>=0&&Number.isFinite(word.Duration)&&word.Duration>0
        ? {start:word.Offset/1e7,end:(word.Offset+word.Duration)/1e7} : {})
    };
  }).filter(word=>word.word);
  const intonation=(best?.Words||[]).map(word=>word?.PronunciationAssessment?.Feedback?.Intonation?.ErrorTypes).filter(Array.isArray);
  return {
    accuracy:round1(assessment.AccuracyScore),
    fluency:round1(assessment.FluencyScore),
    prosody:round1(assessment.ProsodyScore),
    ...(intonation.length?{monotone:intonation.some(types=>types.includes('Monotone'))}:{}),
    completeness:round1(assessment.CompletenessScore),
    pronScore:round1(assessment.PronScore),
    duration:Number(json?.Duration)||0,
    words
  };
}

const chunkSeconds = item => item.weight>0 ? item.weight : 1;
const recognizedSeconds = item => Math.min(chunkSeconds(item),item.duration/1e7);
const hasRecognizedSpeech = item => Number.isFinite(item.duration)&&item.duration>0;
const validAzureScore = value => Number.isFinite(value)&&value>=0&&value<=100;
const hasProsody = item => validAzureScore(item?.prosody);
const hasLowWordAccuracy = word => Number.isFinite(word.accuracy) && word.accuracy < 70;
const pronunciationWordCue = word => word.errorType === 'Mispronunciation' ||
  (word.errorType === 'None' && hasLowWordAccuracy(word));

function aggregate(chunks,{evidence,bandPolicy=VERSION,questionType}={}) {
  const usesProsody=prosodyPolicy(bandPolicy);
  const completeProsody=usesProsody&&chunks.length>0&&chunks.every(item=>hasProsody(item)&&hasRecognizedSpeech(item));
  const usable=chunks.filter(item=>Number.isFinite(item?.fluency)||Number.isFinite(item?.accuracy));
  if(!usable.length&&!completeProsody) throw Error('Azure pronunciation assessment returned no usable delivery scores.');
  const average=(key,values=usable,weight=chunkSeconds)=>{
    const rows=values.filter(item=>Number.isFinite(item[key]));
    if(!rows.length)return null;
    const total=rows.reduce((sum,item)=>sum+weight(item),0);
    return round1(rows.reduce((sum,item)=>sum+item[key]*weight(item),0)/total);
  };
  const accuracy=average('accuracy'),fluency=average('fluency'),prosody=average('prosody'),completeness=average('completeness');
  const intonation=completeProsody?chunks:usable;
  let monotone;
  if(intonation.some(item=>item.monotone===true))monotone=true;
  else if(intonation.length&&intonation.every(item=>item.monotone===false))monotone=false;
  const usesPronScore=bandPolicy===PRONSCORE_PROSODY_VERSION;
  // Weight ProsodyScore by the speech Azure actually recognized.
  const fluencyRaw=usesProsody
    ? (completeProsody?average('prosody',chunks,recognizedSeconds):null)
    : fluency;
  const pronScore=usesProsody
    ? (chunks.length&&chunks.every(item=>validAzureScore(item.pronScore)&&hasRecognizedSpeech(item))
      ? average('pronScore',chunks,recognizedSeconds):null)
    : average('pronScore');
  const pronunciationRaw=usesPronScore?pronScore:accuracy;
  const completeComposite=completeProsody&&pronScore!==null&&chunks.every(item=>validAzureScore(item.accuracy));
  // Keep the composite and its comparison scores from the same Azure assessment.
  const comparison=completeComposite?{
    pronunciationComposite:pronScore,
    pronunciationAccuracy:accuracy,
    prosody:fluencyRaw
  }:null;
  const issues=[];
  for(const item of usable)for(const word of item.words||[]) {
    const flagged=usesPronScore?pronunciationWordCue(word):word.errorType!=='None'||hasLowWordAccuracy(word);
    if(flagged){const {phonemeScores,...cue}=word;issues.push(cue);}
  }
  const weakest=usefulPracticeWords([...new Map(issues.sort((a,b)=>(a.accuracy??101)-(b.accuracy??101)).map(item=>[item.word.toLowerCase(),item])).values()]);
  const enough=evidence?.sufficient!==false;
  const pronunciationBand=enough?band5(pronunciationRaw,bandPolicy,{trait:'pronunciation',type:questionType}):null;
  const fluencyBand=enough?band5(fluencyRaw,bandPolicy,{trait:'fluency',type:questionType}):null;
  const evidenceText=evidence&&!enough
    ? (Number.isFinite(evidence.coverage)
      ? 'Only '+evidence.matchedWords+' of '+evidence.referenceWords+' reference words were matched in '+evidence.durationSeconds+' seconds.'
      : 'Only '+evidence.spokenWords+' words were available in '+evidence.durationSeconds+' seconds.')
    : '';
  const missingTraits=usesProsody&&enough
    ? [pronunciationBand===null?'pronunciation':null,fluencyBand===null?'fluency':null].filter(Boolean)
    : [];
  const compositeCoaching=weakest.length
    ? 'Replay the flagged words and compare them with a reference pronunciation. Practise them in the same phrase if a difference makes them hard to understand.'
    : 'Replay a short phrase and check how clearly the words, stress and rhythm carry your meaning.';
  return {
    deliveryVersion:bandPolicy,
    deliveryRubricVersion:DELIVERY_RUBRIC_VERSION,
    deliveryCalibration:usesPronScore?'Pronunciation uses Azure PronScore. Fluency uses Azure ProsodyScore.':
      usesProsody?'Fluency uses Azure prosody.':'Independent Azure trait signals; prosody and weak-word flags are diagnostic only.',
    ...(missingTraits.length?{deliveryFailureTraits:missingTraits}:{}),
    ...(enough&&comparison?{azurePronunciationComparison:comparison}:{}),
    pronunciation:{
      score:pronunciationBand,maximum:5,raw:pronunciationRaw,
      descriptor:pronunciationBand===null?'':usesPronScore?'Clarity, stress and rhythm':descriptor('pronunciation',pronunciationBand),
      coaching:pronunciationBand===null?'':usesPronScore?compositeCoaching:
        coaching('pronunciation',{score:pronunciationBand,accuracy,prosody,words:weakest}),
      accuracy,prosody,completeness,pronScore,words:weakest,
      ...(monotone===undefined?{}:{monotone})
    },
    fluency:{
      score:fluencyBand,maximum:5,raw:fluencyRaw,
      descriptor:usesProsody?(fluencyBand===null?'':'Stress, rhythm and intonation'):enough?descriptor('fluency',fluencyBand):'',
      coaching:usesProsody
        ? (fluencyBand===null?'':'Practise one sentence. Stress the words that carry the main idea and vary your pitch as the meaning changes.')
        : enough?coaching('fluency',{score:fluencyBand,fluency,prosody}):'',
      ...(usesProsody?{measure:'prosody',...(usesPronScore?{acousticFluency:fluency}:{}),monotone:monotone??null}:{acousticFluency:fluency,prosody})
    },
    deliveryEvidence:evidence||null,
    deliveryStatus:enough
      ? (missingTraits.includes('pronunciation')?'Pronunciation assessment unavailable for this recording.':
        missingTraits.includes('fluency')?'Fluency assessment unavailable for this recording.':'Audio assessed — PTE-style practice estimate')
      : 'Not enough speech for a reliable pronunciation or oral-fluency estimate. '+evidenceText,
    deliveryAssessment:enough
      ? usesPronScore?'Practice estimate from the saved recording.':'Independent practice estimate from the saved recording; not Pearson scoring.'
      : 'Delivery scores are withheld when the response is too short or too incomplete to support a reliable PTE-style estimate.',
    deliveryProvider:'azure-speech-pronunciation'
  };
}

function timedAzureWords(chunks) {
  return chunks.flatMap(({words, offset, weight})=>(words||[])
    .filter(word=>Number.isFinite(word.start)&&Number.isFinite(word.end)&&word.end<=weight+.05
      &&word.errorType!=='Omission'&&word.errorType!=='Insertion')
    .map(word=>({...word,offset,start:offset+word.start,end:offset+Math.min(word.end,weight)})))
    .filter(word=>word.end>word.start)
    .sort((a,b)=>a.start-b.start);
}
function pronunciationFeedback(words,{azureOnly=false,usesPronScore=false}={}) {
  const reliable=words.filter(word=>word.errorType==='None'&&word.accuracy>=90);
  const strong=[...reliable].sort((a,b)=>b.word.length-a.word.length)[0];
  const flagged=words.filter(word=>usesPronScore?pronunciationWordCue(word):
    (azureOnly&&word.errorType==='Mispronunciation')||((azureOnly||word.word.length>2)&&hasLowWordAccuracy(word)))
    .sort((a,b)=>(a.accuracy??100)-(b.accuracy??100));
  const seen=new Set(), weak=[];
  for(const word of flagged){
    const key=word.word.toLowerCase();
    if(seen.has(key))continue;
    seen.add(key);
    weak.push(word);
    if(weak.length===(azureOnly?3:1))break;
  }
  const mark=(kind,word,observation)=>({kind,phrase:word.word,start:word.start,end:word.end,observation});
  return [
    ...(strong?[mark('strength',strong,'This word came through clearly.')]:[]),
    ...weak.map(word=>mark('practice-cue',word,usesPronScore
      ? 'Compare this word in your recording with a reference. Practise it in the phrase if it is hard to understand.'
      : azureOnly
        ? 'Replay this word and listen for clear sounds and an audible ending. Then practise it in the same phrase.'
        : 'Say this word on its own, then repeat it in the same phrase. Listen for clear sounds and a clear ending.'))
  ];
}
function replayFeedback(words, acoustic, questionType, seconds, options) {
  const {azureOnly=false}=options;
  const pronunciation=pronunciationFeedback(words,options);
  const phraseStart=words.findIndex((_,index)=>words.slice(index,index+3).length===3
    && words.slice(index,index+3).every((word,position)=>word.errorType==='None'&&word.accuracy>=90
      && (!position||(word.start>=words[index+position-1].end-.05&&word.start-words[index+position-1].end<=.3))));
  const phrase=phraseStart>=0?words.slice(phraseStart,phraseStart+3):null;
  const strength=phrase?{kind:'strength',phrase:phrase.map(word=>word.word).join(' '),start:phrase[0].start,end:phrase[2].end,
    observation:'These words came through in one connected stretch.'}:null;
  if(azureOnly){
    const gaps=words.slice(1).flatMap((word,index)=>{
      const previous=words[index], pause=word.start-previous.end;
      if(word.offset!==previous.offset||pause<.8)return [];
      return [{pause,kind:'practice-cue',phrase:previous.word+' … '+word.word,start:previous.start,end:word.end,
        observation:'There is a '+pause.toFixed(1)+'-second gap here. Listen for whether it breaks a phrase. If it does, practise saying the words together.'}];
    }).sort((a,b)=>b.pause-a.pause).slice(0,2).sort((a,b)=>a.start-b.start);
    return {pronunciation,fluency:[...(strength?[strength]:[]),...gaps]};
  }
  const pause=acoustic.find(row=>row.praat?.pauseSeconds>0);
  const before=pause&&[...words].reverse().find(word=>word.end<=pause.start+.05&&pause.start-word.end<1);
  const after=pause&&words.find(word=>word.start>=pause.end-.05&&word.start-pause.end<1);
  const coaching={
    ra:'Read this line again and let punctuation guide where you pause.',
    rs:'Repeat the same words in order and carry each short phrase through to its end.',
    di:'Say the comparison or trend as one idea, then pause before the next detail.',
    rl:'Finish the main point in one phrase, then pause before the supporting detail.',
    sgd:'Finish the current speaker’s point, then pause before switching to the next speaker.',
    rts:'Finish the reason or request you’re making, then pause before moving to the next idea.'
  };
  const fluency=[
    ...(strength?[strength]:[]),
    ...(pause?[{...pause,kind:'practice-cue',
      phrase:before&&after?before.word+' … '+after.word:undefined,
      start:Math.max(0,Math.min(before?.start??pause.start,pause.start-.4)),
      end:Math.min(seconds,Math.max(after?.end??pause.end,pause.end+.4)),
      observation:'Listen for whether the quiet interval separates ideas or interrupts a phrase. '+(coaching[questionType]||'Pause when you finish an idea.')}]:[]),
    ...acoustic.filter(row=>row!==pause)
  ];
  return {pronunciation,fluency};
}

function suffixForMime(mime) {
  return {'audio/webm':'webm','audio/mp4':'mp4','audio/wav':'wav','audio/mpeg':'mp3'}[mime]||'bin';
}

async function splitToWav(recording,{directory,ffmpeg='ffmpeg'}={}) {
  const work=directory||await fs.mkdtemp(path.join(os.tmpdir(),'pte-delivery-'));
  const owned=!directory,source=path.join(work,'source.'+suffixForMime(recording.mime)),pattern=path.join(work,'chunk-%03d.wav');
  try {
    await fs.writeFile(source,Buffer.from(recording.data,'base64'));
    await run(ffmpeg,[
      '-hide_banner','-loglevel','error','-y','-i',source,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',
      '-f','segment','-segment_time',String(CHUNK_SECONDS),'-reset_timestamps','1',pattern
    ],{timeout:60000,maxBuffer:1024*1024});
    const names=(await fs.readdir(work)).filter(name=>/^chunk-\d+\.wav$/.test(name)).sort();
    if(!names.length)throw Error('No assessable audio was produced.');
    const chunks=[];
    for(const name of names){const data=await fs.readFile(path.join(work,name));if(data.length>44)chunks.push(data);}
    return balanceShortTail(chunks);
  } finally {
    if(owned)await fs.rm(work,{recursive:true,force:true}).catch(()=>{});
  }
}

async function azureAssess(wav,reference,{apiKey=process.env.AZURE_SPEECH_KEY,endpoint=endpointFromEnv(),locale=process.env.AZURE_SPEECH_LOCALE||'en-AU',scripted=false,unscripted=false,phonemes=false,request=fetch,timeoutMs=45000}={}) {
  if(!apiKey||!endpoint)throw Error('Azure Speech pronunciation assessment is not configured.');
  const config={
    ReferenceText:String(reference||'').trim(),
    GradingSystem:'HundredMark',
    Granularity:phonemes?'Phoneme':'Word',
    Dimension:'Comprehensive',
    ...(!unscripted?{EnableProsodyAssessment:'True'}:{}),
    ...(scripted?{EnableMiscue:true}:{})
  };
  if(!config.ReferenceText&&!unscripted)throw Error('No spoken words were available for delivery assessment.');
  const url=endpoint+(endpoint.includes('?')?'&':'?')+'language='+encodeURIComponent(String(locale||'en-AU'))+'&format=detailed';
  let response;try{response=await request(url,{
    method:'POST',
    headers:{
      'Ocp-Apim-Subscription-Key':apiKey,
      'Pronunciation-Assessment':Buffer.from(JSON.stringify(config),'utf8').toString('base64'),
      'Content-Type':CONTENT_TYPE,
      'Accept':'application/json'
    },
    body:wav,
    signal:AbortSignal.timeout(timeoutMs)
  });}catch{throw Object.assign(Error('Azure audio request could not be confirmed.'),{uncertain:true});}
  if(!response.ok){
    console.warn('[speaking-delivery-provider]',JSON.stringify({status:response.status}));
    const error=Error('Audio delivery assessment is temporarily unavailable.');
    error.providerStatus=response.status;
    throw error;
  }
  const json=await response.json();
  if(json?.RecognitionStatus&&json.RecognitionStatus!=='Success')throw Object.assign(Error('Azure Speech could not assess this audio.'),{code:'AZURE_RECOGNITION',recognitionStatus:json.RecognitionStatus});
  return extractAssessment(json);
}

async function assessRecording(recording,{
  transcribe,
  transcript='',
  question=null,
  apiKey=process.env.AZURE_SPEECH_KEY,
  endpoint=endpointFromEnv(),
  request=fetch,
  locale=process.env.AZURE_SPEECH_LOCALE||'en-AU',
  ffmpeg='ffmpeg',
  directory,
  intonationPolicy,chunkCache={},checkpointChunk=async()=>{},contentIndependent=false,bandPolicy=VERSION,acousticEvidence=false,reviewShortSpeech=false,includePracticeWords=false,includeScriptedContentEvidence=false,previousReview,timeoutMs,remainingTimeout,strictReviewErrors=false,
  reviewNaturalPauses=require('./speaking-fluency').reviewNaturalPauses
}={}) {
  const startedAt=Date.now();
  if(!recording?.data||!recording?.mime)throw Error('A saved recording is required for delivery assessment.');
  if(!apiKey||!endpoint)return null;
  const chunks=await splitToWav(recording,{directory,ffmpeg}),confirmed=String(transcript||'').trim(),confirmedWords=tokens(confirmed);
  const contextual=contextualBands(bandPolicy)&&CALIBRATED_TASKS.has(question?.type);
  const combineEvidence=evidenceDelivery(bandPolicy);
  const usesProsody=prosodyPolicy(bandPolicy);
  const usePraat=combineEvidence||(acousticEvidence&&!strictAzurePolicy(bandPolicy));
  const requestBudget=()=>remainingTimeout?remainingTimeout():timeoutMs;
  const reviewDelivery=(wav,seconds,q,options)=>reviewNaturalPauses(wav,seconds,q,{
    ...options,timeoutMs:requestBudget(),remainingTimeout,strictReviewErrors
  });
  const fullWav=usePraat||contextual?pcmWav(Buffer.concat(chunks.map(pcmData))):null;
  if(contextual&&recording.hash&&previousReview?.recordingHash===recording.hash&&
      previousReview.deliveryVersion===bandPolicy&&previousReview.deliveryEvidence?.sufficient===true){
    return confirmContextualDelivery(fullWav,structuredClone(previousReview),question,reviewDelivery,{missingOnly:true,strictReviewErrors});
  }
  const acoustic = usePraat ? Promise.resolve().then(()=>
    require('./speaking-praat').replayEvidence(fullWav,wavSeconds(fullWav),{maxPauses:combineEvidence?4:2})).catch(()=>[]) : [];
  const scriptedReference=['ra','rs'].includes(question?.type)?String(question?.text||'').trim():'';
  const results=[];let fallbackCursor=0,totalSeconds=0,scriptedContentEvidence;
  for(let i=0;i<chunks.length;i++){
    const wav=chunks[i],chunkHash=require('node:crypto').createHash('sha256').update(wav).digest('hex');
    const phonemes=usesProsody&&require('./full-mock/intonation-aggregate').usesPhonemes(intonationPolicy);
    const cacheKey=usesProsody?bandPolicy+':'+(phonemes?'phoneme:':'')+chunkHash:chunkHash,cached=chunkCache[cacheKey]||{};
    let reference=cached.transcript||'',scripted=false;
    const seconds=wavSeconds(wav)||1,offset=totalSeconds;totalSeconds+=seconds;
    if(cached.result){results.push({...cached.result,weight:seconds,offset});continue;}
    if(chunks.length===1&&scriptedReference){reference=scriptedReference;scripted=true;}
    else if(chunks.length===1&&confirmed)reference=confirmed;
    else if(!reference&&typeof transcribe==='function'){
      try{reference=String(await transcribe({mime:WAV_MIME,data:wav.toString('base64')},...(timeoutMs||remainingTimeout?[{timeoutMs:requestBudget()}]:[]))).trim();}catch(error){if(strictReviewErrors)throw error;}
    }
    if(!reference&&confirmedWords.length){
      // Partition by chunk index for complete-mock review. A cached Azure
      // chunk must not change the text supplied for a later uncached chunk.
      if(reviewShortSpeech){
        const from=Math.floor(i*confirmedWords.length/chunks.length);
        const to=Math.floor((i+1)*confirmedWords.length/chunks.length);
        reference=confirmedWords.slice(from,to).join(' ');
      }else{
        const remaining=confirmedWords.length-fallbackCursor,parts=chunks.length-i,take=Math.max(1,Math.ceil(remaining/parts));
        reference=confirmedWords.slice(fallbackCursor,fallbackCursor+take).join(' ');fallbackCursor+=take;
      }
    }
    if(!reference)continue;
    await checkpointChunk(cacheKey,{transcript:reference});
    const assessed=await azureAssess(wav,reference,{apiKey,endpoint,locale:usesProsody?'en-US':locale,scripted,phonemes,request,timeoutMs:requestBudget()});
    if (includeScriptedContentEvidence && scripted) {
      scriptedContentEvidence = {
        completeness: assessed.completeness,
        miscues: assessed.words.filter(word => ['Omission','Insertion'].includes(word.errorType))
          .map(({word,errorType}) => ({word,errorType}))
      };
    }
    if(!usesProsody||hasProsody(assessed)&&hasRecognizedSpeech(assessed)&&
        (bandPolicy!==PRONSCORE_PROSODY_VERSION||validAzureScore(assessed.pronScore))){
      await checkpointChunk(cacheKey,{transcript:reference,result:assessed});
    }
    assessed.weight=seconds;
    assessed.offset=offset;
    results.push(assessed);
  }
  const evidence=deliveryEvidence(question,confirmed,totalSeconds,{contentIndependent});
  const shortSpeechReview=reviewShortSpeech&&contextual&&confirmedWords.length>0&&totalSeconds>0&&!evidence.sufficient;
  const result=aggregate(results,{evidence,bandPolicy,questionType:question?.type});
  if(scriptedContentEvidence)result.scriptedContentEvidence=scriptedContentEvidence;
  if(shortSpeechReview)result.deliveryEvidence={...result.deliveryEvidence,shortSpeechReview:true};
  const observations=await acoustic;
  if(acousticEvidence&&(Number.isInteger(result.pronunciation.score)||Number.isInteger(result.fluency.score))){
    const timeline=timedAzureWords(results);
    // Only practice requests this timeline. Keep it with the pronunciation trait
    // so a retry retaining a confirmed mark retains its original word evidence.
    if(includePracticeWords&&Number.isInteger(result.pronunciation.score)){
      const covered=results.every(hasRecognizedSpeech)&&results.reduce((sum,item)=>sum+recognizedSeconds(item),0)>=totalSeconds*.5;
      result.pronunciation.practiceWords=covered?timeline.filter(item=>validAzureScore(item.accuracy)&&
        ['Mispronunciation','None'].includes(item.errorType)).slice(0,650).map(item=>({
          word:item.word,start:Number(item.start.toFixed(3)),end:Number(item.end.toFixed(3)),flagged:pronunciationWordCue(item)
        })):[];
    }
    const evidence=replayFeedback(timeline,contextual?[]:observations,question?.type,totalSeconds,{azureOnly:strictAzurePolicy(bandPolicy),usesPronScore:bandPolicy===PRONSCORE_PROSODY_VERSION});
    if(contextual)evidence.fluency.push(...observations);
    for(const trait of ['pronunciation','fluency']){
      if((!usesProsody||trait==='pronunciation')&&Number.isInteger(result[trait].score)&&evidence[trait].length)result[trait].evidence=evidence[trait];
    }
  }
  // Azure Duration is in 100-nanosecond ticks. A strong score from a
  // recognized fragment cannot establish a strong score for the whole answer.
  const fluencyResults=results.filter(usesProsody?hasProsody:item=>Number.isFinite(item.fluency));
  const ratio=fluencyResults.length&&totalSeconds>0&&fluencyResults.every(hasRecognizedSpeech)
    ? fluencyResults.reduce((seconds,item)=>seconds+recognizedSeconds(item),0)/totalSeconds : null;
  if(usesProsody&&evidence.sufficient&&(ratio===null||results.length!==chunks.length)){
    Object.assign(result.fluency,{score:null,status:'unassessed',descriptor:'',coaching:''});
    if(bandPolicy===PRONSCORE_PROSODY_VERSION&&results.length!==chunks.length){
      Object.assign(result.pronunciation,{score:null,raw:null,status:'unassessed',descriptor:'',coaching:''});
      result.deliveryFailureTraits=['pronunciation','fluency'];
      result.deliveryStatus='Delivery assessment unavailable for this recording.';
    }else{
      result.deliveryFailureTraits=[...new Set([...(result.deliveryFailureTraits||[]),'fluency'])];
      result.deliveryStatus='Fluency assessment unavailable for this recording.';
    }
    delete result.azurePronunciationComparison;
  }
  if(strictBands(bandPolicy)&&ratio!==null){
    result.deliveryEvidence.azureRecognizedFraction=ratio;
    if((usesProsody||band5(result.fluency.raw,VERSION,{trait:'fluency',type:question?.type})>=4)&&
        Number.isInteger(result.fluency.score)&&ratio<.5){
      Object.assign(result.fluency,{score:null,status:'unassessed',descriptor:'',coaching:''});
      result.deliveryFailureTraits=[...new Set([...(result.deliveryFailureTraits||[]),'fluency'])];
      result.deliveryStatus='Fluency unavailable: too little of the recording was recognized to confirm a reliable mark.';
      result.deliveryEvidence.fluencyCoverageHold=true;
      if(usesProsody)delete result.azurePronunciationComparison;
    }
  }
  if(bandPolicy===PRONSCORE_PROSODY_VERSION && (intonationPolicy||process.env.PTE_INTONATION_SHADOW==='1') &&
      (ratio>=.5||require('./speaking-intonation').isHolistic(intonationPolicy)) && results.length===chunks.length){
    await require('./speaking-intonation').assess(result,question,confirmed,timedAzureWords(results),
      pcmWav(Buffer.concat(chunks.map(pcmData))),intonationPolicy,
      ()=>require('./speaking-intonation').hasTime(startedAt,timeoutMs,remainingTimeout));
  }
  if(combineEvidence&&(result.deliveryEvidence.sufficient||shortSpeechReview)){
    // These cues are tied to the converted recording and kept for a missing-trait retry.
    // Keep the raw band and coverage separate from the spoken-phrase judgment.
    result.reviewEvidence={
      azure:{
        accuracy:result.pronunciation.raw,fluency:result.fluency.raw,prosody:result.pronunciation.prosody,
        recognizedFraction:result.deliveryEvidence.azureRecognizedFraction??null,
        words:timedAzureWords(results).slice(0,650).map(({word,start,end,accuracy,errorType})=>({
          word:String(word||'').slice(0,100),start:Number(start.toFixed(3)),end:Number(end.toFixed(3)),accuracy,errorType:String(errorType||'').slice(0,40)
        }))
      },
      praat:observations.map(({start,end,praat})=>({start,end,...praat}))
    };
    result.fluency.evidence=observations;
  }
  if (!contextual || (!result.deliveryEvidence.sufficient && !shortSpeechReview)) return result;
  const reviewed=await confirmContextualDelivery(fullWav,result,question,reviewDelivery,{strictReviewErrors});
  if(shortSpeechReview)reviewed.deliveryEvidence.sufficient=['pronunciation','fluency'].some(trait=>Number.isInteger(reviewed[trait]?.score));
  return reviewed;
}

async function confirmContextualDelivery(wav,result,question,reviewNaturalPauses,{missingOnly=false,strictReviewErrors=false}={}) {
  const policy=result.deliveryVersion;
  const reviewPronunciation=contextualPronunciation(policy)&&(!missingOnly||!Number.isInteger(result.pronunciation?.score));
  const reviewFluency=!missingOnly||!Number.isInteger(result.fluency?.score);
  const review=await Promise.resolve().then(()=>reviewNaturalPauses(wav,wavSeconds(wav),question,{
    includePronunciation:reviewPronunciation,includeFluency:reviewFluency,reviewEvidence:result.reviewEvidence,deliveryVersion:policy
  })).catch(error=>{if(strictReviewErrors)throw error;return null;});
  const failures=new Set(result.deliveryFailureTraits||[]);
  for(const name of [ ...(reviewPronunciation?['pronunciation']:[]), ...(reviewFluency?['fluency']:[])]){
    const trait=result[name];
    const candidate=name==='fluency'?review:review?.pronunciation;
    const azureBand=trait.azureBand??band5(trait.raw,policy,{trait:name,type:question.type});
    if(!Number.isInteger(candidate?.score)){
      Object.assign(trait,{azureBand,score:null,status:'unassessed',descriptor:'',coaching:''});
      failures.add(name);
      continue;
    }
    Object.assign(trait,{score:candidate.score,azureBand,status:'scored',provider:'openai',
      version:contextualBands(policy)?policy:NATURAL_PAUSES_VERSION,
      ...(name==='fluency'?{fluencyPolicy:contextualBands(policy)?policy:NATURAL_PAUSES_VERSION,fluencyModel:review.model}:{}),
      descriptor:descriptor(name,candidate.score),reason:candidate.reason,coaching:candidate.coaching??candidate.nextStep,
      ...(candidate.secondReview?{secondReview:candidate.secondReview}:{}),
      evidence:[...candidate.evidence,...(trait.evidence||[]).filter(item=>item.kind==='acoustic-observation')]});
    failures.delete(name);
    if(name==='fluency')delete result.deliveryEvidence.fluencyCoverageHold;
  }
  result.deliveryFailureTraits=[...failures];
  if(strictReviewErrors&&review?.failures)result.deliveryReviewFailures=review.failures;
  else delete result.deliveryReviewFailures;
  result.deliveryStatus=failures.size?'One or more audio marks could not be confirmed for this recording.'
    :'Audio assessed — PTE-style practice estimate';
  return result;
}

async function retryContextualFluency(recording,cached,{question,reviewNaturalPauses=require('./speaking-fluency').reviewNaturalPauses,timeoutMs}={}) {
  if(!recording?.hash||recording.hash!==cached?.recordingHash||cached.deliveryEvidence?.sufficient!==true||
      !contextualBands(cached.deliveryVersion)||!CALIBRATED_TASKS.has(question?.type))return cached;
  if(Number.isInteger(cached.fluency?.score)&&(!contextualPronunciation(cached.deliveryVersion)||
      Number.isInteger(cached.pronunciation?.score)))return cached;
  const chunks=await splitToWav(recording);
  const fullWav=pcmWav(Buffer.concat(chunks.map(pcmData)));
  const review=timeoutMs?(wav,seconds,q,options)=>reviewNaturalPauses(wav,seconds,q,{...options,timeoutMs}):reviewNaturalPauses;
  return confirmContextualDelivery(fullWav,structuredClone(cached),question,review,{missingOnly:true});
}

module.exports={pronunciationWordCue,VERSION,STRICT_VERSION,PRACTICE_PROSODY_VERSION,PRONSCORE_PROSODY_VERSION,prosodyPolicy,strictAzurePolicy,NATURAL_PAUSES_VERSION,CONTEXTUAL_DELIVERY_VERSION,EVIDENCE_DELIVERY_VERSION,EVIDENCE_DELIVERY_V2,EVIDENCE_DELIVERY_V3,contextualBands,contextualPronunciation,FREE_RESPONSE_VERSION,PREVIOUS_VERSION,CHUNK_SECONDS,endpointFromEnv,isConfigured,configurationSummary,band5,reband,descriptor,coaching,usefulPracticeWords,pronunciationFeedback,tokens,lcsLength,deliveryEvidence,extractAssessment,aggregate,azureAssess,assessRecording,retryContextualFluency,splitToWav,wavSeconds,pcmData,pcmWav,balanceShortTail};
