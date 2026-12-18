'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createRecordingAssessment}=require('../speaking-practice-assessment');

const owner='practice-worker-fixture',id='e8e6d825-365d-422a-ae6d-d28256ea7eae';
function setup({limitMs,leaseMs=100}={}){
  let row={id,recording:{hash:'fixture-hash'}},clock=10000,locked=Promise.resolve();
  const store={
    async get(uid,key){return uid===owner&&key===id?structuredClone(row):null;},
    update(uid,key,change){
      const task=locked.then(async()=>{
        assert.equal(uid,owner);assert.equal(key,id);
        const next=await change(structuredClone(row));
        if(next)row=structuredClone(next);
        return structuredClone(row);
      });
      locked=task.catch(()=>{});
      return task;
    }
  };
  const scan=async at=>row.practiceJob?.nextAt<=at&&!(row.practiceJob?.leaseUntil>at)?[{owner,id}]:[];
  const worker=assess=>createRecordingAssessment({store,scan,assess,eligible:a=>!!a.recording?.hash,
    needsRetry:a=>a.result?.delivery===undefined,now:()=>clock,retryDelays:[10,30],leaseMs,limitMs});
  return {store,worker,advance(ms){clock+=ms;}};
}

test('practice retry survives worker replacement and keeps confirmed content',async()=>{
  const {store,worker,advance}=setup();let content=0,delivery=0;
  const assess=async(a,stage)=>{
    if(!a.result?.content)a=await stage('content',async()=>++content,(current,value)=>{current.result={content:value};});
    return stage('delivery',async()=>{if(++delivery===1)throw Object.assign(Error('Retry later'),{status:503});return 5;},
      (current,value)=>{if(value)current.result.delivery=value;});
  };
  const first=worker(assess);
  await store.update(owner,id,a=>first.enqueue(a,owner));
  await first.wait();
  assert.equal((await store.get(owner,id)).assessment.status,'pending');
  first.stop();
  advance(10);
  await worker(assess).wait();
  const result=await store.get(owner,id);
  assert.deepEqual(result.result,{content:1,delivery:5});
  assert.equal(result.assessment.status,'complete');
  assert.equal(result.practiceJob,undefined);
  assert.equal(content,1);
});

test('another worker does not duplicate a claimed request',async()=>{
  const {store,worker}=setup();let calls=0,started,resume;
  const entered=new Promise(resolve=>{started=resolve;});
  const paused=new Promise(resolve=>{resume=resolve;});
  const assess=(a,stage)=>stage('delivery',async()=>{calls++;started();await paused;return 4;},
    (current,value)=>{current.result={delivery:value};});
  const first=worker(assess),second=worker(assess);
  await store.update(owner,id,a=>first.enqueue(a,owner));
  const running=first.run(owner,id);
  await entered;
  assert.equal((await second.run(owner,id)).assessment.status,'pending');
  resume();
  await running;
  assert.equal(calls,1);
  assert.equal((await store.get(owner,id)).assessment.status,'complete');
});

test('an in-flight request at worker exit is held and leaves existing marks available',async()=>{
  const {store,worker,advance}=setup();let calls=0;
  const next=worker(async()=>{calls++;});
  await store.update(owner,id,a=>{
    next.enqueue(a,owner);
    a.practiceJob={...a.practiceJob,stage:'delivery',leaseUntil:10100,token:'old'};
    a.result={content:5};
    return a;
  });
  advance(101);
  await next.wait();
  const attempt=await store.get(owner,id);
  assert.equal(calls,0);
  assert.equal(attempt.assessment.status,'error');
  assert.equal(attempt.result.content,5);
  assert.equal(attempt.practiceReviewBlocked,true);
});

test('queue time, content and delivery consume one practice budget',async()=>{
  const {worker,store,advance}=setup({leaseMs:60000});
  const budgets=[];
  const queue=worker(async(a,stage)=>{
    await stage('content',async budget=>{
      budgets.push(budget.timeoutMs);
      advance(14000);
      budgets.push(budget.remainingTimeout());
      return 3;
    },(a,value)=>{a.result={content:value};});
    return stage('delivery',async budget=>{budgets.push(budget.timeoutMs);return 4;},(a,value)=>{a.result.delivery=value;});
  });
  await store.update(owner,id,a=>queue.enqueue(a,owner));
  advance(10000);
  await queue.wait();
  assert.deepEqual(budgets,[44000,30000,30000]);
  const a=await store.get(owner,id);
  assert.equal(a.assessment.status,'complete');
  assert.deepEqual(a.result,{content:3,delivery:4});
});

test('a timed-out delivery cannot replace saved marks or dispatch another paid call',async()=>{
  const {worker,store}=setup({limitMs:25});
  let finish,calls=0;
  const queue=worker(async(a,stage)=>{
    await stage('content',async()=>3,(a,value)=>{a.result={content:value};});
    return stage('delivery',()=>{calls++;return new Promise(resolve=>{finish=resolve;});},
      (a,value)=>{if(value)a.result.delivery=value;});
  });
  await store.update(owner,id,a=>queue.enqueue(a,owner));
  await queue.wait();
  finish(5);
  await queue.request(owner,id,{retryAssessment:true});
  await queue.wait();
  const a=await store.get(owner,id);
  assert.equal(calls,1);
  assert.equal(a.assessment.status,'error');
  assert.equal(a.practiceReviewBlocked,true);
  assert.equal(a.practiceJob,undefined);
  assert.deepEqual(a.result,{content:3});
});

test('expired queued recordings and provider delays beyond the deadline do not restart the clock',async()=>{
  for(const waited of [54000,0]){
    const {worker,store,advance}=setup();
    let calls=0;
    const queue=worker((a,stage)=>stage('delivery',()=>{
      calls++;throw Object.assign(Error('Rate limited'),{status:429,retryAfterMs:60000});
    },()=>{}));
    await store.update(owner,id,a=>queue.enqueue(a,owner));
    advance(waited);
    await queue.wait();
    const a=await store.get(owner,id);
    assert.equal(a.assessment.status,'error');
    assert.equal(a.practiceJob,undefined);
    assert.equal(calls,waited?0:1);
  }
});

test('optional image coaching cannot hold completed scoring or trigger another grade',async()=>{
  const {worker,store}=setup({limitMs:25});
  const queue=worker(async(a,stage)=>{
    await stage('delivery',async()=>5,(a,value)=>{a.result={delivery:value};});
    return stage('coaching',()=>new Promise(()=>{}),(a,value)=>{a.coached=!!value;},{optional:true});
  });
  await store.update(owner,id,a=>queue.enqueue(a,owner));
  await queue.wait();
  const a=await store.get(owner,id);
  assert.equal(a.assessment.status,'complete');
  assert.equal(a.coached,false);
  assert.equal(a.practiceReviewBlocked,undefined);
  assert.deepEqual(a.result,{delivery:5});
});
