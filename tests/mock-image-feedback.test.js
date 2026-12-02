'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { installSpeakingMock, present } = require('../speaking-mock');
const { installFullMock } = require('../full-mock/api');
const { loadPaper } = require('../full-mock/paper');
const { buildReport } = require('../full-mock/report');
const { snapshot } = require('../full-mock/assessment');
const { inputHash } = require('../full-mock/aggregation');
const { result, zero } = require('../full-mock/adapters');
const session = require('../full-mock/session');

const oldAdvice = 'Invent a more nuanced explanation of what caused the change.';
const auth = { verifyToken:value=>value || null, getAccount:async()=>({role:'user'}) };

async function fixture(t, install) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mock-image-feedback-'));
  const app = express();
  app.use(express.json());
  const service = install(app, directory);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{
    await service.stop();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(directory, {recursive:true, force:true});
  });
  async function post(route, owner='alice') {
    const response = await fetch('http://127.0.0.1:'+server.address().port+route,
      {method:'POST',headers:{'x-session-token':owner,'content-type':'application/json'},body:'{}'});
    return {status:response.status, body:await response.json()};
  }
  return {store:service.store,post};
}

test('Speaking Mock image coaching uses the submitted item and transcript without altering saved grades',async t=>{
  const paper = require('../content/speaking-mocks').papers[0];
  const index = paper.questions.findIndex(q=>q.type==='di');
  const q = paper.questions[index], transcript = 'The chart compares average rainfall in inches in four cities.';
  let providerCalls = 0;
  const f = await fixture(t,(app,directory)=>installSpeakingMock(app,{...auth,directory,azureAvailable:false,
    callModel:async(prompt,context)=>{
      providerCalls++;
      assert.equal(context.transcript,transcript);
      assert.ok(prompt.includes(q.facts[0]));
      return {strength:{quote:transcript,fact:0},change:null};
    }}));
  const attempt = {id:randomUUID(),paperId:paper.id,questions:paper.questions,responses:paper.questions.map(()=>({skipped:true})),
    status:'submitted',questionCount:paper.questionCount,index:paper.questions.length,grading:{status:'complete'}};
  attempt.responses[index] = {transcript,recording:{hash:'saved-recording',data:'fixture'},
    azure:{status:'assessed',pronunciation:{score:4},fluency:{score:3}},
    content:{total:5,maximum:6,scoringMode:'ai',contentStatus:'assessed',overview:oldAdvice,improvements:[oldAdvice],strengths:[oldAdvice]}};
  await f.store.update('alice',attempt.id,()=>attempt);
  const response = present(attempt).responses[index];
  assert.equal(response.imageFeedbackAvailable,true);
  assert.equal(response.content.total,5);
  assert.doesNotMatch(JSON.stringify(present(attempt)),new RegExp(oldAdvice));
  assert.equal(providerCalls,0);
  const route = '/api/speaking-mocks/attempts/'+attempt.id+'/review/';
  assert.equal((await f.post(route+index+'/image-feedback','bob')).status,404);
  assert.equal((await f.post(route+'1/image-feedback')).status,404);
  assert.equal((await f.post(route+(index+1)+'/image-feedback')).status,409);
  const reviewed = await f.post(route+index+'/image-feedback');
  assert.equal(reviewed.status,200);
  assert.deepEqual(Object.keys(reviewed.body),['coaching']);
  assert.equal(reviewed.body.coaching.strength.quote,transcript);
  assert.equal(providerCalls,1);
  assert.deepEqual(await f.store.get('alice',attempt.id),attempt);

  const gated = await f.store.update('alice',attempt.id,saved=>{
    saved.responses[index].content.total=0;
    return saved;
  });
  assert.equal(present(gated).responses[index].content.overview,'This answer received no Content marks.');
  assert.equal((await f.post(route+index+'/image-feedback')).status,200);
  assert.deepEqual(await f.store.get('alice',attempt.id),gated);
});

test('Full Mock image coaching uses frozen chart data and omits unverified old commentary',async t=>{
  const paper = loadPaper('full-mock-1',1);
  const index = paper.questions.findIndex(candidate=>candidate.question.type==='di');
  const candidate = paper.questions[index], transcript = 'Heating is highest at 40%.';
  let providerCalls = 0;
  const f = await fixture(t,(app,directory)=>installFullMock(app,{...auth,directory,canPreview:()=>true,
    imageFeedbackModel:async(prompt,context)=>{
      providerCalls++;
      assert.equal(context.transcript,transcript);
      assert.ok(prompt.includes(candidate.question.facts[1]));
      return {strength:{quote:transcript,fact:1},change:null};
    }}));
  const id = randomUUID();
  await f.store.create('alice',id,paper,(key,at)=>session.create(key,paper,at,{preview:true,assessmentSnapshot:snapshot(undefined,undefined,paper)}),1000);
  await f.store.update('alice',id,state=>{
    session.end(state,paper,1000);
    const response = state.responses[index+1];
    response.reason = 'submitted';
    state.assessment.items[candidate.id] = {status:'assessed',inputHash:inputHash(response),snapshotHash:state.assessment.snapshotHash,
      result:{...result(candidate.question,{content:5,pronunciation:4,fluency:3}),native:{overview:oldAdvice,improvements:[oldAdvice]}},
      stages:{transcription:{status:'complete',value:transcript},content:{status:'complete',value:{overview:oldAdvice,improvements:[oldAdvice]}}}};
    return state;
  });
  const before = await f.store.get('alice',id);
  const report = buildReport(before.paper,before.state);
  assert.equal(report.items[index].feedback.imageFeedbackAvailable,true);
  assert.deepEqual(report.items[index].scores,{content:5,pronunciation:4,fluency:3});
  assert.doesNotMatch(JSON.stringify(report),new RegExp(oldAdvice));
  assert.equal(providerCalls,0);
  const route = '/api/full-mocks/attempts/'+id+'/review/';
  const itemRoute = route+candidate.question.id+'/image-feedback';
  assert.equal((await f.post(itemRoute,'bob')).status,404);
  assert.equal((await f.post(route+paper.questions[0].question.id+'/image-feedback')).status,404);
  assert.equal((await f.post(route+paper.questions[index+1].question.id+'/image-feedback')).status,409);
  const reviewed = await f.post(itemRoute);
  assert.equal(reviewed.status,200);
  assert.deepEqual(Object.keys(reviewed.body),['coaching']);
  assert.equal(reviewed.body.coaching.strength.quote,transcript);
  assert.equal(providerCalls,1);
  assert.deepEqual(await f.store.get('alice',id),before);

  const gated = await f.store.update('alice',id,state=>{
    state.assessment.items[candidate.id].result=zero(candidate.question,oldAdvice);
    return state;
  });
  const gatedReport = buildReport(before.paper,gated);
  assert.equal(gatedReport.items[index].feedback.overview,'This answer received no Content marks.');
  assert.equal(gatedReport.items[index].feedback.imageFeedbackAvailable,true);
  assert.doesNotMatch(JSON.stringify(gatedReport),new RegExp(oldAdvice));
  assert.equal((await f.post(itemRoute)).status,200);
  assert.deepEqual((await f.store.get('alice',id)).state,gated);
});

test('Simultaneous coaching requests share one call for the same owner, item and evidence',async()=>{
  const {createReviewer}=require('../mock-image-feedback');
  const question={id:'fixture',type:'di',facts:['The chart shows rainfall.']};
  let providerCalls=0, finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const review=createReviewer(async()=>{providerCalls++;return pending;});
  const a=review('alice','attempt','item',question,question.facts[0]);
  const duplicate=review('alice','attempt','item',question,question.facts[0]);
  const otherOwner=review('bob','attempt','item',question,question.facts[0]);
  assert.equal(providerCalls,2);
  finish({strength:{quote:question.facts[0],fact:0},change:null});
  const [first,second,other]=await Promise.all([a,duplicate,otherOwner]);
  assert.strictEqual(first,second);
  assert.notStrictEqual(first,other);
});
