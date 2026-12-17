(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.EssayNextSteps=api;})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const maxima={content:6,form:2,grammar:2,spelling:2,vocabulary:2,linguistic:6,coherence:6};
 function plan(a={}){
  const text=String(a.essayText||a.response||''),scores=a.diagnosticScores||a.scores||{};
  if(a.feedbackVersion && Array.isArray(a.feedbackIssues)){
   const formCard=typeof scores.form==='number' && scores.form<2 ? [{id:'form',title:'Meet the essay form requirement',why:a.feedback?.form || 'Check the form of your response.',source:'',exercise:'Revise to 200–300 words of connected prose, preserving the ideas needed to answer the question.',check:'The response meets the form guidance and still answers the question.',model:''}] : [];
   const cards=[...formCard], seen=new Set();
   const open=a.feedbackIssues.filter(i=>i?.priority!=='optional' && i?.status==='open')
    .sort((x,y)=>(x.priority==='major'?0:1)-(y.priority==='major'?0:1));
   for(const i of open){
    const source=i.evidence?.essayQuote || '', prompt=i.evidence?.promptQuote || '';
    if(source ? !text.includes(source) : !prompt || !String(a.questionText||'').includes(prompt)) continue;
    const key=source || prompt;
    if(seen.has(key) || !i.suggestedChange) continue;
    seen.add(key);
    const language=['grammar','spelling'].includes(i.trait);
    cards.push({id:i.id,issueId:i.id,title:'Practise '+String(i.code||i.trait).replace(/_/g,' '),
     why:i.explanation,source,prompt:source?'':prompt,
     exercise:language?'Rewrite the quoted wording from memory. Then compare it with the correction.':i.suggestedChange,
     check:language?'Read the full sentence again. Does the correction keep your intended meaning?':
       prompt?'Can you point to the sentence that answers this part of the question?':'Does the revision clarify this point while preserving your position?',
     model:language?i.suggestedChange:''});
    if(cards.length===2) break;
   }
   return cards;
  }
  const errors=(a.errors||[]).filter(e=>e&&e.phrase&&text.includes(e.phrase)&&e.correction&&e.correction!==e.phrase);
  const missing=(a.promptCoverage||[]).find(c=>['missing','partial','not_addressed'].includes(c.status));
  const sentence=text.match(/[^.!?\n]+[.!?]?/g)?.map(s=>s.trim()).find(s=>s.split(/\s+/).length>=6)||text.trim().slice(0,350);
  const example=id=>{
   const field={vocabulary:'vocabularyExamples',range:'linguisticExamples',development:'developmentEvidence'}[id];
   const quotes=a.scoringEvidence?.[field];
   return Array.isArray(quotes) ? quotes.find(q=>typeof q==='string' && q.trim() && text.includes(q))||'' : sentence;
  };
  const cards=[];
  const add=(id,title,why,exercise,check,model='',source=example(id))=>cards.push({id,title,why,source,exercise,check,model});
  const known=k=>typeof scores[k]==='number'&&Number.isFinite(scores[k]);
  if(known('form')&&scores.form<2)add('form','Meet the essay length requirement','Your form result needs attention before polishing the argument.','Check your word count. If under 200 words, develop one relevant paragraph with a reason and a concrete example. If over 300, remove repeated points and unnecessary introductions.','The revised essay is 200–300 words and still answers every required part.','', '');
  if(missing)add('coverage','Answer the missing part of the question','The reviewer found a prompt requirement that is not fully addressed: '+missing.requirement,'Write one sentence directly answering this requirement, one explaining why, and one giving a relevant situation. Then add them to the appropriate paragraph.','All three sentences address the quoted requirement without drifting to another topic.','',missing.evidence&&text.includes(missing.evidence)?missing.evidence:'');
  if(known('content')&&scores.content===0&&!missing)add('relevance','Make your answer relevant','Your content assessment indicates that the response does not meaningfully answer the task.','Underline the question’s topic and instruction. Write a direct answer in one sentence, then list two reasons that support that answer. Use this outline to rebuild the essay.','Your answer responds to the actual instruction and both reasons concern the topic.','', '');
  const meaning=errors.find(e=>e.impact==='meaning'),grammar=meaning||errors.find(e=>e.type!=='spelling'),spelling=errors.find(e=>e.type==='spelling');
  if(grammar)add('grammar','Repair one sentence accurately',grammar.explanation||'The assessment flagged this exact wording in your response.','Rewrite the quoted wording before opening the correction. Then write two new sentences using the same corrected pattern. For agreement errors, underline the subject and match its verb.','Your revision preserves the meaning; both new sentences use the pattern accurately.',grammar.correction,grammar.phrase);
  if(spelling)add('spelling','Remember a spelling correction',spelling.explanation||'A spelling error was identified in your essay.','Look at the correction, say the word, cover it and write it from memory. Use it in one sentence, then check it again tomorrow.','You can spell the word correctly without looking at the model.',spelling.correction,spelling.phrase);
  const candidates=Object.keys(maxima).filter(k=>!['form','grammar','spelling'].includes(k)&&known(k)&&scores[k]<maxima[k]).sort((x,y)=>(1-scores[y]/maxima[y])-(1-scores[x]/maxima[x]));
  for(const key of candidates){
   if(key==='vocabulary')add('vocabulary','Make your wording more precise','Your vocabulary result suggests that word choice needs attention. Use the reviewer’s comment to select an awkward or repeated phrase: '+String(a.feedback?.vocabulary||''),'Choose one phrase from your paragraph. Replace it with a natural phrase that expresses exactly what you mean. Write two fresh sentences using the new phrase; do not replace every repeated word with a synonym.','The new phrase fits the meaning in all three sentences and sounds natural.','For work: “improve productivity”. For a person’s feelings: “feel calmer”. These are examples, not corrections to your sentence.');
   if(key==='linguistic')add('range','Connect ideas in different ways','Your language-range result leaves room to express relationships more clearly.','Take two connected statements from your essay. Combine them using because (cause), if (condition) or although (contrast). Write two versions, then choose the relationship that fits your argument.','The connection is logical, grammar is accurate, and the original meaning is preserved.','The office is crowded. Employees struggle to concentrate. → Employees may struggle to concentrate because the office is crowded.');
   if(key==='content'||key==='coherence')add('development','Develop one point with a clear example','Your '+(key==='content'?'content':'organisation and development')+' result suggests that an argument needs stronger support.','Rewrite one body paragraph in four steps: point → why it happens → a specific everyday situation → how that situation supports your answer. Use familiar language; a named study is not compulsory.','A reader can explain how your example supports the point. Each sentence adds useful information.','Small offices can make concentration difficult. Nearby conversations interrupt work. For example, someone checking records may lose their place when colleagues talk beside them. Separate discussion areas can reduce these interruptions.');
  }
  if(!cards.length)add('transfer','Check that you can use the skill independently','No specific repair priority was identified in the available assessment.','Choose a different essay question. Plan two relevant points and develop one paragraph without looking at a sample. Check it against the original question.','The paragraph answers the new question with a clear reason and example.','', '');
  const unique=[...new Map(cards.map(c=>[c.id,c])).values()];
  // One primary focus plus at most one supporting exercise.
  return unique.slice(0,2);
 }
 function render(a){if(a.feedbackVersion && !plan(a).length)return '';return '<section class="essay-next-steps" aria-label="Personalised essay next steps"><h3>Your next step — practise before another full essay</h3><p>Use these exercises to repair your answer. They are practice activities, not another score.</p>'+plan(a).map((c,i)=>'<article><h4>'+(i?'Then: ':'Start here: ')+esc(c.title)+'</h4><p>'+esc(c.why)+'</p>'+(c.prompt?'<p><strong>Question wording</strong> “'+esc(c.prompt)+'”</p>':'')+(c.source?'<p><strong>Your wording:</strong> “'+esc(c.source)+'”</p>':'')+'<p><strong>Do this:</strong> '+esc(c.exercise)+'</p><label>Your practice response<textarea rows="4" maxlength="2000" placeholder="Try the exercise in your own words"></textarea></label>'+(c.model?'<details><summary>Show a correction or simple demonstration after trying</summary><p>'+esc(c.model)+'</p></details>':'')+'<p><strong>Check your work:</strong> '+esc(c.check)+'</p></article>').join('')+'<p>Apply the change to your essay, then use “Revise this essay” or try a new question. Progress means using the skill independently; these exercises do not guarantee a score increase.</p></section>';}
 return {plan,render};
});
