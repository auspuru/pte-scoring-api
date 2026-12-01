'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const policy = require('../speaking-pearson-content');

const wav = Buffer.from('synthetic recording bytes');
const recording = {mime:'audio/wav',data:wav.toString('base64'),hash:createHash('sha256').update(wav).digest('hex')};
const convert = async () => ({wav,seconds:10});
const q = {type:'di',title:'University transport',facts:['Bus rides rose from 20 to 60.']};
const candidate = (total, p=4, quote='Bus rides jumped') => ({
  total,transcript:'Bus rides jumped from twenty to sixty.',quote,
  overview:'You gave the main change with both figures.',improvement:'Say which period the two figures describe.',
  pronunciation:{score:p,reason:'Your words were clear, with one weak word ending.',coaching:'Say rides slowly and let the last sound be heard.',
    evidence:[{kind:'score-impact',phrase:'rides',start:1.2,end:1.8,observation:'The last sound was weak.',impact:'The plural ending was harder to hear.'}]}
});

test('two independent audio reviews confirm task Content and separate pronunciation', async () => {
  const passes = [];
  const result = await policy.grade(q,recording,{convert,review:async input=>{
    assert.equal(input.wav,wav);
    assert.equal(input.question,q);
    assert.equal('previousReview' in input,false);
    passes.push(input.pass);
    return candidate(4);
  }});
  assert.deepEqual(passes,[1,2]);
  assert.equal(result.total,4);
  assert.equal(result.pronunciation.score,4);
  assert.equal(result.pronunciation.evidence[0].phrase,'rides');
  assert.equal(policy.confirmed(result,recording),true);
});

test('a third independent audio review resolves disagreement only when it corroborates a mark', async () => {
  const scores = [5,3,3];
  const result = await policy.grade(q,recording,{convert,review:async({pass})=>candidate(scores[pass-1])});
  assert.equal(result.total,3);
  assert.deepEqual(result.contentReview.marks,scores);
  const absent = await policy.grade(q,recording,{convert,review:async({pass})=>candidate([5,3,2][pass-1])});
  assert.equal(absent,null);
});

test('invented quotes, invalid hashes and unavailable audio cannot turn into confirmed Content',async()=>{
  assert.equal(await policy.grade(q,recording,{convert,review:async()=>candidate(6,4,'wind power')}),null);
  assert.equal(await policy.grade(q,{...recording,hash:'other'},{convert,review:async()=>assert.fail('invalid audio reached the reviewer')}),null);
  assert.equal(await policy.grade(q,recording,{convert,review:async()=>({...candidate(null),transcript:'',quote:''})}),null);
});

test('Read Aloud scores the wording heard, including replacements and additions',async()=>{
  const ra={type:'ra',text:'The library opens at nine.'};
  const result=await policy.grade(ra,recording,{convert,review:async()=>({...candidate(0),transcript:'The library closes at nine today.',quote:''})});
  assert.deepEqual([result.total,result.maximum],[3,5]);
  assert.match(result.overview,/closes.*opens/);
});

test('two supported off-topic reviews can confirm Content zero without guessing from the prompt',async()=>{
  const result=await policy.grade(q,recording,{convert,review:async()=>({...candidate(0),transcript:'I enjoy history.',quote:'I enjoy history.'})});
  assert.equal(result.total,0);
  assert.equal(policy.confirmed(result,recording),true);
});
