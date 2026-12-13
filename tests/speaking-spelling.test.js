'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {align,exact,resultForClient}=require('../speaking-scoring');
const {deliveryEvidence}=require('../speaking-delivery');

test('Read Aloud retains transcript spelling while isolating genuine errors',()=>{
  const text='Students often review familiar notes because the material feels easy to recognise yet recognition is not the same as remembering information independently. Brief practice tests encourage learners to retrieve ideas from memory when followed by useful feedback.';
  const spoken=text.replace('recognise','recognize').replace('familiar','family and').replace('when','and');
  const r=exact({type:'ra',text},spoken);
  assert.equal(r.total,r.maximum-3);
  assert.deepEqual(r.changes.filter(c=>c.kind!=='correct'),[
    {kind:'insertion',actual:'family'},
    {kind:'replacement',expected:'familiar',actual:'and'},
    {kind:'replacement',expected:'when',actual:'and'}
  ]);
  assert.deepEqual(r.changes.find(c=>c.actual==='recognize'),{kind:'correct',expected:'recognise',actual:'recognize'});
});

test('Both Repeat Sentence policies and coverage accept regional spellings in either direction',()=>{
  const uk='Recognise organised analysing colour behaviour centre travelling programme defence';
  const us='Recognize organized analyzing color behavior center traveling program defense';
  for(const [text,spoken] of [[uk,us],[us,uk]]){
    const q={type:'rs',text};
    for(const orderedMatches of [true,false]){
      const result=exact(q,'um '+spoken+' hmm',{orderedMatches});
      assert.equal(result.total,3);
      assert.equal(result.matched,9);
    }
    assert.equal(deliveryEvidence(q,spoken,5).coverage,100);
  }
});

test('No broad suffix substitutions, tense changes or extra words are forgiven',()=>{
  for(const [a,b] of [['recognise','recognition'],['recognised','recognize'],['rise','rize'],['centre','centres'],['colour','color color'],['colour','']]){
    assert.equal(align(a,b).errors,1);
  }
});

test('Previously saved comparisons are corrected for display without mutating scores',()=>{
  const saved={total:4,changes:[{kind:'replacement',expected:'recognise',actual:'recognize'}]};
  const shown=resultForClient(saved);
  assert.equal(shown.changes[0].kind,'correct');
  assert.equal(shown.total,4);
  assert.equal(saved.changes[0].kind,'replacement');
});
