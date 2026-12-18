(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./mock-report-ui'),require('./swt-mock-feedback'),require('./sst-feedback'),require('./swt-trait-review'),require('./speaking-sample'));
  else root.FullMockReport = factory(root.MockReportUI,root.SwtMockFeedback,root.SstFeedback,root.SwtTraitReview,root.SpeakingSample);
})(typeof globalThis === 'undefined' ? this : globalThis, function (layout,swtFeedback,sstFeedback,swtTraits,imageSample) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const sectionName = value => ({ 'speaking-writing':'Speaking & Writing', reading:'Reading', listening:'Listening', introduction:'Introduction' }[value] || value);
  const date = value => value ? new Date(value).toLocaleString(undefined, { dateStyle:'medium', timeStyle:'short' }) : '';
  const duration = value => { const minutes = Math.floor(value / 60), seconds = Math.round(value % 60); return minutes + 'm ' + seconds + 's'; };
  const list = values => values?.length ? '<ul>' + values.map(value => '<li>' + esc(value) + '</li>').join('') + '</ul>' : '';
  const feedbackText = value => String(value ?? '').replace(/\bnative marks\b/gi, 'marks');
  function criterionFeedback(row, gated, playerId, type) {
    if (!gated && row.delivery && imageSample?.deliveryFeedback) {
      const evidence = playerId ? row.delivery.evidence : row.delivery.evidence.map(({start, end, ...note}) => note);
      const observations = evidence.filter(note => note.kind === 'acoustic-observation');
      return imageSample.deliveryFeedback(row.label, {...row.delivery, evidence}, {playerId,type})
        + (observations.length ? '<details><summary>Recording observations</summary>' + observations.map(note =>
          '<p>' + imageSample.replayLink(playerId, note.start, note.end) + ' ' + esc(note.observation) +
          '</p>' + (note.praat?.pauseSeconds > 0 ? '<p>Longest quiet interval ' + note.praat.pauseSeconds.toFixed(2) + 's</p>' : '')
          + (note.praat?.pitchSpanSemitones > 0 ? '<p>Pitch span ' + note.praat.pitchSpanSemitones.toFixed(1) + ' semitones</p>' : '')
        ).join('') + '</details>' : '');
    }
    const why = feedbackText(row.feedback);
    if (!row.nextStep) return esc(gated ? 'Review the task requirements.' : why) + list(row.evidence)
      + (row.practiceWords.length ? '<p>Words to practise: ' + esc(row.practiceWords.join(', ')) + '.</p>' : '');
    const lost = row.earned < row.maximum;
    return '<p><strong>' + (lost ? 'Where you lost marks' : 'What worked') + '</strong></p><p>' + esc(why) + '</p>'
       + list(row.evidence) + (lost && !gated && ['pronunciation','fluency'].includes(row.key) ? imageSample?.stressCue(row.evidence,esc)||'' : '') + '<p><strong>' + (lost ? 'What to practise next' : 'Optional practice') + '</strong> ' + esc(row.nextStep) + '</p>';
  }
  function indexLabel(profile) {
    if (profile?.status === 'unavailable') return 'Unavailable';
    if (profile?.status !== 'complete') return 'Pending';
    if (Number.isFinite(profile.practiceIndex)) return String(Math.min(profile.practiceIndex, 90));
    const range = profile.practiceIndexRange;
    if (!Number.isFinite(range?.low) || !Number.isFinite(range.high)) return 'Pending';
    const low = Math.min(range.low, 90), high = Math.min(range.high, 90);
    return low === high ? String(low) : low + '–' + high;
  }
  function history(rows,options={}) {
    return rows.length ? '<div class="ipr-history-grid">'+rows.map(row=>layout.historyCard({title:row.title,at:row.submittedAt||row.createdAt,status:row.status==='active'?'In progress':row.skippedCount?'Completed':row.ready?(row.excludedCount||row.partialCount?'Partial assessment':'Evaluated'):'Assessing',score:row.status==='submitted'?indexLabel(row.module==='listening'?row.profiles?.listening:row.profiles?.overall):null,detail:row.status==='active'?row.completedCount+'/'+row.expectedCount+' questions completed':duration(row.durationSeconds),actions:'<button type="button" class="portal-button" data-fm="resume" data-id="'+esc(row.id)+'" data-status="'+esc(row.status)+'">'+(row.status==='active'?'Continue':'Score report')+'</button>'+(row.status==='submitted'?'<button type="button" class="portal-button" data-fm="resume" data-id="'+esc(row.id)+'" data-status="submitted" data-mock-target="full-'+esc(row.id)+'" data-mock-open="answers">Answers</button>':'')})).join('')+'</div>' : '<p>No saved '+(options.module==='listening'?'Listening mock':'full-mock')+' attempts yet.</p>';
  }
  function excludedLabel(row) {
    const skipped = row.skippedCount || 0, excluded = (row.excludedCount || 0) - skipped;
    return (skipped ? ' · '+skipped+' skipped' : '') + (excluded ? ' · '+excluded+' excluded' : '');
  }
  function overview(report) {
    const value=profile=>profile?.status==='complete'||profile?.status==='unavailable'?indexLabel(profile):null;
    const pending=report.pendingCount??Math.max(0,(report.expectedCount||65)-report.assessedCount-(report.excludedCount||0));
    const status=report.ready?(report.excludedCount||report.partialCount?report.assessedCount+' assessed'+excludedLabel(report)+(report.partialCount?' · '+report.partialCount+' with unavailable marks':''):'All '+(report.expectedCount||65)+' responses assessed'):report.assessedCount+' assessed · '+pending+' pending · '+(report.excludedCount||0)+' excluded';
    const changes=(report.scoreChanges||[]).map(update=>'<section class="fm-card"><h2>Scores updated</h2><p>Updated '+esc(date(update.publishedAt))+'. The report above includes these changes.</p>'+update.changes.map(row=>'<p><strong>Q'+esc(row.number)+' · '+esc(row.label)+'</strong><br>'+row.traits.map(trait=>esc(trait.trait)+': '+(trait.before==null?'Not assessed':esc(trait.before)+'/'+esc(trait.maximum))+' → '+esc(trait.after)+'/'+esc(trait.maximum)).join(' · ')+'</p>').join('')+'</section>').join('');
    return '<div class="fm-report-status" role="status">'+(report.ready?'Report ready · ':'')+status+'</div>'+(report.automaticAssessment&&!report.ready?'<p role="status">'+(report.deadlineAt
      ?'We aim to assess all answers within 10 minutes. At 15 minutes, any unresolved questions will be skipped and your final report will use the verified marks.'
      :report.assessmentStatus==='needs-attention'
      ?'Your answers are saved. A response needs review. You can see the marks already available.'
      :report.delayedCount>0?'Some saved answers are taking longer than expected. Recovery can continue while you are away.'
      :'Your saved answers are being assessed. Each skill score appears when its questions are marked. You can leave and come back later.')+'</p>':'')+layout.hero({booklet:{full:report},title:report.title,at:report.submittedAt,duration:duration(report.durationSeconds),count:report.expectedCount||65,scoreLabel:report.module==='listening'?'Listening score':'Overall score',overall:value(report.module==='listening'?report.profiles.listening:report.profiles.overall),skills:(report.module==='listening'?['listening']:['listening','reading','speaking','writing']).map(name=>({name:name[0].toUpperCase()+name.slice(1),value:value(report.profiles[name])})),status:report.skippedCount?'Completed':report.ready?(report.excludedCount||report.partialCount?'Partial assessment':'Completed'):'Assessing'})+(report.ready&&(report.excludedCount||report.partialCount)?'<p>'+esc(report.interpretation.incomplete)+'</p>':'')+changes;
  }
  function priorities(report) {
    const speech=imageSample?.voicePriorities?.((report.items||[]).filter(item=>item.status==="assessed"&&!item.feedback?.gated).map(item=>({
      label:'Q'+item.number,type:item.type,review:item.feedback?.criteria?.find(row=>row.key==='fluency')?.delivery?.voiceReview
    })))||'';
    return speech+layout.impactFeedback(report.module==='listening'?{...report.impactFeedback,notice:'These priorities reflect the tasks contributing to your Listening score.'}:report.impactFeedback) + (report.priorities.length ? '<section class="fm-card"><h2>What to practise next</h2><div class="fm-priority-grid">' + report.priorities.map(row => '<article><h3>' + esc(row.label) + '</h3><p>' + esc(row.instruction) + '</p><a class="portal-button" href="' + esc(row.path) + '">Practise this task</a></article>').join('') + '</div></section>' : '<section class="fm-card"><h2>Your saved feedback</h2><p>Open an answer to review its feedback and sample response.</p><button type="button" class="portal-button" data-mock-tab="answers">Review answers</button></section>');
  }
  function breakdown(report) {
    return '<section class="fm-card fm-task-summary"><h2>Task summary</h2><div class="fm-table-wrap"><table class="fm-table"><thead><tr><th scope="col">Task</th><th scope="col">Completed</th><th scope="col">Marks</th></tr></thead><tbody>'
      + report.groups.map(row => '<tr><th scope="row"><button type="button" class="fm-text-button" data-fm="review-type" data-type="' + esc(row.type) + '">' + esc(row.label) + '</button></th><td>' + row.assessedCount + '/' + row.expected + excludedLabel(row) + '</td><td>' + (row.omitted ? 'Unavailable' : row.complete ? row.earned + '/' + row.possible : 'Pending') + '</td></tr>').join('') + '</tbody></table></div></section>';
  }
  function answerText(item, answer) {
    if (!Array.isArray(answer) || !answer.length) return 'No written answer submitted.';
    const q = item.question;
    if (q.type === 'reorder') return answer.map((key, index) => (index + 1) + '. ' + (q.items.find(row => row.key === key)?.text || key)).join('\n\n');
    if (q.type === 'hiw') { const words = q.passage.split(/\s+/u); return answer.map(index => (index + 1) + '. ' + (words[index] || '')).join('\n'); }
    if (q.choices) return answer.map(index => (index + 1) + '. ' + (q.choices[index] || '')).join('\n');
    return answer.map((value, index) => (['dropdown','wordbank','lfi'].includes(q.type) ? 'Blank ' + (index + 1) + ': ' : '') + (String(value).trim() || '(blank)')).join('\n');
  }
  // Compare only the sealed answer and its submitted-report key. Do not grade
  // recovered drafts or infer a replacement mark from the comparison.
  function objectiveFeedback(item) {
    const {type, question:q, reference:ref, answer} = item;
    if (item.status !== 'assessed' || !Array.isArray(answer)) return '';
    const key = ref.answers;
    const panel = (heading, rows) => '<section class="fm-answer-comparison"><h4>' + esc(heading) + '</h4>' + list(rows) + '</section>';
    if (type === 'wfd') {
      // The grader already supplies omissions and unmatched words in improvements.
      return ref.text ? panel('Dictation in the original order', [ref.text]) : '';
    }
    if (!Array.isArray(key) || !key.length) return '';
    if (['dropdown','wordbank','lfi'].includes(type)) {
      return panel('Check each blank', key.map((expected, i) => {
        const value = String(answer[i] ?? '');
        const match = type === 'lfi'
          ? value.trim().normalize('NFKC').toLowerCase() === expected.toLowerCase()
          : value === expected;
        const label = 'Blank ' + (i + 1) + ' · ';
        if (match) return label + 'Correct — “' + value + '”';
        return label + (value.trim() ? 'You wrote “' + value + '”' : 'Unanswered') + '. Expected “' + expected + '”.';
      }));
    }
    if (type === 'reorder') {
      return panel('Check neighbouring paragraphs', key.slice(0,-1).map((first,i) => {
        const next = key[i+1], pos = answer.indexOf(first);
        const pair = first + ' → ' + next;
        if (pos < 0) return pair + ' · Missing from your order.';
        if (answer[pos+1] === next) return pair + ' · Correct pair.';
        return pair + ' · You placed ' + first + (pos === answer.length-1 ? ' last.' : ' before ' + answer[pos+1] + '.');
      }));
    }
    if (!['mcma','mcsa','lmcma','lmcsa','hcs','smw','hiw'].includes(type)) return '';
    const highlights = type === 'hiw';
    const choices = highlights ? q.passage.split(/\s+/u) : q.choices;
    const indices = [...new Set([...key,...answer])].sort((a,b)=>a-b);
    if (!Array.isArray(choices) || !indices.every(i=>Number.isInteger(i) && typeof choices[i]==='string')) return '';
    const spoken = highlights && ref.text ? ref.text.trim().split(/\s+/u) : [];
    // A shifted transcript cannot identify a replacement at the same position.
    const aligned = highlights && spoken.length === choices.length &&
      choices.every((word,i)=>key.includes(i) || word===spoken[i]);
    return panel(highlights ? 'Check your highlights' : 'Check your choices', indices.map(i => {
      const selected = answer.includes(i), expected = key.includes(i);
      const status = !expected ? 'Incorrect selection' : selected ? 'Correct selection' : 'Missed';
      const label = (highlights ? 'Word ' : 'Option ') + (i+1) + ' · ' + status;
      const replacement = aligned && expected && spoken[i]!==choices[i] ? ' — the transcript says “' + spoken[i] + '”' : '';
      return label + ' — “' + choices[i] + '”' + replacement;
    }));
  }
  function imageFeedbackPanel(item, saved) {
    if (!item.feedback.imageFeedbackAvailable) return '';
    return '<section id="fm-image-feedback"><h4>Personalised image feedback</h4>'
      + (saved?.coaching ? imageSample.imageFeedback(saved.coaching, esc) : '<button type="button" class="portal-button" data-fm="image-feedback"'
        + (saved?.pending ? ' disabled' : '') + '>Get image feedback</button><p role="status">' + esc(saved?.pending ? 'Preparing image feedback…' : saved?.error || '') + '</p>') + '</section>';
  }
  function review(item, imageFeedback) {
    const q = item.question, ref = item.reference, feedback = item.feedback;
    const playerId = item.replaySegment && item.recordings.length === 1 &&
      item.recordings[0].ready && !item.recordings[0].reviewRequired && item.recordings[0].id === item.replaySegment
      ? 'fm-review-recording-' + item.replaySegment : undefined;
    const audio = q.audio ? '<button type="button" class="portal-button" data-fm="review-media" data-kind="prompt" data-asset="' + esc(q.audio.id) + '">Load question audio</button><div id="fm-review-prompt"></div>' : '';
    const sstReview = item.type === 'sst' && sstFeedback?.render({
      ...feedback.sstCoverage,
      response:answerText(item, item.answer),
      transcript:ref.text,
      highlights:ref.highlights,
      scores:item.status === 'assessed' ? item.scores : undefined,
      maxima:item.maxima,
      total:item.status === 'assessed' ? item.total : undefined,
      maximum:item.maximum,
      criterionFeedback:Object.fromEntries(feedback.criteria.map(row => [
        row.key, feedback.gated ? 'Review the task requirements.' : feedbackText(row.feedback)
      ])),
      status:item.status !== 'assessed' ? item.assessment.action || item.assessment.label
        : feedback.gated ? 'Review the task requirements and your response.' : feedbackText(feedback.overview),
      recordingHtml:audio
    });
    const image = q.image ? '<button type="button" class="portal-button" data-fm="review-media" data-kind="image" data-asset="' + esc(q.image.id) + '">Load question image</button><div id="fm-review-image"></div>' : '';
    const recordings = item.recordings.map(row => '<div><button type="button" class="portal-button" data-fm="review-media" data-kind="recording" data-segment="' + esc(row.id) + '"' + (row.ready ? '' : ' disabled') + '>Load your recording ' + row.number + '</button>' + (row.reviewRequired ? '<p>Recording needs teacher review.</p>' : row.ready ? '' : '<p>Recording still uploading.</p>') + '<div id="fm-review-recording-' + esc(row.id) + '"></div></div>').join('');
    const source = q.text || q.passage || q.prompt;
    const question = '<section><h4>Question</h4><p>' + esc(q.instruction) + '</p>' + (source ? '<div class="fm-review-text">' + esc(source) + '</div>' : '') + (q.choices ? list(q.choices.map((value, index) => (index + 1) + '. ' + value)) : '') + (q.items ? list(q.items.map(row => row.key + ': ' + row.text)) : '') + (q.bank ? '<p>Word bank: ' + esc(q.bank.join(' · ')) + '</p>' : '') + (q.options ? list(q.options.map((options, index) => 'Blank ' + (index + 1) + ': ' + options.join(' · '))) : '') + image + audio + '</section>';
    const scaledSpeaking = item.deliveryScale === 90;
    const header = '<article class="fm-review-item"><header><span class="fm-eyebrow">QUESTION ' + item.number + ' OF '+(item.questionCount||65)+' · ' + esc(item.questionCount===34&&item.section==='speaking-writing'?'Speaking tasks':sectionName(item.section)) + '</span><h3 tabindex="-1" id="fm-review-title">' + esc(item.label) + (item.title && item.title !== item.label ? ' · ' + esc(item.title) : '') + '</h3><p><span class="fm-badge">' + esc(item.assessment.label) + '</span> ' + (item.status === 'assessed' ? scaledSpeaking ? '' : item.total + '/' + item.maximum + ' marks' : item.status === 'excluded' ? item.assessment.code==='deadline-skipped'?'Skipped from scoring':'Excluded from scoring' : 'Assessment pending') + '</p>';
    const footer = '<footer><p>' + esc(item.practice.instruction) + '</p><a class="portal-button" href="' + esc(item.practice.path) + '">Practise this task</a></footer></article>';
    const recovered = item.recovered.length ? '<aside class="fm-recovery"><h4>Late recovered response · review required</h4><p>This evidence is saved separately. It has not replaced your timed answer or changed its marks.</p>' + item.recovered.map(row => '<div class="fm-review-text">' + esc(answerText(item, row.answer)) + '</div>').join('') + '</aside>' : '';
    const marks = Object.fromEntries(Object.entries(item.maxima||{}).map(([key,maximum])=>{
      const row=feedback.criteria.find(criterion=>criterion.key===key), label=scaledSpeaking?(row?.label||({content:'Content',pronunciation:'Pronunciation',fluency:'Fluency'})[key]||key):key;
      if(item.unavailableTraits?.includes(key))return [key,{label,value:'Not assessed',maximum:null}];
      const value=item.status==='assessed'?item.scores[key]:null;
      if(scaledSpeaking&&key==='content'&&imageSample?.contentMark){
        const display=imageSample.contentMark(value,maximum);
        return [key,{label,value:display.score,maximum:display.maximum}];
      }
      if(scaledSpeaking&&(key==='pronunciation'||key==='fluency')){
        if(feedback.gated)return [key,{label,value:'Not scored',maximum:null}];
        if(item.status==='assessed'&&row?.score90==null)return [key,{label,value:'Not assessed',maximum:null}];
        return [key,{label,value:row?.score90??null,maximum:90}];
      }
      return [key,{label,value,maximum}];
    }));
    const traitRow = () => layout.traits(Object.values(marks));
    const markLabel = row => {
      const mark=marks[row.key];
      return mark?.value==null?'Not assessed':mark.maximum==null?esc(mark.value):esc(mark.value)+'/'+esc(mark.maximum);
    };
    if (item.type === 'swt' && swtFeedback) {
      const key = 'full-' + item.id;
      const details = Object.fromEntries(feedback.criteria.map(row => [row.key,feedbackText(row.feedback)]));
      const traits = swtTraits?.render({ key, scores:item.scores, maxima:item.maxima, details, pending:item.status!=='assessed', gated:feedback.gated }) || traitRow();
      return header + '</header>' + swtFeedback.render(feedback.swt, Array.isArray(item.answer)?item.answer.join(' '):'', key,
        { passage:source||ref.text, instruction:q.instruction, sample:ref.teachingSample||ref.sample, plainSample:!!ref.teachingSample, traits }) + recovered + footer;
    }
    return header + (sstReview ? '' : traitRow()) + '</header>'
      + (sstReview || question + '<section><h4>Your saved response</h4>' + (['ra','rs','di','rl','asq','sgd','rts'].includes(item.type) ? (recordings || '<p>No recording is available for this item.</p>') + (item.transcript ? '<h5>Automatic transcript</h5><p>Speech recognition can omit or replace words. Check this text against your recording.</p><div class="fm-review-text">' + esc(item.transcript) + '</div>' : '') : '<div class="fm-review-text">' + esc(answerText(item, item.answer)) + '</div>') + '</section>')
      + recovered + imageFeedbackPanel(item, imageFeedback) + objectiveFeedback(item)
      + '<section>' + (sstReview ? '' : '<h4>Feedback</h4><p>' + esc(feedback.gated ? 'Review the task requirements and your response.' : feedbackText(feedback.overview)) + '</p>' + (feedback.criteria.length ? '<div class="fm-table-wrap"><table class="fm-table"><thead><tr><th scope="col">Criterion</th><th scope="col">Marks</th><th scope="col">Feedback</th></tr></thead><tbody>' + feedback.criteria.map(row => '<tr><th scope="row">' + esc(row.label) + '</th><td>' + markLabel(row) + '</td><td>' + criterionFeedback(row, feedback.gated, playerId, item.type) + '</td></tr>').join('') + '</tbody></table></div>' : ''))
      + (feedback.strengths.length ? '<h5>Strengths</h5>' + list(feedback.strengths) : '') + (feedback.improvements.length ? '<h5>Improvement areas</h5>' + list(feedback.improvements) : '')
      + (feedback.coverage.length ? '<h5>Content feedback</h5>' + feedback.coverage.map(row => '<p><strong>' + esc(row.status) + ':</strong> ' + esc(row.point) + (row.evidence ? ' · “' + esc(row.evidence) + '”' : '') + '<br>' + esc(row.feedback) + '</p>').join('') : '')
      + (feedback.corrections.length ? '<h5>Corrections</h5>' + list(feedback.corrections.map(row => '“' + row.phrase + '” → “' + row.correction + '”. ' + row.explanation)) : '')
      + (feedback.issues.length ? '<h5>Evidence and next changes</h5>' + feedback.issues.map(row => '<article class="fm-feedback-issue"><p><strong>' + esc(row.priority) + ' · ' + esc(row.trait) + '</strong></p><blockquote>' + esc(row.evidence) + '</blockquote><p>' + esc(row.explanation) + '</p><p>' + esc(row.suggestedChange) + '</p>' + '</article>').join('') : '')
      + (feedback.changes.some(row => row.kind !== 'correct') ? '<h5>Transcript differences</h5>' + list(feedback.changes.filter(row => row.kind !== 'correct').map(row => row.kind + ': ' + (row.expected || '(no reference word)') + ' → ' + (row.actual || '(omitted)'))) : '') + '</section>'
      + '<details class="fm-reference"><summary>Reference, answer key and sample response</summary>' + (ref.answers.length ? '<h4>Answer key</h4><div class="fm-review-text">' + esc(answerText(item, ref.answers)) + '</div>' : '') + (ref.acceptedAnswers.length ? '<h4>Accepted short answers</h4>' + list(ref.acceptedAnswers) : '')
      + (sstReview ? '<p>' + esc(q.instruction) + '</p>' : '')
      + (ref.explanation ? '<p>' + esc(ref.explanation) + '</p>' : '') + (ref.turns.length ? '<h4>Discussion transcript</h4>' + ref.turns.map(row => '<p><strong>' + esc(row[0]) + ':</strong> ' + esc(row[1]) + '</p>').join('') : !sstReview && ref.text && ref.text !== q.text ? '<h4>Reference text / transcript</h4><div class="fm-review-text">' + esc(ref.text) + '</div>' : '')
      + (ref.facts.length && !(sstReview && feedback.sstCoverage) ? '<h4>Reference ideas</h4>' + list(ref.facts) : '') + (ref.sample ? '<h4>Sample response</h4><div class="fm-review-text">' + (imageSample?.supports(item.type)?imageSample.render(ref.sample,esc,item.type):esc(ref.sample)) + '</div>' : '') + '</details>'
      + footer;
  }
  function selector(report, selected) {
    const selectedItem=report.items.find(item=>item.id===selected)||report.items[0];
    return layout.sectionTabs(layout.sectionFor(selectedItem.type,selectedItem.section))+'<div class="fm-review-navigation"><label for="fm-review-select">Review a question</label><select id="fm-review-select">' + report.items.map(item => '<option data-report-section="'+layout.sectionFor(item.type,item.section)+'" value="' + esc(item.id) + '"' + (item.id === selected ? ' selected' : '') + '>Q' + item.number + ' · ' + esc(item.label) + ' · ' + (item.status === 'assessed' && item.deliveryScale !== 90 ? item.total + '/' + item.maximum : esc(item.assessment.label)) + '</option>').join('') + '</select><div><button type="button" class="portal-button" data-fm="review-previous"' + (report.items[0].id === selected ? ' disabled' : '') + '>Previous</button><button type="button" class="portal-button" data-fm="review-next"' + (report.items.at(-1).id === selected ? ' disabled' : '') + '>Next</button></div></div>';
  }
  function page(report, selected) {
    const item=report.items.find(row=>row.id===selected)||report.items[0];
    const actions='<button type="button" class="portal-button" data-fm="reload">Saved attempts</button>';
    const saves='<section class="fm-report-actions"><p id="fm-report-media-status"'+(report.mediaPending?'':' hidden')+'>'+(report.mediaPending?'Saving '+report.mediaPending+' recording(s)… Keep this tab open.':'')+'</p><button type="button" class="portal-button" data-fm="retry"'+(report.mediaPending?'':' hidden')+'>Retry saves</button><button type="button" class="portal-button" data-fm="assessment-retry"'+(report.retryAvailable?'':' hidden')+'>Retry incomplete assessment</button><p id="fm-save-status" class="fm-sr" role="status"></p><p id="fm-notice" role="status"></p></section>';
    return layout.frame({key:'full-'+report.id,title:report.title,meta:'Submitted '+date(report.submittedAt)+' · '+duration(report.durationSeconds),actions,
      score:'<div id="fm-report-overview">'+overview(report)+'</div>',status:saves,
      answers:'<section class="fm-card"><h2>Question review</h2><div id="fm-review-navigation">'+selector(report,item.id)+'</div><div id="fm-review-detail">'+review(item)+'</div></section>',
      analysis:'<div id="fm-report-breakdown">'+breakdown(report)+'</div>',
      feedback:'<div id="fm-report-priorities">'+(priorities(report)||'<section class="fm-card"><h2>Your saved feedback</h2><p>Review a question to see your response, feedback and sample answer together.</p><button type="button" class="portal-button" data-mock-tab="answers">Review answers</button></section>')+'</div>'}).replace('class="ipr-heading"','class="ipr-heading fm-report-header"');
  }
  return { indexLabel, history, overview, priorities, breakdown, review, imageFeedbackPanel, selector, page };
});
