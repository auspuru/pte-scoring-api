'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const express = require('express');
const {installSpeakingLab} = require('../speaking-lab');
const pearson = require('../speaking-pearson-content');
const fluency = require('../speaking-fluency');
const imageFeedback = require('../speaking-practice-image-feedback');

const recordingBytes = Buffer.alloc(200,7);
const recording = {hash:createHash('sha256').update(recordingBytes).digest('hex'),
  data:recordingBytes.toString('base64'),mime:'audio/wav'};
const labId = 'di-pred-3000542';
const mapId = 'di-pred-3000589';
const labWords = 'They are doing a chemistry experiment, could be a biology experiment as well. The other student is looking into her experiment very carefully.';
const mapWords = 'The far north is hot and humid. The central zone has hot dry summer or cold winter.';

function savedResult(transcript,total,overview) {
  return {version:pearson.VERSION,recordingHash:recording.hash,contentReview:{marks:[total,total]},
    transcript,total,maximum:6,overview,quote:transcript,improvements:[overview],
    pronunciation:{score:4,maximum:5},fluency:{score:3,maximum:5,fluencyPolicy:fluency.VERSION}};
}

test('Practice DI uses visible image evidence on scoring and feedback-only refresh', async t=>{
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'speaking-image-feedback-'));
  const app = express();
  app.use(express.json());
  let audioReviews=0, coachingReviews=0, invalidCoaching=true;
  const service = installSpeakingLab(app,{directory,verifyToken:()=> 'fixture',getAccount:async()=>({}),
    deliveryAssessmentAvailable:false,azureComparisonAvailable:false,
    gradePearsonContent:async (q,audio,options)=>{
      audioReviews++;
      assert.equal(q.id,labId);
      assert.equal(options.singleReview,pearson.SINGLE_REVIEW_VERSION);
      const {pronunciation:ignoredPronunciation,fluency:ignoredFluency,...content}=savedResult(labWords,4,'The description needs detail beyond the obvious.');
      return {...content,version:pearson.SINGLE_REVIEW_VERSION,recordingHash:audio.hash,contentReview:{marks:[4]}};
    },
    reviewFluency:async()=>({score:5,reason:'Clear connected speech.',coaching:'Keep each idea together.',evidence:[]}),
    callModel:async(prompt,{question,transcript})=>{
      coachingReviews++;
      assert.equal(question.type,'di-feedback');
      assert.match(prompt,/spatial positions and visible interactions/);
      assert.match(prompt,/without the specific place name or legend colour/);
      const lab=transcript===labWords;
      assert.equal(transcript,lab?labWords:mapWords);
      assert.match(prompt,lab?/leans in and looks toward the glassware/:/warm winters.*cold winters/);
      return {total:6,rewrite:'Unsupported model prose is ignored.',
        strength:{quote:lab?'looking into her experiment very carefully':'The far north is hot and humid.',fact:lab?2:1},
        change:{quote:lab?'could be a biology experiment as well':invalidCoaching?'an invented learner quote':'hot dry summer or cold winter',
          fact:lab?1:2,reason:lab?'unverified':'accuracy'}};
    }
  });
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{
    await service.waitForAssessments();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true});
  });
  async function request(route,body,contentType='application/json') {
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/speaking${route}`,{
      method:body===undefined?'GET':'POST',headers:{'content-type':contentType},
      body:Buffer.isBuffer(body)?body:JSON.stringify(body)
    });
    assert.equal(response.status,200);
    return response.json();
  }
  const lab=`/attempts/${randomUUID()}`;
  await request('/attempts',{id:lab.split('/').at(-1),questionId:labId});
  await request(lab+'/recording',recordingBytes,'audio/wav');
  const assessed=await request(lab+'/submit',{});
  assert.equal(assessed.result.total,4);
  assert.equal(assessed.result.coachingStatus,'assessed');
  assert.match(assessed.result.coaching.strength.why,/looks toward the glassware/);
  assert.match(assessed.result.coaching.changes[0].rewrite,/flask with blue liquid/);
  assert.doesNotMatch(JSON.stringify(assessed.result),/beyond the obvious|Unsupported model prose/);

  const mapIdSaved=randomUUID();
  const map=`/attempts/${mapIdSaved}`;
  const old=savedResult(mapWords,5,'You missed Tasmania and the colour legend.');
  await service.store.update('fixture',mapIdSaved,()=>({id:mapIdSaved,questionId:mapId,status:'submitted',
    fluencyPolicy:fluency.VERSION,recording,transcript:mapWords,result:old}));
  const opened=await request(map);
  assert.equal(opened.result.total,5);
  assert.doesNotMatch(JSON.stringify(opened.result),/Tasmania|colour legend/);
  assert.equal(coachingReviews,1,'Opening a saved report does not request AI coaching');

  const rejected=await request(map+'/submit',{refreshDescribeFeedback:true});
  assert.equal(rejected.result.coachingStatus,'unavailable');
  assert.equal(rejected.result.coaching,undefined);
  assert.equal(coachingReviews,4,'A rejected feedback request gets two automatic repairs.');
  invalidCoaching=false;
  const refreshed=await request(map+'/submit',{refreshDescribeFeedback:true});
  assert.equal(refreshed.result.coachingStatus,'assessed');
  assert.equal(refreshed.result.total,5);
  assert.equal(refreshed.result.pronunciation.score,4);
  assert.equal(refreshed.result.fluency.score,3);
  assert.equal(refreshed.result.coaching.changes[0].quote,'hot dry summer or cold winter');
  assert.deepEqual((await service.store.get('fixture',mapIdSaved)).recording,recording);
  await request(map+'/submit',{refreshDescribeFeedback:true});
  assert.equal(audioReviews,1);
  assert.equal(coachingReviews,5);
});

test('Every DI bank reference and frozen mock image supports visible-evidence feedback',async()=>{
  const {manifest,apply}=require('../di-reference');
  const bank=require('../content/speaking-bank');
  const speakingMocks=require('../content/speaking-mocks');
  const {loadPaper,registeredPapers}=require('../full-mock/paper');
  const mockOnly=[...require('../content/speaking-mocks-web-images.json'),...require('../content/speaking-mock-4-user-images-20261111.json'),
    ...require('../content/speaking-mock-5-web-images-20261111.json')].map(apply);
  const questions=[...bank.questions.filter(q=>q.type==='di'),...mockOnly];
  assert.deepEqual(questions.map(q=>q.id).sort(),Object.keys(manifest.entries).sort());
  const speaking=speakingMocks.papers.flatMap(p=>p.questions.filter(q=>q.type==='di'));
  const full=registeredPapers().map(spec=>loadPaper(spec.id,spec.version)).flatMap(p=>p.questions.map(c=>c.question).filter(q=>q.type==='di'));
  for(const q of [...questions,...speaking,...full]){
    const {facts,optionalFactIndices,sourceLimit}=imageFeedback.evidence(q);
    const first=facts.findIndex((fact,i)=>fact.trim()&&!optionalFactIndices.includes(i));
    assert(first>=0,`${q.id} needs at least one visible main fact`);
    assert(optionalFactIndices.every(i=>Number.isInteger(i)&&i>=0&&i<facts.length),q.id);
    assert.equal(sourceLimit,manifest.entries[q.imageReference?.questionId]?.assessmentAvailability?.reason,q.id);
    const exact=facts[first];
    const quote='There is information in this image.';
    const valid=await imageFeedback.review(q,exact,async()=>({strength:{quote:exact,fact:first},change:null}));
    assert.equal(valid?.strength?.quote,exact,q.id);
    assert.deepEqual(valid.changes,[],q.id);
    const revision=await imageFeedback.review(q,quote,async()=>({strength:null,change:{quote,fact:first,reason:'selection',rewrite:'Invented detail'}}));
    assert.equal(revision?.changes[0]?.rewrite,exact,q.id);
    const invalid=await imageFeedback.review(q,quote,async()=>({strength:null,change:{quote,fact:facts.length,reason:'accuracy'}}));
    assert.equal(invalid,null,q.id);
    const redundant=await imageFeedback.review(q,exact,async()=>({strength:null,change:{quote:exact,fact:first,reason:'accuracy'}}));
    assert.equal(redundant,null,q.id);
    if(optionalFactIndices.length){
      const optional=await imageFeedback.review(q,quote,async()=>({strength:null,change:{quote,fact:optionalFactIndices[0],reason:'selection'}}));
      assert.equal(optional,null,q.id);
    }
  }
});

test('The feedback provider receives the audited source and correction prose comes from that source',async()=>{
  const question=require('../content/speaking-bank').questions.find(q=>q.id==='di-upload-20261117-193');
  const words='The winter conditions are the same in both places.';
  const {createMockContentAssessment}=require('../mock-content-assessment');
  const model=createMockContentAssessment({apiKey:'fixture',fetch:async(_url,request)=>{
    const body=JSON.parse(request.body);
    assert.equal(body.text.format.type,'json_object');
    assert.equal(body.store,false);
    assert.match(body.input[0].content,/The belt has warm winters, while the central zone has cold winters/);
    return {ok:true,json:async()=>({status:'completed',output:[{type:'message',status:'completed',
      content:[{type:'output_text',text:JSON.stringify({strength:null,change:{quote:words,fact:2,reason:'accuracy',rewrite:'Invented data'}})}]}]})};
  }});
  const coaching=await imageFeedback.review(question,words,model.speaking);
  assert.equal(coaching.changes[0].rewrite,imageFeedback.evidence(question).facts[2]);
  assert.doesNotMatch(JSON.stringify(coaching),/Invented data|Tasmania/);
  const otherImage={...question,imageReference:{...question.imageReference,source:{sha256:'different-image'}}};
  assert.equal(imageFeedback.example(otherImage),question.sample);
});
