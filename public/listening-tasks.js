(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.ListeningTasks=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const types=['lmcma','lfi','hcs','lmcsa','smw','hiw'];
  const isObjective=q=>types.includes(q?.type);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function parse(text){try{const a=JSON.parse(text);return Array.isArray(a)?a:[];}catch(_){return [];}}
  function render(q,text){
    const a=parse(text);
    if(q.type==='lfi')return '<div class="listening-transcript">'+esc(q.passage).replace(/\[\[(\d+)\]\]/g,(_,n)=>'<label class="listening-blank"><span class="listening-blank-number">'+n+'</span><input type="text" data-listening-blank="'+(n-1)+'" value="'+esc(a[n-1]||'')+'" aria-label="Blank '+n+'" spellcheck="false" autocorrect="off" autocomplete="off"></label>')+'</div>';
    if(q.type==='hiw')return '<div class="listening-transcript" aria-label="Transcript: select incorrect words">'+String(q.passage||'').split(/\s+/).map((word,i)=>'<button type="button" class="listening-word" data-listening-word="'+i+'" aria-pressed="'+a.includes(i)+'">'+esc(word)+'</button>').join(' ')+'</div>';
    return '<fieldset class="listening-choices"><legend>'+esc(q.type==='lmcma'?'Select all correct answers. Incorrect selections lose marks.':'Select one answer.')+'</legend>'+(q.choices||[]).map((choice,i)=>'<label><input type="'+(q.type==='lmcma'?'checkbox':'radio')+'" name="listening-choice" data-listening-choice="'+i+'" '+(a.includes(i)?'checked':'')+'><span>'+esc(choice)+'</span></label>').join('')+'</fieldset>';
  }
  function bind(host,q,editor,onInput,canEdit){
    const save=a=>{if(!canEdit())return;editor.value=JSON.stringify(a);onInput();};
    host.querySelectorAll('[data-listening-choice]').forEach(input=>input.addEventListener('change',()=>{
      const i=Number(input.dataset.listeningChoice), a=parse(editor.value).filter(x=>x!==i);
      if(input.checked)a.push(i);
      save(q.type==='lmcma'?a.sort((x,y)=>x-y):input.checked?[i]:[]);
    }));
    host.querySelectorAll('[data-listening-blank]').forEach(input=>input.addEventListener('input',()=>{
      const a=parse(editor.value);a[Number(input.dataset.listeningBlank)]=input.value;save(a);
    }));
    host.querySelectorAll('[data-listening-word]').forEach((button,wordIndex,buttons)=>button.addEventListener('click',()=>{
      if(!canEdit())return;
      const i=Number(button.dataset.listeningWord), a=parse(editor.value), selected=!a.includes(i);
      button.setAttribute('aria-pressed',String(selected));save(selected?[...a,i].sort((x,y)=>x-y):a.filter(x=>x!==i));
    }));
    const words=[...host.querySelectorAll('[data-listening-word]')];
    words.forEach((button,i)=>{
      button.setAttribute('tabindex',i===0?'0':'-1');
      button.addEventListener('keydown',event=>{
        if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
        event.preventDefault();
        const next=event.key==='Home'?0:event.key==='End'?words.length-1:Math.max(0,Math.min(words.length-1,i+(event.key==='ArrowRight'?1:-1)));
        words.forEach(word=>word.setAttribute('tabindex','-1'));words[next].setAttribute('tabindex','0');words[next].focus();
      });
    });
  }
  function response(q,text){
    const a=parse(text);
    if(!a.length)return 'No answer submitted.';
    if(q.type==='lfi')return a.map((value,i)=>'Blank '+(i+1)+': '+(value||'—')).join('\n');
    return a.map(i=>q.type==='hiw'?String(q.passage).split(/\s+/)[i]:q.choices?.[i]).filter(Boolean).join('\n')||'No answer submitted.';
  }
  function correct(q){return q.type==='lfi'?q.answers.map((word,i)=>'Blank '+(i+1)+': '+word).join('\n'):response(q,JSON.stringify(q.answers||[q.answer]));}
  function setEditable(host,enabled){host.querySelectorAll?.('[data-listening-choice],[data-listening-blank],[data-listening-word]').forEach(input=>{input.disabled=!enabled;});}
  function replayCue(words,i) {
    if(i<0 || !words[i])return '';
    return '<p>Listen again for “'+esc(words.slice(Math.max(0,i-3),i+4).join(' '))+'”.</p>';
  }
  function blankReview(q,selected) {
    const passage=String(q.passage||'').split(/\s+/);
    const words=passage.map(w=>w.replace(/\[\[(\d+)\]\]/g,(_,n)=>q.answers[n-1]||''));
    return '<h3>Blank-by-blank review</h3>'+q.answers.map((word,i)=>{
      const answer=String(selected[i]||''), expected=word.toLowerCase();
      const normalized=answer.trim().normalize('NFKC').toLowerCase(),ok=normalized===expected;
      let advice='Correct';
      if(!ok){
        if(!normalized)advice='Write the missing word on your next listen.';
        else if(normalized.startsWith(expected)||expected.startsWith(normalized))
          advice='Check spelling at the end of the word. Compare “'+esc(answer)+'” with “'+esc(word)+'”.';
        else advice='Check spelling and the word you heard.';
      }
      const pos=passage.findIndex(w=>w.includes('[['+(i+1)+']]'));
      return '<div class="studio-review-row"><strong>Blank '+(i+1)+'</strong> <span class="'+(ok?'studio-correct':'studio-incorrect')+'">'+
        esc(answer.trim()?answer:'Unanswered')+'</span> → <b>'+esc(word)+'</b> · '+advice+(ok?'':replayCue(words,pos))+'</div>';
    }).join('');
  }
  function selectionAdvice(q,selected,keys){
    const chosen=new Set(selected), missed=keys.filter(i=>!chosen.has(i));
    const extra=[...chosen].filter(i=>!keys.includes(i));
    const focus=missed.length?missed:keys;
    let html='';
    if(q.type==='lmcma'||q.type==='hiw'){
      html='<p><b>Correct selections '+(keys.length-missed.length)+'</b> · '+missed.length+' missed · '+extra.length+
        ' unnecessary.'+(extra.length?' Each incorrect selection cancels one correct selection, down to zero.':'')+'</p>';
    }
    const transcript=String(q.text||'').trim();
    if(!transcript)return html;
    if(q.type==='hiw'){
      const words=transcript.split(/\s+/);
      const index=missed[0]??extra[0];
      if(words.length===q.passage.split(/\s+/).length && Number.isInteger(index))html+=replayCue(words,index);
      return html;
    }
    if(q.type==='smw'){
      const end=transcript.split(/\s+/).slice(-12).join(' ');
      return html+'<p>Read the final phrase with the correct ending.</p><blockquote>'+esc(end)+' <b>'+esc(q.choices[q.answer])+'</b></blockquote>';
    }
    // Locate a passage to replay. Vocabulary overlap cannot establish why an answer is correct.
    const terms=s=>new Set(String(s||'').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)||[]);
    const candidates=transcript.split(/(?<=[.!?])\s+/);
    const target=terms(focus.map(i=>q.choices[i]).join(' '));
    let best=0, cue='';
    for(const sentence of candidates){
      const overlap=[...terms(sentence)].filter(w=>target.has(w)).length;
      if(overlap>best){best=overlap;cue=sentence;}
    }
    if(best>=2)html+='<p>Replay this part and compare its meaning with '+(missed.length?'the answer key':'your selection')+'.</p><blockquote>'+esc(cue)+'</blockquote>';
    if(missed.length&&selected.length&&q.type==='hcs')html+='<p>Compare the main claim and conclusion of the two summaries. Check whether the speaker actually makes each claim.</p>';
    return html;
  }
  function dictationAdvice(a,out){
    if(!a.length)return '';
    const missing=out.filter(w=>w.kind==='missing'),extra=out.filter(w=>w.kind==='extra');
    if(!missing.length&&!extra.length)return '<p>Every word matched in sequence.</p>';
    const list=items=>items.map(w=>esc(w.word)).join(', ');
    let html='<h3>Dictation practice</h3>';
    if(missing.length)html+='<p><b>Missing from the sequence</b> '+list(missing)+'</p>';
    if(extra.length)html+='<p><b>Unmatched in your answer</b> '+list(extra)+'</p>';
    const moved=missing.find(m=>extra.some(x=>x.word===m.word));
    if(moved)html+='<p>You wrote “'+esc(moved.word)+'”. Check where it belongs in the sentence.</p>';
    if(!missing.length)return html+'<p>All reference words were present in order. Practise removing the extra words.</p>';
    const focus=moved||missing[0];
    const index=out.slice(0,out.indexOf(focus)).filter(w=>w.kind!=='extra').length;
    return html+replayCue(a,index)+'<p>Repeat that phrase, then write it from memory and check the word order.</p>';
  }
  function review(q,text){
    const selected=parse(text),corrects=q.answers||[q.answer];
    if(q.type==='lfi')return blankReview(q,selected);
    const advice=selectionAdvice(q,selected,corrects);
    if(q.type==='hiw'){
      const written=q.passage.split(/\s+/),heard=q.text.split(/\s+/);
      return '<h3>Word-by-word review</h3>'+advice+[...new Set([...corrects,...selected.filter(i=>Number.isInteger(i)&&i>=0&&i<written.length)])].sort((a,b)=>a-b).map(i=>'<div class="studio-review-row"><strong>'+esc(written[i])+'</strong> '+(corrects.includes(i)?'→ <b>'+esc(heard[i])+'</b> · <span class="'+(selected.includes(i)?'studio-correct':'studio-incorrect')+'">'+(selected.includes(i)?'Correct selection':'Missed mismatch'):'<span class="studio-incorrect">Unnecessary selection')+'</span></div>').join('');
    }
    return '<h3>Answer review</h3>'+advice+q.choices.map((choice,i)=>'<div class="studio-review-row"><strong>'+String.fromCharCode(65+i)+'.</strong> '+esc(choice)+'<br><span class="'+(corrects.includes(i)?'studio-correct':selected.includes(i)?'studio-incorrect':'muted')+'">'+(corrects.includes(i)?selected.includes(i)?'✓ Correct selection':'Correct answer · not selected':selected.includes(i)?'Incorrect selection':'Not selected')+'</span></div>').join('');
  }
  function wordDiff(expected,actual){
    // Mirror the assessment tokenizer, including contractions and hyphenated words.
    const words=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").match(/[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu)||[];
    const a=words(expected),b=words(actual);
    if(a.length>500 || b.length>500)return '<p>Compare your saved response with the full reference sentence below.</p>';
    const dp=Array.from({length:a.length+1},()=>Array(b.length+1).fill(0));
    for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)dp[i][j]=a[i]===b[j]?1+dp[i+1][j+1]:Math.max(dp[i+1][j],dp[i][j+1]);
    let i=0,j=0,out=[];while(i<a.length||j<b.length){if(i<a.length&&j<b.length&&a[i]===b[j]){out.push({kind:'match',word:a[i++]});j++;}else if(j<b.length&&(i===a.length||dp[i][j+1]>dp[i+1][j]))out.push({kind:'extra',word:b[j++]});else out.push({kind:'missing',word:a[i++]});}
    return '<div class="studio-word-diff">'+out.map(w=>'<span class="'+w.kind+'" title="'+w.kind+'">'+esc(w.word)+'</span>').join('')+'</div><p class="muted">Green: matched · Amber: missing · Red: extra or misspelled. This comparison explains the sentence; the score above comes from your assessment.</p>'+dictationAdvice(a,out);
  }
  return {isObjective,parse,render,bind,response,correct,review,setEditable,wordDiff};
});
