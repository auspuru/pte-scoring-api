'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {installWritingLab}=require('../writing-lab');
const report=require('../public/writing-lab-report');

test('new Writing mocks claim once, expose only validated scores and preserve history on fallback',async t=>{
  const previous=process.env.IPT_WRITING_V12;
  const previous13=process.env.IPT_WRITING_V13;
  delete process.env.IPT_WRITING_V13;
  delete process.env.IPT_WRITING_V12;
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'writing-v12-'));
  const app=express();app.use(express.json());
  let calls=0,fail=false,override;
  let release,blocked=0;
  const hold=new Promise(resolve=>{release=resolve;});
  const lab=installWritingLab(app,{directory,verifyToken:()=> 'tester',getAccount:async()=>({}),
    mockGraders:{swtGrader:async()=>{blocked++;await hold;throw Error('Synthetic provider unavailable');}},
    evaluateWritingV12:async a=>{
      calls++;
      if (fail) return null;
      return {version:override || a.writingVersion || '1.2',score90:79,items:a.questions.map((_,index)=>({index,quality90:77,privateData:'hidden'}))};
    }});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{
    if(previous13===undefined)delete process.env.IPT_WRITING_V13;else process.env.IPT_WRITING_V13=previous13;
    if(previous===undefined)delete process.env.IPT_WRITING_V12;else process.env.IPT_WRITING_V12=previous;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await lab.stop();
    await fs.rm(directory,{recursive:true,force:true});
  });
  const request=async(id,body)=>{
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/writing-lab/attempts'+(id?'/'+id:''),{
      method:body?'POST':'GET',headers:{'x-session-token':'tester','content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(r.status,200);return r.json();
  };
  async function seed(enabled){
    const id=randomUUID();
    const first=await request(null,{id,testId:'writing-mock-1'});
    assert.equal(Boolean(first.writingV12Enabled),enabled);
    assert.equal(first.writingVersion,enabled ? (process.env.IPT_WRITING_V13==='0'?'1.2':'1.3') : undefined);
    await lab.store.update('tester',id,a=>({...a,status:'submitted',deadline:null,finishedAt:Date.now(),
      completed:a.questions.map(()=>({reason:'Submitted'})),
      results:a.questions.map(q=>({total:0,maximum:report.maximumFor(q),gated:true}))}));
    return id;
  }
  const first=await seed(true);
  const pending=(await request()).find(a=>a.id===first);
  assert.equal(pending.writingVersion,'1.3');
  assert.equal(pending.writingV12Pending,true);
  assert.equal(pending.score90,null);
  await Promise.all([request(first),request(first)]);
  await lab.waitForJobs();
  const detail=await request(first);
  assert.equal(detail.report.score90,79);
  assert.equal(detail.writingV12.version,'1.3');
  assert.equal(detail.writingVersion,'1.3');
  assert.equal(detail.writingV12.items[0].privateData,undefined);
  assert.equal(detail.writingV12Claim,undefined);
  assert.equal((await request())[0].score90,79);
  assert.equal(calls,1);
  fail=true;
  const second=await seed(true);
  await request(second);await lab.waitForJobs();
  const fallback=await request(second);
  assert.equal(fallback.writingV12Fallback,true);
  assert.equal(fallback.report.score90,null);
  process.env.IPT_WRITING_V12='0';
  const legacy=await seed(false);
  delete process.env.IPT_WRITING_V12;
  assert.equal((await request(legacy)).report.score90,10);
  assert.equal(calls,2);
  fail=false;
  process.env.IPT_WRITING_V13='0';
  const prior=await seed(true);
  assert.equal((await request(first)).writingV12.version,'1.3');
  delete process.env.IPT_WRITING_V13;
  await request(prior);await lab.waitForJobs();
  assert.equal((await request(prior)).writingV12.version,'1.2');
  const unversioned=await seed(true);
  await lab.store.update('tester',unversioned,a=>{delete a.writingVersion;return a;});
  await request(unversioned);await lab.waitForJobs();
  assert.equal((await request(unversioned)).writingV12.version,'1.2');
  assert.equal((await lab.store.get('tester',unversioned)).writingVersion,undefined);
  override='1.2';
  const mismatch=await seed(true);
  await request(mismatch);await lab.waitForJobs();
  assert.equal((await request(mismatch)).writingV12Fallback,true);
  assert.equal(calls,5);
  const history=await request();
  assert.equal(history.find(a=>a.id===first).writingVersion,'1.3');
  assert.equal(history.find(a=>a.id===prior).writingVersion,'1.2');

  // With both remote workers occupied, local dictation must still finish.
  const queued=await seed(true);
  await lab.store.update('tester',queued,a=>{
    for(const i of [0,1,4]){
      a.results[i]=null;
      a.answers[i]=i===4?a.questions[i].text:'This summary explains an important idea.';
    }
    return a;
  });
  try {
    await request(queued);
    const deadline=Date.now()+3000;
    let saved;
    do {
      await new Promise(resolve=>setTimeout(resolve,15));
      saved=await lab.store.get('tester',queued);
    } while((blocked!==2 || !saved.results[4]) && Date.now()<deadline);
    assert.equal(blocked,2);
    assert.equal(saved.results[4]?.total,report.maximumFor(saved.questions[4]));
    assert.equal(calls,5);
  } finally { release();await lab.waitForJobs(); }
});
