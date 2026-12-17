'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cardsFor } = require('../writing-coach-cards');
const { gradeDictation } = require('../writing-lab-scoring');
const q = {type:'wfd', text:'Students improve their performance.'};
test('dictation uses published sequence alignment including the missing tail', () => {
  const answer = 'Students improve their';
  const r = gradeDictation(q,answer);
  const [c] = cardsFor(q,answer,r);
  assert.equal(c.source,q.text);
  assert.equal(c.quote,answer);
  assert.match(c.why,/performance.*word 4/);
  assert.deepEqual(cardsFor(q,answer,{...r,total:2}),[]);
  for (const [text,kind] of [[q.text,'strength'],['Students improve improve their performance','optional'],['','issue']])
    assert.equal(cardsFor(q,text,gradeDictation(q,text))[0].kind,kind);
});
test('essay evidence must match both the answer and prompt', () => {
  const q={type:'essay',text:'Should schools use exams?'};
  const f={trait:'grammar',evidence:{essayQuote:'could a good',promptQuote:'use exams'},explanation:'A verb is missing.',suggestedChange:'could be a good'};
  const r={total:25,maximum:26,scores:{grammar:1},maxima:{grammar:2},feedbackIssues:[
    {...f,evidence:{essayQuote:'ghost'}},{...f,evidence:{promptQuote:'ghost'}},f,f]};
  const answer='Exams could a good option.';
  const cards=cardsFor(q,answer,r);
  assert.equal(cards.length,1);
  assert.equal(cards[0].revision,f.suggestedChange);
  assert.equal(cards[0].source,'use exams');
  assert.deepEqual(cardsFor(q,answer,{...r,score_provisional:true}),[]);
});
test('full credit recognises strength and treats refinements as optional', () => {
  const r={total:9,maximum:9,errors:[{phrase:'big',correction:'large',explanation:'Alternative wording.'}]};
  assert.deepEqual(cardsFor({type:'swt'},'A big change.',r).map(c=>c.kind),['strength','optional']);
});
test('form gates stop coaching before further claims', () => {
  const r={total:0,maximum:12,gated:true,reasons:['Too short.']};
  assert.match(cardsFor({type:'sst'},'A talk.',r)[0].revision,/50–70/);
});
test('SST coaching uses validated partial coverage', () => {
  const r={total:11,maximum:12,scores:{content:3},maxima:{content:4},
    sstCoverage:{ideas:[{status:'partial',evidence:'echo',main:'Soft surfaces reduce echo.'}]}};
  assert.equal(cardsFor({type:'sst'},'There was an echo.',r)[0].quote,'echo');
});
test('content failure does not imply a form problem', () => {
  const r={total:0,maximum:9,gated:true,reasons:['The response does not convey the passage’s central message.']};
  const [c]=cardsFor({type:'swt',text:'Forecasters differ.'},'Forecasts are helpful.',r);
  assert.match(c.revision,/main point/);
  assert.doesNotMatch(c.revision,/words/);
});
test('use native essay error categories and separate harmless refinements',()=>{
  const r={total:25,maximum:26,scores:{grammar:1},maxima:{grammar:2},
    errors:[{type:'grammar',phrase:'can works',correction:'can work',explanation:'Use the base verb.'}],
    optionalRefinements:[{phrase:'very fast',correction:'quickly',explanation:'More concise.'}]};
  const cards=cardsFor({type:'essay'},'She can works very fast.',r);
  assert.deepEqual(cards.map(c=>c.kind),['issue','optional']);
});
