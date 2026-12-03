'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto'),express=require('express');
const {installSpeakingLab}=require('../speaking-lab'),{createPromptNarrator}=require('../speaking-practice-prompts');
test('Speaking API persists distinct modes, defaults old clients to timed and authenticates saved RTS prompt audio',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-mode-')),app=express(),spoken=[];app.use(express.json());
 const audio=path.resolve(__dirname,'../content/speaking-audio/rs-1.mp3');
 const service=installSpeakingLab(app,{directory,verifyToken:token=>['alice','bob'].includes(token)?token:null,getAccount:async()=>({blocked:false}),transcriptionAvailable:false,deliveryAssessmentAvailable:false,azureComparisonAvailable:false,narratePrompt:async q=>{spoken.push(q.text);return audio;}});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(async()=>{await service.waitForAssessments();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port;
 async function request(route,body,user='alice'){const r=await fetch(base+'/api/speaking'+route,{method:body===undefined?'GET':'POST',headers:{'x-session-token':user,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return{status:r.status,data:await r.json()};}
 const timed=await request('/attempts',{id:randomUUID(),questionId:'ra-1'});assert.equal(timed.data.practiceMode,'timed');
 const id=randomUUID(),untimed=await request('/attempts',{id,questionId:'rts-original-20261024-01',practiceMode:'untimed'});assert.equal(untimed.data.practiceMode,'untimed');assert.equal((await request('/attempts/'+id)).data.practiceMode,'untimed');
 assert.equal((await request('/attempts',{id,questionId:untimed.data.questionId,practiceMode:'timed'})).status,409);
 for(const practiceMode of ['exam',{},[],false])assert.equal((await request('/attempts',{id:randomUUID(),questionId:'ra-1',practiceMode})).status,400);
 const history=(await request('/attempts')).data;assert.equal(history.find(a=>a.id===id).practiceMode,'untimed');assert.equal(history.find(a=>a.id===timed.data.id).practiceMode,'timed');
 assert.match(untimed.data.question.audioUrl,/prompt=rts-original-20261024-01-prompt-20261104-2/);
 await service.store.update('alice',id,a=>({...a,questionSnapshot:structuredClone(require('../rts-prompts').legacy.questions[a.questionId])}));
 const route=(await request('/attempts/'+id)).data.question.audioUrl;assert(route.endsWith('/prompt'));assert.equal((await fetch(base+route)).status,401);assert.equal((await fetch(base+route,{headers:{'x-session-token':'bob'}})).status,404);assert.equal(spoken.length,0);
 const reply=await fetch(base+route,{headers:{'x-session-token':'alice'}});assert.equal(reply.status,200);assert.match(reply.headers.get('content-type'),/audio\/mpeg/);assert.equal(reply.headers.get('cache-control'),'no-store');assert(Buffer.from(await reply.arrayBuffer()).equals(await fs.readFile(audio)));assert.deepEqual(spoken,[untimed.data.question.text]);
 const oldText='A saved historical situation. What would you say to your lecturer?';await service.store.update('alice',id,a=>{a.questionSnapshot.text=oldText;return a;});await fetch(base+route,{headers:{'x-session-token':'alice'}});assert.equal(spoken.at(-1),oldText,'Narration must use the saved snapshot rather than a changed bank question');
});

test('Every Speaking task can save and replay its audio after other actions reach their limit', async t => {
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-save-limit-'));
 const app=express();
 app.use(express.json());
 installSpeakingLab(app,{
  directory,verifyToken:token=>token==='fixture'?token:null,getAccount:async()=>({}),
  transcriptionAvailable:false,deliveryAssessmentAvailable:false,azureComparisonAvailable:false
 });
 const server=app.listen(0,'127.0.0.1');
 t.after(async()=>{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(directory,{recursive:true,force:true});
 });
 await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port+'/api/speaking/attempts';
 const drafts=['ra-1','rs-1','di-user-2026111707','rl-1','sgd-1','rts-original-20261024-07']
  .map(questionId=>({id:randomUUID(),questionId,practiceMode:'timed'}));
 const postDraft=draft=>fetch(base,{
  method:'POST',headers:{'Content-Type':'application/json','x-session-token':'fixture'},body:JSON.stringify(draft)
 });
 for(let i=0;i<40;i++){
  const opened=await postDraft(drafts[i%drafts.length]);
  assert.equal(opened.status,200,await opened.text());
 }
 const blocked=await postDraft({...drafts[0],id:randomUUID()});
 assert.equal(blocked.status,429);
 await blocked.arrayBuffer();
 const recording=Buffer.alloc(256,42);
 const upload=(draft,mime)=>fetch(base+'/'+draft.id+'/recording',{
  method:'POST',headers:{'Content-Type':mime,'x-session-token':'fixture'},body:recording
 });
 for(const [index,draft] of drafts.entries()){
  const mime=index%2?'audio/webm':'audio/mp4';
  const saved=await upload(draft,mime);
  const receipt=await saved.json();
  assert.equal(saved.status,200,draft.questionId+': '+receipt.error);
  assert.deepEqual(receipt.recording,{mime,bytes:recording.length});
  const playback=await fetch(base+'/'+draft.id+'/recording',{headers:{'x-session-token':'fixture'}});
  assert.equal(playback.status,200);
  assert.deepEqual(Buffer.from(await playback.arrayBuffer()),recording);
 }
 for(let i=drafts.length;i<40;i++){
  const retry=await upload(drafts[0],'audio/mp4');
  assert.equal(retry.status,200,await retry.text());
 }
 const limited=await upload(drafts[0],'audio/mp4');
 assert.equal(limited.status,429);
 assert.match((await limited.json()).error,/retry saving this response/i);
});

test('RTS narration coalesces concurrent requests, reuses cached bytes and separates changed snapshots',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'rts-narration-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));let calls=0;
 const narrate=createPromptNarrator(directory,{render:async(text,file)=>{calls++;await new Promise(resolve=>setTimeout(resolve,10));await fs.writeFile(file,Buffer.alloc(1200,calls));}}),q={type:'rts',text:'Ask your tutor for help.'};
 const [a,b]=await Promise.all([narrate(q),narrate(q)]);assert.equal(a,b);assert.equal(calls,1);assert.equal(await narrate(q),a);assert.equal(calls,1);
 assert.notEqual(await narrate({...q,text:'Ask your lecturer for an extension.'}),a);assert.equal(calls,2);await assert.rejects(narrate({...q,type:'ra'}),/unavailable/);
});
test('Failed or empty RTS narration is never cached and can be retried',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'rts-narration-failure-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));let calls=0;
 const narrate=createPromptNarrator(directory,{render:async(text,file)=>{calls++;await fs.writeFile(file,Buffer.alloc(calls===1?10:1200));}}),q={type:'rts',text:'Tell your neighbour about the noise.'};
 await assert.rejects(narrate(q),error=>error.status===503);assert.deepEqual(await fs.readdir(directory),[]);assert(await narrate(q));assert.equal(calls,2);
});
