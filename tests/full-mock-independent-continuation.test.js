'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { loadPaper, digest } = require('../full-mock/paper');
const { createRunner, projection } = require('../full-mock/independent-recovery');
const { aggregate, inputHash, COMPLETION_POLICY } = require('../full-mock/aggregation');
const { maxima, result, VERSION: adapterVersion } = require('../full-mock/adapters');
const { releaseAvailable } = require('../full-mock/exclusions');
const { SINGLE_REVIEW_VERSION } = require('../speaking-pearson-content');

const owner = 'synthetic-student';
const firstOperation = 'initial-recovery-approval';
const continuation = 'confirmed-rate-limit-continuation';
const sgd = 'full-mock-4/fm4-sgd-02';
const essay = 'full-mock-4/fm4-essay-01';
const stageFor = type => type === 'sgd' ? 'content' : 'writing';
const recordingHash = 'a'.repeat(64);

function fixture() {
  const paper = loadPaper('full-mock-4');
  const at = 700000;
  const snapshot = {paperHash:digest(paper),scoringSources:{files:{
    'full-mock/adapters.js':{version:adapterVersion},'speaking-pearson-content.js':{version:SINGLE_REVIEW_VERSION}
  }},configuration:{
    essay:{provider:'openai'},speakingContent:{provider:'openai',describeImagePolicy:'fixture'},delivery:{version:'fixture'}
  }};
  const snapshotHash = digest(snapshot);
  const empty = () => ({sealed:true,answer:[],segments:[]});
  const assessment = {status:'complete',run:1,snapshot,snapshotHash,items:{},completionPolicy:{version:COMPLETION_POLICY,snapshotHash}};
  let state = {id:randomUUID(),status:'submitted',paperHash:snapshot.paperHash,assessment,responses:[empty()]};
  for (const row of paper.questions) {
    const response = empty();
    const target = row.id === sgd || row.id === essay;
    if (row.id === sgd) response.segments=[{finished:true,chunkCount:1,chunks:{0:{stored:true}}}];
    if (row.id === essay) response.answer=['This is the original saved essay.'];
    state.responses.push(response);
    const stage = stageFor(row.question.type);
    assessment.items[row.id] = {inputHash:inputHash(response),snapshotHash,status:target?'failed':'assessed',...(target?{
      reason:stage+'-unavailable', assessedAt:1000,
      stages:{[stage]:{status:'failed',failureCode:stage==='content'?'provider':'ESSAY_ASSESSMENT_TIMEOUT',uncertain:stage==='writing'}}
    }:{result:result(row.question,maxima(row.question))})};
  }
  assert.equal(releaseAvailable(state,paper,1000),true);
  const store = {
    get:async () => ({state:structuredClone(state),paper}),
    update:async (_owner,_id,update) => {
      state=structuredClone(update(structuredClone(state)));
      return structuredClone(state);
    }
  };
  const approval = {owner,attempt:state.id,paper:paper.id,paperVersion:paper.version,expiresAt:at+60000};
  const calls = [];
  async function run(config,providerCode,{essayAndPartialSgd=false,audioQuality,hash=recordingHash,duringAssemble=()=>{}}={}) {
    const runner=createRunner({store,now:()=>at,assemble:async()=>{
      duringAssemble(state);
      return {status:'ready',recording:{hash}};
    },
      validate:()=>({}),config:{...approval,...config},assess:async (_adapter,_state,q)=>{
        calls.push(q.type);
        const stage=stageFor(q.type);
        if (essayAndPartialSgd) {
          if (q.type==='essay') return {...result(q,maxima(q)),stages:{writing:{status:'complete'}}};
          return {status:'failed',stages:{
            content:{status:'complete',value:{version:SINGLE_REVIEW_VERSION,total:4,maximum:6,
              recordingHash,transcript:'This is a confirmed response.',contentReview:{marks:[4]},
              scoringMode:'ai',contentStatus:'assessed'}},
            delivery:{status:'partial',uncertain:false,traits:{fluency:{score:3}},...(audioQuality?{audioQuality}:{})}
          }};
        }
        return {status:'failed',stages:{[stage]:{status:'failed',failureCode:429,uncertain:false,providerDispatched:true,
          ...(providerCode?{providerCode,recoveryBlocked:true}:{})}}};
      }});
    runner.wake();await runner.drain();
    runner.wake();await runner.drain();
    return structuredClone(state);
  }
  return {paper,calls,run};
}

test('An exact confirmed 429 continuation runs once, archives its prior operation and honors the approved order',async()=>{
  const {paper,calls,run}=fixture();
  const first=await run({operation:firstOperation,questions:[sgd,essay]});
  assert.equal(first.assessment.independentRecovery.status,'held');
  assert.deepEqual(calls,['sgd','essay']);

  const after=await run({operation:continuation,continuationOf:firstOperation,questions:[essay,sgd]});
  assert.deepEqual(calls,['sgd','essay','essay','sgd']);
  assert.deepEqual(after.assessment.independentRecoveryHistory[firstOperation],first.assessment.independentRecovery);
  assert.deepEqual(after.assessment.independentRecovery.questionIds,[essay,sgd]);
  assert.equal(after.assessment.independentRecovery.status,'held');
  assert.equal(aggregate(paper,after).assessedCount,63);

  await run({operation:'disallowed-third-approval',continuationOf:continuation,questions:[essay,sgd]});
  assert.deepEqual(calls,['sgd','essay','essay','sgd']);
});

test('A confirmed billing rejection on the first continuation target holds its sibling before dispatch',async()=>{
  const {paper,calls,run}=fixture();
  const first=await run({operation:firstOperation,questions:[sgd,essay]});
  const after=await run({operation:continuation,continuationOf:firstOperation,questions:[essay,sgd]},'insufficient_quota');
  const report=projection(after);
  assert.deepEqual(calls,['sgd','essay','essay']);
  assert.equal(report.status,'held');
  assert.equal(report.items[essay].failure,'429');
  assert.equal(report.items[essay].providerCode,'insufficient_quota');
  assert.equal(report.items[essay].providerReached,true);
  assert.equal(report.items[sgd].status,'billing-blocked');
  assert.equal(report.items[sgd].providerCode,'insufficient_quota');
  assert.equal(report.items[sgd].providerReached,false);
  assert.deepEqual(after.assessment.items,first.assessment.items);
  assert.deepEqual(after.assessment.exclusions,first.assessment.exclusions);
  assert.equal(aggregate(paper,after).assessedCount,63);
});

test('Receipt-only approval publishes supported SGD marks and preserves Essay and all earlier marks',async()=>{
  const {paper,calls,run}=fixture();
  const config={operation:continuation,continuationOf:firstOperation,questions:[sgd,essay]};
  await run({operation:firstOperation,questions:[sgd,essay]});
  const before=await run(config,null,{essayAndPartialSgd:true});
  assert.equal(before.assessment.independentRecovery.status,'partial');
  assert.equal(aggregate(paper,before).assessedCount,64);
  assert.deepEqual(await run(config),before);
  const after=await run({...config,reconcileVerifiedPartial:true});
  assert.deepEqual(calls,['sgd','essay','sgd','essay']);
  assert.equal(after.assessment.independentRecovery.status,'published');
  const report=aggregate(paper,after);
  assert.deepEqual([report.ready,report.assessedCount,report.excludedCount,report.partialCount],[true,65,0,1]);
  const row=report.items.find(item=>item.id===sgd);
  assert.deepEqual(row.scores,{content:4,pronunciation:null,fluency:3});
  assert.deepEqual([row.total,row.maximum],[7,11]);
  assert.deepEqual(projection(after).items[sgd].unavailableNames,['Pronunciation']);
  assert.deepEqual(after.assessment.independentRecovery.items[sgd].priorJob,before.assessment.items[sgd]);
  assert.deepEqual(after.assessment.independentRecovery.items[sgd].priorExclusion,before.assessment.exclusions[sgd]);
  assert.deepEqual(after.assessment.items[sgd].stages,before.assessment.independentRecovery.items[sgd].stages);
  for (const id of Object.keys(before.assessment.items)) if (id!==sgd) {
    assert.deepEqual(after.assessment.items[id],before.assessment.items[id]);
  }
  assert.deepEqual(await run({...config,reconcileVerifiedPartial:true}),after);
});

test('Receipt-only approval leaves the result untouched if the canonical recording differs',async t=>{
  const warn=t.mock.method(console,'warn',()=>{});
  const {calls,run}=fixture();
  const config={operation:continuation,continuationOf:firstOperation,questions:[sgd,essay]};
  await run({operation:firstOperation,questions:[sgd,essay]});
  const before=await run(config,null,{essayAndPartialSgd:true});
  const after=await run({...config,reconcileVerifiedPartial:true},null,{hash:'b'.repeat(64)});
  assert.deepEqual(after,before);
  assert.deepEqual(calls,['sgd','essay','sgd','essay']);
  assert.equal(warn.mock.calls[0].arguments[1],JSON.stringify({code:'receipt-partial-unverified'}));
});

test('Receipt-only approval refuses a delivery receipt with insufficient speech',async t=>{
  const warn=t.mock.method(console,'warn',()=>{});
  const {calls,run}=fixture();
  const config={operation:continuation,continuationOf:firstOperation,questions:[sgd,essay]};
  await run({operation:firstOperation,questions:[sgd,essay]});
  const before=await run(config,null,{essayAndPartialSgd:true,audioQuality:'insufficient-speech'});
  const after=await run({...config,reconcileVerifiedPartial:true});
  assert.deepEqual(after,before);
  assert.deepEqual(calls,['sgd','essay','sgd','essay']);
  assert.equal(warn.mock.calls[0].arguments[1],JSON.stringify({code:'receipt-partial-unverified'}));
});

test('Receipt-only approval does not overwrite Essay changes during recording verification',async t=>{
  const warn=t.mock.method(console,'warn',()=>{});
  const {paper,calls,run}=fixture();
  const config={operation:continuation,continuationOf:firstOperation,questions:[sgd,essay]};
  await run({operation:firstOperation,questions:[sgd,essay]});
  const before=await run(config,null,{essayAndPartialSgd:true});
  const after=await run({...config,reconcileVerifiedPartial:true},null,{duringAssemble:state=>{
    state.assessment.items[essay].assessedAt++;
  }});
  assert.deepEqual(calls,['sgd','essay','sgd','essay']);
  assert.equal(aggregate(paper,after).assessedCount,64);
  assert.deepEqual(after.assessment.items[sgd],before.assessment.items[sgd]);
  assert.equal(after.assessment.items[essay].assessedAt,before.assessment.items[essay].assessedAt+1);
  assert.equal(warn.mock.calls[0].arguments[1],JSON.stringify({code:'receipt-evidence-changed'}));
});
