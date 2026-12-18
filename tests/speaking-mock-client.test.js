'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createController}=require('../public/speaking-mock-client'),{installSpeakingMock}=require('../speaking-mock');
async function harness(t,{prepare=true,failUpload=false,backgroundEnabled=false,gradeGate=Promise.resolve(),audioCue=false,autoCheck=true,prosodyScoring=false,callModel}={}){
  let at=1000000,uid='alice',recorderStarts=0,permissionCalls=0,full=false;const nodes=new Map(),intervals=new Map(),requests=[],audios=[],events={window:new Map(),document:new Map()};let seq=0,lastRecorder;
  const listen=(scope,name,fn)=>{const rows=events[scope].get(name)||[];rows.push(fn);events[scope].set(name,rows);};
  class Element{constructor(id){this.id=id;this.hidden=false;this.disabled=false;this.textContent='';this.style={};nodes.set(id,this);}set innerHTML(text){this.html=text;if(this.id==='speakingMockPane'){for(const id of [...nodes.keys()])if(id!==this.id)nodes.delete(id);}for(const m of text.matchAll(/id="([^"]+)"/g))new Element(m[1]);}get innerHTML(){return this.html||'';}replaceChildren(){this.innerHTML='';}}
  const host=new Element('speakingMockPane');
  class Recorder{static isTypeSupported(type){return type==='audio/webm;codecs=opus';}constructor(){this.state='inactive';this.mimeType='audio/webm';lastRecorder=this;}start(){this.state='recording';if(!nodes.has('sm-check-record'))recorderStarts++;}stop(){if(this.state!=='recording')return;this.state='inactive';this.ondataavailable?.({data:new Blob([Buffer.alloc(this.empty?0:200,2)],{type:this.mimeType})});this.onstop?.();}}
  class Audio{constructor(url){this.url=url;this.currentTime=0;this.volume=1;audios.push(this);const id=url.split('/').at(-1).split('.mp3')[0];this.duration=url.startsWith('blob:')?3:(require('../approved-audio').entries[id]?.seconds||require('../content/speaking-mocks').papers.flatMap(p=>p.questions).find(q=>q.id===id)?.audioSeconds);}async play(){this.played=true;this.paused=false;this.playedAt=at;this.offset=this.currentTime;}pause(){this.paused=true;}}
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-mock-ui-')),app=require('express')();app.use(require('express').json());
  const lab=installSpeakingMock(app,{directory,backgroundEnabled,prosodyScoring,callModel,now:()=>at,verifyToken:token=>token==='alice'?'alice':null,getAccount:async()=>({}),gptAvailable:true,azureAvailable:true,
    gradeResponse:async q=>{await gradeGate;return({transcript:'A clear response.',content:{total:require('../speaking-mock-report').contentMaximum(q),maximum:require('../speaking-mock-report').contentMaximum(q),scoringMode:'ai'},gpt:{status:'assessed',pronunciation:{score:5},fluency:{score:5}},azure:{status:'assessed',pronunciation:{score:4},fluency:{score:5,fluencyPolicy:require('../speaking-fluency').QUICK_RECOVERY_VERSION}}});},
    assessOverall:async()=>({status:'assessed',overallScore:90,summary:'Clear across the mock.',pronunciation:{score:5},fluency:{score:5}})});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const env={document:{getElementById:id=>nodes.get(id)||null,hidden:false,addEventListener:(name,fn)=>listen('document',name,fn)},addEventListener:(name,fn)=>listen('window',name,fn),Date:{now:()=>at},MediaRecorder:Recorder,Audio,Blob,crypto:require('node:crypto').webcrypto,
    localStorage:{getItem:key=>key==='pte_session_token'?'alice':null},sessionStorage:{getItem:()=>null},
    navigator:{mediaDevices:{getUserMedia:async()=>{permissionCalls++;return {getTracks:()=>[{stop(){}}]};}}},
    URL:{createObjectURL:()=> 'blob:mock-'+(++seq),revokeObjectURL(){}},confirm:()=>true,
    setInterval:fn=>{const id=++seq;intervals.set(id,fn);return id;},clearInterval:id=>intervals.delete(id),
    PortalExamMode:{prepare:async()=>{full=prepare;return prepare;},set:(owner,active)=>{full=active;},isLocked:()=>false},
    fetch:async(url,options={})=>{requests.push({url,...options});if(failUpload&&url.includes('/recordings/')&&options.method==='POST'){failUpload=false;return {ok:false,json:async()=>({error:'Upload interrupted'})};}return fetch(base+url,options);}
  };
  const cueAudio=audioCue?require('./fixtures/speaking-audio-context')(env):null;
  const controller=createController(env,{getUserId:()=>uid});
  t.after(async()=>{controller.reset();await lab.waitForJobs();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
  const flush=async()=>{for(let n=0;n<25;n++)await new Promise(resolve=>setImmediate(resolve));};
  const tick=async ms=>{at+=ms;for(const audio of audios)if(audio.played&&!audio.paused&&!audio.ended&&audio.duration&&at>=audio.playedAt+(audio.duration-audio.offset)*1000){audio.ended=true;audio.onended?.();}cueAudio?.run();for(const fn of [...intervals.values()])await fn();await flush();const ends=Date.now()+3000;while(nodes.get('sm-record-status')?.textContent==='Preparing your response…'&&Date.now()<ends)await new Promise(resolve=>setTimeout(resolve,1));};
  const rawClick=data=>host.onclick({target:{closest:()=>({dataset:data,disabled:false})}});
  const finishCheck=async()=>{await rawClick({sm:'check-record'});await tick(10001);await rawClick({sm:'check-play'});await tick(3001);host.onchange({target:{id:'sm-check-heard',checked:true}});await rawClick({sm:'check-begin'});};
  return {env,host,nodes,requests,audios,controller,lab,flush,cueAudio,finishCheck,rawClick,fire:async(name,scope='window')=>{await Promise.all((events[scope].get(name)||[]).map(fn=>fn()));await flush();},
    click:async data=>{await rawClick(data);if(autoCheck&&['start','reattempt'].includes(data.sm)&&nodes.has('sm-check-record'))await finishCheck();},tick,
    active:async()=>{const [row]=await lab.store.list('alice');return row&&lab.store.update('alice',row.id,a=>a);},
    interruptCapture:()=>{lastRecorder.empty=true;lastRecorder.onerror();},starts:()=>recorderStarts,permissions:()=>permissionCalls,protected:()=>full,user:value=>uid=value};
}

test('Headset check records and plays locally before creating a timed mock, with explicit sound confirmation',async t=>{
 const h=await harness(t,{autoCheck:false});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 assert.match(h.host.innerHTML,/Check your microphone and headphones/);assert.equal(h.permissions(),0);assert.equal(await h.active(),undefined);
 await h.rawClick({sm:'check-begin'});assert.equal(await h.active(),undefined);
 await h.rawClick({sm:'check-record'});await h.tick(9999);assert(h.nodes.get('sm-check-play').disabled);await h.tick(2);
 assert.equal(h.permissions(),1);assert.equal(h.starts(),0);assert.equal(h.requests.filter(r=>r.method==='POST').length,0);
 h.host.onchange({target:{id:'sm-check-heard',checked:true}});await h.rawClick({sm:'check-begin'});assert.equal(await h.active(),undefined);
 h.host.oninput({target:{id:'sm-volume',value:'0.4'}});await h.rawClick({sm:'check-play'});assert(h.audios.at(-1).url.startsWith('blob:'));assert.equal(h.audios.at(-1).volume,0.4);await h.tick(3001);
 await h.rawClick({sm:'check-begin'});assert.equal(await h.active(),undefined,'Listening alone does not confirm the headset.');
 h.host.onchange({target:{id:'sm-check-heard',checked:true}});await h.rawClick({sm:'check-begin'});
 assert.equal((await h.active()).index,0);assert.equal(h.permissions(),1);assert.equal(h.protected(),true);assert.equal(h.starts(),0);
 assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.includes('/recordings/')).length,0,'Headset samples are never uploaded.');
});
test('Leaving the headset check stops the sample and microphone without creating an attempt',async t=>{
 const h=await harness(t,{autoCheck:false});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});await h.rawClick({sm:'check-record'});
 await h.rawClick({sm:'reload'});await h.tick(5000);assert.equal(await h.active(),undefined);assert.equal(h.requests.filter(r=>r.method==='POST').length,0);assert.equal(h.starts(),0);
});
test('Denied microphone access and blocked sample playback keep the mock unstarted and allow another check',async t=>{
 const h=await harness(t,{autoCheck:false});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});const microphone=h.env.navigator.mediaDevices.getUserMedia;
 h.env.navigator.mediaDevices.getUserMedia=async()=>{throw Error('Microphone permission denied');};await h.rawClick({sm:'check-record'});
 assert.match(h.nodes.get('sm-notice').textContent,/Microphone permission denied/);assert.equal(await h.active(),undefined);
 h.env.navigator.mediaDevices.getUserMedia=microphone;await h.rawClick({sm:'check-record'});await h.tick(10001);
 const Audio=h.env.Audio;h.env.Audio=class extends Audio{async play(){throw Error('Playback blocked');}};await h.rawClick({sm:'check-play'});
 assert.match(h.nodes.get('sm-notice').textContent,/Playback was blocked/);h.host.onchange({target:{id:'sm-check-heard',checked:true}});await h.rawClick({sm:'check-begin'});assert.equal(await h.active(),undefined);
 h.env.Audio=Audio;await h.rawClick({sm:'check-play'});assert.equal(h.nodes.get('sm-notice').textContent,'');await h.tick(3001);h.host.onchange({target:{id:'sm-check-heard',checked:true}});
 await h.rawClick({sm:'check-record'});await h.tick(10001);await h.rawClick({sm:'check-begin'});assert.equal(await h.active(),undefined,'A new sample must be listened to and confirmed again.');
});
test('A delayed begin response and a fast device clock do not consume the visible audio countdown',async t=>{
 const h=await harness(t),clock=h.env.Date.now;h.env.Date.now=()=>clock()+300000;
 await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});const saved=await h.active(),index=saved.questions.findIndex(q=>q.type==='rl');
 await h.lab.store.update('alice',saved.id,a=>{a.index=index;delete a.questionStartedAt;return a;});await h.controller.open();const request=h.env.fetch;
 h.env.fetch=async(url,options)=>{const response=await request(url,options);if(url.endsWith('/begin'))await h.tick(5000);return response;};
 await h.click({sm:'resume',id:saved.id});const prompts=()=>h.audios.filter(a=>(a.url.startsWith('/speaking-mock-audio/')||a.url.startsWith('/practice-audio/')));
 assert.equal(prompts().length,0);await h.tick(2999);assert.equal(prompts().length,0);await h.tick(1);assert.equal(prompts().length,1);assert.equal(prompts()[0].offset,0);
});
test('A quiet pause in a Speaking Mock leaves the recorder running to the response deadline',async t=>{
 const h=await harness(t,{audioCue:true});
 await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type==='ra');
 await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});
 const started=await h.active(),clock=require('../speaking-mock').timing(started,h.env.Date.now());
 h.env.microphoneSample=155;
 await h.tick(clock.recordingAt-h.env.Date.now()+500);
 assert.equal(h.starts(),1);
 h.env.microphoneSample=128;
 await h.tick(100);
 await h.tick(4100);
 assert.match(h.nodes.get('sm-microphone-warning').textContent,/recording is still running/);
 assert.equal((await h.active()).responses[index],undefined,'A natural pause must not submit the recording early.');
 h.env.microphoneSample=155;
 await h.tick(100);
 assert.equal(h.nodes.get('sm-microphone-warning').textContent,'');
 await h.tick(clock.endsAt-h.env.Date.now());
 assert((await h.active()).responses[index]?.recording);
});
test('An empty interrupted mock capture can be retried within its existing response window',async t=>{
 const h=await harness(t);
 await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type==='ra');
 await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});
 const started=await h.active(),clock=require('../speaking-mock').timing(started,h.env.Date.now());
 await h.tick(clock.recordingAt-h.env.Date.now()+500);
 h.interruptCapture();await h.flush();
 assert.equal(h.nodes.get('sm-retry-recording').hidden,false);
 assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/recordings/'+index)).length,0);
 await h.click({sm:'retry-recording'});assert.equal(h.starts(),2);
 await h.tick(clock.endsAt-h.env.Date.now());
 assert((await h.active()).responses[index]?.recording);
 assert.equal(h.nodes.get('sm-retry-recording').hidden,true);
});
test('A saved Speaking Mock recording retries when the connection returns',async t=>{
 const h=await harness(t,{failUpload:true});
 await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type==='ra');
 await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});
 const started=await h.active(),clock=require('../speaking-mock').timing(started,h.env.Date.now());
 await h.tick(clock.recordingAt-h.env.Date.now()+500);
 await h.tick(clock.endsAt-h.env.Date.now());
 assert.equal((await h.active()).responses[index],undefined);
 await Promise.all([h.fire('online'),h.fire('online')]);
 assert((await h.active()).responses[index]?.recording);
 assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/recordings/'+index)).length,2);
});
test('Speaking mock reattempt skips the prompt and keeps preparation before recording',async t=>{
 const h=await harness(t);await h.controller.open();
 const id=require('node:crypto').randomUUID(),q=require('../content/speaking-mocks').papers[0].questions.find(item=>item.type==='rl');
 await h.lab.store.update('alice',id,()=>({id,reattemptOf:require('node:crypto').randomUUID(),paperId:'speaking-mock-1',title:'Retell retry',questions:[q],responses:[],index:0,status:'active',startedAt:1000000,deadline:1600000,questionCount:1,integrity:{protected:true,events:[]}}));
 await h.click({sm:'resume',id});assert.match(h.host.innerHTML,/data-sm="skip-audio"/);
 await h.click({sm:'skip-audio'});
 const saved=await h.lab.store.get('alice',id);assert(saved.promptFinishedAt);assert.equal(h.nodes.get('sm-audio-status').textContent,'Completed');assert.equal(h.starts(),0);
 await h.tick(q.preparation*1000+100);assert.equal(h.starts(),1);
});
test('Pause during a Speaking prompt freezes its timer and Continue seeks to the saved audio position',async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type==='rs');
 await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});await h.tick(3000);
 const prompt=h.audios.at(-1);prompt.currentTime=3.25;
 const before=await h.active();await h.click({sm:'pause'});
 const paused=await h.active();assert(paused.pause);assert.equal(paused.deadline,null);assert.equal(h.protected(),false);
 await h.tick(300000);assert.equal((await h.active()).index,index);
 await h.click({sm:'unpause'});await h.tick(100);
 const resumed=await h.active();assert.equal(resumed.pause,undefined);assert(resumed.deadline>before.deadline);
 assert(h.audios.at(-1).offset>=3.25&&h.audios.at(-1).offset<4);
});
test('Speaking Pause freezes before an in-flight answer upload and retries that saved answer after Continue',async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-4'});
 const first=await h.active(),q=first.questions[0],responseWindowMs=(3+q.preparation+q.seconds)*1000;
 await h.lab.store.update('alice',first.id,a=>{a.deadline=a.questionStartedAt+responseWindowMs+1500;return a;});
 await h.controller.open({attemptId:first.id});
 const request=h.env.fetch;let release,firstUpload=true,firstBody,started,settled;
 const waiting=new Promise(resolve=>{release=resolve;}),uploadStarted=new Promise(resolve=>{started=resolve;}),uploadSettled=new Promise(resolve=>{settled=resolve;});
 h.env.fetch=async(url,options)=>{
  if(firstUpload&&options.method==='POST'&&url.includes('/recordings/')){
   firstUpload=false;firstBody=options.body;started();await waiting;try{return await request(url,options);}finally{settled();}
  }
  return request(url,options);
 };
 t.after(()=>release());
 await h.tick((3+q.preparation)*1000);assert.equal(h.starts(),1);
 await h.tick(q.seconds*1000);await uploadStarted;
 try{
  const pausing=h.rawClick({sm:'pause'});
  await h.flush();
  assert(h.requests.some(r=>r.url.endsWith('/pause')),'The pause request must not wait for the audio upload.');
  await pausing;
  const paused=await h.active();assert.equal(paused.deadline,null);assert.equal(paused.pause.partialPending,false);
  await h.tick(120000);
  const fromServer=await h.env.fetch('/api/speaking-mocks/attempts/'+first.id,{headers:{'x-session-token':'alice'}}).then(r=>r.json());
  assert.equal(fromServer.status,'active');assert.equal(fromServer.pause.id,paused.pause.id);assert.equal(fromServer.index,0);
  await h.click({sm:'unpause'});
  const resumed=await h.active();assert.equal(resumed.status,'active');assert.equal(resumed.index,0);assert(resumed.responses[0].recording);
  const uploads=h.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/recordings/0'));
  assert.equal(uploads.length,1,'Continue sends the retry before the first upload can reach the server.');
  assert.deepEqual(await firstBody.arrayBuffer(),await uploads[0].body.arrayBuffer());
  assert.equal(resumed.deadline-h.env.Date.now(),paused.pause.remainingMs);
 }finally{release();await uploadSettled;}
 await h.flush();assert.match(h.host.innerHTML,/Item 1 of/);
});
test('Save and Exit cannot split a speaking response',async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-4'});
 const first=await h.active(),q=first.questions[0];
 await h.tick((3+q.preparation)*1000+100);assert.equal(h.starts(),1);
 const denied=await h.env.fetch('/api/speaking-mocks/attempts/'+first.id+'/pause',{method:'POST',headers:{'x-session-token':'alice','Content-Type':'application/json'},body:JSON.stringify({index:0})});
 assert.equal(denied.status,409);
 await h.click({sm:'pause'});await h.tick(300);
 const current=await h.active();
 assert(!current.pause);assert.equal(current.index,0);assert.equal(h.starts(),1);
 assert.equal(current.responses[0],undefined);
});
test('A delayed Pause cannot freeze a different Speaking question or replay after Continue',async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-4'});
 const first=await h.active(),pauseId=h.env.crypto.randomUUID(),base='/api/speaking-mocks/attempts/'+first.id;
 const post=(route,body)=>h.env.fetch(base+route,{method:'POST',headers:{'x-session-token':'alice','Content-Type':'application/json'},body:JSON.stringify(body)});
 await h.click({sm:'next'});assert.equal((await h.active()).index,1);
 assert.equal((await post('/pause',{index:0,pauseId})).status,409);assert.equal((await h.active()).pause,undefined);
 const pauseBody={index:1,pauseId,expectedDeadline:first.deadline};
 const paused=await post('/pause',pauseBody).then(r=>r.json());assert.equal(paused.pause.id,pauseId);
 assert.deepEqual((await post('/pause',pauseBody).then(r=>r.json())).pause,paused.pause);
 await h.tick(1000);
 assert((await post('/resume',{pauseId})).ok);
 assert.equal((await post('/pause',pauseBody)).status,409);assert.equal((await h.active()).pause,undefined);
 assert.equal((await post('/pause',{...pauseBody,pauseId:h.env.crypto.randomUUID()})).status,409);
});
for(const type of ['rl','sgd','rts'])test(type+': a full visible lead-in and preparation follow real prompt completion, even when playback is delayed',async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type===type);await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});
 const prompts=()=>h.audios.filter(a=>(a.url.startsWith('/speaking-mock-audio/')||a.url.startsWith('/practice-audio/')));
 assert.equal(prompts().length,0);await h.tick(2999);assert.equal(prompts().length,0);await h.tick(1);
 const audio=prompts().at(-1);assert.equal(audio.offset,0);audio.playedAt+=5000;
 await h.tick(audio.duration*1000);assert.equal(h.starts(),0);assert.equal(h.nodes.get('sm-record-status').textContent,'Listening');assert.equal(h.nodes.get('sm-record-bar').style.width,'0%');
 await h.tick(5001);assert.match(h.nodes.get('sm-record-status').textContent,/Preparation time: 0:10/);assert.equal(h.starts(),0);
 await h.tick(9999);assert.equal(h.starts(),0);await h.tick(1);assert.equal(h.starts(),1);
 await h.tick(first.questions[index].seconds*1000-1);assert.equal((await h.active()).responses[index],undefined);
 await h.tick(1);await h.flush();const saved=await h.active();assert(saved.responses[index].recording);assert.equal(prompts().length,1);
});
test('the active mock shows a verified clear image with enlargement while preserving the saved question',async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const saved=await h.active(),index=saved.questions.findIndex(q=>q.type==='di');await h.lab.store.update('alice',saved.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:saved.id});const q=(await h.active()).questions[index],entry=require('../di-image-display').manifest.entries[q.id];
 assert(h.host.innerHTML.includes('src="'+entry.displayImageUrl+'"'));assert(h.host.innerHTML.includes('data-original-image="'+q.imageUrl+'"'));assert.match(h.host.innerHTML,/Enlarge image/);assert.match(h.host.innerHTML,/sm-image-dialog/);
 assert.equal(q.displayImageUrl,undefined);assert.equal(q.imageUrl,entry.originalImageUrl);
});
test('background results show only a preparing banner, poll automatically and open the complete report',async t=>{
  let release;const gradeGate=new Promise(resolve=>release=resolve),h=await harness(t,{backgroundEnabled:true,gradeGate}),paper=require('../content/speaking-mocks').papers[0],id=require('node:crypto').randomUUID();
  const questions=structuredClone(paper.questions),index=questions.length-1,responses=questions.map(()=>({skipped:true}));responses[index]={recording:{mime:'audio/webm',data:Buffer.alloc(200,7).toString('base64'),hash:'saved'},transcript:'Saved response.'};
  await h.lab.store.update('alice',id,()=>({id,paperId:paper.id,title:paper.title,status:'submitted',questions,responses,questionCount:27,index:questions.length,startedAt:1,deadline:2,grading:{status:'pending'},assessmentProfile:{mode:'progressive-v1',owner:'alice',diBackend:'academy'},integrity:{events:[]}}));
  await h.controller.open({history:true});await h.click({sm:'resume',id});assert.match(h.host.innerHTML,/Preparing your results/);assert.match(h.host.innerHTML,/opens your report automatically/);assert.doesNotMatch(h.host.innerHTML,/Retry unavailable|Individual question feedback|Sample answer|Your transcript/);
  await h.tick(3000);assert(h.requests.some(r=>r.url.endsWith('/status')));release();await h.lab.waitForJobs();await h.tick(3000);assert.match(h.host.innerHTML,/Speaking score report/);assert.doesNotMatch(h.host.innerHTML,/Retry unavailable/);assert(h.nodes.get('sm-results-summary').innerHTML.includes('/90'));
});

test('Delayed Speaking reports publish once after 15 minutes without counting unresolved traits as zero',async t=>{
 const h=await harness(t),report=require('../speaking-mock-report'),{hash}=require('../scoring-jobs');
 const paper=require('../content/speaking-mocks').papers[3],id=require('node:crypto').randomUUID();
 const questions=structuredClone(paper.questions),[waiting,partial]=questions.flatMap((q,i)=>q.type==='rs'?[i]:[]);
 const responses=questions.map((q,i)=>({recording:{mime:'audio/webm',data:Buffer.alloc(200,i).toString('base64'),hash:'saved-'+i},
  content:{total:report.contentMaximum(q),maximum:report.contentMaximum(q),scoringMode:'ai'},
  azure:{status:'assessed',pronunciation:{score:4},fluency:{score:5}}}));
 const completeResponses=structuredClone(responses);
 delete responses[waiting].content;delete responses[partial].content;delete responses[partial].azure.pronunciation;
 const a={id,paperId:paper.id,title:paper.title,status:'submitted',questions,responses,questionCount:27,index:questions.length,startedAt:1,
  finishedAt:h.env.Date.now(),deadline:2,grading:{status:'complete'},integrity:{events:[]}};
 await h.lab.store.update('alice',id,()=>a);
 await h.lab.progressive.jobs.enqueue({id:'verified-traits',owner:'alice',groupId:id,inputHash:hash(id),data:{index:partial,
  questionHash:hash(questions[partial]),recordingHash:responses[partial].recording.hash,stages:{},
  patch:{content:completeResponses[partial].content,azure:{status:'assessed',fluency:{score:5}}}}});
 await h.controller.open({attemptId:id});
 assert.match(h.host.innerHTML,/Preparing your results/);
 await h.tick(600000);assert.match(h.host.innerHTML,/Preparing your results/);
 await h.tick(299999);assert.match(h.host.innerHTML,/Preparing your results/);
 const url='/api/speaking-mocks/attempts/'+id,headers={'x-session-token':'alice'};
 assert.equal((await h.env.fetch(url+'/recordings/'+partial,{headers})).status,409);
 await h.tick(1);assert.match(h.host.innerHTML,/Speaking score report/);
 assert.doesNotMatch(h.nodes.get('sm-results-summary').innerHTML,/Provisional|Assessments still pending|estimate/i);
 assert.match(h.nodes.get('sm-results-summary').innerHTML,/25 of 27 responses assessed/);
 const snapshot=await h.env.fetch(url,{headers}).then(r=>r.json()),value=snapshot.speakingReport.azure;
 assert.equal(snapshot.resultsReady,true);assert.equal(snapshot.resultStatus.status,'ready');
 assert.equal(value.assessedCount,25);assert.equal(value.partialCount,0);assert.equal(value.excludedCount,2);
 assert.equal(value.byType.find(g=>g.type==='rs').maximum,104);
 for(const i of [waiting,partial]){
   assert.equal(snapshot.responses[i].content,null);
   assert.equal(snapshot.responses[i].providers.azure,null);
   assert.equal(snapshot.responses[i].exclusion.reason,'assessment-unavailable');
 }
 assert.equal((await h.env.fetch(url+'/recordings/'+partial,{headers})).status,200);
 assert.equal((await h.env.fetch(url+'/recordings/'+partial)).status,401);
 const saved=await h.lab.store.get('alice',id);
 assert.deepEqual(saved.responses[partial].content,completeResponses[partial].content);
 assert.equal(saved.responses[partial].azure.fluency.score,5);
 const retried=await h.env.fetch(url+'/retry',{headers,method:'POST'}).then(r=>r.json());
 assert.deepEqual(retried.speakingReport,snapshot.speakingReport);
 assert.equal(retried.grading.status,'complete');
 assert.deepEqual(await h.lab.store.get('alice',id),saved);
});

test('Cancelling protected-screen preflight creates no attempt and does not open the microphone',async t=>{
  const h=await harness(t,{prepare:false});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
  assert.equal(h.permissions(),1);assert.equal(h.requests.filter(r=>r.method==='POST').length,0);assert.equal(await h.active(),undefined);
});
test('Next opens the following question without a confirmation when the current question is unanswered',async t=>{
 const h=await harness(t);h.env.confirm=()=>{throw Error('Next must not open a confirmation.');};
 await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});await h.click({sm:'next'});
 const saved=await h.active();assert.equal(saved.index,1);assert.equal(saved.responses[0].skipped,true);assert.match(h.host.innerHTML,/Item 2 of 28/);
 assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/next')).length,1);
});
test('Next saves an in-flight recording before advancing and repeated clicks cannot skip another question',async t=>{
 const h=await harness(t);h.env.confirm=()=>{throw Error('Next must not open a confirmation.');};
 await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});await h.tick(28100);
 const request=h.env.fetch;let release;
 h.env.fetch=(url,options)=>url.endsWith('/recordings/0')&&options?.method==='POST'?new Promise(resolve=>{release=()=>resolve(request(url,options));}):request(url,options);
 const first=h.click({sm:'next'});await h.flush();assert.equal(typeof release,'function');assert.equal((await h.active()).index,0);assert.equal(h.nodes.get('sm-next').disabled,true);
 await h.click({sm:'next'});release();await first;
 const saved=await h.active();assert.equal(saved.index,1);assert(saved.responses[0].recording);assert(!saved.responses[0].skipped);
 assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/recordings/0')).length,1);assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/next')).length,1);
});
test('mock Repeat Sentence waits for audio and one beep, keeping 15 seconds after a late prompt finish',async t=>{
 const h=await harness(t,{audioCue:true});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type==='rs');
 await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});let a=await h.active();
 await h.tick(a.questionStartedAt+3001-h.env.Date.now());assert.equal(h.cueAudio.tones.length,0);
 const audio=h.audios.at(-1);audio.playedAt+=1000; // Simulate a slow playback start.
 await h.tick(a.questions[index].audioSeconds*1000);assert.equal(h.starts(),0);assert.equal(h.cueAudio.tones.length,0);
 await h.tick(1000);assert.equal(h.cueAudio.tones.length,1);assert.equal(h.starts(),0);
 await h.tick(100);await h.tick(100);assert.equal(h.cueAudio.tones.length,1);assert.equal(h.starts(),0);
 await h.tick(100);assert.equal(h.starts(),1);const started=h.env.Date.now();
 await h.tick(14999);assert.equal((await h.active()).responses[index],undefined);
 await h.tick(1);await h.flush();a=await h.active();assert(a.responses[index].recording);assert.equal(h.env.Date.now()-started,15000);assert.equal(h.cueAudio.tones.length,1);
});
test('moving to the next mock question cancels a pending beep without saving a phantom response',async t=>{
 const h=await harness(t,{audioCue:true});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
 const first=await h.active(),index=first.questions.findIndex(q=>q.type==='rs');await h.lab.store.update('alice',first.id,a=>{a.index=index;delete a.questionStartedAt;return a;});
 await h.controller.open();await h.click({sm:'resume',id:first.id});const a=await h.active();await h.tick(a.questionStartedAt+3001-h.env.Date.now());await h.tick(a.questions[index].audioSeconds*1000);
 assert.equal(h.cueAudio.tones.length,1);await h.click({sm:'next'});await h.tick(300);assert.equal(h.starts(),0);assert.equal((await h.active()).responses[index].skipped,true);
});

test('One complete mock runs timed recording, reuses saved audio, hides feedback until submission and shows saved delivery feedback',async t=>{
  const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
  assert.equal(h.protected(),true);assert.match(h.host.innerHTML,/Recorded Answer/);assert.doesNotMatch(h.host.innerHTML,/Individual question feedback|Score|Transcript|Sample response|Replay/);
  for(let index=0;index<28;index++){
    const a=await h.active(),q=a.questions[index];const recordingAt=a.questionStartedAt+3000+(q.audioSeconds||0)*1000+q.preparation*1000+(q.startCueMs||0);
    if(q.audioSource){await h.tick(Math.max(0,a.questionStartedAt+3001-h.env.Date.now()));const count=h.audios.length;await h.tick(100);assert.equal(h.audios.length,count,'A prompt plays once.');}
    if(q.audioSource){await h.tick(q.audioSeconds*1000+100);await h.tick(q.preparation*1000+(q.startCueMs||0)+100);}else await h.tick(Math.max(0,recordingAt+100-h.env.Date.now()));assert.equal(h.starts(),index+1);
    await h.click({sm:'next'});
  }
  await h.lab.waitForJobs();await h.tick(3000);
  assert.equal(h.permissions(),1);assert.equal(h.protected(),false);assert.match(h.nodes.get('sm-results-summary').innerHTML,/90/);
  assert.doesNotMatch(h.host.innerHTML,/GPT pronunciation|OpenAI-based overall/);assert.match(h.host.innerHTML,/Pronunciation \/ fluency/);
  assert.match(h.nodes.get('sm-result-rows').innerHTML,/5\/5/);assert.match(h.nodes.get('sm-result-rows').innerHTML,/4\/5/);
  assert(h.requests.filter(r=>r.method==='POST'&&r.url.includes('/recordings/')).every(r=>r.headers['x-session-token']==='alice'));
  assert(h.audios.every(a=>(a.url.startsWith('/speaking-mock-audio/')||a.url.startsWith('/practice-audio/'))||a.url.startsWith('blob:')));
  assert.match(h.host.innerHTML,/Reattempt this mock/);
  const original=await h.active(),before=JSON.stringify(original);
  await h.controller.open({history:true});assert.match(h.host.innerHTML,/data-sm="reattempt"/);
  const prepare=h.env.PortalExamMode.prepare,posts=h.requests.filter(r=>r.method==='POST').length;
  h.env.PortalExamMode.prepare=async()=>false;await h.click({sm:'reattempt',id:original.id});
  assert.equal(h.requests.filter(r=>r.method==='POST').length,posts);assert.equal(h.permissions(),2);
  h.env.PortalExamMode.prepare=prepare;await h.click({sm:'reattempt',id:original.id});
  const creation=h.requests.findLast(r=>r.method==='POST'&&r.url.endsWith('/reattempt')),freshId=JSON.parse(creation.body).id;
  assert(creation.url.includes(original.id));assert.notEqual(freshId,original.id);
  const fresh=await h.lab.store.update('alice',freshId,a=>a);assert.equal(fresh.index,0);assert.deepEqual(fresh.responses,[]);assert.deepEqual(fresh.questions,original.questions);
  await h.tick(28100);assert.equal(h.starts(),29,'A reattempt can record the same introduction again.');await h.click({sm:'next'});
  assert.equal((await h.lab.store.update('alice',freshId,a=>a)).index,1);
  assert.equal(JSON.stringify(await h.lab.store.update('alice',original.id,a=>a)),before);

});

test('An interrupted upload reuses the captured recording rather than recording the response again',async t=>{
  const h=await harness(t,{failUpload:true});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
  await h.tick(28100);assert.equal(h.starts(),1);await h.click({sm:'next'});
  assert.equal((await h.active()).index,1);assert.equal(h.starts(),1);assert.equal(h.requests.filter(r=>r.method==='POST'&&r.url.includes('/recordings/')).length,2);
});

test('Saved history opens a completed mock without microphone access or a new submission',async t=>{
  const h=await harness(t);await h.controller.open({history:true});assert.match(h.host.innerHTML,/Your saved attempts/);assert.equal(h.permissions(),0);assert.equal(h.requests.filter(r=>r.method==='POST').length,0);
});

test('A fresh session token takes priority over stale local authentication',async t=>{
  const h=await harness(t);h.env.localStorage.getItem=()=> 'stale-token';h.env.sessionStorage.getItem=key=>key==='pte_session_token'?'alice':null;
  await h.controller.open({history:true});assert.match(h.host.innerHTML,/Your saved attempts/);assert(h.requests.every(r=>r.headers['x-session-token']==='alice'));
});

test('The final in-flight recording is saved before a whole-test deadline submits the mock',async t=>{
  const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});
  await h.tick(28100);assert.equal(h.starts(),1);
  const attempt=await h.active();await h.lab.store.update('alice',attempt.id,a=>{a.deadline=h.env.Date.now()+1000;return a;});
  // Refresh the active view so its server-owned deadline is current.
  await h.controller.open();await h.click({sm:'resume',id:attempt.id});
  await h.tick(1100);await h.lab.waitForJobs();
  const saved=await h.active();assert.equal(saved.status,'submitted');assert(saved.responses[0].recording);
  const upload=h.requests.findIndex(r=>r.method==='POST'&&r.url.endsWith('/recordings/0'));
  const finalRead=h.requests.findLastIndex(r=>r.method==='GET'&&r.url.endsWith('/attempts/'+attempt.id));
  assert(upload>=0&&upload<finalRead,'The final upload precedes submission reconciliation.');
});

async function savedReview(h){
  const id=require('node:crypto').randomUUID(),paper=require('../content/speaking-mocks').papers[0];
  await h.lab.store.update('alice',id,()=>({id,title:paper.title,paperId:paper.id,status:'submitted',index:28,
    questions:structuredClone(paper.questions),responses:[],questionCount:27,startedAt:1,deadline:2,
    grading:{status:'processing'},lease:{owner:'other-worker',expiresAt:h.env.Date.now()+1000000},integrity:{events:[]}}));
  await h.controller.open({history:true});await h.click({sm:'resume',id});return id;
}

test('An aborted result fetch keeps the report pending and automatically resumes status polling',async t=>{
  const h=await harness(t),id=await savedReview(h),request=h.env.fetch;let failed=false;
  h.env.fetch=async(url,args)=>{if(!failed&&url.endsWith('/attempts/'+id+'/status')){failed=true;throw new DOMException('Fetch is aborted','AbortError');}return request(url,args);};
  await h.tick(3000);assert.match(h.nodes.get('sm-notice').textContent,/retrying results automatically/);
  assert.doesNotMatch(h.nodes.get('sm-notice').textContent,/Fetch is aborted/);assert.doesNotMatch(h.host.innerHTML,/Individual question feedback/);
  await h.lab.store.update('alice',id,a=>{a.grading.status='complete';a.overall={overallScore:82,summary:'Saved legacy overall.'};return a;});
  await h.tick(3000);assert.match(h.host.innerHTML,/Preparing your results/);assert.doesNotMatch(h.host.innerHTML,/>82</);
  await h.lab.store.update('alice',id,a=>{a.responses=a.questions.map(()=>({skipped:true}));return a;});
  await h.tick(3000);assert.match(h.nodes.get('sm-results-summary').innerHTML,/27 skipped or unattempted responses count as zero/);
  assert.doesNotMatch(h.nodes.get('sm-results-summary').innerHTML,/>82</);assert.equal(h.nodes.get('sm-notice').textContent,'');
  const reads=h.requests.length;await h.tick(29999);assert.equal(h.requests.length,reads);await h.tick(1);assert.equal(h.requests.length,reads+1,'Completed results refresh saved marks every 30 seconds.');assert.equal(h.requests.at(-1).method,'GET');
});

test('Transient server errors back off, while an expired sign-in stops result polling',async t=>{
  const h=await harness(t),id=await savedReview(h),request=h.env.fetch;let calls=0;
  h.env.fetch=async(url,args)=>{if(url.endsWith('/attempts/'+id+'/status')){calls++;return {ok:false,status:calls<3?503:401,json:async()=>({error:calls<3?'Temporarily unavailable':'Please sign in again.'})};}return request(url,args);};
  await h.tick(3000);assert.equal(calls,1);await h.tick(3000);assert.equal(calls,2);
  await h.tick(3000);assert.equal(calls,2,'Repeated failures wait longer.');await h.tick(3000);assert.equal(calls,3);
  assert.equal(h.nodes.get('sm-notice').textContent,'Please sign in again.');await h.tick(30000);assert.equal(calls,3);
});

test('Repeated retry clicks send one action and a disconnected retry resumes read-only polling',async t=>{
  const h=await harness(t);await savedReview(h);const request=h.env.fetch;let rejectRetry,calls=0;
  h.env.fetch=async(url,args)=>{if(url.endsWith('/retry')){calls++;return new Promise((resolve,reject)=>{rejectRetry=reject;});}return request(url,args);};
  const first=h.click({sm:'retry'});await h.click({sm:'retry'});assert.equal(calls,1);
  rejectRetry(new DOMException('Fetch is aborted','AbortError'));await first;
  assert.match(h.nodes.get('sm-notice').textContent,/checking the results automatically/);
  const reads=h.requests.length;await h.tick(3000);assert.equal(h.requests.length,reads+1);assert.equal(calls,1,'Polling never resubmits a paid assessment action.');
});

test('A late polling failure cannot alter the history screen after leaving results',async t=>{
  const h=await harness(t),id=await savedReview(h),request=h.env.fetch;let rejectRead;
  h.env.fetch=async(url,args)=>url.endsWith('/attempts/'+id+'/status')?new Promise((resolve,reject)=>{rejectRead=reject;}):request(url,args);
  const polling=h.tick(3000);while(!rejectRead)await new Promise(resolve=>setImmediate(resolve));await h.controller.open({history:true});rejectRead(Error('Fetch is aborted'));await polling;
  assert.match(h.host.innerHTML,/Your saved attempts/);assert.equal(h.nodes.get('sm-notice').textContent,'');
});

test('Instructor overrides are labeled beside the RS scores in the results table',async t=>{
 const h=await harness(t),id=require('node:crypto').randomUUID(),q=require('../content/speaking-mocks').papers[0].questions.find(q=>q.type==='rs');
 const trait={score:5,maximum:5,source:'instructor_override',recordingHash:'saved-rs',reason:'Assigned manually by the instructor.'};
 await h.lab.store.update('alice',id,()=>({id,title:'Saved mock',status:'submitted',startedAt:1,deadline:2,index:1,questionCount:1,questions:[q],responses:[{recording:{hash:'saved-rs'},content:{total:3,maximum:3,scoringMode:'exact'},manualDeliveryOverrides:{gpt:{pronunciation:trait,fluency:trait},azure:{pronunciation:trait,fluency:trait}}}],grading:{status:'complete'},overall:{overallScore:75,pronunciation:{score:4},fluency:{score:4}}}));
 await h.controller.open({history:true});await h.click({sm:'resume',id});
 assert.equal((h.nodes.get('sm-result-rows').innerHTML.match(/5\/5 \(manual override\)/g)||[]).length,2);
 assert.match(h.nodes.get('sm-results-summary').innerHTML,/>90</);assert.match(h.nodes.get('sm-results-summary').innerHTML,/alt="IPT Brisbane"/);assert.doesNotMatch(h.nodes.get('sm-results-summary').innerHTML,/>75</);
});

test('Incomplete reports hide provider diagnostics and legacy overall scores',async t=>{
 const h=await harness(t),id=require('node:crypto').randomUUID(),q=require('../content/speaking-mocks').papers[0].questions.find(q=>q.type==='rs');
 await h.lab.store.update('alice',id,()=>({id,title:'Saved mock',status:'submitted',startedAt:1,deadline:2,index:1,questionCount:1,questions:[q],responses:[{}],grading:{status:'complete'},overall:{overallScore:85,pronunciation:{score:5},fluency:{score:5}},overallAzure:{status:'assessed',summary:'Fresh audio assessment.',pronunciation:{raw:96,score:5},fluency:{raw:92,score:4}}}));
 await h.controller.open({history:true});await h.click({sm:'resume',id});
 assert.match(h.host.innerHTML,/Preparing your results/);
 assert.doesNotMatch(h.host.innerHTML,/Individual question feedback|96\/100|92\/100|Saved Azure whole-mock|task-weighted|>85</);
});

async function sampleReport(h,{paperIndex=0,processing=false}={}){
 const id=require('node:crypto').randomUUID(),paper=require('../content/speaking-mocks').papers[paperIndex],questions=structuredClone(paper.questions);
 const responses=questions.map((q,i)=>({recording:{mime:'audio/webm',hash:'saved-'+i,data:Buffer.alloc(200,2).toString('base64')},transcript:q.type==='di'?'My description of '+q.title:'A saved response.',content:{scoringMode:'ai',total:require('../speaking-mock-report').contentMaximum(q),maximum:require('../speaking-mock-report').contentMaximum(q),overview:'Saved content feedback.',strengths:['The main idea is clear.'],improvements:['Include one useful comparison.']},gpt:{status:'assessed',pronunciation:{score:5},fluency:{score:5}},azure:{status:'assessed',pronunciation:{score:4},fluency:{score:5}}}));
 await h.lab.store.update('alice',id,()=>({id,title:paper.title,paperId:paper.id,status:'submitted',index:questions.length,questions,responses,questionCount:paper.questionCount,completedCount:paper.questionCount,startedAt:1,deadline:2,grading:{status:processing?'processing':'complete'},...(processing?{lease:{owner:'other-worker',expiresAt:h.env.Date.now()+1000000}}:{}),integrity:{events:[]},overall:{overallScore:85,pronunciation:{score:5},fluency:{score:5}}}));
 await h.controller.open({history:true});await h.click({sm:'resume',id});return {id,questions};
}
const escaped=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

test('Strict Azure Speaking Mock preserves historical marks without exposing raw delivery',async t=>{
 const h=await harness(t),{id,questions}=await sampleReport(h),index=questions.findIndex(q=>q.type==='rs');
 const {STRICT_VERSION}=require('../speaking-delivery');
 const {AZURE_CONTENT_VERSION}=require('../speaking-fluency');
 const {SINGLE_REVIEW_VERSION}=require('../speaking-pearson-content');
 await h.lab.store.update('alice',id,a=>{
  a.assessmentProfile={fluencyPolicy:AZURE_CONTENT_VERSION,deliveryBandPolicy:STRICT_VERSION};
  a.responses[index].content.total=2;
  for(const response of a.responses){
   Object.assign(response.content,{version:SINGLE_REVIEW_VERSION,recordingHash:response.recording.hash,
    transcript:response.transcript,contentReview:{marks:[response.content.total]}});
   Object.assign(response.azure,{deliveryVersion:STRICT_VERSION,deliveryProvider:'azure-speech-pronunciation',
    recordingHash:response.recording.hash,pronunciation:{score:4,raw:96.4,prosody:81.6,pronScore:84.6},fluency:{score:4,raw:91.1}});
  }
  a.responses[index].azure.fluency.evidence=[{kind:'practice-cue',phrase:'notes … class',start:1.3,end:2.75,observation:'Listen for a long gap.'}];
  return a;
 });
 await h.controller.open({history:true});await h.click({sm:'resume',id});await h.click({sm:'review',index:String(index)});
 assert.match(h.nodes.get('sm-result-rows').innerHTML,/<td>4\/6<\/td><td>86\.8\/90 \/ 82\/90<\/td>/);
 const feedback=h.nodes.get('sm-review-details').innerHTML;
 assert.match(feedback,/Content <strong>4\/6<\/strong>/);
 assert.match(feedback,/Pronunciation<strong>86\.8\/90<\/strong>/);
 assert.match(feedback,/Oral fluency<strong>82\/90<\/strong>/);
 assert.match(feedback,/data-start="1.3" data-end="2.75"[^]*?<mark>notes … class<\/mark>/);
 assert.doesNotMatch(feedback,/81\.6|Raw Azure|PronScore:|\/100/);
 const saved=await h.lab.store.get('alice',id),present=require('../speaking-mock').present;
 const scored=present(saved);
 delete saved.responses[index].azure.pronunciation.prosody;
 const withoutProsody=present(saved);
 assert.deepEqual(scored.speakingReport,withoutProsody.speakingReport);
 assert.equal(scored.responses[index].prosodyScore,undefined);
 assert.equal(scored.responses[index].nativeAzure,undefined);
 assert.equal(scored.responses[index].providers.azure.pronunciation.raw,undefined);
});

test('New Speaking Mock attempts save the midpoint delivery scale',async t=>{
 const h=await harness(t,{prosodyScoring:true});
 await h.controller.open();
 await h.click({sm:'start',paper:'speaking-mock-1'});
 const saved=await h.active();
 assert.equal(saved.assessmentProfile.deliveryScoreScale,require('../speaking-mock-report').MIDPOINT_DELIVERY_SCALE);
});

test('Speaking mocks preserve the prior delivery scale and use midpoint bands on opted-in attempts',async t=>{
 const h=await harness(t),{id,questions}=await sampleReport(h),index=questions.findIndex(q=>q.type==='rs');
 const {PRACTICE_PROSODY_VERSION}=require('../speaking-delivery');
 const {AZURE_CONTENT_VERSION}=require('../speaking-fluency');
 const {SINGLE_REVIEW_VERSION}=require('../speaking-pearson-content');
 const report=require('../speaking-mock-report'),{present}=require('../speaking-mock');
 await h.lab.store.update('alice',id,a=>{
  a.assessmentProfile={fluencyPolicy:AZURE_CONTENT_VERSION,deliveryBandPolicy:PRACTICE_PROSODY_VERSION};
  for(const response of a.responses){
   Object.assign(response.content,{version:SINGLE_REVIEW_VERSION,recordingHash:response.recording.hash,
    transcript:response.transcript,contentReview:{marks:[response.content.total]}});
   Object.assign(response.azure,{deliveryVersion:PRACTICE_PROSODY_VERSION,deliveryProvider:'azure-speech-pronunciation',
    recordingHash:response.recording.hash,pronunciation:{score:5,raw:94.7},fluency:{score:4,raw:81.6,measure:'prosody'},
    nativeFeedback:{locale:'en-US',accuracy:94.7,fluency:91.1,prosody:81.6}});
  }
  return a;
 });
 await h.controller.open({history:true});await h.click({sm:'resume',id});await h.click({sm:'review',index:String(index)});
 const saved=await h.lab.store.get('alice',id),dto=present(saved),answer=dto.responses[index],row=dto.speakingReport.azure.questions.find(row=>row.index===index);
 assert.equal(row.pronunciation,94.7/20);
 assert.equal(row.fluency,81.6/20);
 assert.equal(answer.providers.azure.fluency.score90,73.4);
 assert.equal(answer.providers.azure.pronunciation.score90,85.2);
 assert.equal(answer.providers.azure.fluency.raw,undefined);
 assert.equal(answer.providers.azure.nativeFeedback,undefined);
 assert.match(h.nodes.get('sm-review-details').innerHTML,/Fluency<strong>73\.4\/90<\/strong>/);
 assert.doesNotMatch(h.nodes.get('sm-review-details').innerHTML,/Oral fluency|\/100/);
 const midpoint=structuredClone(saved);
 midpoint.assessmentProfile.deliveryScoreScale=report.MIDPOINT_DELIVERY_SCALE;
 const updated=present(midpoint),weighted=updated.speakingReport.azure;
 const midpointRow=weighted.questions.find(row=>row.index===index);
 assert.equal(midpointRow.pronunciation,4);
 assert.equal(midpointRow.fluency,3);
 assert.ok(weighted.byType.length>0);
 const expected=weighted.byType.reduce((sum,group)=>
  sum+group.weight*(group.content.total+7*group.count)/group.maximum,0)/weighted.weightTotal;
 assert.equal(weighted.overallScore,Math.round(10+80*expected));
 assert.ok(weighted.overallScore<dto.speakingReport.azure.overallScore);
 assert.equal(updated.responses[index].providers.azure.pronunciation.score90,85.2);
 assert.equal(updated.responses[index].providers.azure.fluency.score90,73.4);
 const response=saved.responses[index];
 response.azure.fluency={score:5,raw:91.1};
 const partial=report.questionResult(saved,questions[index],response,index,'azure');
 assert.equal(partial.pronunciation,94.7/20);
 assert.equal(partial.fluency,null);
 assert.deepEqual(partial.missing,['fluency']);
});
test('Speaking mock replay feedback displays measured pitch variation when available',async t=>{
 const h=await harness(t),{id}=await sampleReport(h);
 await h.lab.store.update('alice',id,a=>{
  a.responses[17].azure.fluency.evidence=[{start:2,end:4,phrase:'The largest change',
   praat:{pauseSeconds:null,pitchSpanSemitones:3.1,intensityDeltaDb:null}},
   {kind:'acoustic-observation',start:4,end:5,observation:'A change in pitch.',impact:'HIDDEN_IMPACT',praat:{pauseSeconds:2}}];return a;
 });
 await h.controller.open({history:true});await h.click({sm:'resume',id});await h.click({sm:'review',index:'17'});
 const feedback=h.nodes.get('sm-review-details').innerHTML;
 assert.match(feedback,/2–4s<\/strong> “The largest change”<br><small>Pitch variation 3\.1 semitones<\/small>/);
 assert.match(feedback,/Recording observations[^]*?4\.00–5\.00s<\/a> A change in pitch\.<\/p>/);
 assert.equal(feedback.split('A change in pitch.').length,2);
 assert.doesNotMatch(feedback,/Low-volume interval|Intensity|HIDDEN_IMPACT/);
});

test('quickRecovery Speaking mock shows recording observations as coaching',async t=>{
 const h=await harness(t),{id}=await sampleReport(h);
 await h.lab.store.update('alice',id,a=>{
  a.assessmentProfile={fluencyPolicy:require('../speaking-fluency').AZURE_CONTENT_VERSION};
  for(const r of a.responses){
   Object.assign(r.content,{version:require('../speaking-pearson-content').SINGLE_REVIEW_VERSION,
    recordingHash:r.recording.hash,transcript:r.transcript,contentReview:{marks:[r.content.total]}});
   Object.assign(r.azure,{deliveryProvider:'azure-speech-pronunciation',recordingHash:r.recording.hash});
  }
  Object.assign(a.responses[17].azure.fluency,{score:4,evidence:[
   {kind:'acoustic-observation',start:2.1,end:3.7,observation:'A softer <phrase>.',impact:'HIDDEN_IMPACT',praat:{pitchSpanSemitones:3.1}},
   {kind:'acoustic-observation',start:6,end:6,observation:'INVALID_WINDOW'}
  ]});
  return a;
 });
 await h.controller.open({history:true});await h.click({sm:'resume',id});await h.click({sm:'review',index:'17'});
 const feedback=h.nodes.get('sm-review-details').innerHTML;
 assert.match(feedback,/Oral fluency<strong>4/);
 assert.doesNotMatch(feedback,/<h4>Oral fluency<\/h4><h5>Where you lost marks/);
 const coaching=feedback.match(/<section[^>]*><h4>Recording observations<\/h4>[^]*?<\/section>/)?.[0];
 assert.match(coaching,/2\.10–3\.70s<\/a> A softer &lt;phrase&gt;\.<br><small>Pitch variation 3\.1 semitones/);
 assert.doesNotMatch(coaching,/lost marks|deduction/i);
 assert.doesNotMatch(feedback,/HIDDEN_IMPACT|INVALID_WINDOW/);
 assert.equal(feedback.split('A softer').length,2);
});

test('Saved Speaking mock reports include the earned Listening contribution from RS, RL and SGD',async t=>{
 const h=await harness(t),{id}=await sampleReport(h),before=structuredClone((await h.lab.store.get('alice',id)).responses);
 const {document}=require('linkedom').parseHTML(h.nodes.get('sm-results-summary').innerHTML);
 const card=document.querySelector('[data-contribution-skill="listening"]');
 assert(card);assert.equal(card.querySelector('strong').textContent,'46.6');assert.match(card.textContent,/50 pts/);
 assert.equal(document.querySelectorAll('[data-contribution-skill]').length,1);
 assert.deepEqual((await h.lab.store.get('alice',id)).responses,before);
 assert.equal(h.requests.filter(r=>r.method==='POST').length,0);
});

test('an excluded faulty-headphones response shows its note and an overall for the other 26 answers',async t=>{
 const h=await harness(t),{id}=await sampleReport(h,{paperIndex:1}),note='Feedback could not be generated for your response to the faulty headphones question. This question is excluded from your overall assessment.';
 await h.lab.store.update('alice',id,a=>{const q=a.questions[27],r=a.responses[27];delete r.content;a.assessmentExclusions={27:{attemptId:id,username:'alice',index:27,questionId:q.id,questionHash:require('../scoring-jobs').hash(q),recordingHash:r.recording.hash,operation:'exclude-headphones-ui',note,reason:'feedback-unavailable',authorizedBy:'administrator',excludedAt:1}};return a;});
 await h.controller.open({history:true});await h.click({sm:'resume',id});const summary=h.nodes.get('sm-results-summary').innerHTML;
 assert.match(summary,/26 of 27 responses assessed/);assert.match(summary,/Responses requiring attention/);assert(summary.includes(note));assert.doesNotMatch(summary,/Pending/);assert.match(h.nodes.get('sm-assessment-status').textContent,/26 of 26 content scores available/);
 await h.click({sm:'review',index:'27'});assert.match(h.nodes.get('sm-question-list').innerHTML,/Excluded/);assert(h.nodes.get('sm-review-details').innerHTML.includes(note));assert.match(h.nodes.get('sm-review-details').innerHTML,/Excluded from the overall score/);assert.doesNotMatch(h.nodes.get('sm-review-details').innerHTML,/Unavailable/);
 assert.match(h.nodes.get('sm-review-audio').innerHTML,/<audio/);assert.match(h.nodes.get('sm-review-audio').innerHTML,/download="speaking-mock-q\d+[^"]*">Download original recording/);await h.click({sm:'response-pane',pane:'transcript'});assert.match(h.nodes.get('sm-review-feedback').innerHTML,/A saved response/);
});

test('Task-weighted reports update with question marks and never fall back to a legacy whole score',async t=>{
 const h=await harness(t),{id}=await sampleReport(h,{processing:true});
 await h.lab.store.update('alice',id,a=>{a.responses[1].azure.fluency.score=null;return a;});
 await h.click({sm:'resume',id});assert.match(h.host.innerHTML,/Preparing your results/);assert.doesNotMatch(h.host.innerHTML,/Individual question feedback|>75</);
 await h.lab.store.update('alice',id,a=>{a.grading.status='complete';a.responses[1].azure.fluency.score=5;a.combinedOverall={status:'assessed',overallScore:75};return a;});
 await h.tick(3000);const html=h.nodes.get('sm-results-summary').innerHTML;
 for(const text of ['Overall score','85','27 of 27 responses assessed'])assert(html.includes(text));assert.doesNotMatch(html,/Task weights|31%|101%|weighted task accuracy/);
 assert.doesNotMatch(html,/37\.5%|31\.25%|>75</);assert.match(h.nodes.get('sm-assessment-status').textContent,/27 of 27 content scores available/);
});

for(const sameOverall of [false,true])test('A completed Speaking report refreshes a restored DI on focus, including unchanged rounded scores: '+sameOverall,async t=>{
 const h=await harness(t),{id,questions}=await sampleReport(h),index=questions.findIndex(q=>q.type==='di'),hash=require('../scoring-jobs').hash;
 await h.lab.store.update('alice',id,a=>{const q=a.questions[index],r=a.responses[index];a.assessmentExclusions={[index]:{attemptId:id,index,questionId:q.id,questionHash:hash(q),recordingHash:r.recording.hash,operation:'excluded-di-refresh-test',note:'This saved image response was previously unavailable.',reason:'feedback-unavailable',authorizedBy:'administrator',excludedAt:1}};return a;});
 await h.controller.open({history:true});await h.click({sm:'resume',id});assert.match(h.nodes.get('sm-results-summary').innerHTML,/26 of 27 responses assessed/);assert.match(h.nodes.get('sm-results-summary').innerHTML,/>85</);
 await h.lab.store.update('alice',id,a=>{delete a.assessmentExclusions[index];if(!sameOverall){a.responses[index].content.total=1;a.responses[index].azure.pronunciation.score=1;a.responses[index].azure.fluency.score=1;}return a;});
 const saved=await h.lab.store.get('alice',id),expected=require('../speaking-mock-report').summarize(saved).azure.overallScore;assert.equal(expected===85,sameOverall);
 h.requests.length=0;await h.fire('focus');const html=h.nodes.get('sm-results-summary').innerHTML;
 assert.match(html,/27 of 27 responses assessed/);assert(html.includes('>'+expected+'<'));assert.doesNotMatch(html,/previously unavailable/);assert.equal(h.requests.filter(r=>r.url==='/api/speaking-mocks/attempts/'+id).length,1);assert(h.requests.every(r=>(r.method||'GET')==='GET'));assert.deepEqual((await h.lab.store.get('alice',id)).responses,saved.responses);
});

test('Manual Speaking report refresh and returning to Score report read saved results without another assessment',async t=>{
 const h=await harness(t),{id}=await sampleReport(h);h.requests.length=0;
 await h.click({sm:'refresh-report'});assert.match(h.nodes.get('sm-notice').textContent,/Report refreshed/);
 await h.click({sm:'section',section:'answers'});await h.click({sm:'section',section:'overview'});
 assert.equal(h.requests.filter(r=>r.url==='/api/speaking-mocks/attempts/'+id).length,2);assert(h.requests.every(r=>(r.method||'GET')==='GET'));
 h.controller.leave();h.requests.length=0;await h.fire('focus');await h.fire('visibilitychange','document');assert.equal(h.requests.length,0);
});

test('A visible completed Speaking report picks up saved changes automatically after thirty seconds',async t=>{
 const h=await harness(t),{id}=await sampleReport(h);await h.lab.store.update('alice',id,a=>{a.responses[1].content.total=1;return a;});
 const expected=require('../speaking-mock-report').summarize(await h.lab.store.get('alice',id)).azure.overallScore;h.requests.length=0;
 await h.tick(29999);assert.equal(h.requests.length,0);await h.tick(1);assert.equal(h.requests.length,1);assert.equal(h.requests[0].method,'GET');assert(h.nodes.get('sm-results-summary').innerHTML.includes('>'+expected+'<'));
 h.env.document.hidden=true;h.requests.length=0;await h.tick(30000);assert.equal(h.requests.length,0);
});

test('An expired sign-in stops completed report refreshes and retains the saved report',async t=>{
 const h=await harness(t),{id}=await sampleReport(h);let reads=0;const original=h.env.fetch,html=h.nodes.get('sm-results-summary').innerHTML;
 h.env.fetch=async(url,options)=>url==='/api/speaking-mocks/attempts/'+id?(reads++,{ok:false,status:401,json:async()=>({error:'Sign in again to view the saved report.'})}):original(url,options);
 await h.tick(30000);assert.equal(reads,1);assert.match(h.nodes.get('sm-notice').textContent,/Sign in again/);assert.equal(h.nodes.get('sm-results-summary').innerHTML,html);await h.tick(30000);assert.equal(reads,1);
});

test('A completed report refresh can resume preparing-result polling and then reopen the current report',async t=>{
 const h=await harness(t),{id}=await sampleReport(h),original=h.env.fetch;let pending=true;
 h.env.fetch=async(url,options)=>{const reply=await original(url,options);if(pending&&url==='/api/speaking-mocks/attempts/'+id){pending=false;const value=await reply.json();return {ok:true,json:async()=>({...value,resultsReady:false,grading:{status:'processing'},resultStatus:{status:'preparing',ready:false},speakingReport:null})};}return reply;};
 await h.tick(30000);assert(h.nodes.get('sm-preparing-status'));assert.equal(h.nodes.get('sm-results-summary'),undefined);
 await h.tick(3000);assert(h.nodes.get('sm-results-summary'));assert.match(h.nodes.get('sm-results-summary').innerHTML,/27 of 27 responses assessed/);assert(h.requests.every(r=>(r.method||'GET')==='GET'));
});

test('Report refresh coalesces focus events and ignores a response after the session changes',async t=>{
 const h=await harness(t),{id}=await sampleReport(h),original=h.env.fetch;let release,reads=0,signalReady;
 const requestReady=new Promise(resolve=>signalReady=resolve);
 h.env.fetch=async(url,options)=>{if(url==='/api/speaking-mocks/attempts/'+id){reads++;const reply=await original(url,options),saved=await reply.json();await new Promise(resolve=>{release=resolve;signalReady();});return {ok:true,json:async()=>({...saved,title:'Late report must not appear',speakingReport:{...saved.speakingReport,azure:{...saved.speakingReport.azure,overallScore:11}}})};}return original(url,options);};
 const first=h.fire('focus');await h.flush();const second=h.fire('visibilitychange','document');await h.flush();assert.equal(reads,1);
 await requestReady;h.env.sessionStorage.getItem=()=> 'new-session';release();await Promise.all([first,second]);assert.doesNotMatch(h.nodes.get('sm-results-summary').innerHTML,/>11</);
});

test('a completed short response explains withheld delivery estimates while showing the published practice score',async t=>{
 const h=await harness(t),{id,questions}=await sampleReport(h),index=questions.findIndex(q=>q.type==='ra');
 await h.lab.store.update('alice',id,a=>{
  const r=a.responses[index];r.recording={mime:'audio/webm',hash:'short-recording',data:Buffer.alloc(200,2).toString('base64')};
  r.transcript='one two three';r.transcriptionStatus='assessed';r.content.total=3;
  r.azure={status:'assessed',recordingHash:'short-recording',pronunciation:{score:null,raw:80},fluency:{score:null,raw:70},deliveryEvidence:{sufficient:false,durationSeconds:6.2,spokenWords:3}};return a;
 });
 await h.click({sm:'resume',id});await h.click({sm:'review',index:String(index)});
 assert.match(h.nodes.get('sm-results-summary').innerHTML,/27 of 27 responses assessed/);
 assert.match(h.nodes.get('sm-results-summary').innerHTML,/no delivery credit/);
 assert.match(h.nodes.get('sm-review-details').innerHTML,/Short response/);
 assert.match(h.nodes.get('sm-review-details').innerHTML,/no delivery points are awarded/);
 assert.match(h.nodes.get('sm-review-details').innerHTML,/Unavailable/);
 assert.equal(h.requests.filter(r=>r.url.endsWith('/retry')).length,0);
});

test('Mixed Speaking reports use confirmed marks and omit the archived combined narrative',async t=>{
 const h=await harness(t),{id}=await sampleReport(h),combined=require('../speaking-mock-combined');
 await h.lab.store.update('alice',id,a=>{
  for(const [i,r] of a.responses.entries()){r.recording={mime:'audio/webm',hash:'saved-'+i,data:Buffer.alloc(200,2).toString('base64')};r.transcript='A saved response.';}
  a.completedCount=27;a.overall={status:'assessed',recordingCount:27,overallScore:85,pronunciation:{score:5},fluency:{score:5}};
  a.overallAzure={status:'assessed',recordingCount:27,pronunciation:{score:4,raw:82},fluency:{score:4,raw:82}};
  const content={score:4,maximum:6,summary:'Broadly relevant responses.',nextSteps:[],coverage:combined.entries(a).map(r=>({index:r.index}))};
  a.combinedOverall={...combined.combine(content,a.overall),questionCount:27,recordingCount:27,contentReviewedCount:27,sourceFingerprint:combined.fingerprint(a)};
  a.providerComparisonRecovery={status:'complete'};return a;
 });
 await h.click({sm:'resume',id});const html=h.nodes.get('sm-results-summary').innerHTML;
 for(const text of ['Overall score','85'])assert(html.includes(text));assert.doesNotMatch(h.nodes.get('sm-next-steps').innerHTML,/Broadly relevant responses/);assert.doesNotMatch(html,/confirmed question content marks|Task weights/);assert.doesNotMatch(html,/Shared content 4\/6|content ceiling/);
 assert.equal((html.match(/class="ipr-score-report"/g)||[]).length,1);
 const saved=await h.lab.store.get('alice',id),kept=saved.questions.flatMap((q,i)=>q.type==='di'?[]:[i]);
 saved.questions=kept.map(i=>saved.questions[i]);saved.responses=kept.map(i=>saved.responses[i]);
 saved.index=kept.length;saved.completedCount=saved.questionCount=kept.length-1;
 saved.combinedOverall.sourceFingerprint=combined.fingerprint(saved);
 assert.equal(require('../speaking-mock').present(saved).overallFeedback.summary,'Broadly relevant responses.');
});

test('Every mock exposes each saved Describe Image sample beside its matching image after submission',async t=>{
 const h=await harness(t);
 const {example}=require('../speaking-practice-image-feedback');
 for(const [paperIndex] of require('../content/speaking-mocks').papers.entries()){
  const {id,questions}=await sampleReport(h,{paperIndex}),images=questions.filter(q=>q.type==='di');
  await h.click({sm:'filter',type:'di'});
  assert.equal((h.nodes.get('sm-question-list').innerHTML.match(/data-sm="review"/g)||[]).length,images.length);
  for(let i=0;i<images.length;i++){
   const details=h.nodes.get('sm-review-details').innerHTML,q=images[i];
   assert(details.includes(require('../public/speaking-sample').render(example(q),escaped)));assert(details.includes(escaped(q.imageUrl||'/speaking-image/'+q.id+'.svg')));
   assert.match(details,/Sample response/);assert.match(details,/Other accurate descriptions are valid/);
   assert.match(details,/Open full-size image/);assert.match(details,/rel="noopener noreferrer"/);
   if(i<images.length-1)await h.click({sm:'review-step',step:'1'});
  }
  await h.click({sm:'review-step',step:'-1'});assert(h.nodes.get('sm-review-details').innerHTML.includes(escaped(images.at(-2).title)));
  await h.click({sm:'filter',type:'ra'});assert.match(h.nodes.get('sm-review-details').innerHTML,/Reference wording/);assert.doesNotMatch(h.nodes.get('sm-review-details').innerHTML,/sm-image-sample/);
  const saved=await h.lab.store.get('alice',id);assert.deepEqual(saved.questions,questions);
 }
 assert.equal(h.permissions(),0);assert.equal(h.requests.filter(r=>r.method==='POST').length,0,'Reviewing examples never starts a recording, reattempt or paid assessment.');
});

test('Grounded image feedback loads on request without replacing the current recording player',async t=>{
 const transcript='The chart compares average rainfall in inches in four cities.';
 const h=await harness(t,{callModel:async()=>({strength:{quote:transcript,fact:0},change:null})});
 const {id}=await sampleReport(h,{processing:true});await h.click({sm:'filter',type:'di'});
 for(let n=0;n<100&&!h.nodes.get('sm-review-audio').innerHTML.includes('<audio');n++)await new Promise(resolve=>setTimeout(resolve,2));
 const audio=h.nodes.get('sm-review-audio'),markup=audio.innerHTML;
 assert.match(markup,/<audio controls/);
 await h.tick(3000);assert.equal(h.nodes.get('sm-review-audio'),audio);assert.equal(audio.innerHTML,markup);
 await h.lab.store.update('alice',id,a=>{a.responses[17].content.overview='Invent details that are beyond the obvious.';a.responses[17].transcript=transcript;return a;});
 await h.tick(3000);assert.doesNotMatch(h.nodes.get('sm-review-feedback').innerHTML,/beyond the obvious/);
 await h.click({sm:'image-feedback'});
 assert.match(h.nodes.get('sm-review-feedback').innerHTML,/<blockquote>“The chart compares average rainfall in inches in four cities\.”<\/blockquote>/);
 await h.click({sm:'image-feedback'});
 assert.equal(h.requests.filter(r=>r.url.endsWith('/review/17/image-feedback')).length,1);
 assert.equal(h.nodes.get('sm-review-audio'),audio);assert.equal(audio.innerHTML,markup);
 assert.equal(h.requests.filter(r=>r.url.endsWith('/recordings/17')).length,1);
});

test('A delayed recording from the previous question cannot replace the selected question audio',async t=>{
 const h=await harness(t),{questions}=await sampleReport(h);const request=h.env.fetch;let resolveAudio;
 h.env.fetch=(url,args)=>url.endsWith('/recordings/17')?new Promise(resolve=>{resolveAudio=resolve;}):request(url,args);
 await h.click({sm:'filter',type:'di'});assert(resolveAudio);await h.click({sm:'review-step',step:'1'});await h.flush();
 const audio=h.nodes.get('sm-review-audio'),markup=audio.innerHTML;
 resolveAudio({ok:true,blob:async()=>new Blob(['old audio'])});await h.flush();
 assert.equal(h.nodes.get('sm-review-audio'),audio);assert.equal(audio.innerHTML,markup);assert(h.nodes.get('sm-review-details').innerHTML.includes(escaped(questions.filter(q=>q.type==='di')[1].title)));
});

test('Report sections, providers and response tabs preserve the loaded recording and never request a reassessment',async t=>{
 const h=await harness(t);await sampleReport(h);await h.click({sm:'filter',type:'di'});
 for(let n=0;n<100&&!h.nodes.get('sm-review-audio').innerHTML.includes('<audio');n++)await new Promise(resolve=>setTimeout(resolve,2));
 const audio=h.nodes.get('sm-review-audio'),markup=audio.innerHTML,requests=h.requests.length;
 for(const section of ['overview','next','answers']){await h.click({sm:'section',section});assert.equal(h.nodes.get('sm-panel-'+section).hidden,false);}
 for(const provider of ['azure','all','gpt']){h.host.onchange({target:{id:'sm-review-provider',value:provider}});assert.doesNotMatch(h.nodes.get('sm-review-feedback').innerHTML,/Whole-audio review|Compare both|<select/);}
 await h.click({sm:'response-pane',pane:'sample'});assert.match(h.nodes.get('sm-review-feedback').innerHTML,/id="sm-response-sample"[^>]*aria-labelledby="sm-response-tab-sample">/);
 await h.click({sm:'response-pane',pane:'transcript'});assert.match(h.nodes.get('sm-review-feedback').innerHTML,/id="sm-response-transcript"[^>]*aria-labelledby="sm-response-tab-transcript">/);
 assert.equal(h.nodes.get('sm-review-audio'),audio);assert.equal(audio.innerHTML,markup);assert.equal(h.requests.length,requests+1);assert.equal(h.requests.at(-1).method,'GET');assert.match(h.requests.at(-1).url,/\/api\/speaking-mocks\/attempts\/[^/]+$/);
});

test('Old generated-image reports retain their saved image while a new reattempt uses the supplied prediction image',async t=>{
 const h=await harness(t),{id}=await sampleReport(h),legacy=structuredClone(require('../content/speaking-bank').questions.find(q=>q.id==='di-1'));
 await h.lab.store.update('alice',id,a=>{a.questions[17]=legacy;return a;});
 await h.click({sm:'resume',id});await h.click({sm:'filter',type:'di'});assert(h.nodes.get('sm-review-details').innerHTML.includes('/speaking-image/di-1.svg'));
 await h.click({sm:'reattempt',id});const fresh=await h.active();assert.equal(fresh.reattemptOf,id);assert.equal(fresh.questions[17].id,'di-pred-3000186');
 assert.deepEqual((await h.lab.store.get('alice',id)).questions[17],legacy);
 assert.equal(require('../content/speaking-mocks').papers[0].questions[17].id,'di-pred-3000186');
});

test('Visible overall timer warns once and worker expiry cannot lock out an in-flight upload',{timeout:10000},async t=>{
 const h=await harness(t);await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});assert.match(h.nodes.get('sm-overall-time').textContent,/^40:00$/);
 const a=await h.active();await h.lab.store.update('alice',a.id,current=>{current.deadline=h.env.Date.now()+29000;return current;});await h.controller.open();await h.click({sm:'resume',id:a.id});
 assert.match(h.nodes.get('sm-time-warning').textContent,/One minute/);await h.tick(28100);assert.equal(h.starts(),1);
 let release,entered;const gate=new Promise(r=>release=r),uploadStarted=new Promise(r=>entered=r),request=h.env.fetch;
 h.env.fetch=async(url,options)=>{if(url.endsWith('/recordings/0')&&options.method==='POST'){entered();await gate;}return request(url,options);};
 t.after(()=>release());const expiry=h.tick(1100);await uploadStarted;
 await h.lab.store.update('alice',a.id,current=>require('../speaking-mock').reconcile(current,h.env.Date.now()));
 assert.equal((await h.active()).submission.state,'finalizing');release();await expiry;await h.lab.waitForJobs();
 const saved=await h.active();assert(saved.responses[0].recording);assert.equal(saved.submission.state,'incomplete');assert.match(h.nodes.get('sm-preparing-status').textContent,/Submission incomplete/);assert.doesNotMatch(h.host.innerHTML,/Speaking score report/);
});

test('A pending deadline upload can be retried from device cache without recording again',{timeout:10000},async t=>{
 const h=await harness(t,{failUpload:true});await h.controller.open();await h.click({sm:'start',paper:'speaking-mock-1'});const a=await h.active();await h.lab.store.update('alice',a.id,current=>{current.deadline=h.env.Date.now()+29000;return current;});await h.controller.open();await h.click({sm:'resume',id:a.id});await h.tick(28100);await h.tick(1100);
 assert.equal((await h.active()).submission.state,'finalizing');assert.match(h.nodes.get('sm-preparing-status').textContent,/Finishing your recording upload/);const starts=h.starts();await h.rawClick({sm:'reconcile-upload'});const saved=await h.active();assert(saved.responses[0].recording);assert.equal(h.starts(),starts);assert.equal(saved.submission.state,'incomplete');assert.match(h.nodes.get('sm-preparing-status').textContent,/Submission incomplete/);
});

test('Published timed-out answers display zero traits and a visible explanation in the normal report',async t=>{
 const h=await harness(t,{backgroundEnabled:true}),a=require('./helpers/speaking-deadline-zero-fixture').attempt(),policy=require('../speaking-mock-deadline-score');
 const next=policy.apply(a,a,[],require('./helpers/speaking-deadline-zero-fixture').command(policy.inspect(a,a,[],3000)),3000);await h.lab.store.update('alice',a.id,()=>next);
 await h.controller.open();await h.click({sm:'resume',id:a.id});
 assert.match(h.nodes.get('sm-results-summary').innerHTML,/10 questions count as zero/);
 await h.click({sm:'review',index:18});assert.match(h.nodes.get('sm-review-details').innerHTML,/Unattempted before time expired/);
});

test('A student continues four timed-out Speaking questions without reattempting the saved first 23',async t=>{
 const h=await harness(t),a=require('./helpers/speaking-deadline-zero-fixture').attempt(),report=require('../speaking-mock-report');
 a.index=24;a.completedCount=23;a.submission.unattempted=[24,25,26,27];
 for(let index=18;index<24;index++){
  const q=a.questions[index],maximum=report.contentMaximum(q);
  a.responses[index]={recording:{hash:'retained-'+index,mime:'audio/webm',data:'SYNTHETIC_AUDIO'},transcript:'Retained answer',transcriptionStatus:'assessed',content:{scoringMode:'ai',total:maximum,maximum},azure:{status:'assessed',pronunciation:{score:5},fluency:{score:5}}};
 }
 a.grading={status:'complete'};a.assessment={status:'ready'};
 a.assessmentProfile.completionPolicy=require('../speaking-mock-completion').policy(a.questions);
 a.assessment.omissions=require('../speaking-mock-completion').omissions(a,2500);
 await h.lab.store.update('alice',a.id,()=>a);
 const before=structuredClone(a.responses.slice(0,24));
 await h.controller.open({history:true});assert.match(h.host.innerHTML,/Continue remaining questions/);
 const evidence=require('../speaking-mock-continuation').inspect(a).evidenceHash;
 await h.click({sm:'continue',id:a.id,evidence});
 const saved=await h.active();assert.equal(saved.status,'active');assert.equal(saved.index,24);
 assert.deepEqual(saved.responses.slice(0,24),before);
 assert.match(h.host.innerHTML,/Item 25 of 28/);
 assert.equal(h.requests.filter(request=>request.url.includes('/continue')&&request.method==='POST').length,1);
});

test('an older available-marks report shows explicit skips as zero and counts only actual assessed recordings',async t=>{
 const h=await harness(t),{id}=await sampleReport(h,{paperIndex:3}),completion=require('../speaking-mock-completion');
 await h.lab.store.update('alice',id,a=>{for(let i=7;i<a.questions.length;i++)a.responses[i]={skipped:true};a.assessmentProfile={completionPolicy:completion.policy(a.questions)};a.assessment={omissions:completion.omissions(a,1)};return a;});
 const saved=await h.lab.store.get('alice',id),expected=require('../speaking-mock-report').summarize(saved).azure.overallScore;
 await h.controller.open({history:true});await h.click({sm:'resume',id});const html=h.nodes.get('sm-results-summary').innerHTML;
 assert.match(html,/6 of 27 responses assessed/);assert.match(html,/21 skipped or unattempted responses count as zero/);assert(html.includes('>'+expected+'<'));assert.doesNotMatch(html,/Scores use available assessed marks/);
 await h.click({sm:'review',index:'7'});assert.match(h.nodes.get('sm-review-details').innerHTML,/Skipped response/);assert.match(h.nodes.get('sm-review-details').innerHTML,/0\/3/);assert.doesNotMatch(h.nodes.get('sm-review-details').innerHTML,/Excluded from the overall score/);
 assert.deepEqual((await h.lab.store.get('alice',id)).responses,saved.responses);assert(h.requests.every(r=>(r.method||'GET')==='GET'));
});

test('Speaking history refreshes at the cutoff and an entirely ungraded paper has no numeric score',async t=>{
 const h=await harness(t),paper=require('../content/speaking-mocks').papers[0],id=require('node:crypto').randomUUID();
 await h.lab.store.update('alice',id,()=>({id,paperId:paper.id,title:paper.title,status:'submitted',
   questions:paper.questions,responses:paper.questions.map((q,i)=>({recording:{mime:'audio/webm',hash:'saved-'+i,data:'AAAA'}})),
   questionCount:paper.questionCount,index:paper.questions.length,startedAt:1,finishedAt:h.env.Date.now()-870000,
   grading:{status:'pending'},integrity:{events:[]}}));
 await h.controller.open({history:true});
 assert.match(h.host.innerHTML,/Assessing/);
 await h.tick(30000);
 assert.match(h.host.innerHTML,/Completed/);
 assert.doesNotMatch(h.host.innerHTML,/Provisional|Estimate|NaN|Infinity/i);
 const saved=await h.lab.store.get('alice',id),summary=require('../speaking-mock-report').summarize(saved).azure;
 assert.equal(summary.unavailable,true);
 assert.equal(summary.overallScore,null);
 assert.equal(summary.excludedCount,27);
 const count=h.requests.length;
 await h.tick(30000);assert.equal(h.requests.length,count);
});
