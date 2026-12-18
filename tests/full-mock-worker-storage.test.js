'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {createEngine}=require('../full-mock/assessment');
const {inputHash}=require('../full-mock/aggregation');
const {result,maxima}=require('../full-mock/adapters');
const session=require('../full-mock/session');

const complete=q=>result(q,maxima(q));
const papers=[require('../full-mock/paper').loadPaper(),require('../listening-mock/papers').registeredPapers()[0]];

// A synthetic store with separate before-commit and after-commit faults.
// Only a writing response and a local objective response need assessment.
function fixture(t,paper) {
  const owner='synthetic',id=randomUUID(),faults={},calls={writing:0,objective:0};
  const writing=paper.questions.find(c=>c.question.type==='sst');
  const local=paper.questions.find(c=>c.question.type==='wfd');
  let state;
  const store={
    async get(uid,key){
      if(uid!==owner || key!==id) return null;
      faults.read?.();
      return {paper,state:structuredClone(state)};
    },
    async update(uid,key,apply){
      assert.equal(uid,owner);assert.equal(key,id);
      const next=apply(structuredClone(state));
      const args=[next.assessment.items[writing.id],state.assessment.items[writing.id]];
      faults.before?.(...args);
      state=next;
      faults.after?.(...args);
      return structuredClone(state);
    },
    async assessmentQueue(){
      return state.assessment.status==='processing'?[{uid:owner,id,status:'processing'}]:[];
    }
  };
  const adapters={assess:async(q,response,{previous,checkpoint,run})=>{
    if(q.type==='wfd'){calls.objective++;return complete(q);}
    if(q.type!=='sst')throw Error('unexpected assessment');
    if(previous?.writing?.status==='complete')return {...previous.writing.value,stages:previous};
    calls.writing++;
    await checkpoint({writing:{status:'running',attemptedRun:run,uncertain:true}});
    const value=complete(q);
    const stages={writing:{status:'complete',attemptedRun:run,value}};
    await checkpoint(stages);
    return {...value,stages};
  }};
  const engine=createEngine({store,paper,papers:[paper],adapters});
  t.after(()=>engine.stop());
  state=session.create(id,paper,1000,{preview:true,assessmentSnapshot:engine.snapshot,allQuestions:true});
  state.status='submitted';state.submittedAt=2000;state.current=null;
  paper.questions.forEach((candidate,i)=>{
    const response=state.responses[i+1]={type:candidate.question.type,answer:['synthetic'],segments:[],sealed:true,reason:'next'};
    if(candidate!==writing && candidate!==local)state.assessment.items[candidate.id]={
      status:'assessed',inputHash:inputHash(response),snapshotHash:state.assessment.snapshotHash,
      result:complete(candidate.question),stages:{}
    };
  });
  return {faults,calls,state:()=>state,job:()=>state.assessment.items[writing.id],
    async start(){await engine.request(owner,id);await engine.drain();},
    async resume(){await engine.recover();await engine.drain();},
    report:()=>engine.results(owner,id)};
}

for(const paper of papers){
  const label=paper.module==='listening'?'Listening':'Full Mock';
  test(label+' retries the local stage write and lost final acknowledgement without regrading',async t=>{
    const f=fixture(t,paper);
    let writes=0,acks=0;
    f.faults.before=(next,old)=>{
      if(next?.stages?.writing?.status==='complete' && old?.stages?.writing?.status==='running' && ++writes===1)
        throw Object.assign(Error('busy'),{status:503});
    };
    f.faults.after=(next,old)=>{
      if(next?.status==='assessed' && old?.status!=='assessed' && ++acks===1)throw Error('lost acknowledgement');
    };
    await f.start();
    assert.equal(writes,2);assert.equal(acks,1);
    assert.equal((await f.report()).ready,true);
    assert.deepEqual(f.calls,{writing:1,objective:1});
    assert.equal(f.state().assessment.recovery.retries,0);
  });
  test(label+' resumes a failed receipt from its verified checkpoint on the same run',async t=>{
    const f=fixture(t,paper);
    f.faults.before=next=>{if(next?.status==='assessed')throw Error('storage outage');};
    await f.start();
    assert.equal(f.job().stages.writing.status,'complete');
    assert.equal(f.state().assessment.status,'processing');
    assert.equal(f.state().assessment.lease,undefined);
    assert.equal((await f.report()).assessedCount,paper.questions.length-1);
    delete f.faults.before;
    await f.resume();
    assert.equal((await f.report()).ready,true);
    assert.equal(f.state().assessment.run,1);
    assert.deepEqual(f.calls,{writing:1,objective:1});
  });
  test(label+' isolates a read failure and does not repeat an uncertain provider call',async t=>{
    const f=fixture(t,paper);
    let reads=0;
    f.faults.read=()=>{if(++reads===3)throw Object.assign(Error('interrupted read'),{status:409});};
    f.faults.before=(next,old)=>{
      if(next?.stages?.writing?.status==='complete' && old?.stages?.writing?.status==='running')throw Error('storage outage');
    };
    await f.start();
    assert.equal(f.job().stages.writing.status,'running');
    assert.equal(f.calls.objective,1);
    delete f.faults.before;
    await f.resume();
    assert.equal((await f.report()).assessedCount,paper.questions.length-1);
    assert.equal(f.state().assessment.recovery.status,'held');
    assert.deepEqual(f.calls,{writing:1,objective:1});
  });
}
