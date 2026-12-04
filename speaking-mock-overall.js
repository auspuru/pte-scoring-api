'use strict';
const rubric = require('./delivery-rubric');
const archivedDelivery = require('./gpt-speaking-delivery');
const VERSION = 'whole-speaking-audio-2026-10-25.1';

function normalize(raw,durations){
  if(typeof raw?.assessable!=='boolean'||typeof raw.summary!=='string'||!raw.summary.trim()||raw.summary.length>1000)throw Error('Incomplete whole-test audio review.');
  const total=durations.reduce((s,n)=>s+n,0),assessment={},prepared=rubric.normalizeDelivery(raw);
  for(const name of ['pronunciation','fluency']){
    const trait=prepared[name];if(!trait||!Array.isArray(trait.evidence))throw Error('Incomplete whole-test audio review.');
    const clips=new Set();
    const evidence=trait.evidence.map(e=>{
      const i=e?.recording-1;
      if(!Number.isInteger(i)||i<0||i>=durations.length||!Number.isFinite(e.start)||!Number.isFinite(e.end)||e.start<0||e.end<=e.start||e.end>durations[i]+.01){
        const number=value=>Number.isFinite(value)?value:null;
        throw Object.assign(Error('Unsupported whole-test audio evidence.'),{code:'WHOLE_VALIDATION',evidenceIssue:{trait:name,recording:number(i+1),start:number(e?.start),end:number(e?.end),durationSeconds:number(durations[i]),reason:!Number.isInteger(i)||i<0||i>=durations.length?'recording_index':'timestamp_range'}});
      }
      if(e.kind==='score-impact')clips.add(i);
      const offset=durations.slice(0,i).reduce((s,n)=>s+n,0);return {...e,start:e.start+offset,end:e.end+offset};
    });
    if(trait.status==='scored'&&trait.score<5&&clips.size<2)throw Error('A single answer cannot establish a whole-test recurring weakness.');
    assessment[name]={...trait,evidence};
  }
  const validated=archivedDelivery.normalize(assessment,{sufficient:true,durationSeconds:total});
  if(raw.assessable&&(!Number.isInteger(raw.overallScore)||raw.overallScore<10||raw.overallScore>90||validated.pronunciation.score==null||validated.fluency.score==null))throw Error('Unverified whole-test speaking estimate.');
  if(!raw.assessable&&(raw.overallScore!==null||validated.pronunciation.score!==null||validated.fluency.score!==null))throw Error('Unverified whole-test speaking estimate.');
  // A blind holistic estimate must agree with its own evidence, without ever
  // comparing, averaging or importing individual-question marks.
  if(raw.assessable&&raw.overallScore<85&&validated.pronunciation.score===5&&validated.fluency.score===5)
    throw Object.assign(Error('The overall band contradicts the clear whole-test delivery assessment.'),{code:'WHOLE_VALIDATION',validationIssue:'overall_band_conflict'});
  return {...validated,scope:'whole-test',version:VERSION,status:raw.assessable?'assessed':'unassessed',overallScore:raw.overallScore,maximum:90,summary:raw.summary,
    assessment:'Independent whole-test speaking-delivery estimate; not Pearson scoring.',recordingCount:durations.length,
    ...Object.fromEntries(['pronunciation','fluency'].map(name=>[name,{...validated[name],evidence:prepared[name].evidence}]))};
}
function parseReview(choice,durations){
  if(choice?.message?.refusal)throw Object.assign(Error('The whole-test audio review was not completed.'),{code:'WHOLE_REFUSAL'});
  const calls=choice?.message?.tool_calls;let text;
  // Archived function responses can have finish_reason=stop. They still need
  // a complete, validated judgment.
  if(['stop','tool_calls'].includes(choice?.finish_reason)&&calls?.length===1&&calls[0]?.function?.name==='record_mock_delivery')text=calls[0].function.arguments;
  else if(choice?.finish_reason==='stop'&&!calls?.length&&typeof choice?.message?.content==='string')text=choice.message.content.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i,'$1');
  else throw Object.assign(Error('Incomplete whole-test audio review.'),{code:choice?.finish_reason==='length'?'WHOLE_TRUNCATED':'WHOLE_INCOMPLETE'});
  try{return normalize(JSON.parse(text),durations);}
  catch(error){error.code||='WHOLE_VALIDATION';throw error;}
}
module.exports = { VERSION, normalize, parseReview };
