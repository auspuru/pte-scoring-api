'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { loadPaper, digest } = require('../full-mock/paper');
const { createRunner, projection } = require('../full-mock/independent-recovery');
const { aggregate, inputHash, COMPLETION_POLICY } = require('../full-mock/aggregation');
const { maxima, result } = require('../full-mock/adapters');
const { releaseAvailable } = require('../full-mock/exclusions');

const owner = 'synthetic-student';
const firstOperation = 'initial-recovery-approval';
const continuation = 'confirmed-rate-limit-continuation';
const sgd = 'full-mock-4/fm4-sgd-02';
const essay = 'full-mock-4/fm4-essay-01';
const stageFor = type => type === 'sgd' ? 'content' : 'writing';

function fixture() {
  const paper = loadPaper('full-mock-4');
  const at = 700000;
  const snapshot = {paperHash:digest(paper),scoringSources:{files:{}},configuration:{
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
  async function run(config,providerCode) {
    const runner=createRunner({store,now:()=>at,assemble:async()=>({status:'ready',recording:{hash:'synthetic'}}),
      validate:()=>({}),config:{...approval,...config},assess:async (_adapter,_state,q)=>{
        calls.push(q.type);
        const stage=stageFor(q.type);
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
