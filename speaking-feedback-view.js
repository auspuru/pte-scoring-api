'use strict';

const {addMeasurements} = require('./speaking-praat');

function projectEvidence({kind, phrase, start, end, impact, observation, praat} = {}) {
  if (kind !== 'acoustic-observation') return {kind, phrase, start, end, impact, observation};
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start ||
      typeof observation !== 'string' || !observation.trim()) return null;
  return addMeasurements([{kind, start, end, observation: observation.trim()}], [praat])[0];
}

function azureScore90(raw) {
  return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? Math.round(raw * 9) / 10 : null;
}

function rawAzure(value) {
  if(value?.locale!=='en-US')return null;
  const score=name=>Number.isFinite(value[name])&&value[name]>=0&&value[name]<=100?value[name]:null;
  const scores={accuracy:score('accuracy'),fluency:score('fluency'),prosody:score('prosody'),
    monotone:typeof value.monotone==='boolean'?value.monotone:null};
  return Object.values(scores).some(value=>value!==null)?scores:null;
}

// Only teaching text and playback cues belong in student reports.
function studentVoiceReview(review) {
  if (!['pitch','pronunciation','fluency'].every(k=>typeof review?.[k]==='string' && review[k].trim())) return;
  const clips=(Array.isArray(review.clips)?review.clips:[]).slice(0,650).flatMap(item=>{
    const {word,start,end,cue,pause}=item||{};
    if(typeof word!=='string'||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>130)return [];
    return [{word:word.slice(0,100),start,end,cue:['stress','suggest','sound','restart'].includes(cue)?cue:'plain',
      ...(item.repair===true?{repair:true}:{}),
      ...(item.repeat===true?{repeat:true}:{}),
      ...(['flat','swing'].includes(item.tone)?{tone:item.tone}:{}),
      ...(['pause','check','restart'].includes(pause)?{pause}:{})}];
  });
  return {pitch:review.pitch.replace(/^\d+(?:\.\d+)? semitones\.\s*/i,''),pronunciation:review.pronunciation,fluency:review.fluency,clips};
}

function studentEvidence(value) {
  if(!value)return null;
  const fields=['sufficient','durationSeconds','spokenWords','referenceWords','matchedWords','coverage','fluencyCoverageHold','azureRecognizedFraction'];
  return Object.fromEntries(fields.filter(k=>typeof value[k]==='boolean'||Number.isFinite(value[k])).map(k=>[k,value[k]]));
}

function deliveryTrait(trait, {strictAzure=false,voiceReview}={}) {
  if (!trait) return null;
  const {score, maximum, status, descriptor, reason, coaching, nextStep} = trait;
  const words = Array.isArray(trait.words) ? trait.words.map(({word}) => ({word})) : [];
  const evidence = Array.isArray(trait.evidence) ? trait.evidence.filter(Boolean).map(projectEvidence).filter(Boolean) : [];
  return {score, maximum, status, descriptor, reason, coaching, nextStep, words, evidence,
    ...(voiceReview&&!trait.manualOverride?{voiceReview:studentVoiceReview(voiceReview)}:{}),
    ...(strictAzure ? {score90: Number.isFinite(score) && trait.manualOverride !== true && trait.provider !== 'openai'
      ? azureScore90(trait.raw) : null} : {})};
}

module.exports = {studentEvidence, studentVoiceReview, deliveryTrait, azureScore90, rawAzure};
