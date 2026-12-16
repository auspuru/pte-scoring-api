// Only student-facing text is retained. Never serialize a report, recording or provider object.
(function(root){
  'use strict';
  const speech=()=>typeof module==='object'?require('./speaking-sample'):root.SpeakingSample;
  const impact=()=>typeof module==='object'?require('./mock-impact-feedback'):root.MockImpactFeedback;
  const clean=(s,n=450)=>typeof s==='string'?s.replace(/\bnative marks\b/gi,'marks').replace(/\s+/g,' ').trim().slice(0,n):'';
  function delivery(review,type){
    if(!review)return null;
    review=speech().focusReview(review,type);
    const clips=Array.isArray(review.clips)?review.clips:[];
    const cues=speech().voicePatterns(review,type).map(([title,tip])=>[title,clean(tip)]);
    const pause=type==='rs'?-1:clips.findIndex((c,i)=>c.pause==='pause'&&i<clips.length-1);
    const focus=pause>=0?pause:clips.findIndex(c=>['restart','sound','suggest','stress'].includes(c.cue));
    const phrase=focus<0?[]:clips.slice(Math.max(0,focus-5),focus+7).map(c=>({
      text:clean(c.word,70)+(c===clips[pause]?' / ':' '),bold:['stress','suggest'].includes(c.cue)
    }));
    const drills=speech().phraseDrills(review,type).map(({key,title,fix,exercise,ranges})=>({
      title,fix,exercise,examples:ranges.map(({start,parts})=>[
        {text:Number.isFinite(start)?start.toFixed(1)+'s   ':'',color:'#486276'},
        ...parts.map(({word,hit})=>({text:clean(word,70)+(hit&&key==='pause'?' / ':' '),...(hit?{bold:true,background:'#FFEDBC'}:{})}))
      ])
    }));
    return {drills,cues,phrase,notes:[review.pitch,review.pronunciation,review.fluency].map(s=>clean(s)).filter(Boolean)};
  }
  function project(data){
    const {full,speaking,reading,lab,labels}=data;
    const source=full?.items||speaking||reading||lab?.questions||[];
    const groups=new Map();
    source.forEach((r,i)=>{
      const type=r.question?.type||r.q?.type||r.type;
      const label=clean(labels?.[type]||r.label||type,90);
      if(!groups.has(type))groups.set(type,{type,label,rows:[]});
      const rows=groups.get(type).rows;
      const row={eligible:full?r.status==='assessed':speaking?!r.exclusion&&!r.pendingAssessment&&!r.unanswered:reading?!['excluded','pending'].includes(r.status):true,number:full?r.number:i+1};
      rows.push(row);
      let f,review;
      if(full){
        if(r.status!=='assessed'){row.note=clean(r.assessment?.label)||'Not assessed';return;}
        f=r.feedback;
        if(!f?.gated)review=f?.criteria?.find(c=>c.key==='fluency')?.delivery?.voiceReview;
      }else if(speaking){
        if(r.exclusion||r.unanswered||r.pendingAssessment){
          row.note=r.exclusion?'Excluded from this result':r.unanswered?'No response recorded':'Awaiting assessment';return;
        }
        f=r.content;
        if(!r.contentGated&&f?.total>0)review=r.providers?.azure?.fluency?.voiceReview;
      }else if(reading){
        row.note=({correct:'Correct',review:'Review this answer',excluded:'Excluded',unanswered:'Unanswered',pending:'Pending'})[r.status];
        if(['correct','review','unanswered'].includes(r.status))row.advice=clean(r.q.reasoning?.correct);
        return;
      }else if(lab){
        const evidence=impact().evidence(lab.results?.[i],String(lab.answers?.[i]||''));
        row.keep=clean(evidence.strength);
        row.advice=clean([evidence.quote,evidence.advice].filter(Boolean).join(' — '));
        return;
      }
      if(f?.gated||r.contentGated){
        row.advice=clean(f?.improvements?.[0])||'Review the question requirements before trying again.';
        return;
      }
      row.keep=clean(f?.strengths?.[0]);
      row.advice=clean(f?.improvements?.[0])||clean(f?.overview);
      const details=[...(f?.improvements||[]),...(f?.criteria||[]).flatMap(c=>[c.feedback,c.nextStep])];
      row.details=[...new Set(details.map(t=>clean(t)).filter(t=>t&&t!==row.keep&&t!==row.advice))];
      row.voice=delivery(review,type);
    });
    const profile=full?.impactFeedback||data.feedback;
    const eligible=new Set([...groups.values()].filter(g=>g.rows.some(r=>r.eligible)).map(g=>g.type));
    const picks=points=>(points||[]).filter(p=>!p.type||eligible.has(p.type)).slice(0,3).map(p=>({label:clean(p.label),tip:clean(p.instruction),example:clean(p.examples?.[0]?.observation)}));
    const primary=profile?.profiles?.find(p=>p.key==='overall')||profile?.profiles?.[0];
    const bySkill=(profile?.profiles||[]).filter(p=>p!==primary&&p.status==='complete'&&picks(p.priorities).length)
      .map(p=>({label:clean(p.label),point:picks(p.priorities)[0]}));
    return {bySkill,groups:[...groups.values()],priorities:picks(profile?.priorities),strengths:picks(primary?.strengths)};
  }

  function definition(record){
    const {title,user,at,score,skills,status,groups,priorities,strengths}=record;
    const ink='#183450',teal='#006D68',muted='#486276';
    const heading=(text,size=17)=>({text,fontSize:size,color:ink,bold:true,margin:[0,10,0,5]});
    const line=(text,color=ink)=>({text,color,margin:[0,2,0,4]});
    const tag=text=>({text:text.toUpperCase(),color:teal,bold:true,fontSize:9,characterSpacing:1,margin:[0,7,0,3]});
    const panel=(stack,fillColor='#EFF6F6')=>({table:{widths:['*'],body:[[{stack,fillColor,margin:[9,5,9,6]}]]},layout:'noBorders',margin:[0,3,0,6]});
    const content=[tag('PTE Academic   /   Practice results'),heading(title,24),line(user+'   ·   '+at+'   ·   '+status,muted),
      panel([{text:score,fontSize:23,bold:true,color:'#FFFFFF'},line(skills.join('     •     '),'#DBF6F4')],ink),
      line('These are your mock results. They do not predict an official exam score.',muted)];
    const patterns=new Map();
    for(const g of groups)for(const r of g.rows)for(const [title,tip] of r.voice?.cues||[]){
      if(!patterns.has(title))patterns.set(title,[]);
      patterns.get(title).push({number:r.number,tip});
    }
    const recurring=[...patterns].filter(([,rows])=>rows.length>1).sort((a,b)=>b[1].length-a[1].length).slice(0,3);
    if(strengths.length)content.push(heading('What to keep doing'),...strengths.slice(0,2).map(p=>line(p.label+' — '+(p.example||p.tip))));
    if(priorities.length)content.push(heading('Where to start'),...priorities.map(p=>line(p.label+' — '+p.tip)));
    if(recurring.length)content.push(heading('Patterns in your recordings'),...recurring.map(([title,rows])=>line(title+'   ·   '+rows.length+' answers, including Q'+rows[0].number+'. '+rows[0].tip)));
    content.push(tag('How to use this guide'),line('Open the matching question in Answers. Compare your first attempt with the suggested change, then try a fresh question without looking at your notes.'));
    const bySkill=record.bySkill||[];
    if(bySkill.length){
      content.push({...heading('Focus by skill'),pageBreak:'before'});
      for(const {label,point} of bySkill)content.push(panel([tag(label),heading(point.label,14),line(point.tip),...(point.example?[line(point.example,muted)]:[])]));
    }
    const speaking=groups.some(g=>g.rows.some(r=>r.voice?.notes.length));
    if(speaking){
      content.push({...heading('How to practise your delivery',20),pageBreak:'before'});
      const coaching={
        'Vary your tone':'Pick one key word. Say the sentence twice and listen for a small change on that word.',
        'Separate your ideas':'Listen for the end of a thought. Let your voice settle there and breathe before moving on. Keep names and numbers with their units.',
        'Reduce restarts':'Plan one short phrase before you start. If you slip, keep going unless the mistake changes your meaning. Compare both takes for repeated words.',
        'Link related words':'Say the phrase slowly in one breath. Repeat at a comfortable pace, keeping the words that belong together connected.',
        'Check pronunciation':'Listen to a dictionary example. Say the word on its own, in its phrase and in the complete sentence. Check the stressed syllable and the ending.',
        'Use smaller pitch changes':'Choose one important word in a thought. Let your pitch move gently on that word and settle as you finish.',
        'Emphasise key words':'Choose a contrast, figure or key action. Give the stressed syllable slightly more time or volume. Ask a listener which word stood out.'
      };
      const targets=recurring.length?recurring:[...patterns].slice(0,2);
      for(const [title,rows] of targets){
        content.push(panel([tag('Replay '+rows.slice(0,3).map(r=>'Q'+r.number).join(' and ')),heading(title,14),line(rows[0].tip),line(coaching[title])]));
      }
      content.push(heading('A five-minute recording drill'),line('Minute 1   •   Replay a complete answer without reading. Write down the main point you hear.'),
        line('Minutes 2–3   •   Record the same answer twice. Change one delivery habit on the second take and keep your pace comfortable.'),
        line('Minutes 4–5   •   Compare the recordings. Can someone identify the key words, follow each idea and hear the ending clearly?'),
        tag('When to pause'),line('Use a brief pause when you change ideas. A short Repeat Sentence may flow in one phrase. Follow the original rhythm.'),
        tag('Using your transcript'),line('Check the words against your recording first. Speech recognition can miss words. The suggestions are practice cues, and you can choose which words best carry your meaning.'));
    }
    let first=true;
    for(const g of groups){
      const drill=speech().drills.get(g.type);
      const example=priorities.find(p=>p.label===g.label)?.example;
      const intro=[tag('Task review   /   '+g.rows.length+' response'+(g.rows.length===1?'':'s')),heading(drill?.[0]||g.label,19),
        line(drill?.[1]||impact().GUIDANCE[g.type]||'Compare your response with the question and the saved feedback.')];
      if(example)intro.push(line(example,muted));
      if(drill)intro.push(line('Listen back. '+drill[2],teal));
      content.push({stack:intro,unbreakable:true,...(first?{pageBreak:'before'}:{})});
      first=false;
      for(const r of g.rows){
        const body=[{text:'Q'+r.number+(r.note?'   ·   '+r.note:''),bold:true,color:teal}];
        if(r.keep)body.push(line('Keep doing this — '+r.keep));
        if(r.advice&&r.advice!==r.keep)body.push(line(r.advice));
        for(const detail of r.details||[])body.push(line(detail));
        if(r.voice){
          if(r.voice.phrase.length)body.push(tag('From your transcript'),{text:r.voice.phrase,fontSize:13,margin:[0,3,0,4]});
          for(const tip of r.voice.notes)body.push(line(tip));
        }
        if(body.length===1&&!r.note)body.push(line('Open this answer in the portal to review your response.'));
        const answer=panel(body);
        const drills=r.voice?.drills||[];
        // Keep short answers with the first exercise. Long answers can span pages.
        const together=drills.length&&body.length<=8&&JSON.stringify(body).length<1800;
        if(!together)content.push(answer);
        for(const drill of drills){
          const stack=[tag('Q'+r.number+'   /   '+drill.title),line(drill.examples[0]),
            line('Fix — '+drill.fix),line('Quick drill — '+drill.exercise,teal)];
          if(together&&drill===drills[0]&&JSON.stringify(stack).length<1600)stack.unshift(answer);
          else if(together&&drill===drills[0])content.push(answer);
          content.push({stack,unbreakable:true});
          for(const example of drill.examples.slice(1))content.push(line(example));
        }
      }
    }
    const available=groups.filter(g=>g.rows.some(r=>r.eligible));
    const tasks=priorities.map(p=>p.label).filter(Boolean);
    const focus=tasks[0]||available[0]?.label||'a new practice task';
    const next=tasks[1]||available.find(g=>g.label!==focus)?.label||focus;
    const goal=recurring[0]?.[0]||priorities[0]?.tip||'Check that your answer addresses the entire question.';
    content.push({stack:[tag('Independent practice'),heading('Your 14-day plan',23),line('First focus — '+goal,teal)],pageBreak:'before'});
    for(const [days,step] of [
      ['Days 1–2','Practise one question from '+focus+'. Write down one change for each and save a first attempt.'],
      ['Days 3–5','Practise '+focus+' for 15 minutes each day. Repeat one question, then apply the same skill to a new one.'],
      ['Days 6–7','Try '+next+' under timed conditions. Use the task advice in this guide to check your work.'],
      ['Days 8–10','Alternate familiar and new questions. Compare a new answer with your first attempt and record what improved.'],
      ['Days 11–13','Complete a timed set without notes. Check the answers afterwards. Redo the two questions you found hardest.'],
      ['Day 14','Take another mock. Compare feedback for the same tasks and choose one remaining priority.']
    ])content.push(panel([tag(days),line(step)]));
    content.push(heading('Before your next mock'),line('What can I do consistently now? Which example shows it? Can I repeat that improvement on a question I have never seen?'));
    return {pageSize:'A4',pageMargins:[40,52,40,48],defaultStyle:{fontSize:10.5,lineHeight:1.18,color:ink},
      header:{text:'IPT BRISBANE     /     PERSONALISED COACHING',margin:[40,22],fontSize:9,bold:true,color:teal},
      footer:(page,total)=>({text:'IPT Brisbane     •     Mock feedback                                      '+page+' / '+total,margin:[40,16],fontSize:9,color:muted}),content};
  }

  if(typeof module==='object'&&module.exports){module.exports={project,definition};return;}
  root.MockBooklet={project};
  let loading;
  function script(name){
    return new Promise((resolve,reject)=>{
      const el=document.createElement('script');
      el.src='/pdfmake/'+name+'.js?v=0.2.20';
      const fail=()=>{clearTimeout(timer);el.remove();reject(new Error('PDF library unavailable'));};
      const timer=setTimeout(fail,15000);
      el.onload=()=>{clearTimeout(timer);resolve();};
      el.onerror=fail;
      document.head.appendChild(el);
    });
  }
  document.addEventListener('click',async event=>{
    const button=event.target.closest?.('[data-mock-booklet]');
    if(!button||button.disabled)return;
    button.disabled=true;
    button.textContent='Preparing PDF…';
    try{
      const data=JSON.parse(button.dataset.mockBooklet);
      loading ||= script('pdfmake.min').then(()=>script('vfs_fonts')).catch(e=>{loading=null;throw e;});
      await loading;
      const pdf=root.pdfMake.createPdf(definition(data));
      const blob=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('PDF timeout')),45000);
        pdf.getBlob(value=>{clearTimeout(timer);resolve(value);});
      });
      if(!button.isConnected)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);link.download='IPT-'+data.title.replace(/[^a-z0-9]+/gi,'-').slice(0,70)+'-feedback.pdf';
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      button.textContent='Download score and feedback PDF';
    }catch{button.textContent='Unable to prepare PDF. Try again';}
    finally{button.disabled=false;}
  });
})(globalThis);
