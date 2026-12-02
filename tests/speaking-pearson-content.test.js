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

test('the new content-only review sends one request and accepts only a recording-matched single-review result', async () => {
  let calls=0;
  const result=await policy.grade(q,recording,{convert,apiKey:'fixture',singleReview:true,request:async(_,init)=>{
    calls++;
    const body=JSON.parse(init.body);
    assert.deepEqual(body.tools[0].function.parameters.required,['content']);
    const {pronunciation,...content}=candidate(4);
    return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{
      name:body.tools[0].function.name,arguments:JSON.stringify({content})
    }}]}}]})};
  }});
  assert.equal(calls,1);
  assert.equal(result.total,4);
  assert.equal(result.pronunciation,undefined);
  assert.equal(policy.confirmed(result,recording,{singleReview:true}),true);
  assert.equal(policy.confirmed(result,recording),false);
  assert.equal(policy.confirmed(result,{hash:'other'},{singleReview:true}),false);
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


test('Speaking Mock 10 scores the six reported Repeat Sentences from independently transcribed words',async()=>{
  const {reviewPearsonContent} = require('../speaking-mock-jobs');
  const {papers} = require('../content/speaking-mocks');
  const questions = papers.find(paper=>paper.id==='speaking-mock-10').questions;
  for (const index of [9,11,14,15,17,19]) {
    const question = questions[index];
    assert.equal(question.type,'rs');
    const transcript = question.text.split(/\s+/).slice(0,-1).join(' ');
    const review = async()=>({...candidate(3),transcript,quote:''});
    const grade = (q,audio,options)=>policy.grade(q,audio,{...options,convert,review});
    assert.equal(await grade(question,recording),null);
    const result = await reviewPearsonContent(question,recording,grade);
    assert.deepEqual([result.total,result.maximum],[2,3]);
    assert.deepEqual(result.contentReview.marks,[2,2]);
    assert.equal(result.transcript,transcript);
    assert.equal(policy.confirmed(result,recording),true);
  }
});

test('Speaking Mock Repeat Sentence retains the unusable audio and agreement gates',async()=>{
  const {reviewPearsonContent} = require('../speaking-mock-jobs');
  const question = {type:'rs',text:'The library always opens early on weekdays.'};
  const heard = (total,transcript)=>({...candidate(total),transcript,quote:''});
  const grade = review=>(q,audio,options)=>policy.grade(q,audio,{...options,convert,review});
  const exact = await reviewPearsonContent(question,recording,grade(async()=>heard(0,question.text)));
  assert.equal(exact.total,3);
  const unusable = await reviewPearsonContent(question,recording,grade(async()=>heard(null,'')));
  assert.equal(unusable,null);
  const empty = await reviewPearsonContent(question,recording,grade(async()=>heard(0,'')));
  assert.equal(empty,null);
  const disagreement = await reviewPearsonContent(question,recording,grade(async({pass})=>
    heard(0,[question.text,'The library always opens','I enjoy history.'][pass-1])));
  assert.equal(disagreement,null);
  const missingReference = await reviewPearsonContent({type:'rs'},recording,grade(async()=>heard(0,question.text)));
  assert.equal(missingReference,null);
});
