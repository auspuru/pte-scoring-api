(function(root){
  'use strict';
  const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  const key=text=>text.toLowerCase().replace(/[’‘]/g,"'").replace(/[^\p{L}\p{N}']/gu,'');

  // Align sparse older cues to unique transcript occurrences only. Dense timelines
  // can disambiguate repeated words through the order of neighbouring matches.
  function align(text,rows,duration,important,flags){
    const matches=[...String(text||'').matchAll(/[\p{L}\p{N}]+(?:['’‘][\p{L}\p{N}]+)*/gu)];
    const tokens=matches.map(m=>m[0]);
    let end=0;
    const valid=(Array.isArray(rows)?rows:[]).filter(row=>{
      if(!row||typeof row.word!=='string'||!key(row.word)||!Number.isFinite(row.start)||
        !Number.isFinite(row.end)||row.start>=duration||row.start<end||row.end<=row.start||row.end>duration+.05)return false;
      end=row.end;
      return true;
    });
    if(!tokens.length)tokens.push(...valid.map(r=>r.word));
    const words=tokens.map(word=>({word,start:null,end:null,important:important.has(key(word)),flagged:false}));
    matches.forEach((m,i)=>{words[i].punctuation=text.slice(m.index+m[0].length).match(/^[.,!?;:]+/)?.[0]||'';});
    const a=tokens.map(key),b=valid.map(r=>key(r.word));
    if(!b.length||a.length*b.length>1500000)return words;
    const stride=b.length+1,d=new Uint16Array((a.length+1)*stride);
    for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++){
      const k=i*stride+j;
      d[k]=a[i-1]===b[j-1]?1+d[k-stride-1]:Math.max(d[k-stride],d[k-1]);
    }
    const matched=new Set();
    for(let i=a.length,j=b.length;i&&j;){
      const k=i*stride+j;
      if(a[i-1]!==b[j-1]){
        if(d[k-stride]>=d[k-1])i--;else j--;
        continue;
      }
      const name=a[--i],row=valid[--j];
      if(a.filter(x=>x===name).length!==b.filter(x=>x===name).length)continue;
      Object.assign(words[i],{start:row.start,end:Math.min(duration,row.end),flagged:row.flagged===true});
      matched.add(name);
    }
    for(const w of words)if(!matched.has(key(w.word))&&flags.has(key(w.word)))w.flagged=true;
    return words;
  }

  function coach(analysis,words){
    const {frames,semitones}=analysis;
    // Compare prominence only when there is adequate voiced evidence for both
    // the word and nearby words. This is a practice cue, never a score.
    const timed=words.filter(w=>w.start!==null);
    for(const w of timed){
      const voiced=frames.slice(Math.floor(w.start*40),Math.ceil(w.end*40)).filter(f=>f.t>=w.start&&f.t<w.end&&Number.isFinite(f.st));
      if(voiced.length<4)continue;
      w.level=median(voiced.map(f=>f.db));
      w.range=Math.max(...voiced.map(f=>f.st))-Math.min(...voiced.map(f=>f.st));
    }
    const eligible=timed.filter(w=>Number.isFinite(w.level));
    for(const w of eligible){
      if(semitones===null)break;
      if(!w.important||w.flagged)continue;
      const neighbours=eligible.filter(v=>v!==w&&Math.abs(v.start-w.start)<3);
      w.weak=neighbours.length>=4&&w.range<1.5&&w.level<median(neighbours.map(v=>v.level))-3&&
        w.end-w.start<=median(neighbours.map(v=>v.end-v.start));
    }
    const moments=[];
    if(semitones!==null){
      for(let i=0;i+100<=frames.length;i+=100){
        const voiced=frames.slice(i,i+100).map(f=>f.st).filter(Number.isFinite).sort((a,b)=>a-b);
        if(voiced.length>=55&&voiced[Math.floor(.9*voiced.length)]-voiced[Math.floor(.1*voiced.length)]<2)
          moments.push({start:i/40,end:i/40+2.5,label:'Little pitch movement · Try stressing a key word'});
      }
    }
    const noise=median(frames.map(f=>f.db));
    let quiet=null;
    for(const f of frames){
      if(f.db<Math.min(-42,noise-14)){quiet??=f.t;continue;}
      if(quiet!==null&&quiet>.2&&f.t-quiet>=.8)
        moments.push({start:Math.max(0,quiet-.6),end:Math.min(analysis.duration,f.t+.6),label:'Quiet interval · '+(f.t-quiet).toFixed(1)+' s'});
      quiet=null;
    }
    return moments;
  }

  function practice(panel,audio,word){
    audio.pause();
    const controller=new AbortController();
    let url,stream,timer,recorder,voice;
    const title=document.createElement('strong');
    title.textContent='Practise “'+word.word+'”';
    panel.replaceChildren(title);
    panel.hidden=false;
    const help=document.createElement('p');
    help.textContent='Say the word clearly, then repeat it in a phrase. Your five-second recording stays on this device until you close the exercise.';
    panel.append(help);
    const button=(name,action)=>{
      const b=document.createElement('button');
      b.type='button';b.className='portal-button';b.textContent=name;b.onclick=action;panel.append(b);
      return b;
    };
    const status=document.createElement('p');
    status.setAttribute('role','status');
    const sample=document.createElement('audio');
    sample.controls=true;sample.hidden=true;
    function stop(){
      clearTimeout(timer);
      if(recorder?.state==='recording')recorder.stop();
      stream?.getTracks().forEach(track=>track.stop());
      sample.pause();
      voice?.();
      voice=null;
    }
    const hear=button('Hear example',()=>{
      stop();audio.pause();
      voice=root.playModelAudio({word:word.word},status,hear);
    });
    hear.disabled=!root.playModelAudio;
    const record=button('Record practice',async()=>{
      stop();audio.pause();
      record.disabled=true;hear.disabled=true;sample.hidden=true;
      status.textContent='Waiting for microphone access…';
      try{
        stream=await root.navigator.mediaDevices.getUserMedia({audio:true});
        if(controller.signal.aborted){stop();return;}
        const chunks=[];
        recorder=new root.MediaRecorder(stream);
        recorder.ondataavailable=e=>chunks.push(e.data);
        recorder.onstop=()=>{
          stop();
          if(controller.signal.aborted)return;
          if(url)URL.revokeObjectURL(url);
          url=URL.createObjectURL(new Blob(chunks,{type:recorder.mimeType}));
          sample.src=url;sample.hidden=false;
          record.disabled=false;hear.disabled=!root.playModelAudio;
          status.textContent='Listen back and compare the stressed syllable.';
        };
        recorder.start();
        status.textContent='Recording for five seconds…';
        timer=setTimeout(stop,5000);
      }catch{
        stop();record.disabled=false;hear.disabled=!root.playModelAudio;
        status.textContent='Microphone unavailable. You can still practise aloud.';
      }
    });
    function close(){
      controller.abort();stop();
      if(url)URL.revokeObjectURL(url);
      panel.replaceChildren();panel.hidden=true;
    }
    button('Close exercise',close);
    panel.append(status,sample);
    audio.addEventListener('play',close,{signal:controller.signal});
    panel.scrollIntoView({block:'nearest'});
    return close;
  }

  function mount(panel,options){
    const {analysis,audio,attempt,important,comparisons}=options;
    const trait=attempt.result?.pronunciation;
    const reliable=!options.stale&&attempt.result?.deliveryEvidence?.sufficient!==false && !attempt.result?.contentGate &&
      attempt.result?.deliveryProvider==='azure-speech-pronunciation' && attempt.result?.total>0;
    const flags=new Set(reliable?(trait?.words||[]).map(row=>key(row.word||'')):[]);
    const words=align(attempt.transcript,options.stale?[]:attempt.reviewWords,analysis.duration,important,flags);
    const moments=coach(analysis,words);
    // Use one set of suggestions for the graph and the highlighted transcript.
    const clips=!options.stale&&attempt.result?.fluency?.voiceReview?.clips;
    if(root.SpeakingSample?.emphasisTargets){
      const saved=Array.isArray(clips)&&clips.length;
      const source=saved?clips:words.map(w=>({...w,cue:w.weak?'suggest':'plain'}));
      const picks=root.SpeakingSample.emphasisTargets(source,3,attempt.question?.type);
      for(const [i,w] of words.entries()){
        if(!w.weak)continue;
        w.weak=saved?[...picks].some(j=>key(source[j].word)===key(w.word)&&Math.abs(source[j].start-w.start)<.1):picks.has(i);
      }
    }
    const graph=document.createElement('div'),exercise=document.createElement('div'),notes=document.createElement('div');
    notes.className='speech-notes';exercise.className='speech-exercise';exercise.hidden=true;
    panel.replaceChildren(graph,notes,exercise);
    let close,playRange;
    const dispose=root.SpeechReview.mount(graph,{audio,analysis,words,comparisons,onReady:fn=>{playRange=fn;},practise(word){
      close?.();close=practice(exercise,audio,word);
    }});
    const weak=words.filter(w=>w.weak);
    const feedback=document.createElement('p');
    feedback.textContent=weak.length?'Try giving more emphasis to '+weak.slice(0,4).map(w=>w.word).join(', ')+'. These words were quieter, with little pitch movement and no extra length.':'';
    if(weak.length)notes.append(feedback);
    for(const item of moments.slice(0,4)){
      const action=document.createElement('button');
      action.type='button';action.className='portal-button';
      action.textContent='Replay '+item.start.toFixed(1)+' s · '+item.label;
      action.onclick=()=>{playRange?.(item.start,item.end);};
      notes.append(action);
    }
    return ()=>{close?.();dispose?.();audio.pause();};
  }
  if(typeof module==='object'&&module.exports)module.exports={align,coach};
  else root.SpeechCoach={mount};
})(globalThis);
