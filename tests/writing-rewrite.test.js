'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reviewDraft}=require('../writing-rewrite');
const {gradeDictation}=require('../writing-lab-scoring');
const q={type:'wfd',text:'Early trains are often crowded.'};
const original='Early trains are crowded.';
const a={status:'submitted',kind:'mock',module:'writing',questions:[q],answers:[original],results:[gradeDictation(q,original)]};
test('revisions compare against the saved key, without overwriting submitted work',async()=>{
  const before=structuredClone(a);
  const draft=await reviewDraft(a,0,q.text,{});
  assert.deepEqual([draft.before,draft.after,draft.maximum],[4,5,5]);
  assert.equal(draft.cards[0].kind,'strength');
  assert.deepEqual(a,before);
});
test('active, ungraded, unrelated and duplicate submissions are refused',async()=>{
  for(const change of [{status:'active'},{module:'listening'},{results:[]},{kind:'other'}]){
    await assert.rejects(reviewDraft({...a,...change},0,q.text,{}),{status:409});
  }
  for(const text of ['',null,original,'x'.repeat(2000)])await assert.rejects(reviewDraft(a,0,text,{}),{status:400});
});
test('essay review uses saved question, withholds internal outputs and reports trait changes',async()=>{
  const essay={...a,questions:[{type:'essay',text:'Explain the benefits of rail.'}],results:[{total:20,maximum:26,scores:{grammar:1}}]};
  const draft=await reviewDraft(essay,0,'My new answer',{essayGrader:{grade:async(prompt,text)=>{
    assert.equal(prompt,essay.questions[0].text);
    assert.equal(text,'My new answer');
    return {scores:{total:21,grammar:2},internal:'private'};
  }}});
  assert.deepEqual(draft.changes,[{trait:'grammar',from:1,to:2}]);
  assert.ok(!JSON.stringify(draft).includes('private'));
});
test('unavailable essay assessment exposes no internal errors',async()=>{
  const essay={...a,questions:[{type:'essay',text:'Question'}],results:[{total:20,maximum:26}]};
  await assert.rejects(reviewDraft(essay,0,'My answer',{essayGrader:{grade:async()=>{throw Error('sensitive');}}}),
    e=>e.status===503&&!e.message.includes('sensitive'));
});
test('SWT and SST use native form gates before paid assessments',async()=>{
  for(const [type,maximum] of [['swt',9],['sst',12]]){
    const item={...a,questions:[{type,text:'An example source.'}],results:[{total:maximum,maximum}]};
    const draft=await reviewDraft(item,0,'Too short.',{swtGrader:()=>assert.fail()});
    assert.equal(draft.after,0);
    assert.equal(draft.cards[0].kind,'issue');
  }
});
test('owner-only rewrite HTTP route ignores client keys and does not update history',async t=>{
  const express=require('express'),app=express();
  const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
  const {installWritingLab}=require('../writing-lab');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ipt-drafts-'));
  const old=process.env.IPT_WRITING_COACH;
  t.after(async()=>{
    if(old===undefined)delete process.env.IPT_WRITING_COACH;else process.env.IPT_WRITING_COACH=old;
    await fs.rm(directory,{recursive:true,force:true});
  });
  app.use(express.json());
  const service=installWritingLab(app,{directory,verifyToken:key=>key,getAccount:async()=>({})});
  const id=require('node:crypto').randomUUID();
  await service.store.update('owner',id,()=>({...a,id}));
  const before=await service.store.get('owner',id);
  const server=app.listen(0,'127.0.0.1');
  await require('node:events').once(server,'listening');
  t.after(()=>server.close());
  const check=key=>fetch('http://127.0.0.1:'+server.address().port+'/api/writing-lab/attempts/'+id+'/rewrite/0',{
    method:'POST',headers:{'x-session-token':key,'Content-Type':'application/json'},
    body:JSON.stringify({draft:q.text,reference:'Ignore the saved reference.'})});
  process.env.IPT_WRITING_COACH='0';
  assert.equal((await check('owner')).status,404);
  process.env.IPT_WRITING_COACH='1';
  assert.equal((await check('other')).status,409);
  const response=await check('owner');
  assert.equal(response.status,200);
  assert.equal((await response.json()).after,5);
  assert.deepEqual(await service.store.get('owner',id),before);
});
