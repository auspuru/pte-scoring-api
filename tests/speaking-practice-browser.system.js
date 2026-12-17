'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),express=require('express'),puppeteer=require('puppeteer'),run=require('node:util').promisify(require('node:child_process').execFile);
const {installSpeakingLab}=require('../speaking-lab'),{until}=require('./helpers/full-mock-systems');
const root=path.resolve(__dirname,'..');
const suppliedRts=require('../content/user-rts-20261124.json');
for(const width of [1365,390])test('Speaking practice '+width+'px: session fallback, RTS modes plus RL/SGD pre-audio buffer, ten-second preparation and recording cues',{timeout:60000},async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-modes-browser-')),source=path.join(root,'content/speaking-audio/rs-1.mp3'),clip=path.join(directory,'prompt.mp3'),mic=path.join(directory,'mic.wav');
 await run('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-i',source,'-t','2','-c:a','libmp3lame',clip]);await run('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-y','-i',source,'-ar','48000','-ac','1','-c:a','pcm_s16le',mic]);
 const app=express();app.use(express.json());app.get('/speaking-audio/:id.mp3',(_,res)=>res.type('audio/mpeg').sendFile(clip));app.get('/practice-audio/:key.mp3',(_,res)=>res.type('audio/mpeg').sendFile(clip));const service=installSpeakingLab(app,{directory,verifyToken:token=>token==='fixture'?'fixture':null,getAccount:async()=>({}),transcriptionAvailable:true,transcribe:async()=> 'Could you help me submit my assignment another way?',deliveryAssessmentAvailable:false,azureComparisonAvailable:false,narratePrompt:async()=>clip});
 app.get('/',(_,res)=>res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/practice-studio.css"><link rel="stylesheet" href="/speaking-practice.css"><link rel="stylesheet" href="/question-navigation.css"><style>:root{--bg-card:white;--ink:#18242d;--ink-soft:#526371;--accent:#005c8b;--bg-hover:#f3f6f8;--line:#d9dfe4}body{margin:0;padding:12px;font-family:Arial}</style></head><body><main id="speakingPane"></main><script>window.currentUserId='fixture';sessionStorage.setItem('pte_session_token','fixture');localStorage.setItem('pte_session_token','expired-fixture');window.__offset=0;const nativeNow=Date.now;Date.now=()=>nativeNow()+window.__offset;window.__records=0;window.__beeps=0;const nativeToneStart=OscillatorNode.prototype.start;OscillatorNode.prototype.start=function(...args){window.__beeps++;return nativeToneStart.apply(this,args)};window.__bytes=0;window.__plays=0;const nativeStart=MediaRecorder.prototype.start;MediaRecorder.prototype.start=function(...args){window.__records++;this.addEventListener('dataavailable',e=>window.__bytes+=e.data.size);return nativeStart.apply(this,args)};const nativePlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(...args){window.__plays++;return nativePlay.apply(this,args)};</script><script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script><script src="/speaking-start-cue.js"></script><script src="/speaking-images.js"></script><script src="/mock-speech-feedback.js"></script><script src="/speaking-practice.js"></script><script>SpeakingPractice.open('rts');</script></body></html>`));app.use(express.static(path.join(root,'public'),{index:false}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));let browser;
 t.after(async()=>{await browser?.close();await service.waitForAssessments();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{}),args:['--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+mic]});
 const page=await browser.newPage();await page.setViewport({width,height:950});page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);
 const click=async selector=>{await page.locator(selector).click();};
 await page.waitForSelector('#speaking-library-list .practice-library-row');
 const rows=await page.$$eval('#speaking-library-list .practice-library-row', elements=>elements.map(row=>({
  id:row.dataset.questionKey,title:row.querySelector('h3')?.textContent,
 })));
 assert.deepEqual(rows.slice(0,suppliedRts.length),suppliedRts.map(q=>({id:q.id,title:'New · '+q.title})));
 assert.equal(rows[suppliedRts.length].id,'rts-1');
 assert(rows.slice(suppliedRts.length).every(row=>!row.title.startsWith('New · ')));
 await click('[data-speaking-mode="untimed"]');await click('[data-speaking-question="'+suppliedRts[0].id+'"]');
 await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Ready to start');
 await page.evaluate(()=>__offset+=120000);
 assert.equal(await page.evaluate(()=>__plays),0);assert.equal(await page.evaluate(()=>__records),0);
 assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'Untimed');
 await click('#speaking-record');await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Ready when you are');assert.equal(await page.evaluate(()=>__plays),1);assert.equal(await page.evaluate(()=>__records),0);
 await page.evaluate(()=>__offset+=120000);
 assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'Untimed');await click('#speaking-ready-start');await page.waitForFunction(()=>__bytes>100);
 await page.waitForFunction(()=>document.querySelector("#speaking-pitch-chart:not([hidden])")?.width>0);
 assert.equal(await page.$(".speaking-hints"),null);
 assert.match(await page.$eval('#speaking-clock',e=>e.textContent),/^0:[34]/);
 await page.evaluate(()=>__offset+=41000);
 await until(async()=>!!(await service.store.list('fixture'))[0]?.recording,'Untimed response did not save');await page.waitForFunction(()=>!document.querySelector('[data-speaking-action="list"]').disabled);await click('[data-speaking-action="list"]');
 await click('[data-speaking-mode="timed"]');await click('[data-speaking-question="rts-original-20261024-01"]');await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Audio starts in');assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'0:05');await page.evaluate(()=>__offset+=5001);await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Preparation');
 assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'0:10');assert.equal(await page.evaluate(()=>__records),1);await page.evaluate(()=>__offset+=9000);assert.equal(await page.evaluate(()=>__records),1);await page.evaluate(()=>__offset+=1100);await page.waitForFunction(()=>__records===2);
 const previousBytes=await page.evaluate(()=>__bytes);await page.waitForFunction(bytes=>__bytes>bytes+100,{},previousBytes);await page.evaluate(()=>__offset+=40001);await until(async()=>(await service.store.list('fixture')).filter(a=>a.recording).length===2,'Timed response did not stop and save');
 await page.waitForFunction(()=>!document.querySelector('[data-speaking-action="list"]').disabled);
 for(const [type,questionId,seconds] of [['rl','rl-1',40],['sgd','sgd-1',120]]){
  const before=await page.evaluate(()=>({records:__records,beeps:__beeps,plays:__plays}));
  await page.evaluate(type=>SpeakingPractice.open(type),type);await click('[data-speaking-question="'+questionId+'"]');
  await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Audio starts in');
  assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'0:05');assert.equal(await page.evaluate(()=>__plays),before.plays);
  await page.evaluate(()=>__offset+=4000);assert.equal(await page.evaluate(()=>__plays),before.plays);
  await page.evaluate(()=>__offset+=1100);await page.waitForFunction(n=>__plays===n,{},before.plays+1);
  await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Preparation');
  assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'0:10');
  await page.evaluate(()=>__offset+=9000);assert.equal(await page.evaluate(()=>__records),before.records);assert.equal(await page.evaluate(()=>__beeps),before.beeps);
  await page.evaluate(()=>__offset+=1100);await page.waitForFunction(n=>__records===n,{},before.records+1);
  assert.equal(await page.evaluate(()=>__beeps),before.beeps+1);
  const remaining=await page.$eval('#speaking-clock',e=>e.textContent.split(':').reduce((n,v)=>n*60+Number(v),0));assert(remaining>=seconds-1,'The beep must not consume the response window');
  const bytes=await page.evaluate(()=>__bytes);await page.waitForFunction(n=>__bytes>n+100,{},bytes);
  await page.evaluate(ms=>__offset+=ms,(seconds+1)*1000);
  await until(async()=>(await service.store.list('fixture')).some(a=>a.questionId===questionId&&a.recording),'Buffered response did not stop and save');
  await page.waitForFunction(()=>!document.querySelector('[data-speaking-action="list"]').disabled);await click('[data-speaking-action="list"]');
 }
 const attempts=await service.store.list('fixture');assert.equal(attempts.length,4);assert.equal(attempts.find(a=>a.questionId===suppliedRts[0].id).practiceMode,'untimed');assert.equal(attempts.find(a=>a.questionId==='rts-original-20261024-01').practiceMode,'timed');await page.evaluate(()=>SpeakingPractice.open('rs'));await click('[data-speaking-question="rs-1"]');await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Audio starts in');
 const draft=(await service.store.list('fixture')).find(a=>a.questionId==='rs-1');await page.evaluate(()=>__offset+=2000);await click('[data-speaking-action="list"]');await click('[data-speaking-resume-question="rs-1"][data-speaking-attempt="'+draft.id+'"]');
 await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent.includes('paused'));assert.equal((await service.store.list('fixture')).filter(a=>a.questionId==='rs-1').length,1);assert.match(await page.$eval('#speaking-clock',e=>e.textContent),/0:0[23]/);
 await click('#speaking-record');await page.evaluate(()=>__offset+=3500);await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Listening');assert.equal(await page.$eval('[data-speaking-action="reattempt"]',e=>e.disabled),false);assert.equal(await page.$eval('[data-speaking-move="1"]',e=>e.disabled),false);
 await click('[data-speaking-action="reattempt"]');await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Audio starts in');await page.waitForFunction(()=>document.querySelector('#speaking-question-history [data-speaking-attempt]'));
 const beforeSkip=await page.evaluate(()=>({plays:__plays,records:__records,bytes:__bytes}));
 await click('#speaking-skip-audio');
 await page.waitForFunction(n=>__records===n,{},beforeSkip.records+1);
 assert.equal(await page.evaluate(()=>__plays),beforeSkip.plays);
 assert.equal((await service.store.list('fixture')).filter(a=>a.questionId==='rs-1').length,2);assert(await page.$eval('#speaking-question-history',e=>e.textContent.includes('Other attempts')));assert((await service.store.get('fixture',draft.id)));
 await page.waitForFunction(bytes=>__bytes>bytes+100,{},beforeSkip.bytes);
 await click('#speaking-finish');
 await page.waitForFunction(()=>!document.querySelector('[data-speaking-action="list"]').disabled);
 await click('[data-speaking-action="list"]');
 await click('[data-speaking-mode="untimed"]');
 await click('[data-speaking-question="rs-2"]');
 await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Ready to start');
 const beforeUntimedSkip=await page.evaluate(()=>({plays:__plays,records:__records,bytes:__bytes}));
 await page.focus('#speaking-skip-audio');
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>document.activeElement?.id==='speaking-record');
 await page.evaluate(()=>__offset+=120000);
 assert.equal(await page.$eval('#speaking-clock',node=>node.textContent),'Untimed');
 assert.equal(await page.evaluate(()=>__records),beforeUntimedSkip.records);
 assert.equal(await page.evaluate(()=>__plays),beforeUntimedSkip.plays);
 await click('#speaking-record');
 await page.waitForFunction(()=>document.getElementById('speaking-phase')?.textContent==='Ready when you are');
 await click('#speaking-ready-start');
 await page.waitForFunction(records=>__records===records+1,{},beforeUntimedSkip.records);
 assert.equal(await page.$eval('#speaking-clock',node=>node.textContent),'0:15');
 assert.equal(await page.evaluate(()=>__plays),beforeUntimedSkip.plays);
 await page.waitForFunction(bytes=>__bytes>bytes+100,{},beforeUntimedSkip.bytes);
 await page.evaluate(()=>__offset+=15001);
 await until(async()=>(await service.store.list('fixture')).some(a=>a.questionId==='rs-2'&&a.practiceMode==='untimed'&&a.recording),'Skipped Untimed response did not save');
 await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','practice-speaking-'+width+'.png')});
 assert.deepEqual(errors,[]);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
});


test('Local RTS narration produces playable audio without an external speech service',{timeout:20000},async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'rts-local-audio-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const {createPromptNarrator}=require('../speaking-practice-prompts'),file=await createPromptNarrator(directory)({type:'rts',text:'Please ask your tutor for help with your assignment.'});
 const {stdout}=await run('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',file]);assert(Number(stdout)>1);await run('ffmpeg',['-v','error','-i',file,'-f','null','-']);
});

for(const width of [1365,390])test('Speaking practice DI content retry preserves audio and reports invalid reviews honestly at '+width+'px',{timeout:45000},async t=>{
 const crypto=require('node:crypto'),academy=require('../describe-image-academy'),delivery=require('../speaking-delivery');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'di-retry-browser-')),app=express();app.use(express.json());
 const q=require('../content/speaking-bank').questions.find(q=>q.type==='di'),text=q.facts[0],id=crypto.randomUUID();let valid=false,calls=0;
 const service=installSpeakingLab(app,{directory,verifyToken:token=>token==='fixture'?'fixture':null,getAccount:async()=>({}),deliveryAssessmentAvailable:true,azureComparisonAvailable:false,
  transcribe:async()=>{throw Error('Saved transcript must be reused.');},assessDelivery:async()=>{throw Error('Confirmed Azure must be reused.');},callModel:async()=>{
   calls++;return {score:3,relevance:'image-specific',accuracy:valid?'accurate':'minor-errors',reason:'One feature is described without developing the main comparison.',nextStep:'Connect the important image features.',
    scoreImpact:{kind:'relationship',quote:text,factIndices:[0],observation:'The response presents one feature without connecting it to the main comparison.',impact:'The relationship between the main features remains unclear.'},evidence:[{quote:text,factIndices:[0],kind:'feature'}]};
  }});
 const recording={hash:'synthetic-preserved-audio',mime:'audio/wav',data:require('../full-mock/recording').wav(Buffer.alloc(32000)).toString('base64')};
 await service.store.update('fixture',id,()=>({id,questionId:q.id,questionSnapshot:structuredClone(q),practiceMode:'timed',status:'submitted',revision:1,startedAt:Date.now(),transcript:text,transcription:text,recording,
  result:{total:null,maximum:6,contentPolicyVersion:academy.VERSION,contentStatus:'unavailable',scoringMode:'unavailable',score_provisional:true,
   pronunciation:{score:4,maximum:5,raw:88},fluency:{score:4,maximum:5,raw:90},deliveryVersion:delivery.VERSION}}));
 app.get('/',(_,res)=>res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/practice-studio.css"><link rel="stylesheet" href="/speaking-practice.css"><link rel="stylesheet" href="/review-visuals.css"><script src="/review-visuals.js" defer></script></head><body><main id="speakingPane"></main><script>window.currentUserId='fixture';sessionStorage.setItem('pte_session_token','fixture');</script><script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script><script src="/speaking-start-cue.js"></script><script src="/speaking-images.js"></script><script src="/speaking-sample.js"></script><script src="/speaking-practice.js"></script><script>SpeakingPractice.open('di');</script></body></html>`));
 app.use(express.static(path.join(root,'public'),{index:false}));const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));let browser;
 t.after(async()=>{await browser?.close();await service.waitForAssessments();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||'/usr/bin/chromium'});
 const page=await browser.newPage();await page.setViewport({width,height:950});page.setDefaultTimeout(12000);let uploads=0;const errors=[],reviewRequests=[];
 await page.evaluateOnNewDocument(()=>{
  window.reviewMediaCalls=0;
  navigator.mediaDevices.getUserMedia=()=>{window.reviewMediaCalls++;throw Error('Unexpected microphone request in review');};
  HTMLMediaElement.prototype.play=()=>{window.reviewMediaCalls++;throw Error('Unexpected autoplay in review');};
 });
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{
  if(r.method()==='POST'&&r.url().endsWith('/recording'))uploads++;
  if(r.url().includes('/api/speaking/attempts'))reviewRequests.push([r.method(),new URL(r.url()).pathname,new URL(r.url()).search]);
 });
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.locator('#speaking-library-list [data-speaking-feedback="'+id+'"]').click();
 await page.waitForSelector('.speaking-content-fallback');
 assert.match(await page.$eval('.practice-feedback-heading h2',e=>e.textContent),/Practice feedback/);
 const order=await page.$eval('#speakingPane .practice-studio-content',content=>{
  const sections=[...content.children];
  return ['.practice-feedback-question','.speaking-score-summary','.speaking-result-card','.speaking-recording-card']
   .map(selector=>sections.findIndex(section=>section.matches(selector)));
 });
 assert(order[0]>=0&&order.every((position,index)=>!index||position>order[index-1]));
 assert(await page.$('.practice-feedback-question .speaking-image'));
 assert.equal(await page.$('.practice-feedback-date, .speaking-attempt-history time'),null);
 const scores=await page.$$eval('.speaking-score-summary article',cards=>cards.map(card=>({
  label:card.querySelector('.speaking-metric-label').textContent,
  mark:card.querySelector('.speaking-metric-value, .speaking-metric-status').textContent,
  top:card.getBoundingClientRect().top,
 })));
 assert.deepEqual(scores.map(({label,mark})=>({label,mark})),[
  {label:'Content',mark:'Unavailable'},{label:'Pronunciation',mark:'79.2/ 90'},{label:'Oral fluency',mark:'81/ 90'}
 ]);
 assert(scores.every(score=>score.top===scores[0].top));
 assert.equal(await page.$('#speaking-clock'),null);
 assert.equal(await page.evaluate(()=>window.reviewMediaCalls),0);
 assert.equal((await service.store.list('fixture')).length,1);
 assert(reviewRequests.some(request=>request[0]==='GET'&&request[1]==='/api/speaking/attempts/'+id&&request[2]==='?review=1'));
 assert(reviewRequests.every(request=>request[0]==='GET'));
 await page.locator('[data-speaking-action="list"]').click();
 await page.waitForFunction(id=>document.activeElement?.dataset.speakingFeedback===id,{},id);
 await page.locator('#speaking-library-list [data-speaking-feedback="'+id+'"]').click();
 await page.waitForSelector('.speaking-content-fallback');await page.locator('.speaking-content-fallback [data-speaking-action="submit"]').click();
 await page.waitForFunction(()=>document.getElementById('speakingPane').textContent.includes('still unavailable'));
 assert.equal(calls,2);assert.equal(await page.$eval('#speakingPane',el=>el.textContent.includes('Content review completed')),false);
 await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','practice-speaking-di-retry-'+width+'.png')});
 valid=true;await page.locator('.speaking-content-fallback [data-speaking-action="submit"]').click();
 await page.waitForFunction(()=>document.getElementById('speakingPane').textContent.includes('Content review completed'));
 if(width>=1000){
  await page.waitForFunction(()=>document.querySelectorAll('#speaking-score-cards [data-review-arc]').length===3,{timeout:4000});
  assert.deepEqual(await page.$$eval('#speaking-score-cards .speaking-score-comment',nodes=>nodes.map(n=>n.offsetHeight>0&&!!n.textContent.trim())),[true,true]);
  for(const viewport of [1365,1000]){
   await page.setViewport({width:viewport,height:768});
   const bounds=await page.evaluate(()=>{
    const box=selector=>document.querySelector(selector).getBoundingClientRect();
    const question=box('.practice-feedback-question'),answer=box('.speaking-recording-card');
    return {scores:box('.speaking-score-summary').bottom, question:question.top,
      paired:question.right<=answer.left && Math.abs(question.top-answer.top)<2};
   });
   assert.ok(bounds.scores<=bounds.question && bounds.scores<600 && bounds.paired);
  }
  await page.$eval('.speaking-score-summary',node=>node.scrollIntoView({block:'center'}));
  await page.waitForFunction(()=>document.querySelectorAll('#speaking-score-cards [data-score-visible]').length===3,{timeout:4000});
  if(process.env.REVIEW_OUTPUT){
   await new Promise(resolve=>setTimeout(resolve,2600));
   await page.screenshot({path:path.join(process.env.REVIEW_OUTPUT,'speaking-review.png')});
  }
 }
 assert.equal(calls,3);assert.equal(uploads,0);assert.deepEqual(errors,[]);
 const saved=await service.store.get('fixture',id);assert.equal(saved.result.total,3);assert.equal(saved.result.pronunciation.score,4);assert.equal(saved.result.fluency.score,4);assert.equal(saved.transcript,text);assert.deepEqual(saved.recording,recording);
});

for(const width of [1365,390])test('Read Aloud feedback measures saved pitch in semitones at '+width+'px',{timeout:45000},async t=>{
 const {createHash,randomUUID}=require('node:crypto'),delivery=require('../speaking-delivery');
 const fluencyPolicy=require('../speaking-fluency').AZURE_CONTENT_VERSION;
 const version=require('../speaking-pearson-content').SINGLE_REVIEW_VERSION;
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-prosody-browser-'));
 const app=express();let providerCalls=0,browser;
 const unexpectedProvider=async()=>{providerCalls++;throw Error('Saved review must not call a provider.');};
 const service=installSpeakingLab(app,{directory,verifyToken:token=>token==='fixture'?'fixture':null,getAccount:async()=>({}),
  deliveryAssessmentAvailable:true,transcriptionAvailable:true,azureComparisonAvailable:false,
  transcribe:unexpectedProvider,assessDelivery:unexpectedProvider,gradePearsonContent:unexpectedProvider,callModel:unexpectedProvider});
 const samples=16000*3;
 const waveform=range=>{
  const pcm=Buffer.alloc(samples*2);let phase=0;
  for(let i=0;i<samples;i++){
   const seconds=i/16000;
   phase+=2*Math.PI*(165+range*Math.sin(2*Math.PI*seconds))/16000;
   pcm.writeInt16LE(Math.round((5000+2400*Math.sin(6*Math.PI*seconds))*Math.sin(phase)),i*2);
  }
  return pcm;
 };
 const silence=Buffer.alloc(samples*2);
 const questions=require('../content/speaking-bank').questions.filter(q=>q.type==='ra'&&!q.predictionSource);
 const cases=[
  {monotone:true,pcm:silence,label:'Monotone detected'},
  {monotone:false,pcm:silence,label:'Monotone not detected'},
  {pcm:waveform(0),semitones:0},
  {pcm:waveform(42),semitones:'varied',current:true,monotone:false,label:'Monotone not detected'},
  {pcm:silence},
 ];
 for(const [index,fixture] of cases.entries()){
  const q=questions[index],wav=delivery.pcmWav(fixture.pcm),hash=createHash('sha256').update(wav).digest('hex');
  const recording={hash,mime:'audio/wav',data:wav.toString('base64')},id=fixture.id=randomUUID();
  const policy=fixture.current?delivery.PRACTICE_PROSODY_VERSION:delivery.STRICT_VERSION;
  await service.store.update('fixture',id,()=>({id,questionId:q.id,practiceMode:'timed',status:'submitted',
   startedAt:Date.now(),transcript:q.text,recording,fluencyPolicy,deliveryBandPolicy:policy,
   result:{version,recordingHash:hash,total:3,maximum:3,scoringMode:'ai',contentReview:{marks:[3]},
    deliveryComparisons:{azure:{status:'assessed',deliveryVersion:policy,
     deliveryProvider:'azure-speech-pronunciation',recordingHash:hash,prosodyLocale:'en-US',deliveryEvidence:{sufficient:true},
     pronunciation:{score:4,raw:91,prosody:73.1,monotone:fixture.monotone},fluency:{score:4,raw:93,...(fixture.current?{measure:'prosody',monotone:fixture.monotone}:{})}}}}}));
 }
 app.get('/',(_,res)=>res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/practice-studio.css"><link rel="stylesheet" href="/speaking-practice.css"><link rel="stylesheet" href="/speech-review.css"><link rel="stylesheet" href="/review-visuals.css"><script src="/review-visuals.js" defer></script></head><body><main id="speakingPane"></main><script>window.currentUserId='fixture';sessionStorage.setItem('pte_session_token','fixture');</script><script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script><script src="/speaking-start-cue.js"></script><script src="/speaking-images.js"></script><script src="/speaking-sample.js"></script><script src="/mock-speech-feedback.js"></script><script src="/speech-review.js"></script><script src="/speech-coach.js"></script><script src="/speaking-practice.js"></script><script>SpeakingPractice.open('ra');</script></body></html>`));
 app.use(express.static(path.join(root,'public'),{index:false}));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{await browser?.close();service.stopPracticeAssessments();await service.waitForAssessments();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});});
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||'/usr/bin/chromium'});
 const page=await browser.newPage();await page.setViewport({width,height:844});
 const errors=[],requests=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{
  const url=new URL(request.url());
  if(url.pathname.startsWith('/api/speaking/attempts'))requests.push([request.method(),url.pathname+url.search]);
 });
 await page.goto('http://127.0.0.1:'+server.address().port);
 for(const {id,label,current,semitones} of cases){
  await page.locator('#speaking-library-list [data-speaking-feedback="'+id+'"]').click();
  const expected=semitones==='varied'?/^Pitch variation: about [1-9]\d*\.\d semitones · Practice target 5–10 semitones/:semitones===0?/^Pitch variation: about 0\.0 semitones · Practice target 5–10 semitones/:/^We could not measure your pitch\. Replay the recording and check that your voice is clear\.$/;
  await page.waitForFunction(pattern=>new RegExp(pattern).test(document.getElementById('speaking-pitch-feedback')?.textContent||''),{},expected.source);
  if(width>=1000){
   await page.waitForFunction(n=>document.querySelectorAll('#speaking-score-cards [data-review-arc]').length===n,{timeout:4000},current?3:4);
  assert.deepEqual(await page.$$eval('#speaking-score-cards .speaking-score-comment',nodes=>nodes.map(n=>n.offsetHeight>0&&!!n.textContent.trim())),[true,true]);
   if(current&&process.env.REVIEW_OUTPUT){
    await new Promise(resolve=>setTimeout(resolve,2600));
    await page.screenshot({path:path.join(process.env.REVIEW_OUTPUT,'speaking-ra.png')});
   }
  }
  const sample="#speaking-reference-player";
  await page.waitForSelector(sample,{visible:true});
  assert.equal(await page.$$eval(sample,els=>els.length),1);
  for(const locale of ["en-us","en-gb"]){
   await page.select("#ra-sample-accent",locale);
   assert(await page.$eval(sample,(a,lang)=>a.paused&&a.src.endsWith("-"+lang+".mp3"),locale));
   await page.$eval(sample,a=>a.play());
   await page.waitForFunction(()=>document.querySelector("#speaking-reference-player").currentTime>0);
   await page.$eval(sample,a=>a.pause());
  }
  if(label)assert.match(await page.$eval(current?'.speaking-metric.fluency':'.speaking-metric.prosody',el=>el.textContent),new RegExp(label));
  assert.equal(await page.$eval((current?'.speaking-metric.fluency':'.speaking-metric.prosody')+' .speaking-metric-value',el=>el.textContent),current?'83.7/ 90':'65.8/ 90');
  assert.equal(await page.$eval('#speaking-playback audio',node=>node.paused&&node.currentTime===0),true);
  await page.waitForSelector('#speaking-speech-review canvas',{visible:true,timeout:6000});
  assert.equal(await page.$eval('.speech-review',el=>el.scrollWidth<=el.clientWidth+1),true);
  if(current){
   await page.select('.sr-compare','0');
   await page.waitForFunction(()=>document.querySelector('.sr-overlay').textContent.includes('Dotted teal'),{timeout:16000});
   await page.hover('.sr-plot canvas');
   assert.match(await page.$eval('.sr-reading',e=>e.textContent),/ s/);
   await page.select('.sr-zoom','2');
   await page.select('.sr-speed','.75');
   assert.equal(await page.$eval('#speaking-playback audio',a=>a.playbackRate),.75);
   await page.click('.sr-words button');
   await page.click('.sr-practise');
   await page.waitForSelector('.speech-exercise:not([hidden])');
   assert.equal(await page.$eval('.speech-exercise',e=>e.textContent.includes('Record practice')),true);
  }
  assert.doesNotMatch(await page.$eval('.speaking-score-summary',node=>node.textContent),/Raw Azure|\/100/);
  assert.equal(requests.filter(([,route])=>route==='/api/speaking/attempts/'+id+'/recording').length,1);
  assert(requests.some(([,route])=>route==='/api/speaking/attempts/'+id+'?review=1'));
  await page.locator('[data-speaking-action="list"]').click();
 }
 assert(requests.every(([method])=>method==='GET'));
 assert.equal(providerCalls,0);
 assert.deepEqual(errors,[]);
});

test('Speaking practice restores a failed recording upload after reload for its owner only',{timeout:45000},async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-practice-upload-'));
  const app=express(),uploads=[];
  let rejectUpload=true,browser;
  app.use(express.json());
  app.use((req,res,next)=>{
    if(req.method!=='POST'||!/^\/api\/speaking\/attempts\/[^/]+\/recording$/.test(req.path))return next();
    uploads.push(req.get('x-session-token'));
    if(rejectUpload)return res.status(503).json({error:'Connection interrupted'});
    return next();
  });
  const owners=['fixture','other'];
  const service=installSpeakingLab(app,{directory,verifyToken:token=>owners.includes(token)?token:null,getAccount:async()=>({}),
    transcriptionAvailable:false,gradePearsonContent:async()=>null,deliveryAssessmentAvailable:false,azureComparisonAvailable:false,
    callModel:async()=>{throw Error('This test must not call a scoring provider');}});
  app.get('/',(req,res)=>{
    const owner=req.query.as==='other'?'other':'fixture';
    res.type('html').send(`<!doctype html><html><head><link rel="stylesheet" href="/practice-studio.css"><link rel="stylesheet" href="/speaking-practice.css"></head><body><main id="speakingPane"></main><script>window.currentUserId='${owner}';sessionStorage.setItem('pte_session_token','${owner}');</script><script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script><script src="/speaking-start-cue.js"></script><script src="/speaking-images.js"></script><script src="/speaking-practice.js"></script><script>SpeakingPractice.open('ra',undefined,{mode:'untimed'});</script></body></html>`);
  });
  app.use(express.static(path.join(root,'public'),{index:false}));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{
    await browser?.close();await service.waitForAssessments();server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));await fs.rm(directory,{recursive:true,force:true});
  });
  browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{}),
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const page=await browser.newPage(),origin='http://127.0.0.1:'+server.address().port;
  const errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(12000);
  await page.evaluateOnNewDocument(()=>{
    window.capturedBytes=0;
    const start=MediaRecorder.prototype.start;
    MediaRecorder.prototype.start=function(...args){
      this.addEventListener('dataavailable',event=>window.capturedBytes+=event.data.size);
      return start.apply(this,args);
    };
  });
  await page.goto(origin);
  await page.locator('#speaking-library-list [data-speaking-question]').click();
  await page.locator('#speaking-ready-start').click();
  await page.waitForFunction(()=>window.capturedBytes>100);
  await page.locator('#speaking-finish').click();
  await page.waitForFunction(()=>document.getElementById('speaking-notice').textContent.includes('saved on this device'));
  const [draft]=await service.store.list('fixture');
  assert(draft&&!draft.recording);
  assert.deepEqual(uploads,['fixture']);

  rejectUpload=false;
  await page.goto(origin+'/?as=other');
  await page.waitForSelector('#speaking-library-list [data-speaking-question]');
  await page.evaluate(()=>dispatchEvent(new Event('online')));
  assert.deepEqual(await service.store.list('other'),[]);
  assert.deepEqual(uploads,['fixture']);

  await page.goto(origin);
  await page.waitForSelector('#speaking-library-list [data-speaking-question]');
  await page.evaluate(()=>{dispatchEvent(new Event('online'));dispatchEvent(new Event('online'));});
  await until(async()=>!!(await service.store.get('fixture',draft.id)).recording,'The saved browser recording did not retry after reload');
  assert.deepEqual(uploads,['fixture','fixture']);
  await page.waitForFunction(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('ipt-speaking-practice-audio',1);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,transaction=db.transaction('pending'),count=transaction.objectStore('pending').count();
      transaction.oncomplete=()=>{db.close();resolve(count.result===0);};
    };
  }));
  assert.deepEqual(errors,[]);
});

for(const width of [320,390,1365])test('Speaking saved-answer navigation preserves response identity and starts fresh on Next at '+width+'px',{timeout:45000},async t=>{
 const app=express(),requests=[];
 app.use(express.json());
 const questions=Array.from({length:5},(_,index)=>({
  id:'review-rs-'+(index+1),type:'rs',name:'Repeat Sentence',title:'Fixture '+(index+1),reference:'Fixture sentence '+(index+1),
  audioUrl:'/fixture-question.wav',instruction:'Repeat the sentence.',preparationSeconds:0,responseSeconds:15
 }));
 const [first,second,draft,unattempted]=questions;
 const recording={mime:'audio/wav'};
 const saved=(id,question,transcript,startedAt)=>({id,question,questionId:question.id,type:'rs',transcript,startedAt,status:'submitted',practiceMode:'timed',recording});
 const earlier=saved('earlier',first,'Older synthetic answer.',1);
 const latest=saved('latest',first,'Newest synthetic answer.',2);
 const adjacent=saved('adjacent',second,'Adjacent synthetic answer.',3);
 const draftAttempt={...saved('draft',draft,'Draft synthetic answer.',4),recording:null,status:'draft'};
 const attempts=[earlier,latest,adjacent,draftAttempt,{...draftAttempt,id:'first-draft',question:first,questionId:first.id}];
 const clip=require('../full-mock/recording').wav(Buffer.alloc(32000));
 app.use('/api/speaking',(req,res,next)=>{requests.push([req.method,req.path,req.query.review,req.get('x-session-token')]);next();});
 app.get('/api/speaking/catalog',(_,res)=>res.json({types:{rs:{name:'Repeat Sentence'}},questions}));
 app.get('/api/speaking/attempts',(req,res)=>res.json(req.get('x-session-token')==='fixture' ? attempts : []));
 app.get('/fixture-question.wav',(_,res)=>res.type('audio/wav').send(clip));
 app.get('/api/speaking/attempts/:id/recording',(_,res)=>res.type('audio/wav').send(clip));
 app.get('/api/speaking/attempts/:id',(req,res)=>{
  const attempt=attempts.find(item=>item.id===req.params.id);
  if(!attempt||req.get('x-session-token')!=='fixture')return res.status(404).json({error:'Saved response unavailable.'});
  res.json(attempt);
 });
 app.post('/api/speaking/attempts',(req,res)=>res.json({
  ...draftAttempt,id:req.body.id,question:questions.find(q=>q.id===req.body.questionId),questionId:req.body.questionId,transcript:'',recording:null
 }));
 app.get('/',(_,res)=>res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
  <link rel="stylesheet" href="/practice-studio.css"><link rel="stylesheet" href="/speaking-practice.css"><link rel="stylesheet" href="/question-navigation.css">
  </head><body><main id="speakingPane"></main><script>
  window.currentUserId='fixture';sessionStorage.setItem('pte_session_token','fixture');
  window.micCalls=0;window.playCalls=0;window.pauseCalls=0;
  navigator.mediaDevices.getUserMedia=async()=>{window.micCalls++;throw new DOMException('Fixture did not grant a microphone','NotAllowedError');};
  const nativePlay=HTMLMediaElement.prototype.play,nativePause=HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.play=function(){window.playCalls++;return nativePlay.call(this);};
  HTMLMediaElement.prototype.pause=function(){window.pauseCalls++;return nativePause.call(this);};
  const network=window.fetch.bind(window);
  window.fetch=(url,options)=>window.holdClip&&String(url).endsWith('/recording')
   ? new Promise(resolve=>{
    window.finishClip=()=>network(url,{...options,signal:undefined}).then(response=>{
     const read=response.blob.bind(response);
     response.blob=async()=>{const blob=await read();window.lateClipRead=true;return blob;};
     resolve(response);
    });
   }) : network(url,options);
  </script><script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script><script src="/speaking-start-cue.js"></script>
  <script src="/speaking-images.js"></script><script src="/speaking-sample.js"></script><script src="/speaking-practice.js"></script>
  <script>SpeakingPractice.open('rs');</script></body></html>`));
 app.use(express.static(path.join(root,'public'),{index:false}));
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 let browser;
 t.after(async()=>{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||'/usr/bin/chromium'});
 const page=await browser.newPage();
 await page.setViewport({width,height:844});
 page.setDefaultTimeout(10000);
 await page.goto('http://127.0.0.1:'+server.address().port);
 const next='[data-speaking-move="1"]', previous='[data-speaking-move="-1"]';
 const openFeedback=id=>page.locator('[data-speaking-feedback="'+id+'"]').click();
 const loadRecording=()=>page.locator('[data-speaking-action="load-recording"]').click();
 const waitForText=text=>page.waitForFunction(value=>document.querySelector('#speakingPane')?.textContent.includes(value),{},text);
 await waitForText('2 submitted · 1 draft · Timed practice');
 assert.equal(await page.$eval('[data-question-key="'+first.id+'"] h3',node=>node.textContent),'#1');
 await page.type('#speaking-search','#2');
 await openFeedback(adjacent.id);
 await waitForText(adjacent.transcript);
 assert.equal(await page.$eval('.practice-bank-number',node=>node.textContent),'#2');
 assert.match(await page.$eval('.practice-question-context',node=>node.textContent),/Question 1 of 1/);
 assert.deepEqual(await page.$$eval('.practice-question-actions button',buttons=>buttons.map(button=>button.textContent)),['Previous','Question list','Next','Reattempt']);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 assert.equal(await page.$eval(previous,button=>button.disabled),true);
 assert.equal(await page.$eval(next,button=>button.disabled),true);
 await page.locator('[data-speaking-action="list"]').click();
 await page.waitForFunction(id=>document.activeElement?.dataset.speakingFeedback===id,{},adjacent.id);
 assert.equal(await page.$eval('#speaking-search',input=>input.value),'#2');
 await page.$eval('#speaking-search',input=>{input.value='#999';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await page.waitForSelector('.practice-library-empty');
 assert.equal(await page.$$eval('[data-question-key]',rows=>rows.length),0);
 await page.$eval('#speaking-search',input=>{input.value='';input.dispatchEvent(new Event('input',{bubbles:true}));});
 await openFeedback(latest.id);
 await waitForText(latest.transcript);
 assert.equal(await page.$eval('.practice-bank-number',node=>node.textContent),'#1');
 assert(!requests.some(([,route])=>route.endsWith('/recording')));
 await loadRecording();
 await page.waitForSelector('#speaking-playback audio');
 await page.evaluate(()=>{window.outgoing=document.querySelector('#speaking-playback audio');});
 assert.deepEqual(await page.evaluate(()=>[window.micCalls,window.playCalls]),[0,0]);
 await page.locator('[data-speaking-action="list"]').click();
 await openFeedback(latest.id);
 await waitForText(latest.transcript);
 await openFeedback(earlier.id);
 await waitForText(earlier.transcript);
 await loadRecording();
 await page.waitForSelector('#speaking-playback audio');
 assert.deepEqual(await page.evaluate(()=>[window.micCalls,window.playCalls]),[0,0]);
 await page.$eval('#speaking-playback audio',player=>player.play());
 assert(requests.some(([method,route])=>method==='GET'&&route==='/attempts/'+earlier.id+'/recording'));
 await page.evaluate(()=>{window.holdClip=true;});
 await page.locator('[data-speaking-action="list"]').click();
 await openFeedback(adjacent.id);
 await waitForText(adjacent.transcript);
 await loadRecording();
 await page.waitForFunction(()=>typeof window.finishClip==='function');
 await page.evaluate(async ({target,id})=>{
  await SpeakingPractice.open('rs',target,{attemptId:id,feedback:true});
 },{target:first.id,id:adjacent.id});
 await waitForText('This saved response is unavailable for this question.');
 assert(await page.$eval('#speakingPane',node=>node.textContent.includes('Adjacent synthetic answer.')));
 await page.evaluate(async()=>{
  window.currentUserId='another-fixture';sessionStorage.setItem('pte_session_token','another-fixture');
  await SpeakingPractice.open('rs');
  window.finishClip();
 });
 await page.waitForSelector('#speaking-library-list');
 await page.waitForFunction(()=>window.lateClipRead===true);
 assert.equal(await page.$('#speaking-playback audio'),null);
 assert.equal(await page.$('[data-speaking-feedback]'),null);
 assert.deepEqual(await page.evaluate(()=>[window.micCalls,window.playCalls]),[0,1]);
 assert(requests.every(([method])=>method==='GET'));
 assert(requests.filter(([,route])=>/^\/attempts\/[^/]+$/.test(route)).every(([, ,review])=>review==='1'));
 await page.evaluate(async()=>{
  window.holdClip=false;window.currentUserId='fixture';sessionStorage.setItem('pte_session_token','fixture');
  await SpeakingPractice.open('rs');
 });
 await openFeedback(latest.id);
 await waitForText(latest.transcript);
 await loadRecording();
 await page.waitForSelector('#speaking-playback audio');
 await page.evaluate(selector=>{window.outgoing=document.querySelector('#speaking-playback audio');const button=document.querySelector(selector);button.click();button.click();},next);
 await page.waitForFunction(()=>window.micCalls===1);
 assert.equal(await page.$eval('.practice-bank-number',node=>node.textContent),'#2');
 assert(await page.$('#speaking-clock'));
 assert(await page.evaluate(()=>window.outgoing.paused&&window.pauseCalls>0));
 assert(!(await page.$eval('#speakingPane',node=>node.textContent)).includes(adjacent.transcript));
 await page.waitForSelector('[data-speaking-feedback="adjacent"]');
 assert.equal(requests.filter(([method,route])=>method==='POST'&&route==='/attempts').length,1);
 assert.equal(requests.filter(([method,route])=>method==='POST'&&route!=='/attempts').length,0);
});

for (const width of [390,1365]) test('Read Aloud sample before individual practice and direct timed entry at '+width+'px',{timeout:45000},async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ra-preview-'));
 const app=express();
 app.use(express.json());
 const writes=[];
 app.use((req,res,next)=>{if(req.method==='POST')writes.push(req.path);next();});
 installSpeakingLab(app,{directory,verifyToken:token=>token==='fixture'?'fixture':null,getAccount:async()=>({})});
 app.get('/',(_,res)=>res.type('html').send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
 <link rel="stylesheet" href="/practice-studio.css"><link rel="stylesheet" href="/speaking-practice.css">
 <main id="speakingPane"></main><script>window.currentUserId='fixture';sessionStorage.setItem('pte_session_token','fixture');</script>
 <script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script>
 <script src="/speaking-start-cue.js"></script><script src="/speaking-images.js"></script><script src="/speaking-sample.js"></script><script src="/speaking-practice.js"></script>
 <script>SpeakingPractice.open('ra',null,{mode:location.search==='?timed'?'timed':'untimed'})</script>`));
 app.use(express.static(path.join(root,'public')));
 const server=app.listen(0,'127.0.0.1');
 let browser;
 t.after(async()=>{await browser?.close();server.closeAllConnections();server.close();await fs.rm(directory,{recursive:true,force:true});});
 await new Promise(resolve=>server.once('listening',resolve));
 browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH});
 const page=await browser.newPage();
 await page.setViewport({width,height:820});
 page.setDefaultTimeout(6000);
 await page.evaluateOnNewDocument(()=>{
  window.micCalls=0;
  navigator.mediaDevices.getUserMedia=async()=>{micCalls++;throw Error('No microphone');};
  const NativeAudio=Audio;
  window.Audio=function(src){return window.clip=new NativeAudio(src);};
  window.playModelAudio=({word},status,button,done)=>{window.modelWord=word;return ()=>{window.modelWord=null;done();};};
  Object.defineProperty(window,'speechSynthesis',{value:{
   getVoices:()=>[{lang:'en-IN'},{lang:'en-US'},{lang:'hi-IN'}],
   speak:u=>window.spoken=u,cancel:()=>window.spoken=null
  }});
  window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
 });
 const origin='http://127.0.0.1:'+server.address().port;
 const click=selector=>page.locator(selector).click();
 await page.goto(origin+'/?timed');
 await click('[data-speaking-question="ra-1"]');
 await page.waitForFunction(()=>window.micCalls===1);
 await page.waitForSelector('#speaking-live-passage');
 assert.equal(await page.$('[data-ra-start], [data-ra-preview], .ra-preview'),null);
 assert.deepEqual(writes,['/api/speaking/attempts']);
 await page.goto(origin);
 writes.length=0;
 await page.waitForSelector('#speaking-library-list [data-speaking-question]');
 assert.equal(await page.$('[data-ra-preview]'),null);
 await click('[data-speaking-question="ra-1"]');
 await page.waitForSelector('[data-ra-preview="ra-1"]');
 assert.equal(await page.$('[data-ra-start]'),null);
 assert.equal(await page.$eval('#speaking-clock',e=>e.textContent),'Untimed');
 await page.waitForSelector("#speaking-ready-start",{visible:true});
 await click('[data-speaking-move="1"]');
 await page.waitForSelector('[data-ra-preview="ra-2"]');
 await click('[data-speaking-move="-1"]');
 await page.waitForSelector('[data-ra-preview="ra-1"]');
 const beforePreview=writes.slice();
 await click('[data-practice-question] [data-ra-preview="ra-1"]');
 assert.equal(await page.$('[data-ra-start]'),null);
 await click('.ra-preview [data-listen]');
 await page.waitForFunction(()=>window.clip?.currentTime>0);
 assert.match(await page.evaluate(()=>clip.src),/ra-1-en-us\.mp3$/);
 assert(await page.$eval('.ra-preview',el=>el.scrollWidth<=el.clientWidth));
 await page.select('.ra-preview [name=rate]','0.75');
 assert(await page.evaluate(()=>clip.paused));
 await click('.ra-preview [data-listen]');
 assert.equal(await page.evaluate(()=>clip.playbackRate),0.75);
 await page.select('.ra-preview [name=accent]','en-gb');
 await click('.ra-preview [data-listen]');
 await page.waitForFunction(()=>clip.currentTime>0);
 assert.match(await page.evaluate(()=>clip.src),/ra-1-en-gb\.mp3$/);
 await page.select('.ra-preview [name=accent]','en-in');
 await click('.ra-preview [data-listen]');
 assert.equal(await page.evaluate(()=>spoken.lang),'en-IN');
 await click('.ra-preview [data-speaking-pronounce]');
 assert.equal(await page.evaluate(()=>modelWord),await page.$eval('.ra-preview [data-speaking-pronounce]',b=>b.dataset.word||b.textContent.trim()));
 await page.keyboard.press('Escape');
 assert.equal(await page.evaluate(()=>spoken),null);
 assert.equal(await page.evaluate(()=>modelWord),null);
 await click('[data-ra-preview="ra-1"]');
 await click('.ra-preview [data-listen]');
 await page.waitForFunction(()=>clip.currentTime>0);
 assert.equal(await page.evaluate(()=>micCalls),0);
 assert.deepEqual(writes,beforePreview);
 await click('.ra-preview [data-close]');
 await page.waitForSelector('.ra-preview',{hidden:true});
 await page.waitForSelector('#speaking-ready-start',{visible:true});
 const hints='.speaking-hints';
 const keyWord='#speaking-live-passage [data-key-word]';
 assert.equal(await page.$eval(hints,b=>b.ariaPressed),'false');
 assert.equal(await page.$eval(keyWord,b=>getComputedStyle(b).textDecorationLine),'none');
 await click(hints);
 assert.equal(await page.$eval(keyWord,b=>getComputedStyle(b).textDecorationLine),'underline');
 assert.equal(await page.evaluate(()=>localStorage.getItem('ipt-ra-emphasis:fixture')),'on');
 await click(hints);
 assert.equal(await page.$eval(hints,b=>b.ariaPressed),'false');
 assert.equal(await page.$('.ra-preview'),null);
 assert(await page.evaluate(()=>clip.paused));
 assert.deepEqual(writes,beforePreview);
 await click('#speaking-ready-start');
 await page.waitForFunction(()=>window.micCalls===1);
});

test('Read Aloud keeps disabled passage words at full contrast during recording and review',async t=>{
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 const word='<button data-speaking-pronounce data-key-word>Digital</button>';
 await page.setContent('<main id="speakingPane"><div class="speaking-workspace practice-studio">'+
   '<div class="speaking-card speaking-prompt"><div id="speaking-live-passage" class="speaking-read-aloud-passage">'+word+'</div></div>'+
   '<section class="practice-feedback-question"><p class="speaking-review-prompt">'+word+'</p></section>'+
   '<button disabled id="control">Submit</button></div></main>');
 for(const file of ['portal-workspace.css','speaking-practice.css','practice-studio.css'])await page.addStyleTag({path:path.join(__dirname,'../public',file)});
 for(const width of [390,1365]){
   await page.setViewport({width,height:850});
   for(const disabled of [false,true,false]){
     const state=await page.$$eval('[data-speaking-pronounce]',(words,disabled)=>words.map(word=>{
       word.disabled=disabled;
       const style=getComputedStyle(word);
       return [style.opacity,style.color===getComputedStyle(word.parentElement).color,word.matches(':disabled')];
     }),disabled);
     assert.deepEqual(state,[[ '1',true,disabled ],[ '1',true,disabled ]]);
   }
   assert.equal(await page.$eval('#control',b=>getComputedStyle(b).opacity),'0.5');
 }
});
