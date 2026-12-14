'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const express = require('express');
const {installSpeakingLab} = require('../speaking-lab');
const {createGenerator, wavDuration} = require('../speaking-kokoro-coaching');
const bank = require('../content/speaking-bank');

function wav(seconds) {
  const bytes = seconds * 48000;
  const out = Buffer.alloc(44 + bytes);
  out.write('RIFF');
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(24000, 24);
  out.writeUInt32LE(48000, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(bytes, 40);
  return out;
}

test('SGD coaching caps generated audio at 90 seconds and only the attempt owner can reopen it', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'speaking-kokoro-'));
  const calls = [], app = express(), productionGenerator = createGenerator();
  app.use(express.json());
  const service = installSpeakingLab(app, {
    directory, verifyToken: token => ['alice', 'bob'].includes(token) ? token : null,
    getAccount: async () => ({blocked:false}),
    generateCoaching: async (text, seconds, options) => {
      calls.push({text,seconds,...options});
      if(text==='Overrun')return wav(91);
      return productionGenerator ? productionGenerator(text, seconds, options) : wav(90);
    },
  });
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  t.after(async () => {
    await service.stopCoaching();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory,{recursive:true,force:true});
  });
  const id = randomUUID();
  const {id:questionId} = bank.questions.find(q => q.type==='sgd');
  const route = '/attempts/'+id;
  const base = 'http://127.0.0.1:'+server.address().port+'/api/speaking';
  const request = (url, body, user='alice') => fetch(base+url, {
    method:body===undefined?'GET':'POST',
    headers:{'x-session-token':user,'Content-Type':Buffer.isBuffer(body)?'audio/webm':'application/json'},
    body:body===undefined||Buffer.isBuffer(body)?body:JSON.stringify(body)
  });

  const transcript = 'The first speaker supported more quiet study time. The other speaker discussed staffing costs.';
  assert.equal((await request('/attempts',{id,questionId})).status,200);
  assert.equal((await request(route+'/kokoro',{text:transcript})).status,404);
  async function completed(response) {
    if(response.status!==202)return response;
    const {jobId}=await response.json();
    for(let i=0;i<160;i++){
      const job=await request(route+'/kokoro/jobs/'+jobId);
      if(!job.ok||!(await job.clone().json()).jobId)return job;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    throw Error('The synthesis job did not complete.');
  }

  const recording=Buffer.alloc(300,1);
  assert.equal((await request(route+'/recording',recording)).status,200);
  await service.waitForAssessments();
  // Keep background scoring retries from overwriting the synthetic result during the audio comparison.
  service.stopPracticeAssessments();
  await service.store.update('alice',id,attempt=>({...attempt,transcript,result:{total:3}}));
  const before=(await request(route).then(r=>r.json()));
  const [first,second]=await Promise.all([request(route+'/kokoro',{}).then(completed),request(route+'/kokoro',{}).then(completed)]);
  assert.equal(first.status,200);
  assert.equal(second.status,200);
  const metadata=await first.json();
  assert.equal(metadata.text,transcript);
  assert.equal(metadata.limit,90);
  assert.ok(metadata.duration>0&&metadata.duration<=90);
  assert.deepEqual(calls,[{text:transcript,seconds:90,fillLimit:true}]);
  assert.equal((await request(route+'/kokoro/audio',undefined,'bob')).status,404);
  assert.equal((await request(route+'/kokoro/audio',undefined,'')).status,401);
  const audio=await request(route+'/kokoro/audio');
  assert.match(audio.headers.get('content-type'),/audio\/wav/);
  assert.equal(audio.headers.get('cache-control'),'no-store');
  assert.equal(wavDuration(Buffer.from(await audio.arrayBuffer())),metadata.duration);
  assert.equal((await request(route+'/kokoro',{text:'Overrun'}).then(completed)).status,503);
  assert.deepEqual(await request(route+'/kokoro').then(r=>r.json()),metadata);
  assert.equal((await request(route+'/kokoro',{text:'Edited for coaching only.'}).then(completed)).status,200);
  assert.equal((await request(route+'/kokoro').then(r=>r.json())).text,'Edited for coaching only.');
  assert.equal((await request(route+'/kokoro/audio?key='+metadata.audioKey)).status,409);
  const after=(await request(route).then(r=>r.json()));
  assert.equal(after.transcript,before.transcript);
  assert.deepEqual(after.result,before.result);
  assert.deepEqual(Buffer.from(await request(route+'/recording').then(r=>r.arrayBuffer())),recording);
});

test('Kokoro queues a second student and a restarted worker picks up a saved request', async t => {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-kokoro-queue-'));
  const {id:questionId}=bank.questions.find(q=>q.type==='sgd');
  const alice=randomUUID(),bob=randomUUID(),calls=[];
  let unblock,notify;
  const blocking=new Promise(resolve=>{unblock=resolve;});
  const rendering=new Promise(resolve=>{notify=resolve;});
  const {setTimeout:delay}=require('node:timers/promises');
  const instances=[];
  t.after(async()=>{
    unblock();
    for(const {server,service} of instances){
      await service.stopCoaching();
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
    }
    await fs.rm(directory,{recursive:true,force:true});
  });
  async function open(){
    const app=express();app.use(express.json());
    const service=installSpeakingLab(app,{
      directory,verifyToken:token=>token,getAccount:async()=>({blocked:false}),
      generateCoaching:async text=>{
        calls.push(text);
        if(text==='Alice first.'){notify();await blocking;}
        return wav(1);
      },
    });
    const server=app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    instances.push({server,service});
    async function request(owner,id,suffix='',body){
      return fetch('http://127.0.0.1:'+server.address().port+'/api/speaking/attempts/'+id+'/kokoro'+suffix,{
        method:body?'POST':'GET',headers:{'x-session-token':owner,'Content-Type':'application/json'},body:body&&JSON.stringify(body)
      });
    }
    return {service,request};
  }
  const first=await open();
  for(const [user,id] of [['alice',alice],['bob',bob]]){
    await first.service.store.update(user,id,()=>({
      id,questionId,status:'submitted',recording:{mime:'audio/wav',data:wav(1).toString('base64')}
    }));
  }
  async function ready(instance,user,id,jobId){
    for(let i=0;i<80;i++){
      const response=await instance.request(user,id,'/jobs/'+jobId);
      assert.equal(response.status,200);
      const data=await response.json();
      if(data.status!=='pending')return data;
      await delay(25);
    }
    assert.fail('The queued job did not finish.');
  }
  const one=await first.request('alice',alice,'',{text:'Alice first.'});
  assert.equal(one.status,202);
  const {jobId:aliceJob}=await one.json();
  await rendering;
  const two=await first.request('bob',bob,'',{text:'Bob next.'});
  assert.equal(two.status,202);
  const {jobId:bobJob}=await two.json();
  assert.equal((await (await first.request('bob',bob,'/jobs/'+bobJob)).json()).status,'pending');
  assert.equal((await first.request('bob',bob,'/jobs/'+aliceJob)).status,404);
  unblock();
  assert.equal((await ready(first,'alice',alice,aliceJob)).text,'Alice first.');
  assert.equal((await ready(first,'bob',bob,bobJob)).text,'Bob next.');

  await first.service.stopCoaching();
  const queued=await first.request('alice',alice,'',{text:'Survives restart.'});
  assert.equal(queued.status,202);
  const {jobId:restartJob}=await queued.json();
  assert.equal((await (await first.request('alice',alice)).json()).text,'Alice first.');

  const restarted=await open();
  await restarted.service.startCoaching();
  assert.equal((await ready(restarted,'alice',alice,restartJob)).text,'Survives restart.');
  assert.deepEqual(calls,['Alice first.','Bob next.','Survives restart.']);
});
