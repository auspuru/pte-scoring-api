'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {compare,createRunner,configuredRunner}=require('../writing-shadow-runner');
const {present}=require('../writing-lab');
function attempt(){
  const line='More frequent trains help people reach work on time daily.';
  const answers=[line,line.repeat(22).replaceAll('.', '. '),line.repeat(5).replaceAll('.', '. '),'regular feedback'];
  return {id:'fixture',kind:'mock',module:'writing',status:'submitted',startedAt:100,answers,
    questions:['swt','essay','sst','wfd'].map(type=>({type,text:type==='wfd'?'regular feedback helps':'Original source.'})),
    results:[9,26,12,3].map(maximum=>({maximum,total:maximum-1}))};
}
function examine(items) {
  assert.deepEqual(items.map(i=>i.index),[0,1,2]);
  return {model:'fixture',usage:[],ratings:items.map(({index})=>({index,
    traits90:Array([4,7,5][index]).fill(80),quote:'frequent trains',contentQuote:'reach work',evidenceContent90:80}))};
}
async function temp(t) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'writing-comparison-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  return directory;
}
test('private worker binds exact inputs, strips text, deduplicates and leaves native report unchanged',async t=>{
  const directory=await temp(t),a=attempt(),before=structuredClone(a);
  let calls=0;
  const runner=createRunner({directory,now:()=>100,examine:items=>{
    calls++;
    assert.deepEqual(Object.keys(items[0]).sort(),['answer','form','index','source','type']);
    return examine(items);
  }});
  assert.equal(runner.enqueue('private-user',a),true);
  assert.equal(runner.enqueue('private-user',a),false);
  await runner.wait();
  runner.enqueue('private-user',a);
  await runner.wait();
  assert.equal(calls,2);
  assert.deepEqual(a,before);
  const files=await fs.readdir(directory);
  assert.equal(files.length,2);
  const file=path.join(directory,files.find(f=>f.endsWith('.json')));
  const text=await fs.readFile(file,'utf8');
  assert.doesNotMatch(text,/private-user|frequent trains|Original source|regular feedback/);
  const saved=JSON.parse(text);
  assert.equal(saved.native,present(a).report.score90);
  assert.equal(saved.components[0].W,2/3);
  assert.equal(saved.audit.length,2);
  assert.equal((await fs.stat(file)).mode&0o777,0o600);
});
test('off by default, no recovery charges, skips partial, provisional, listening and mismatched WFD',async t=>{
  assert.equal(configuredRunner('/tmp',{}),null);
  const runner=createRunner({directory:await temp(t),now:()=>100,examine:()=>assert.fail()});
  for(const change of [{startedAt:99},{status:'active'},{module:'listening'},{practiceSet:{}},{results:[]}]){
    assert.equal(runner.enqueue('user',{...attempt(),...change}),false);
  }
  const a=attempt();a.results[0].score_provisional=true;
  assert.equal(runner.enqueue('user',a),false);
  delete a.results[0].score_provisional;a.answers[3]='';
  assert.equal(runner.enqueue('user',a),false);
});
test('bad provider data holds private review and failure does not retry or expose content',async t=>{
  const directory=await temp(t),a=attempt();let warnings=0;
  const runner=createRunner({directory,now:()=>100,examine:()=>{throw Error(a.answers[0]);},warn:()=>warnings++});
  runner.enqueue('user',a);await runner.wait();runner.enqueue('user',a);await runner.wait();
  assert.equal(warnings,1);
  assert.equal((await fs.readdir(directory)).some(f=>f.endsWith('.json')),false);
  await assert.rejects(compare(a,items=>{const x=examine(items);x.ratings.reverse()[0].index=1;return x;}),/index/);
});
test('coach projections never expose active keys or change published marks',t=>{
  const old=process.env.IPT_WRITING_COACH;
  t.after(()=>{if(old===undefined)delete process.env.IPT_WRITING_COACH;else process.env.IPT_WRITING_COACH=old;});
  const a=attempt();delete process.env.IPT_WRITING_COACH;
  const plain=present(a);
  process.env.IPT_WRITING_COACH='1';
  const enhanced=present(a);
  assert.deepEqual(enhanced.report,plain.report);
  assert.equal(plain.results[3].coachCards,undefined);
  assert.match(enhanced.results[3].coachCards[0].why,/helps/);
  assert.equal(a.results[3].coachCards,undefined);
  assert.deepEqual(present({...a,status:'active',index:0}).results,[null,null,null,null]);
});

test('final grade triggers one private comparison without publishing it or persisting coaching',async t=>{
  const {randomUUID}=require('node:crypto');
  const express=require('express');
  const {installWritingLab,predictionMocks}=require('../writing-lab');
  const {maximumFor}=require('../public/writing-lab-report');
  const {gradeDictation}=require('../writing-lab-scoring');
  const directory=await temp(t),app=express();
  const old=process.env.IPT_WRITING_COACH;
  process.env.IPT_WRITING_COACH='1';
  t.after(()=>{if(old===undefined)delete process.env.IPT_WRITING_COACH;else process.env.IPT_WRITING_COACH=old;});
  const runner=createRunner({directory:path.join(directory,'review'),now:()=>0,examine:items=>({
    model:'fixture',usage:[],ratings:items.map(({index,type})=>({index,
      traits90:Array({swt:4,essay:7,sst:5}[type]).fill(75),quote:'frequent trains',contentQuote:'reach work',evidenceContent90:72}))
  })});
  t.mock.method(require('../writing-shadow-runner'),'configuredRunner',()=>runner);
  const service=installWritingLab(app,{directory:path.join(directory,'lab'),verifyToken:t=>t,getAccount:async()=>({})});
  const paper=predictionMocks[0],id=randomUUID();
  const questions=paper.questions, sample=attempt();
  const answers=questions.map(q=>q.type==='wfd'?q.text:sample.answers[sample.questions.findIndex(item=>item.type===q.type)]);
  const results=questions.map((q,i)=>q.type==='wfd'?gradeDictation(q,answers[i]):{maximum:maximumFor(q),total:maximumFor(q)-1});
  const last=questions.length-1;
  results[last]=null;
  await service.store.update('tester',id,()=>({...sample,id,testId:paper.id,questions,answers,results,
    index:last,completed:questions.map(()=>({at:100}))}));
  const server=app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port+'/api/writing-lab/attempts/'+id+'/score/'+last;
  for(let i=0;i<2;i++){
    const response=await fetch(url,{method:'POST',headers:{'x-session-token':'tester'}});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.coachCards[0].kind,'strength');
    assert.doesNotMatch(JSON.stringify(data),/v11|v12|traits90/);
  }
  await runner.wait();
  const files=await fs.readdir(path.join(directory,'review'));
  assert.equal(files.filter(f=>f.endsWith('.json')).length,1);
  const saved=await service.store.get('tester',id);
  assert.doesNotMatch(JSON.stringify(saved),/coachCards|v11|v12|traits90/);
});

test('private report separates held and interrupted calls, omits raw answers and invalid files',async t=>{
  const directory=await temp(t);
  const {audit}=require('../scripts/audit-writing-shadow');
  const runner=createRunner({directory,now:()=>100,examine});
  const lowNative=attempt();
  lowNative.results.slice(0,3).forEach(row=>row.total=1);
  runner.enqueue('user',lowNative);
  await runner.wait();
  for(const k of ['a','b','c'])await fs.writeFile(path.join(directory,k.repeat(64)+'.claim'),'');
  await fs.writeFile(path.join(directory,'a'.repeat(64)+'.held'),'');
  await fs.writeFile(path.join(directory,'b'.repeat(64)+'.json'),'bad');
  const summary=await audit(directory);
  assert.equal(summary.complete,1);
  assert.equal(summary.held,1);
  assert.equal(summary.unfinished,1);
  assert.equal(summary.invalid,1);
  assert.equal(summary.disagreements[69],1);
  assert.doesNotMatch(JSON.stringify(summary),/frequent trains|Original source/);
});

test('V1.2 requires a fresh enabled mock and returns only verified student-facing fields',async()=>{
  const {evaluate}=require('../writing-v12');
  const a=attempt();
  let calls=0;
  const review=items=>{calls++;return examine(items)};
  assert.equal(await evaluate(a,review),null);
  assert.equal(calls,0);
  a.writingV12Enabled=true;
  const result=await evaluate(a,review);
  assert.equal(calls,2);
  const expected=await compare(a,examine);
  assert.deepEqual(result,{version:'1.2',score90:expected.v12.display,
    items:expected.items.map(({index,quality90})=>({index,quality90}))});
  assert.equal(await evaluate({...a,writingV12:result},review),null);
  assert.equal(await evaluate({...a,writingV12Fallback:true},review),null);
  assert.equal(calls,2);
  assert.equal(await evaluate(a,()=>{throw Error('unavailable')}),null);
});
