'use strict';
// Only fresh, complete Writing Lab mocks can enter this private comparison.
// No student route, attempt mutation, published grades or automatic paid retries.
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {formFor, gradeDictation} = require('./writing-lab-scoring');
const {summarize} = require('./public/writing-lab-report');
const {calculate} = require('./writing-shadow');
const version = 'writing-shadow-1.1-1.2-r1';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function prepare(a) {
  if (a?.status !== 'submitted' || a.kind !== 'mock' || a.module !== 'writing' || a.practiceSet) return null;
  if (!Array.isArray(a.questions) || !Array.isArray(a.results) || a.questions.length !== a.results.length) return null;
  if (!a.questions.every((q,i)=>['swt','essay','sst','wfd'].includes(q.type) &&
      typeof q.text==='string' && q.text.trim() && typeof a.answers?.[i]==='string' &&
      a.results[i] && !a.results[i].sstCoveragePending && !a.results[i].error && !a.results[i].hold)) return null;
  const report = summarize(a.questions,a.results,a);
  if (!report.complete || !report.weighting.fullProfile) return null;
  const items=[];
  for (const [index,q] of a.questions.entries()) {
    const answer=a.answers[index], r=a.results[index];
    if (q.type==='wfd') {
      if (gradeDictation(q,answer).total!==r.total) return null;
      continue;
    }
    const form=formFor(q.type,answer).score;
    if (!answer.trim() || !form || r.gated || r.scores?.content===0 ||
        (r.scoreGate?.status && r.scoreGate.status!=='valid')) {
      if (r.total!==0) return null;
      continue;
    }
    if (!r.total) return null;
    items.push({index,type:q.type,source:q.text,answer,form});
  }
  return {items,native:report.score90};
}

async function compare(a, examine) {
  const prepared=prepare(a);
  if (!prepared) throw Error('Incomplete writing submission');
  const {items,native}=prepared;
  const passes=[], audit=[];
  const parallel=items.length && a.writingVersion==='1.3'
    ? await Promise.all([0,1].map(()=>examine(structuredClone(items)))) : null;
  for (let pass=0;pass<2;pass++) {
    const ratings=[];
    if (items.length) {
      const review=parallel ? parallel[pass] : await examine(structuredClone(items));
      if (!review.model || review.ratings.length!==items.length) throw Error('Missing review');
      for (const r of review.ratings) {
        if (!items.some(item=>item.index===r.index) || ratings[r.index]) throw Error('Invalid review index');
        ratings[r.index]=structuredClone(r);
      }
      audit.push({model:review.model,usage:review.usage});
    }
    passes.push(ratings);
  }
  const scores=calculate(a,passes);
  const perPass=passes.map(pass=>calculate(a,[pass,structuredClone(pass)]));
  const boundaries=[69,85].map(target=>{
    const decisions=[native>=target,...[scores,...perPass].flatMap(s=>[s.v11.display>=target,s.v12.display>=target])];
    return {target,disagree:new Set(decisions).size>1};
  });
  // Persist numeric evidence only. Do not save free-form provider text.
  return {version,native,...scores,boundaries,audit,
    traits:passes.map(pass=>pass.map(r=>({traits90:r.traits90,evidenceContent90:r.evidenceContent90})))};
}

function createRunner({directory,examine,now=Date.now,capacity=4,warn=()=>console.warn('[writing-shadow] Comparison unavailable')}){
  const started=now(), pending=new Set();
  let tail=Promise.resolve();
  async function run(key,a) {
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    const dir=await fs.lstat(directory);
    if (!dir.isDirectory() || (dir.mode&0o077)) throw Error('Private directory required');
    const file=path.join(directory,key);
    // Permanent exclusive receipt prevents a second charge after crashes.
    try { await fs.writeFile(file+'.claim',version,{flag:'wx',mode:0o600}); }
    catch(e) { if(e.code==='EEXIST') return; throw e; }
    let result;
    try { result=await compare(a,examine); }
    catch (error) {
      await fs.writeFile(file+'.held',version,{flag:'wx',mode:0o600});
      throw error;
    }
    await fs.writeFile(file+'.tmp',JSON.stringify(result),{flag:'wx',mode:0o600});
    await fs.rename(file+'.tmp',file+'.json');
  }
  function enqueue(uid,a) {
    if (!uid || !a?.id || !Number.isFinite(a.startedAt) || a.startedAt<started ||
        !prepare(a)) return false;
    if (pending.size>=capacity) { warn(); return false; }
    const key=hash([version,uid,a.id,a.startedAt,a.questions.map(q=>[q.id,q.type,q.text]),a.answers]);
    if (pending.has(key)) return false;
    const snapshot=structuredClone(a);
    pending.add(key);
    tail=tail.then(()=>run(key,snapshot)).catch(()=>warn()).finally(()=>pending.delete(key));
    return true;
  }
  return {enqueue,wait:()=>tail};
}
function configuredRunner(directory,env=process.env) {
  if (env.IPT_WRITING_SHADOW!=='1' || !env.OPENAI_API_KEY || !directory) return null;
  const {createExaminer}=require('./writing-shadow-examiner');
  return createRunner({directory:path.join(directory,'..','writing-shadow-private'),examine:createExaminer({apiKey:env.OPENAI_API_KEY})});
}
module.exports={compare,createRunner,configuredRunner};
