'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createController,time}=require('../public/speaking-practice'),bank=require('../content/speaking-bank'),{present}=require('../speaking-lab');
const {repeatAlignment}=require('../speaking-scoring');
const readAloudCount=bank.questions.filter(q=>q.type==='ra'&&!q.predictionSource).length;
function harness({includePredictions=false,audioCue=false}={}) {
  const nodes=new Map(),events={},intervals=new Map(),attempts=new Map(),requests=[],recorders=[],audio=[],storage=new Map();let seq=0,now=1000,stops=0,uid='alice';
  class Element {
    constructor(id){this.id=id;this.value='';this.dataset={};this.disabled=false;this.hidden=false;this.textContent='';nodes.set(id,this);}
    set innerHTML(value){this.html=value;if(this.id==='speakingPane'){for(const id of [...nodes.keys()])if(id!=='speakingPane')nodes.delete(id);for(const m of value.matchAll(/id="([^"]+)"/g))new Element(m[1]);if(value.includes('practice-library-count'))new Element('library-count');}}
    get innerHTML(){return this.html||'';}replaceChildren(){this.innerHTML='';}
  }
  const host=new Element('speakingPane');host.querySelector=selector=>selector==='.practice-library-count'?nodes.get('library-count'):null;const doc={hidden:false,getElementById:id=>nodes.get(id)||null,addEventListener:(name,fn)=>events[name]=fn};
  class Recorder {
    static isTypeSupported(t){return t==='audio/webm;codecs=opus';}
    constructor(stream,opts){this.state='inactive';this.mimeType=opts?.mimeType||'audio/webm';recorders.push(this);}
    start(){this.state='recording';this.startedAt=now;}
    stop(){if(this.state!=='recording')return;this.state='inactive';this.ondataavailable?.({data:new Blob([Buffer.alloc(300,2)],{type:this.mimeType})});this.onstop?.();}
  }
  class Audio {constructor(url){this.url=url;this.paused=true;audio.push(this);}async play(){this.paused=false;}pause(){this.paused=true;}}
  const env={document:doc,Date:{now:()=>now},Audio,MediaRecorder:Recorder,Blob,crypto:require('node:crypto').webcrypto,
    URL:{createObjectURL:()=> 'blob:recording-'+(++seq),revokeObjectURL(){}},navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>stops++}],getAudioTracks:()=>[]})}},
    sessionStorage:{getItem:()=>null},localStorage:{getItem:key=>key==='pte_session_token'?'local-test-token':storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    setInterval:fn=>{const id=++seq;intervals.set(id,fn);return id;},clearInterval:id=>intervals.delete(id),
    setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),clearTimeout,addEventListener(){},switchSection(){}
  };
  env.fetch=async(url,options={})=>{
    requests.push({url,body:options.body});const route=url.replace('/api/speaking','').split('?')[0],parts=route.split('/').filter(Boolean),body=typeof options.body==='string'?JSON.parse(options.body):options.body;
    const reply=(data,ok=true)=>({ok,json:async()=>data,blob:async()=>new Blob([Buffer.alloc(300)])});
    if(url.startsWith('/api/practice-library/')&&url.endsWith('/transcript-search'))return reply({matches:[],previews:{}});
    if(route==='/catalog')return reply({types:bank.types,source:bank.source,questions:includePredictions?bank.questions:bank.questions.filter(q=>!q.predictionSource),transcriptionAvailable:true,deliveryAssessmentAvailable:true,deliveryVersion:'test-delivery',deliveryVersions:env.deliveryVersions||{}});
    if(route==='/attempts'&&!body)return reply([...attempts.values()].map(a=>({...a,title:bank.questions.find(q=>q.id===a.questionId).title,type:bank.questions.find(q=>q.id===a.questionId).type})));
    if(route==='/attempts'){const q=bank.questions.find(q=>q.id===body.questionId),a={id:body.id,questionId:body.questionId,practiceMode:body.practiceMode||'timed',...(q.type==='rts'?{questionSnapshot:structuredClone(q)}:{}),status:'draft',revision:0,transcript:'',startedAt:now};attempts.set(a.id,a);return reply(present(a));}
    const a=attempts.get(parts[1]);assert(a,route);
    if(parts[2]==='recording'&&body){if(env.rejectUpload)return reply({error:'Upload interrupted'},false);a.recording={mime:body.type||'audio/webm',data:Buffer.alloc(300).toString('base64')};}
    if(parts[2]==='transcript'){a.transcript=body.text;a.revision++;}
    if(parts[2]==='transcribe'){if(env.rejectTranscription)return reply({error:'Transcription unavailable'},false);a.transcript=bank.questions.find(q=>q.id===a.questionId).text;a.transcription=a.transcript;a.revision++;}
    if(parts[2]==='submit'){
      if(!a.transcript&&env.rejectTranscription)return reply({error:'Automatic transcription is temporarily unavailable.'},false);
      if(!a.transcript){a.transcript=env.recognizedTranscript??bank.questions.find(q=>q.id===a.questionId).text;a.transcription=a.transcript;a.revision++;}
      a.status='submitted';a.result={total:3,maximum:3,overview:'Content checked.',scoringMode:env.contentFallback?'local':'ai',strengths:[],improvements:['Review with your teacher.'],deliveryVersion:'test-delivery'};if(env.contentUnavailable)a.result={...a.result,total:null,scoringMode:'unavailable',score_provisional:true,contentStatus:'unavailable'};
      const question=bank.questions.find(q=>q.id===a.questionId);
      if(question.type==='rs')a.result.changes=repeatAlignment(question.text,a.transcript).changes;
    }
    return reply(a.reviewWords?{...present(a),reviewWords:a.reviewWords}:present(a));
  };
  const cueAudio=audioCue?require('./fixtures/speaking-audio-context')(env):null;
  const controller=createController(env,{getUserId:()=>uid});
  return {env,doc,host,nodes,controller,attempts,requests,recorders,audio,storage,events,cueAudio,stops:()=>stops,user:value=>uid=value,
    tick:milliseconds=>{now+=milliseconds;cueAudio?.run();for(const fn of [...intervals.values()])fn();},
    click:data=>host.onclick({target:{closest:()=>({dataset:data,disabled:false})}})};
}
async function flush(){for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));}
async function deliveryReport(h,result,type='rts'){
 await h.controller.open(type);await h.click({speakingQuestion:bank.questions.find(q=>q.type===type).id});
 const a=[...h.attempts.values()][0];Object.assign(a,{status:'submitted',transcript:'A saved response explaining the technical problem and asking for an extension.',recording:{mime:'audio/webm',data:Buffer.alloc(300).toString('base64')},result:{total:6,maximum:6,overview:'Content assessed.',strengths:[],improvements:[],scoringMode:'ai',deliveryProvider:'azure-speech-pronunciation',deliveryVersion:'test-delivery',...result}});
 await h.click({speakingAttempt:a.id});return a;
}
test('Speaking saved feedback presents original question, scores and feedback before the recorded response',async()=>{
 const h=harness();
 const attempt=await deliveryReport(h,{total:0,maximum:6,pronunciation:{score:3,maximum:5,pronScore:84.6},fluency:{score:2,maximum:4}});
 const html=h.host.innerHTML,summary=html.match(/<section class="speaking-card speaking-score-summary"[\s\S]*?<\/section>/)?.[0];
 assert(summary);
 const question=html.indexOf('class="practice-feedback-question"');
 const feedback=html.indexOf('id="speaking-feedback-heading"');
 const response=html.indexOf('speaking-recording-card');
 assert(question>=0&&question<html.indexOf(summary)&&html.indexOf(summary)<feedback&&feedback<response);
 assert.match(html.slice(question,html.indexOf(summary)),/You have a friend who wants to borrow/);
 assert.doesNotMatch(html,/practice-feedback-date|<time| · Brisbane/);
 assert.match(summary,/speaking-metric content is-ready[^]*?Content[^]*?<strong>0<\/strong><span>\/ 6/);
 assert.match(summary,/speaking-metric pronunciation is-ready[^]*?Pronunciation[^]*?<strong>3<\/strong><span>\/ 5/);
 assert.match(summary,/speaking-metric fluency is-ready[^]*?Oral fluency[^]*?<strong>2<\/strong><span>\/ 4/);
 assert.doesNotMatch(summary,/PronScore:/);
 assert.equal((html.match(/class="speaking-metrics"/g)||[]).length,1);
 assert.doesNotMatch(html,/Task mark 0 \/ 6/);
 attempt.result={...attempt.result,pronunciation:{score:3,maximum:5}};
 await h.click({speakingAttempt:attempt.id});
 assert.doesNotMatch(h.host.innerHTML,/PronScore:/);
 attempt.result={...attempt.result,score_provisional:true,pronunciation:{score:null,maximum:5}};
 await h.click({speakingAttempt:attempt.id});
 assert.match(h.host.innerHTML,/speaking-metric content is-pending[^]*?Content[^]*?Pending<\/span>/);
 assert.match(h.host.innerHTML,/speaking-metric pronunciation is-pending[^]*?Pronunciation[^]*?Unavailable<\/span>/);
 assert.doesNotMatch(h.host.innerHTML,/PronScore:/);
 assert.match(h.host.innerHTML,/speaking-metric fluency is-ready[^]*?Oral fluency[^]*?<strong>2<\/strong>/);
 h.controller.reset();
});

test('Read Aloud and Repeat Sentence show saved oral fluency out of 90',async()=>{
 for(const type of ['ra','rs']){
  const h=harness();
  const attempt=await deliveryReport(h,{pronunciation:{score:3,maximum:5},fluency:{score:4,maximum:5}},type);
  assert.match(h.host.innerHTML,/speaking-metric fluency is-ready[^]*?Oral fluency[^]*?<strong>72<\/strong><span>\/ 90/);
  assert.match(h.host.innerHTML,/speaking-metric pronunciation is-ready[^]*?Pronunciation[^]*?<strong>3<\/strong><span>\/ 5/);
  assert.deepEqual(attempt.result.fluency,{score:4,maximum:5});
  attempt.result.fluency={score:78.7,maximum:90};
  await h.click({speakingAttempt:attempt.id});
  assert.match(h.host.innerHTML,/speaking-metric fluency is-ready[^]*?<strong>78.7<\/strong><span>\/ 90/);
  h.controller.reset();
 }
});

test('An audio service failure never blames speech length, even with stale insufficient evidence',async()=>{
 for(const evidence of [undefined,{sufficient:false,spokenWords:2,durationSeconds:1}]){
  const h=harness();const a=await deliveryReport(h,{deliveryStatus:'Azure audio assessment temporarily unavailable',deliveryEvidence:evidence});
  assert.match(h.host.innerHTML,/Audio assessment unavailable/);assert.match(h.host.innerHTML,/Retry audio assessment/);
  assert.doesNotMatch(h.host.innerHTML,/Not enough speech|Spoken words|Audio <strong>/);
  assert.match(h.host.innerHTML,/Your recording and content feedback are saved/);assert.equal(a.result.total,6);
  h.controller.reset();
 }
});
test('Speaking Practice shows decimal /90 delivery and US Prosody with recording cues',async()=>{
 const h=harness();
 const attempt=await deliveryReport(h,{total:2,maximum:3,quickRecovery:true,deliveryScale:90,prosodyScore90:73.4,
  pronunciation:{score:4,score90:86.8,maximum:5,evidence:[{kind:'practice-cue',phrase:'reading',start:1,end:1.25,observation:'Replay this word.'}]},
  fluency:{score:4,score90:82,maximum:5,evidence:[{kind:'practice-cue',phrase:'notes … class',start:1.3,end:2.75,observation:'Listen for a long gap.'}]}
 });
 assert.match(h.host.innerHTML,/speaking-metrics has-prosody/);
 for(const [kind,value,maximum] of [['content',4,6],['pronunciation',86.8,90],['fluency',82,90],['prosody',73.4,90]]){
  assert.match(h.host.innerHTML,new RegExp('speaking-metric '+kind+' is-ready[^]*?<strong>'+String(value).replace('.','\\.')+'</strong><span>/ '+maximum));
 }
 assert.match(h.host.innerHTML,/Stress, rhythm and intonation/);
 assert.match(h.host.innerHTML,/data-start="1" data-end="1.25"[^]*?data-speaking-word="reading"/);
 assert.match(h.host.innerHTML,/data-start="1.3" data-end="2.75"[^]*?<mark>notes … class<\/mark>/);
 attempt.result.fluency=null;
 attempt.result.deliveryEvidence={sufficient:true,fluencyCoverageHold:true};
 await h.click({speakingAttempt:attempt.id});
 assert.match(h.host.innerHTML,/Too little of the recording could be recognised to assess fluency/);
 assert.match(h.host.innerHTML,/Record a new attempt/);
 assert.doesNotMatch(h.host.innerHTML,/Retry audio assessment/);
 h.controller.reset();
});
test('Prosody is the only Fluency mark and a retry keeps confirmed marks visible',async()=>{
 const h=harness();
 const attempt=await deliveryReport(h,{},'rs');
 const delivery=require('../speaking-delivery');
 const {AZURE_CONTENT_VERSION}=require('../speaking-fluency');
 const {SINGLE_REVIEW_VERSION}=require('../speaking-pearson-content');
 const hash='verified-fixture-recording';
 attempt.recording.hash=hash;
 attempt.deliveryBandPolicy=delivery.PRACTICE_PROSODY_VERSION;
 attempt.fluencyPolicy=AZURE_CONTENT_VERSION;
 attempt.assessment={status:'pending'};
 attempt.result=null;
 await h.click({speakingAttempt:attempt.id});
 const html=()=>h.host.innerHTML;
 assert.match(html(),/speaking-metric fluency is-pending[^]*?\>Fluency</);
 assert.doesNotMatch(html(),/speaking-metric prosody|\>Oral fluency</);
 const azure={status:'assessed',recordingHash:hash,deliveryVersion:attempt.deliveryBandPolicy,
  deliveryProvider:'azure-speech-pronunciation',prosodyLocale:'en-US',deliveryEvidence:{sufficient:true},
  pronunciation:{score:4,maximum:5,raw:94},fluency:{score:null,maximum:5}};
 attempt.result={version:SINGLE_REVIEW_VERSION,recordingHash:hash,total:2,maximum:3,scoringMode:'ai',
  contentReview:{marks:[2]},deliveryComparisons:{azure}};
 await h.click({speakingAttempt:attempt.id});
 assert.match(html(),/speaking-metric content is-ready[^]*?<strong>4<\/strong>/);
 assert.match(html(),/speaking-metric pronunciation is-ready[^]*?<strong>84\.6<\/strong>/);
 assert.match(html(),/speaking-metric fluency is-pending[^]*?Pending<\/span>/);
 attempt.assessment.status='complete';
 azure.fluency={score:2,maximum:5,raw:80,monotone:true};
 await h.click({speakingAttempt:attempt.id});
 assert.match(html(),/speaking-metric fluency is-ready[^]*?\>Fluency<[^]*?<strong>72<\/strong><span>\/ 90/);
 assert.match(html(),/Monotone detected/);
 assert.match(html(),/id="speaking-pitch-feedback"/);
 assert.doesNotMatch(html(),/speaking-metric prosody|\>Oral fluency</);
 azure.fluency={score:5,maximum:5};
 await h.click({speakingAttempt:attempt.id});
 assert.match(html(),/speaking-metric fluency is-pending[^]*?Unavailable<\/span>/);
 azure.fluency={score:null,maximum:5};
 azure.pronunciation=null;
 azure.deliveryEvidence.fluencyCoverageHold=true;
 await h.click({speakingAttempt:attempt.id});
 assert.match(html(),/Retry pronunciation/);
 assert.doesNotMatch(html(),/Record a new attempt<\/button>/);
 attempt.assessment={status:'error',error:'Saved fixture.',retryBlocked:true};
 await h.click({speakingAttempt:attempt.id});
 assert.match(html(),/Your recording and any confirmed marks are saved/);
 assert.match(html(),/Record a new attempt/);
 assert.doesNotMatch(html(),/Retry pronunciation|Retry audio assessment/);
 await h.click({speakingAction:'submit'});
 assert.equal(h.requests.filter(request=>request.url.endsWith('/submit')).length,0);
 attempt.result=null;
 await h.click({speakingAttempt:attempt.id});
 assert.match(html(),/Your recording and any confirmed marks are saved/);
 assert.doesNotMatch(html(),/Retry assessment<\/button>/);
 h.controller.reset();
});

test('Only explicit insufficient audio evidence displays the speech-length message',async()=>{
 const h=harness();await deliveryReport(h,{deliveryEvidence:{sufficient:false,spokenWords:2,durationSeconds:1},deliveryStatus:'Not enough speech for a reliable estimate.'});
 assert.match(h.host.innerHTML,/Not enough speech for a reliable score/);assert.doesNotMatch(h.host.innerHTML,/Retry audio assessment|practice estimate/i);h.controller.reset();
 const unknown=harness();await deliveryReport(unknown,{});assert.match(unknown.host.innerHTML,/Audio assessment unavailable/);assert.doesNotMatch(unknown.host.innerHTML,/Not enough speech/);unknown.controller.reset();
});
test('Speaking practice renders measured replay details and omits unavailable measurements',async()=>{
 const h=harness();
 await deliveryReport(h,{pronunciation:{score:4},fluency:{score:4,evidence:[
  {start:2.1,end:3.7,phrase:'The main request',praat:{pauseSeconds:0.42,pitchSpanSemitones:null,intensityDeltaDb:-2.5}},
  {start:4,end:5,phrase:'Next idea',praat:{pauseSeconds:null,pitchSpanSemitones:null,intensityDeltaDb:null}}
 ]}});
 assert.match(h.host.innerHTML,/2–4s<\/strong> “The main request”/);
 assert.match(h.host.innerHTML,/Low-volume interval 0\.42 s · Intensity -2\.5 dB relative to the recording/);
 assert.doesNotMatch(h.host.innerHTML,/Pitch variation|“Next idea”<br><small>/);
 h.controller.reset();
});
test('New practice feedback explains the published Fluency mark and keeps full-mark practice optional',async()=>{
 const {QUICK_RECOVERY_VERSION}=require('../speaking-fluency');
 const h=harness();
 const lost={kind:'score-impact',phrase:'I need a refund',start:2.1,end:3.7,impact:'The stop makes it hard to hear the request.',
   praat:{pauseSeconds:.9},privateSignal:'PRIVATE_COUNTER'};
 const reason='You stop halfway through asking for a refund.';
 const coaching='Take a breath, then say the whole request together.';
 const a=await deliveryReport(h,{pronunciation:{score:5,maximum:5},fluency:{score:4,maximum:5,
   fluencyPolicy:QUICK_RECOVERY_VERSION,reason,coaching,evidence:[lost,
     {...lost,phrase:'please replace it',start:4.2,end:5.1,impact:'A second stop separates the request from its object.'}],azureBand:2}});
 a.fluencyPolicy=QUICK_RECOVERY_VERSION;
 a.recording.hash='synthetic-checked-audio';
 Object.assign(a.result,{version:require('../speaking-pearson-content').VERSION,recordingHash:a.recording.hash,
   contentReview:{marks:[6,6],pronunciationMarks:[5,5]}});
 await h.click({speakingAttempt:a.id});
 assert.match(h.host.innerHTML,/Where you lost marks/);
 assert.match(h.host.innerHTML,/you stop halfway through asking for a refund/i);
 assert.match(h.host.innerHTML,/data-speaking-replay="speaking-playback" data-start="2\.1"/);
 assert.match(h.host.innerHTML,/I need a refund/);
 assert.match(h.host.innerHTML,/please replace it/);
 assert.match(h.host.innerHTML,/What to practise next/);
 assert.match(h.host.innerHTML,/Take a breath, then say the whole request together/);
 assert.doesNotMatch(h.host.innerHTML,/Low-volume interval|PRIVATE_COUNTER|Azure|Praat|Optional practice/i);
 a.result.fluency={...a.result.fluency,score:5,reason:'You made a clear request in one smooth phrase.',evidence:[{...lost,kind:'strength',impact:''}]};
 await h.click({speakingAttempt:a.id});
 assert.match(h.host.innerHTML,/What worked/);
 assert.match(h.host.innerHTML,/You made a clear request in one smooth phrase/);
 assert.match(h.host.innerHTML,/Optional practice/);
 assert.doesNotMatch(h.host.innerHTML,/Where you lost marks|Low-volume interval|PRIVATE_COUNTER/i);
 h.controller.reset();
});
test('Replay links play only the selected part of the same recording',async()=>{
 const {parseHTML}=require('linkedom'),{bindReplay,replayLink}=require('../public/speaking-sample');
 const {window,document}=parseHTML('<body><section id="feedback"><div id="player"><audio></audio></div>'+
   replayLink('player',2.1,3.7)+'</section></body>');
 const root=document.getElementById('feedback'),audio=root.querySelector('audio'),link=root.querySelector('a');
 let plays=0,pauses=0;
 audio.play=async()=>{plays++;};
 audio.pause=()=>{pauses++;};
 audio.duration=7;
 bindReplay(root);
 const click=new window.Event('click',{bubbles:true,cancelable:true});
 link.dispatchEvent(click);
 assert.equal(click.defaultPrevented,true);
 assert.equal(audio.currentTime,2.1);
 assert.equal(plays,1);
 audio.currentTime=3.5;
 audio.dispatchEvent(new window.Event('timeupdate'));
 assert.equal(pauses,0);
 audio.currentTime=3.7;
 audio.dispatchEvent(new window.Event('timeupdate'));
 audio.dispatchEvent(new window.Event('timeupdate'));
 assert.equal(pauses,1);
 assert.doesNotMatch(replayLink('javascript:bad',2,3),/<a/);
});
test('Azure practice shows bounded acoustic observations separately from score feedback',async()=>{
 const h=harness(),a=await deliveryReport(h,{});
 const {AZURE_CONTENT_VERSION}=require('../speaking-fluency');
 a.fluencyPolicy=AZURE_CONTENT_VERSION;
 a.recording.hash='synthetic-azure-audio';
 const observation={kind:'acoustic-observation',start:2.1,end:3.7,observation:'A quieter <interval> between ideas.',
   phrase:'PRIVATE_PHRASE',impact:'PRIVATE_IMPACT',praat:{pauseSeconds:.42,pitchSpanSemitones:37,intensityDeltaDb:-2.5,privateMetric:10}};
 const evidence=[observation,{kind:'acoustic-observation',start:4,end:5,observation:'The pace picks up here.'},
   {...observation,start:-1,observation:'INVALID_START'},{...observation,end:2,observation:'INVALID_END'},{...observation,observation:' '}];
 Object.assign(a.result,{version:require('../speaking-pearson-content').SINGLE_REVIEW_VERSION,recordingHash:a.recording.hash,
   contentReview:{marks:[6]},deliveryComparisons:{azure:{status:'assessed',recordingHash:a.recording.hash,
     deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:5},fluency:{score:4,evidence}}}});
 assert.deepEqual(present(a).result.fluency.evidence,[
  {kind:'acoustic-observation',start:2.1,end:3.7,observation:observation.observation,praat:{pauseSeconds:.42,pitchSpanSemitones:null,intensityDeltaDb:-2.5}},
  evidence[1]
 ]);
 await h.click({speakingAttempt:a.id});
 const coaching=h.host.innerHTML.match(/<section[^>]*><h4>Recording observations<\/h4>[^]*?<\/section>/)?.[0];
 assert.match(coaching,/2\.10–3\.70s<\/a> A quieter &lt;interval&gt; between ideas\./);
 assert.match(coaching,/Low-volume interval 0\.42 s · Intensity -2\.5 dB relative to the recording/);
 assert.match(coaching,/4\.00–5\.00s<\/a> The pace picks up here\.<\/p>/);
 assert.doesNotMatch(coaching,/lost marks|deduction|Pitch variation/i);
 assert.doesNotMatch(h.host.innerHTML,/<h4>Oral fluency<\/h4><h5>Where you lost marks/);
 assert.doesNotMatch(h.host.innerHTML,/PRIVATE_|INVALID_/);
 assert.equal(h.host.innerHTML.split('A quieter').length,2);
 h.controller.reset();
});
test('Retry audio assessment reuses the saved attempt and recording without new capture or upload',async()=>{
 const h=harness(),a=await deliveryReport(h,{deliveryStatus:'Azure audio assessment temporarily unavailable'}),originalRecording=JSON.stringify(a.recording),recorders=h.recorders.length,request=h.env.fetch;
 const writes=h.requests.filter(r=>r.body).length;
 h.env.fetch=async(url,options={})=>{
  if(url.endsWith('/'+a.id+'/submit')){
   h.requests.push({url,body:options.body});
   a.result={...a.result,deliveryStatus:'Audio assessed',pronunciation:{score:4,maximum:5},fluency:{score:5,maximum:5}};
   return {ok:true,json:async()=>present(a)};
  }
  return request(url,options);
 };
 await h.click({speakingAction:'submit'});
 assert.equal(h.attempts.size,1);assert.equal(h.recorders.length,recorders);assert.equal(JSON.stringify(a.recording),originalRecording);assert.equal(a.result.total,6);
 assert.equal(h.requests.filter(r=>r.body).length,writes+1);assert.equal(h.requests.filter(r=>r.url.endsWith('/'+a.id+'/recording')&&r.body).length,0);
 assert.match(h.host.innerHTML,/speaking-metric pronunciation is-ready[^]*?<strong>4<\/strong>/);
 assert.match(h.host.innerHTML,/speaking-metric fluency is-ready[^]*?<strong>5<\/strong>/);
 assert.doesNotMatch(h.host.innerHTML,/Audio assessment unavailable|Not enough speech/);h.controller.reset();
});
test('Describe Image practice uses a matching clear file and retains the saved original as fallback',async()=>{
 const h=harness({includePredictions:true});await h.controller.open('di');await h.click({speakingQuestion:'di-pred-3000137'});
 const entry=require('../di-image-display').manifest.entries['di-pred-3000137'];assert(h.host.innerHTML.includes('src="'+entry.displayImageUrl+'"'));assert(h.host.innerHTML.includes('data-original-image="'+entry.originalImageUrl+'"'));
 assert.match(h.host.innerHTML,/Enlarge image/);assert.match(h.host.innerHTML,/Non-agricultural land/);assert.match(h.host.innerHTML,/speaking-image-dialog/);assert.equal(h.attempts.size,1);
 h.controller.reset();
});
test('Repeat Sentence practice waits for one beep, then records the complete 15-second response',async()=>{
 const h=harness({audioCue:true});await h.controller.open('rs');await h.click({speakingQuestion:'rs-1'});h.tick(5000);await flush();
 assert.equal(h.cueAudio.tones.length,0);assert.equal(h.recorders.length,0);
 const ended=h.audio[0].onended;ended();ended();assert.equal(h.cueAudio.tones.length,1);assert.equal(h.recorders.length,0);assert.equal(h.nodes.get('speaking-phase').textContent,'Get ready');
 h.tick(299);assert.equal(h.recorders.length,0);h.tick(1);assert.equal(h.recorders.length,1);
 assert(h.recorders[0].startedAt>=h.cueAudio.tones[0].stoppedAt*1000);h.tick(14999);assert.equal(h.recorders[0].state,'recording');h.tick(1);assert.equal(h.recorders[0].state,'inactive');await flush();
});
test('leaving practice during the beep prevents a late microphone start',async()=>{
 const h=harness({audioCue:true});await h.controller.open('rs');await h.click({speakingQuestion:'rs-1'});h.tick(5000);await flush();h.audio[0].onended();
 h.controller.leave();h.tick(1000);assert.equal(h.recorders.length,0);assert.equal(h.requests.filter(r=>r.url.endsWith('/recording')).length,0);
});

for(const type of ['rl','sgd','rts'])test(`${type}: only Azure scores are shown and opening a report never requests a reassessment`,async()=>{
 const h=harness(),version=require('../speaking-delivery').VERSION;h.env.deliveryVersions={[type]:version};
 await h.controller.open(type);await h.click({speakingQuestion:bank.questions.find(q=>q.type===type).id});
 const a=[...h.attempts.values()][0];a.status='submitted';a.transcript='A saved response.';a.result={total:6,maximum:6,overview:'Content assessed.',strengths:[],improvements:[],scoringMode:'ai',deliveryVersion:version,deliveryProvider:'azure-speech-pronunciation',pronunciation:{score:3,maximum:5},fluency:{score:4,maximum:5},deliveryComparisons:{gpt:{status:'assessed',pronunciation:{score:5},fluency:{score:5}}}};
 const before=h.requests.filter(r=>r.body).length;await h.click({speakingAttempt:a.id});assert.match(h.host.innerHTML,/Pronunciation/);assert.match(h.host.innerHTML,/Oral fluency/);assert.doesNotMatch(h.host.innerHTML,/Whole-audio review|Compare audio scorers|Scores from both providers/);assert.equal(h.requests.filter(r=>r.body).length,before);
});

test('a saved Azure comparison supplies the report while older GPT snapshots stay hidden',async()=>{
 const h=harness();await h.controller.open('rts');await h.click({speakingQuestion:bank.questions.find(q=>q.type==='rts').id});const a=[...h.attempts.values()][0];a.status='submitted';a.transcript='A saved response.';
 a.result={total:6,maximum:6,overview:'Saved content.',strengths:[],improvements:[],scoringMode:'ai',deliveryVersion:'old-gpt',pronunciation:{score:1,maximum:5},fluency:{score:1,maximum:5},deliveryComparisons:{gpt:{status:'assessed',pronunciation:{score:1},fluency:{score:1}},azure:{status:'assessed',deliveryProvider:'azure-speech-pronunciation',deliveryVersion:'test-delivery',pronunciation:{score:5,maximum:5},fluency:{score:4,maximum:5}}}};
 const before=h.requests.filter(r=>r.body).length;await h.click({speakingAttempt:a.id});assert.doesNotMatch(h.host.innerHTML,/Whole-audio review|Scores from both providers/);assert.equal(h.requests.filter(r=>r.body).length,before);assert.equal(a.result.pronunciation.score,1,'The original stored result stays intact.');
});

test('Leaving a result cancels pending comparison polling',async()=>{
  const h=harness();await h.controller.open('rl');await h.click({speakingQuestion:'rl-1'});
  const a=[...h.attempts.values()][0];a.status='submitted';a.transcript='A saved response.';
  a.result={total:6,maximum:6,overview:'Saved.',strengths:[],improvements:[],deliveryComparisons:{gpt:{status:'assessed',pronunciation:{score:5},fluency:{score:5}},azure:{status:'pending'}}};
  await h.click({speakingAttempt:a.id});h.controller.leave();const requests=h.requests.length;
  h.tick(3000);await flush();assert.equal(h.requests.length,requests);
});

test('Describe Image renders quoted Keep/Change/Try coaching safely and refreshes saved feedback without recording again',async()=>{
 const h=harness();await h.controller.open('di');await h.click({speakingQuestion:'di-1'});await h.click({speakingAction:'skip'});await h.click({speakingAction:'finish'});await flush();
 const a=[...h.attempts.values()][0],quote='<img src=x onerror=alert(1)> shows the main contrast.';
 a.transcript=quote;a.result={...a.result,scoringMode:'ai',strengths:['Duplicate generic advice'],improvements:['Duplicate generic advice'],coaching:{version:require('../speaking-practice-image-feedback').VERSION,priority:'relationship',strength:{quote,why:'The contrast is relevant.'},changes:[{quote,rewrite:'Heating uses more electricity than cooling.',why:'Connect the two categories directly.'}],revisedResponse:'Heating uses more electricity than cooling.',tip:'Connect the main categories.',nextTry:'Record one sentence comparing the two largest categories.'}};
 await h.click({speakingAttempt:a.id});
 assert.match(h.host.innerHTML,/Keep · Change · Try/);assert.match(h.host.innerHTML,/Try next/);assert.match(h.host.innerHTML,/Your improved response/);
 assert.match(h.host.innerHTML,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(h.host.innerHTML,/<img src=x/);assert.doesNotMatch(h.host.innerHTML,/Duplicate generic advice/);
 const uploads=h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length,recorders=h.recorders.length;
 await h.click({speakingAction:'refresh-di-feedback'});
 assert.deepEqual(JSON.parse(h.requests.filter(r=>r.url.endsWith('/submit')).at(-1).body),{background:true,refreshDescribeFeedback:true});
 assert.equal(h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length,uploads);assert.equal(h.recorders.length,recorders);
 assert.match(h.host.innerHTML,/Image coaching could not be completed/);
});

async function selectReadAloud(h,id){
  await h.click({speakingQuestion:id});
  assert.doesNotMatch(h.host.innerHTML,/data-ra-start|Listen as often/);

}

test('Read Aloud starts timed preparation directly and reserves the model for review',async()=>{
  const h=harness();await h.controller.open('ra');assert.equal((h.nodes.get('speaking-library-list').innerHTML.match(/data-speaking-question=/g)||[]).length,readAloudCount);
  await selectReadAloud(h,'ra-1');
  assert.equal(h.nodes.get('speaking-phase').textContent,'Preparation');
  assert.equal(h.nodes.get('speaking-skip').hidden,false);
  assert.equal(h.nodes.get('speaking-record').hidden,true);
  assert.equal(h.nodes.get('speaking-assess-retry').hidden,true);
  assert.equal(h.nodes.get('speaking-upload-retry').hidden,true);
  assert.equal(h.nodes.get('speaking-finish').hidden,true);
  assert.doesNotMatch(h.host.innerHTML,/Stop recording|Confirm what you said|Audio file under 3 MB|Save transcript/);
  assert.match(h.host.innerHTML,/Question list/);
  await h.click({speakingAction:'skip'});assert.equal(h.recorders[0].state,'recording');
  assert.doesNotMatch(h.host.innerHTML,/data-ra-preview|speaking-reference-model/);
  assert.equal(h.nodes.get('speaking-skip').hidden,true);
  h.tick(40001);await flush();
  assert.equal(h.recorders[0].state,'inactive');assert.equal([...h.attempts.values()][0].status,'submitted');
  assert.match(h.host.innerHTML,/Your result/);assert.match(h.host.innerHTML,/Band 9 sample answer/);assert.match(h.host.innerHTML,/Question list/);
  assert.equal(h.nodes.get('speaking-reference-model').hidden,false);
  assert.equal((h.host.innerHTML.match(/id="speaking-pronunciation-status"/g)||[]).length,1);
});

test('Submit response ends recording early, saves the audio and starts scoring immediately',async()=>{
  const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
  assert.equal(h.recorders[0].state,'recording');assert.equal(h.nodes.get('speaking-finish').hidden,false);
  h.tick(12000);await h.click({speakingAction:'finish'});await flush();
  assert.equal(h.recorders[0].state,'inactive');assert.equal([...h.attempts.values()][0].status,'submitted');
  assert(h.requests.some(r=>r.url.endsWith('/recording')&&r.body));assert(h.requests.some(r=>r.url.endsWith('/submit')));
  assert.match(h.host.innerHTML,/Your result/);
});

test('Preparation expiry opens the microphone automatically without a second click',async()=>{
  const h=harness();await h.controller.open('di');await h.click({speakingQuestion:'di-1'});
  assert.equal(h.recorders.length,0);assert.equal(h.nodes.get('speaking-phase').textContent,'Preparation');
  h.tick(25001);assert.equal(h.recorders[0].state,'recording');assert.equal(h.nodes.get('speaking-phase').textContent,'● Recording');
});

test('Repeat Sentence hides the transcript prompt, plays once automatically, then records and submits automatically',async()=>{
  const h=harness();h.env.recognizedTranscript=bank.questions.find(q=>q.id==='rs-1').text.replace('remain ','');
  await h.controller.open('rs');await h.click({speakingQuestion:'rs-1'});h.tick(5000);await flush();
  assert.doesNotMatch(h.host.innerHTML,/university library will remain/);
  assert.equal(h.audio.length,1);assert.equal(h.nodes.get('speaking-phase').textContent,'Listening');assert.equal(h.recorders.length,0);
  h.audio[0].onended();assert.equal(h.recorders[0].state,'recording');
  h.tick(15001);await flush();
  const a=[...h.attempts.values()][0];assert.equal(a.status,'submitted');assert.match(h.host.innerHTML,/Content checked/);
  assert(h.requests.some(r=>r.url.endsWith('/submit')));
  assert.match(h.host.innerHTML,/data-repeat-review/);
  assert.match(h.host.innerHTML,/<mark class="speaking-repeat-mark"><button[^>]*data-word="remain"[^>]*>remain<\/button><\/mark>/);
  assert.equal((h.host.innerHTML.match(/data-word="remain"/g)||[]).length,1);
  assert.match(h.host.innerHTML,/<h4>Words you missed<\/h4><p>remain<\/p>/);
  assert.match(h.host.innerHTML,/<audio controls preload="none" aria-label="Hear original sentence"/);
  assert.doesNotMatch(h.host.innerHTML,/<audio[^>]*autoplay/);
  assert(h.host.innerHTML.indexOf('speaking-repeat-mark')<h.host.innerHTML.indexOf('speaking-score-summary'));
  assert(h.host.innerHTML.indexOf('Words you missed')>h.host.innerHTML.indexOf('speaking-feedback-heading'));
  assert(h.host.innerHTML.includes(h.env.recognizedTranscript));
  assert.doesNotMatch(h.host.innerHTML,/View full word-by-word comparison|Sample response/);
});

test('Audio-prompt tasks show Skip preparation only after the prompt has finished',async()=>{
  const h=harness();await h.controller.open('rl');await h.click({speakingQuestion:'rl-1'});
  assert.equal(h.nodes.get('speaking-skip').hidden,true);h.audio[0].onended();assert.equal(h.nodes.get('speaking-phase').textContent,'Audio starts in');h.tick(5000);await flush();h.audio[0].onended();
  assert.equal(h.nodes.get('speaking-phase').textContent,'Preparation');assert.equal(h.nodes.get('speaking-skip').hidden,false);
  await h.click({speakingAction:'skip'});assert.equal(h.recorders[0].state,'recording');
});

test('Leaving during recording saves the captured response rather than exposing manual practice controls',async()=>{
  const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');const id=[...h.attempts.keys()][0];
  await h.click({speakingAction:'skip'});h.controller.leave();await flush();
  assert.equal(h.recorders[0].state,'inactive');assert(h.attempts.get(id).recording);
});

test('A denied microphone exposes only a technical retry path, not transcript or upload fallbacks',async()=>{
  const h=harness();h.env.navigator.mediaDevices.getUserMedia=async()=>{throw Object.assign(Error('denied'),{name:'NotAllowedError'});};
  await h.controller.open('di');await h.click({speakingQuestion:'di-1'});
  assert.match(h.nodes.get('speaking-notice').textContent,/not allowed/);assert.equal(h.nodes.get('speaking-record').hidden,false);
  assert.doesNotMatch(h.host.innerHTML,/textarea|type="file"|Confirm what you said/);
});

test('Failed recording uploads keep the captured response and offer only retry saving',async()=>{
  const h=harness();h.env.rejectUpload=true;await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
  h.tick(40001);await flush();
  assert.equal(h.nodes.get('speaking-upload-retry').hidden,false);
  assert(!h.requests.some(r=>r.url.endsWith('/submit')));
  h.env.rejectUpload=false;await h.click({speakingAction:'upload-retry'});await flush();
  assert.equal([...h.attempts.values()][0].status,'submitted');
});

test('A hidden tab interrupts preparation and requires a technical restart instead of continuing the countdown',async()=>{
  const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');
  h.doc.hidden=true;h.events.visibilitychange();h.tick(40000);
  assert.equal(h.recorders.length,0);assert.equal(h.nodes.get('speaking-record').hidden,false);assert.match(h.nodes.get('speaking-notice').textContent,/interrupted/);
});

test('Countdown labels round up consistently at minute boundaries',()=>{assert.equal(time(59.9),'1:00');assert.equal(time(120),'2:00');assert.equal(time(-1),'0:00');});

test('Question navigation is available during preparation and after submission',async()=>{
  const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');
  assert.match(h.host.innerHTML,new RegExp('Question 1 of '+readAloudCount+'\\b'));assert.match(h.host.innerHTML,/>Next<\/button>/);
  await h.click({speakingAction:'skip'});h.tick(40001);await flush();
  assert.match(h.host.innerHTML,new RegExp('Question 1 of '+readAloudCount+'\\b'));assert.match(h.host.innerHTML,/>Next<\/button>/);
});

test('Recorder retries a supported MP4 format when the advertised WebM encoder fails',async()=>{
 const h=harness(),Base=h.env.MediaRecorder,formats=[];
 h.env.MediaRecorder=class extends Base {static isTypeSupported(){return true;}constructor(stream,options){formats.push(options?.mimeType);if(options?.mimeType?.startsWith('audio/webm'))throw Error('Encoder unavailable');super(stream,options);}};
 await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
 assert.equal(h.recorders[0].mimeType,'audio/mp4');assert.equal(h.recorders[0].state,'recording');assert.deepEqual(formats,['audio/webm;codecs=opus','audio/mp4']);
 h.tick(40001);await flush();
 const upload=h.requests.find(r=>r.url.endsWith('/recording')&&r.body);assert.equal(upload.body.type,'audio/mp4');assert.equal([...h.attempts.values()][0].status,'submitted');
});

test('A recorder start failure becomes a retryable technical error instead of exposing alternate answer entry',async()=>{
 const h=harness(),Base=h.env.MediaRecorder;
 h.env.MediaRecorder=class extends Base {start(){throw Error('Cannot start encoder');}};
 await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
 assert.equal(h.nodes.get('speaking-record').hidden,false);assert.match(h.nodes.get('speaking-notice').textContent,/could not start recording/);assert(h.stops()>0);
 assert.doesNotMatch(h.host.innerHTML,/textarea|type="file"/);
});

test('An unanswered microphone permission prompt times out and a late grant cannot hijack a restarted attempt',async()=>{
 const h=harness();let resolve,oldStops=0;
 h.env.navigator.mediaDevices.getUserMedia=()=>new Promise(r=>resolve=r);
 await h.controller.open('ra');const pending=selectReadAloud(h,'ra-1');await flush();
 h.tick(21000);assert.equal(h.nodes.get('speaking-record').hidden,false);assert.match(h.nodes.get('speaking-notice').textContent,/still waiting/);
 h.env.navigator.mediaDevices.getUserMedia=async()=>({getTracks:()=>[{stop(){}}],getAudioTracks:()=>[]});
 await h.click({speakingAction:'record'});await h.click({speakingAction:'skip'});
 resolve({getTracks:()=>[{stop(){oldStops++;}}],getAudioTracks:()=>[]});await pending;
 assert.equal(oldStops,1);assert.equal(h.recorders[0].state,'recording');
});

test('A mobile autoplay denial keeps the microphone ready and exposes one Play prompt recovery action',async()=>{
 const h=harness(),Base=h.env.Audio;let grants=0;const acquire=h.env.navigator.mediaDevices.getUserMedia;
 h.env.navigator.mediaDevices.getUserMedia=()=>{grants++;return acquire();};
 h.env.Audio=class extends Base {async play(){if(h.audio.length===1)throw Object.assign(Error('Gesture required'),{name:'NotAllowedError'});return super.play();}};
 await h.controller.open('rs');await h.click({speakingQuestion:'rs-1'});h.tick(5000);await flush();
 assert.match(h.nodes.get('speaking-notice').textContent,/blocked automatic prompt audio/);assert.equal(h.nodes.get('speaking-record').hidden,false);assert.equal(h.nodes.get('speaking-record').textContent,'Play prompt');
 await h.click({speakingAction:'record'});h.tick(5000);await flush();assert.equal(grants,1);h.audio[1].onended();assert.equal(h.recorders[0].state,'recording');
 h.tick(15001);await flush();assert.equal([...h.attempts.values()][0].status,'submitted');
});

test('A completed timed recording is transcribed and assessed without showing an editable transcript first',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
 assert.doesNotMatch(h.host.innerHTML,/speaking-transcript|Confirm what you said/);
 h.tick(40001);await flush();
 assert(h.requests.some(r=>r.url.endsWith('/submit')));assert.equal([...h.attempts.values()][0].status,'submitted');
 assert.match(h.host.innerHTML,/Transcript/);
});

test('Assessment failure preserves the saved recording and offers Retry assessment',async()=>{
 const h=harness();h.env.rejectTranscription=true;await h.controller.open('rs');await h.click({speakingQuestion:'rs-1'});h.tick(5000);await flush();h.audio[0].onended();
 h.tick(15001);await flush();
 const a=[...h.attempts.values()][0];assert(a.recording);assert.equal(a.status,'draft');assert.equal(h.nodes.get('speaking-assess-retry').hidden,false);
 assert.match(h.host.innerHTML,/recording is saved/i);
 assert.doesNotMatch(h.host.innerHTML,/Words you missed|data-repeat-review/);
 h.env.rejectTranscription=false;await h.click({speakingAction:'submit'});await flush();assert.equal(a.status,'submitted');assert.match(h.host.innerHTML,/Your result/);
});


test('Image filters and search intersect without starting an attempt or requesting audio',async()=>{
  const h=harness();await h.controller.open('di');
  assert.match(h.host.innerHTML,/Line graph/);assert.match(h.host.innerHTML,/Random image \/ photograph/);
  await h.host.onchange({target:{id:'speaking-image-category',value:'line'}});
  assert.match(h.nodes.get('speaking-library-list').innerHTML,/di-3/);
  assert.doesNotMatch(h.nodes.get('speaking-library-list').innerHTML,/di-1/);
  assert.equal(h.nodes.get('library-count').textContent,'1 questions');
  h.host.oninput({target:{id:'speaking-search',value:'budget'}});
  assert.match(h.nodes.get('speaking-library-list').innerHTML,/No questions match/);
  await h.click({speakingAction:'clear-filters'});
  assert.equal(h.nodes.get('library-count').textContent,'6 questions');
  assert.equal(h.attempts.size,0);assert.equal(h.recorders.length,0);
});

test('Question filters survive task changes and are cleared when the account changes',async()=>{
  const h=harness();await h.controller.open('di');
  await h.host.onchange({target:{id:'speaking-image-category',value:'pie'}});
  await h.controller.open('rts');assert.doesNotMatch(h.host.innerHTML,/id="speaking-image-category"/);
  await h.controller.open('di');assert.equal(h.nodes.get('library-count').textContent,'1 questions');
  h.user('bob');await h.controller.open('di');assert.equal(h.nodes.get('library-count').textContent,'6 questions');
});

test('The SWT-style scrolling list includes the entire catalogue and search filters it',async()=>{
  const h=harness(),fetch=h.env.fetch;
  h.env.fetch=async(url,options)=>{if(url.endsWith('/catalog'))return {ok:true,json:async()=>({types:bank.types,questions:Array.from({length:45},(_,i)=>({id:'di-page-'+(i+1),type:'di',title:'Image '+(i+1),imageCategory:'line'}))})};return fetch(url,options);};
  await h.controller.open('di');
  assert.equal((h.nodes.get('speaking-library-list').innerHTML.match(/data-speaking-question=/g)||[]).length,45);
  assert.match(h.nodes.get('speaking-library-list').innerHTML,/di-page-45/);
  assert.equal((h.nodes.get('speaking-library-list').innerHTML.match(/data-speaking-question=/g)||[]).length,45);
  h.host.oninput({target:{id:'speaking-search',value:'di-page-1'}});
  assert.match(h.nodes.get('speaking-library-list').innerHTML,/di-page-1"/);
  assert.equal(h.nodes.get('library-count').textContent,'11 questions');
});

test('Filtered result navigation stays within the selected image category',async()=>{
  const h=harness();await h.controller.open('di');
  await h.host.onchange({target:{id:'speaking-image-category',value:'line'}});
  await h.click({speakingQuestion:'di-3'});
  const next={dataset:{speakingMove:'1'},disabled:false},back={dataset:{speakingMove:'-1'},disabled:false};
  h.host.querySelectorAll=selector=>selector.includes('[data-speaking-move]')&&h.host.innerHTML.includes('data-speaking-move')?[next,back]:[];
  await h.click({speakingAction:'skip'});h.tick(41000);await flush();
  assert.equal(next.disabled,true);assert.equal(back.disabled,true);
  assert.match(h.host.innerHTML,/Question 1 of 1/);
  await h.click({speakingMove:'1'});assert.equal(h.attempts.size,1);
  await h.click({speakingAction:'list'});assert.equal(h.nodes.get('library-count').textContent,'1 questions');
});

test('Unknown visual kinds are never guessed to be photographs; aliases and source IDs are searchable',()=>{
  const {imageCategory,filterQuestions}=require('../public/speaking-practice');
  assert.equal(imageCategory({type:'di',visual:{kind:'new-format'}}),'unclassified');
  assert.equal(imageCategory({type:'di',imageCategory:'constructor'}),'unclassified');
  assert.equal(imageCategory({type:'di',imageCategory:'random image'}),'photo');
  assert.equal(imageCategory({type:'di',imageCategory:'pie chart'}),'pie');
  const rows=[{id:'di-import-1',type:'di',imageCategory:'process-chart',predictionSource:{sourceId:'321'}},{id:'ra-1',type:'ra',title:'321'}];
  assert.deepEqual(filterQuestions(rows,'di',{search:'321',category:'process'}),[rows[0]]);
});

 test('Supplied weekly DI items intersect with chart filters and search and clear correctly',async()=>{
 const h=harness({includePredictions:true});await h.controller.open('di');
 await h.host.onchange({target:{id:'speaking-prediction',value:'weekly'}});
 assert.equal(h.nodes.get('library-count').textContent,'58 questions');
 await h.host.onchange({target:{id:'speaking-image-category',value:'photo'}});
 assert.equal(h.nodes.get('library-count').textContent,'4 questions');
 h.host.oninput({target:{id:'speaking-search',value:'3000125'}});
 assert.equal(h.nodes.get('library-count').textContent,'1 questions');
 assert.match(h.nodes.get('speaking-library-list').innerHTML,/Weekly Prediction/);
 await h.click({speakingAction:'clear-filters'});
 assert.equal(h.nodes.get('library-count').textContent,bank.questions.filter(q=>q.type==='di').length+' questions');
 assert.equal(h.attempts.size,0);
 });
test('Skipping preparation opens the next question without submitting an empty attempt',async()=>{
 const h=harness();await h.controller.open('di');await h.click({speakingQuestion:'di-1'});
 await h.click({speakingMove:'1'});h.tick(1000);await flush();
 assert.match(h.host.innerHTML,/Question 2 of/);assert.equal(h.recorders.length,0);
 assert(!h.requests.some(r=>r.url.endsWith('/submit')||r.url.endsWith('/recording')));
 await h.click({speakingMove:'-1'});assert.match(h.host.innerHTML,/Question 1 of/);
});

test('Next during recording saves the audio and stops the old timer',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
 await h.click({speakingMove:'1'});await flush();
 assert.equal(h.recorders[0].state,'inactive');assert.match(h.host.innerHTML,/Question 2 of/);
 assert(h.requests.some(r=>r.url.endsWith('/recording')&&r.body));
 const saved=[...h.attempts.values()][0];assert(saved.recording);assert.equal(saved.status,'submitted');
 const submissions=h.requests.filter(r=>r.url.endsWith('/submit')).length;
 await h.click({speakingMove:'-1'});assert.match(h.host.innerHTML,/Question 1 of/);
 assert.equal(h.requests.filter(r=>r.url.endsWith('/submit')).length,submissions);
 assert.equal(h.nodes.get('speaking-phase').textContent,'Preparation');
 await h.click({speakingFeedback:saved.id,speakingFeedbackQuestion:saved.questionId});
 assert.match(h.nodes.get('speaking-playback').innerHTML,/Load saved recording/);
 await h.click({speakingAction:'load-recording'});
 assert.match(h.nodes.get('speaking-playback').innerHTML,/audio controls/);
});

test('A stopped recording is playable before the upload finishes',async()=>{
 const h=harness(),fetch=h.env.fetch;
 let finishUpload;
 const uploadGate=new Promise(resolve=>{finishUpload=resolve;});
 h.env.fetch=async(url,options)=>{
  if(url.endsWith('/recording')&&options?.body)await uploadGate;
  return fetch(url,options);
 };
 await h.controller.open('di');
 await h.click({speakingQuestion:'di-1'});
 await h.click({speakingAction:'skip'});
 await h.click({speakingAction:'finish'});
 assert.equal(h.nodes.get('speaking-capture-replay').hidden,false);
 assert.match(h.nodes.get('speaking-playback').innerHTML,/audio controls src="blob:recording-/);
 assert.equal([...h.attempts.values()][0].recording,undefined);
 finishUpload();
 await flush();
 assert.ok([...h.attempts.values()][0].recording);
 h.controller.reset();
});

test('Respond now stops the situation audio and starts exactly one recording',async()=>{
 const h=harness();await h.controller.open('rts');await h.click({speakingQuestion:'rts-1'});h.tick(5000);await flush();
 assert.equal(h.nodes.get('speaking-respond').hidden,false);const ended=h.audio[0].onended;
 await h.click({speakingAction:'respond'});assert.equal(h.audio[0].paused,true);
 assert.equal(h.nodes.get('speaking-phase').textContent,'● Recording');assert.equal(h.nodes.get('speaking-respond').hidden,true);
 ended();h.tick(1000);assert.equal(h.recorders.length,1);
 await h.click({speakingAction:'finish'});await flush();assert.equal([...h.attempts.values()][0].status,'submitted');
});

test('Skipping a listening question ignores late audio completion',async()=>{
 const h=harness();await h.controller.open('rts');await h.click({speakingQuestion:'rts-1'});h.tick(5000);await flush();const ended=h.audio[0].onended;
 await h.click({speakingMove:'1'});ended();assert.equal(h.audio[0].paused,true);
 const nextPosition = bank.questions.filter(q => q.type === 'rts').findIndex(q => q.id === 'rts-2') + 1;
 assert(h.host.innerHTML.includes('Question '+nextPosition+' of'));assert.equal(h.nodes.get('speaking-phase').textContent,'Audio starts in');h.tick(5000);await flush();assert.equal(h.nodes.get('speaking-phase').textContent,'Listening');assert.equal(h.recorders.length,0);
});

test('Question list remains accessible on the last unattempted question',async()=>{
 const h=harness();await h.controller.open('di');await h.click({speakingQuestion:'di-5'});
 await h.click({speakingAction:'list'});assert.match(h.host.innerHTML,/practice-question-library/);assert.equal(h.recorders.length,0);
});


test('Content retry reports continued fallback and successful recovery without another upload',async()=>{
  const h=harness();h.env.contentFallback=true;
  await h.controller.open('di');await h.click({speakingQuestion:'di-1'});
  await h.click({speakingAction:'skip'});h.tick(40001);await flush();
  assert.match(h.host.innerHTML,/Retry content review/);
  const uploads=h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length;
  await h.click({speakingAction:'submit'});
  assert.match(h.host.innerHTML,/still unavailable/);
  h.env.contentFallback=false;await h.click({speakingAction:'submit'});
  assert.match(h.host.innerHTML,/Content review completed/);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length,uploads);
  assert.match(h.host.innerHTML,/Improve everyday pronunciation and fluency/);
});

test('Saved local full marks display pending content while preserving audio coaching', async () => {
  const h=harness();h.env.contentFallback=true;
  const request=h.env.fetch;
  h.env.fetch=async(...args)=>{
    const response=await request(...args),json=response.json;
    response.json=async()=>{
      const data=await json();
      if(data.result){
        data.result={...data.result,total:6,maximum:6,scoringMode:'local',overview:'Fully covered.',
          strengths:['Every point covered.'],coverage:[{point:'Sales rose.',status:'covered',evidence:'Sales fell.',feedback:'Fully covered.'}],
          pronunciation:{score:4,maximum:5,descriptor:'Clear delivery',coaching:'Stress the key topic words.'},
          fluency:{score:4,maximum:5,descriptor:'Steady delivery',coaching:'Pause between related ideas.'}};
      }
      return data;
    };
    return response;
  };
  await h.controller.open('di');await h.click({speakingQuestion:'di-1'});
  await h.click({speakingAction:'skip'});h.tick(40001);await flush();
  assert.match(h.host.innerHTML,/speaking-metric content is-pending/);
  assert.match(h.host.innerHTML,/Content review pending/);
  assert.match(h.host.innerHTML,/Stress the key topic words/);
  assert.match(h.host.innerHTML,/Pause between related ideas/);
  assert.doesNotMatch(h.host.innerHTML,/Fully covered|Every point covered|Content strengths/);
});


test('Next stays on the captured response when upload fails and retry preserves the recording',async()=>{
 const h=harness();h.env.rejectUpload=true;await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
 await h.click({speakingMove:'1'});await flush();assert.match(h.host.innerHTML,/Question 1 of/);
 assert.equal(h.nodes.get('speaking-upload-retry').hidden,false);assert.equal(h.requests.filter(r=>r.url.endsWith('/submit')).length,0);
 h.env.rejectUpload=false;await h.click({speakingAction:'upload-retry'});await flush();await h.click({speakingMove:'1'});
 assert.match(h.host.innerHTML,/Question 2 of/);assert([...h.attempts.values()][0].recording);
});

test('Resume opens a saved draft for playback without submitting it',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');
 const a=[...h.attempts.values()][0];a.recording={mime:'audio/webm',data:Buffer.alloc(300).toString('base64')};
 await h.click({speakingAttempt:a.id});assert.equal(h.requests.filter(r=>r.url.endsWith('/submit')).length,0);
 assert.equal(h.recorders.length,0);assert.match(h.nodes.get('speaking-playback').innerHTML,/audio controls/);
 assert.equal(h.nodes.get('speaking-assess-retry').textContent,'Submit saved recording');
});

test('A background assessment cannot delay Next or replace the next question',async()=>{
 const h=harness(),request=h.env.fetch;let finish;
 h.env.fetch=async(url,options={})=>{
  if(url.endsWith('/submit')){h.requests.push({url,body:options.body});return new Promise(resolve=>{finish=()=>resolve({ok:true,json:async()=>({ ...present([...h.attempts.values()][0]),assessment:{status:'pending'} })});});}
  return request(url,options);
 };
 await h.controller.open('ra');await selectReadAloud(h,'ra-1');await h.click({speakingAction:'skip'});
 await Promise.all([h.click({speakingMove:'1'}),h.click({speakingMove:'1'})]);await flush();
 assert.match(h.host.innerHTML,/Question 2 of/);assert.equal(h.attempts.size,2);assert.equal(h.requests.filter(r=>r.url.endsWith('/submit')).length,1);
 finish();await flush();assert.match(h.host.innerHTML,/Question 2 of/);h.controller.reset();
});

test('NAV-08: Adjacent Speaking moves reuse one account-scoped history index',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');
 const reads=()=>h.requests.filter(r=>r.url==='/api/speaking/attempts'&&!r.body).length,before=reads();
 await h.click({speakingMove:'1'});await h.click({speakingMove:'1'});assert.equal(reads(),before);
 const count=h.attempts.size;await h.click({speakingMove:'-1'});assert.equal(h.attempts.size,count);assert.match(h.host.innerHTML,new RegExp('Question 2 of '+readAloudCount+'\\b'));assert.match(h.host.innerHTML,/<h2>#2 · Learning through retrieval<\/h2>/);
 h.controller.reset();
});
test('NAV-09: Opening a copied Speaking question link never creates an attempt or opens the microphone',async()=>{
 const h=harness();await h.controller.open('ra','ra-1',{navigation:true});
 assert.equal(h.attempts.size,0);assert.equal(h.recorders.length,0);assert.match(h.host.innerHTML,/Start question/);
 assert(!h.requests.some(r=>r.body));h.controller.reset();
});


test('Untimed practice offers an optional sample, waits for Start recording and submits the same attempt at the configured recording limit',async()=>{
 const h=harness();await h.controller.open('ra');assert.match(h.host.innerHTML,/role="switch" aria-checked="true" data-speaking-mode="untimed">Timed/);
 await h.click({speakingMode:'untimed'});assert.match(h.host.innerHTML,/role="switch" aria-checked="false" data-speaking-mode="timed">Timed/);await selectReadAloud(h,'ra-1');
 assert.equal([...h.attempts.values()][0].practiceMode,'untimed');assert.equal(h.nodes.get('speaking-clock').textContent,'Untimed');
 assert.match(h.host.innerHTML,/data-ra-preview="ra-1"/);assert.equal(h.audio.length,0);
 h.tick(120000);assert.equal(h.recorders.length,0);
 assert.equal(h.nodes.get('speaking-phase').textContent,'Ready when you are');await h.click({speakingAction:'ready-record'});assert.equal(h.recorders[0].state,'recording');
 h.tick(39999);assert.equal(h.recorders[0].state,'recording');assert(!h.requests.some(r=>r.url.endsWith('/recording')&&r.body));
 h.tick(1);await h.click({speakingAction:'finish'});await flush();assert.equal([...h.attempts.values()][0].status,'submitted');assert.match(h.host.innerHTML,/Untimed practice/);
 assert.equal(h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length,1);assert.equal(h.attempts.size,1);h.controller.reset();
});
test('Untimed RTS loads its saved situation audio and replay never starts a recorder',async()=>{
 const h=harness();await h.controller.open('rts');await h.click({speakingMode:'untimed'});await h.click({speakingQuestion:'rts-original-20261024-01'});
 const a=[...h.attempts.values()][0];assert.equal(h.audio.length,0);await h.click({speakingAction:'record'});assert.equal(h.audio[0].url,present(a).question.audioUrl);assert.match(h.audio[0].url,/prompt=rts-original-20261024-01-prompt-20261104-2/);assert.equal(h.audio.length,1);assert.equal(h.audio[0].paused,false);assert.equal(h.recorders.length,0);
 h.audio[0].onended();h.tick(120000);assert.equal(h.nodes.get('speaking-ready-start').hidden,false);assert.equal(h.recorders.length,0);
 await h.click({speakingAction:'replay-prompt'});assert.equal(h.audio.length,2);assert.equal(h.requests.filter(r=>r.url.endsWith('/prompt')).length,0);h.audio[1].onended();assert.equal(h.recorders.length,0);
 await h.click({speakingAction:'ready-record'});assert.equal(h.recorders.length,1);h.controller.reset();await flush();
});
test('Timed fixed-audio RTS waits for prompt playback then gives the full preparation countdown',async()=>{
 const h=harness();await h.controller.open('rts');await h.click({speakingQuestion:'rts-original-20261024-02'});h.tick(60000);assert.equal(h.nodes.get('speaking-phase').textContent,'Listening');assert.equal(h.recorders.length,0);
 h.audio[0].onended();assert.equal(h.nodes.get('speaking-clock').textContent,'0:10');h.tick(9999);assert.equal(h.recorders.length,0);h.tick(2);assert.equal(h.recorders.length,1);assert.equal(h.nodes.get('speaking-clock').textContent,'0:40');h.controller.reset();await flush();
});
test('Mode-specific navigation does not resume a timed attempt as untimed, and preference is account scoped',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-2');const timed=[...h.attempts.values()][0];await h.click({speakingAction:'list'});
 await h.click({speakingMode:'untimed'});await selectReadAloud(h,'ra-1');await h.click({speakingMove:'1'});
 const attempts=[...h.attempts.values()];assert.equal(attempts.length,3);assert.equal(attempts.at(-1).questionId,'ra-2');assert.equal(attempts.at(-1).practiceMode,'untimed');assert.equal(timed.practiceMode,'timed');
 h.controller.reset();h.user('bob');await h.controller.open('ra');await selectReadAloud(h,'ra-1');assert.equal([...h.attempts.values()].at(-1).practiceMode,'timed');h.controller.reset();
});
test('A failed RTS prompt keeps recording stopped and exposes a retry action',async()=>{
 const h=harness();h.env.Audio=class{constructor(){h.audio.push(this);}async play(){throw Error('Recording unavailable');}pause(){}};
 await h.controller.open('rts');await h.click({speakingQuestion:'rts-original-20261024-03'});h.tick(5000);await flush();assert.equal(h.recorders.length,0);assert.equal(h.nodes.get('speaking-record').hidden,false);assert.match(h.nodes.get('speaking-notice').textContent,/prompt.*retry/i);h.controller.reset();
});

test('Speaking direct saved response retains feedback with navigation disabled until a list selection exists',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');
 const a=[...h.attempts.values()][0];
 Object.assign(a,{status:'submitted',transcript:'Exact synthetic answer.'});
 h.controller.reset();
 const writes=h.requests.filter(r=>r.body).length;
 for(const context of [undefined,{type:'di',queue:['ra-1','ra-2']},{type:'ra',queue:[]}]){
  await h.controller.open('ra',a.questionId,{attemptId:a.id,navigation:true,feedback:true,context});
  await h.click({speakingMove:'1'});
  assert.match(h.host.innerHTML,/Exact synthetic answer/);
  assert.match(h.host.innerHTML,/Choose a question from the list/);
 }
 assert.equal(h.attempts.size,1);assert.equal(h.requests.filter(r=>r.body).length,writes);
 h.controller.reset();
});

for(const type of ['rl','sgd']){
 test(type+': timed practice waits five seconds before audio then gives ten seconds preparation and one cue',async()=>{
  const h=harness({audioCue:true}),q=bank.questions.find(q=>q.type===type);await h.controller.open(type);await h.click({speakingQuestion:q.id});
  assert.equal(h.nodes.get('speaking-phase').textContent,'Audio starts in');assert.equal(h.nodes.get('speaking-clock').textContent,'0:05');assert.equal(h.audio[0].paused,true);
  h.tick(4999);await flush();assert.equal(h.audio[0].paused,true);assert.equal(h.cueAudio.tones.length,0);h.tick(1);await flush();assert.equal(h.audio[0].paused,false);
  h.tick(30000);assert.equal(h.recorders.length,0,'Prompt playback must finish before preparation');h.audio[0].onended();
  assert.equal(h.nodes.get('speaking-clock').textContent,'0:10');h.tick(9999);assert.equal(h.cueAudio.tones.length,0);assert.equal(h.recorders.length,0);h.tick(1);
  assert.equal(h.cueAudio.tones.length,1);assert.equal(h.recorders.length,0);h.tick(299);assert.equal(h.recorders.length,0);h.tick(1);assert.equal(h.recorders.length,1);
  assert.equal(h.nodes.get('speaking-clock').textContent,time(q.seconds));h.tick(q.seconds*1000-1);assert.equal(h.recorders[0].state,'recording');h.tick(1);assert.equal(h.recorders[0].state,'inactive');await flush();h.controller.reset();
 });
 test(type+': skip preparation still plays one cue and leaving cancels capture',async()=>{
  const h=harness({audioCue:true}),q=bank.questions.find(q=>q.type===type);await h.controller.open(type);await h.click({speakingQuestion:q.id});h.tick(5000);await flush();h.audio[0].onended();
  await h.click({speakingAction:'skip'});await h.click({speakingAction:'skip'});assert.equal(h.cueAudio.tones.length,1);h.controller.leave();h.tick(1000);assert.equal(h.recorders.length,0);
 });
 test(type+': untimed practice remains manually started',async()=>{
  const h=harness({audioCue:true}),q=bank.questions.find(q=>q.type===type);await h.controller.open(type,undefined,{mode:'untimed'});await h.click({speakingQuestion:q.id});assert.equal(h.audio.length,0);await h.click({speakingAction:'record'});h.audio[0].onended();h.tick(60000);
  assert.equal(h.nodes.get('speaking-clock').textContent,'Untimed');assert.equal(h.recorders.length,0);await h.click({speakingAction:'ready-record'});assert.equal(h.recorders.length,1);assert.equal(h.cueAudio.tones.length,0);h.controller.reset();
 });
}

test('Repeat Sentence View feedback selects the newest submitted response and can open an exact older one without capture',async()=>{
 const h=harness(),questionId='rs-1',question=bank.questions.find(q=>q.id===questionId);
 for(const [id,startedAt,transcript] of [['older',1000,'Earlier saved words'],['latest',2000,'Latest saved words']]){
  h.attempts.set(id,{id,questionId,practiceMode:'timed',status:'submitted',revision:1,startedAt,transcript,
   recording:{mime:'audio/webm',data:Buffer.alloc(300).toString('base64')},
   result:{total:4,maximum:6,overview:'Keep the expected word order.',strengths:[],improvements:[],scoringMode:'ai'}});
 }
 let microphoneRequests=0;h.env.navigator.mediaDevices.getUserMedia=async()=>{microphoneRequests++;throw Error('Unexpected capture');};
 await h.controller.open('rs');
 const list=h.nodes.get('speaking-library-list').innerHTML;
 assert.match(list,/data-speaking-feedback="latest"/);assert.doesNotMatch(list,new RegExp(question.title));
 await h.click({speakingFeedback:'latest',speakingFeedbackQuestion:questionId});await flush();
 assert.match(h.host.innerHTML,/Practice feedback/);assert.match(h.host.innerHTML,/Latest saved words/);
 const history=h.nodes.get('speaking-question-history').innerHTML;
 assert.match(history,/data-speaking-feedback="older"/);
 assert.doesNotMatch(history,/Brisbane|<time|1970/);
 await h.click({speakingFeedback:'older',speakingFeedbackQuestion:questionId});
 assert.match(h.host.innerHTML,/Earlier saved words/);assert.doesNotMatch(h.host.innerHTML,/Latest saved words/);
 assert.deepEqual(h.requests.filter(r=>r.url.endsWith('?review=1')).map(r=>r.url.split('/').at(-1)),['latest?review=1','older?review=1']);
 assert(h.requests.every(r=>!r.body));assert.equal(microphoneRequests,0);
 await h.click({speakingMove:'1'});
 assert.doesNotMatch(h.host.innerHTML,/Practice feedback|No submitted response yet/);
 assert.match(h.host.innerHTML,/Question 2 of/);
 assert.equal(h.attempts.size,3);
 assert.equal(microphoneRequests,1);
 assert.equal(h.attempts.get('older').transcript,'Earlier saved words');h.controller.reset();
});

test('An authenticated saved situation prompt loads only after a student chooses the audio control',async()=>{
 const h=harness(),q=bank.questions.find(question=>question.type==='rts');
 const {promptAudioKey,...questionSnapshot}={...q,audioPrompt:false};
 const saved={id:'saved-situation',questionId:q.id,questionSnapshot,status:'submitted',practiceMode:'timed',startedAt:1000,
  transcript:'My recorded answer.',result:{total:3,maximum:6,overview:'Develop the main request.',strengths:[],improvements:[],scoringMode:'ai'}};
 h.attempts.set(saved.id,saved);
 await h.controller.open('rts',q.id,{attemptId:saved.id,feedback:true,navigation:true});
 const url=present(saved).question.audioUrl;
 assert.match(url,/^\/api\/speaking\/attempts\/.+\/prompt$/);
 assert.match(h.host.innerHTML,/Load question audio/);
 assert(!h.requests.some(request=>request.url===url));
 await h.click({speakingAction:'load-review-prompt'});
 assert.equal(h.requests.filter(request=>request.url===url&&!request.body).length,1);
 assert.match(h.nodes.get('speaking-review-prompt').innerHTML,/<audio controls preload="none"/);
 assert.doesNotMatch(h.nodes.get('speaking-review-prompt').innerHTML,/autoplay/);
 assert.equal(h.audio.length,0);assert.equal(h.recorders.length,0);h.controller.reset();
});

test('Skip audio before playback preserves manual Start and the full response window',async()=>{
 for(const mode of ['timed','untimed']){
  const h=harness({audioCue:true}),q=bank.questions.find(q=>q.type==='rl');
  const getUserMedia=h.env.navigator.mediaDevices.getUserMedia;
  let microphoneRequests=0;
  h.env.navigator.mediaDevices.getUserMedia=(...args)=>{microphoneRequests++;return getUserMedia(...args);};
  await h.controller.open('rl',undefined,{mode});
  await h.click({speakingQuestion:q.id});
  const attempt=[...h.attempts.values()][0];
  assert.equal(h.nodes.get('speaking-skip-audio').hidden,false);
  await h.click({speakingAction:'skip-audio'});
  await h.click({speakingAction:'skip-audio'});
  assert.equal(h.nodes.get('speaking-skip-audio').hidden,true);
  assert.equal(h.audio.some(audio=>!audio.paused),false);
  if(mode==='untimed'){
   assert.equal(microphoneRequests,0);
   h.tick(90000);
   assert.equal(h.nodes.get('speaking-phase').textContent,'Ready to start');
   assert.equal(h.nodes.get('speaking-clock').textContent,'Untimed');
   assert.equal(h.recorders.length,0);
   await h.click({speakingAction:'record'});
   assert.equal(h.nodes.get('speaking-phase').textContent,'Ready when you are');
   assert.equal(h.audio.length,0);
   await h.click({speakingAction:'ready-record'});
  }else{
   assert.equal(h.nodes.get('speaking-phase').textContent,'Preparation');
   assert.equal(h.nodes.get('speaking-clock').textContent,'0:10');
   h.tick(9999);
   assert.equal(h.recorders.length,0);
   h.tick(1);h.tick(300);
  }
  assert.equal(microphoneRequests,1);
  assert.equal(h.recorders.length,1);
  assert.equal(h.nodes.get('speaking-clock').textContent,'0:40');
  h.tick(40000);
  await h.click({speakingAction:'finish'});
  await flush();
  for(const path of ['/recording','/submit']){
   assert.equal(h.requests.filter(request=>request.url.endsWith(path)&&request.body).length,1);
  }
  assert.equal(h.attempts.size,1);
  assert.equal(attempt.practiceMode,mode);
  assert.equal(attempt.status,'submitted');
  h.controller.reset();
 }
});

test('Skip audio during playback stops the prompt and advances once, before either mode submits',async()=>{
 for(const mode of ['timed','untimed']){
  const h=harness({audioCue:true}),q=bank.questions.find(q=>q.type==='rl');
  await h.controller.open('rl',undefined,{mode});await h.click({speakingQuestion:q.id});
  if(mode==='untimed')await h.click({speakingAction:'record'});else h.tick(5000);
  await flush();
  const audio=h.audio[0],ended=audio.onended;assert.equal(audio.paused,false);
  await h.click({speakingAction:'skip-audio'});await h.click({speakingAction:'skip-audio'});ended();
  assert.equal(audio.paused,true);assert.equal(h.recorders.length,0);assert.equal(h.requests.filter(r=>r.url.endsWith('/submit')).length,0);
  if(mode==='timed'){assert.equal(h.nodes.get('speaking-clock').textContent,'0:10');h.tick(10000);h.tick(300);}
  else {assert.equal(h.nodes.get('speaking-phase').textContent,'Ready when you are');await h.click({speakingAction:'ready-record'});}
  assert.equal(h.recorders.length,1);assert.equal(h.nodes.get('speaking-clock').textContent,'0:40');h.controller.reset();
 }
});

for(const type of ['rl','sgd'])test(type+': leaving or backgrounding during the pre-audio buffer prevents late playback',async()=>{
 for(const hidden of [false,true]){
  const h=harness({audioCue:true}),q=bank.questions.find(q=>q.type===type);await h.controller.open(type);await h.click({speakingQuestion:q.id});
  if(hidden){h.doc.hidden=true;h.events.visibilitychange();}else h.controller.leave();
  h.tick(10000);await flush();assert.equal(h.audio[0].paused,true);assert.equal(h.recorders.length,0);assert.equal(h.cueAudio.tones.length,0);h.controller.reset();
 }
});

test('Leaving exactly when the pre-audio countdown expires cancels queued playback',async()=>{
 const h=harness(),q=bank.questions.find(q=>q.type==='rl');await h.controller.open('rl');await h.click({speakingQuestion:q.id});h.tick(5000);h.controller.leave();await flush();assert.equal(h.audio[0].paused,true);assert.equal(h.recorders.length,0);
});

for(const type of ['rs','rl','sgd','rts'])test(type+': timed prompt has the full five-second lead-in while question movement stays available',async()=>{
 const h=harness(),q=bank.questions.find(q=>q.type===type);await h.controller.open(type);await h.click({speakingQuestion:q.id});
 assert.equal(h.nodes.get('speaking-phase').textContent,'Audio starts in');assert.equal(h.nodes.get('speaking-clock').textContent,'0:05');assert.equal(h.audio[0].paused,true);
 h.tick(4999);await flush();assert.equal(h.audio[0].paused,true);h.tick(1);await flush();assert.equal(h.audio[0].paused,false);
 const ended=h.audio[0].onended,id=[...h.attempts.keys()][0];await h.click({speakingMove:'1'});assert.equal(h.audio[0].paused,true);ended();assert.equal(h.recorders.length,0);
 await h.click({speakingMove:'-1'});assert.equal([...h.attempts.keys()].filter(a=>a===id).length,1);assert.match(h.nodes.get('speaking-phase').textContent,/paused/);assert.equal(h.nodes.get('speaking-record').textContent,'Resume practice');h.controller.reset();
});
test('Resume draft retains preparation time while Practise and Reattempt create fresh responses',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');const id=[...h.attempts.keys()][0];h.tick(12000);
 await h.click({speakingAction:'list'});h.tick(100000);await h.click({speakingAttempt:id});assert.equal(h.attempts.size,1);assert.equal(h.nodes.get('speaking-clock').textContent,'0:23');assert.match(h.nodes.get('speaking-phase').textContent,/paused/);
 await h.click({speakingAction:'record'});assert.equal(h.nodes.get('speaking-clock').textContent,'0:23');h.tick(22000);assert.equal(h.recorders.length,0);
 await h.click({speakingAction:'reattempt'});await flush();assert.equal(h.attempts.size,2);assert(h.attempts.has(id));assert.equal(h.nodes.get('speaking-clock').textContent,'0:35');assert.match(h.nodes.get('speaking-question-history').innerHTML,/Previous attempts|Saved draft/);h.controller.reset();
});
test('A lead-in resumes with remaining time and a fresh reattempt cancels outgoing playback callbacks',async()=>{
 const h=harness();await h.controller.open('rs');await h.click({speakingQuestion:'rs-1'});h.tick(2000);await h.click({speakingAction:'list'});
 await h.click({speakingAttempt:[...h.attempts.keys()][0]});assert.equal(h.nodes.get('speaking-clock').textContent,'0:03');await h.click({speakingAction:'record'});h.tick(2999);await flush();assert.equal(h.audio.at(-1).paused,true);h.tick(1);await flush();assert.equal(h.audio.at(-1).paused,false);
 const audio=h.audio.at(-1),ended=audio.onended,previous=[...h.attempts.keys()][0];await h.click({speakingAction:'reattempt'});assert.equal(audio.paused,true);ended();assert.equal(h.recorders.length,0);assert.equal(h.nodes.get('speaking-clock').textContent,'0:05');assert(h.attempts.has(previous));assert.equal(h.attempts.size,2);h.controller.reset();
});

test('Primary Practise starts a fresh Speaking response while explicit Resume preserves the earlier transcript',async()=>{
 const h=harness();await h.controller.open('ra');await selectReadAloud(h,'ra-1');const original=[...h.attempts.values()][0];original.transcript='An earlier saved response.';
 await h.click({speakingAction:'list'});assert.match(h.nodes.get('speaking-library-list').innerHTML,new RegExp('data-speaking-attempt="'+original.id+'"'));
 await selectReadAloud(h,'ra-1');assert.equal(h.attempts.size,2);assert.equal([...h.attempts.values()][1].transcript,'');assert.equal(original.transcript,'An earlier saved response.');
 await h.click({speakingAction:'list'});await h.click({speakingAttempt:original.id});assert.equal(h.attempts.size,2);assert(h.requests.some(r=>r.url.includes('/attempts/'+original.id)));assert.equal(original.transcript,'An earlier saved response.');h.controller.reset();
});

test('Resume draft from the Speaking row adopts the current filtered question queue',async()=>{
 const h=harness();await h.controller.open('di');await h.click({speakingQuestion:'di-3'});const id=[...h.attempts.keys()][0];await h.click({speakingAction:'list'});await h.host.onchange({target:{id:'speaking-image-category',value:'line'}});
 await h.click({speakingAttempt:id,speakingResumeQuestion:'di-3'});assert.match(h.host.innerHTML,/Question 1 of 1/);assert.match(h.host.innerHTML,/data-speaking-move="1" disabled/);assert.equal(h.attempts.size,1);h.controller.reset();
});

for(const mode of ['session-over-stale-local','session-with-blocked-local','local-with-blocked-session','impersonation-first'])test('Speaking practice authenticates catalogue and attempts: '+mode,async()=>{
 const h=harness(),sessionToken='current-session-token',localToken=mode==='session-over-stale-local'?'expired-local-token':'current-local-token',impersonation='current-impersonation-token';
 const originalGet=h.env.localStorage.getItem;
 h.env.localStorage.getItem=key=>{if(mode==='session-with-blocked-local')throw Error('Storage blocked');return key==='pte_session_token'?localToken:originalGet(key);};
 h.env.sessionStorage.getItem=key=>{if(mode==='local-with-blocked-session')throw Error('Storage blocked');return key==='pte_impersonate_token'&&mode==='impersonation-first'?impersonation:key==='pte_session_token'?sessionToken:null;};
 const expected=mode==='impersonation-first'?impersonation:mode==='local-with-blocked-session'?localToken:sessionToken,send=h.env.fetch,seen=[];
 h.env.fetch=async(url,options)=>{const actual=options.headers['x-session-token'];seen.push(actual);return actual===expected?send(url,options):{ok:false,status:401,json:async()=>({error:'Please sign in to your practice account.'})};};
 await h.controller.open('ra');const question=bank.questions.find(q=>q.type==='ra');
 assert(h.nodes.get('speaking-library-list')?.innerHTML.includes('data-speaking-question="'+question.id+'"'),'A valid portal session must open Speaking practice.');
 await selectReadAloud(h,question.id);assert.equal(h.attempts.size,1);assert(seen.length>=2);assert(seen.every(token=>token===expected));h.controller.reset();
});

 test('Unavailable semantic review never announces completion and retries reuse the original recording',async()=>{
  const h=harness();h.env.contentUnavailable=true;
  await h.controller.open('di');await h.click({speakingQuestion:'di-1'});
  await h.click({speakingAction:'skip'});h.tick(40001);await flush();
  assert.match(h.host.innerHTML,/Retry content review/);
  const uploads=h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length;
  await h.click({speakingAction:'submit'});
  assert.match(h.host.innerHTML,/still unavailable/);assert.doesNotMatch(h.host.innerHTML,/Content review completed/);
  h.env.contentUnavailable=false;await h.click({speakingAction:'submit'});
  assert.match(h.host.innerHTML,/Content review completed/);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/recording')&&r.body).length,uploads);
  h.controller.reset();
 });

test('A fresh Speaking feedback link looks up its draft without opening or starting it',async()=>{
 const h=harness(),question=bank.questions.find(q=>q.type==='rs'&&!q.predictionSource);
 h.attempts.set('saved-draft',{id:'saved-draft',questionId:question.id,status:'draft',practiceMode:'timed',revision:1});
 await h.controller.open('rs',question.id,{navigation:true,feedback:true});
 assert.match(h.host.innerHTML,/data-speaking-attempt="saved-draft"[^>]*>Resume draft/);
 assert.deepEqual(h.requests.map(({url,body})=>[url,body]),[['/api/speaking/catalog',undefined],['/api/speaking/attempts',undefined]]);
 assert.equal(h.audio.length+h.recorders.length,0);
 h.controller.reset();
});

test('Speaking search and status are saved on the list route before selecting a question',async()=>{
 const h=harness(),updates=[];
 h.env.PortalQuestionNavigation={update:detail=>updates.push(structuredClone(detail))};
 await h.controller.open('rs');
 h.host.oninput({target:{id:'speaking-search',value:'83'}});
 await h.host.onchange({target:{id:'speaking-status',value:'done'}});
 assert.equal(updates.at(-1).library,true);
 assert.equal(updates.at(-1).context.search,'83');
 assert.equal(updates.at(-1).context.status,'done');
 h.controller.reset();
});

test('Pronunciation cues request Kokoro references in place', async () => {
 const {parseHTML}=require('linkedom');
 const {bindReplay,deliveryFeedback}=require('../public/speaking-sample');
 const evidence=[
  {kind:'practice-cue',phrase:'schedule',start:1,end:2},
  {kind:'practice-cue',phrase:'tomorrow',start:3,end:4},
  {kind:'practice-cue',phrase:'two words',start:5,end:6}
 ];
 const {document,window}=parseHTML('<section id="feedback">'+deliveryFeedback('Pronunciation',{evidence})+'</section>');
 const root=document.getElementById('feedback'),played=[];
 window.playModelAudio=({word})=>{played.push(word);return ()=>{};};
 bindReplay(root);
 const click=element=>element.dispatchEvent(new window.Event('click',{bubbles:true}));
 assert.equal(root.querySelectorAll('[data-speaking-word]').length,2);
 assert.equal(root.querySelectorAll('a[href^="http"]').length,0);
 const sample=root.querySelector('[data-speaking-word="schedule"]');
 click(sample.querySelector('[data-speaking-accent="en-US"]'));
 click(root.querySelector('[data-speaking-word="tomorrow"] button'));
 assert.deepEqual(played,['schedule','tomorrow']);
 assert.doesNotMatch(deliveryFeedback('Fluency',{evidence}),/data-speaking-accent/);
});

test('Azure priority coaching distinguishes important practice cues from possible omissions and holds unreliable evidence',async()=>{
 const h=harness();
 const attempt=await deliveryReport(h,{pronunciation:{score:3,maximum:5,words:[{word:'the'},{word:'unrelated'}]},fluency:{score:4,maximum:5}});
 attempt.transcript='The technology. The development. The university.';
 attempt.result.pronunciation.evidence=[
  {kind:'practice-cue',phrase:'technology',start:1,end:1.7},
  {kind:'strength',phrase:'university',start:3,end:4}
 ];
 attempt.result.scriptedContentEvidence={miscues:[{word:'development',errorType:'Omission'}]};
 const refresh=()=>h.click({speakingAttempt:attempt.id});
 await refresh();
 const section=h.host.innerHTML.match(/<section class="speaking-practice-words">[^]*?<\/section>/)?.[0]||'';
 assert.match(h.host.innerHTML,/<mark class="speaking-focus-word">technology<\/mark>/);
 assert.match(section,/development<\/strong> · Possible omission/);
 assert.match(section,/data-start="1" data-end="1.7">Replay technology/);
 assert.doesNotMatch(section,/university|unrelated|<strong>the<\/strong>/);
 attempt.result.deliveryEvidence={sufficient:false};
 await refresh();
 assert.doesNotMatch(h.host.innerHTML,/Key words to practise first/);
});

test('Indian and South African device samples prefer enhanced local voices within the requested accent',()=>{
 const {preferredVoice}=require('../public/speaking-sample');
 for(const locale of ['en-IN','en-ZA']){
  const basic={name:'Compact',lang:locale,localService:true};
  const enhanced={name:'Voice (Enhanced)',lang:locale.replace('-','_'),localService:true};
  const remote={...basic,name:'Neural',localService:false};
  assert.equal(preferredVoice([remote,basic,enhanced],locale.toLowerCase()),enhanced);
  assert.equal(preferredVoice([remote,basic],locale),basic);
  assert.equal(preferredVoice([remote],locale),remote);
  assert.equal(preferredVoice([enhanced],'en-US'),undefined);
 }
});

for (const type of ['ra','rs','di','rl','sgd','rts']) {
 test(type+' feedback Next starts a clean attempt on the next completed question',async()=>{
  const h=harness();
  const [first,second]=bank.questions.filter(q=>q.type===type&&!q.predictionSource);
  for(const q of [first,second])h.attempts.set(q.id,{id:q.id,questionId:q.id,status:'submitted',
   startedAt:1000,revision:1,practiceMode:'untimed',transcript:'Original saved response',
   result:{total:3,maximum:3,overview:'Earlier feedback',strengths:[],improvements:[],scoringMode:'ai'}});
  await h.controller.open(type,null,{mode:'untimed'});
  await h.click({speakingFeedback:first.id,speakingFeedbackQuestion:first.id});
  assert.match(h.host.innerHTML,/Practice feedback/);
  await h.click({speakingMove:'1'});
  const fresh=[...h.attempts.values()].at(-1);
  assert.equal(h.attempts.size,3);
  assert.equal(fresh.questionId,second.id);
  assert.equal(fresh.practiceMode,'untimed');
  assert.equal(fresh.status,'draft');
  assert.doesNotMatch(h.host.innerHTML,/Practice feedback|Original saved response/);
  assert.equal(h.attempts.get(second.id).transcript,'Original saved response');
  assert.equal(h.recorders.length,0);
  h.controller.reset();
 });
}

for(const mode of ['timed','untimed'])test('Read Aloud feedback offers both matching samples in '+mode,async()=>{
 const h=harness(),id='ra-original-20261125-001',fetch=h.env.fetch;
 h.env.fetch=async(url,options)=>url==='/assets/ra-preview/passages.json'
   ?{ok:true,json:async()=>require('../public/assets/ra-preview/passages.json')}:fetch(url,options);
 h.attempts.set('saved',{id:'saved',questionId:id,practiceMode:mode,status:'submitted',startedAt:10,revision:1,transcript:'Saved words'});
 await h.controller.open('ra',null,{mode});
 await h.click({speakingFeedback:'saved',speakingFeedbackQuestion:id});await flush();
 const player=h.nodes.get('speaking-reference-player'),accent=h.nodes.get('ra-sample-accent');
 assert.equal(player.src,'/assets/ra-preview/ra-original-20261125-001-en-us.mp3');
 assert.equal(player.hidden,false);
 assert.equal((h.host.innerHTML.match(/id="speaking-reference-player"/g)||[]).length,1);
 assert(h.host.innerHTML.indexOf('Your response')<h.host.innerHTML.indexOf('Band 9 sample answer'));
 accent.value='en-gb';accent.onchange();
 assert.equal(player.src,'/assets/ra-preview/ra-original-20261125-001-en-gb.mp3');
 assert.equal(h.recorders.length,0);h.controller.reset();
});

test('Read Aloud preserves the saved text when the current audio passage differs',async()=>{
 const h=harness(),fetch=h.env.fetch;
 h.env.fetch=async(url,options)=>url==='/assets/ra-preview/passages.json'
  ?{ok:true,json:async()=>({'ra-2':'Different text'})}:fetch(url,options);
 h.attempts.set('past',{id:'past',questionId:'ra-2',practiceMode:'timed',status:'submitted',startedAt:10,revision:1,transcript:'Saved words'});
 await h.controller.open('ra');
 await h.click({speakingFeedback:'past',speakingFeedbackQuestion:'ra-2'});await flush();
 assert.equal(h.nodes.get('speaking-reference-player').src,undefined);
 assert.match(h.nodes.get('ra-sample-status').textContent,/No matching audio/);
 assert(h.host.innerHTML.includes(bank.questions.find(q=>q.id==='ra-2').text));
 h.controller.reset();
});

for(const type of ['rs','di','rl','sgd','rts'])test('Feedback plays the '+type+' example on demand in US English',async()=>{
 const h=harness(),id=bank.questions.find(q=>q.type===type&&!q.predictionSource).id,spoken=[];
 h.env.playModelAudio=(params,status,button,done)=>{spoken.push(params);return ()=>{spoken.push('stop');done();};};
 h.attempts.set('saved',{id:'saved',questionId:id,practiceMode:'untimed',status:'submitted',startedAt:10,revision:1,transcript:'Private learner words'});
 await h.controller.open(type,null,{mode:'untimed'});
 await h.click({speakingFeedback:'saved',speakingFeedbackQuestion:id});await flush();
 assert.deepEqual(spoken,[]);
 const play=h.nodes.get('answer-play');
 play.onclick();
 assert.deepEqual(spoken,[{attempt:'saved'}]);
 play.onclick();
 assert.equal(spoken[1],'stop');
});

test('Read Aloud lists only approved recordings matching the exact submitted passage',async()=>{
 const h=harness(),id='ra-1',fetch=h.env.fetch,options=[];
 const key=require('node:crypto').createHash('sha256').update(bank.questions.find(q=>q.id===id).text.trim()).digest('hex');
 h.doc.createElement=()=>({});
 h.env.fetch=async(url,opts)=>{
   if(url==='/assets/answer-voices/index.json')return {ok:true,json:async()=>({[key]:['Neerja','Unknown'],other:['Ananya']})};
   if(url==='/assets/ra-preview/passages.json')return {ok:true,json:async()=>require('../public/assets/ra-preview/passages.json')};
   return fetch(url,opts);
 };
 const get=h.doc.getElementById;
 h.doc.getElementById=id=>{
   const element=get(id);
   if(element&&id==='ra-sample-accent')element.appendChild=option=>options.push(option);
   return element;
 };
 h.attempts.set('saved',{id:'saved',questionId:id,practiceMode:'timed',status:'submitted',startedAt:10,revision:1});
 await h.controller.open('ra',null,{mode:'timed'});
 await h.click({speakingFeedback:'saved',speakingFeedbackQuestion:id});
 for(let i=0;i<200&&!options.length;i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.deepEqual(options.map(v=>v.textContent),['Neerja · Indian English']);
 const menu=get('ra-sample-accent'),player=get('speaking-reference-player');
 assert.match(player.src,/en-us.mp3$/);
 menu.value=options[0].value;menu.onchange();
 assert.equal(player.src,'/assets/answer-voices/'+key+'-Neerja.mp3');
});

test('Practice pace trims recording edges, keeps internal pauses and leaves marks alone',async()=>{
 const h=harness();
 const a=await deliveryReport(h,{quickRecovery:true,fluency:{score:4,maximum:5},pronunciation:null,
   deliveryStatus:'Pronunciation assessment unavailable for this recording.',
   deliveryEvidence:{sufficient:true,spokenWords:12,matchedWords:9,durationSeconds:12}},'ra');
 a.reviewWords=Array.from({length:12},(_,i)=>({start:2+i*.5+(i>=6?1:0),end:2.5+i*.5+(i>=6?1:0)}));
 await h.click({speakingAttempt:a.id});
 assert.match(h.host.innerHTML,/Speaking pace <strong>103 WPM/);
 assert.match(h.host.innerHTML,/Practice guide <strong>120–150 WPM/);
 assert.equal(a.result.total,6);
 for(const change of [{durationSeconds:0},{spokenWords:null},{sufficient:false},{fluencyCoverageHold:true},{spokenWords:4}]){
   a.result.deliveryEvidence={sufficient:true,spokenWords:12,durationSeconds:12,...change};
   await h.click({speakingAttempt:a.id});
   assert.doesNotMatch(h.host.innerHTML,/speaking-pace/);
 }
 h.controller.reset();
});

test('Pace uses local voiced boundaries without pronunciation timings and skips unreliable samples',()=>{
 const {paceFeedback}=require('../public/speaking-practice');
 const e={sufficient:true,spokenWords:16,durationSeconds:12};
 const frames=Array.from({length:480},(_,i)=>({t:i/40,st:i===1||i===479||i>=80&&i<=398&&(i<160||i>200)?0:null}));
 assert.match(paceFeedback(e,undefined,{frames,duration:12}),/120 WPM/);
 assert.equal(paceFeedback(e,[],{frames:frames.slice(0,180),duration:12}),'');
 assert.equal(paceFeedback(e,[],{frames:[],duration:12}),'');
 assert.equal(paceFeedback(e,[{start:0,end:12}]),'');
 assert.equal(paceFeedback(e,Array.from({length:16},(_,i)=>({start:i*.25,end:(i+1)*.25}))), '');
});

test('Speaking practice stops polling by one minute without dropping the latest saved content',async()=>{
 const h=harness(),attempt=await deliveryReport(h,{},'rs');
 attempt.assessment={status:'pending'};
 const result=attempt.result;
 attempt.result=null;
 await h.click({speakingAttempt:attempt.id});
 assert.match(h.host.innerHTML,/Feedback pending/);
 attempt.result=result;
 h.tick(54000);await flush();
 h.tick(4000);await flush();
 assert.doesNotMatch(h.host.innerHTML,/Feedback pending/);
 assert.match(h.host.innerHTML,/speaking-metric content is-ready/);
 const calls=h.requests.length;
 h.tick(60000);await flush();
 assert.equal(h.requests.length,calls);
 h.controller.reset();
});
