'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {example,written}=require('../practice-summary-examples');
const {studentPassage}=require('../swt-reference');
const {formFor}=require('../swt-form-policy');
const {individualQuestions}=require('../writing-lab');
const revisions=require('../content/practice-summary-examples.json');

test('Revisions belong to a current practice source and original sample only',()=>{
  const bank=[require('../passages.json'),require('../content/swt-legacy.json'),
    require('../content/swt-advanced.json'),require('../content/swt-advanced-revisions.json'),
    require('../content/user-swt-predictions').passages].flat().map(studentPassage);
  const applied=new Set();
  for(const q of bank){
    const sample=written(q).teachingSample;
    if(!sample || sample===q.teachingSample)continue;
    assert.equal(formFor(sample).score,1);
    assert.equal(written({...q,text:q.text+' changed'}).teachingSample,q.teachingSample);
    assert.equal(written({...q,teachingSample:'Edited'}).teachingSample,'Edited');
    applied.add(sample);
  }
  for(const q of individualQuestions.filter(q=>q.type==='sst')){
    const answer=example('sst',q);
    const length=answer.trim().split(/\s+/).length;
    assert(length>=50 && length<=70,q.title);
    if(answer===q.sample)continue;
    assert.equal(example('sst',{...q,text:q.text+' changed'}),q.sample);
    assert.equal(example('sst',{...q,sample:'Edited'}),'Edited');
    applied.add(answer);
  }
  assert.deepEqual(applied,new Set(Object.values(revisions)));
  assert(applied.size>0);
});
