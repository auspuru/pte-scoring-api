'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { inspectMp3 } = require('./scripts/validate-writing-audio');

const sha = value => createHash('sha256').update(value).digest('hex');
const unavailable = () => Object.assign(Error('Question recording unavailable.'), {status:503});
const voices = ['af_heart','am_michael','bf_emma'];
const staticRoot = path.join(__dirname,'content','question-audio');

// These frozen papers identify the actual source question. Never infer a binding
// from similar wording or edit the paper or its own playback URL.
const copies = new Map();
for (const paper of [
  ...[4,5].map(n=>require('./content/full-mock/papers/full-mock-'+n+'.v1.json')),
  ...[1,2,3].map(n=>require('./content/listening-skill/papers/listening-mock-'+n+'.v1.json'))
]) {
  for (const {question:q,audio} of paper.questions) {
    const id=q.sourceQuestionId || q.sourceId;
    if (id && audio && ['sst','wfd','smw'].includes(q.type)) copies.set(id,{q,audio});
  }
}

async function exists(file) {
  try {
    const stat=await fs.lstat(file);
    if (!stat.isFile() || stat.size<=1000) throw unavailable();
    return true;
  } catch (error) {
    if (error.code==='ENOENT') return false;
    throw error;
  }
}

async function recover(q) {
  const copy=copies.get(q.id);
  if (!copy || copy.q.type!==q.type || copy.q.text!==q.text) return null;
  const {entry,path:relative}=copy.audio;
  if (q.type==='smw' && (!entry.endCue || q.choices[q.answer]!==copy.q.choices[copy.q.answer])) throw unavailable();
  const file=path.join(__dirname,relative);
  if (!await exists(file)) return null;
  const bytes=await fs.readFile(file);
  if (sha(bytes)!==entry.audioSha256 || bytes.length!==entry.bytes) throw unavailable();
  return file;
}

async function approved(count, root=staticRoot) {
  try {
    const pilot=JSON.parse(await fs.readFile(path.join(root,'pilot-'+count+'.json'),'utf8'));
    return pilot.approved===true && /^[\w-]+-[a-f0-9]{64}\.mp3$/.test(pilot.file)
      && JSON.stringify(pilot.voices)===JSON.stringify(voices.slice(0,count))
      && sha(await fs.readFile(path.join(root,pilot.file)))===pilot.sha256;
  } catch { return false; }
}

function render(job, target, runtime) {
  return new Promise((resolve,reject)=>{
    const child=execFile(path.join(runtime,'venv/bin/python'),
      [path.join(__dirname,'scripts/kokoro-cache.py'),runtime,target],
      {timeout:420000,killSignal:'SIGKILL',maxBuffer:65536,
       env:{PATH:process.env.PATH,LANG:'C.UTF-8',OMP_NUM_THREADS:'2'}},
      error=>error?reject(unavailable()):resolve());
    child.stdin.on('error',()=>reject(unavailable()));
    child.stdin.end(JSON.stringify(job));
  });
}

function createQuestionCache(directory, {
  runtime=process.env.PTE_QUESTION_KOKORO_DIR || '/app/.kokoro',
  enabled=process.env.PTE_KOKORO_BUILD!=='0' && process.env.PTE_QUESTION_KOKORO!=='0',
  generate=render, reviewed=approved
}={}) {
  const root=path.resolve(directory,'kokoro');
  const pending=new Map();
  let tail=Promise.resolve();
  function jobFor(q) {
    if (!q || typeof q.id!=='string' || typeof q.text!=='string' || !/^[\w-]+$/.test(q.id) || !q.text?.trim() || q.text.length>10000 ||
        q.audioSource || q.audioKey || q.audioUrl || q.audioCues?.length ||
        !['wfd','sst','smw','hcs'].includes(q.type) || (q.audioEndCue && q.type!=='smw')) throw unavailable();
    if (q.audioAmbience?.length && (q.type!=='sst' ||
        !q.audioAmbience.every(effect=>['room','paper','clock'].includes(effect.type)))) throw unavailable();
    const speakers=q.turns?.length ? new Set(q.turns.map(t=>t[0])).size : 1;
    if (speakers>2 || (q.narration && !q.narrationVoiceOf)) throw unavailable();
    // Only send the authored script and turn/cue metadata. Never include
    // student submissions, provider instructions or narration embellishments.
    const {id,type,text,turns,narration}=q;
    const question={id,type,text,turns,narration};
    if (type==='smw') Object.assign(question,{choices:q.choices,answer:q.answer,audioEndCue:true});
    return {question,speakers,narrationVoiceOf:q.narrationVoiceOf,ambience:q.audioAmbience};
  }
  const fileFor=q=>path.join(root,q.id+'-'+sha(JSON.stringify(jobFor(q)))+'.mp3');
  async function valid(file) {
    if (!await exists(file)) return false;
    if (!inspectMp3(await fs.readFile(file)).valid) throw unavailable();
    return true;
  }
  async function canGenerate(q) {
    return enabled && await reviewed(jobFor(q).speakers);
  }
  async function get(q,{allowGenerate=true}={}) {
    const job=jobFor(q), file=fileFor(q);
    if (await valid(file)) return file;
    if (!allowGenerate || !await canGenerate(q)) throw unavailable();
    if (pending.has(file)) return pending.get(file);
    if (pending.size>=4) throw unavailable();
    const work=tail.then(async()=>{
      if (await valid(file)) return file;
      // Any unrecognised saved version needs recovery review, not synthesis.
      const names=await fs.readdir(directory).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
      if (names.some(name=>name.startsWith(q.id+'-') && name.endsWith('.mp3'))) throw unavailable();
      if (job.ambience?.length) {
        // Never reprocess an existing MP3. Mix the bank's original effects
        // only on the new Kokoro output before publishing it atomically.
        const dry=file+'.speech.mp3';
        await generate(job,dry,runtime);
        const {normalizeMp3}=require('./writing-lab-audio');
        const mixed=await normalizeMp3(await fs.readFile(dry),job);
        if (!inspectMp3(mixed).valid) throw unavailable();
        const tmp=await fs.mkdtemp(path.join(root,'.mix-'));
        try {
          const ready=path.join(tmp,'ready.mp3');
          await fs.writeFile(ready,mixed);
          await fs.link(ready,file).catch(e=>{if(e.code!=='EEXIST')throw e;});
        } finally { await fs.rm(tmp,{recursive:true,force:true}); }
      } else {
        await generate(job,file,runtime);
      }
      if (!await valid(file)) throw unavailable();
      return file;
    }).finally(()=>pending.delete(file));
    pending.set(file,work);
    tail=work.catch(()=>{});
    return work;
  }
  return {get,canGenerate,has: q=>valid(fileFor(q))};
}

module.exports={createQuestionCache,approved,recover,exists};
