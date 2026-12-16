(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AdminFullMockRecovery=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const azureReview=typeof module==='object'&&module.exports?require('./admin-azure-reassessment'):globalThis.AdminAzureReassessment;
  const resultReview=typeof module==='object'&&module.exports?require('./admin-result-review'):globalThis.AdminResultReview;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const stageLabels={transcription:'Transcription',content:'Content',delivery:'Delivery',writing:'Writing'};
  const recoveryMessages={
    'eligible-rate-limit':'Eligible for automatic recovery after a provider rate limit.',
    'eligible-validation':'Eligible for automatic recovery after a review failed validation.',
    'eligible-http-retry':'Eligible for automatic recovery after a temporary provider error.',
    'eligible-reviewed-partial':'The verified Content mark can be reused while delivery is assessed.',
    'not-automatic-exclusion':'This exclusion was published outside the automatic assessment workflow.',
    'receipt-mismatch':'The saved assessment could not be matched to the original response.',
    'response-unavailable':'The saved response needed for assessment could not be verified.',
    'recording-unavailable':'The saved recording could not be prepared for assessment.',
    'recording-integrity':'The saved audio bytes could not be verified.',
    'recording-decode':'The saved recording could not be decoded.',
    'uncertain-provider-outcome':'The previous provider request has an unconfirmed outcome.',
    'ambiguous-provider-outcome':'The saved failure did not identify a recoverable provider response.',
    'blocked-provider-outcome':'The provider reported an error that requires attention.',
    'no-certain-failure':'The saved assessment does not contain a confirmed failure eligible for recovery.',
    'snapshot-unavailable':'The original assessment version could not be verified.',
    'instructor-review':'This attempt has an instructor review.',
    'review-in-progress':'The background worker is assessing the saved response.'
  };
  function automaticRecovery(diagnostic){
    const rows=diagnostic.questions.filter(row=>row.automaticRecovery);
    if(!rows.length)return '';
    return '<section data-full-automatic-recovery><h5>Automatic recovery</h5><ul>'+rows.map(row=>{
      const {stage,code,failure}=row.automaticRecovery;
      const recoveryMessage=Object.hasOwn(recoveryMessages,code)?recoveryMessages[code]:'Automatic recovery could not verify the saved assessment.';
      const stageLabel=Object.hasOwn(stageLabels,stage)?stageLabels[stage]:'';
      return '<li>Q'+esc(row.number)+(stageLabel?' · '+stageLabel:'')+' · '+recoveryMessage+
        (failure?' Saved failure code <code>'+esc(failure)+'</code>.':'')+'</li>';
    }).join('')+'</ul></section>';
  }
  const independentMessages={
    running:'Fresh assessment of the selected saved answers is in progress.',
    published:'The recovered marks and feedback have been published.',
    partial:'Recovered marks have been published for some selected answers.',
    held:'The fresh assessment did not produce verifiable marks.'
  };
  const independentItemMessages={
    queued:'Waiting for assessment',assessing:'Assessing',published:'Marks and feedback published',verified:'Marks verified',
    'approval-expired':'Approval expired before assessment started',
    'recording-unavailable':'Recording could not be prepared',
    'assessment-unavailable':'Assessment did not produce verified marks',
    'billing-blocked':'Skipped because the provider reported an account billing limit',
    'outcome-unconfirmed':'Assessment outcome unconfirmed'
  };
  const stageStatuses={failed:'failed',partial:'incomplete',running:'started'};
  const itemTypeLabels={sgd:'Summarise Group Discussion',essay:'Write Essay'};
  const deliveryLabels={pronunciation:'Pronunciation',fluency:'Oral fluency'};
  const certaintyLabels={confirmed:'Outcome confirmed',unconfirmed:'Outcome unconfirmed',unknown:'Outcome certainty unavailable'};
  function independentRecovery(diagnostic){
    const recovery=diagnostic.independentRecovery;
    if(!recovery)return '';
    const message=Object.hasOwn(independentMessages,recovery.status)?independentMessages[recovery.status]:'Fresh assessment status is unavailable.';
    const items=Object.values(recovery.items||{});
    const rows=items.map(row=>{
      const label=Number.isInteger(row.number)?'Q'+row.number:row.id||'Selected question';
      const type=Object.hasOwn(itemTypeLabels,row.type)?' · '+itemTypeLabels[row.type]:'';
      const status=Object.hasOwn(independentItemMessages,row.status)?independentItemMessages[row.status]:'Assessment status unavailable';
      const stage=Object.hasOwn(stageLabels,row.stage)?stageLabels[row.stage]:'';
      const stageStatus=Object.hasOwn(stageStatuses,row.stageStatus)?stageStatuses[row.stageStatus]:'';
      const stageLabel=stage?stage+(stageStatus?' '+stageStatus:''):'Assessment stage unavailable';
      const certainty=Object.hasOwn(certaintyLabels,row.certainty)?certaintyLabels[row.certainty]:certaintyLabels.unknown;
      const contact=row.providerReached===true?'Provider contact confirmed for this stage':row.providerReached===false?'Provider was not reached':'Provider contact unavailable';
      const pending=['queued','assessing','verified','published'].includes(row.status);
      const unavailable=(row.unavailableTraits||[]).filter(trait=>Object.hasOwn(deliveryLabels,trait)).map(trait=>deliveryLabels[trait]);
      return '<li><strong>'+esc(label)+type+'</strong> · '+status+(pending&&!stage?'':
        ' · '+stageLabel+' · '+certainty+' · '+contact+(row.failure?' · Failure code <code>'+esc(row.failure)+'</code>':'')+
        (row.providerCode?' · Provider code <code>'+esc(row.providerCode)+'</code>':''))+
        (unavailable.length?' · No verified mark for '+unavailable.join(' and '):'')+'</li>';
    }).join('');
    return '<section data-independent-recovery><h5>Fresh assessment</h5><p>'+message+'</p>'+(rows?'<ul>'+rows+'</ul>':'')+'</section>';
  }
  function inspectionNotice(value){
    if(value.snapshotUnavailable)return 'The saved report can be inspected. Its assessment version could not be verified for recovery.';
    if(!value.ready)return 'Review loaded. No marks or recordings have changed.';
    if(!value.excludedCount&&value.partialCount)return 'The report is published with unavailable marks on '+value.partialCount+' '+(value.partialCount===1?'question.':'questions.');
    if(!value.excludedCount)return 'The complete report is ready.';
    const noun=value.excludedCount===1?'question':'questions';
    return 'The report is published with '+value.excludedCount+' excluded '+noun+'.';
  }
  const staffRetryable = row => row.retryableUnavailable&&!row.automaticRecovery?.eligible;
  function mount(host,{username,request,requestAudio,operationId=()=>crypto.randomUUID(),confirmSelection=message=>globalThis.confirm(message)}){
    let diagnostic=null,busy=false,operation=null,delivery=null;const deliveryOperations=new Map();const reviewOperations=new Map();const unavailableOperations=new Map();
    host.innerHTML='<h4>Full mock recording review</h4><p>Choose and inspect the exact submitted attempt. Reassess saved speaking recordings or resolve unavailable assessments. Review proposed changes before publishing; original recordings and score history are retained.</p><button type="button" class="btn-sm" data-full-list>Find submitted Full Mocks</button><div data-full-attempts></div><label>Full mock attempt ID<input data-full-attempt autocomplete="off" placeholder="Choose a saved attempt or enter its ID"></label><button type="button" class="btn-sm" data-full-inspect>Inspect full mock</button><p role="status" aria-live="polite" data-full-notice></p><div data-full-diagnostics></div>';
    const input=host.querySelector('[data-full-attempt]'),notice=host.querySelector('[data-full-notice]'),details=host.querySelector('[data-full-diagnostics]');
    const path=id=>'/api/admin/full-mocks/'+encodeURIComponent(username)+'/'+encodeURIComponent(id)+'/scoring';
    function lock(value){busy=value;input.disabled=value;host.querySelectorAll('button, select').forEach(button=>button.disabled=value);}
    let audioUrl=null;
    const releaseAudio=()=>{if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl=null;};
    const observer=requestAudio&&typeof MutationObserver!=='undefined'&&new MutationObserver(()=>{
      if(!host.isConnected){releaseAudio();observer.disconnect();}
    });
    if(observer)observer.observe(host.ownerDocument.body,{childList:true,subtree:true});
    function paint(){
      releaseAudio();
      const d=diagnostic,reviewHeld=d.review?.started&&!d.review.published,eligible=reviewHeld?[]:d.questions.filter(row=>row.eligible&&!row.transcriptionEligible),held=!reviewHeld&&d.questions.find(row=>row.deliveryEligible),heldTranscription=!reviewHeld&&d.questions.find(row=>row.transcriptionEligible),unavailable=reviewHeld?[]:d.questions.filter(staffRetryable);
      details.innerHTML='<p><strong>'+esc(d.assessedCount)+' assessed · '+esc(d.excludedCount)+' excluded · '+esc(d.accountedFor)+'/'+esc(d.total)+' accounted for</strong></p>'
        +(d.busy?'<p>Assessment work is active. Inspect again when it has settled.</p>':d.recovery.status==='scheduled'?'<p>Automatic recovery is scheduled. An explicit audio exclusion replaces recovery only for the selected recordings.</p>':'')
        +d.questions.map(row=>'<p>'+(eligible.includes(row)&&!d.busy?'<label><input type="checkbox" data-full-question value="'+esc(row.id)+'"> ':'')+'Q'+esc(row.number)+' · '+esc(row.type)+' · '+esc(row.reviewStatus||row.status)+((row.failureDetail||row.reason)?' · '+esc(row.failureDetail||row.reason):'')+(row.exclusion?' · '+esc(row.exclusion.note):'')+(eligible.includes(row)&&!d.busy?'</label>':'')+'</p>').join('')
        +(unavailable.length&&!d.busy?'<h5>Retry unavailable scores</h5><p>'+esc(unavailable.length)+' saved responses have a confirmed failed assessment, including provider 429 or a rejected provisional Writing grade. Retry their missing assessments after API credit is available. Existing confirmed marks stay saved.</p><label><input type="checkbox" data-full-retry-confirm> API credit is available; retry these exact unavailable questions.</label><button type="button" class="btn-sm" data-full-retry-unavailable>Retry '+esc(unavailable.length)+' unavailable assessments</button>':'')
        +(eligible.length&&!d.busy?'<label>Exclusion note<textarea data-full-note rows="3">Recording too quiet to assess. Excluded at instructor request; the original recording is retained.</textarea></label><label><input type="checkbox" data-full-reviewed> I reviewed the selected saved recordings and confirm the audio is unusable.</label><button type="button" class="btn-sm" data-full-exclude>Exclude selected unusable recordings</button>':'')
        +(heldTranscription&&!d.busy?'<h5>Final unavailable transcription</h5><p>Only Question '+esc(heldTranscription.number)+' will be excluded at instructor request. This records an unavailable assessment, without claiming a listening review.</p><label>Transcription exclusion note<textarea data-full-transcription-note rows="3">Excluded at instructor request because automatic transcription could not be completed. The original recording and all other confirmed assessments are retained.</textarea></label><label><input type="checkbox" data-full-transcription-confirm> I confirm the instructor requested exclusion of Question '+esc(heldTranscription.number)+'.</label><button type="button" class="btn-sm" data-full-exclude-transcription>Exclude Question '+esc(heldTranscription.number)+' and release report</button>':'')
        +(held&&!d.busy?'<h5>Final Repeat Sentence delivery assessment</h5><p>Only Question '+esc(held.number)+' will be excluded. Its recording and completed stages stay saved. The other 64 assessments are retained.</p><label>Instructor exclusion note<textarea data-full-delivery-note rows="3">Excluded at instructor request because the delivery assessment could not be completed. The saved response and completed assessment stages are retained.</textarea></label><label><input type="checkbox" data-full-instructor-confirm> I confirm the instructor requested exclusion of Question '+esc(held.number)+'.</label><button type="button" class="btn-sm" data-full-exclude-delivery>Exclude Question '+esc(held.number)+' and release report</button>':'');
    }
    function recordings(d){
      const rows=(d.recordingQuestions||d.questions).filter(row=>row.recordings?.length);
      if(!rows.length)return '';
      const selectable=rows.some(row=>row.recordingEligible);
      const action=selectable?'<button type="button" class="btn-sm" data-exclude-recordings>Exclude selected recordings from scoring</button>':'';
      return '<details data-recording-list><summary>Review or exclude original recordings · '+rows.length+' questions</summary>'
        +(selectable?'<p>Select one or more questions. Excluding a question removes its marks and possible points from the score. All segments and original marks stay saved.</p>':'')
        +rows.map(row=>'<div data-recording-row><label>'+(row.recordingEligible?'<input type="checkbox" data-recording-choice value="'+esc(row.id)+'"> ':'')
          +'<strong>Q'+esc(row.number)+' · '+esc(row.type)+'</strong> · '+esc(row.status)+'</label>'
          +row.recordings.map(segment=>'<p>Segment '+esc(segment.number)+' · '+esc(segment.storedChunks)+'/'+esc(segment.expectedChunks??'?')+' chunks'
            +(segment.ready?(requestAudio?' <button type="button" class="btn-sm" data-full-recording="'+esc(segment.id)+'" data-full-recording-question="'+esc(row.id)+'">Load original audio</button>':''):' · Upload incomplete')+'</p>').join('')
          +'<div data-player-slot></div></div>').join('')
        +action+'<div data-full-audio-player></div></details>';
    }
    const legacyPaint=paint;paint=function(){if(!diagnostic)return;legacyPaint();const saved=details.innerHTML;details.innerHTML=recordings(diagnostic)+(diagnostic.snapshotUnavailable?'':azureReview.render(diagnostic,delivery))+saved+independentRecovery(diagnostic)+automaticRecovery(diagnostic)+(resultReview?resultReview.render(diagnostic):'');};
    async function inspect(){
      if(busy)return;const id=input.value.trim();
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)){notice.textContent='Enter the exact Full Mock attempt ID.';return;}
      lock(true);notice.textContent='Loading saved Full Mock evidence…';
      try{const value=await request(path(id));if(!host.isConnected)return;if(value.owner!==username||value.attemptId!==id)throw Error('The returned attempt does not match.');diagnostic=value;delivery=null;operation=null;paint();notice.textContent=inspectionNotice(value);}
      catch(error){diagnostic=null;details.innerHTML='';notice.textContent=error.message;}finally{lock(false);}
    }
    host.querySelector('[data-full-list]').onclick=async()=>{
      if(busy)return;lock(true);notice.textContent='Finding submitted Full Mocks…';
      try{const value=await request('/api/admin/full-mocks/'+encodeURIComponent(username)+'/attempts');if(!host.isConnected)return;if(value.owner!==username)throw Error('The account does not match.');
        const list=host.querySelector('[data-full-attempts]');list.innerHTML=value.attempts.length?'<label>Saved Full Mock<select data-full-select><option value="">Choose an attempt</option>'+value.attempts.sort((a,b)=>(b.submittedAt||0)-(a.submittedAt||0)).map(a=>'<option value="'+esc(a.id)+'">'+esc(a.paperId||'Full Mock')+' · '+esc(a.submittedAt?new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Brisbane',dateStyle:'medium',timeStyle:'short'}).format(new Date(a.submittedAt)):a.id)+' · '+esc(a.id)+'</option>').join('')+'</select></label>':'<p>No submitted Full Mocks found for this account.</p>';
        const select=list.querySelector('select');if(select)select.onchange=()=>{input.value=select.value;input.oninput();};notice.textContent='Choose the exact saved attempt, then inspect it.';
      }catch(error){notice.textContent=error.message;}finally{if(host.isConnected)lock(false);}
    };
    input.oninput=()=>{releaseAudio();diagnostic=null;delivery=null;operation=null;details.innerHTML='';notice.textContent='';};
    host.querySelector('[data-full-inspect]').onclick=inspect;
    details.onclick=async event=>{
      if(busy)return;
      const recording=event.target.closest('[data-full-recording]');
      if(recording&&diagnostic&&requestAudio){
        const {fullRecordingQuestion,fullRecording}=recording.dataset;
        lock(true);notice.textContent='Loading original audio…';
        try{
          const blob=await requestAudio(path(diagnostic.attemptId)+'/recordings/'+encodeURIComponent(fullRecordingQuestion)+'/'+encodeURIComponent(fullRecording));
          if(!host.isConnected)return;
          releaseAudio();audioUrl=URL.createObjectURL(blob);
          const audio=host.ownerDocument.createElement('audio');audio.controls=true;audio.preload='metadata';audio.src=audioUrl;
          const player=details.querySelector('[data-full-audio-player]');
          recording.closest('[data-recording-row]').querySelector('[data-player-slot]').appendChild(player);
          player.replaceChildren(audio);
          notice.textContent='Original audio is ready to play.';
        }catch(error){notice.textContent=error.message;}finally{lock(false);}
        return;
      }
      if(event.target.closest('[data-exclude-recordings]')&&diagnostic){
        const before=diagnostic;
        const selected=new Set([...details.querySelectorAll('[data-recording-choice]')].filter(box=>box.checked).map(box=>box.value));
        const rows=before.recordingQuestions.filter(row=>row.recordingEligible&&selected.has(row.id));
        if(!rows.length){notice.textContent='Select at least one recording.';return;}
        const labels=rows.map(row=>'Q'+row.number).join(', ');
        if(!confirmSelection('Exclude '+labels+' from scoring for '+username+'? The report will be recalculated. Recordings and original marks will remain saved.'))return;
        const questionIds=rows.map(row=>row.id),mode='selected-recordings';
        const key=JSON.stringify({mode,id:before.attemptId,evidenceHash:before.evidenceHash,questionIds});
        if(!operation||operation.key!==key)operation={key,id:'staff:'+operationId()};
        lock(true);notice.textContent='Excluding '+labels+'…';
        try{
          const value=await request(path(before.attemptId)+'/exclude-audio',{
            mode,questionIds,operation:operation.id,evidenceHash:before.evidenceHash,
            note:'The instructor excluded this recording from scoring.',confirmInstructorExclusion:true
          });
          if(!host.isConnected)return;
          if(value.owner!==username||value.attemptId!==before.attemptId||value.responsesHash!==before.responsesHash||value.confirmedHash!==before.confirmedHash)
            throw Error('The retained evidence requires verification. Inspect the attempt again.');
          diagnostic=value;delivery=null;paint();
          notice.textContent=labels+' excluded from scoring. Recordings and original marks were retained.';
        }catch(error){notice.textContent=error.message;}finally{lock(false);}
        return;
      }
      if(event.target.closest('[data-full-retry-unavailable]')){
        if(!diagnostic)return;
        const before=diagnostic,questionIds=before.questions.filter(staffRetryable).map(row=>row.id);
        if(!questionIds.length||!details.querySelector('[data-full-retry-confirm]')?.checked){notice.textContent='Confirm API credit is available before retrying saved unavailable assessments.';return;}
        const key=JSON.stringify({id:before.attemptId,evidenceHash:before.evidenceHash,questionIds});
        if(!unavailableOperations.has(key))unavailableOperations.set(key,'staff:'+operationId());
        lock(true);notice.textContent='Starting retries for the saved unavailable assessments…';
        try{const value=await request(path(before.attemptId)+'/retry-unavailable',{operation:unavailableOperations.get(key),evidenceHash:before.evidenceHash,questionIds,confirmRetry:true});
          if(value.owner!==username||value.attemptId!==before.attemptId||value.responsesHash!==before.responsesHash)throw Error('The saved responses changed. Inspect the attempt again.');
          diagnostic=value;paint();notice.textContent='Retry started. Inspect this attempt again after assessment settles to see recovered scores.';
        }catch(error){notice.textContent=error.message;}finally{lock(false);}return;
      }
      if(await azureReview.act(event,{host:details,diagnostic,delivery,operations:deliveryOperations,operationId,
        request:(suffix,body)=>request(path(diagnostic.attemptId)+'/delivery'+suffix,body),
        commit:async(value,published)=>{delivery=value;if(published){const current=await request(path(value.attemptId));if(current.owner!==username||current.attemptId!==value.attemptId)throw Error('The updated report does not match the selected attempt.');diagnostic=current;}paint();},
        lock:value=>{lock(value);if(!value)paint();},notice:value=>{notice.textContent=value;}}))return;
      if(resultReview&&await resultReview.act(event,{host,diagnostic,operations:reviewOperations,operationId,request:async body=>request(path(diagnostic.attemptId)+(body?'/review':''),body),commit:value=>{diagnostic=value;paint();},lock,notice:value=>{notice.textContent=value;}}))return;
      const deliveryExclusion=!!event.target.closest('[data-full-exclude-delivery]'),transcription=!!event.target.closest('[data-full-exclude-transcription]');
      if((!deliveryExclusion&&!transcription&&!event.target.closest('[data-full-exclude]'))||busy||!diagnostic)return;
      const held=diagnostic.questions.find(row=>transcription?row.transcriptionEligible:row.deliveryEligible);
      const questionIds=deliveryExclusion||transcription?(held?[held.id]:[]):[...details.querySelectorAll('[data-full-question]:checked')].map(input=>input.value),note=details.querySelector(deliveryExclusion?'[data-full-delivery-note]':transcription?'[data-full-transcription-note]':'[data-full-note]').value.trim();
      if(!questionIds.length||note.length<10||!details.querySelector(deliveryExclusion?'[data-full-instructor-confirm]':transcription?'[data-full-transcription-confirm]':'[data-full-reviewed]').checked){notice.textContent=deliveryExclusion||transcription?'Confirm the exact instructor-requested question exclusion and add a note.':'Select the exact recordings, add a note and confirm the audio review.';return;}
      const before=diagnostic,key=JSON.stringify({evidenceHash:before.evidenceHash,questionIds,note,deliveryExclusion,transcription});
      if(!operation||operation.key!==key)operation={key,id:'staff:'+operationId()};
      lock(true);notice.textContent='Saving the selected exclusions…';
      try{
        const value=await request(path(before.attemptId)+(deliveryExclusion?'/exclude-delivery':'/exclude-audio'),{operation:operation.id,evidenceHash:before.evidenceHash,questionIds,note,...(deliveryExclusion||transcription?{confirmInstructorExclusion:true,...(transcription?{mode:'failed-transcription'}:{})}:{confirmUnusableAudio:true})});
        if(value.owner!==username||value.attemptId!==before.attemptId||value.responsesHash!==before.responsesHash||value.confirmedHash!==before.confirmedHash)throw Error('The retained evidence requires verification. Inspect the saved record.');
        diagnostic=value;paint();notice.textContent=value.ready?(deliveryExclusion||transcription?'Result ready. The selected question is excluded at instructor request; saved responses and completed marks are unchanged.':'Result ready. Selected unusable recordings are excluded; original recordings and completed marks are unchanged.'):'Exclusions saved. Other missing assessments remain pending.';
      }catch(error){notice.textContent=error.message;}finally{lock(false);}
    };
    return {inspect};
  }
  return {mount};
});
