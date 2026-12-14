'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..','content','speaking-audio'),hash=data=>crypto.createHash('sha256').update(data).digest('hex');
async function main(){
 let manifest={};const file=path.join(root,'user-manifest.json');try{manifest=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 for(const q of require('../content/user-speaking-oct24.json')){
  const target=path.join(root,q.id+'.mp3'),textHash=hash(q.text);let bytes;try{bytes=await fs.readFile(target);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(bytes&&manifest[q.id]?.textSha256===textHash&&manifest[q.id]?.audioSha256===hash(bytes)){console.log(q.id,'verified');continue;}
  throw Error(q.id+' failed audio verification. Inspect the original and recovery copies before using scripts/kokoro-questions.py.');
 }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
