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
  delete process.env.IPT_WRITING_V12;
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'writing-v12-'));
  const app=express();app.use(express.json());
  let calls=0,fail=false;
  const lab=installWritingLab(app,{directory,verifyToken:()=> 'tester',getAccount:async()=>({}),
    evaluateWritingV12:async a=>{
      calls++;
      if (fail) return null;
      return {version:'1.2',score90:79,items:a.questions.map((_,index)=>({index,quality90:77,privateData:'hidden'}))};
    }});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{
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
    await lab.store.update('tester',id,a=>({...a,status:'submitted',deadline:null,finishedAt:Date.now(),
      completed:a.questions.map(()=>({reason:'Submitted'})),
      results:a.questions.map(q=>({total:0,maximum:report.maximumFor(q),gated:true}))}));
    return id;
  }
  const first=await seed(true);
  await Promise.all([request(first),request(first)]);
  await lab.waitForJobs();
  const detail=await request(first);
  assert.equal(detail.report.score90,79);
  assert.equal(detail.writingV12.items[0].privateData,undefined);
  assert.equal(detail.writingV12Claim,undefined);
  assert.equal((await request())[0].score90,79);
  assert.equal(calls,1);
  fail=true;
  const second=await seed(true);
  await request(second);await lab.waitForJobs();
  const fallback=await request(second);
  assert.equal(fallback.writingV12Fallback,true);
  assert.equal(fallback.report.score90,10);
  process.env.IPT_WRITING_V12='0';
  const legacy=await seed(false);
  delete process.env.IPT_WRITING_V12;
  assert.equal((await request(legacy)).report.score90,10);
  assert.equal(calls,2);
});
