'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {responseEvidence}=require('../public/speaking-sample');
const {exact}=require('../speaking-scoring');

test('reference rehearsal quotes the actual saved alignment without changing a mark',()=>{
  const q={type:'ra',text:'Students can book the library today.'};
  const text='Students can book a library today.';
  const content=exact(q,text),before=structuredClone(content);
  const html=responseEvidence(q,content,text);
  assert.match(html,/Students can book <mark>the<\/mark> library today/);
  assert.match(html,/Students can book a library today/);
  assert.deepEqual(content,before);
  assert.equal(responseEvidence(q,content,'A different transcript.'),'');
  assert.equal(responseEvidence({...q,text:'Another reference.'},content,text),'');
  assert.equal(responseEvidence(q,exact(q,q.text),q.text),'');
});

test('saved repeat alignment tolerates peripheral speech and preserves reference spelling',()=>{
  const reference='We visit the theatre tonight.';
  const q={type:'rs',reference,text:reference};
  const text='um We visit theater tonight please';
  const result=exact(q,text,{orderedMatches:true});
  const html=responseEvidence(q,result,text);
  assert.match(html,/We visit <mark>the<\/mark> theatre tonight/);
  assert.match(html,/We visit theater tonight/);
  assert.doesNotMatch(html,/please/);
});

test('open response quotes require literal saved evidence and escape all displayed text',()=>{
  const q={type:'sgd'},saved={total:4,quote:'two speakers'},text='I heard <b> two speakers agree today';
  const html=responseEvidence(q,saved,text);
  assert.match(html,/&lt;b&gt; <mark>two speakers<\/mark> agree today/);
  assert.match(html,/another speaker/);
  for(const status of [{quote:'everyone agreed'},{score_provisional:true},{total:null},{scoringMode:'local'},{needs_semantic_review:true}]){
    assert.equal(responseEvidence(q,{...saved,...status},text),'');
  }
});
