'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises');
const os=require('node:os'),path=require('node:path'),express=require('express');
const {installWritingLab}=require('../writing-lab');
const {packReading}=require('../public/account-progress');
const {POLICY}=require('../reading-mock-swt-recovery');
const {hash}=require('../scoring-jobs');
const passages=[{id:1,text:'Cities expanded their public transit networks because fare reductions improved access and encouraged more people to ride.',keyElements:{what:'Fare reductions expanded transit access.'}},
  {id:2,text:'Libraries provide study spaces and community services.',keyElements:{what:'Libraries provide community services.'}}];
const answer='Lower fares increased access, encouraging greater use of public transit.';
const questions=passages.map(p=>({uid:'mixed:swt:'+p.id,passageId:p.id,type:'swt',passage:p.text}));
const grade={formInvalid:false,scores:{content:3,form:1,grammar:2,vocabulary:2},
  feedback:{content:'Main idea conveyed.',form:'One sentence.',grammar:'Clear grammar.',vocabulary:'Appropriate wording.'},
  errors:[],improvements:['Add one relevant detail.'],strengths:[],
  synthesis:{quality:'effective',evidence:answer,explanation:'The response links fares to access.'}};

test('Saved mixed Reading SWT scores continue across a restart and remain owner and response bound',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'reading-swt-job-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  let at=1000,calls=0;
  const options={directory,now:()=>at,verifyToken:t=>t,getAccount:async()=>({}),readingPassage:async id=>passages.find(p=>Number(id)===p.id),
    callModel:async()=>{calls++;if(calls===1)throw Object.assign(Error('Temporary outage'),{status:503});return grade;}};
  const start=app=>installWritingLab(app,options);
  const session={id:'reading-123456',completionPolicy:POLICY,done:true,index:1,questions,
    answers:{'mixed:swt:1':[answer],'mixed:swt:2':['']},times:{},finishedAt:at};
  const service=start(express());
  await service.enqueueReadingMockSwt('alice',packReading({session:{...session,done:false}}));
  const bad={...session,questions:questions.map(q=>({...q,passage:'Mismatched source.'}))};
  await service.enqueueReadingMockSwt('alice',packReading({session:bad}));
  await service.waitForJobs();
  assert.equal(calls,0);
  await service.enqueueReadingMockSwt('alice',packReading({session}));
  await service.waitForJobs();
  assert.equal(calls,1);
  const app=express(),restarted=start(app),server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const inspect=owner=>fetch('http://127.0.0.1:'+server.address().port+'/api/writing-lab/reading-mocks/'+session.id+'/assessment',{headers:{'x-session-token':owner}}).then(r=>r.json());
  assert.deepEqual((await inspect('alice')).results,[]);
  at+=31000;
  await restarted.recover();await restarted.waitForJobs();
  const [result]=(await inspect('alice')).results;
  assert.equal(result?.uid,'mixed:swt:1');
  assert.equal(result?.input,hash({answer,passage:passages[0].text}));
  assert.equal(result?.result.raw_score,8);
  assert.deepEqual((await inspect('bob')).results,[]);
  assert.deepEqual(await restarted.store.list('alice'),[]);
  await restarted.recover();await restarted.waitForJobs();
  assert.equal(calls,2);
});

test('A mixed Reading report freezes at submission plus 15 minutes across resyncs and worker restarts',async()=>{
  let now=1000;
  const records=new Map(),calls=[];
  const store={
    get:async(owner,id)=>records.get(owner+id),
    update:async(owner,id,fn)=>{const a=fn(records.get(owner+id));records.set(owner+id,a);return a;}
  };
  const service=()=>require('../reading-mock-swt-recovery').createReadingMockSwtRecovery({
    store,now:()=>now,getPassage:async id=>passages.find(p=>p.id===id),assessSubmitted:(_,a)=>calls.push(a)
  });
  const session={id:'reading-789123',completionPolicy:POLICY,done:true,index:1,questions,
    answers:{'mixed:swt:1':[answer],'mixed:swt:2':['A second submitted summary.']},times:{},finishedAt:now};
  const deadline=now+15*60000;
  const sync=()=>service().enqueue('alice',packReading({session}));
  const read=async()=>(await service().view('alice',session.id)).results;
  now+=40000;
  await sync();
  assert.equal(calls.length,2);
  const [first,second]=calls;
  assert.ok(calls.every(a=>a.readingDeadlineAt===deadline));
  const verified={total:8,maximum:9,scores:grade.scores};
  first.results[0]=verified;
  first.assessmentRecovery={0:{completedAt:now}};
  second.results[0]={...verified,score_provisional:true};
  now=deadline-1;
  assert.equal((await read()).length,1);
  now=deadline;
  const published=await read();
  assert.equal(published[0].result.raw_score,8);
  assert.deepEqual(published[1],{uid:questions[1].uid,input:hash({answer:session.answers[questions[1].uid][0],passage:questions[1].passage}),status:'skipped',reason:'assessment-deadline'});
  await sync();
  assert.equal(calls.length,2);
  second.results[0]=verified;
  second.assessmentRecovery={0:{completedAt:deadline+1}};
  now+=60000;
  assert.deepEqual(await read(),published);
  assert.deepEqual((await service().view('bob',session.id)).results,[]);
  session.id='reading-expired-without-job';
  await sync();
  assert.equal(calls.length,2);
});

test('My Progress read-only Reading receipts never enqueue an unanswered grading job',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'reading-readonly-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const app=express();
  let loads=0;
  installWritingLab(app,{directory,verifyToken:token=>token,getAccount:async()=>({}),
    loadReadingProgress:async()=>{loads++;return {};},readingPassage:async()=>null});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const url='http://127.0.0.1:'+server.address().port+'/api/writing-lab/reading-mocks/reading-readonly/assessment';
  const headers={'x-session-token':'reader'};
  const receipt=await fetch(url+'?readOnly=1',{headers});
  assert.deepEqual(await receipt.json(),{status:'accepted',results:[]});
  assert.equal(loads,0);
  assert.equal((await fetch(url,{headers})).status,200);
  assert.equal(loads,1);
});
