'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const report=require('../speaking-mock-report'),bank=require('../content/speaking-mocks');
const legacySummary=a=>report.summarize(a,{includeArchived:true});
const delivery=(score=5)=>({status:'assessed',pronunciation:{status:'scored',score,maximum:5},fluency:{status:'scored',score,maximum:5}});
test('the active report contains only Azure and ignores missing or inflated GPT delivery marks',()=>{
  const a=attempt();for(const response of a.responses)delete response.gpt;const before=structuredClone(a),value=report.summarize(a);assert.equal(value.openai,undefined);assert.deepEqual(value.requiredProviders,['azure']);assert.equal(value.azure.overallScore,80);assert.deepEqual(a,before);
  for(const response of a.responses)response.gpt=delivery(5);assert.equal(report.summarize(a).azure.overallScore,80);
});
function attempt(){
  const questions=structuredClone(bank.papers[0].questions);
  return {id:crypto.randomUUID(),title:'Saved Speaking mock',status:'submitted',paperId:bank.papers[0].id,
    index:questions.length,startedAt:1,deadline:2,questionCount:27,questions,grading:{status:'complete'},
    responses:questions.map((q,i)=>({recording:{mime:'audio/webm',hash:'saved-'+i,data:'PRIVATE_AUDIO'},transcript:'Saved response.',
      content:{total:report.contentMaximum(q),maximum:report.contentMaximum(q),scoringMode:'ai'},gpt:delivery(),azure:delivery(4)}))};
}
test('Speaking mocks withhold missing delivery until the deadline and exclude the entire response',()=>{
  const a=attempt();
  a.finishedAt=1000;
  a.assessmentProfile={fluencyPolicy:require('../speaking-fluency').AZURE_CONTENT_VERSION};
  for(const r of a.responses){
    Object.assign(r.content,{version:require('../speaking-pearson-content').SINGLE_REVIEW_VERSION,
      recordingHash:r.recording.hash,transcript:r.transcript,contentReview:{marks:[r.content.total]}});
    Object.assign(r.azure,{deliveryProvider:'azure-speech-pronunciation',recordingHash:r.recording.hash});
  }
  const first=a.questions.findIndex(q=>q.type!=='intro');
  delete a.responses[first].azure;
  const before=structuredClone(a);
  for(const at of [61000,601000,900999]){
    report.closePending(a,at);
    assert.equal(report.summarize(a).azure.status,'pending');
    assert.equal(report.summarize(a).azure.overallScore,null);
    assert.deepEqual(a,before);
  }
  report.closePending(a,901000);
  const result=report.summarize(a).azure;
  assert.equal(result.status,'assessed');
  assert.equal(result.excludedCount,1);
  assert.equal(result.questions[0].total,null);
  assert.deepEqual(a.responses[first].content,before.responses[first].content);
  assert.equal(result.byType.find(g=>g.type==='ra').count,before.questions.filter(q=>q.type==='ra').length-1);
  const published=structuredClone(a);
  report.closePending(a,2000000);
  assert.deepEqual(a,published);
  a.responses[first].recording.hash='different';
  assert.equal(report.summarize(a).azure.status,'pending');
});
test('Speaking delays track individual durable recording times without changing marks',()=>{
 const a=attempt(),first=a.questions.findIndex(q=>q.type==='ra'),second=first+1;
 delete a.responses[first].azure;delete a.responses[second].azure;
 a.responses[first].savedAt=1000;a.responses[second].savedAt=5000;
 const before=structuredClone(a);
 assert.equal(report.assessmentProgress(a,600999).delayedItems.length,0);
 const progress=report.assessmentProgress(a,601000);
 assert.equal(progress.pendingCount,2);
 assert.equal(progress.assessedCount,25);
 assert.equal(progress.excludedCount,0);
 assert.equal(progress.delayedItems.length,1);
 assert.equal(report.assessmentProgress(a,605000).delayedItems.length,2);
 assert.deepEqual(a,before);
});

test('Missing assessments are excluded at the deadline but deliberate blanks retain their original weight',()=>{
  const a=attempt();
  const completion=require('../speaking-mock-completion');
  a.finishedAt=1000;
  a.assessmentProfile={completionPolicy:completion.requiredPolicy(a.questions)};
  const first=a.questions.findIndex(q=>q.type==='ra');
  const skipped=a.questions.findIndex(q=>q.type==='rs');
  const excluded=a.questions.findIndex(q=>q.type==='sgd');
  a.responses=a.responses.map((response,index)=>index===first?{...response,azure:delivery()}:undefined);
  a.responses[skipped]={skipped:true};
  const quiet={recording:{hash:'quiet-recording'}};
  quiet.assessmentOutcome=completion.receipt(a.questions[excluded],quiet,'quiet-audio',1000);
  a.responses[excluded]=quiet;

  const before=structuredClone(a);
  report.closePending(a,900999);
  assert.deepEqual(a,before);
  assert.equal(report.summarize(a).azure.overallScore,null);
  report.closePending(a,901000);
  const result=report.summarize(a).azure;
  assert.equal(result.status,'assessed');
  assert.equal(result.excludedCount,25);
  assert.equal(result.unansweredCount,1);
  assert.equal(result.questions.find(row=>row.index===skipped).total,0);
  assert.equal(result.questions.find(row=>row.index===excluded).total,null);
  assert.deepEqual(result.byType.map(row=>[row.type,row.weight]),[['ra',9],['rs',16]]);
  assert.equal(result.overallScore,Math.round(10+80*9/(9+16)));
  for(const protectedFields of [
    {practiceSet:{type:'ra'}},{status:'active'},
    {submission:{state:'incomplete',reason:'deadline',pending:[],missing:[],unattempted:[skipped]}},
    {submission:{state:'finalizing'}},
    {instructorReview:{version:require('../mock-result-review').VERSION,status:'pending'}},
    {deliveryReassessments:{active:{status:'running',currentRules:true}}}
  ]){
    const protectedAttempt={...structuredClone(before),...protectedFields},copy=structuredClone(protectedAttempt);
    report.closePending(protectedAttempt,2000000);
    assert.deepEqual(protectedAttempt,copy);
  }
});

test('A historical two-review Speaking mock withholds Azure-only Fluency without changing earlier reports',()=>{
  const a=attempt(),old=report.summarize(a).azure;
  const policy=require('../speaking-fluency').QUICK_RECOVERY_VERSION;
  const version=require('../speaking-pearson-content').VERSION;
  const first=a.questions.findIndex(q=>q.type!=='intro');
  a.assessmentProfile={fluencyPolicy:policy};
  for (const [index,response] of a.responses.entries()){
    Object.assign(response.content,{version,recordingHash:response.recording.hash,transcript:response.transcript,
      pronunciation:{score:4},contentReview:{marks:[response.content.total,response.content.total],pronunciationMarks:[4,4]}});
    if(index!==first){
      Object.assign(response.azure,{deliveryProvider:'openai-pearson',recordingHash:response.recording.hash});
      response.azure.fluency.fluencyPolicy=policy;
    }
  }
  const pending=report.summarize(a).azure;
  assert.equal(pending.overallScore,null);
  assert.equal(pending.questions[0].fluency,null);
  assert.equal(pending.questions[0].pronunciation,null);
  assert.equal(pending.questions[0].content,old.questions[0].content);
  assert.deepEqual(pending.missingQuestions,[{index:first,missing:['pronunciation','fluency']}]);
  Object.assign(a.responses[first].azure,{deliveryProvider:'openai-pearson',recordingHash:a.responses[first].recording.hash});
  a.responses[first].azure.fluency.fluencyPolicy=policy;
  assert.equal(report.summarize(a).azure.overallScore,old.overallScore);
});
test('Task weighting uses the published Speaking column, native maxima and every question',()=>{
  const a=attempt(),before=structuredClone(a),r=legacySummary(a);
  assert.deepEqual(r.weights,{ra:9,rs:16,di:31,rl:13,sgd:19,rts:13});
  assert.equal(r.openai.weightTotal,101);assert.equal(r.openai.overallScore,90);assert.equal(r.azure.overallScore,80);
  assert.equal(r.openai.questionCount,27);assert.equal(r.openai.assessedCount,27);assert.equal(r.openai.fullProfile,true);
  assert.deepEqual(r.openai.byType.map(g=>g.count),[6,10,5,2,2,2]);
  assert.equal(r.openai.byType.find(g=>g.type==='rs').maximum,130);
  assert.equal(r.openai.byType.find(g=>g.type==='di').maximum,80);
  assert.equal(r.calibration,'uncalibrated');assert.deepEqual(a,before);
  assert(!JSON.stringify(r).includes('PRIVATE_AUDIO'));assert(!JSON.stringify(r).includes('Saved response.'));
});
test('A fixed mixed-performance example combines C/P/F within types before applying their weights',()=>{
  const types=['ra','rs','di','rl','sgd','rts'],c=[2,1,3,4,5,6],p=[4,5,4,3,4,5],f=[3,4,4,4,3,4];
  const a={status:'submitted',index:6,questionCount:6,questions:types.map(type=>({type,text:'one two three four'})),
    responses:types.map((type,i)=>({recording:{hash:'saved'},content:{total:c[i],maximum:type==='ra'?4:type==='rs'?3:6,scoringMode:'ai'},
      gpt:{status:'assessed',pronunciation:{score:p[i]},fluency:{score:f[i]}}}))};
  const r=legacySummary(a);
  assert.equal(r.openai.overallScore,69);assert(Math.abs(r.openai.performancePercent-74.0405015776303)<1e-10);
  assert.equal(r.azure.overallScore,null);
});
test('Content zero gates all traits; fluent irrelevant answers and explicit skips cannot disappear',()=>{
  for(const type of Object.keys(report.WEIGHTS)){
    const a=attempt();for(const [i,q]of a.questions.entries())if(q.type===type)a.responses[i].content.total=0;
    const r=legacySummary(a).openai;
    assert.equal(r.overallScore,Math.round(10+80*(101-report.WEIGHTS[type])/101));
    for(const row of r.questions.filter(row=>row.type===type)){assert.equal(row.total,0);assert.equal(row.pronunciation,0);assert.equal(row.fluency,0);}
  }
  const a=attempt();a.responses=a.responses.map(()=>({skipped:true}));
  let r=legacySummary(a);assert.equal(r.openai.overallScore,10);assert.equal(r.azure.overallScore,10);assert.equal(r.openai.unansweredCount,27);
  const b=attempt();b.responses[7]={skipped:true};b.responses[8]={skipped:true};
  r=legacySummary(b);assert.equal(r.openai.overallScore,87);assert.equal(r.openai.unansweredCount,2);assert.equal(r.openai.byType.find(g=>g.type==='rs').maximum,130);
});
test('Pending, invalid, provisional and stale marks withhold only the affected provider, with full denominators',()=>{
  const mutations=[r=>delete r.azure.fluency,r=>r.azure.fluency.score=null,r=>r.azure.fluency.score=6,
    r=>r.azure.fluency.score=4.5,r=>r.azure.fluency.maximum=100,r=>r.azure.status='unavailable',
    r=>r.azure.recordingHash='wrong-audio',r=>r.azure.score_provisional=true,
    r=>r.azure.deliveryEvidence={sufficient:false}];
  for(const mutate of mutations){const a=attempt();mutate(a.responses[1]);const r=legacySummary(a);
    assert.equal(r.openai.overallScore,90);assert.equal(r.azure.overallScore,null);assert.equal(r.azure.assessedCount,26);
    assert.equal(r.azure.byType[0].count,6);assert.deepEqual(r.azure.missingQuestions.map(row=>row.index),[1]);
  }
  for(const mutate of [r=>delete r.content,r=>r.content.total=NaN,r=>r.content.total=-1,r=>r.content.total=.5,
    r=>r.content.maximum=999,r=>r.content.scoringMode='local',r=>r.content.score_provisional=true,r=>r.content.needs_semantic_review=true,
    r=>delete r.recording]){
    const a=attempt();mutate(a.responses[1]);const r=legacySummary(a);assert.equal(r.openai.overallScore,null);assert.equal(r.azure.overallScore,null);
  }
});
test('A timer-submitted unvisited question is zero, but unexplained holes in visited answers stay pending',()=>{
  const a=attempt();a.index=20;a.responses=a.responses.slice(0,20);const r=legacySummary(a).openai;
  assert.equal(r.assessedCount,27);assert.equal(r.unansweredCount,8);assert(r.overallScore<90);
  const b=attempt();delete b.responses[2];assert.equal(legacySummary(b).openai.overallScore,null);
  const c=attempt();c.status='active';assert.equal(legacySummary(c).openai.overallScore,null);
});
test('Task counts do not multiply their published weight, and unsupported or mismatched coverage cannot vanish',()=>{
  const a=attempt();for(const [i,q]of a.questions.entries())if(q.type==='rs')a.responses[i].content.total=1;
  const initial=legacySummary(a).openai;
  for(const [i,q]of [...a.questions].entries())if(q.type==='rs'){a.questions.push(structuredClone(q));a.responses.push(structuredClone(a.responses[i]));a.questionCount++;}
  assert.equal(legacySummary(a).openai.overallScore,initial.overallScore);
  const b=attempt();b.questions.push({type:'unknown'});b.responses.push({skipped:true});b.questionCount++;
  assert.equal(legacySummary(b).openai.overallScore,null);assert.equal(legacySummary(b).openai.supported,false);
  const c=attempt();c.questionCount++;assert.equal(legacySummary(c).openai.coverageValid,false);assert.equal(legacySummary(c).openai.overallScore,null);
  const d=attempt();d.questions=d.questions.filter(q=>q.type==='di');d.responses=d.questions.map(q=>({recording:{hash:'saved'},content:{total:6,maximum:6,scoringMode:'ai'},gpt:delivery()}));d.questionCount=5;
  const partial=legacySummary(d).openai;assert.equal(partial.overallScore,90);assert.equal(partial.fullProfile,false);assert.equal(partial.weightTotal,31);
});
test('Recording-matched instructor overrides are disclosed; stale overrides and global legacy caps are not applied',()=>{
  const a=attempt();a.overall={overallScore:10};a.combinedOverall={overallScore:10};delete a.responses[7].gpt;
  const override={score:5,maximum:5,source:'instructor_override',recordingHash:a.responses[7].recording.hash};
  a.responses[7].manualDeliveryOverrides={gpt:{pronunciation:override,fluency:override}};
  let r=legacySummary(a).openai;assert.equal(r.overallScore,90);assert.equal(r.manualOverrideCount,1);
  override.recordingHash='old-audio';r=legacySummary(a).openai;assert.equal(r.overallScore,null);assert.equal(r.manualOverrideCount,0);
});
test('Saved detail and history recalculate identically without paid calls, audio leakage or mark changes',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-weighted-')),app=require('express')();app.use(require('express').json());
  let calls=0;const forbidden=async()=>{calls++;throw Error('No grading on a saved report read.');};
  const lab=require('../speaking-mock').installSpeakingMock(app,{directory,verifyToken:token=>token==='alice'?'alice':null,getAccount:async()=>({}),
    gptAvailable:true,azureAvailable:true,callModel:forbidden,assessGpt:forbidden,assessAzure:forbidden,assessOverall:forbidden,assessAzureOverall:forbidden});
  const a=attempt();a.overall={status:'assessed',overallScore:10};a.combinedOverall={status:'assessed',overallScore:10};
  await lab.store.update('alice',a.id,()=>a);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await lab.waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port+'/api/speaking-mocks';
  const detail=await(await fetch(base+'/attempts/'+a.id,{headers:{'x-session-token':'alice'}})).json();
  const history=await(await fetch(base+'/attempts',{headers:{'x-session-token':'alice'}})).json();
  assert.equal(detail.speakingReport.openai,undefined);assert.equal(detail.speakingReport.azure.overallScore,80);
  assert.deepEqual(history[0].speakingReport,detail.speakingReport);assert(!JSON.stringify(detail).includes('PRIVATE_AUDIO'));assert(!JSON.stringify(history).includes('PRIVATE_AUDIO'));
  assert.equal(calls,0);assert.deepEqual(await lab.store.get('alice',a.id),a);
  assert.equal((await fetch(base+'/attempts/'+a.id)).status,401);
});
test('Retry repairs a missing trait without erasing its verified companion, and content gates avoid further delivery calls',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-trait-retry-')),app=require('express')();app.use(require('express').json());
  let calls=0;const forbidden=async()=>{throw Error('Completed stages must not be repeated.');};
  const lab=require('../speaking-mock').installSpeakingMock(app,{directory,verifyToken:()=> 'alice',getAccount:async()=>({}),gptAvailable:true,azureAvailable:true,
    callModel:forbidden,transcribe:forbidden,assessGpt:forbidden,assessOverall:forbidden,assessAzureOverall:forbidden,
    assessAzure:async()=>{if(++calls===1)throw Error('Temporary provider failure');return {pronunciation:{score:null,status:'unassessed'},fluency:{score:4,status:'scored'}};}});
  const q=structuredClone(bank.papers[0].questions.find(q=>q.type==='rs')),id=crypto.randomUUID();
  await lab.store.update('alice',id,()=>({id,status:'submitted',index:1,questionCount:1,questions:[q],grading:{status:'complete'},
    responses:[{recording:{mime:'audio/webm',data:'PRIVATE_AUDIO',hash:'saved'},transcript:q.text,content:{total:3,maximum:3},
      azure:{...delivery(),recordingHash:'saved',fluency:{score:null,status:'unassessed'}},gpt:delivery(1)}]}));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await lab.waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const url='http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts/'+id;
  const retry=async()=>{assert.equal((await fetch(url+'/retry',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,200);await lab.waitForJobs();return lab.store.get('alice',id);};
  let saved=await retry();assert.equal(saved.responses[0].azure.pronunciation.score,5);assert.equal(legacySummary(saved).azure.overallScore,null);
  saved=await retry();assert.equal(saved.responses[0].azure.pronunciation.score,5);assert.equal(saved.responses[0].azure.fluency.score,4);
  assert.equal(legacySummary(saved).azure.overallScore,84);assert.equal(calls,2);
  await lab.store.update('alice',id,a=>{a.responses[0].content.total=0;delete a.responses[0].gpt;delete a.responses[0].azure;return a;});
  saved=await retry();assert.equal(calls,2);assert.equal(legacySummary(saved).azure.overallScore,10);assert.equal(legacySummary(saved).azure.overallScore,10);
});

test('Per-answer Azure receives every PCM sample from the first second for every Speaking task',async()=>{
 const azure=require('../speaking-delivery');
 const samples=Buffer.alloc(12*32000);
 for(let i=6*32000;i<samples.length;i+=2)samples.writeInt16LE(100,i);
 const original=azure.pcmWav(samples);
 const transcript='These twelve spoken words represent an answer that begins after six seconds.';
 for(const type of ['ra','rs','di','rl','sgd','rts']){
  let sent=0;
  await azure.assessRecording({mime:'audio/wav',data:original.toString('base64')},{
   question:{type,text:transcript},transcript,apiKey:'test-only',endpoint:'https://example.test/speech',
   bandPolicy:azure.STRICT_VERSION,
   request:async(_,args)=>{
    sent++;
    assert.deepEqual(azure.pcmData(args.body),samples);
    return {ok:true,json:async()=>({RecognitionStatus:'Success',Duration:6e7,NBest:[{PronunciationAssessment:{AccuracyScore:90,FluencyScore:90}}]})};
   }
  });
  assert.equal(sent,1,type);
 }
});
test('2B applies the rounded upper adjustment once in the submitted report',()=>{
  const a=attempt();
  const version=require('../full-mock/intonation-aggregate').VERSION;
  a.assessmentProfile={intonationPolicy:version};
  const before=report.summarize(a).azure.overallScore;
  assert.equal(before,80);
  for(const type of ['rl','sgd']){
    const index=a.questions.findIndex(q=>q.type===type);
    a.responses[index].azure.deliveryEvidence={intonationShadow:{version,holistic:{
      span:7,eligible:true,long:true,consistent:false,targets:10,loud:3,
      calibration:{type,words:100,placed:9,breaks:20,run:5,accuracy:94,low:0,repeats:0}
    }}};
  }
  for(let i=0;i<2;i++)assert.equal(report.summarize(a).azure.overallScore,88);
});

test('3D uses native content once in both mock reports and skips incomplete calibration',()=>{
  const a=attempt(),version=require('../full-mock/intonation-aggregate').VERSION;
  a.assessmentProfile={intonationPolicy:version};
  const items={};
  const rows=a.questions.flatMap(({type},i)=>{
    if(type==='intro')return [];
    const intonationShadow={version,holistic:{calibration:{type,accuracy:95,placed:5,breaks:10}}};
    a.responses[i].azure.deliveryEvidence={intonationShadow};
    items[i]={stages:{delivery:{status:'complete',intonationShadow}}};
    return [{id:i,type,valid:true,result:{scores:{content:a.responses[i].content.total}}}];
  });
  const {deliveryOffsets}=require('../full-mock/aggregation');
  const config=require('../full-mock/profiles').SNAPSHOT;
  const state={assessment:{items,snapshot:{scoringSources:{files:{'full-mock/intonation-aggregate.js':{version}}}}}};
  const fractions=Object.fromEntries(rows.map(r=>[r.type,.875]));
  const offset=()=>deliveryOffsets(rows,state,config,80,config.profiles.speaking,fractions).di;
  for(let i=0;i<2;i++){
    assert.equal(report.summarize(a).azure.overallScore,90);
    assert.equal(offset(),10/80);
  }
  for(const item of Object.values(items))item.stages.delivery.intonationShadow.holistic.calibration.accuracy=92;
  assert.equal(report.summarize(a).azure.overallScore,75);
  assert.equal(offset(),-5/80);
  const di=rows.find(r=>r.type==='di');
  delete items[di.id].stages.delivery.intonationShadow.holistic.calibration;
  assert.equal(report.summarize(a).azure.overallScore,80);
  assert.equal(offset(),0);
});

test('Speaking history closes overdue attempts once and agrees with detail without rereading complete or held jobs',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-history-')),app=require('express')();
  const now=901000,owner='alice';
  const service=require('../speaking-mock').installSpeakingMock(app,{directory,now:()=>now,
    verifyToken:token=>token===owner?owner:null,getAccount:async()=>({}),callModel:assert.fail,assessAzure:assert.fail});
  const server=app.listen(0,'127.0.0.1');await require('node:events').once(server,'listening');
  t.after(async()=>{server.closeAllConnections();server.close();await service.stop();await fs.rm(directory,{recursive:true,force:true});});
  const pending=attempt(),done=attempt(),held=attempt(),fresh=attempt();
  for(const a of [pending,done,held,fresh]){
    a.finishedAt=a===fresh?now-1:1000;
    if(a!==done)for(const response of a.responses)delete response.azure;
    if(a===held)a.instructorReview={version:require('../mock-result-review').VERSION,status:'pending'};
    await service.store.update(owner,a.id,()=>a);
  }
  const reads=[],hash=require('../scoring-jobs').hash;
  service.progressive.jobs.list=async(uid,id)=>{
    reads.push([uid,id]);
    return pending.responses.map((r,index)=>({data:{index,recordingHash:r.recording.hash,
      questionHash:hash(pending.questions[index]),patch:{azure:delivery(4)}}}));
  };
  const get=async(route='')=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/speaking-mocks/attempts'+route,{headers:{'x-session-token':owner}});
    assert.equal(res.status,200);return res.json();
  };
  const history=await get(),row=a=>history.find(item=>item.id===a.id);
  assert.deepEqual(reads,[[owner,pending.id]]);
  assert.equal(row(held).resultStatus.status,'awaiting-instructor');
  assert.equal(row(held).speakingReport,null);
  assert.equal(row(done).resultsReady,true);
  assert.equal(row(fresh).resultsReady,false);
  const detail=await get('/'+pending.id),status=await get('/'+pending.id+'/status');
  assert.equal(status.status,'ready');assert.equal(row(pending).resultStatus.status,status.status);
  assert.equal(row(pending).resultsReady,true);
  assert.deepEqual(row(pending).speakingReport,detail.speakingReport);
  assert.equal(detail.speakingReport.azure.overallScore,80);
  assert(!JSON.stringify(history).includes('PRIVATE_AUDIO'));
  assert.equal((await service.store.get(owner,pending.id)).assessment.status,'ready');
  assert.deepEqual(reads,[[owner,pending.id]]);
});
