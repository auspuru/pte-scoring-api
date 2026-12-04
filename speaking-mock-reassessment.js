'use strict';
const rtsContent=require('./situation-content-policy-developed');
const {hash}=require('./scoring-jobs'),report=require('./speaking-mock-report'),completion=require('./speaking-mock-completion');
const continuous=require('./azure-continuous-delivery');
const delivery=require('./speaking-delivery');
const fluency=require('./speaking-fluency');
const submission=require('./speaking-mock-submission');
const deadlineScore=require('./speaking-mock-deadline-score');
const resultReview=require('./mock-result-review');
const {WINDOW_MS:RESPONSE_TIMEOUT_MS,createWindow}=require('./speaking-assessment-window');
const WORKER_LEASE_MS = RESPONSE_TIMEOUT_MS + 60 * 1000;
const REASSESSMENT_RETRY_DELAYS=[30000,120000];
const fail=(message,status=409)=>Object.assign(Error(message),{status});
function metadata(response){const r=structuredClone(response||{});if(r.recording)delete r.recording.data;return r;}
function originalAzureRaw(a,index){
 const recordingHash=a.responses[index]?.recording?.hash;
 const valid=response=>response?.recording?.hash===recordingHash&&response.azure?.status==='assessed'
  &&(!response.azure.recordingHash||response.azure.recordingHash===recordingHash)
  &&['pronunciation','fluency'].every(key=>Number.isFinite(response.azure[key]?.raw)&&response.azure[key].raw>=0&&response.azure[key].raw<=100);
 const operations=Object.values(a.deliveryReassessments||{}).sort((left,right)=>(left.at||0)-(right.at||0));
 for(const operation of operations)for(const item of operation.items||[])if(item.index===index&&valid(item.previous))return item.previous.azure;
 return valid(a.responses[index])?a.responses[index].azure:null;
}
const fingerprint=a=>hash({id:a.id,questions:a.questions,profile:a.assessmentProfile,responses:(Array.isArray(a.responses)?a.responses:[]).map(metadata),exclusions:a.assessmentExclusions,review:a.instructorReview,submission:a.submission});
const profiles=a=>({speaking:{practiceIndex:report.summarize(a).azure.overallScore}});
const finished=item=>item.status==='complete'||item.status==='skipped';
const activeJob=row=>['pending','running','retry_wait'].includes(row.status);
const hasSavedQuestions=a=>Array.isArray(a.questions)&&a.questions.every(q=>q&&typeof q.id==='string'&&typeof q.type==='string');
function retryableRecordings(operations) {
 const latest = new Map();
 for (const op of Object.values(operations || {}).sort((a,b) => (a.at || 0) - (b.at || 0))) {
  for (const item of op.items || []) latest.set(item.questionId, op.currentRules ? null : item);
 }
 return new Map([...latest].filter(([,item]) => item?.status === 'confirmation-pending'));
}
function create({store,jobStore,transcribe,callModel,reviewFluency,gradePearsonContent,assessAzure,currentProfile,assessCurrent,gradeContent=(q,text,{timeoutMs})=>require('./speaking-scoring').grade(q,text,(prompt,context)=>callModel(prompt,{...context,timeoutMs}),{academyDescribeImage:true}),
 assess=continuous.assessRecording,providerConfiguration=()=>assess===continuous.assessRecording?continuous.configuration():{ready:true},rebandCurrent=assess===continuous.assessRecording,quietRecording=completion.quiet,now=Date.now}={}){
 const running=new Map();let recovering=false;
 function check(a,{inventory=false}={}){if(!a)throw fail('Speaking mock attempt not found.',404);if(a.status!=='submitted')throw fail('A submitted Speaking mock attempt is required.');if(inventory)return;const reason=inventoryRestriction(a);if(reason)throw fail(reason);}
 function inventoryRestriction(a){if(!hasSavedQuestions(a)||!Array.isArray(a.responses))return 'The saved questions or responses are unavailable.';const summary=report.summarize(a).azure;if(a.assessmentProfile?.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION)return 'Individual recording reassessment is unavailable for this earlier Pearson review. Use whole-mock reassessment under current rules.';if(fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy)&&!assessAzure)return 'The current Azure assessor is unavailable. Recordings can be inspected but cannot be sent.';const review=require('./mock-result-review');if(a.submission?.state==='finalizing'||a.lease?.expiresAt>now()||!summary.coverageValid||!summary.supported)return 'Assessment is not settled. Saved recordings are listed but cannot be sent from this panel yet.';if(review.held(a)){if(!fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy))return 'The historical instructor review is still held. Saved recordings are listed but cannot be sent from this panel yet.';try{review.verify(a,'speaking');}catch(error){return error.message;}}return null;}
 async function read(owner,id,{inventory=false}={}){const a=await store.get(owner,id,{omitMockAudio:true});check(a,{inventory});const rows=jobStore?await jobStore.list(owner,id):[];const active=rows.some(row=>['pending','running','retry_wait'].includes(row.status));if(active&&!inventory)throw fail('Assessment work is active. Refresh when it has settled.');return {a,rows,restriction:inventoryRestriction(a)||(active?'Assessment work is active. Refresh when it has settled.':null)};}
 function currentRestriction(owner,a,rows=[]){
  if(typeof assessCurrent!=='function'||typeof currentProfile!=='function')return 'Current Speaking Mock scoring is unavailable.';
  if(!hasSavedQuestions(a)||!Array.isArray(a.responses))return 'The saved questions or responses are unavailable.';
  const summary=report.summarize(a).azure;
  if(!summary.coverageValid||!summary.supported)return 'The saved question set could not be verified.';
  if(!completion.requiresComplete({questions:a.questions,assessmentProfile:currentProfile(owner,a.questions)}))return 'Current whole-mock scoring is unavailable.';
  if(a.submission?.state==='finalizing'||a.lease?.expiresAt>now()||rows.some(activeJob))return 'Assessment work is active. Refresh when it has settled.';
  if(resultReview.held(a))try{resultReview.verify(a,'speaking');}catch(error){return error.message;}
  if(a.instructorReview?.status==='published'&&!resultReview.publicationValid(a,'speaking'))return 'The earlier instructor publication could not be verified.';
  return null;
 }
 function currentItems(a,rows){
  const marks=report.summarize(a).azure.questions;
  return marks.map((row,index)=>{
   const q=a.questions[row.index],response=a.responses[row.index];
   const item={questionId:q.id,index:row.index,number:index+1,type:q.type,questionHash:hash(q),previous:metadata(response),
    previousScores:{content:row.content,pronunciation:row.pronunciation,fluency:row.fluency}};
   if(response?.recording?.hash){
    if(blocked(a,row.index,rows))return {...item,status:'confirmation-pending',message:'An earlier request still needs confirmation.'};
    return {...item,status:'queued'};
   }
   const deadline=deadlineScore.credited(a,row.index);
   const missingUpload=[...(a.submission?.pending||[]),...(a.submission?.missing||[]),...(a.submission?.unattempted||[])].includes(row.index);
   if(deadline||response?.skipped===true&&!response.recording&&!response.transcript&&!missingUpload)return {...item,status:'skipped'};
   return {...item,status:'failed',message:'No verified recording is available for this question.'};
  });
 }
 function applyCurrent(a,op){
  if(!op.items.every(finished))throw fail('Every question needs a confirmed mark or saved skip before the replacement report can be published.');
  const deadlineRecorded=deadlineScore.valid(a);
  op.original={profile:structuredClone(a.assessmentProfile),assessment:structuredClone(a.assessment),grading:structuredClone(a.grading),
   instructorReview:structuredClone(a.instructorReview),deadlineZeroPublication:structuredClone(a.deadlineZeroPublication)};
  a.assessmentProfile=structuredClone(op.profile);
  delete a.instructorReview;
  op.status='published';op.publishedAt=now();
  for(const item of op.items.filter(item=>item.status==='complete')){
   const r=a.responses[item.index],q=a.questions[item.index];
   if(hash(metadata(r))!==hash(item.previous)||hash(q)!==item.questionHash)throw fail('Saved inputs or marks changed. Inspect the attempt again.');
   for(const key of ['transcript','transcriptionStatus','content','azure','manualDeliveryOverrides','assessmentOutcome'])delete r[key];
   Object.assign(r,structuredClone(item.proposed));
   item.appliedHash=completion.evidence(q,r);
   r.deliveryReplacement={operation:op.operation,evidenceHash:item.appliedHash};
  }
  if(deadlineRecorded)a.deadlineZeroPublication.confirmedHash=deadlineScore.confirmedHash(a);
  const summary=report.summarize(a).azure;
  if(submission.blocked(a)||summary.status!=='assessed'||summary.assessedCount!==op.items.length)throw fail('The complete replacement report could not be verified. Original marks are retained.');
  for(const row of summary.questions){
   const item=op.items.find(item=>item.index===row.index);
   if(item.status==='complete')item.publishedScores={content:row.content,pronunciation:row.pronunciation,fluency:row.fluency};
  }
  a.grading={status:'complete'};a.assessment={status:'ready',version:require('./speaking-mock-jobs').VERSION,publishedAt:op.publishedAt};
  return summary;
 }
 function settled(q,r,index,rows){const value=metadata(r),row=rows.find(row=>row.data.index===index&&row.data.recordingHash===r?.recording?.hash&&row.data.questionHash===hash(q)),patch=row?.data.patch||{};
  if(!report.validContent(q,value.content)&&report.validContent(q,patch.content))value.content=structuredClone(patch.content);
  if(!value.transcript?.trim()&&patch.transcriptionStatus==='assessed'&&typeof patch.transcript==='string'){value.transcript=patch.transcript;value.transcriptionStatus='assessed';}
  if(patch.azure?.status==='assessed'){const before=report.deliveryTraits(value,'azure'),after=report.deliveryTraits({...value,azure:patch.azure},'azure');
   if(['pronunciation','fluency'].some(key=>before[key]===null&&after[key]!==null)){const next=structuredClone(patch.azure);for(const key of ['pronunciation','fluency'])if(before[key]!==null)next[key]=value.azure?.[key];value.azure=next;}
  }return value;
 }
 function activateEarlier(a,rows){if(completion.active(a)&&report.summarize(a).azure.status==='assessed')return null;const review=require('./mock-result-review'),ledger=a.instructorReview;
  if(ledger?.status==='published'&&!review.publicationValid(a,'speaking'))throw fail('The earlier instructor publication cannot be verified.');
  const before={responses:a.responses.map(metadata),assessment:structuredClone(a.assessment||null),grading:structuredClone(a.grading||null),profile:structuredClone(a.assessmentProfile||null),instructorReview:structuredClone(ledger||null),profiles:profiles(a),jobHashes:rows.map(row=>({id:row.id,hash:hash(row)})),activatedAt:now()};
  a.assessmentProfile={...a.assessmentProfile,completionPolicy:completion.policy(a.questions)};
  for(const [index,q]of a.questions.entries()){
   const r=a.responses[index];
   if(q.type==='intro'||!r?.recording||report.exclusionFor(a,q,index)||completion.replacement(a,index))continue;
   const {recording,...marks}=settled(q,r,index,rows);
   Object.assign(r,marks);
  }
  if(ledger?.status==='published'){const confirmed=review.confirmed(a,'speaking');if(Object.entries(ledger.confirmed).some(([key,value])=>confirmed[key]!==value))throw fail('A confirmed earlier mark changed.');ledger.confirmed=confirmed;if(!review.publicationValid(a,'speaking'))throw fail('The earlier instructor publication could not be preserved.');}
  return before;
 }
 function blocked(a,index,rows){return rows.some(row=>row.data.index===index&&row.data.recordingHash===a.responses[index]?.recording?.hash&&Object.values(row.data.stages||{}).some(s=>s.status==='calling'||s.failure==='uncertain_provider_outcome'))
  ||Object.values(a.deliveryReassessments||{}).some(op=>op.items?.some(item=>item.index===index&&(['running','confirmation-pending'].includes(item.status)||['queued','running','paused','review','partial'].includes(op.status)&&['queued','complete'].includes(item.status)&&op.evidenceHash===fingerprint(a)))||op.status==='published'&&op.items?.some(item=>item.index===index&&item.deliveryUncertain));}
 function eligible(a,rows){return a.questions.flatMap((q,index)=>{
  const r=a.responses[index],marks=report.questionResult(a,q,r,index,'azure');if(q.type==='intro'||!report.WEIGHTS[q.type]||!r?.recording?.hash||r.content?.total===0&&!marks.excluded&&!fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy))return [];
  const savedEvidence=completion.replacement(a,index)?metadata(r):settled(q,r,index,rows),valid=report.validContent(q,savedEvidence.content),previous={content:marks.excluded?null:marks.content,pronunciation:marks.excluded?null:marks.pronunciation,fluency:marks.excluded?null:marks.fluency};
  return [{id:q.id,number:a.questions.slice(0,index+1).filter(q=>q.type!=='intro').length,index,type:q.type,previous,needsContent:!valid,restore:!!marks.excluded||marks.total===null,savedRawAvailable:!fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy)&&!!originalAzureRaw(a,index),savedEvidence,blocked:blocked(a,index,rows)}];
 });}
 function apply(a,op){
  if(op.currentRules)return applyCurrent(a,op);
  const review=require('./mock-result-review'),ledger=a.instructorReview,published=ledger?.status==='published';
  if(published&&!review.publicationValid(a,'speaking'))throw fail('The earlier instructor publication cannot be verified. Original marks are retained.');
  const held=review.held(a);if(held)review.verify(a,'speaking');const beforeLedger=published||held?structuredClone(ledger.confirmed):null;
  op.status='published';op.publishedAt=now();
  const complete=op.items.filter(item=>item.status==='complete');
  for(const item of complete){const r=a.responses[item.index],q=a.questions[item.index];if(hash(metadata(r))!==hash(item.previous))throw fail('Previous marks changed. Reload the saved attempt.');
   Object.assign(r,structuredClone(item.proposed));if(!item.result.contentOnly&&r.manualDeliveryOverrides)delete r.manualDeliveryOverrides.azure;
   r.assessmentOutcome=completion.receipt(q,r,item.result.noSpeech||'available',now());item.appliedHash=completion.evidence(q,r);r.deliveryReplacement={operation:op.operation,evidenceHash:item.appliedHash};
  }
  if(published||held){const next=review.confirmed(a,'speaking'),scope=new Set(complete.flatMap(item=>['content','pronunciation','fluency'].map(key=>item.index+':'+key)));
   for(const key of scope){delete ledger.confirmed[key];if(next[key])ledger.confirmed[key]=next[key];}
   if(published&&!review.publicationValid(a,'speaking'))throw fail('The earlier instructor publication could not be preserved.');if(held)review.verify(a,'speaking');
   op.instructorReviewAmendment={beforeConfirmed:beforeLedger,afterConfirmed:structuredClone(ledger.confirmed)};
  }
  const after=report.summarize(a).azure,invalid=complete.filter(item=>{const row=after.questions.find(row=>row.index===item.index);return !row||row.excluded||row.total===null;});
  if(invalid.length)throw fail('Confirmed recordings would remain excluded or unassessed: '+invalid.map(item=>'Q'+item.number).join(', ')+'. Original marks are retained.');
  if(after.status!=='assessed'&&!fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy))throw fail('The replacement report could not be verified. Original marks are retained.');
  for(const item of complete){const row=after.questions.find(row=>row.index===item.index);item.publishedScores={content:row.content,pronunciation:row.pronunciation,fluency:row.fluency};}
  if(held&&after.status==='assessed'){a.instructorReviewHistory||={};a.instructorReviewHistory[ledger.operation]={...structuredClone(ledger),resolvedByReassessment:op.operation,resolvedAt:now()};delete a.instructorReview;}
  a.grading={status:after.status==='assessed'?'complete':'pending'};a.assessment={...a.assessment,status:after.status==='assessed'?'ready':'processing'};return after;
 }
 function view(owner,a,rows,restriction=null){
  const attempt={owner,attemptId:a.id,paperId:a.paperId,paperVersion:a.version||'saved',engine:'speaking',evidenceHash:fingerprint(a)};
  if(!hasSavedQuestions(a)||!Array.isArray(a.responses))return {...attempt,questions:[],operations:{},recordingInventory:[],restriction,currentRules:{restriction}};
  const provider=providerConfiguration(),eligibleRows=eligible(a,rows);
  const selectable=new Map(eligibleRows.map(q=>[q.index,q]));const recordingInventory=a.questions.flatMap((q,index)=>{const r=a.responses[index];if(q.type==='intro'||!r?.recording?.hash)return [];const entry=selectable.get(index),marks=report.questionResult(a,q,r,index,'azure');return [{id:q.id,number:a.questions.slice(0,index+1).filter(q=>q.type!=='intro').length,type:q.type,assessmentStatus:marks.status,selectable:!!entry&&!entry.blocked&&!restriction&&!(provider.ready===false&&!entry.savedRawAvailable&&!entry.needsContent&&!entry.restore)}];});
  const currentProblem=currentRestriction(owner,a,rows);
  const current=currentProblem?[]:currentItems(a,rows);
  const currentRules={questionCount:a.questionCount,availableCount:current.filter(item=>item.status==='queued').length,
   skippedCount:current.filter(item=>item.status==='skipped').length,unavailableCount:current.filter(item=>!['queued','skipped'].includes(item.status)).length,restriction:currentProblem};
  return {...attempt,recordingInventory,restriction,currentRules,currentPolicy:!!fluency.contentVersionFor(a.assessmentProfile?.fluencyPolicy),profiles:profiles(a),provider,retryableCount:retryableRecordings(a.deliveryReassessments).size,questions:eligibleRows.map(({savedEvidence,...q})=>({...q,blocked:!!restriction||q.blocked||provider.ready===false&&!q.savedRawAvailable&&!q.needsContent&&!q.restore})),operations:Object.fromEntries(Object.entries(a.deliveryReassessments||{}).map(([id,operation])=>{
  const op=structuredClone(operation);
  op.items=op.items.map(item=>({...item,stageEvidence:Object.fromEntries(['recording','transcription','content','academy','azure'].flatMap(name=>{
   const stage=item.stages?.[name];if(!stage)return [];
   const code=stage.detail?.code;
   return [[name,{status:stage.status,...(stage.failure?{failure:stage.failure}:{}),
    ...(typeof code==='string'&&/^[A-Za-z0-9_:-]{1,80}$/.test(code)?{code}:{}),
    ...(Number.isFinite(stage.durationMs)?{durationMs:stage.durationMs}:{}),
    ...(stage.uncertain===true?{uncertain:true}:{})}]];
  }))}));
  op.completedCount=op.items.filter(finished).length;op.failedCount=op.items.filter(item=>['failed','confirmation-pending'].includes(item.status)).length;
  if(op.currentRules){
   delete op.original;
   op.items=op.items.map(({previous,proposed,checkpoint,stages,resume,assessmentCheckpoint,...item})=>{
    const question=a.questions[item.index],recording=a.responses[item.index]?.recording;
    const candidate=checkpoint&&question&&recording?{...checkpoint,recording}:null;
    const content=candidate&&report.validResponseContent(question,candidate,op.profile?.fluencyPolicy)
      ?candidate.content.total:null;
    const delivery=candidate?report.deliveryTraits(candidate,'azure',op.profile?.fluencyPolicy):null;
    return {...item,stageStatus:Object.fromEntries(Object.entries(stages||{}).map(([name,stage])=>[name,stage?.status])),
      ...(candidate?{confirmedProposal:{content,pronunciation:delivery.pronunciation,fluency:delivery.fluency}}:{})};
   });
  }
  if(['review','partial'].includes(op.status)&&op.evidenceHash===fingerprint(a)&&op.completedCount){try{const copy=structuredClone(a),proposal=copy.deliveryReassessments[id];apply(copy,proposal);op.proposedProfiles=profiles(copy);op.proposalReady=true;}catch(error){op.proposalReady=false;op.proposalError=error.status?error.message:'The proposed report could not be verified.';}}
  return [id,op];
 }))};}
 async function inspect(owner,id){const {a,rows,restriction}=await read(owner,id,{inventory:true});for(const [key,op] of Object.entries(a.deliveryReassessments||{}))if(!(op.currentRules?currentRestriction(owner,a,rows):restriction)&&(['queued','running','paused'].includes(op.status)||op.autoPublish&&!op.autoPublishError&&['review','partial'].includes(op.status)&&op.items.some(item=>item.status==='complete')))schedule(owner,id,key);return view(owner,a,rows,restriction);}
 function schedule(owner,id,operation){const key=owner+':'+id+':'+operation;if(running.has(key))return;const task=work(owner,id,operation).catch(()=>console.warn('[speaking-reassessment] Worker paused; the saved claim will be reconciled after its lease.')).finally(()=>running.delete(key));running.set(key,task);}
 async function work(owner,id,operation){while(true){let claimed;await store.update(owner,id,a=>{const op=a?.deliveryReassessments?.[operation];claimed=null;if(!op||!['queued','running','paused'].includes(op.status))return a;
   if(op.evidenceHash!==fingerprint(a)){op.status='stale';op.message='Saved inputs or scores changed. No replacement was published.';return a;}
   if(op.currentRules){
    check(a,{inventory:true});
    if(hash(op.profile)!==hash(currentProfile(owner,a.questions))){op.status='stale';op.message='Current scoring rules changed. Inspect the original attempt again.';return a;}
    const reason=currentRestriction(owner,a);if(reason)throw fail(reason);
   }else check(a);
   for(const item of op.items)if(item.status==='running'&&item.leaseUntil<=now()){
    const uncertain=Object.values(item.stages||{}).some(stage=>stage.status==='calling'||stage.uncertain||stage.failure==='uncertain_provider_outcome');
    item.status=uncertain?'confirmation-pending':'failed';item.completedAt=now();
    item.message=uncertain?'The earlier request has no confirmed receipt. Staff reconciliation is required.':'The worker stopped before the reassessment was confirmed. Saved marks are retained for staff review.';
   }
   if(op.items.some(item=>item.status==='running'))return a;const item=op.items.find(item=>item.status==='queued'&&!(item.retryAt>now()));
   if(!item){op.status=op.items.some(item=>item.status==='queued')?'paused':op.items.every(finished)?'review':'partial';return a;}
   item.status='running';item.startedAt=now();item.leaseUntil=item.startedAt+WORKER_LEASE_MS;op.status='running';claimed={...structuredClone(item),profile:op.currentRules?structuredClone(op.profile):null};return a;
  });
  if(!claimed){const a=await store.get(owner,id,{omitMockAudio:true}),op=a?.deliveryReassessments?.[operation];if(op?.autoPublish&&!op.autoPublishError&&['review','partial'].includes(op.status)&&op.items.some(item=>item.status==='complete'))try{await publish(owner,id,{operation,confirmPublish:true,confirmPartial:true});}catch(error){await store.update(owner,id,a=>{const op=a.deliveryReassessments[operation];if(['review','partial'].includes(op.status)){op.autoPublishError=true;op.message=error.status?error.message:'The updated report could not be verified. Original marks are retained.';}return a;});}return;}
  const window=createWindow({now,startedAt:claimed.startedAt});
  const remaining=()=>window.remaining();
  let proposed,result,error,sent=false,deliveryUncertain=false,automaticRetry;
  const saveStage=async(name,stage)=>store.update(owner,id,a=>{const op=a.deliveryReassessments[operation],item=op.items.find(item=>item.index===claimed.index);if(op.evidenceHash!==fingerprint(a)||item.status!=='running'||item.startedAt!==claimed.startedAt)throw fail('Saved evidence changed during reassessment.');item.stages||={};item.stages[name]=stage;return a;});
  async function paid(name,call,valid){await saveStage(name,{status:'calling',at:now()});try{const value=await window.run(call,{provider:true});if(!valid(value))throw Object.assign(fail('The assessment did not return a confirmed result.',503),{code:'validation'});await saveStage(name,{status:'ready',at:now()});return value;}catch(error){await saveStage(name,{status:'failed',failure:error.code==='validation'?'validation':require('./mock-recovery-policy').failure(error).code,uncertain:require('./mock-recovery-policy').failure(error).uncertain,at:now()});throw error;}}
  try{const saved=await window.run(()=>store.getResponse(owner,id,claimed.index)),q=saved?.question,r=saved?.response,recording=r?.recording;
   const bytes=Buffer.from(recording?.data||'','base64');
   const recordingIssue=!recording?'missing-recording':hash(metadata(r))!==hash(claimed.previous)||hash(q)!==claimed.questionHash?'saved-input-changed':
    !['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg'].includes(recording.mime)?'unsupported-audio-format':
    !bytes.length?'empty-recording':bytes.length>12*1024*1024?'recording-too-large':hash(bytes)!==recording.hash?'recording-hash-mismatch':null;
   if(recordingIssue){await saveStage('recording',{status:'failed',failure:recordingIssue,at:now()});throw fail('The saved recording could not be verified.');}
   await saveStage('recording',{status:'ready',at:now()});
   proposed={};const singleReview=fluency.contentVersionFor(saved.profile?.fluencyPolicy);
   if(claimed.profile){
    const checkpoint=async data=>store.update(owner,id,a=>{
     const op=a.deliveryReassessments[operation],item=op.items.find(item=>item.index===claimed.index);
     if(op.evidenceHash!==fingerprint(a)||item.status!=='running'||item.startedAt!==claimed.startedAt)throw fail('Saved evidence changed during reassessment.');
     item.stages={recording:item.stages?.recording,...structuredClone(data.stages)};item.checkpoint=structuredClone(data.patch);item.assessmentCheckpoint=structuredClone(data);return a;
    });
    const reviewed=await assessCurrent({owner,id,question:q,recording,index:claimed.index,profile:claimed.profile,checkpoint,resume:claimed.resume,window,timeoutMs:remaining()});
    proposed=reviewed.patch;
    const response={...proposed,recording};
    const marks=completion.noSpeechOutcome(q,response)?{content:0,pronunciation:0,fluency:0,total:0}
     :report.questionResult({status:'submitted',assessmentProfile:claimed.profile},q,response,claimed.index,'azure');
    const uncertain=Object.values(reviewed.stages).some(stage=>stage.status==='calling'||stage.failure==='uncertain_provider_outcome');
    if(reviewed.status!=='ready'||marks.total===null){
     const recovery=require('./mock-recovery-policy');
     const failed=Object.entries(reviewed.stages).filter(([,stage])=>['needs_attention','retry_wait'].includes(stage.status));
     const delay=REASSESSMENT_RETRY_DELAYS[claimed.retryCount||0];
     if(delay!==undefined&&!uncertain&&failed.length&&failed.every(([,stage])=>{
      const issue=recovery.failure({status:stage.failure,code:stage.detail?.code});
      return !issue.blocked&&([429,500,502,503,504].includes(Number(stage.failure))||stage.failure==='validation'&&stage.detail?.code==='confirmed_delivery_validation');
     }))automaticRetry={stages:failed.map(([name])=>name),at:Math.max(now()+delay,...failed.map(([,stage])=>stage.nextAt||0))};
     throw Object.assign(Error('Current scoring did not confirm all required marks.'),{uncertain});
    }
    result={version:'current-speaking-mock',content:{score:marks.content},pronunciation:{score:marks.pronunciation},fluency:{score:marks.fluency}};
   }else if(singleReview){
    // Reassess from original audio under the attempt's pinned content and Azure policy.
    // Do not reband legacy raw marks or adopt the available-marks publication policy.
    const contentQuestion=rtsContent.forSavedQuestion(q,saved.profile?.rtsContentPolicyVersion);
    const validContent=content=>report.validResponseContent(q,{content,recording},saved.profile.fluencyPolicy);
    const noSpeech=reason=>({version:'native-no-speech',noSpeech:reason,pronunciation:{score:0},fluency:{score:0}});
    if(await window.run(()=>quietRecording(recording))){result=noSpeech('quiet-audio');}
    else{
      let content;
      if(saved.profile?.completionPolicy?.version===completion.REQUIRED_VERSION&&['ra','rs'].includes(q.type)){
        const transcript=await paid('transcription',()=>transcribe(recording,{timeoutMs:remaining()}),v=>typeof v==='string'&&v.length<=6000);
        const scoring=require('./speaking-scoring'),text=scoring.tokens(transcript).length?transcript.trim():'';
        proposed.transcript=text;proposed.transcriptionStatus='assessed';
        if(!text)result=noSpeech('unintelligible-audio');
        else{const mark=scoring.exact(q,text,{requireMeaningfulRepeat:true});content={...mark,transcript:text,version:singleReview,status:'assessed',scoringMode:'deterministic-transcript',contentStatus:'assessed',recordingHash:recording.hash,contentReview:{method:'blind-transcript-exact',marks:[mark.total]}};if(!validContent(content))throw fail('Content could not be verified.');}
      }else content=await paid('content',()=>require('./speaking-mock-jobs').reviewPearsonContent(contentQuestion,recording,gradePearsonContent,{singleReview,timeoutMs:remaining(),remainingTimeout:remaining}),validContent);
      if(content){proposed.content=content;proposed.transcript=content.transcript;proposed.transcriptionStatus='assessed';
        if(content.total===0)result={version:'native-content-gate',pronunciation:{score:0},fluency:{score:0}};
        else{if(!providerConfiguration().ready)throw fail('Azure delivery is unavailable.');await saveStage('azure',{status:'calling',at:now()});sent=true;
          const azureResult=await window.run(()=>assessAzure(recording,{question:q,transcript:content.transcript,transcribe,contentIndependent:true,acousticEvidence:true,timeoutMs:remaining(),remainingTimeout:remaining,strictReviewErrors:true,
           checkpointChunk:()=>saveStage('azure',{status:'calling',at:now()}),bandPolicy:saved.profile?.deliveryBandPolicy??delivery.STRICT_VERSION}),{provider:true});
          sent=false;
          proposed.azure={...azureResult,status:'assessed',recordingHash:recording.hash,assessedAt:now()};
          const candidate={...r,...proposed,manualDeliveryOverrides:undefined};
          const marks=report.questionResult({assessmentProfile:saved.profile,status:'submitted'},q,candidate,claimed.index,'azure');
          if(marks.total===null){await saveStage('azure',{status:'failed',failure:'validation',at:now()});throw fail('Azure delivery was not confirmed.');}result={version:azureResult.version||'azure-current-policy',pronunciation:{score:marks.pronunciation},fluency:{score:marks.fluency}};await saveStage('azure',{status:'ready',at:now()});
        }
      }
    }
   }else{const evidence=claimed.savedEvidence||{};if(!r.transcript?.trim()&&evidence.transcriptionStatus==='assessed'){proposed.transcript=evidence.transcript;proposed.transcriptionStatus='assessed';}if(!report.validContent(q,r.content)&&report.validContent(q,evidence.content))proposed.content=evidence.content;if(!r.azure&&evidence.azure)proposed.azure=evidence.azure;
   let text=proposed.transcript||r.transcript||'';let content=proposed.content||r.content;
   if(!report.validContent(q,content)){
    if(!text.trim()){if(await window.run(()=>quietRecording(recording)))throw fail('The recording is too quiet to assess.');text=await paid('transcription',()=>transcribe(recording,{timeoutMs:remaining()}),v=>typeof v==='string'&&!!v.trim());proposed.transcript=text;proposed.transcriptionStatus='assessed';}
    const contentQuestion=rtsContent.forSavedQuestion(q,saved.profile?.rtsContentPolicyVersion);
    content=await paid('content',()=>gradeContent(contentQuestion,text,{timeoutMs:remaining()}),v=>report.validContent(q,v));proposed.content=content;
   }
   if(content.total===0){result={version:'native-content-gate',pronunciation:{score:0},fluency:{score:0}};}
   else try{const a=await store.get(owner,id,{omitMockAudio:true}),savedRaw=originalAzureRaw(a,claimed.index);
    if(savedRaw){result=delivery.reband({version:'azure-saved-question-raw-2026-11-06.1',pronunciation:{raw:savedRaw.pronunciation.raw},fluency:{raw:savedRaw.fluency.raw}},
      {questionType:q.type,bandPolicy:delivery.VERSION});await saveStage('azure',{status:'ready',source:'saved-original-raw',at:now()});}
    else{const config=providerConfiguration();if(!config.ready)throw Object.assign(Error('Azure delivery is unavailable.'),{providerStarted:false});await saveStage('azure',{status:'calling',at:now()});sent=true;
      result=await window.run(()=>assess(recording,{timeoutMs:remaining()}),{provider:true});
      if(rebandCurrent)result=delivery.reband(result,{questionType:q.type,bandPolicy:delivery.VERSION});}
    if(!result?.version||!['pronunciation','fluency'].every(key=>Number.isFinite(result[key]?.score)&&result[key].score>=0&&result[key].score<=5))throw Error('Azure delivery was not confirmed.');
    if(fluency.supportedVersion(saved.profile?.fluencyPolicy))result=await window.run(()=>fluency.apply(recording,result,{question:q,transcript:text,policyVersion:saved.profile.fluencyPolicy,review:reviewFluency,previous:r.azure||evidence.azure,timeoutMs:remaining()}),{provider:true});
    if(saved.profile?.fluencyPolicy===fluency.QUICK_RECOVERY_VERSION&&
      (result.fluency?.fluencyPolicy!==saved.profile.fluencyPolicy||!Number.isInteger(result.fluency?.score)))throw Error('Oral fluency review was not confirmed.');
    proposed.azure={status:'assessed',recordingHash:recording.hash,assessedAt:now(),deliveryVersion:result.version,deliveryProvider:'azure',pronunciation:result.pronunciation,fluency:result.fluency};await saveStage('azure',{status:'ready',at:now()});
   }catch(caught){deliveryUncertain=sent&&caught.providerStarted!==false;if(!claimed.needsContent&&!claimed.restore)throw caught;
    const traits=report.deliveryTraits(r,'azure',saved.profile?.fluencyPolicy);result={version:'available-content',contentOnly:true,pronunciation:{score:traits.pronunciation},fluency:{score:traits.fluency}};await saveStage('azure',{status:'failed',uncertain:deliveryUncertain,at:now()});
   }
   }
   remaining();
  }catch(caught){error=caught;}
  await store.update(owner,id,a=>{const op=a.deliveryReassessments[operation],item=op.items.find(item=>item.index===claimed.index);if(item.status!=='running'||item.startedAt!==claimed.startedAt)return a;
   if(error&&automaticRetry&&item.assessmentCheckpoint){
    item.status='queued';item.retryAt=automaticRetry.at;item.retryCount=(item.retryCount||0)+1;
    item.resume={data:item.assessmentCheckpoint,stages:automaticRetry.stages};
    item.message='Background recovery scheduled for '+automaticRetry.stages.join(', ')+'. Original marks are retained.';
    delete item.assessmentCheckpoint;
    return a;
   }
   delete item.assessmentCheckpoint;delete item.resume;delete item.retryAt;
   if(error){item.status=sent&&error.providerStarted!==false||error.uncertain||Object.values(item.stages||{}).some(stage=>stage.status==='calling'||stage.uncertain)?'confirmation-pending':'failed';const stages=Object.entries(item.stages||{});
    const invalid=stages.find(([,stage])=>stage.failure==='validation');
    const recordingFailure=item.stages?.recording?.failure;
    item.message=recordingFailure?'Recording verification requires review ('+recordingFailure+'). Its previous result is retained.':invalid?'The '+invalid[0]+' result did not pass score validation. Its previous result is retained.':item.status==='confirmation-pending'?'A scoring request is awaiting confirmation. Its previous result is retained.':'The reassessment needs review. Its previous result is retained.';}
   else{item.status='complete';item.result=result;item.proposed=proposed;item.deliveryUncertain=deliveryUncertain;delete item.checkpoint;}
   item.completedAt=now();if(!op.items.some(item=>['queued','running'].includes(item.status)))op.status=op.items.every(finished)?'review':'partial';return a;});
 }}
 async function sendCurrent(owner,id,body){
  if(body.all!==true||body.confirmFresh!==true||body.autoPublish===true)throw fail('Confirm current scoring for the whole saved mock and review the marks before publishing.',400);
  const {a,rows}=await read(owner,id,{inventory:true});
  const {operation,evidenceHash}=body;
  const prior=a.deliveryReassessments?.[operation];
  if(prior){if(!prior.currentRules||prior.evidenceHash!==evidenceHash)throw fail('This operation belongs to another selection.');return inspect(owner,id);}
  const reason=currentRestriction(owner,a,rows);if(reason)throw fail(reason);
  await store.update(owner,id,current=>{
   check(current,{inventory:true});
   current.deliveryReassessments||={};
   const existing=current.deliveryReassessments[operation];
   if(existing){if(!existing.currentRules||existing.evidenceHash!==evidenceHash)throw fail('This operation belongs to another selection.');return current;}
   if(fingerprint(current)!==evidenceHash)throw fail('Saved evidence changed. Inspect this attempt again.');
   if(Object.values(current.deliveryReassessments).some(op=>['queued','running','paused','review','partial'].includes(op.status)))throw fail('Finish or discard the current reassessment first.');
   const problem=currentRestriction(owner,current,rows);if(problem)throw fail(problem);
   const items=currentItems(current,rows);
   if(!items.some(item=>item.status==='queued'))throw fail('No saved recordings are ready for reassessment.');
   current.deliveryReassessments[operation]={operation,owner,batch:true,all:true,currentRules:true,profile:currentProfile(owner,current.questions),
    status:'queued',at:now(),questionIds:items.map(item=>item.questionId),evidenceHash,items};
   return current;
  });
  schedule(owner,id,operation);return inspect(owner,id);
 }
 async function send(owner,id,body){const {operation,evidenceHash,retryUnconfirmed=false}=body;if(!/^[a-zA-Z0-9:-]{8,100}$/.test(operation||''))throw fail('A stable reassessment operation is required.',400);if(body.currentRules===true)return sendCurrent(owner,id,body);const {a,rows}=await read(owner,id);
  const prior=a.deliveryReassessments?.[operation];if(prior){if(prior.currentRules||!!prior.retryUnconfirmed!==retryUnconfirmed||!!prior.all!==(body.all===true)||!retryUnconfirmed&&!body.all&&hash(prior.questionIds)!==hash(body.questionIds)||!!prior.autoPublish!==(body.autoPublish===true))throw fail('This operation belongs to another selection.');return inspect(owner,id);}
  const available=eligible(a,rows),pending=retryableRecordings(a.deliveryReassessments);
  const ids=retryUnconfirmed
    ? [...pending.keys()]
    : body.all?available.filter(q=>!q.blocked).map(q=>q.id):body.questionIds;
  if(retryUnconfirmed&&!ids.length)throw fail('There are no confirmation-pending recordings available for a second attempt.',409);
  if(!Array.isArray(ids)||!ids.length||ids.length>available.length+pending.size||new Set(ids).size!==ids.length||ids.some(id=>retryUnconfirmed?!pending.has(id):!available.some(q=>q.id===id&&!q.blocked)))throw fail('Select available saved recordings.',400);
  const config=providerConfiguration();if(!config.ready&&!ids.every(id=>{const q=available.find(q=>q.id===id),old=pending.get(id);return q?.savedRawAvailable||q?.needsContent||q?.restore||retryUnconfirmed&&old?.savedRawAvailable;}))throw fail(config.message||'Azure Speech is unavailable.');
  await store.update(owner,id,current=>{check(current);current.deliveryReassessments||={};const previous=current.deliveryReassessments[operation];if(previous){if(hash(previous.questionIds)!==hash(ids)||!!previous.autoPublish!==(body.autoPublish===true))throw fail('This operation belongs to another selection.');return current;}if(fingerprint(current)!==evidenceHash)throw fail('Saved evidence changed. Inspect this attempt again.');
   if(retryUnconfirmed&&hash([...retryableRecordings(current.deliveryReassessments).keys()])!==hash(ids))throw fail('Retry availability changed. Refresh reassessment status.');
   if(Object.values(current.deliveryReassessments).some(op=>['queued','running','paused','review'].includes(op.status))||!retryUnconfirmed&&Object.values(current.deliveryReassessments).some(op=>op.status==='partial'))throw fail('Finish or discard the current reassessment first.');
   const needsEarlierPublication=!fluency.contentVersionFor(current.assessmentProfile?.fluencyPolicy)&&(report.summarize(current).azure.status!=='assessed'||!completion.active(current)&&ids.some(id=>{const q=available.find(q=>q.id===id);return q?.needsContent||q?.restore;}));
   if(needsEarlierPublication&&body.autoPublish!==true)throw fail('Use the current admin recording controls to reassess and publish this earlier attempt.');
   const earlierPublication=needsEarlierPublication?activateEarlier(current,rows):null;
   current.deliveryReassessments[operation]={operation,owner,batch:true,all:body.all===true,autoPublish:body.autoPublish===true,status:'queued',at:now(),questionIds:[...ids],evidenceHash:fingerprint(current),...(retryUnconfirmed?{retryUnconfirmed:true}:{}),...(earlierPublication?{earlierPublication}:{}),items:ids.map(id=>{const q=available.find(q=>q.id===id),old=pending.get(id);return {questionId:id,index:q?.index??old.index,number:q?.number??old.number,type:q?.type??old.type,needsContent:q?.needsContent??false,restore:q?.restore??false,savedEvidence:q?.savedEvidence,questionHash:hash(current.questions[q?.index??old.index]),previous:metadata(current.responses[q?.index??old.index]),previousScores:q?.previous,status:'queued'};})};return current;});schedule(owner,id,operation);return inspect(owner,id);
 }
 async function publish(owner,id,{operation,confirmPublish,confirmPartial}){if(confirmPublish!==true)throw fail('Confirm replacement of published scores.',400);const {a:existing,rows}=await read(owner,id,{inventory:true});if(!existing.deliveryReassessments?.[operation]?.currentRules)await read(owner,id);await store.update(owner,id,a=>{const op=a.deliveryReassessments?.[operation];if(op?.status==='published')return a;if(!op||!['review','partial'].includes(op.status)||op.evidenceHash!==fingerprint(a))throw fail('The reassessment is not ready or saved evidence changed.');if(op.currentRules){check(a,{inventory:true});const reason=currentRestriction(owner,a,rows);if(reason)throw fail(reason);}else check(a);if(!op.items.some(item=>item.status==='complete')||op.status==='partial'&&confirmPartial!==true)throw fail('Confirm publication of the completed recordings.');op.beforeProfiles=op.earlierPublication?.profiles||profiles(a);apply(a,op);op.afterProfiles=profiles(a);return a;});return inspect(owner,id);}
 async function discard(owner,id,{operation}){const {a}=await read(owner,id,{inventory:true});if(!a.deliveryReassessments?.[operation]?.currentRules)await read(owner,id);await store.update(owner,id,a=>{const op=a.deliveryReassessments?.[operation];if(!op||!['review','partial','stale','discarded'].includes(op.status))throw fail('Only an unpublished proposal can be discarded.');op.status='discarded';return a;});return inspect(owner,id);}
 async function recover(){if(recovering)return;recovering=true;try{for(const row of await store.deliveryQueue())schedule(row.owner,row.id,row.operation);}finally{recovering=false;}}
 return {inspect,send,publish,discard,recover,drain:async()=>{while(running.size)await Promise.allSettled([...running.values()]);}};
}
module.exports={create,fingerprint,metadata};
