'use strict';
const {createHash}=require('node:crypto');
const {createGenerator,wavDuration}=require('./speaking-kokoro-coaching');
const sample=require('./public/speaking-sample');

// Mounted after the speaking router, which authenticates and sets speakingUser.
module.exports=function install(app,store,lab,{verify,getAccount}){
  const generate=createGenerator() || (require('node:fs').existsSync('/app/.kokoro/kokoro.onnx') && createGenerator({
    PTE_KOKORO_PYTHON:'/app/.kokoro/venv/bin/python',
    PTE_KOKORO_MODEL:'/app/.kokoro/kokoro.onnx',
    PTE_KOKORO_VOICES:'/app/.kokoro/kokoro-voices.npz'
  }));
  const cache=new Map(),pending=new Map();
  let bytes=0,tail=Promise.resolve();
  const limit=require('express-rate-limit')({windowMs:60000,max:60,keyGenerator:req=>req.speakingUser});
  // Word playback is available to signed-in vocabulary users too.
  app.get('/api/pronunciation/word',async(req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(req.query.attempt!==undefined)return res.sendStatus(400);
    try{
      const user=verify(req.headers['x-session-token']||'');
      const account=user&&await getAccount(user);
      if(!account||account.blocked)return res.sendStatus(401);
      req.speakingUser=user;
      next();
    }catch{res.sendStatus(503);}
  },limit,serve);
  app.get('/api/speaking/model-audio',(req,res,next)=>req.speakingUser?next():res.sendStatus(401),limit,serve);
  async function serve(req,res){
    try{
      let text=req.query.word;
      if(req.query.attempt!==undefined){
        const id=req.query.attempt;
        if(typeof id!=='string'||!id||id.length>150)return res.sendStatus(400);
        const record=await store.get(req.speakingUser,id);
        if(record?.status!=='submitted')return res.sendStatus(404);
        const q=lab.question(lab.attemptQuestion(record),true);
        text=['ra','rs'].includes(q.type)?q.reference:sample.render(q.sample,x=>String(x??''),q.type).split(' <small>')[0].replace(/<\/?strong>/g,'');
      }else if(typeof text!=='string'||text.length>100||!/^[-\p{L}\p{M}\p{N}’‘'‐‑., ]+$/u.test(text)||!/[\p{L}\p{N}]/u.test(text))return res.sendStatus(400);
      if(!generate||!text?.trim())return res.sendStatus(503);
      const key=createHash('sha256').update(text).digest('hex');
      if(!cache.has(key)&&!pending.has(key)){
        if(pending.size>=8)return res.sendStatus(503);
        // One model process at a time. Coalesce concurrent requests for the same clip.
        const job=tail.then(async()=>{
          const {audio}=await generate(text,120);
          if(!wavDuration(audio))throw Error('Empty audio');
          cache.set(key,audio);
          bytes+=audio.length;
          while(bytes>48*1024*1024){
            const oldest=cache.keys().next().value;
            bytes-=cache.get(oldest).length;
            cache.delete(oldest);
          }
          return audio;
        }).finally(()=>pending.delete(key));
        pending.set(key,job);
        tail=job.catch(()=>{});
      }
      const audio=cache.get(key)||await pending.get(key);
      res.type('audio/wav').send(audio);
    }catch{res.sendStatus(503);}
  }
};
