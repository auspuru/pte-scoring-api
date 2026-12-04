'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const run = promisify(require('node:child_process').execFile);
const azure = require('./speaking-delivery');
const rubric = require('./delivery-rubric');
const VERSION = 'gpt-delivery-2026-10-25.1';
const TASKS = Object.freeze(['ra','rs','di','rl','sgd','rts']);
const applies = question => TASKS.includes(question?.type);

const PROMPT = rubric.instructions;

function wavDuration(wav) {
  if(!Buffer.isBuffer(wav)||wav.length<44||wav.toString('ascii',0,4)!=='RIFF')throw Error('Invalid converted audio.');
  let rate=0;
  for(let offset=12;offset+8<=wav.length;){
    const tag=wav.toString('ascii',offset,offset+4),size=wav.readUInt32LE(offset+4),start=offset+8;
    if(tag==='fmt '&&size>=16&&start+16<=wav.length)rate=wav.readUInt32LE(start+8);
    if(tag==='data'&&rate>0)return Math.min(size,wav.length-start)/rate;
    offset=start+size+(size%2);
  }
  throw Error('Converted audio has no usable speech data.');
}

async function toWav(recording,{ffmpeg='ffmpeg'}={}) {
  const extensions={'audio/webm':'webm','audio/mp4':'mp4','audio/wav':'wav','audio/mpeg':'mp3'};
  if(!recording?.data||!extensions[recording.mime])throw Error('A supported saved recording is required.');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pte-recording-wav-'));
  try {
    const source=path.join(directory,'source.'+extensions[recording.mime]),target=path.join(directory,'response.wav');
    await fs.writeFile(source,Buffer.from(recording.data,'base64'));
    await run(ffmpeg,['-hide_banner','-loglevel','error','-y','-i',source,'-t','131','-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',target],{timeout:30000,maxBuffer:1024*1024});
    const wav=await fs.readFile(target),seconds=wavDuration(wav);
    if(seconds>130)throw Error('The recording exceeds the supported response duration.');
    return {wav,seconds};
  } finally {await fs.rm(directory,{recursive:true,force:true}).catch(()=>{});}
}

function normalize(raw,evidence,{model}={}) {
  const data=rubric.normalizeDelivery(raw),traits={},failed=[];
  for(const kind of ['pronunciation','fluency']){
    let verified;
    try {verified=rubric.validateDelivery({pronunciation:data?.[kind],fluency:data?.[kind]},evidence.durationSeconds)[kind];}
    catch {failed.push(kind);verified=rubric.unavailableDelivery('The '+kind+' assessment could not be verified from audio evidence.')[kind];}
    const scored=evidence.sufficient&&verified.status==='scored';
    traits[kind]={...verified,score:scored?verified.score:null,status:scored?'scored':'unassessed',maximum:5,
      descriptor:scored?azure.descriptor(kind,verified.score):'',coaching:verified.nextStep||'',evidence:scored?verified.evidence:[]};
  }
  if(failed.length===2)throw Error('Incomplete archived audio assessment.');
  const enough=evidence.sufficient&&Object.values(traits).some(t=>t.score!==null);
  return {deliveryVersion:VERSION,deliveryProvider:'archived-audio-review',...(model?{deliveryModel:model}:{}),
    pronunciation:traits.pronunciation,fluency:traits.fluency,deliveryRubricVersion:rubric.RUBRIC_VERSION,
    deliveryEvidence:{...evidence,sufficient:enough},...(failed.length?{deliveryFailureTraits:failed}:{}),
    deliveryStatus:failed.length?'One audio trait could not be verified; the companion score is retained.':enough?'Archived audio practice assessment':'Not enough speech for a reliable delivery estimate.',
    deliveryAssessment:'Archived audio delivery practice estimate.'};
}

module.exports={VERSION,PROMPT,TASKS,applies,wavDuration,toWav,normalize};
