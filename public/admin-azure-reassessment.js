(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AdminAzureReassessment=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const index=value=>value?.practiceIndex??(value?.practiceIndexRange?value.practiceIndexRange.low+'–'+value.practiceIndexRange.high:'pending');
  const mark=value=>value==null?'Not assessed':value+'/5';
  const selectedCurrentPolicy=new WeakSet();
  const currentPolicyQuestions=delivery=>delivery?.engine==='full'?(delivery.currentPolicyQuestions||[]):[];
  const usesCurrentPolicy=delivery=>currentPolicyQuestions(delivery).length>0&&selectedCurrentPolicy.has(delivery);
  function render(diagnostic,delivery){
    if(!diagnostic)return '';
    if(!delivery)return '<section><h5>Speaking reassessment</h5><button type="button" class="btn-sm" data-delivery-load>Load saved recordings for reassessment</button></section>';
    const currentPolicy=usesCurrentPolicy(delivery),questions=currentPolicy?currentPolicyQuestions(delivery):delivery.questions;
    const ops=Object.entries(delivery.operations||{}),busy=ops.some(([,op])=>op.batch&&['queued','running','paused'].includes(op.status)),review=ops.some(([,op])=>['review','partial'].includes(op.status)&&op.evidenceHash===delivery.evidenceHash),available=questions.filter(q=>!q.blocked),canSend=!busy&&!review&&available.length>0;
    const proposalPending=ops.some(([,op])=>op.status==='review'||op.status==='partial'&&op.evidenceHash===delivery.evidenceHash&&op.items.some(item=>item.status==='complete'));
    const canRetry=delivery.engine==='speaking'&&!delivery.restriction&&!busy&&!proposalPending&&delivery.retryableCount>0;
    const button=(text,attribute,disabled=false)=>'<button type="button" class="btn-sm" '+attribute+(disabled?' style="opacity:.55;cursor:not-allowed" disabled':'')+'>'+text+'</button>';
    const policyButton=(label,policy,active)=>'<button type="button" class="btn-sm'+(active?' btn-accent':'')+'" data-delivery-policy="'+policy+'" aria-pressed="'+active+'">'+label+'</button>';
    const policySelector=currentPolicyQuestions(delivery).length?'<div role="group" aria-label="Scoring policy" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><strong>Scoring policy</strong>'+
      policyButton('Saved scoring policy','saved',!currentPolicy)+policyButton('Current scoring policy','current',currentPolicy)+'</div>':'';
    const current=delivery.currentRules;
    const currentSection=current?'<section data-current-scoring><h5>Reassess using current scoring rules</h5>'+(current.restriction?'<p role="status">'+esc(current.restriction)+'</p>':
      '<p>'+esc(current.availableCount)+' saved recordings to assess · '+esc(current.skippedCount)+' saved skips · '+esc(current.unavailableCount)+' unavailable</p><p>Uses the same Content and Azure scoring as a new Speaking Mock. Review every result before publishing.</p>'
      +'<label><input type="checkbox" data-delivery-confirm-current> I confirm a fresh assessment of this submitted mock.</label>'
      +button('Reassess whole mock using current rules','data-delivery-send-current',busy||review||!current.availableCount))+'</section>':'';
    return '<section data-azure-panel><h5>'+(delivery.fullFresh||policySelector?'Speaking reassessment':delivery.contextual?'Missing speaking marks':'Azure delivery reassessment')+'</h5><p><strong>Account '+esc(delivery.owner)+' · '+esc(delivery.paperId)+' v'+esc(delivery.paperVersion)+'</strong><br>Attempt '+esc(delivery.attemptId)+'</p>'+policySelector+(currentPolicy?'<p>Choose saved recordings for a fresh assessment with the current Full Mock Speaking policy. Review the reassessed marks before publishing.</p>':delivery.fullFresh?'<p>Send any selectable saved speaking recording, individually or together. Fully assessed and excluded answers can receive a fresh assessment using the saved scoring policy; missing marks can also be recovered. Original scores remain until replacement marks are verified and published.</p>':delivery.currentPolicy?'<p>Select all saved recordings or individual responses to run a fresh assessment using the saved mock’s scoring policy. Review confirmed replacement marks before applying them. Final results still require all responses to be assessed.</p>':delivery.contextual?'<p>Recover missing Pronunciation or Fluency from the saved recordings using this attempt’s scoring policy. Confirmed marks are retained.</p>':'<p>Select several recordings or send all available speaking recordings from this saved mock. Speaking Mocks reuse original saved Azure raw scores when available, so the revised bands do not change the underlying measurement. Other selected recordings need a new paid Azure assessment and may receive different raw scores. Confirmed replacements publish automatically; previously assessed content and unselected answers stay unchanged.</p>')
      +(delivery.recordingInventory?'<p><strong>'+delivery.recordingInventory.length+' saved speaking recordings</strong> · '+available.length+' selectable for reassessment.</p>'+(delivery.restriction?'<p role="alert">'+esc(delivery.restriction)+'</p>':'')+'<details'+(delivery.restriction?' open':'')+'><summary>All saved recordings</summary>'+delivery.recordingInventory.map(q=>'<p>Q'+esc(q.number)+' · '+esc(q.type.toUpperCase())+' · '+esc(q.assessmentStatus)+(q.selectable?' · Selectable':' · Not currently selectable')+'</p>').join('')+'</details>':'')
       +(!currentPolicy&&!delivery.restriction&&!delivery.currentPolicy&&!delivery.fullFresh?'<p>Earlier recordings are supported. Sending from a pending attempt publishes its available confirmed marks; unavailable questions are identified and omitted from the calculation.</p>':'')
      +(!currentPolicy&&!delivery.contextual&&delivery.provider?.ready===false?'<p role="alert">'+esc(delivery.provider.message)+' Newly available recordings can still receive content assessment.</p>':'')
      +(busy?'<p role="status">Reassessment is running in the background. Refresh status to see saved progress; reloading the page does not resend completed recordings.</p>':'')
      +(review?'<p role="status">Review the saved reassessment before starting another batch.</p>':'')
      +currentSection
      +'<p>'+available.length+' available recordings · '+(questions.length-available.length)+' unavailable or already in a saved reassessment. '+(currentPolicy?'ASQ receives a Content mark.':delivery.fullFresh?'ASQ is assessed for content only. Other questions use their saved scoring policy.':(delivery.engine==='speaking'?'Gated answers':'ASQ and gated answers')+' have no replaceable delivery marks.')+'</p>'
      +((currentPolicy||delivery.fullFresh)&&available.some(q=>q.fresh)?'<label style="display:flex;gap:8px;align-items:flex-start;text-transform:none"><input type="checkbox" style="width:auto;margin:2px 0" data-delivery-confirm-fresh> I authorize a fresh paid assessment for the selected recordings, including a new request if a previous scoring outcome was unconfirmed. I will review the results before publishing.</label>':'')
      +button('Select all available','data-delivery-select-all',!canSend)+button('Clear selection','data-delivery-select-none',!canSend)
      +questions.map(q=>'<div style="padding:8px 0"><label style="display:flex;gap:8px;align-items:flex-start;text-transform:none"><input type="checkbox" style="width:auto;margin:2px 0" data-delivery-question value="'+esc(q.id)+'"'+(!canSend||q.blocked?' disabled':'')+'> <span>Q'+esc(q.number)+' · '+esc(q.type.toUpperCase())+(q.type==='asq'?' · Content '+esc(q.previous.content??'Not assessed'):' · Pronunciation '+esc(mark(q.previous.pronunciation))+' · Fluency '+esc(mark(q.previous.fluency)))+(q.fresh?' · Fresh assessment':q.missing?' · Missing-mark recovery':'')+(q.savedRawAvailable?' · Saved raw scores, no new Azure call':'')+(q.blocked?' · Already in a saved reassessment; see its status below.':'')+'</span></label>'+button('Send this recording','data-delivery-send="'+esc(q.id)+'"',!canSend||q.blocked)+'</div>').join('')
      +button('Send selected recordings','data-delivery-send-selected',!canSend)+(current?'':button('Send whole mock for reassessment','data-delivery-send-all',!canSend))
      +(canRetry?button('Retry unavailable recordings','data-delivery-retry-unconfirmed',false):'')
      +ops.map(([id,op])=>{
        const items=op.batch?op.items:[{...op,status:op.result?'complete':op.status}],completed=items.filter(item=>item.status==='complete'),skipped=items.filter(item=>item.status==='skipped'),failed=items.filter(item=>['failed','confirmation-pending'].includes(item.status)),previewCurrent=['review','partial'].includes(op.status)&&op.evidenceHash===delivery.evidenceHash,ready=previewCurrent&&op.proposalReady!==false;
        return '<section style="padding:12px 0"><h5>'+(op.currentRules||op.policy==='current'?'Current scoring reassessment':op.batch?'Batch reassessment':'Earlier recording request')+' · '+esc(op.status)+'</h5><p>'+(completed.length+skipped.length)+'/'+items.length+' confirmed'+(failed.length?' · '+failed.length+' unavailable; original marks retained':'')+'</p>'
          +(op.policy==='current'&&completed.length?'<p>Original marks → reassessed marks</p>':'')
          +items.map(item=>'<p>Q'+esc(item.number??item.questionId)+' · '+esc(item.status)+(item.result?(item.freshResult||item.result.content||item.proposed?.content?' · Content '+esc((item.previousScores||item.previous?.result?.scores||{}).content??'Not assessed')+' → '+esc(item.freshResult?.scores.content??item.result.content?.score??item.proposed?.content?.total):'')+(item.type==='asq'?'':' · Pronunciation '+esc(mark((item.previousScores||item.previous?.result?.scores||{}).pronunciation))+' → '+esc(mark(item.result.pronunciation.score))+' · Fluency '+esc(mark((item.previousScores||item.previous?.result?.scores||{}).fluency))+' → '+esc(mark(item.result.fluency.score))):'')+(item.message?'<br>'+esc(item.message):'')+(item.confirmedProposal&&['failed','confirmation-pending'].includes(item.status)?'<br>Saved proposal (unpublished) · Content '+esc(item.confirmedProposal.content??'Unavailable')+' · Pronunciation '+esc(mark(item.confirmedProposal.pronunciation))+' · Fluency '+esc(mark(item.confirmedProposal.fluency)):'')+(item.stageEvidence&&['failed','confirmation-pending'].includes(item.status)?Object.entries(item.stageEvidence).map(([stage,evidence])=>'<br>'+esc(stage)+': '+esc(evidence.status)+(evidence.failure?' · '+esc(evidence.failure):'')+(evidence.code?' · '+esc(evidence.code):'')).join(''):'')+'</p>').join('')
          +(op.message?'<p role="status">'+esc(op.message)+'</p>':'')
          +(op.proposedProfiles?'<p>Report indices: '+Object.entries(op.proposedProfiles).map(([name,value])=>esc(name)+' '+esc(index(delivery.profiles[name]))+' → '+esc(index(value))).join(' · ')+'</p>':'')
          +(previewCurrent&&op.proposalReady===false?'<p role="alert">'+esc(op.proposalError||'The proposed report is incomplete. Publication is unavailable until its saved assessments can be verified; original marks are retained.')+'</p>':'')
          +(previewCurrent&&op.proposalReady===false&&op.proposalIssues?.length?'<p>Questions needing review: '+op.proposalIssues.map(item=>'Q'+esc(item.number)+' · '+esc(item.type.toUpperCase())).join(', ')+'</p>':'')
          +(ready&&completed.length?'<label style="display:flex;gap:8px;text-transform:none"><input type="checkbox" style="width:auto" data-delivery-confirm="'+esc(id)+'"> Replace verified '+(op.currentRules||completed.some(item=>item.freshResult)?'speaking':'delivery')+' marks for '+completed.length+' confirmed recording(s) and recalculate the report.'+(failed.length?' Keep the original marks for '+failed.length+' unavailable recording(s).':'')+'</label>'+button('Publish replacement scores','data-delivery-publish="'+esc(id)+'"'):'')
          +(['review','partial','stale'].includes(op.status)?button('Discard proposed replacement','data-delivery-discard="'+esc(id)+'"'):'')+'</section>';
      }).join('')+button('Refresh reassessment status','data-delivery-load')+'</section>';
  }
  async function act(event,{host,diagnostic,delivery,request,commit,lock,notice,operations,operationId=()=>crypto.randomUUID(),pause=()=>new Promise(resolve=>setTimeout(resolve,2000))}){
    const target=event.target,load=target.closest('[data-delivery-load]'),single=target.closest('[data-delivery-send]'),selected=target.closest('[data-delivery-send-selected]'),all=target.closest('[data-delivery-send-all]'),currentRules=target.closest('[data-delivery-send-current]'),retry=target.closest('[data-delivery-retry-unconfirmed]'),publish=target.closest('[data-delivery-publish]'),discard=target.closest('[data-delivery-discard]'),selectAll=target.closest('[data-delivery-select-all]'),clear=target.closest('[data-delivery-select-none]');
    const choice=target.closest('[data-delivery-policy]'),currentPolicy=usesCurrentPolicy(delivery);
    if(choice){
      const useCurrent=choice.dataset.deliveryPolicy==='current';
      if(!currentPolicyQuestions(delivery).length||useCurrent===currentPolicy)return true;
      if(useCurrent)selectedCurrentPolicy.add(delivery);
      else selectedCurrentPolicy.delete(delivery);
      await commit(delivery,false);
      host.querySelector('[data-delivery-policy][aria-pressed="true"]')?.focus();
      return true;
    }
    if(selectAll||clear){host.querySelectorAll('[data-delivery-question]').forEach(input=>{if(!input.disabled)input.checked=!!selectAll;});notice(selectAll?'All available recordings selected. Click Send selected recordings.':'Recording selection cleared.');return true;}
    if(!load&&!single&&!selected&&!all&&!currentRules&&!retry&&!publish&&!discard)return false;
    if(!diagnostic){notice('Inspect the exact saved mock before sending its recordings.');return true;}
    const check=value=>{if(!host.isConnected)throw Error('Review panel closed. Reopen the attempt to see its saved status.');if(value.owner!==diagnostic.owner||value.attemptId!==diagnostic.attemptId)throw Error('The returned account or attempt does not match.');return value;};
    const sending=single||selected||all||currentRules||retry;let body,suffix='';
    if(currentRules){
      if(!host.querySelector('[data-delivery-confirm-current]')?.checked){notice('Confirm fresh assessment of the saved mock first.');return true;}
      const key=delivery.evidenceHash+':current-rules';
      if(!operations.has(key))operations.set(key,'delivery:'+operationId());
      body={operation:operations.get(key),evidenceHash:delivery.evidenceHash,all:true,currentRules:true,confirmFresh:true};suffix='/send';
    }else if(sending){
      if(!delivery){notice('Load saved recordings first.');return true;}
      const questions=currentPolicy?currentPolicyQuestions(delivery):delivery.questions;
      const questionIds=retry?[]:single?[single.dataset.deliverySend]:all?questions.filter(q=>!q.blocked).map(q=>q.id):[...host.querySelectorAll('[data-delivery-question]')].filter(input=>input.checked&&!input.disabled).map(input=>input.value);
      if(!retry&&!questionIds.length){notice('Select at least one available recording to send.');return true;}
      if(currentPolicy&&questionIds.some(id=>!questions.some(q=>q.id===id&&!q.blocked))){notice('Select available recordings for the current scoring policy.');return true;}
      const fresh=currentPolicy||delivery.fullFresh&&questions.some(q=>q.fresh&&questionIds.includes(q.id));
      if(fresh&&!host.querySelector('[data-delivery-confirm-fresh]')?.checked){notice('Confirm the fresh paid assessment of the selected recordings first.');return true;}
      const retryBatch=retry?Object.entries(delivery.operations).filter(([,op])=>op.retryUnconfirmed).sort(([,a],[,b])=>b.at-a.at)[0]?.[0]:null;
      const key=JSON.stringify([delivery.attemptId,delivery.evidenceHash,currentPolicy?'current':'saved',retry?'retry-unconfirmed':'selected',[...questionIds].sort(),retryBatch]);
      if(!operations.has(key))operations.set(key,'delivery:'+operationId());
      body={operation:operations.get(key),questionIds,evidenceHash:delivery.evidenceHash,autoPublish:!delivery.currentPolicy&&!fresh,...(fresh?{confirmFresh:true}:{}),...(currentPolicy?{policy:'current'}:{}),...(retry?{retryUnconfirmed:true}:{})};suffix='/send';
    }
    if(publish){const op=delivery.operations[publish.dataset.deliveryPublish],confirmation=[...host.querySelectorAll('[data-delivery-confirm]')].find(input=>input.dataset.deliveryConfirm===publish.dataset.deliveryPublish);if(!confirmation?.checked){notice('Confirm replacement of the published marks first.');return true;}body={operation:publish.dataset.deliveryPublish,confirmPublish:true,...(op.status==='partial'?{confirmPartial:true}:{})};suffix='/publish';}
    if(discard){body={operation:discard.dataset.deliveryDiscard};suffix='/discard';}
    const reconcile=value=>{
      if(currentPolicy)selectedCurrentPolicy.add(value);
      for(const [key,id] of operations)if(['published','discarded','stale'].includes(value.operations?.[id]?.status))operations.delete(key);
      return value;
    };
    lock(true);notice(sending?'Queueing the selected original recordings for reassessment…':publish?'Publishing the reviewed replacement scores…':'Loading reassessment status…');
    try{
      let current=reconcile(check(await request(suffix,body)));
      if(discard)for(const [key,value] of operations)if(value===body.operation)operations.delete(key);
      await commit(current,!!publish);lock(true);
      const active=op=>op.batch&&(['queued','running'].includes(op.status)||op.autoPublish&&!op.autoPublishError&&['review','partial'].includes(op.status)&&op.items.some(item=>item.status==='complete'));
      for(let poll=0;poll<900&&host.isConnected&&Object.values(current.operations||{}).some(active);poll++){
        const running=Object.values(current.operations).find(active);notice('Reassessment: '+running.items.filter(item=>item.status==='complete').length+'/'+running.items.length+' confirmed. Progress is saved; you may reopen this attempt later.');
        await pause();if(!host.isConnected)return true;current=reconcile(check(await request('',undefined)));await commit(current,false);lock(true);
      }
      const unfinished=Object.values(current.operations||{}).some(active),published=sending&&current.operations?.[body.operation]?.status==='published';
      if(published)await commit(current,true);
      notice(publish||published?(current.currentPolicy?'Confirmed replacement marks applied. Final results remain pending if any required assessment is missing.':'Replacement scores published. The report was recalculated and the student can see what changed.'):discard?'Proposed replacement discarded. Published scores are unchanged.':unfinished?'The saved reassessment is still running. Reopen this attempt or refresh status to continue watching.':'Reassessment status loaded. Review the status below. Any unavailable recordings keep their original marks.');
    }catch(error){if(host.isConnected)notice(error.message+' Refresh reassessment status to check saved work before sending again.');}
    finally{if(host.isConnected)lock(false);}
    return true;
  }
  return {render,act};
});
