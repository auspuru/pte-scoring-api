(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AdminMockRecovery=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const resultReview=typeof module==='object'&&module.exports?require('./admin-result-review'):globalThis.AdminResultReview;
  const azureReview=typeof module==='object'&&module.exports?require('./admin-azure-reassessment'):globalThis.AdminAzureReassessment;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const stages=new Set(['transcription','content','azure','academy']);
  function questionScoring(rows){
    if(!rows?.length)return '';
    const score=(value,maximum)=>value==null?'Unavailable':esc(value)+'/'+esc(maximum);
    const state={pending:'Pending',excluded:'Excluded',unanswered:'Unanswered','content-gated':'Content gate','insufficient-speech':'Insufficient speech',scored:'Scored'};
    return '<section data-mock-question-scoring><h5>Question scoring</h5><ol>'+rows.map(row=>'<li><strong>Q'+esc(row.number)+' · '+esc(String(row.type).toUpperCase())+'</strong> · '+esc(state[row.status]||row.status)+'<br>Content '+score(row.content,row.contentMaximum)+' · Pronunciation '+score(row.pronunciation,5)+' · Fluency '+score(row.fluency,5)+(row.recording?'':' · No saved recording')+'</li>').join('')+'</ol></section>';
  }
  function quotaRejected(name,value){
    return name==='content'&&Number(value?.code)===429&&value.detail?.code==='insufficient_quota';
  }
  function canRepair(job,name,value,{quotaRestored=false}={}){
    if(job.recoveryScheduled&&!(name==='azure'&&job.nativeRecoveryEligible)||!stages.has(name)||job.status!=='needs_attention'||job.exclusion||value.status!=='needs_attention')return false;
    if(quotaRejected(name,value))return quotaRestored;
    return !['academy_transport','uncertain_provider_outcome','insufficient_quota','billing_hard_limit_reached','invalid_api_key'].includes(String(value.code))
      &&![400,401,403,404,409,413,422].includes(Number(value.code))
      &&!(name==='academy'&&(job.remoteFailures||[]).some(f=>f.uncertain||f.code==='uncertain_provider_outcome'||!f.retryable&&![429,500,502,503,504].includes(Number(f.code||f.status))))
      &&!['insufficient_quota','billing_hard_limit_reached','invalid_api_key'].includes(value.detail?.code);
  }
  function mount(host,{username,request,requestAudio,operationId=()=>crypto.randomUUID()}){
    let diagnostic=null,delivery=null,busy=false,serial=0,recordings=null,audioUrl=null,audioObserver=null,mediaRequest=null;
    const operations=new Map(),deliveryOperations=new Map();
    host.innerHTML='<h4>Speaking mock results</h4><p>Choose a saved attempt to inspect scoring or load its recordings.</p><button type="button" class="btn-sm" data-mock-list>Find saved Speaking mocks</button><div data-mock-attempts></div><label>Speaking mock attempt ID<input data-mock-attempt autocomplete="off" placeholder="Attempt ID from the alert email"></label><button type="button" class="btn-sm" data-mock-inspect>Inspect scoring</button><p role="status" aria-live="polite" data-mock-notice></p>'
      +(requestAudio?'<section data-mock-media><h5>Saved recordings</h5><div data-mock-media-content></div><p role="status" aria-live="polite" data-mock-media-notice></p></section>':'')+'<div data-mock-diagnostics></div>';
    const input=host.querySelector('[data-mock-attempt]'),notice=host.querySelector('[data-mock-notice]'),details=host.querySelector('[data-mock-diagnostics]');
    const media=host.querySelector('[data-mock-media]');
    const mediaContent=media?.querySelector('[data-mock-media-content]'),mediaNotice=media?.querySelector('[data-mock-media-notice]');
    const attempt=()=>{
      const id=input.value.trim().toLowerCase();
      return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)?{owner:username,attemptId:id}:null;
    };
    const current=(ticket,id)=>host.isConnected&&ticket===serial&&attempt()?.attemptId===id;
    const attemptPath=id=>'/api/admin/speaking-mocks/'+encodeURIComponent(username)+'/'+encodeURIComponent(id);
    const path=id=>attemptPath(id)+'/scoring';
    function releaseAudio(){
      audioObserver?.disconnect();audioObserver=null;
      if(audioUrl){URL.revokeObjectURL(audioUrl);audioUrl=null;}
    }
    function lockMedia(){
      mediaContent?.querySelectorAll('button, select').forEach(control=>{control.disabled=!attempt()||mediaRequest?.ticket===serial;});
    }
    function paintRecordings(){
      if(!mediaContent)return;
      releaseAudio();
      mediaContent.innerHTML='<button type="button" class="btn-sm" data-mock-recordings>'+(recordings?'Refresh recordings':'Load recordings')+'</button>'+(recordings?.recordings.length
        ?'<label>Recording<select data-mock-audio-index>'+recordings.recordings.map(row=>'<option value="'+esc(row.index)+'">Question '+esc(row.number)+' · '+esc(String(row.type).toUpperCase())+'</option>').join('')+'</select></label><button type="button" class="btn-sm" data-mock-audio>Load audio</button><div data-mock-audio-player></div>'
        :recordings?'<p>No saved response recordings.</p>':'');
      lockMedia();
    }
    const disabledByLock=new Set();
    function lock(value){
      busy=value;input.disabled=value;
      if(value){
        host.querySelectorAll('button:not(:disabled), [data-mock-select]:not(:disabled), input[type=checkbox]:not(:disabled)').forEach(control=>{if(media?.contains(control))return;control.disabled=true;disabledByLock.add(control);});
      }else{
        for(const button of disabledByLock)button.disabled=false;
        disabledByLock.clear();
      }
    }
    function paint(){
      const d=diagnostic;
      const reviewPanel=azureReview?azureReview.render(d||attempt(),delivery):'';
      if(!d){details.innerHTML=reviewPanel;return;}
      const numbers=new Map((d.questions||[]).map(row=>[row.index,row.number]));
      const quotaJobs=d.jobs?.some(job=>quotaRejected('content',job.stages?.content)&&canRepair(job,'content',job.stages.content,{quotaRestored:true}));
      const showQuotaRetry=quotaJobs&&!d.recoveryNotice&&!d.review?.started;
      details.innerHTML=reviewPanel+'<p><strong>'+esc(d.accountedFor)+'/'+esc(d.total)+' questions accounted for · '+esc(d.status)+'</strong></p>'
        +(d.recoveryNotice?'<p role="status">'+esc(d.recoveryNotice)+'</p>':'')+questionScoring(d.questions)
        +(showQuotaRetry?'<p><label><input type="checkbox" data-mock-quota-confirm> I confirmed the scoring account can accept requests again.</label></p>':'')
        +(d.jobs||[]).filter(j=>j.status!=='ready'||Object.values(j.stages||{}).some(stage=>stage.status==='needs_attention')).map(job=>'<section><h5>Question '+esc(numbers.get(job.index)??job.index)+' · '+esc(job.status)+'</h5>'+ (job.status==='needs_attention'?'<p>'+(job.recoveryScheduled?'Background recovery scheduled.':'Staff review needed.')+'</p>':'')+(job.outcome?'<p>'+esc(job.outcome)+'</p>':'')+Object.entries(job.stages||{}).map(([name,s])=>'<p>'+esc(name)+': '+esc(s.status)+(s.code?' · '+esc(s.code):'')+(s.detail?' · '+esc(JSON.stringify(s.detail)):'')+(!d.recoveryNotice&&canRepair(job,name,s,{quotaRestored:showQuotaRetry})?' <button type="button" class="btn-sm" data-mock-job="'+esc(job.id)+'" data-mock-stage="'+esc(name)+'">'+(quotaRejected(name,s)?'Retry Content after quota recovery':'Retry missing '+esc(name))+'</button>':'')+'</p>').join('')+'</section>').join('');
      if(d.deadlineRelease?.eligible&&!d.review?.started&&!d.deadlineScore?.eligible)details.innerHTML+='<h5>Final unreached question</h5><p>Question '+esc(d.deadlineRelease.number)+' was not reached before the overall timer expired. All other 26 assessments are confirmed.</p><label>Exclusion note<textarea data-mock-deadline-note rows="3">This question was not reached before the overall timer expired. Excluded at instructor request; saved recordings and completed marks are retained.</textarea></label><label><input type="checkbox" data-mock-deadline-confirm> I confirm the instructor requested exclusion of Question '+esc(d.deadlineRelease.number)+'.</label><button type="button" class="btn-sm" data-mock-deadline-release>Exclude Question '+esc(d.deadlineRelease.number)+' and release report</button>';
      if(d.deadlineScore?.eligible){const p=d.deadlineScore;details.innerHTML+='<section data-deadline-score><h5>Publish timed-out attempt</h5><p>'+esc(p.assessedCount)+' assessed answers retained. Questions '+p.questions.map(q=>esc(q.number)).join(', ')+' were not reached before time expired and will count as zero. All 27 questions stay in the overall score.</p><label>Report note<textarea data-mock-zero-note rows="3">Questions not reached before the overall timer expired count as unattempted answers with zero credit. Original recordings and confirmed assessments are retained.</textarea></label><label><input type="checkbox" data-mock-zero-confirm> I confirm that the listed timed-out, unattempted questions count as zero.</label><button type="button" class="btn-sm" data-mock-zero-publish>Count unattempted questions as zero and publish</button></section>';}
      else if(resultReview)details.innerHTML+=resultReview.render(d);
    }
    async function inspect(){
      if(busy)return;
      const selected=attempt();if(!selected){notice.textContent='Enter the exact attempt ID from the alert.';return;}
      const id=selected.attemptId,ticket=serial;lockMedia();lock(true);notice.textContent='Loading saved scoring diagnostics…';
      try{const value=await request(path(id));if(!current(ticket,id))return;if(value.owner!==username||value.attemptId!==id)throw Error('The returned account or attempt does not match.');diagnostic=value;paint();notice.textContent=value.ready?'The complete report is ready.':'Saved diagnostics loaded.';}
      catch(e){if(current(ticket,id)){diagnostic=null;paint();notice.textContent=e.message;}}
      finally{if(current(ticket,id))lock(false);}
    }
    host.querySelector('[data-mock-list]').onclick=async()=>{if(busy)return;lock(true);notice.textContent='Finding saved Speaking mocks…';try{
      const value=await request('/api/admin/speaking-mocks/'+encodeURIComponent(username)+'/attempts');if(value.owner!==username)throw Error('The account does not match.');
      const list=host.querySelector('[data-mock-attempts]');list.innerHTML=value.attempts.length?'<label>Saved Speaking mock<select data-mock-select><option value="">Choose an attempt</option>'+value.attempts.sort((a,b)=>(b.submittedAt||0)-(a.submittedAt||0)).map(a=>'<option value="'+esc(a.id)+'">'+esc(a.paperId)+' · '+esc(a.submittedAt?new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Brisbane',dateStyle:'medium',timeStyle:'short'}).format(new Date(a.submittedAt)):a.id)+' · '+esc(a.id)+'</option>').join('')+'</select></label>':'<p>No submitted Speaking mocks found.</p>';
      const select=list.querySelector('select');if(select)select.onchange=()=>{input.value=select.value;input.oninput();};notice.textContent='Choose the exact saved attempt, then inspect it.';
    }catch(error){notice.textContent=error.message;}finally{lock(false);}};
    input.oninput=()=>{serial++;diagnostic=null;delivery=null;recordings=null;mediaRequest=null;lock(false);paint();paintRecordings();notice.textContent='';if(mediaNotice)mediaNotice.textContent='';};
    host.querySelector('[data-mock-inspect]').onclick=inspect;
    if(media)media.onclick=async event=>{
      if(mediaRequest||!event.target.closest('[data-mock-recordings],[data-mock-audio]'))return;
      const selected=attempt();if(!selected)return;
      const list=event.target.closest('[data-mock-recordings]'),id=selected.attemptId,base=attemptPath(id)+'/recordings';
      const pending={ticket:serial};mediaRequest=pending;
      lockMedia();mediaNotice.textContent=list?'Loading saved recordings…':'Loading original audio…';
      try{
        if(list){
          const value=await request(base);
          if(!current(pending.ticket,id))return;
          if(value.owner!==username||value.attemptId!==id||!Array.isArray(value.recordings))throw Error('The recording list does not match this attempt.');
          recordings=value;paintRecordings();
        }else{
          const index=mediaContent.querySelector('[data-mock-audio-index]').value;
          if(!recordings?.recordings.some(row=>String(row.index)===index))throw Error('Select a saved recording.');
          const blob=await requestAudio(base+'/'+encodeURIComponent(index));
          if(!current(pending.ticket,id))return;
          releaseAudio();
          const audio=host.ownerDocument.createElement('audio'),url=URL.createObjectURL(blob);
          audio.controls=true;audio.preload='metadata';audioUrl=url;audio.src=url;
          mediaContent.querySelector('[data-mock-audio-player]').replaceChildren(audio);
          if(typeof MutationObserver==='function'){
            audioObserver=new MutationObserver(()=>{if(!audio.isConnected&&audioUrl===url)releaseAudio();});
            audioObserver.observe(host.ownerDocument.body,{childList:true,subtree:true});
          }
        }
        mediaNotice.textContent=list?'Saved recordings loaded.':'Original audio is ready to play.';
      }catch(error){if(current(pending.ticket,id))mediaNotice.textContent=error.message;}
      finally{if(mediaRequest===pending){mediaRequest=null;lockMedia();}}
    };
    details.onclick=async event=>{
      if(busy)return;
      const selected=attempt(),ticket=serial;
      if(azureReview&&selected&&await azureReview.act(event,{host:details,diagnostic:diagnostic||selected,delivery,operations:deliveryOperations,operationId,
        request:(suffix,body)=>request(path(selected.attemptId)+'/delivery'+suffix,body),
        commit:async(value,published)=>{if(!current(ticket,value.attemptId))return;delivery=value;if(published){try{const updated=await request(path(value.attemptId));if(current(ticket,value.attemptId)&&updated.owner===username&&updated.attemptId===value.attemptId)diagnostic=updated;}catch{if(current(ticket,value.attemptId))diagnostic=null;}}if(current(ticket,value.attemptId))paint();},
        lock:value=>{if(current(ticket,selected.attemptId))lock(value);},notice:value=>{if(current(ticket,selected.attemptId))notice.textContent=value;}}))return;
      if(event.target.closest('[data-mock-zero-publish]')){
        if(!diagnostic?.deadlineScore?.eligible)return;
        const before=diagnostic,plan=before.deadlineScore,note=details.querySelector('[data-mock-zero-note]').value.trim();
        if(!details.querySelector('[data-mock-zero-confirm]').checked||note.length<10){notice.textContent='Confirm zero credit for the listed timed-out questions and add a report note.';return;}
        const key=JSON.stringify({mode:'score-deadline',id:before.attemptId,evidence:plan.evidenceHash,note});if(!operations.has(key))operations.set(key,'staff:'+operationId());
        lock(true);notice.textContent='Publishing the timed-out attempt with unattempted questions counted as zero…';
        try{const value=await request(path(before.attemptId)+'/retry',{mode:'score-deadline',operation:operations.get(key),evidenceHash:plan.evidenceHash,note,confirmDeadlineZeros:true});
          if(value.owner!==username||value.attemptId!==before.attemptId||value.inputsHash!==before.inputsHash||value.confirmedHash!==before.confirmedHash||!value.ready||!value.deadlineScore?.published)throw Error('The retained report needs verification. Inspect the exact attempt again.');
          diagnostic=value;paint();notice.textContent='Results published. '+plan.zeroCount+' timed-out, unattempted questions count as zero; original answers and confirmed marks are unchanged.';
        }catch(error){notice.textContent=error.message;}finally{lock(false);}return;
      }
      if(resultReview&&await resultReview.act(event,{host,diagnostic,operations,operationId,request:async body=>request(path(diagnostic.attemptId)+(body?'/retry':''),body?{...body,mode:'instructor-review'}:undefined),commit:value=>{diagnostic=value;paint();},lock,notice:value=>{notice.textContent=value;}}))return;
      if(event.target.closest('[data-mock-deadline-release]')){
        if(busy||!diagnostic?.deadlineRelease?.eligible)return;
        const before=diagnostic,release=before.deadlineRelease,note=details.querySelector('[data-mock-deadline-note]').value.trim();
        if(!details.querySelector('[data-mock-deadline-confirm]').checked||note.length<10){notice.textContent='Confirm the instructor-requested exclusion and add a note.';return;}
        const key=JSON.stringify({id:before.attemptId,evidence:release.evidenceHash,note});if(!operations.has(key))operations.set(key,'staff:'+operationId());
        lock(true);notice.textContent='Releasing the saved report…';
        try{const value=await request(path(before.attemptId)+'/retry',{mode:'release-deadline',questionId:release.questionId,evidenceHash:release.evidenceHash,operation:operations.get(key),note,confirmInstructorExclusion:true});
          if(value.owner!==username||value.attemptId!==before.attemptId||value.inputsHash!==before.inputsHash||value.confirmedHash!==before.confirmedHash)throw Error('Retained evidence needs verification. Inspect the attempt again.');
          diagnostic=value;paint();notice.textContent=value.ready?'Report ready. 26 assessed and 1 excluded; saved recordings and completed marks are unchanged.':'Release saved. Inspect scoring to check publication.';
        }catch(e){notice.textContent=e.message;}finally{lock(false);}return;
      }
      const button=event.target.closest('[data-mock-job]');if(!button||button.disabled||busy||!diagnostic)return;
      const id=diagnostic.attemptId,job=diagnostic.jobs.find(j=>j.id===button.dataset.mockJob),name=button.dataset.mockStage;
      if(!job||diagnostic.recoveryNotice)return;
      const stage=job.stages?.[name]||{};
      const quotaRestored=!diagnostic.review?.started&&details.querySelector('[data-mock-quota-confirm]')?.checked===true;
      if(!canRepair(job,name,stage,{quotaRestored})){
        if(quotaRejected(name,stage))notice.textContent='Confirm that the scoring account can accept requests before retrying.';
        return;
      }
      const key=id+':'+job.id+':'+name+':'+job.updatedAt;
      if(!operations.has(key))operations.set(key,'staff:'+operationId());
      lock(true);notice.textContent='Queuing only the missing '+name+' assessment…';
      try{await request(path(id)+'/retry',{jobId:job.id,stage:name,operation:operations.get(key),acknowledgeUncertain:false,...(name==='azure'&&job.nativeRecoveryEligible?{mode:'native-azure-recovery-v1'}:{})});diagnostic=null;paint();notice.textContent='Recovery queued. Completed assessments are retained. Select Inspect scoring to check progress.';}
      catch(e){notice.textContent=e.message;}
      finally{lock(false);}
    };
    paintRecordings();
    return {inspect};
  }
  return {mount,canRepair};
});
