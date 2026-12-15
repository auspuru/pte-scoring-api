'use strict';

const {execFile} = require('node:child_process');
const {existsSync} = require('node:fs');
const path = require('node:path');

const script = path.join(__dirname,'scripts','measure-speaking-praat.py');
const installedPython = path.join(__dirname,'.venv-speaking-praat','bin','python');

async function measure(wav, evidence, {python=process.env.PTE_PRAAT_PYTHON || (existsSync(installedPython) ? installedPython : 'python3'),scanPauses=false,profile=false,required=false,ideas}={}) {
  if (!Buffer.isBuffer(wav) || wav.length > 4_300_000 || (!scanPauses&&!evidence.length) || evidence.length > (profile?650:3)) return null;
  const replay = profile ? replaySpan(wav) : null;
  const windows = evidence.map(({start,end})=>[start,end]);
  return new Promise((resolve,reject)=>{
    const fail=()=>required?reject(new Error("Acoustic analysis unavailable")):resolve(null);
    const worker = execFile(python,[script,JSON.stringify(windows),...(profile?['profile']:scanPauses?['scan-pauses']:[])],{
      timeout:profile?9000:5000,maxBuffer:profile?96*1024:16*1024,encoding:'utf8',
      env:{PATH:process.env.PATH,PYTHONNOUSERSITE:'1',OPENBLAS_NUM_THREADS:'1'}
    },async(error,stdout)=>{
      if (error) return fail();
      try {
        const parsed=JSON.parse(stdout);
        if(profile){
          if(parsed===null)return resolve(null); // Completed analysis, no reliable voice track.
          const replaySpan=await replay;
          if(replaySpan===undefined||parsed?.rows?.length!==windows.length)return fail();
          return resolve({...parsed,replaySpan});
        }
        const measurements=scanPauses?parsed?.measurements:parsed;
        resolve(Array.isArray(measurements)&&measurements.length===evidence.length&&
          (!scanPauses||Array.isArray(parsed.pauses))?parsed:null);
      } catch { fail(); }
    });
    worker.stdin.on('error',()=>{});
    // Keep recognized words out of process arguments and logs.
    if(profile){
      const words=evidence.map(w=>String(w.word||'').slice(0,64));
      worker.stdin.write(JSON.stringify(ideas?{...ideas,words}:words)+'\n');
    }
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


// Use the same ffmpeg conversion and pitch tracker as the calibration set.
// Run the correlation loop off the HTTP event loop, without provider secrets.
function replaySpan(wav) {
  return new Promise(resolve=>{
    const worker=execFile(process.execPath,[__filename,'replay-span'],{
      timeout:5000,maxBuffer:4096,env:{PATH:process.env.PATH}
    },(error,out)=>resolve(error ? undefined : out.trim() && Number.isFinite(Number(out)) ? Number(out) : null));
    worker.stdin.on('error',()=>{});
    worker.stdin.end(wav);
  });
}
if(require.main===module && process.argv[2]==='replay-span'){
  const samples=require('node:child_process').execFileSync('ffmpeg',
    ['-loglevel','error','-f','wav','-i','pipe:0','-ac','1','-ar','8000','-f','f32le','pipe:1'],
    {input:require('node:fs').readFileSync(0),timeout:3000,maxBuffer:4300000});
  const audio=new Float32Array(samples.buffer,samples.byteOffset,samples.length/4);
  const result=require('./public/mock-speech-feedback').pitchVariation(audio);
  if(result)process.stdout.write(String(result.semitones));
}
