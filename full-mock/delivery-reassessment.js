'use strict';
const { digest } = require('./paper');
const { fail } = require('./store');
const { aggregate } = require('./aggregation');
const { recordingBytes } = require('./report');
const TYPES = new Set(['ra','rs','di','rl','sgd','rts']);
const fingerprint = state => digest({paper:state.paperHash,snapshot:state.assessment?.snapshotHash,responses:state.responses,items:state.assessment?.items,exclusions:state.assessment?.exclusions,publication:state.instructorReview});
const continuous=require('../azure-continuous-delivery');
const delivery=require('../speaking-delivery');
const { QUICK_RECOVERY_VERSION }=require('../speaking-fluency');
const bandPolicyFor = state => state.assessment?.snapshot?.scoringSources?.files?.['speaking-delivery.js']?.version === delivery.STRICT_VERSION
  ? delivery.STRICT_VERSION : delivery.VERSION;

function requiresContextualFluency(state) {
  return !!QUICK_RECOVERY_VERSION &&
    state.assessment?.snapshot?.scoringSources?.files?.['speaking-fluency.js']?.version === QUICK_RECOVERY_VERSION;
}

function assertAzureReplacementAllowed(state) {
  if (requiresContextualFluency(state)) {
    throw fail('This mock requires a contextual Fluency review. Azure-only reassessment would replace that review.',409);
  }
}

function create({store,validate,now=Date.now,assess=continuous.assessRecording,assessContent,recoverDelivery,reassessCurrent,currentSnapshotFor,assemble=require('./recording').assemble,providerConfiguration=()=>assess===continuous.assessRecording?continuous.configuration():{ready:true},rebandCurrent=assess===continuous.assessRecording}) {
  const jobs=new Map();
  async function read(owner,id) {
    const record=await store.get(owner,id);if(!record)throw fail('Attempt not found.',404);
    check(record.state,record.paper);return record;
  }
  function check(state,paper) {
    validate(state);
    if(state.status!=='submitted'||digest(paper)!==state.paperHash||require('../mock-result-review').held(state)||state.assessment.status==='processing'||state.assessment.lease?.expiresAt>now()||state.assessment.independentRecovery?.status==='running')throw fail('A submitted, settled Full Mock attempt is required.',409);
    aggregate(paper,state);
  }
  function activateEarlier(state,paper){
    const marks=require('./aggregation');if(marks.availableMarks(state)&&aggregate(paper,state).ready)return null;
    const review=require('../mock-result-review'),ledger=state.instructorReview;
    if(ledger?.status==='published'&&!review.publicationValid(state,'full'))throw fail('The earlier instructor publication cannot be verified. Original marks are retained.');
    const before={assessment:structuredClone(state.assessment),instructorReview:structuredClone(ledger||null),profiles:aggregate(paper,state).profiles};
    state.assessment.completionPolicy={version:marks.COMPLETION_POLICY,snapshotHash:state.assessment.snapshotHash};
    for(const [index,q]of paper.questions.entries())if(!state.assessment.items[q.id]){const response=state.responses[index+1];if(!response?.sealed)throw fail('A saved response is not sealed.');state.assessment.items[q.id]={status:'pending',inputHash:marks.inputHash(response),snapshotHash:state.assessment.snapshotHash,reason:'assessment-unavailable',stages:{}};}
    require('./exclusions').releaseAvailable(state,paper,now());
    if(ledger?.status==='published')ledger.publication.exclusionsHash=require('../scoring-jobs').hash(state.assessment.exclusions||{});
    if(!aggregate(paper,state).ready)throw fail('The saved attempt has an input or assessment integrity issue. Original marks are retained.');
    state.assessment.status='complete';state.assessment.recovery={...state.assessment.recovery,status:'complete'};delete state.assessment.recovery.nextAt;
    return {...before,activatedAt:now(),policy:structuredClone(state.assessment.completionPolicy)};
  }
  function eligible(paper,state) {
    const contextual=requiresContextualFluency(state);
    const report=aggregate(paper,state);
    return paper.questions.flatMap((candidate,index)=>{
      const response=state.responses[index+1],job=state.assessment.items[candidate.id];
      const segments=response?.segments.filter(s=>!s.cancelled&&s.chunkCount!==0)||[];
      const content=job?.stages?.content?.value, limits=require('./adapters').maxima(candidate.question), excluded=report.items[index]?.status==='excluded';
      if (report.items[index]?.exclusion?.reason === 'instructor-recording-exclusion') return [];
      if(contextual){
        const row=report.items[index], missing=row?.unavailableTraits;
        const stage=job?.stages?.delivery;
        const type=candidate.question.type,previous=row?.scores||{content:job?.stages?.content?.status==='complete'?content?.total??null:null,pronunciation:null,fluency:null};
        if(recoverDelivery&&TYPES.has(type)&&missing?.length&&segments.length===1&&
          stage?.status==='partial'&&!stage.uncertain&&!stage.recoveryBlocked&&stage.audioQuality!=='insufficient-speech'&&
          !Object.values(job.stages).some(receipt=>receipt?.uncertain||receipt?.recoveryBlocked||receipt?.status==='running'))
          return [{id:candidate.id,number:index+1,type,previous,segment:segments[0].id,missing}];
        // A settled report may also receive an explicitly requested NEW
        // assessment of its original recording. This uses the saved native
        // scorer, never the Azure-only replacement route.
        const failedReason=job?.result?.reason||job?.reason;
        const recoverableExclusion=excluded&&['assessment-unavailable','instructor-review-unavailable'].includes(row.exclusion?.reason)&&
          ['content-unavailable','delivery-unavailable','transcription-unavailable','assessment-unavailable'].includes(failedReason);
        const validInput=response?.sealed&&job?.inputHash===require('./aggregation').inputHash(response)&&job.snapshotHash===state.assessment.snapshotHash;
        return recoverDelivery&&report.ready&&validInput&&(TYPES.has(type)||type==='asq')&&
          segments.length===1&&segments[0].finished&&!segments[0].lateActivation&&
          (row?.status==='assessed'||recoverableExclusion)
          ? [{id:candidate.id,number:index+1,type,previous,segment:segments[0].id,fresh:true}] : [];
      }
      const recoverable=excluded&&job?.status==='failed'&&job.inputHash===require('./aggregation').inputHash(response)&&job.snapshotHash===state.assessment.snapshotHash
        &&job.stages?.transcription?.status==='complete'&&typeof job.stages.transcription.value==='string'&&!!job.stages.transcription.value.trim()
        &&job.stages?.content?.status==='complete'&&Number.isInteger(content?.total)&&content.total>0&&content.total<=limits.content&&content.maximum===limits.content
        &&!content.score_provisional&&!content.needs_semantic_review&&(['ra','rs'].includes(candidate.question.type)||content.scoringMode==='ai'&&content.contentStatus==='assessed');
      const sameInput=job?.inputHash===require('./aggregation').inputHash(response);
      const needsContent=typeof assessContent==='function'&&(!job||['failed','pending'].includes(job.status))&&response?.sealed
        &&(!job||job.snapshotHash===state.assessment.snapshotHash)
        &&(!sameInput||!Object.values(job.stages||{}).some(stage=>stage?.uncertain||stage?.status==='running'));
      return TYPES.has(candidate.question.type)&&(job?.status==='assessed'&&!job.result?.gated||recoverable||needsContent)&&segments.length===1 ? [{id:candidate.id,number:index+1,type:candidate.question.type,previous:recoverable?{content:content.total,pronunciation:null,fluency:null}:needsContent?{content:job?.stages?.content?.status==='complete'?content?.total:null,pronunciation:null,fluency:null}:job.result.scores,segment:segments[0].id,needsContent,sameInput}] : [];
    });
  }
  function currentEligible(paper,state) {
    if (!reassessCurrent || !currentSnapshotFor) return [];
    const current = currentSnapshotFor(paper);
    const saved = state.assessment.snapshot;
    const marks = require('./aggregation');
    if (state.assessment.snapshotHash === digest(current) && marks.needsAllQuestions(state)) return [];
    const adapter = require('./adapters');
    if ((saved.scoringSources.files['full-mock/adapters.js']?.version || adapter.VERSION) !== adapter.VERSION) return [];
    const report = aggregate(paper,state);
    return paper.questions.flatMap((candidate,index) => {
      const {id,question:{type}} = candidate;
      if (!TYPES.has(type) && type !== 'asq') return [];
      const response = state.responses[index+1], job = state.assessment.items[id], row = report.items[index];
      if (!response?.sealed || !job || job.snapshotHash !== state.assessment.snapshotHash || job.inputHash !== marks.inputHash(response)) return [];
      if (digest(saved.nativeMaxima?.[id] || adapter.maxima(candidate.question)) !== digest(current.nativeMaxima[id])) return [];
      if (row.exclusion?.reason === 'instructor-recording-exclusion') return [];
      if (row.status !== 'assessed' && !['pending','failed'].includes(job.status)) return [];
      const segments = response.segments.filter(segment => !segment.cancelled && segment.chunkCount !== 0);
      if (segments.length !== 1 || !segments[0].finished || segments[0].lateActivation) return [];
      const previous = row.scores || { content:job.stages?.content?.status==='complete'?job.stages.content.value?.total??null:null, pronunciation:null, fluency:null };
      return [{ id, number:index+1, type, previous, segment:segments[0].id, fresh:true }];
    });
  }
  function replace(state,op,paper) {
    const job=state.assessment.items[op.questionId];
    if(op.freshResult){
      job.status='assessed';job.result=structuredClone(op.freshResult);job.stages=structuredClone(op.freshStages);
      if (op.policySnapshotHash) job.scoringReassessment={ policy:'current', snapshotHash:op.policySnapshotHash };
      else delete job.scoringReassessment;
      delete job.reason;delete job.uncertain;delete job.recoveryBlocked;return;
    }
    if(op.contextualResult){
      job.result=structuredClone(op.contextualResult);
      job.stages.delivery=structuredClone(op.contextualDelivery);
      return;
    }
    if(op.preparedResult){
      job.status='assessed';job.inputHash=op.inputHash;job.result=structuredClone(op.preparedResult);job.stages=structuredClone(op.preparedStages);delete job.reason;
      if(job.result.gated)return;
      if(op.result.contentOnly){job.stages.delivery={status:'partial',traits:structuredClone(op.preparedStages.delivery?.traits||{}),uncertain:!!op.deliveryUncertain};return;}
    }
    if(job.status==='failed'){
      const candidate=paper.questions.find(q=>q.id===op.questionId),content=job.stages.content.value;
      job.result=require('./adapters').result(candidate.question,{content:content.total,pronunciation:op.result.pronunciation.score,fluency:op.result.fluency.score},{nativeVersion:content.version});
      job.status='assessed';delete job.reason;
    }
    for(const key of ['pronunciation','fluency'])job.result.scores[key]=op.result[key].score;
    job.result.total=Object.keys(job.result.maxima).reduce((sum,key)=>sum+job.result.scores[key],0);
    job.result.maximum=Object.values(job.result.maxima).reduce((sum,value)=>sum+value,0);
    delete job.result.partialDelivery;delete job.result.unavailableTraits;
    job.stages.delivery={status:'complete',uncertain:false,traits:Object.fromEntries(['pronunciation','fluency'].map(key=>[key,{score:op.result[key].score,raw:op.result[key].raw,version:op.result.version,provider:'azure',evidence:[]}]))};
  }
  // A published instructor review seals the hashes of confirmed jobs. When an
  // admin explicitly replaces delivery marks, update only those job/delivery
  // hashes and archive both ledgers with the operation. This preserves the
  // original exclusion and its publication evidence without weakening review
  // validation for any unrelated question or stage.
  function applyReplacement(state,items,{operation,at,paper}={}) {
    if(items.some(item=>!item.contextualResult&&!item.freshResult))assertAzureReplacementAllowed(state);
    const policy=require('../mock-result-review'),review=state.instructorReview;
    const published=review?.version===policy.VERSION&&review.status==='published';
    let before;
    if(published){
      if(!policy.publicationValid(state,'full'))throw fail('The earlier instructor publication cannot be verified. Original marks are retained.',409);
      before=structuredClone(review.confirmed);
    }
    for(const item of items)replace(state,item,paper);
    if(!published)return null;
    const ids=items.map(item=>item.questionId),inScope=key=>ids.some(id=>key===id||key===id+':delivery'||key.startsWith(id+':delivery:')||items.some(item=>item.questionId===id&&(item.freshResult&&key.startsWith(id+':')||item.preparedResult&&(key===id+':content'||key===id+':transcription'))));
    const current=policy.confirmed(state,'full'),after=structuredClone(before);
    for(const key of Object.keys(after))if(inScope(key))delete after[key];
    for(const [key,value] of Object.entries(current))if(inScope(key))after[key]=value;
    review.confirmed=after;
    if(!policy.publicationValid(state,'full'))throw fail('The earlier instructor publication could not be preserved. Original marks are retained.',409);
    const hash=require('../scoring-jobs').hash;
    return {version:'full-mock-instructor-delivery-amendment-2026-11-06.1',operation,at,questionIds:ids,
      originalPublicationOperation:review.publication.operation,beforeConfirmed:before,beforeHash:hash(before),
      afterConfirmed:structuredClone(after),afterHash:hash(after)};
  }
  function selectedIssues(paper,report,items) {
    const selected=new Set(items.map(item=>item.questionId));
    return report.items.filter(item=>selected.has(item.id)&&item.status!=='assessed')
      .map(item=>({id:item.id,number:paper.questions.findIndex(candidate=>candidate.id===item.id)+1,type:item.type,status:item.status}));
  }
  function view(owner,id,record) {
    return {owner,attemptId:id,paperId:record.paper.id,paperVersion:record.paper.version,evidenceHash:fingerprint(record.state),profiles:aggregate(record.paper,record.state).profiles,questions:eligible(record.paper,record.state),operations:Object.fromEntries(Object.entries(record.state.deliveryReassessments||{}).map(([id,op])=>{const value=structuredClone(op);if(op.batch){value.completedCount=op.items.filter(item=>item.status==='complete').length;value.failedCount=op.items.filter(item=>['failed','confirmation-pending'].includes(item.status)).length;}if(['review','partial'].includes(op.status)&&op.evidenceHash===fingerprint(record.state)){try{const proposed=structuredClone(record.state),items=op.batch?op.items.filter(item=>item.status==='complete'):[op];applyReplacement(proposed,items,{paper:record.paper});const preview=aggregate(record.paper,proposed);value.proposedProfiles=preview.profiles;value.proposalIssues=[...preview.items.filter(item=>!['assessed','excluded'].includes(item.status)).map(item=>({id:item.id,number:record.paper.questions.findIndex(candidate=>candidate.id===item.id)+1,type:item.type,status:item.status})),...selectedIssues(record.paper,preview,items)];value.proposalReady=preview.ready&&value.proposalIssues.length===0;if(preview.ready&&value.proposalIssues.length)value.proposalError='A confirmed selected recording would remain excluded. Its replacement was not published.';}catch(error){value.proposalReady=false;value.proposalError=error.status?error.message:'The proposed report could not be verified. Original marks are retained.';}}return [id,value];}))};
  }
  async function inspect(owner,id){const record=await read(owner,id);for(const [operation,op] of Object.entries(record.state.deliveryReassessments||{}))if(op.batch&&(['queued','running','paused'].includes(op.status)||op.autoPublish&&!op.autoPublishError&&['review','partial'].includes(op.status)))schedule(owner,id,operation);const value=view(owner,id,record);value.contextual=requiresContextualFluency(record.state);value.engine='full';value.fullFresh=value.contextual&&typeof recoverDelivery==='function';value.provider=providerConfiguration();value.questions=value.questions.map(q=>({...q,blocked:blocked(record.state,q.id,q.fresh)||value.provider.ready===false&&!q.needsContent&&!q.missing&&!q.fresh}));
    value.currentPolicyQuestions=currentEligible(record.paper,record.state).map(q=>({...q,blocked:blocked(record.state,q.id,true)}));
    return value;
  }
  function blocked(state,questionId,fresh=false) {
    const job=state.assessment?.items?.[questionId];if(!fresh&&job?.result?.partialDelivery&&job.stages?.delivery?.uncertain)return true;
    if(!fresh&&['failed','pending'].includes(job?.status)&&Object.values(job.stages||{}).some(stage=>stage?.uncertain||stage?.status==='running'))return true;
    return Object.values(state.deliveryReassessments||{}).some(op=>op.batch
      ? op.items.some(item=>item.questionId===questionId&&((['running','confirmation-pending'].includes(item.status)||item.status==='queued'&&['queued','running','paused'].includes(op.status))||['review','partial'].includes(op.status)&&item.status==='complete'&&op.evidenceHash===fingerprint(state)||op.status==='published'&&item.deliveryUncertain))
      : op.questionId===questionId&&(['running','confirmation-pending'].includes(op.status)||op.status==='review'&&op.evidenceHash===fingerprint(state)));
  }
  function schedule(owner,id,operation) {
    const key=owner+':'+id+':'+operation;if(jobs.has(key))return;
    const job=Promise.resolve().then(()=>workBatch(owner,id,operation)).catch(async()=>{try{await store.update(owner,id,state=>{const op=state.deliveryReassessments?.[operation];if(op&&['queued','running'].includes(op.status)){op.status='paused';op.message='Background processing paused. Original marks and completed results are saved. Refresh status to resume unsent recordings.';}return state;});}catch{console.warn('[azure-delivery-batch] Reassessment paused; original marks retained.');}}).finally(()=>jobs.delete(key));jobs.set(key,job);
  }
  async function workBatch(owner,id,operation) {
    while(true){
      const record=await read(owner,id);let claimed;
      await store.update(owner,id,state=>{
        claimed=null;check(state,record.paper);const op=state.deliveryReassessments?.[operation];
        if(!op?.batch||!['queued','running','paused'].includes(op.status))return state;
        if(fingerprint(state)!==op.evidenceHash){op.status='stale';op.message='Saved scores or recordings changed. No replacement was published.';return state;}
        for(const item of op.items)if(item.status==='running'&&item.leaseExpiresAt<=now()){item.status='confirmation-pending';item.message='The earlier request did not save a confirmed receipt before its worker lease ended. It will not be sent again automatically; original marks remain.';}
        if(op.items.some(item=>item.status==='running'))return state;
        const item=op.items.find(item=>item.status==='queued');
        if(!item){op.status=op.items.every(item=>item.status==='complete')?'review':'partial';op.completedAt=now();return state;}
        item.status='running';item.startedAt=now();item.leaseExpiresAt=now()+(item.missing||item.fresh?60:10)*60*1000;op.status='running';claimed=structuredClone(item);return state;
      });
      if(!claimed){
        const saved=await store.get(owner,id),op=saved?.state.deliveryReassessments?.[operation];
        if(op?.autoPublish&&!op.autoPublishError&&['review','partial'].includes(op.status)&&op.items.some(item=>item.status==='complete')){
          try{await publishBatch(owner,id,{operation,confirmPublish:true,confirmPartial:true});}
          catch(error){await store.update(owner,id,state=>{const current=state.deliveryReassessments?.[operation];if(current&&['review','partial'].includes(current.status)){current.autoPublishError=true;current.message=error.status?error.message:'The updated report could not be verified. Original marks are retained.';}return state;});}
        }
        return;
      }
      let result,audio,sent=false,error,preparedResult,preparedStages,deliveryUncertain=false,deliveryMessage,contextualResult,contextualDelivery,freshResult,freshStages;
      const contentOnly=()=>({version:'content-only',contentOnly:true,pronunciation:{score:preparedResult?.scores?.pronunciation??null,raw:null},fluency:{score:preparedResult?.scores?.fluency??null,raw:null}});
      try{
        const candidate=record.paper.questions.find(q=>q.id===claimed.questionId),number=record.paper.questions.indexOf(candidate)+1;
        audio=await recordingBytes(owner,id,record.state.responses[number],claimed.segment,store.getChunk);
        if(claimed.fresh){
          if (claimed.policySnapshotHash && (!reassessCurrent || !currentSnapshotFor || digest(currentSnapshotFor(record.paper)) !== claimed.policySnapshotHash)) {
            const outcome='The current scoring policy changed before this recording was sent. Start a new review to use the updated policy.';
            throw Object.assign(Error(outcome), { displayOutcome:outcome, providerStarted:false });
          }
          const decoded=await assemble(owner,id,candidate.question,record.state.responses[number],{getChunk:store.getChunk});
          if(decoded.status!=='ready')throw Object.assign(Error('The original recording could not be verified.'),{providerStarted:false});
          const expectedRecording=claimed.previous.result?.recordingHash;
          if(expectedRecording&&decoded.recording.hash!==expectedRecording)throw Object.assign(Error('The saved recording changed.'),{providerStarted:false});
          const checkpoint=async stages=>store.update(owner,id,state=>{
            const op=state.deliveryReassessments[operation],item=op?.items.find(row=>row.questionId===claimed.questionId);
            if(!op||fingerprint(state)!==op.evidenceHash||item?.status!=='running'||item.startedAt!==claimed.startedAt)throw fail('Saved evidence changed during reassessment.',409);
            item.freshStages=structuredClone(stages);item.leaseExpiresAt=now()+60*60*1000;return state;
          });
          sent=true;
          const assessor=claimed.policySnapshotHash?reassessCurrent:recoverDelivery;
          const value=await assessor(record.state,candidate.question,record.state.responses[number],{
            recording:decoded.recording,previous:{},checkpoint,snapshotHash:claimed.policySnapshotHash
          });
          const {stages={},...native}=value,limits=require('./adapters').maxima(candidate.question);
          const uncertain=Object.values(stages).some(stage=>stage?.uncertain||stage?.status==='running');
          const verified=native.version===require('./adapters').VERSION&&require('./aggregation').nativeValid(native,limits)&&
            (candidate.question.type==='asq'||native.gated||stages.content?.status==='complete'&&stages.content.value?.total===native.scores.content&&
             ['pronunciation','fluency'].every(key=>stages.delivery?.traits?.[key]?.score===native.scores[key]));
          if(!verified||uncertain){
            const outcome='The fresh assessment did not verify all required marks. Original marks are retained.';
            throw Object.assign(Error(outcome),{displayOutcome:outcome,providerStarted:false,uncertain});
          }
          freshResult=native;freshStages=stages;
          result={version:claimed.policySnapshotHash?'current-policy-fresh':'saved-policy-fresh',content:{score:native.scores.content},pronunciation:{score:native.scores.pronunciation??null},fluency:{score:native.scores.fluency??null}};
        }
        if(claimed.missing){
          const decoded=await assemble(owner,id,candidate.question,record.state.responses[number],{getChunk:store.getChunk});
          if(decoded.status!=='ready')throw Object.assign(Error('The recording could not be prepared.'),{providerStarted:false});
          const checkpoint=async stages=>store.update(owner,id,state=>{
            const op=state.deliveryReassessments[operation],item=op?.items.find(row=>row.questionId===claimed.questionId);
            if(!op||fingerprint(state)!==op.evidenceHash||item?.status!=='running'||item.startedAt!==claimed.startedAt)throw fail('Saved evidence changed during reassessment.',409);
            item.contextualStages=structuredClone(stages);item.leaseExpiresAt=now()+60*60*1000;return state;
          });
          const expectedRecording=claimed.previous.result.recordingHash;
          if(expectedRecording&&decoded.recording.hash!==expectedRecording)throw Object.assign(Error('The saved recording changed.'),{providerStarted:false});
          const previous=structuredClone(claimed.previous.stages);
          sent=true;
          const value=await recoverDelivery(record.state,candidate.question,record.state.responses[number],{recording:decoded.recording,previous,checkpoint});
          const {nativeValid,partialValid}=require('./aggregation'), maxima=require('./adapters').maxima(candidate.question);
          const stages=value.stages||{};
          const uncertain=Object.values(stages).some(stage=>stage?.uncertain||stage?.status==='running');
          const recovered=claimed.missing.filter(key=>Number.isFinite(value.scores?.[key]) && stages.delivery?.traits?.[key]?.score===value.scores[key]);
          const verified=nativeValid(value,maxima)||partialValid(value,maxima,stages,candidate.question.type);
          if(!verified||value.gated||uncertain||!recovered.length){
            const failed=value.reason==='content-unavailable'?stages.content:
              value.reason==='transcription-unavailable'?stages.transcription:stages.delivery;
            const issue=failed?.failureCode;
            const outcome=Number.isInteger(issue)&&issue>=400&&issue<=599?`Provider returned HTTP ${issue}.`:
              failed?.uncertain?'The scoring request ended without a confirmed provider response.':
              value.reason==='content-unavailable'||value.gated?'The review could not confirm the content evidence required by this scoring policy.':
              'The review did not verify the missing delivery mark.';
            throw Object.assign(Error(outcome),{displayOutcome:outcome,providerStarted:false,uncertain});
          }
          const original=claimed.previous.result;
          const scores={...original.scores};
          const traits={...claimed.previous.stages.delivery.traits};
          for(const key of recovered){
            traits[key]=stages.delivery.traits[key];scores[key]=traits[key].score;
          }
          const {partialDelivery,unavailableTraits,...retained}=original;
          const remaining=claimed.missing.filter(key=>!recovered.includes(key));
          const included=Object.keys(maxima).filter(key=>scores[key]!=null);
          contextualResult={...retained,scores,total:included.reduce((sum,key)=>sum+scores[key],0),maximum:included.reduce((sum,key)=>sum+maxima[key],0),
            ...(remaining.length?{partialDelivery,unavailableTraits:remaining}:{})};
          contextualDelivery={...stages.delivery,status:remaining.length?'partial':'complete',uncertain:false,traits};
          if(!nativeValid(contextualResult,maxima)&&!partialValid(contextualResult,maxima,{...claimed.previous.stages,delivery:contextualDelivery},candidate.question.type))
            throw Error('Invalid restored marks.');
          if(remaining.length)deliveryMessage='One delivery mark was confirmed. The remaining mark is still unavailable.';
          result={version:'saved-contextual-delivery',pronunciation:traits.pronunciation??{score:null},fluency:traits.fluency??{score:null}};
        }
        if(claimed.needsContent){
          const decoded=await assemble(owner,id,candidate.question,record.state.responses[number],{getChunk:store.getChunk});
          if(decoded.status!=='ready')throw Object.assign(Error('The recording could not be prepared for assessment.'),{providerStarted:false});
          const value=await assessContent(record.state,candidate.question,record.state.responses[number],{recording:decoded.recording,previous:claimed.contentStages||{},checkpoint:async stages=>store.update(owner,id,state=>{
            const op=state.deliveryReassessments[operation],item=op?.items.find(row=>row.questionId===claimed.questionId);
            if(fingerprint(state)!==op.evidenceHash||item?.status!=='running'||item.startedAt!==claimed.startedAt)throw fail('Saved evidence changed during reassessment.',409);
            item.contentStages=structuredClone(stages);return state;
          })});
          const {stages,...prepared}=value;preparedStages=stages;preparedResult=prepared;
          if(prepared.partialDelivery&&!prepared.gated){for(const key of ['pronunciation','fluency']){const trait=stages.delivery?.traits?.[key];if(Number.isFinite(trait?.score)&&trait.score>=0&&trait.score<=5)prepared.scores[key]=trait.score;}
            const included=Object.keys(prepared.maxima).filter(key=>prepared.scores[key]!=null);prepared.total=included.reduce((n,key)=>n+prepared.scores[key],0);prepared.maximum=included.reduce((n,key)=>n+prepared.maxima[key],0);prepared.unavailableTraits=['pronunciation','fluency'].filter(key=>prepared.scores[key]==null);if(!prepared.unavailableTraits.length){delete prepared.partialDelivery;delete prepared.unavailableTraits;}}
          const valid=prepared.version===require('./adapters').VERSION&&(require('./aggregation').nativeValid(prepared,require('./adapters').maxima(candidate.question))||require('./aggregation').partialValid(prepared,require('./adapters').maxima(candidate.question),stages,candidate.question.type));
          if(!valid)throw Object.assign(Error('The content assessment could not be confirmed.'),{providerStarted:false,uncertain:Object.values(stages||{}).some(stage=>stage?.uncertain)});
          if(prepared.gated)result={version:'native-content-gate',pronunciation:{score:0,raw:null},fluency:{score:0,raw:null}};
        }
        const configured=providerConfiguration();if(!configured.ready&&!result){if(preparedResult){result=contentOnly();deliveryMessage='Content assessment confirmed. Azure delivery marks were unavailable.';}else throw Object.assign(Error(configured.message),{providerStarted:false});}
        if(!result){await store.update(owner,id,state=>{const op=state.deliveryReassessments[operation];if(fingerprint(state)!==op.evidenceHash)throw fail('Saved inputs changed before sending.',409);const item=op.items.find(item=>item.questionId===claimed.questionId);item.providerStartedAt=now();return state;});
          sent=true;result=await assess({mime:audio.mime,data:audio.bytes.toString('base64')});
          if(rebandCurrent)result=delivery.reband(result,{questionType:candidate.question.type,bandPolicy:bandPolicyFor(record.state)});}
        if(!result?.version||!result.contentOnly&&!contextualResult&&!freshResult&&!['pronunciation','fluency'].every(k=>Number.isFinite(result[k]?.score)&&result[k].score>=0&&result[k].score<=5))throw Error('Invalid Azure result');
      }catch(caught){if(preparedResult&&!preparedResult.gated&&caught.status!==409){result=contentOnly();deliveryUncertain=sent&&caught.providerStarted!==false;deliveryMessage='Content assessment confirmed. Azure delivery marks were unavailable.';}else error=caught;}
      await store.update(owner,id,state=>{
        const op=state.deliveryReassessments[operation],item=op.items.find(item=>item.questionId===claimed.questionId);
        if(!['running','confirmation-pending'].includes(item.status)||item.startedAt!==claimed.startedAt)throw fail('Reassessment operation changed.',409);
        if(['published','discarded','stale'].includes(op.status)){if(result){item.lateResult=result;item.lateCompletedAt=now();}return state;}
        if(error){const uncertain=error.uncertain===true||sent&&error.providerStarted!==false;item.status=uncertain?'confirmation-pending':'failed';item.message=error.displayOutcome||(uncertain?'The assessment did not return a confirmed result. This recording will not be sent again automatically; its original marks are retained.':'The saved recording could not be assessed. Its original marks are retained. Check recording availability and provider configuration.');}
        else{item.status='complete';item.result=result;item.recordingHash=require('./store').hash(audio.bytes);if(contextualResult){item.contextualResult=contextualResult;item.contextualDelivery=contextualDelivery;}if(freshResult){item.freshResult=freshResult;item.freshStages=freshStages;}if(preparedResult){item.preparedResult=preparedResult;item.preparedStages=preparedStages;}if(deliveryMessage){item.message=deliveryMessage;item.deliveryUncertain=deliveryUncertain;}}
        item.completedAt=now();
        if(!op.items.some(item=>['queued','running'].includes(item.status))){op.status=op.items.every(item=>item.status==='complete')?'review':'partial';op.completedAt=now();}
        return state;
      });
    }
  }
  async function sendBatch(owner,id,body) {
    const {operation,evidenceHash}=body;
    const policy=body.policy??'saved', useCurrent=policy==='current', all=body.all===true, autoPublish=body.autoPublish===true;
    if (policy !== 'saved' && !useCurrent) throw fail('Choose a supported scoring policy.',400);
    if (useCurrent && (body.confirmFresh!==true || autoPublish)) throw fail('Confirm a fresh assessment and review the replacement marks before publishing.',400);
    if(!/^[a-zA-Z0-9:-]{8,100}$/.test(operation||''))throw fail('A stable reassessment operation is required.',400);
    const record=await read(owner,id);
    const select = useCurrent ? currentEligible : eligible;
    const available=select(record.paper,record.state),previous=record.state.deliveryReassessments?.[operation];
    const matches = op => op.batch && (op.policy??'saved')===policy && !!op.autoPublish===autoPublish
      && (all ? op.all : Array.isArray(body.questionIds)&&digest(op.questionIds)===digest(body.questionIds));
    if(previous){if(!matches(previous))throw fail('Operation belongs to another selection or scoring policy.',409);return inspect(owner,id);}
    if(!useCurrent&&requiresContextualFluency(record.state)&&!available.length)assertAzureReplacementAllowed(record.state);
    const questionIds=all?available.filter(q=>!blocked(record.state,q.id,q.fresh)).map(q=>q.id):body.questionIds;
    if(!Array.isArray(questionIds)||!questionIds.length||questionIds.length>65||new Set(questionIds).size!==questionIds.length||questionIds.some(id=>typeof id!=='string'))throw fail('Select at least one available saved speaking recording.',400);
    if (useCurrent && !available.length) throw fail('This attempt has no recordings eligible for the current scoring policy.',409);
    const configured=providerConfiguration();if(!configured.ready&&!questionIds.some(id=>available.some(q=>q.id===id&&(q.needsContent||q.missing||q.fresh))))throw fail(configured.message,409);
    const policySnapshotHash=useCurrent?digest(currentSnapshotFor(record.paper)):null;
    await store.update(owner,id,state=>{
      check(state,record.paper);state.deliveryReassessments||={};const old=state.deliveryReassessments[operation];
      if(old){if(!matches(old))throw fail('Operation belongs to another selection or scoring policy.',409);return state;}
      if(fingerprint(state)!==evidenceHash)throw fail('Saved evidence changed. Reload the attempt before sending.',409);
      if(Object.values(state.deliveryReassessments).some(op=>(op.batch&&['queued','running','paused','review','partial'].includes(op.status)||!op.batch&&op.status==='review')&&op.evidenceHash===evidenceHash))throw fail('Finish or discard the current reassessment before starting another batch.',409);
      const rows=select(record.paper,state);
      if(questionIds.some(id=>!rows.some(q=>q.id===id&&!blocked(state,id,q.fresh))))throw fail('A selected recording is unavailable or has an earlier unconfirmed request. Refresh its status.',409);
      if(questionIds.some(id=>rows.find(q=>q.id===id).fresh)&&(body.confirmFresh!==true||autoPublish))throw fail('Confirm fresh assessment of the selected recordings, then review the replacement scores before publishing.',400);
      const needsEarlierPublication=!useCurrent&&(!aggregate(record.paper,state).ready||!require('./aggregation').availableMarks(state)&&questionIds.some(id=>rows.find(q=>q.id===id).needsContent));
      if(needsEarlierPublication&&!autoPublish)throw fail('Use the current admin recording controls to reassess and publish this earlier attempt.');
      const earlierPublication=needsEarlierPublication?activateEarlier(state,record.paper):null;
      const items=questionIds.map(questionId=>{
        const row=rows.find(q=>q.id===questionId), previous=state.assessment.items[questionId];
        return {questionId,number:row.number,type:row.type,segment:row.segment,status:'queued',previous:structuredClone(previous),previousScores:structuredClone(row.previous),
          ...(row.missing?{missing:row.missing}:{}),...(row.fresh?{fresh:true}:{}),...(useCurrent?{policySnapshotHash}:{}),
          ...(row.needsContent?{needsContent:true,inputHash:require('./aggregation').inputHash(state.responses[row.number]),contentStages:row.sameInput?structuredClone(previous.stages||{}):{}}:{})};
      });
      state.deliveryReassessments[operation]={batch:true,all,autoPublish,questionIds:[...questionIds],evidenceHash:fingerprint(state),status:'queued',at:now(),items,
        ...(useCurrent?{policy,policySnapshotHash}:{}),...(earlierPublication?{earlierPublication}:{})};
      return state;
    });
    schedule(owner,id,operation);return inspect(owner,id);
  }
  async function publishBatch(owner,id,{operation,confirmPublish,confirmPartial}) {
    if(confirmPublish!==true)throw fail('Confirm replacement of the published marks.',400);
    const record=await read(owner,id);
    await store.update(owner,id,state=>{
      check(state,record.paper);const op=state.deliveryReassessments?.[operation];if(op?.status==='published')return state;
      if(!op?.batch||!['review','partial'].includes(op.status)||op.evidenceHash!==fingerprint(state))throw fail('The batch is not ready or the saved evidence changed.',409);
      const completed=op.items.filter(item=>item.status==='complete');
      if(!completed.length||op.status==='partial'&&confirmPartial!==true)throw fail('Confirm publication of only the completed recordings; unavailable recordings keep their original marks.',409);
      if(completed.some(item=>digest(item.previous)!==digest(state.assessment.items[item.questionId])))throw fail('Previous scores changed. Reload the saved attempt.',409);
      const before=op.earlierPublication?.profiles||aggregate(record.paper,state).profiles,at=now();
      const instructorReviewAmendment=applyReplacement(state,completed,{operation,at,paper:record.paper});
      const after=aggregate(record.paper,state),issues=selectedIssues(record.paper,after,completed);if(issues.length)throw fail('Confirmed recordings would remain excluded or unassessed: '+issues.map(row=>'Q'+row.number).join(', ')+'. Original marks are retained.',409);if(!after.ready)throw fail('The replacement report could not be verified.',409);
      if (op.policy==='current') {
        state.assessment.status='complete';
        if (state.assessment.recovery) {
          state.assessment.recovery.status='complete';
          delete state.assessment.recovery.nextAt;
        }
      }
      for(const item of completed)item.publishedScores=structuredClone(state.assessment.items[item.questionId].result.scores);
      Object.assign(op,{status:'published',publishedAt:at,beforeProfiles:before,afterProfiles:after.profiles,...(instructorReviewAmendment?{instructorReviewAmendment}:{})});return state;
    });return inspect(owner,id);
  }
  async function send(owner,id,body) {
    if(Array.isArray(body.questionIds)||body.all===true)return sendBatch(owner,id,body);
    if (body.policy != null && body.policy !== 'saved') throw fail('Use the selected recordings control to choose the scoring policy.',400);
    const {operation,questionId,evidenceHash}=body;
    if(!/^[a-zA-Z0-9:-]{8,100}$/.test(operation||'')||typeof questionId!=='string')throw fail('A stable operation and question are required.',400);
    const record=await read(owner,id);assertAzureReplacementAllowed(record.state);
    const configured=providerConfiguration();if(!configured.ready)throw fail(configured.message,409);let claimed=false;
    await store.update(owner,id,state=>{
      claimed=false;check(state,record.paper);state.deliveryReassessments||={};
      const existing=state.deliveryReassessments[operation];
      if(existing){if(existing.questionId!==questionId)throw fail('Operation belongs to another question.',409);return state;}
      if(fingerprint(state)!==evidenceHash)throw fail('Saved evidence changed. Inspect again.',409);
      if(blocked(state,questionId))throw fail('An earlier request for this recording needs confirmation, or its proposed replacement must be published or discarded.',409);
      if(Object.values(state.deliveryReassessments).some(op=>op.batch&&['queued','running','paused','review','partial'].includes(op.status)&&op.evidenceHash===evidenceHash))throw fail('Finish or discard the current batch before starting another recording.',409);
      if(Object.values(state.deliveryReassessments).some(op=>['running','confirmation-pending'].includes(op.status)))throw fail('An earlier Azure request needs confirmation before another can start.',409);
      if(Object.values(state.deliveryReassessments).some(op=>op.status==='review'&&op.evidenceHash===evidenceHash))throw fail('Publish or discard the proposed replacement before sending another recording.',409);
      const row=eligible(record.paper,state).find(q=>q.id===questionId);if(!row)throw fail('This question is not eligible for delivery replacement.',409);
      if(row.needsContent)throw fail('Use the selected-recordings control to assess and publish this saved recording.',409);
      state.deliveryReassessments[operation]={questionId,segment:row.segment,evidenceHash,status:'running',at:now(),previous:structuredClone(state.assessment.items[questionId])};claimed=true;return state;
    });
    if(!claimed)return inspect(owner,id);
    try {
      const row=eligible(record.paper,record.state).find(q=>q.id===questionId);
      const audio=await recordingBytes(owner,id,record.state.responses[row.number],row.segment,store.getChunk);
      let result=await assess({mime:audio.mime,data:audio.bytes.toString('base64')});
      if(rebandCurrent)result=delivery.reband(result,{questionType:row.type,bandPolicy:bandPolicyFor(record.state)});
      if(!result.version||!['pronunciation','fluency'].every(k=>Number.isFinite(result[k]?.score)&&result[k].score>=0&&result[k].score<=5))throw Error('Invalid Azure result');
      await store.update(owner,id,state=>{const op=state.deliveryReassessments[operation];if(op.status!=='running')throw fail('Operation changed.',409);op.result=result;op.recordingHash=require('./store').hash(audio.bytes);op.status='review';op.completedAt=now();return state;});
    } catch(error) {
      await store.update(owner,id,state=>{const op=state.deliveryReassessments[operation];if(op.status==='running'){op.status='confirmation-pending';op.message='The request did not complete with a verified result. Original marks are retained; do not resend until the provider request is resolved.';}return state;});
    }
    return inspect(owner,id);
  }
  async function publish(owner,id,{operation,confirmPublish,confirmPartial}) {
    const initial=await store.get(owner,id);if(initial?.state.deliveryReassessments?.[operation]?.batch)return publishBatch(owner,id,{operation,confirmPublish,confirmPartial});
    if(confirmPublish!==true)throw fail('Confirm replacement of the published marks.',400);
    const record=await read(owner,id);
    await store.update(owner,id,state=>{
      check(state,record.paper);const op=state.deliveryReassessments?.[operation];
      if(op?.status==='published')return state;
      if(op?.status!=='review'||op.evidenceHash!==fingerprint(state)||digest(op.previous)!==digest(state.assessment.items[op.questionId]))throw fail('Scores or inputs changed. Inspect the saved attempt again.',409);
      const before=aggregate(record.paper,state).profiles,at=now();
      const instructorReviewAmendment=applyReplacement(state,[op],{operation,at,paper:record.paper});
      const after=aggregate(record.paper,state),issues=selectedIssues(record.paper,after,[op]);if(issues.length)throw fail('Confirmed recording would remain excluded or unassessed: Q'+issues[0].number+'. Original marks are retained.',409);if(!after.ready)throw fail('The replacement report could not be verified.',409);
      op.publishedScores=structuredClone(state.assessment.items[op.questionId].result.scores);
      Object.assign(op,{status:'published',publishedAt:at,beforeProfiles:before,afterProfiles:after.profiles,...(instructorReviewAmendment?{instructorReviewAmendment}:{})});return state;
    });return inspect(owner,id);
  }
  async function discard(owner,id,{operation}) {
    await read(owner,id);
    await store.update(owner,id,state=>{const op=state.deliveryReassessments?.[operation];if(!op||!['review','partial','stale','discarded'].includes(op.status))throw fail('Only a completed, unpublished review can be discarded.',409);op.status='discarded';op.discardedAt=now();return state;});
    return inspect(owner,id);
  }
  async function recover(){for(const row of await store.deliveryQueue())schedule(row.uid,row.id,row.operation);}
  return {inspect,send,publish,discard,recover,drain:async()=>{while(jobs.size)await Promise.allSettled([...jobs.values()]);}};
}
module.exports={create,fingerprint};
