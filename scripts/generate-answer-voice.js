'use strict';
// Generates one practice-bank answer per invocation. No student data or browser API keys.
// node scripts/generate-answer-voice.js ra-1 Ananya [--generate]
const fs=require('node:fs'), path=require('node:path'), {createHash}=require('node:crypto');
const {question}=require('../speaking-lab');
const sample=require('../public/speaking-sample');
const voices={Ananya:'en-IN-AnanyaNeural',Neerja:'en-IN-NeerjaNeural',Madhulika:'VzvwO54njbMkjpH6lreS'};
async function main([id,name,flag]){
  const q=require('../content/speaking-bank').questions.find(item=>item.id===id);
  if(!q||!Object.hasOwn(voices,name))throw Error('Specify a bank question ID and Ananya, Neerja or Madhulika.');
  const shown=question(q,true);
  const text=(['ra','rs'].includes(q.type)?shown.reference:sample.render(shown.sample,x=>String(x??''),q.type).split(' <small>')[0].replace(/<\/?strong>/g,'')).trim();
  if(!text)throw Error('No sample available.');
  const key=createHash('sha256').update(text).digest('hex'),dir=path.join(__dirname,'../public/assets/answer-voices');
  const index=path.join(dir,'index.json'),out=path.join(dir,key+'-'+name+'.mp3');
  console.log(id,name,key,text);
  if(flag!=='--generate')return;
  if(!fs.existsSync(out)){
    const voice=voices[name],eleven=name==='Madhulika';
    const {ELEVENLABS_API_KEY:api,AZURE_SPEECH_KEY:azure,AZURE_SPEECH_REGION:region}=process.env;
    if(eleven?!api:!azure||!region||!/^[a-z0-9]+$/.test(region))throw Error('Missing speech provider configuration.');
    const url=eleven?'https://api.elevenlabs.io/v1/text-to-speech/'+voice:'https://'+region+'.tts.speech.microsoft.com/cognitiveservices/v1';
    const headers=eleven?{'xi-api-key':api,'Content-Type':'application/json'}:{'Ocp-Apim-Subscription-Key':azure,'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'audio-24khz-96kbitrate-mono-mp3'};
    const xml=text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const body=eleven?JSON.stringify({text,model_id:'eleven_multilingual_v2'}):'<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-IN"><voice name="'+voice+'">'+xml+'</voice></speak>';
    const response=await fetch(url,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!response.ok||!response.headers.get('content-type')?.startsWith('audio/'))throw Error('Voice request failed: '+response.status);
    const audio=Buffer.from(await response.arrayBuffer());
    if(audio.length<1024)throw Error('Incomplete audio');
    fs.writeFileSync(out,audio,{flag:'wx'});
  }
  const map=JSON.parse(fs.readFileSync(index,'utf8'));
  map[key]=[...new Set([...(map[key]||[]),name])].sort();
  fs.writeFileSync(index,JSON.stringify(map,null,2)+'\n');
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1});
