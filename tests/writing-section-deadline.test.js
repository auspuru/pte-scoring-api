'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const express=require('express');
const {installWritingLab,present}=require('../writing-lab');
const {settle,deadline,boundedAssessment}=require('../writing-lab-recovery');
const report=require('../public/writing-lab-report');

function section() {
  const questions=['swt','swt','essay','sst','wfd'].map((type,index)=>({type,id:'q'+index,text:'two words',title:'Q'+index}));
  return {id:randomUUID(),title:'Synthetic section',module:'writing',kind:'mock',status:'submitted',startedAt:100,finishedAt:1000,
    writingV12Enabled:true,writingVersion:'1.3',questions,index:4,answers:questions.map(()=> 'Original answer.'),
    completed:questions.map(()=>({at:1000})),results:[{total:6,maximum:9},null,
      {total:22,maximum:26,score_provisional:true},{total:0,maximum:12},{total:2,maximum:2}]};
}

test('Writing release excludes missing and provisional work, includes verified zeros and renormalises only scored types',()=>{
  const a=section(), end=a.finishedAt+900000, original=structuredClone(a);
  assert.equal(deadline(a),end);
  settle(a,end-1);
  assert.deepEqual(a,original);
  settle(a,end);
  assert.deepEqual(a.sectionRelease.skipped,[1,2]);
  assert.equal(a.sectionRelease.assessedCount,3);
  assert.equal(a.sectionRelease.report.maximum,23);
  assert.equal(a.sectionRelease.report.score90,Math.round(10+80*(28*6/9+23)/(28+18+23)));
  assert.deepEqual(a.results,original.results);
  assert.deepEqual(a.answers,original.answers);
  const result=present(a);
  assert.deepEqual(result.results.slice(1,3),[null,null]);
  assert.equal(result.writingV12Pending,false);
  assert.equal(result.report.score90,a.sectionRelease.report.score90);
  const frozen=structuredClone(a.sectionRelease);
  a.results[1]={total:9,maximum:9};
  settle(a,end+900000);
  assert.deepEqual(a.sectionRelease,frozen);
  assert.equal(present(a).results[1],null);
});

test('Only an unresolved section can settle, with native task marks if the section examiner never finishes',()=>{
  const a=section();
  a.results=a.questions.map(q=>({total:report.maximumFor(q),maximum:report.maximumFor(q)}));
  const end=deadline(a);
  for(const protectedValue of [{writingV12:{score90:85}},{instructorReview:{status:'held'}},{verificationRecovery:{state:'held'}},{status:'active'},{practiceSet:{}}]){
    const value={...a,...protectedValue};
    settle(value,end);
    assert.equal(value.sectionRelease,undefined);
  }
  settle(a,end);
  assert.equal(a.sectionRelease.report.score90,90);
  assert.deepEqual(a.sectionRelease.skipped,[]);
  const empty=section();
  empty.results=empty.results.map(()=>null);
  settle(empty,end);
  assert.equal(empty.sectionRelease.report.score90,null);
  assert.equal(empty.sectionRelease.assessedCount,0);
  assert.equal(present(empty).report.score90,null);
});

test('Legacy Listening retains its pooled marks and leaves skipped work out of the denominator',()=>{
  const a=section();
  a.module='listening';
  delete a.writingV12Enabled;
  a.questions=[{type:'sst'},{type:'wfd',text:'two words'},{type:'wfd',text:'three more words'}];
  a.results=[null,{total:2,maximum:2},{total:1,maximum:3}];
  settle(a,deadline(a));
  assert.equal(a.sectionRelease.report.score90,58);
  assert.equal(a.sectionRelease.report.weighting,undefined);
  assert.deepEqual(a.sectionRelease.skipped,[0]);
});

test('One minute for individual SST, ten minutes per mock question and no assessment dispatch past the cutoff',async()=>{
  const a=section();
  assert.equal(await boundedAssessment(a,()=>1000,budget=>budget),600000);
  assert.equal(await boundedAssessment(a,()=>900990,budget=>budget),10);
  const sst={...a,kind:'sst',questions:[a.questions[3]],results:[null]};
  assert.equal(await boundedAssessment(sst,()=>1000,budget=>budget),60000);
  let called=false;
  await assert.rejects(boundedAssessment(sst,()=>61000,()=>{called=true;}),error=>error.uncertain);
  assert.equal(called,false);
  settle(sst,61000);
  assert.equal(sst.sstClosedAt,61000);
  assert.equal(present(sst).assessmentStatus,'unavailable');
});

test('History and detail freeze the same score at fifteen minutes even if the worker finishes late',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'writing-release-'));
  const app=express(),a=section();
  a.results[1]={total:7,maximum:9};
  a.results[2]=null;
  let at=1000,calls=0,release,started;
  const running=new Promise(resolve=>{started=resolve;});
  const delayed=new Promise(resolve=>{release=resolve;});
  const lab=installWritingLab(app,{directory,now:()=>at,verifyToken:()=> 'tester',getAccount:async()=>({}),
    essayGrader:{grade:async()=>{calls++;started();await delayed;return {scores:{total:26}};}}});
  await lab.store.update('tester',a.id,()=>a);
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{release();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await lab.stop();await rm(directory,{recursive:true,force:true});});
  const get=async(suffix='')=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/writing-lab/attempts'+suffix,{headers:{'x-session-token':'tester'}});
    assert.equal(response.status,200);
    return response.json();
  };
  await lab.recover();
  await running;
  at=deadline(a);
  const [history,detail]=await Promise.all([get(),get('/'+a.id)]);
  assert.deepEqual(history[0].sectionRelease,detail.sectionRelease);
  assert.equal(history[0].score90,detail.report.score90);
  assert.deepEqual(detail.sectionRelease.skipped,[2]);
  release();
  await lab.waitForJobs();
  await lab.recover();
  const saved=await lab.store.get('tester',a.id);
  assert.equal(saved.results[2],null);
  assert.deepEqual(saved.sectionRelease,detail.sectionRelease);
  assert.equal(calls,1);
  assert.equal((await get('/'+a.id)).report.score90,detail.report.score90);
});
