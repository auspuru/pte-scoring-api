'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const ui=require('../public/listening-tasks');
const {mocks}=require('../content/listening-mocks');
const {gradeDictation}=require('../writing-lab-scoring');

test('Blank review uses spoken context and respects full-width equivalents',()=>{
  const q={type:'lfi',passage:'Observe [[1]] over several [[2]].',answers:['birds','days']};
  const html=ui.review(q,JSON.stringify(['ｂｉｒｄｓ','day']));
  assert.match(html,/studio-correct/);
  assert.match(html,/end of the word/);
  assert.match(html,/birds over several days\./);
  assert.doesNotMatch(ui.review(q,'["<script>"]'),/<script>/);
});
test('Mismatch and multiple answer feedback separates missed and unnecessary choices',()=>{
  const q={type:'hiw',passage:'They read alone today',text:'They read together today',answers:[2]};
  assert.match(ui.review(q,'[0]'),/They read together today/);
  const choices={type:'lmcma',choices:['a','b','c'],answers:[1,2]};
  const html=ui.review(choices,'[0,0,1]');
  assert.match(html,/Correct selections 1.*1 missed · 1 unnecessary/);
  assert.match(html,/down to zero/);
});
test('Single-choice and summary replay cues quote the original, escaped transcript',()=>{
  for(const type of ['lmcsa','hcs']){
    const q={type,choices:['Study groups','Weekly revision'],text:'Weekly revision <script> helps.',answer:1};
    assert.match(ui.review(q,'[0]'),/Weekly revision &lt;script&gt; helps/);
    assert.doesNotMatch(ui.review(q,'[0]'),/<script>/);
  }
});
test('Missing words review links the ending to its original lead-in only after submission',()=>{
  const q=mocks[0].questions.find(q=>q.type==='smw');
  assert.match(ui.review(q,'[]'),/mistaken for <b>a successful intervention/);
  assert.doesNotMatch(ui.render(q,'[]'),/correct ending|mistaken for/);
});
test('Dictation feedback checks order, extras, repetitions and normalized words against portal matching',()=>{
  for(const [text,answer] of [['We meet on Friday','We on meet Friday'],['We meet now','We meet meet now'],
    ["She’s a part-time tutor","She's a part-time tutor"],['Each class starts early','']]){
    const html=ui.wordDiff(text,answer);
    assert.equal((html.match(/class="match"/g)||[]).length,gradeDictation({text},answer).total);
  }
  assert.match(ui.wordDiff('We meet on Friday','We on meet Friday'),/where it belongs/);
  assert.match(ui.wordDiff('We meet now','We meet meet now'),/removing the extra words/);
  assert.match(ui.wordDiff('Each class starts early',''),/Listen again for “each class starts early”/);
});
