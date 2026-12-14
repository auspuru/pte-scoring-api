'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {createQuestionCache,approved,recover}=require('../question-audio-cache');
const {installNarration}=require('../writing-lab-audio');
const q={id:'example',type:'wfd',text:'Please return the library books.',narrationText:'Wrong script.'};
const source=path.resolve(__dirname,'../content/speaking-audio/rs-1.mp3');

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'kokoro-cache-'));
  t.after(()=>fs.rm(dir,{force:true,recursive:true}));
  const calls=[];
  async function generate(job,file){
    calls.push(job);
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.copyFile(source,file,fs.constants.COPYFILE_EXCL);
  }
  const create=options=>createQuestionCache(dir,{enabled:true,reviewed:async()=>true,generate,...options});
  return {dir,create,calls};
}

test('simultaneous misses share a render, restarts and disabled generation reuse exact bytes',async t=>{
  const {create,calls}=await fixture(t);
  const cache=create();
  const paths=await Promise.all(Array.from({length:10},()=>cache.get(q)));
  assert.equal(new Set(paths).size,1);
  assert.equal(calls.length,1);
  assert.equal(calls[0].question.text,q.text);
  assert.equal(calls[0].question.narrationText,undefined);
  assert.equal(await create({enabled:false}).get(q),paths[0]);
  assert.deepEqual(await fs.readFile(paths[0]),await fs.readFile(source));
  await fs.writeFile(paths[0],Buffer.alloc(3000));
  await assert.rejects(cache.get(q),{status:503});
  assert.equal(calls.length,1);
});

test('no synthesis for unapproved, disabled, ambiguous, previously bound or unresolved candidates',async t=>{
  const {dir,create,calls}=await fixture(t);
  await assert.rejects(create({reviewed:async()=>false}).get(q),{status:503});
  await assert.rejects(create({enabled:false}).get(q),{status:503});
  await assert.rejects(create().get(q,{allowGenerate:false}),{status:503});
  for(const patch of [{id:'../x'},{type:'hiw'},{audioKey:'locked'},{audioSource:{}},{audioAmbience:[{type:'unknown'}]}])
    await assert.rejects(create().get({...q,...patch}),{status:503});
  await fs.copyFile(source,path.join(dir,'example-unknown.mp3'));
  await assert.rejects(create().get(q),{status:503});
  assert.equal(calls.length,0);
});

test('failed workers release the queue and successful SSTs retain their cues',async t=>{
  const {create,calls}=await fixture(t);
  let failed=false;
  const cache=create({generate:async(job,file)=>{
    if(!failed){failed=true;throw Error('fixture error');}
    await fs.mkdir(path.dirname(file),{recursive:true});
    await fs.copyFile(source,file);
  }});
  await assert.rejects(cache.get(q),/fixture error/);
  assert.ok(await cache.get(q));
  const sst={...q,type:'sst',audioAmbience:[{type:'room'}]};
  const mixed=await create().get(sst);
  assert.notDeepEqual(await fs.readFile(mixed),await fs.readFile(source));
  assert.equal(await create().get(sst),mixed);
  assert.equal(calls.length,1);
});

test('review is tied to pilot bytes and voice setup',async t=>{
  const {dir}=await fixture(t);
  const file='pilot-'+'a'.repeat(64)+'.mp3';
  await fs.copyFile(source,path.join(dir,file));
  const sha256=createHash('sha256').update(await fs.readFile(source)).digest('hex');
  await fs.writeFile(path.join(dir,'pilot-1.json'),JSON.stringify({file,approved:true,voices:['af_heart'],sha256}));
  assert.equal(await approved(1,dir),true);
  assert.equal(await approved(2,dir),false);
  await fs.appendFile(path.join(dir,file),'changed');
  assert.equal(await approved(1,dir),false);
});

test('HTTP range misses use server-owned text, never generate on HEAD or arbitrary paths, and reuse frozen originals',async t=>{
  const {dir,create,calls}=await fixture(t);
  const app=require('express')();
  installNarration(app,dir,{questionCache:create()});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const url=base+'/writing-audio/pred26-user-wfd-01.mp3?text=untrusted';
  assert.equal((await fetch(url,{method:'HEAD'})).status,503);
  assert.equal((await fetch(base+'/writing-audio/unknown.mp3')).status,404);
  const smw=require('../content/listening-mocks').missing;
  for(const item of smw) {
    const original=await recover(item);
    assert.ok(original.includes('listening-skill'));
    const res=await fetch(base+'/writing-audio/'+item.id+'.mp3');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),await fs.readFile(original));
  }
  const catalogue=await (await fetch(base+'/question-audio/catalogue.json')).json();
  const reading=catalogue.find(row=>row.prepare);
  assert.ok(reading);
  assert.equal(calls.length,0);
  for(const target of [url,base+reading.url]){
    const res=await fetch(target,{headers:{Range:'bytes=0-15'}});
    assert.equal(res.status,206);
    assert.equal((await res.arrayBuffer()).byteLength,16);
    assert.equal((await fetch(target)).status,200);
  }
  assert.equal(calls.length,2);
  assert.equal(calls[0].question.text,'Our professor is hosting the business development conference.');
  assert.equal(calls[1].question.text,reading.text);
});
