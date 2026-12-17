'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const {cap} = require('../rts-practice-content');
const {PRONSCORE_PROSODY_VERSION} = require('../speaking-delivery');
const {confirmed,SINGLE_REVIEW_V3} = require('../speaking-pearson-content');
const questions = require('../content/user-rts-20261124.json');

const cafe = questions.find(q=>q.id==='rts-user-20261124-86');
const tutorial = questions.find(q=>q.id==='rts-user-20261124-83');
const cafeResponse = "I'm interested in applying for a part-time job in the school cafe. I know the boss is looking for someone at work weekends require working experience which I actually currently lacking. However I am eager to learn and determined to work hard. I will say to get this chance. Thank you.";

function review(transcript, goalEvidence=transcript) {
  return {transcript,total:5,maximum:6,overview:'You achieved the goal.',strengths:['Clear goal.'],improvements:[],
    version:SINGLE_REVIEW_V3,recordingHash:'recording',contentReview:{marks:[5]},
    communicationAssessment:{level:'effective',form:'substantive',goalEvidence},
    pronunciation:{score:5},fluency:{score:4}};
}

test('The café response from the reported attempt is capped at 3 and remains confirmed for the same recording',()=>{
  const original=review(cafeResponse,"I'm interested in applying for a part-time job in the school cafe.");
  const result=cap(cafe,original);
  assert.equal(result.total,3);
  assert.equal(result.communicationAssessment.level,'limited');
  assert.match(result.overview,/most of your answer repeated/);
  assert.equal(result.improvements.length,1);
  assert.ok(cafeResponse.includes(result.quote));
  assert.deepEqual(result.contentReview,{marks:[3],modelMarks:[5]});
  assert.equal(result.modelSuggestedTotal,5);
  assert.ok(confirmed(result,{hash:'recording'},{singleReview:SINGLE_REVIEW_V3}));
  assert.equal(result.pronunciation,original.pronunciation);
  assert.equal(result.fluency,original.fluency);
  assert.equal(cap(cafe,result),result);
  assert.equal(original.total,5);
});

test('Repeating the tutorial situation with pronoun changes and courtesies is capped at 2',()=>{
  const transcript='Hello. I have a tutorial at 3 P.M. on Wednesday afternoon, but unfortunately there is a football match that I need to attend at the same time. I want to rearrange the time with the teacher. Thank you.';
  assert.equal(cap(tutorial,review(transcript)).total,2);
  assert.equal(cap(tutorial,review(transcript,'')).total,2);
  const request=transcript.replace('Thank you.','Could you move me to the Thursday group?');
  assert.equal(cap(tutorial,review(request,'Could you move me to the Thursday group?')).total,3);
});

test('A response with just over half its words copied is still capped at 3',()=>{
  const copied='You have a tutorial at 3 P.M. on Wednesday afternoon';
  const request='Would swapping me into the Thursday group work?';
  assert.equal(cap(tutorial,review(copied+'. '+request,request)).total,3);
});

test('Ordinary task vocabulary, original responses, low scores and other speaking tasks keep their marks',()=>{
  for(const [question,original] of [
    [cafe,review(cafe.sample)],
    [tutorial,review(tutorial.sample)],
    [cafe,{...review(cafe.text),total:1}],
    [{...cafe,type:'rl'},review(cafe.text)],
    [{type:'rts',text:'You can choose from Tuesday or Thursday.'},review('Thursday, please.')]
  ]) assert.equal(cap(question,original),original);
});

test('Recording-based practice persists and reopens the capped café score without a second review',async t=>{
  const express=require('express');
  const fs=require('node:fs/promises');
  const os=require('node:os');
  const path=require('node:path');
  const {randomUUID}=require('node:crypto');
  const {installSpeakingLab}=require('../speaking-lab');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'rts-prompt-reuse-'));
  const app=express();
  app.use(express.json());
  let contentCalls=0, deliveryCalls=0;
  const lab=installSpeakingLab(app,{
    directory,verifyToken:token=>token==='student'?token:null,getAccount:async()=>({}),
    gradePearsonContent:async (question,recording,options)=>{
      contentCalls++;
      assert.equal(question.id,cafe.id);
      assert.equal(question.text,cafe.text);
      assert.equal(options.practiceRts,true);
      return {...review(cafeResponse),version:options.singleReview,recordingHash:recording.hash,
        scoringMode:'ai',contentStatus:'assessed'};
    },
    deliveryAssessmentAvailable:true,
    azureComparisonAvailable:false,
    assessDelivery:async (_, {bandPolicy})=>{
      deliveryCalls++;
      assert.equal(bandPolicy,PRONSCORE_PROSODY_VERSION);
      return {deliveryProvider:'azure-speech-pronunciation',deliveryVersion:bandPolicy,
        // 95 stays in band 4 under both Azure and holistic pronunciation scoring (5 starts at 95.5 in holistic).
        pronunciation:{score:4,raw:95,pronScore:95},fluency:{score:5,raw:95,measure:'prosody'},
        deliveryEvidence:{sufficient:true}};
    }
  });
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async ()=>{
    await lab.waitForAssessments();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true});
  });
  const base='http://127.0.0.1:'+server.address().port+'/api/speaking/attempts';
  async function request(route,body,expected=200) {
    const recording=Buffer.isBuffer(body);
    const response=await fetch(base+route,{
      method:body===undefined?'GET':'POST',
      headers:{'x-session-token':'student','Content-Type':recording?'audio/webm':'application/json'},
      body:recording?body:JSON.stringify(body),signal:AbortSignal.timeout(2000)
    });
    assert.equal(response.status,expected);
    return response.json();
  }
  const id=randomUUID();
  await request('',{id,questionId:cafe.id});
  await request('/'+id+'/recording',Buffer.alloc(200,1));
  await request('/'+id+'/submit',{background:true},202);
  await lab.waitForAssessments();
  const saved=await lab.store.get('student',id);
  assert.equal(saved.result.total,3);
  assert.deepEqual(saved.result.contentReview,{marks:[3],modelMarks:[5]});
  const first=await request('/'+id);
  assert.equal(first.assessment.status,'complete');
  assert.equal(first.result.fluencyLabel,'Fluency');
  assert.deepEqual([first.result.total,first.result.pronunciation.score,first.result.fluency.score],[3,4,5]);
  assert.equal((await request(''))[0].result.total,3);
  await request('/'+id+'/submit',{background:true},202);
  await lab.waitForAssessments();
  assert.deepEqual((await request('/'+id)).result,first.result);
  assert.equal(contentCalls,1);
  assert.equal(deliveryCalls,1);
});
