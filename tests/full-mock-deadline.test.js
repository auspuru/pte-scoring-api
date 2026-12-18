'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const express = require('express');
const {createEngine} = require('../full-mock/assessment');
const {installFullMock} = require('../full-mock/api');
const {inputHash,aggregate} = require('../full-mock/aggregation');
const {result,maxima,SPOKEN} = require('../full-mock/adapters');
const {DEADLINE_VERSION,DEADLINE_MS,TARGET_MS,releaseDeadline} = require('../full-mock/exclusions');
const session = require('../full-mock/session');
const reports = require('../full-mock/report');
const {digest} = require('../full-mock/paper');
const owner='synthetic';
const papers=[require('../full-mock/paper').loadPaper(),require('../listening-mock/papers').registeredPapers()[0]];

function deferred() {
  let resolve;
  const promise=new Promise(done=>{resolve=done;});
  return {promise,resolve};
}

function fill(state,paper) {
  session.end(state,paper,2000);
  const a=state.assessment;
  a.status='needs-attention';
  a.recovery={version:1,status:'held',retries:2};
  paper.questions.forEach(({question,id},i)=>{
    a.items[id]={status:'assessed',inputHash:inputHash(state.responses[i+1]),snapshotHash:a.snapshotHash,
      result:result(question,maxima(question)),stages:{}};
  });
  return state;
}

for (const paper of papers) {
  const listening=paper.module==='listening', label=listening?'Listening':'Full Mock';
  test(label+' history reads publish at 15 minutes and never restart a skipped job',async t=>{
    const app=express(), directory=await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(),'synthetic-deadline-'));
    let clock=1000, calls=0;
    app.use(express.json());
    const service=installFullMock(app,{directory,now:()=>clock,variant:listening?'listening':'full',
      paper,papers:[paper],verifyToken:token=>token,getAccount:async()=>({role:'admin'}),
      assessment:{adapters:{assess:async()=>{calls++;throw Error('Unexpected assessment');}}}});
    const server=app.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(async()=>{server.close();await service.stop();await fs.rm(directory,{recursive:true,force:true});});
    const id=randomUUID();
    const call=async (path,body)=>{
      const url='http://127.0.0.1:'+server.address().port+'/api/'+(listening?'listening':'full')+'-mocks/attempts'+path;
      const response=await fetch(url,{headers:{'x-session-token':owner,'content-type':'application/json'},
        method:body?'POST':'GET',body:JSON.stringify(body)});
      const data=await response.json();
      assert.equal(response.status,200,JSON.stringify(data.error));return data;
    };
    await call('',{id,paperId:paper.id,checks:{microphone:true,playback:true}});
    const recording=paper.questions.find(c=>c.question.type==='rs'), writing=paper.questions.find(c=>c.question.type==='sst');
    const number=paper.questions.indexOf(recording)+1;
    const original=await service.store.update(owner,id,state=>{
      fill(state,paper);
      const a=state.assessment;
      assert.equal(a.deadlinePolicy,DEADLINE_VERSION);
      delete a.items[writing.id];
      Object.assign(a.items[recording.id],{status:'failed',reason:'transcription-unavailable',result:null,
        stages:{transcription:{status:'failed',failureCode:'unintelligible_audio',uncertain:false}}});
      return state;
    });
    const history=async()=>listening?call('/'+id+'/summary'):(await call(''))[0];
    clock=original.submittedAt+TARGET_MS;
    const pending=await history();
    assert.equal(pending.ready,false);assert.equal(pending.delayedCount,2);
    clock=original.submittedAt+DEADLINE_MS-1;
    assert.equal((await history()).ready,false);
    assert.equal((await service.store.assessmentQueue(clock)).length,0);
    clock++;
    const [first,second]=await Promise.all([history(),history()]);
    assert.deepEqual(first,second);
    assert.equal(first.ready,true);assert.equal(first.skippedCount,2);
    assert.equal(first.profiles.listening.practiceIndex,90);
    const saved=(await service.store.get(owner,id)).state;
    const a=saved.assessment;
    assert.equal(a.status,'complete');assert.equal(a.deadlinePublication.at,clock);
    assert.deepEqual(a.items,original.assessment.items);
    assert.deepEqual(saved.responses,original.responses);
    assert.equal((await service.store.assessmentQueue(clock)).length,0);
    const view=await call('/'+id+'/report');
    assert.equal(view.pendingCount,0);assert.equal(view.provisional,undefined);
    const skipped=view.items.filter(item=>item.assessment.code==='deadline-skipped');
    assert.equal(skipped.length,2);
    assert(skipped.every(row=>row.total===undefined && row.maximum===undefined && row.assessment.label.includes('Skipped')));
    const group=view.groups.find(row=>row.type==='rs');
    assert.equal(group.earned,group.possible);
    assert.equal(group.possible,(group.count-1)*result(recording.question,maxima(recording.question)).maximum);
    await service.store.update(owner,id,state=>{
      state.responses[number].segments.push({id:'late',mime:'audio/webm',chunks:{},finished:false});
      return state;
    });
    clock+=600000;
    await service.assessor.request(owner,id,{retry:true});
    await service.assessor.recover();await service.assessor.drain();
    assert.equal((await history()).ready,true);
    assert.equal(calls,0);
    assert.equal(digest((await service.store.get(owner,id)).state.assessment),digest(a));
    a.exclusions[writing.id].previousJobHash='bad';
    assert.equal(aggregate(paper,saved).ready,false);
  });

  test(label+' background publication fences an in-flight provider even at full worker capacity',async t=>{
    const id=randomUUID(), directory=await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(),'synthetic-worker-'));
    const store=require('../full-mock/store').createStore({directory});
    let clock=2000, calls=0;
    const started=deferred(), finish=deferred();
    const engine=createEngine({store,paper,papers:[paper],concurrency:1,now:()=>clock,
      adapters:{assess:async (q,response,options)=>{
        calls++;
        assert.equal(options.backgroundRequestMs,5000);
        started.resolve();
        await finish.promise;
        return result(q,maxima(q));
      }}});
    t.after(async()=>{finish.resolve();await engine.stop();await fs.rm(directory,{recursive:true,force:true});});
    const writing=paper.questions.find(c=>c.question.type==='sst');
    const state=fill(session.create(id,paper,1000,{preview:true,assessmentSnapshot:engine.snapshot,allQuestions:true}),paper);
    const a=state.assessment;
    a.deadlinePolicy=DEADLINE_VERSION;a.status='not-requested';
    delete a.items[writing.id];
    const hold=structuredClone(state);
    hold.instructorReview={version:require('../mock-result-review').VERSION,status:'awaiting-publication'};
    assert.equal(releaseDeadline(hold,paper,clock+DEADLINE_MS),false);
    const legacy=structuredClone(state);
    delete legacy.assessment.deadlinePolicy;
    assert.equal(releaseDeadline(legacy,paper,clock+DEADLINE_MS),false);
    await store.create(owner,id,paper,()=>state,1000);
    clock+=DEADLINE_MS-5000;
    await engine.request(owner,id);await started.promise;
    clock+=5000;
    assert.equal((await store.assessmentQueue(clock))[0].status,'deadline');
    await engine.recover();
    const published=(await store.get(owner,id)).state;
    assert.equal(published.assessment.status,'complete');assert.equal(published.assessment.lease,undefined);
    assert.equal(reports.summary(paper,published,clock).skippedCount,1);
    await engine.drain(); // the unresolved adapter must not hold a worker slot
    assert.equal(engine.jobs.size,0);
    finish.resolve();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,1);assert.deepEqual((await store.get(owner,id)).state,published);
    const empty=structuredClone(state);
    empty.assessment.items={};
    assert(releaseDeadline(empty,paper,clock));
    const report=reports.buildReport(paper,empty,clock);
    assert.equal(report.profiles.listening.status,'unavailable');
    assert.equal(report.profiles.listening.practiceIndex,null);
  });

  test(label+' completes all simulated questions inside ten minutes without extra provider calls',async t=>{
    const id=randomUUID(), waiting=[], calls=[];
    let state,clock=2000;
    const store={
      async get(){return {paper,state:structuredClone(state)};},
      async update(uid,key,apply){state=apply(structuredClone(state));return structuredClone(state);}
    };
    const engine=createEngine({store,paper,papers:[paper],now:()=>clock,
      adapters:{assess:async (q,response,options)=>{
        const speech=SPOKEN.has(q.type), writing=['swt','essay','sst'].includes(q.type);
        calls.push({type:q.type,at:clock,budget:options.backgroundRequestMs});
        await new Promise(resolve=>waiting.push({resolve,at:clock+(speech?30000:writing?70000:1000)}));
        return result(q,maxima(q));
      }}});
    t.after(()=>engine.stop());
    state=fill(session.create(id,paper,1000,{preview:true,assessmentSnapshot:engine.snapshot,allQuestions:true}),paper);
    const a=state.assessment;
    a.deadlinePolicy=DEADLINE_VERSION;a.status='not-requested';a.items={};
    await engine.request(owner,id);
    // Drain storage work, then advance to the next simulated provider reply.
    while(engine.jobs.size){
      await new Promise(resolve=>setImmediate(resolve));
      if(!waiting.length)break;
      waiting.sort((a,b)=>a.at-b.at);
      clock=waiting[0].at;
      while(waiting[0]?.at===clock)waiting.shift().resolve();
    }
    await engine.drain();
    assert.equal(state.assessment.status,'complete');
    assert.equal(aggregate(paper,state).assessedCount,paper.questions.length);
    assert.equal(calls.length,paper.questions.length);
    assert(calls.every(call=>call.budget>0 && call.budget<=240000));
    assert(calls.some(call=>call.at===2000 && ['swt','essay','sst'].includes(call.type)));
    assert(clock-state.submittedAt<TARGET_MS);
    assert.equal(state.assessment.deadlinePublication,undefined);
  });
}

test('A skipped dictation removes exactly its frozen word count, preserving valid zero marks and task weights',()=>{
  const paper=papers[0], snapshot=require('../full-mock/assessment').snapshot();
  const state=fill(session.create(randomUUID(),paper,1000,{preview:true,assessmentSnapshot:snapshot,allQuestions:true}),paper);
  const a=state.assessment;
  a.deadlinePolicy=DEADLINE_VERSION;
  const [invalid,zero,...rest]=paper.questions.filter(candidate=>candidate.question.type==='wfd');
  assert(rest.length);
  a.items[invalid.id].result.maximum=0;
  a.items[zero.id].result=result(zero.question,{content:0});
  const valid=rest.reduce((total,candidate)=>total+maxima(candidate.question).content,0);
  const possible=valid+maxima(zero.question).content;
  const deadline=state.submittedAt+DEADLINE_MS;
  assert(releaseDeadline(state,paper,deadline));
  const report=aggregate(paper,state);
  assert.equal(report.excludedCount,1);
  assert.equal(report.items.find(item=>item.id===zero.id).total,0);
  assert.equal(report.groups.wfd.earned,valid);
  assert.equal(report.groups.wfd.possible,possible);
  const weights=snapshot.weighting.profiles.writing.weights;
  const denominator=Object.values(weights).reduce((sum,weight)=>sum+weight,0);
  assert.equal(report.profiles.writing.practiceIndex,Math.round(10+80*(denominator-weights.wfd+weights.wfd*valid/possible)/denominator));
  assert.equal(releaseDeadline(state,paper,deadline+1),false);
});
