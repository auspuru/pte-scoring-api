'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const feedback=require('../public/essay-feedback');
const steps=require('../public/essay-next-steps');
const essayText='People need time to learn new skills. Longer practice helps <students> improve.';
const issue={status:'open',id:'gap',trait:'coherence',priority:'major',code:'development_gap',
  evidence:{essayQuote:'Longer practice'},explanation:'Explain the link.',suggestedChange:'Describe how practice helps.'};

test('practice and mock score rows show exact trait examples once and preserve saved marks',()=>{
  for(const input of [{essayText},{response:essayText}]){
    const a={...input,scores:{grammar:2,linguistic:5,coherence:5},scoringEvidence:{
      developmentEvidence:['Not in this essay','Longer practice'],grammarExamples:['Longer practice','<students>'],linguisticExamples:['Stale evidence']}};
    const copy=structuredClone(a);
    const html=feedback.renderScoreBreakdown(a);
    assert.equal(html.match(/Longer practice/g).length,1);
    assert.match(html,/&lt;students&gt;/);
    assert.doesNotMatch(html,/Not in this essay|Stale evidence|<students>/);
    assert.deepEqual(a,copy);
  }
});
test('stale and repeated drills are skipped while missing requirements use prompt wording',()=>{
  const a={essayText,feedbackVersion:feedback.VERSION,questionText:'How can people learn? Discuss costs.',
    feedbackIssues:[{...issue,evidence:{essayQuote:'Different draft'},explanation:'Stale feedback'}, issue,issue,
    {...issue,id:'costs',code:'missing_requirement',evidence:{promptQuote:'Discuss costs.'}}],
    errors:[{phrase:'Different draft',correction:'Wrong correction'}]};
  assert.deepEqual(steps.plan(a).map(c=>c.id),['gap','costs']);
  assert.match(steps.render(a),/Question wording.*Discuss costs/);
  assert.doesNotMatch(feedback.render(a),/Stale feedback|Wrong correction/);
  assert.equal(steps.plan({...a,questionText:'Another question'}).length,1);
});
test('legacy vocabulary exercise targets reviewed wording instead of the opening sentence',()=>{
  assert.equal(steps.plan({essayText,scores:{vocabulary:1},scoringEvidence:{vocabularyExamples:['Longer practice']}})[0].source,'Longer practice');
});
