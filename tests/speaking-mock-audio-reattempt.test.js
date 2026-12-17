'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const bank=require('../content/speaking-mocks');

test('new attempts use the selected paper audio after same-script repairs without changing saved attempts',()=>{
  const types=new Set();
  for(const paper of bank.papers){
    const original={paperId:paper.id,questions:structuredClone(paper.questions),responses:[{recording:{hash:'saved'}}]};
    for(const q of original.questions.filter(item=>item.audioSource)){
      types.add(q.type);
      q.id='old-'+q.id;
      q.audioSource={folder:'speaking',id:q.id};
      q.audioSeconds=999;
      delete q.audioKey;
      delete q.promptAudioKey;
    }
    const before=structuredClone(original);
    const fresh=bank.reattemptQuestions(original);
    for(const [i,q] of paper.questions.entries()){
      if(!q.audioSource)continue;
      assert.deepEqual(fresh[i],q);
      assert.notEqual(fresh[i].audioSource,q.audioSource);
      assert.equal(bank.publicQuestion(fresh[i]).audioUrl,bank.publicQuestion(q).audioUrl);
    }
    assert.deepEqual(original,before);
  }
  assert.deepEqual([...types].sort(),['rl','rs','rts','sgd']);
});

test('same ID refreshes stale audio, while unrelated lectures and retired papers keep their snapshots',()=>{
  const paper=bank.papers[0],lecture=paper.questions.find(q=>q.type==='rl');
  const stale={...lecture,audioSeconds:1000,audioSource:{folder:'speaking',id:'retired'}};
  const unrelated={...stale,text:'A different lecture.'};
  assert.deepEqual(bank.reattemptQuestions({paperId:paper.id,questions:[stale,unrelated]}),[lecture,unrelated]);
  assert.deepEqual(bank.reattemptQuestions({paperId:'retired',questions:[stale]}),[stale]);
});
