'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {parseHTML} = require('linkedom');
const {review} = require('../public/full-mock-report');

function comparison(type, answer, answers, question={}, text='', status='assessed') {
  const item = {
    type, answer, status, question:{type,...question}, reference:{answers,text,acceptedAnswers:[],turns:[],facts:[]},
    recordings:[], recovered:[{answer:['UNVERIFIED']}], assessment:{label:status}, practice:{path:'/practice'},
    total:1, maximum:2, feedback:{criteria:[],strengths:[],improvements:[],coverage:[],corrections:[],issues:[],changes:[]}
  };
  const before = structuredClone(item);
  const {document} = parseHTML(review(item));
  assert.deepEqual(item,before);
  const panel = document.querySelector('.fm-answer-comparison');
  if (!panel) return [];
  assert.doesNotMatch(panel.textContent,/UNVERIFIED/);
  assert.equal(panel.querySelector('script,img,button,input'),null);
  return Array.from(panel.querySelectorAll('li'),row=>row.textContent);
}

test('Reading blanks use exact choices, listening blanks preserve the submitted spelling and ignore case',()=>{
  for (const type of ['dropdown','wordbank']) {
    const rows = comparison(type,['Trees','river'],['trees','river','climate']);
    assert.match(rows[0],/You wrote “Trees”. Expected “trees”/);
    assert.match(rows[1],/Correct/);
    assert.match(rows[2],/Unanswered. Expected “climate”/);
  }
  const rows = comparison('lfi',[' Ｔrees ','<img src=x>'],['trees','street']);
  assert.match(rows[0],/Correct.*Ｔrees/);
  assert.match(rows[1],/<img src=x>.*street/);
});

test('Reorder highlights adjacent pairs even when their absolute positions differ',()=>{
  const items = ['A','B','C','D'].map(key=>({key,text:'Paragraph '+key}));
  const rows = comparison('reorder',['C','D','A','B'],['A','B','C','D'],{items});
  assert.match(rows[0],/A → B · Correct pair/);
  assert.match(rows[1],/B → C · You placed B last/);
  assert.match(rows[2],/C → D · Correct pair/);
});

test('Choice tasks distinguish missed, incorrect and correct selections without repeating positions',()=>{
  const q = {choices:['One','Two','Three','Four']};
  for (const type of ['mcma','lmcma']) {
    const rows = comparison(type,[2,0,0],[0,1],q);
    assert.equal(rows.length,3);
    assert.match(rows[0],/Option 1 · Correct selection.*One/);
    assert.match(rows[1],/Option 2 · Missed.*Two/);
    assert.match(rows[2],/Option 3 · Incorrect selection.*Three/);
  }
  for (const type of ['mcsa','lmcsa','hcs','smw']) {
    assert.match(comparison(type,[],[0],q)[0],/Option 1 · Missed/);
    assert.deepEqual(comparison(type,[1],[0],q,'','pending'),[]);
  }
});

test('Incorrect words use exact positions and never guess transcript replacements after a shift',()=>{
  const q = {passage:'Birds visit birds today'};
  const rows = comparison('hiw',[0,2],[2,3],q,'Birds visit nests daily');
  assert.match(rows[0],/Word 1 · Incorrect selection/);
  assert.match(rows[1],/Word 3 · Correct selection.*birds.*nests/);
  assert.match(rows[2],/Word 4 · Missed.*today.*daily/);
  for (const transcript of ['Now birds visit nests daily','Now birds visit nests']) {
    assert.doesNotMatch(comparison('hiw',[2],[2,3],q,transcript).join(' '),/transcript says/);
  }
});

test('Dictation reveals the exact submitted-report reference without a second matching policy',()=>{
  assert.deepEqual(comparison('wfd',['One two'],[],{},'One one two.'),['One one two.']);
  assert.deepEqual(comparison('wfd',['One two'],[],{},'One one two.','excluded'),[]);
});
