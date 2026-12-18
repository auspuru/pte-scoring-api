'use strict';
const {hash}=require('./scoring-jobs');
const VERSION='speaking-available-marks-2026-11-06.1';
const REQUIRED_VERSION='speaking-complete-results-v1';
const notes={
 'recording-missing':'No recording was available when this report was prepared. This question does not contribute to the score.',
 'quiet-audio':'The recording was too quiet to assess. This question does not contribute to the score.',
 'unintelligible-audio':'No intelligible speech was recognised. This question does not contribute to the score.',
 'recording-unavailable':'The saved recording could not be prepared for assessment. This question does not contribute to the score.',
 'assessment-unavailable':'The assessment was unavailable when this report was prepared. The saved response is retained and this question does not contribute to the score.'
};
const policy=questions=>({version:VERSION,questionsHash:hash(questions)});
const requiredPolicy=questions=>({version:REQUIRED_VERSION,questionsHash:hash(questions)});
const active=a=>[VERSION,REQUIRED_VERSION].includes(a?.assessmentProfile?.completionPolicy?.version)
 &&Array.isArray(a.questions)&&a.assessmentProfile.completionPolicy.questionsHash===hash(a.questions);
const requiresComplete=a=>a?.assessmentProfile?.completionPolicy?.version===REQUIRED_VERSION&&active(a);
const pendingCurrentReview=a=>Object.values(a?.deliveryReassessments||{}).some(operation=>operation?.currentRules&&['queued','running','paused','review'].includes(operation.status));
const missingProof=(a,index)=>hash({version:VERSION,id:a.id,index,question:a.questions[index],policy:a.assessmentProfile.completionPolicy,reason:'recording-missing'});
function omissions(a,at){const values={...a.assessment?.omissions};if(active(a)&&!requiresComplete(a))a.questions.forEach((q,index)=>{if(q.type!=='intro'&&!a.responses[index]?.recording)values[index]||={version:VERSION,proof:missingProof(a,index),at,originalResponseHash:hash(a.responses[index]||null),reason:'recording-missing'};});return values;}
function evidence(q,r={}){return hash({question:q,recording:r.recording?.hash||null,transcript:r.transcript,transcriptionStatus:r.transcriptionStatus,content:r.content,azure:r.azure,manualDeliveryOverrides:r.manualDeliveryOverrides});}
// Unlike a skipped answer, a submitted response without a confirmed mark is
// omitted after the reporting deadline. Bind the decision to the saved input
// and every retained mark so a stale decision cannot mask a replacement.
const REPORT_WAIT_MS=15*60*1000;
const CUTOFF='speaking-report-cutoff-v1';
function deadlineDue(a,at){
 return a?.status==='submitted'&&!a.practiceSet&&Array.isArray(a.questions)&&Array.isArray(a.responses)
  &&Number.isFinite(a.finishedAt)&&Number.isFinite(at)&&at>=a.finishedAt+REPORT_WAIT_MS
  &&!require('./mock-result-review').held(a)&&!pendingCurrentReview(a)&&!require('./speaking-mock-submission').blocked(a)
  &&(!a.assessmentProfile?.completionPolicy||active(a));
}
function cutoffProof(id,index,q,r,profile,finishedAt,at){
 return hash({version:CUTOFF,id,index,profile,finishedAt,at,evidence:evidence(q,r),skipped:r.skipped,reason:r.reason});
}
function cutoffReceipt(a,index,at){
 return {version:CUTOFF,finishedAt:a.finishedAt,at,proof:cutoffProof(a.id,index,a.questions[index],a.responses[index],a.assessmentProfile,a.finishedAt,at)};
}
function cutoffMatches(id,index,q,r,profile){
 const receipt=r?.assessmentCutoff;
 return !!(receipt?.version===CUTOFF&&Number.isFinite(receipt.finishedAt)&&Number.isFinite(receipt.at)
  &&receipt.at>=receipt.finishedAt+REPORT_WAIT_MS&&receipt.proof===cutoffProof(id,index,q,r,profile,receipt.finishedAt,receipt.at));
}
function excludedAtCutoff(a,index){
 const r=a.responses?.[index];
 return !!(r?.assessmentCutoff&&a.status==='submitted'&&!a.practiceSet&&r.assessmentCutoff.finishedAt===a.finishedAt
  &&cutoffMatches(a.id,index,a.questions[index],r,a.assessmentProfile));
}
function receipt(q,r,reason,at){return {version:VERSION,evidenceHash:evidence(q,r),reason,at};}
function validOutcome(q,r){const value=r?.assessmentOutcome;return !!(value?.version===VERSION&&value.evidenceHash===evidence(q,r)&&Number.isFinite(value.at)&&['available',...Object.keys(notes)].includes(value.reason));}
function quietOutcome(q,r){return !!r?.recording?.hash&&r.assessmentOutcome?.reason==='quiet-audio'&&validOutcome(q,r);}
function noSpeechOutcome(q,r){
 return quietOutcome(q,r)||!!r?.recording?.hash&&r.assessmentOutcome?.reason==='unintelligible-audio'
  &&r.transcriptionStatus==='assessed'&&typeof r.transcript==='string'&&!r.transcript.trim()&&validOutcome(q,r);
}
function replacement(a,index){
 const r=a.responses?.[index],proof=r?.deliveryReplacement,op=a.deliveryReassessments?.[proof?.operation];
 const item=Array.isArray(op?.items)?op.items.find(row=>row?.index===index):null;
 return !!(op?.status==='published'&&item?.status==='complete'&&proof.evidenceHash===evidence(a.questions[index],r)
   &&item.appliedHash===proof.evidenceHash&&item.questionId===a.questions[index].id);
}
async function quiet(recording,{prepare=require('./speaking-delivery').splitToWav}={}){
 const bytes=Buffer.from(recording.data||'','base64');
 if(!bytes.length||hash(bytes)!==recording.hash)throw Error('The saved recording could not be verified.');
 const chunks=await prepare(recording),delivery=require('./speaking-delivery');
 return require('./full-mock/adapters').quietRecording({mime:'audio/wav',data:delivery.pcmWav(Buffer.concat(chunks.map(delivery.pcmData))).toString('base64')});
}
function changes(a){return Object.values(a.deliveryReassessments||{}).filter(op=>op.status==='published').sort((a,b)=>b.publishedAt-a.publishedAt).map(op=>({publishedAt:op.publishedAt,
 changes:op.items.filter(item=>item.status==='complete').flatMap(item=>{
  const before=item.previousScores||{},after=item.publishedScores||{},q=a.questions[item.index];
  const traits=['content','pronunciation','fluency'].filter(key=>Number.isFinite(after[key])&&before[key]!==after[key]).map(key=>({trait:{content:'Content',pronunciation:'Pronunciation',fluency:'Oral fluency'}[key],before:Number.isFinite(before[key])?before[key]:null,after:after[key],maximum:key==='content'?require('./speaking-mock-report').contentMaximum(q):5}));
  return traits.length?[{number:item.number,label:require('./speaking-mock-report').LABELS[q.type]||'Speaking',traits}]:[];
 })})).filter(op=>op.changes.length);}
module.exports={REPORT_WAIT_MS,deadlineDue,cutoffReceipt,cutoffMatches,excludedAtCutoff,VERSION,REQUIRED_VERSION,policy,requiredPolicy,active,requiresComplete,pendingCurrentReview,omissions,evidence,receipt,validOutcome,quietOutcome,noSpeechOutcome,replacement,quiet,notes,changes};
