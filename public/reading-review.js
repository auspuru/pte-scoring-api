(function (root, factory) {
  const api = factory(typeof module==='object'&&module.exports?require('./mock-report-ui'):root.MockReportUI);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReadingReview = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (layout) {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const items = value => Array.isArray(value) ? value : [];
  const originalChoiceIndex = (q, displayIndex) => Array.isArray(q?.choiceIndices) ? q.choiceIndices[displayIndex] : displayIndex;
  const filters = { all:'All answers', review:'To improve', correct:'Correct', unanswered:'Unanswered', unassessed:'Unassessed' };
  const hasAnswer = answer => answer.some(value => typeof value === 'string' ? value.trim().length > 0 : value != null);
  // Playback metadata is diagnostic. A saved response still receives its
  // answer-key score when playback ends early or its completion event is lost.
  const audioExcluded = (q,answer,audioState) => ['hcs','hiw'].includes(q.type) && audioState?.status!=='complete' && !hasAnswer(items(answer));
  function models(session, scorer) {
    return session.questions.map((q,index)=>{
      const answer=Array.isArray(session.answers[q.uid])?session.answers[q.uid]:[], points=scorer(q,answer,session.assessments?.[q.uid]);
      const excluded=points.excluded||session.completionPolicy!=='complete-evidence-v1'&&audioExcluded(q,answer,session.audioStates?.[q.uid]);
      const answered=hasAnswer(answer);
      const status=points.pending?'pending':excluded?'excluded':!answered?'unanswered':points.earned===points.possible?'correct':'review';
      return {q,index,points,status};
    });
  }
  function matches(item, view) {
    const status=view.filter==='all'||view.filter==='review'&&['review','unanswered'].includes(item.status)
      ||view.filter==='unassessed'&&['pending','excluded'].includes(item.status)||view.filter===item.status;
    return status&&(view.type==='all'||view.type===item.q.type);
  }
  function controls(model, labels, view) {
    const types=[...new Set(model.map(item=>item.q.type))];
    return '<div class="reading-review-tools"><div class="reading-filter-list" role="group" aria-label="Filter answers">'
      + Object.entries(filters).map(([value,label])=>'<button type="button" data-review-filter="'+value+'" aria-pressed="'+(view.filter===value)+'">'+label+' <span data-filter-count="'+value+'">'+model.filter(item=>matches(item,{filter:value,type:view.type})).length+'</span></button>').join('')
      + '</div><div class="reading-review-options"><label>Task <select data-review-task><option value="all">All task types</option>'+types.map(type=>'<option value="'+type+'" '+(view.type===type?'selected':'')+'>'+escape(labels[type])+'</option>').join('')+'</select></label>'
      + '<button class="portal-button" data-review-reset '+(view.filter==='all'&&view.type==='all'?'hidden':'')+'>Reset filters</button>'
      + '<span class="reading-review-count" data-review-count role="status" aria-live="polite"></span></div></div>';
  }
  function legacyOverview(session, total, labels, model, view) {
    const correct=model.filter(item=>item.status==='correct').length;
    const improve=model.filter(item=>['review','unanswered'].includes(item.status)).length;
    const grading=session.questions.some(q=>session.assessments?.[q.uid]?.status==='working');
    const skipped=model.filter(item=>item.q.type==='swt'&&item.status==='excluded').length;
    const audioExcludedCount=total.excluded-skipped;
    const accuracy=total.percent==null?'—':total.percent+'%';
    return '<section class="reading-card reading-report reading-review-overview"><div class="reading-review-hero"><div class="reading-score-orbit" style="--accuracy:'+(total.percent||0)+'%"><div><strong>'+accuracy+'</strong><span>Accuracy</span></div></div><div class="reading-review-headline"><p class="portal-eyebrow">IPT Brisbane · '+(total.pending?'Assessing responses':'Session complete')+'</p><h2>Exam results</h2><p>'+(total.pending?'Assessment in progress':!total.possible?'No scored questions':total.earned+'/'+total.possible+' graded points')+' · '+Math.max(1,Math.round((session.finishedAt-session.startedAt)/60000))+' minutes elapsed</p>'
      + (session.completionReason==='timeout'?'<p role="status">Time is up. Your saved answers were submitted automatically.</p>':'')
      + '<div class="reading-result-stats"><span><strong>'+correct+'</strong> correct</span><span><strong>'+improve+'</strong> to improve</span><span><strong>'+(total.pending+total.excluded)+'</strong> unassessed</span></div>'
      + (improve?'<button class="portal-button" data-review-filter="review">Focus on improvements <span aria-hidden="true">↓</span></button>':'')+'</div></div>'
      + (grading?'<div class="ipt-assessment-status" role="status" aria-live="polite"><img class="ipt-assessment-logo" src="assets/ipt-brisbane-logo.png" alt="IPT Brisbane" width="112" height="68"><p>Checking your response…</p></div>':'')
      + (total.pending||total.excluded?'<p class="reading-note" role="status">'+(total.pending?total.pending+' SWT response'+(total.pending===1?'':'s')+' awaiting grade. ':'')+(skipped?skipped+' SWT response'+(skipped===1?'':'s')+' skipped at the grading deadline. ':'')+(audioExcludedCount?audioExcludedCount+' audio items excluded because playback did not complete. ':'')+'</p>':'')
      + '<div class="reading-performance-heading"><h3>Your task breakdown</h3><span>Select a task to focus your review</span></div><div class="reading-task-performance">'
      + total.rows.map(row=>{const percent=row.gradedPossible?Math.round(row.earned/row.gradedPossible*100):0;return '<button type="button" data-review-type="'+row.type+'" aria-pressed="'+(view.type===row.type)+'"><span>'+escape(labels[row.type])+'</span><strong>'+(row.gradedPossible?row.earned+'/'+row.gradedPossible:'—')+'</strong><span class="reading-performance-track" aria-hidden="true"><i style="width:'+percent+'%"></i></span>'+(row.pending||row.excluded?'<small>'+(row.pending?'Awaiting assessment':row.type==='swt'?'SWT skipped':'Audio incomplete')+'</small>':'')+'</button>';}).join('')
      + '</div></section>';
  }
  function overview(session,total,labels,model,view) {
    const original=legacyOverview(session,total,labels,model,view);
    if(session.practiceUid)return original;
    const ready=!total.pending&&total.percent!=null,value=ready?total.percent:null;
    const feedback='<p class="ipr-empty">Open an answer to compare your response with its explanation.</p>';
    const groups=total.rows.map(row=>({type:row.type,count:row.count-row.excluded,marked:row.count-row.excluded-row.pending,total:row.earned,maximum:row.gradedPossible,complete:!row.pending,status:row.excluded===row.count?'unavailable':undefined}));
    const impactGroups=groups.filter(g=>g.count>0).map(g=>({...g,label:labels[g.type]||g.type,earned:g.total,possible:g.maximum,complete:g.complete&&g.marked===g.count}));
    const scoreFeedback=layout.impact.build({scope:'reading',groups:impactGroups,
      profiles:{reading:{weights:Object.fromEntries(impactGroups.map(g=>[g.type,g.possible]))}},relatedProfiles:layout.contributionProfiles,
      items:model.filter(item=>!['excluded','pending'].includes(item.status)).map(item=>({type:item.q.type,number:item.index+1,status:'assessed',
        total:item.points.earned,maximum:item.points.possible,advice:item.q.reasoning?.correct}))});
    return '<div data-reading-hero>'+layout.hero({booklet:{reading:model,labels,feedback:scoreFeedback},title:session.name||'Reading mock',at:session.startedAt,duration:Math.max(1,Math.round((session.finishedAt-session.startedAt)/60000))+' min',count:session.questions.length,overall:value,unit:'%',scoreLabel:'Reading accuracy',skills:[{name:'Reading',value,maximum:100,unit:'%'}],status:total.pending?'Assessing':'Completed'})+layout.contributions({section:'reading',groups})+'</div><div data-reading-analysis>'+original+'</div><div data-reading-feedback>'+layout.impactFeedback(scoreFeedback)+feedback+'</div>';
  }
  const list = values => values.length ? '<ol>' + values.map(value => '<li>' + escape(value) + '</li>').join('') + '</ol>' : '<p class="reading-unanswered">Not answered</p>';
  const paragraph = text => '<p class="reading-review-text">' + escape(text) + '</p>';
  const audioReplay = q => q.audioText ? '<div class="reading-audio"><button class="portal-button" data-action="play" data-review-uid="' + escape(q.uid) + '">Replay for review</button><span data-review-audio-status="' + encodeURIComponent(q.uid) + '" role="status">Replay does not change your submitted result.</span></div>' : '';
  function originalQuestion(q) {
    const instructions=q.instructions?paragraph(q.instructions):'';
    const prompt=q.prompt?'<h4>'+escape(q.prompt)+'</h4>':'';
    const passage=q.passage?paragraph(q.passage.replace(/\[\[(\d+)\]\]/g,' [Blank $1] ')):'';
    let choices='';
    if(q.type==='dropdown')choices='<ul aria-label="Answer choices">'+items(q.options).map((opts,i)=>'<li><strong>Blank '+(i+1)+'</strong> · '+escape(items(opts).join(', '))+'</li>').join('')+'</ul>';
    else if(q.type==='wordbank')choices='<h4>Word bank</h4>'+paragraph(items(q.bank).join(', '));
    else if(q.type==='reorder')choices=list(items(q.items).map(item=>item.text));
    else if(items(q.choices).length)choices=list(q.choices);
    return '<div class="reading-original-question">'+instructions+passage+prompt+choices+audioReplay(q)+'</div>';
  }
  const table = (headings, rows) => '<div class="reading-table-wrap"><table><thead><tr>' + headings.map(h => '<th scope="col">' + escape(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(cell => '<td>' + escape(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
  function blankFeedback(q) {
    const notes=items(q.reasoning?.blanks);
    return notes.length?'<h4>Why each answer fits</h4>'+table(['Blank','Correct answer','Explanation'],notes.map((note,i)=>[i+1,note.answer,[note.explanation,note.meaning].filter(Boolean).join(' ')])):'';
  }
  function inlinePassage(q, answer) {
    const feedbackId='reading-blank-feedback-'+encodeURIComponent(q.uid);
    return '<div class="reading-passage-caption"><span>Passage &amp; answers</span><span class="reading-answer-key"><span>Your answer</span><span>Correct answer</span></span></div><p class="reading-review-text reading-inline-passage">'+escape(q.passage).replace(/\[\[(\d+)\]\]/g,(token,number)=>{
      const index=Number(number)-1;
      if(index<0||index>=q.answers.length)return token;
      const correct=q.answers[index],selected=answer[index]||'',matched=selected===correct;
      const status=matched?'Correct':selected?'Incorrect':'Unanswered';
      const label='Blank '+number+'. '+status+'. Your answer: '+(selected||'Not answered')+'. Correct answer: '+correct+'. Show feedback.';
      return '<span class="reading-inline-answer" data-correct="'+matched+'"><span class="reading-review-sr-only">Blank '+number+'. '+status+'. </span>'
        +(matched?'<span class="reading-answer-symbol" aria-hidden="true">✓</span>':'<span class="reading-your-word">'+escape(selected||'Not answered')+'</span><span class="reading-answer-symbol" aria-hidden="true">×</span>')
        +'<button type="button" class="reading-correct-word" data-review-blank="'+index+'" aria-controls="'+escape(feedbackId)+'" aria-expanded="false" aria-label="'+escape(label)+'">'+escape(correct)+'<span class="reading-answer-info" aria-hidden="true">?</span></button></span>';
    })+'</p>';
  }
  function wordFeedback(q,index) {
    if(!['dropdown','wordbank'].includes(q.type)||!Number.isInteger(index)||index<0||index>=q.answers.length)return '';
    const correct=q.answers[index],info=q.reasoning||{},note=items(info.blanks)[index];
    const choices=items(q.type==='dropdown'?q.options?.[index]:q.bank);
    const options=choices.filter(option=>option!==correct).map(option=>{
      const reasons=info.options||{},key=option+'@'+(index+1);
      const reason=Object.hasOwn(reasons,key)?reasons[key]:Object.hasOwn(reasons,option)?reasons[option]:null;
      return reason?[option,reason]:null;
    }).filter(Boolean);
    const explanation=note?.explanation||info.correct;
    return '<div class="reading-word-feedback-head"><div><p>Blank '+(index+1)+' · Explanation &amp; feedback</p><h3>Correct answer: <span>'+escape(correct)+'</span></h3></div><button type="button" class="reading-word-feedback-close" data-review-blank-close aria-label="Close '+escape(correct)+' feedback">×</button></div>'
      +'<div class="reading-word-feedback-body"><div>'+(explanation?'<h4>'+(note?.explanation?'Explanation':'Passage explanation')+'</h4>'+paragraph(explanation):'')
      +(note?.meaning?'<h4>Meaning</h4>'+paragraph(note.meaning):'')+'</div>'
      +(options.length?'<div class="reading-word-options"><h4>Wrong Options</h4><ul>'+options.map(([word,reason])=>'<li><strong>'+escape(word)+':</strong> '+escape(reason)+'</li>').join('')+'</ul></div>':'')+'</div>';
  }
  function swtFeedback(q, answer, assessment, points, automatic) {
    const data = assessment?.result, traits = data?.trait_scores;
    const working = assessment?.status === 'working';
    let html = '<h3>' + (points.excluded ? 'SWT skipped' : points.pending ? 'SWT assessment pending' : points.earned + '/9 SWT points') + '</h3>';
    if (points.excluded) html += paragraph('Grading did not finish within 15 minutes. Your summary is saved and excluded from the graded total.');
    else if (points.pending) {
      html += paragraph(assessment?.message || 'Your summary is saved. A complete assessment is not available yet; the other answers are ready to review.')
        + (automatic?'':'<button class="portal-button" data-action="retry-swt" data-review-uid="' + escape(q.uid) + '" ' + (working?'disabled':'') + '>' + (working?'IPT Brisbane AI is analysing…':'Retry SWT assessment') + '</button>');
    } else if (!String(answer[0] || '').trim()) html += paragraph('No summary was submitted.');
    else if (data) {
      if (traits) html += table(['Content', 'Form', 'Grammar', 'Vocabulary'], [[traits.content + '/4', traits.form + '/1', traits.grammar + '/2', traits.vocabulary + '/2']]);
      const semantic = data.content_details?.summary_assessment;
      html += paragraph(data.form_reason || semantic?.relationship_explanation || data.content_details?.notes || data.feedback || 'Your assessment is complete.');
      const strengths = data.feedback_card?.strengths;
      if (Array.isArray(strengths) && strengths.length) html += '<h4>What worked well</h4>' + list(strengths.map(item => typeof item === 'string' ? item : [item.label, item.detail].filter(Boolean).join(' — ')));
      const nextStep = semantic?.next_step;
      if (nextStep) html += '<h4>Next step</h4>' + paragraph(nextStep);
      if (semantic?.repair) html += '<h4>Suggested revision</h4>' + paragraph(semantic.repair);
      const improvements = data.feedback_card?.improvements;
      if (!nextStep && Array.isArray(improvements) && improvements.length) html += '<h4>Feedback</h4>' + list(improvements.map(item => typeof item === 'string' ? item : [item.action, item.detail].filter(Boolean).join(' — ')));
      const annotations = [...items(data.grammar_details?.grammar_annotations), ...items(data.vocabulary_details?.vocabulary_annotations)].filter(item=>item&&typeof item==='object');
      if (annotations.length) html += '<h4>Language feedback</h4>' + table(['Your wording', 'Suggested wording', 'Feedback'], annotations.map(item => [item.phrase, item.fix, (item.affects_score ? 'Meaning: ' : 'Optional refinement: ') + (item.meaning_effect || item.rationale || '')]));
      const spelling = items(data.spelling_details?.errors).filter(item=>item&&typeof item==='object');
      if (spelling.length) html += '<h4>Spelling feedback</h4>' + table(['Your spelling', 'Suggestion'], spelling.map(item => [item.misspelled, item.suggestion]));
    }
    if (q.sampleResponse) html += '<h4>Example summary</h4>' + paragraph(q.sampleResponse);
    return html;
  }
  function question(q, answer, assessment, audioState, points, index, total, label, options = {}) {
    const a = Array.isArray(answer) ? answer : [];
    const excluded = points.excluded || !options.countUnanswered&&audioExcluded(q,a,audioState);
    const interrupted = ['hcs','hiw'].includes(q.type) && audioState?.status !== 'complete';
    const inline=['dropdown','wordbank'].includes(q.type)&&Boolean(q.passage);
    let response = '', context = '', feedback = '';
    if (q.passage) context = inline?inlinePassage(q,a):'<h3>' + (q.type==='hiw'?'Written transcript':'Passage') + '</h3>' + paragraph(q.passage.replace(/\[\[(\d+)\]\]/g, ' [Blank $1] '));
    if (q.prompt) context += paragraph(q.prompt);
    if (q.type === 'swt') {
      response = '<h3>Your summary</h3>' + paragraph(a[0] || 'Not answered');
      feedback = swtFeedback(q, a, assessment, points, options.automatic);
    } else {
      if (inline) response='<section class="reading-word-feedback" id="'+escape('reading-blank-feedback-'+encodeURIComponent(q.uid))+'" data-review-blank-feedback aria-label="Word feedback" hidden></section><span class="reading-review-sr-only" data-review-blank-status role="status" aria-live="polite"></span>';
      else if (['dropdown','wordbank'].includes(q.type)) response = '<div class="reading-blank-review">'+q.answers.map((correct,i)=>{
        const matched=a[i]===correct, note=items(q.reasoning?.blanks)[i];
        const why=note?[note.explanation,note.meaning].filter(Boolean).join(' '):'';
        return '<section class="reading-blank-row" data-correct="'+matched+'"><div class="reading-blank-number">Blank '+(i+1)+'<span>'+ (matched?'Correct':a[i]?'Incorrect':'Unanswered')+'</span></div><div class="reading-blank-comparison"><div><span>Your answer</span><strong>'+escape(a[i]||'Not answered')+'</strong></div><div><span>Correct answer</span><strong>'+escape(correct)+'</strong></div></div>'+(why?'<details class="reading-review-detail"><summary>Why this answer fits</summary>'+paragraph(why)+'</details>':'')+'</section>';
      }).join('')+'</div>';
      else if (q.type === 'reorder') {
        const text = key => q.items.find(item=>item.key===key)?.text || 'Not answered';
        context = '<h3>Original paragraphs</h3>' + list(q.items.map(item=>item.text));
        response = '<div class="reading-answer-columns"><section><h3>Your order</h3>' + list(a.map(text)) + '</section><section><h3>Correct order</h3>' + list(q.answers.map(text)) + '</section></div>';
      } else if (q.type === 'hiw') {
        const words = q.passage.split(/\s+/);
        response = '<h3>Your selected words</h3>' + list(a.map(i=>'Word '+(i+1)+': '+words[i]))
          + '<h3>Correct highlights</h3>' + table(['Position', 'Written word', 'Spoken word', 'Your selection'], q.corrections.map(c => [c.index+1,c.written,c.spoken,a.includes(c.index)?'Selected correctly':'Missed']));
        const notes=q.corrections.filter(c=>c.explanation);if(notes.length)response+='<h4>Meaning in context</h4>'+table(['Written → spoken','Explanation'],notes.map(c=>[c.written+' → '+c.spoken,c.explanation]));
        const wrong = a.filter(i=>!q.answers.includes(i));
        if (wrong.length) response += '<h4>Incorrect selections</h4>' + list(wrong.map(i=>'Word '+(i+1)+': '+words[i]+' — this word matched the audio.'));
      } else {
        const correct = q.type==='mcma' ? q.answers : [q.answer];
        response = table(['Option', 'Answer option', 'Your selection', 'Correct answer'], q.choices.map((choice,i)=>{ const originalIndex=originalChoiceIndex(q,i); return [String.fromCharCode(65+i),choice,a.includes(originalIndex)?'Selected':'—',correct.includes(originalIndex)?'Correct':'—']; }));
        if (!a.length) response = '<p class="reading-unanswered">Not answered</p>' + response;
      }
      const info = q.reasoning || {};
      feedback = '<h3>What to notice</h3>' + paragraph(info.correct || 'Compare your response with the correct answer and reread the source text above.');
      if (['dropdown','wordbank'].includes(q.type)) feedback += blankFeedback(q);
      if (info.options) feedback += '<details class="reading-review-detail"><summary>Other options explained</summary>' + list(Object.entries(info.options).map(([option,reason])=>option+': '+reason)) + '</details>';
    }
    if (context) context='<div class="reading-review-source" data-review-context-content>'+context+'</div>';
    const transcript = q.audioText ? '<div class="reading-review-source" data-review-context-content><h3>Audio transcript</h3>' + paragraph(q.audioText) + '</div>' : '';
    const status = points.pending ? 'Assessment pending' : points.excluded ? 'SWT skipped' : excluded ? 'Audio item excluded' : points.earned + '/' + points.possible + ' points';
    const outcome=points.pending?'pending':excluded?'excluded':!hasAnswer(a)?'unanswered':points.earned===points.possible?'correct':'review';
    const outcomeLabel={pending:'Awaiting assessment',excluded:points.excluded?'Skipped':'Audio incomplete',unanswered:'Unanswered',correct:'Correct',review:'To improve'}[outcome];
    const article='<article class="reading-card reading-review-question" data-review-question="' + encodeURIComponent(q.uid) + '" data-result="'+outcome+'">';
    const playbackStatus=(interrupted ? paragraph(excluded ? 'Audio did not finish and no answer was submitted. This item is excluded from the graded total.' : hasAnswer(a) ? 'Playback was incomplete. Your saved selections have been scored and included in the graded total.' : 'Playback was incomplete and no answer was submitted. This question scored zero.') : '')
      + (interrupted && audioState?.message ? '<p class="reading-note"><strong>Playback status:</strong> ' + escape(audioState.message) + '</p>' : '');
    if(options.singlePractice){
      const answers=inline?context+response:'<h3>Your response and correct answer</h3>'+response;
      return article+'<h2>Feedback</h2>'+answers+playbackStatus
        +'<section class="reading-explanation reading-feedback-detail" aria-label="Explanation and feedback">'+feedback+'</section>'+transcript+'</article>';
    }
    const heading='<div class="reading-review-heading"><div><p class="portal-eyebrow">Question ' + (index+1) + ' of ' + total + ' · '+outcomeLabel+'</p><h2>' + escape(label) + '</h2></div><span class="reading-review-points">' + escape(status) + '</span></div>';
    return article+heading+context+response+playbackStatus
      + (q.type==='swt'?'':'<details class="reading-full-feedback"><summary>Full feedback</summary>')+'<section class="reading-explanation reading-feedback-detail" aria-label="Explanation and feedback"><h3>Explanation &amp; feedback</h3>' + feedback + '</section>'+(q.type==='swt'?'':'</details>') + audioReplay(q) + transcript + '</article>';
  }
  return { question, originalQuestion, models, matches, controls, overview, filters, blankFeedback, wordFeedback, audioExcluded };
});
