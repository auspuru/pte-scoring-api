'use strict';

const {execFile} = require('node:child_process');
const {existsSync} = require('node:fs');
const path = require('node:path');

const script = path.join(__dirname,'scripts','measure-speaking-praat.py');
const installedPython = path.join(__dirname,'.venv-speaking-praat','bin','python');

async function measure(wav, evidence, {python=process.env.PTE_PRAAT_PYTHON || (existsSync(installedPython) ? installedPython : 'python3'),scanPauses=false}={}) {
  if (!Buffer.isBuffer(wav) || wav.length > 4_300_000 || (!scanPauses&&!evidence.length) || evidence.length > 3) return null;
  const windows = evidence.map(({start,end})=>[start,end]);
  return new Promise(resolve=>{
    const worker = execFile(python,[script,JSON.stringify(windows),...(scanPauses?['scan-pauses']:[])],{
      timeout:5000,maxBuffer:16*1024,encoding:'utf8',
      env:{PATH:process.env.PATH,PYTHONNOUSERSITE:'1',OPENBLAS_NUM_THREADS:'1'}
    },(error,stdout)=>{
      if (error) return resolve(null);
      try {
        const parsed=JSON.parse(stdout);
        const measurements=scanPauses?parsed?.measurements:parsed;
        resolve(Array.isArray(measurements)&&measurements.length===evidence.length&&
          (!scanPauses||Array.isArray(parsed.pauses))?parsed:null);
      } catch { resolve(null); }
    });
    worker.stdin.on('error',()=>{});
    worker.stdin.end(wav);
  });
}

function addMeasurements(evidence, measurements) {
  if (!Array.isArray(measurements) || measurements.length !== evidence.length) return evidence;
  return evidence.map((item,i)=>{
    const value=measurements[i];
    if (!value || typeof value !== 'object') return item;
    const bound=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max ? n : null;
    const praat={
      pauseSeconds:bound(value.pauseSeconds,.24,item.end-item.start+.01),
      pitchSpanSemitones:bound(value.pitchSpanSemitones,0,36),
      intensityDeltaDb:bound(value.intensityDeltaDb,-80,80)
    };
    return Object.values(praat).some(n=>n!==null) ? {...item,praat} : item;
  });
}

async function replayEvidence(wav,seconds,{measureAudio=measure,maxPauses=2}={}){
  if(!Number.isFinite(seconds)||seconds<=0||seconds>130)return [];
  const whole={kind:'acoustic-observation',start:0,end:seconds,
    observation:'Replay your response and listen for where your voice rises and falls.'};
  try{
    const measured=await measureAudio(wav,[whole],{scanPauses:true});
    const [pitch]=addMeasurements([whole],measured?.measurements);
    const gaps=Array.isArray(measured?.pauses)?measured.pauses:[];
    const pauses=gaps.filter(gap=>Number.isFinite(gap?.start)&&Number.isFinite(gap?.end)&&
      gap.start>0&&gap.end<=seconds&&gap.end-gap.start>=.749)
      .sort((a,b)=>(b.end-b.start)-(a.end-a.start)).slice(0,maxPauses).sort((a,b)=>a.start-b.start).map(({start,end})=>({
      kind:'acoustic-observation',start,end,
      observation:'Replay this quiet interval and listen for whether it separates ideas or breaks up a phrase.',
      praat:{pauseSeconds:Math.round((end-start)*100)/100}
    }));
    const pitchSpanSemitones=pitch.praat?.pitchSpanSemitones;
    return [...pauses,...(Number.isFinite(pitchSpanSemitones)?[{...whole,praat:{pitchSpanSemitones}}]:[])];
  }catch{return [];}
}

module.exports={measure,addMeasurements,replayEvidence};
