'use strict';
const newReadAloud = require('../content/ra-original-20261125.json');
const newRepeatSentences = require('../content/user-rs-20261125.json');
const bookletReadAloud = require('../content/user-ra-pte-nepal-20261122.json');
const bookletRepeatSentences = require('../content/user-rs-pte-nepal-20261122.json');
const bookletLectures = require('../content/user-rl-pte-nepal-20261122.json');
const bookletDiscussions = require('../content/user-sgd-pte-nepal-20261122.json');
const bookletImages = require('../content/di-user-predictions.json').filter(q=>q.id.startsWith('di-user-20261125'));
const bookletSituations = require('../content/user-rts-pte-nepal-20261122.json');
const addedPracticeCount = require('../content/user-rts-20261124.json').length
  + require('../content/user-sgd-20261124.json').length + bookletSituations.length + bookletLectures.length + bookletDiscussions.length;
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const bank=require('../content/speaking-bank'),scoring=require('../speaking-scoring'),delivery=require('../speaking-delivery'),{installSpeakingLab,transcribeRecording,question}=require('../speaking-lab');
const {createStore}=require('../writing-lab-store'),localEngine=require('../local-scoring-engine');
test('Speaking questions include the original situation practice set, samples and verified audio',()=>{
  assert.deepEqual(require('../scripts/validate-speaking-content').validate(),{questions:bank.questions.length,recordings:146+addedPracticeCount+newRepeatSentences.length+bookletRepeatSentences.length});
  assert(!bank.types.asq);assert.equal(new Set(bank.questions.map(q=>q.sample)).size,bank.questions.length);
  for(const q of bank.questions.filter(q=>q.type==='sgd'))assert.equal(new Set(q.turns.map(t=>t[0])).size,3);
});
test('Read Aloud checks omissions, insertions and replacements without inventing a delivery score',()=>{
  const q={type:'ra',text:'Trees shade streets and protect wildlife.'};
  const perfect=scoring.exact(q,'Trees shade streets and protect wildlife!');assert.equal(perfect.total,6);
  const edited=scoring.exact(q,'Trees shade roads and protect');assert.equal(edited.total,4);
  assert.equal(edited.changes.filter(c=>c.kind==='replacement').length,1);assert.equal(edited.changes.filter(c=>c.kind==='omission').length,1);
  assert.equal(scoring.exact(q,'Trees shade streets and protect wildlife today').total,5);
  assert.equal(scoring.exact(q,'').total,0);assert.equal(perfect.pronunciation,null);assert.equal(perfect.fluency,null);assert.equal(perfect.score90,undefined);
});
test('Repeat Sentence uses ordered content and ignores filler and peripheral material',()=>{
  const q=bank.questions.find(q=>q.type==='rs');
  assert.equal(scoring.exact(q,q.text).total,3);
  assert.equal(scoring.exact(q,'um '+q.text+' thank you').total,3);
  const words=scoring.tokens(q.text);
  assert.equal(scoring.exact(q,words.slice(0,7).join(' ')).total,2);
  assert.equal(scoring.exact(q,words.slice(0,3).join(' ')).total,1);
  assert.equal(scoring.exact(q,'library').total,0);
  assert(scoring.exact(q,words.reverse().join(' ')).total<3);
});
const {developedReview}=require('./helpers/rts-review');
function modelResult(q,text) {
  if(q.type==='rts')return developedReview(text);
  return {total:6,overview:'The response develops the main ideas accurately and connects them well.',strengths:['The main topic is clear.'],improvements:['Keep the important ideas connected.'],coverage:q.facts.map((point,i)=>({point:i,status:'covered',evidence:text.slice(0,20),feedback:'This relevant idea is represented in the response.'})),
  ...(['rl','sgd'].includes(q.type)?{summaryAssessment:{responseForm:'connected',mainMessageAccurate:true,relationshipsClear:true,sufficientSubstance:true,mostlyAccurate:true,materialMeaningChange:false,speakerAttributionClear:true,evidence:text.split('. ')[0],reason:'The main ideas are connected with useful support.'}}:{})};}
test('Meaning feedback validates every coverage item and rejects invented student quotations',async()=>{
  for(const q of bank.questions.filter(q=>q.facts)) {
    const r=await scoring.grade(q,q.sample,async prompt=>{assert(prompt.includes('CONTENT ONLY'));assert(prompt.includes('Never score or comment on pronunciation'));return modelResult(q,q.sample);});
    assert.equal(r.total,6);assert.equal(r.maximum,6);if(q.type==='rts'){assert.equal(r.coverage,undefined);assert.equal(r.communicationAssessment.level,'developed');}else assert.equal(r.coverage.length,q.facts.length);assert.equal(r.fluency,null);
  }
  const q=bank.questions.find(q=>q.type==='di'),raw=modelResult(q,q.sample);raw.coverage[0].evidence='invented student quotation';
  assert.throws(()=>scoring.normalize(q,q.sample,raw),/Unsupported/);
  assert.equal((await scoring.grade(q,'',()=>{throw Error('Must not call AI');})).total,0);
});
test('Describe Image does not require arithmetic that is not printed in the visual',()=>{
  const q=bank.questions.find(q=>q.title==='Getting to campus');
  assert(q);assert.equal(q.facts.some(f=>/400/.test(f)),false);assert.equal(/400/.test(q.sample),false);
  const p=scoring.prompt(q,q.sample);assert.match(p,/Do NOT penalise a student for failing to calculate or mention a total/);assert.match(p,/response time is only 40 seconds/);
});

test('Delivery feedback includes actionable coaching and filters noisy numeric/function-word practice tokens',()=>{
  const evidence={sufficient:true,durationSeconds:39,spokenWords:70};
  const r=delivery.aggregate([{accuracy:95,fluency:90,prosody:69,weight:39,words:[
    {word:'for',accuracy:4,errorType:'Mispronunciation'},{word:'120',accuracy:17,errorType:'Mispronunciation'},{word:'transport',accuracy:62,errorType:'Mispronunciation'}
  ]}],{evidence,questionType:'di'});
  assert.equal(r.pronunciation.score,4);assert.equal(r.fluency.score,4);
  assert.match(r.pronunciation.coaching,/Check transport in the recording.*isolated|Check transport in the recording.*optional/i);
  assert.match(r.fluency.coaching,/meaning groups|steady pace|pause/i);
  assert.deepEqual(r.pronunciation.words.map(w=>w.word),['transport']);
});

test('Prompt transcripts, content keys and samples stay hidden until submission',()=>{
  for(const q of bank.questions) {
    const publicQ=question(q);assert.equal(publicQ.sample,undefined);assert.equal(publicQ.facts,undefined);assert.equal(publicQ.visual,undefined);
    if(['rs','rl','sgd'].includes(q.type))assert.equal(publicQ.text,undefined);
    assert.equal(question(q,true).sample,q.type==='di'?require('../speaking-practice-image-feedback').example(q):q.sample);
  }
});
test('AI quotations tolerate typography differences but preserve the original student evidence',()=>{
  const q={facts:['Household electricity use']};
  const text='The household’s electricity use is “high”.  Heating accounts for 40 percent.';
  const raw={total:5,overview:'The main feature is accurately described.',strengths:['Correct main feature.'],improvements:[],coverage:[{point:0,status:'covered',evidence:'The household\'s electricity use is "high". Heating accounts for 40 percent.',feedback:'You identify the main feature.'}]};
  assert.equal(scoring.normalize(q,text,raw).coverage[0].evidence,text);
  raw.coverage[0].evidence='The household\'s electricity use is "low".';
  assert.throws(()=>scoring.normalize(q,text,raw),/Unsupported assessment evidence/);
});
test('Exact chart graphics have labels and values rather than generated-image guesses',()=>{
  const {render}=require('../speaking-visuals');
  for(const q of bank.questions.filter(q=>q.visual&&!q.imageUrl)) {
    const svg=render(q.visual);assert(svg.startsWith('<svg'));assert(svg.includes(q.visual.title));assert(!/NaN|undefined/.test(svg));
    if(q.visual.kind==='pie')q.visual.values.forEach(value=>assert(svg.includes(value+'%')));
  }
});
test('Transcription uploads audio only, never the reference text, and fails clearly without configuration',async()=>{
  const recording={mime:'audio/webm',data:Buffer.alloc(200).toString('base64')};
  await assert.rejects(transcribeRecording(recording,{apiKey:''}),/not configured/);
  const text=await transcribeRecording(recording,{apiKey:'test-only',fetch:async(url,args)=>{assert(url.endsWith('/audio/transcriptions'));assert.equal(args.body.get('prompt'),null);assert.equal(args.body.get('language'),'en');assert.equal(args.body.get('file').type,'audio/webm');return {ok:true,json:async()=>({text:'The words actually spoken.'})};}});
  assert.equal(text,'The words actually spoken.');
  await assert.rejects(transcribeRecording(recording,{apiKey:'test-only',fetch:async()=>({ok:false,json:async()=>({})})}),/recording is saved/);
});
test('Azure delivery accepts the regional endpoint shown by the portal and normalises it to Speech STT',()=>{
  const env={AZURE_SPEECH_KEY:'test',AZURE_SPEECH_ENDPOINT:'https://australiaeast.api.cognitive.microsoft.com/'};
  assert.equal(delivery.endpointFromEnv(env),'https://australiaeast.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1');
  const summary=delivery.configurationSummary(env);assert.equal(summary.configured,true);assert.equal(summary.endpointHost,'australiaeast.stt.speech.microsoft.com');assert.equal(summary.locale,'en-AU');
});

test('Short incomplete Read Aloud responses do not receive misleading pronunciation or fluency bands',()=>{
  const question={type:'ra',text:'Urban parks provide shade absorb rainwater create habitats and improve city life for local residents.'};
  const evidence=delivery.deliveryEvidence(question,'Urban parks provide shade',3);
  assert.equal(evidence.sufficient,false);assert(evidence.coverage<35);
  const result=delivery.aggregate([{accuracy:89,fluency:100,prosody:81,pronScore:88,weight:3,words:[]}],{evidence});
  assert.equal(result.pronunciation.score,null);assert.equal(result.fluency.score,null);
  assert.match(result.deliveryStatus,/Not enough speech/);assert.equal(result.deliveryEvidence.spokenWords,4);
});

test('All six speaking tasks use trait-specific bands while earlier policies retain their bands',()=>{
  const pronunciation={trait:'pronunciation',type:'di'},fluency={trait:'fluency',type:'di'};
  for(const [raw,expected] of [[97,5],[96.9,4],[94,4],[93.9,3],[84,3],[83.9,2],[75,2],[74.9,1],[40,1],[39.9,0]])
    assert.equal(delivery.band5(raw,delivery.VERSION,pronunciation),expected,`pronunciation raw ${raw}`);
  for(const [raw,expected] of [[94,5],[93.9,4],[89,4],[88.9,3],[84,3],[83.9,2],[75,2],[74.9,1],[40,1],[39.9,0]])
    assert.equal(delivery.band5(raw,delivery.VERSION,fluency),expected,`fluency raw ${raw}`);
  for(const type of ['ra','rs','di','rl','sgd','rts']){
    assert.equal(delivery.band5(94,delivery.VERSION,{trait:'pronunciation',type}),4);
    assert.equal(delivery.band5(89,delivery.VERSION,{trait:'fluency',type}),4);
  }
  for(const type of ['ra','rs'])assert.equal(delivery.band5(94,delivery.FREE_RESPONSE_VERSION,{trait:'pronunciation',type}),5);
  assert.equal(delivery.band5(94,delivery.FREE_RESPONSE_VERSION,{trait:'pronunciation',type:'di'}),4);
  for(const type of ['ra','rs','di','rl','sgd','rts'])for(const trait of ['pronunciation','fluency'])for(let raw=0;raw<=1000;raw++){
    const value=raw/10;
    assert(delivery.band5(value,delivery.VERSION,{trait,type})<=delivery.band5(value,delivery.FREE_RESPONSE_VERSION,{trait,type}));
  }
  assert.equal(delivery.band5(84,delivery.PREVIOUS_VERSION),4);
  assert.equal(delivery.band5(72,delivery.PREVIOUS_VERSION),3);
  assert.equal(delivery.band5(58,delivery.PREVIOUS_VERSION),2);
  assert.throws(()=>delivery.band5(84,'unknown-policy'),/Unknown Azure delivery calibration/);
  const evidence={sufficient:true,durationSeconds:20,spokenWords:20};
  const current=delivery.aggregate([{accuracy:94,fluency:90,weight:20,words:[]}],{evidence,questionType:'di'});
  assert.equal(current.pronunciation.score,4);
  assert.equal(current.fluency.score,4);
  const saved=delivery.aggregate([{accuracy:94,fluency:90,weight:20,words:[]}],{evidence,questionType:'di',bandPolicy:delivery.PREVIOUS_VERSION});
  assert.equal(saved.pronunciation.score,5);
  assert.equal(saved.fluency.score,4);
  assert.equal(saved.deliveryVersion,delivery.PREVIOUS_VERSION);
  const lower=delivery.aggregate([{accuracy:88,fluency:90,weight:20,words:[]}],{evidence,questionType:'di'});
  assert.equal(lower.pronunciation.score,3);
  const native={version:'whole-audio',pronunciation:{raw:94,score:5},fluency:{raw:90,score:4}};
  const revised=delivery.reband(native,{questionType:'di',bandPolicy:delivery.VERSION});
  assert.deepEqual([revised.pronunciation.score,revised.fluency.score],[4,4]);
  assert.deepEqual([native.pronunciation.score,native.fluency.score],[5,4]);
  assert.equal(delivery.reband(native,{questionType:'di',bandPolicy:delivery.PREVIOUS_VERSION}).pronunciation.score,5);
  assert.equal(delivery.descriptor('pronunciation',4),'Advanced');assert.equal(delivery.descriptor('fluency',3),'Good');
});

test('Open speaking tasks need enough speech before delivery bands are shown',()=>{
  assert.equal(delivery.deliveryEvidence({type:'di'},'The chart shows prices rising quickly.',4.5).sufficient,false);
  assert.equal(delivery.deliveryEvidence({type:'di'},'The chart shows prices rising quickly across all five categories during the year.',8).sufficient,true);
});

test('A sufficiently complete Read Aloud can receive delivery bands independently from content',()=>{
  const text='Urban parks provide shade absorb rainwater create habitats and improve city life for local residents throughout the year.';
  const evidence=delivery.deliveryEvidence({type:'ra',text},text,18);
  assert.equal(evidence.sufficient,true);assert.equal(evidence.coverage,100);
  const result=delivery.aggregate([{accuracy:86,fluency:82,prosody:78,weight:18,words:[]}],{evidence});
  assert.equal(result.pronunciation.score,4);assert.equal(result.pronunciation.descriptor,'Advanced');assert.equal(result.fluency.score,3);assert.equal(result.fluency.descriptor,'Good');
});

test('Audio delivery parses Azure pronunciation data and maps it to PTE-style /5 practice scores',async()=>{
  const raw={Duration:250000000,NBest:[{PronunciationAssessment:{AccuracyScore:86,FluencyScore:82,ProsodyScore:78,PronScore:84},Words:[
    {Word:'environmental',PronunciationAssessment:{AccuracyScore:61,ErrorType:'Mispronunciation'}},
    {Word:'research',PronunciationAssessment:{AccuracyScore:91,ErrorType:'None'}}
  ]}]};
  const parsed=delivery.extractAssessment(raw);assert.equal(parsed.accuracy,86);assert.equal(parsed.fluency,82);assert.equal(parsed.words[0].word,'environmental');
  const combined=delivery.aggregate([{...parsed,weight:25}]);
  assert.equal(combined.pronunciation.pronScore,84);
  assert.equal(combined.pronunciation.score,4);assert.equal(combined.pronunciation.maximum,5);assert.equal(combined.pronunciation.descriptor,'Advanced');assert.equal(combined.fluency.score,3);assert.equal(combined.fluency.descriptor,'Good');assert.equal(combined.pronunciation.words.length,1);
  let sent;
  const assessed=await delivery.azureAssess(Buffer.alloc(100), 'The full scripted reference.', {apiKey:'azure-test',endpoint:'https://example.cognitiveservices.azure.com/stt/speech/recognition/conversation/cognitiveservices/v1',locale:'en-AU',scripted:true,request:async(url,args)=>{
    sent={url,args};return {ok:true,json:async()=>raw};
  }});
  const config=JSON.parse(Buffer.from(sent.args.headers['Pronunciation-Assessment'],'base64').toString('utf8'));
  assert.equal(config.ReferenceText,'The full scripted reference.');assert.equal(config.Dimension,'Comprehensive');assert.equal(config.EnableProsodyAssessment,'True');assert.equal(config.EnableMiscue,true);assert.match(sent.url,/language=en-AU/);assert.equal(assessed.prosody,78);
});

test('Attempt tables are namespaced and cannot accept an arbitrary SQL identifier',()=>{
  assert.throws(()=>createStore(null,'/unused',{table:'accounts'}),/Invalid attempt table/);
});
test('Speaking API preserves private recordings, transcript revisions and legacy assessment retries',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'speaking-test-')),app=require('express')();app.use(require('express').json());let failModel=false,failDelivery=false;
  const deliveryResult={deliveryVersion:delivery.VERSION,pronunciation:{score:4,maximum:5,raw:84,accuracy:86,prosody:78,words:[{word:'environmental',accuracy:61,errorType:'Mispronunciation'}]},fluency:{score:4,maximum:5,raw:82},deliveryStatus:'Audio assessed — PTE-style practice estimate',deliveryAssessment:'Independent practice estimate from the saved recording; not Pearson scoring.',deliveryProvider:'azure-speech-pronunciation'};
  const {store}=installSpeakingLab(app,{directory,verifyToken:t=>['alice','bob'].includes(t)||/^import-\d+$/.test(t)?t:null,getAccount:async()=>({}),transcriptionAvailable:true,deliveryAssessmentAvailable:true,
    transcribe:async()=>bank.questions[0].text,assessDelivery:async()=>{if(failDelivery)throw Error('azure offline');return deliveryResult;},callModel:async (prompt,context)=>{if(failModel)throw Error('offline');if(context?.contentPolicy===require('../describe-image-academy').VERSION)return {judgment:{score:6,relevance:'image-specific',accuracy:'accurate',requiredEvidence:{quote:context.transcript.slice(0,400),factIndices:[0],kind:'relationship'},otherEvidence:[],scoreImpact:null},reason:'The connected sample explains the main features.',nextStep:'Keep the connected comparisons.'};const data=JSON.parse(prompt.split('DATA=')[1]);return modelResult({type:data.type,facts:data.facts||[]},data.student);}});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await fs.rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  async function request(route,body,user='alice',raw=false) {const r=await fetch(base+'/api/speaking'+route,{method:body===undefined?'GET':'POST',headers:{'x-session-token':user,'Content-Type':raw?'audio/webm':'application/json'},body:body===undefined?undefined:raw?body:JSON.stringify(body)});return {status:r.status,body:await r.json()};}
  const legacy=(attemptId,user='alice')=>store.update(user,attemptId,saved=>({...saved,fluencyPolicy:undefined}));
  const catalog=await request('/catalog',undefined,'');assert.equal(catalog.body.questions.length,bank.questions.length-1);
  assert.deepEqual(catalog.body.questions.filter(q=>q.id.startsWith('ra-original-20261125-')).map(({id,title})=>({id,title})),newReadAloud.map(({id,title})=>({id,title})));
  assert.deepEqual(catalog.body.questions.filter(q=>q.id.startsWith('rs-user-20261125-')&&!q.id.startsWith('rs-user-20261125-booklet-')).map(({id,title})=>({id,title})),newRepeatSentences.map(({id,title})=>({id,title})));
  const rtsRows = catalog.body.questions.filter(q=>q.id.startsWith('rts-user-20261125-booklet-'));
  assert.deepEqual(rtsRows.map(({id,title})=>({id,title})),bookletSituations.map(({id,title})=>({id,title:title+' · AI practice narration'})));
  assert(rtsRows.every(q=>require('../public/practice-studio').isNewQuestion(q,Date.parse('2026-11-25T20:00Z'))));
  const situation = bookletSituations.find(q=>q.source.sourceNumber===77);
  const situationUser = 'import-2026112577';
  const situationAttempt = await request('/attempts',{id:crypto.randomUUID(),questionId:situation.id},situationUser);
  assert.equal(situationAttempt.status,200);
  assert.equal(situationAttempt.body.question.text,situation.text);
  assert.equal(situationAttempt.body.question.preparation,10);
  assert.equal(situationAttempt.body.question.seconds,40);
  const narration = await fetch(base+situationAttempt.body.question.audioUrl);
  assert.equal(narration.status,200);
  const narrationDigest = crypto.createHash('sha256').update(Buffer.from(await narration.arrayBuffer())).digest('hex');
  assert.equal(narrationDigest,require('../rts-prompts').audioEntry(bank.questions.find(q=>q.id===situation.id)).audioSha256);
  const situationRoute = '/attempts/'+situationAttempt.body.id;
  assert.equal((await request(situationRoute+'/transcript',{text:situation.sample,revision:0},situationUser)).status,200);
  assert.equal((await request(situationRoute,undefined,situationUser)).body.transcript,situation.sample);
  assert(!catalog.body.questions.some(q=>q.id==='di-pred-3001369'));
  for(const id of ['di-pred-3001061','di-pred-3000234','di-pred-3001369-labelled'])assert(catalog.body.questions.some(q=>q.id===id));
  assert.deepEqual(catalog.body.questions.filter(q=>q.type==='di'&&!q.predictionSource).map(q=>q.imageCategory),['bar','pie','line','table','process','diagram']);
  assert(catalog.body.questions.every(q=>!q.visual&&!q.facts&&!q.sample));
  const {isNewQuestion}=require('../public/practice-studio');
  for (const q of [...bookletLectures, ...bookletDiscussions]) {
    const row=catalog.body.questions.find(item=>item.id===q.id);
    assert(row,q.id);
    assert(isNewQuestion(row,Date.parse('2026-11-25T12:00:00Z')),q.id+' New badge');
  }
  for (const q of [bookletLectures[0],bookletDiscussions[0]]) {
    const testUser=q.type==='rl'?'import-2026112503':'import-2026112504';
    const started=await request('/attempts',{id:crypto.randomUUID(),questionId:q.id},testUser);
    assert.equal(started.status,200);
    assert.equal(started.body.question.preparation,10);
    assert.equal(started.body.question.seconds,q.type==='rl'?40:120);
    const recording=await fetch(base+started.body.question.audioUrl,{headers:{Range:'bytes=0-1023'}});
    assert.equal(recording.status,206);
    const expected=await fs.readFile(path.join(__dirname,'../content/speaking-audio',q.id+'.mp3'));
    assert.deepEqual(Buffer.from(await recording.arrayBuffer()),expected.subarray(0,1024));
    const route='/attempts/'+started.body.id;
    await legacy(started.body.id,testUser);
    assert.equal((await request(route+'/transcript',{text:q.sample,revision:0},testUser)).status,200);
    const submitted=await request(route+'/submit',{},testUser);
    assert.equal(submitted.status,200);
    assert.equal(submitted.body.question.sample,q.sample);
    assert.deepEqual(submitted.body.question.facts,q.facts);
  }
  for (const q of [bookletReadAloud[0],bookletImages[0]]) {
    const testUser=q.type==='ra'?'import-2026112501':'import-2026112502';
    const visible=catalog.body.questions.find(row=>row.id===q.id);
    assert(visible,q.id);
    assert(require('../public/practice-studio').isNewQuestion(visible,Date.parse('2026-11-25T20:00Z')));
    const started=await request('/attempts',{id:crypto.randomUUID(),questionId:q.id},testUser);
    assert.equal(started.status,200);
    if(q.type==='ra')assert.equal(started.body.question.text,q.text);
    else assert.equal(started.body.question.imageUrl,q.imageUrl);
    const route='/attempts/'+started.body.id;
    const saved=await request(route+'/transcript',{text:'Synthetic booklet response.',revision:0},testUser);
    assert.equal(saved.status,200);
    assert.equal((await request(route,undefined,testUser)).body.transcript,'Synthetic booklet response.');
  }

  for(const q of [bookletRepeatSentences[0],bookletRepeatSentences.find(row=>row.source.originalTask==='Read Aloud')]) {
    const visible=catalog.body.questions.find(row=>row.id===q.id);
    assert(visible,q.id);
    assert(require('../public/practice-studio').isNewQuestion(visible,Date.parse('2026-11-25T20:00Z')));
    const started=await request('/attempts',{id:crypto.randomUUID(),questionId:q.id},'import-2026112503');
    assert.equal(started.status,200);
    assert.match(started.body.question.audioUrl,new RegExp('/'+q.id+'\\.mp3'));
    assert.equal(started.body.question.seconds,15);
    const audio=await fetch(base+started.body.question.audioUrl);
    assert.equal(audio.status,200);
    const entry=require('../content/speaking-audio-manifest')()[q.id];
    assert.equal(crypto.createHash('sha256').update(Buffer.from(await audio.arrayBuffer())).digest('hex'),entry.audioSha256);
  }
  const imported=require('../content/di-import-20261117.json');
  for(const row of imported.entries){
    const visible=catalog.body.questions.find(q=>q.id===row.id),testUser='import-'+row.collectionNumber;
    if(row.status!=='available'){
      assert.equal(visible,undefined);
      assert.equal((await request('/attempts',{id:crypto.randomUUID(),questionId:row.id},testUser)).status,422);
      continue;
    }
    assert(visible,row.id+' catalogue visibility');
    const started=await request('/attempts',{id:crypto.randomUUID(),questionId:row.id},testUser);assert.equal(started.status,200);assert.equal(started.body.question.imageUrl,row.imageUrl);assert.equal(started.body.question.displayImageUrl,row.displayImageUrl);
    assert.equal(started.body.question.preparation,25);assert.equal(started.body.question.seconds,40);
    const saved=await request('/attempts/'+started.body.id+'/transcript',{text:'A saved practice response.',revision:0},testUser);
    assert.equal(saved.status,200);assert.equal(saved.body.transcript,'A saved practice response.');
    assert.equal((await request('/attempts/'+started.body.id,undefined,testUser)).body.question.imageUrl,row.imageUrl);
  }

  assert.equal((await request('/attempts',undefined,'')).status,401);
  const id=crypto.randomUUID(),q=bank.questions[0];
  let a=(await request('/attempts',{id,questionId:q.id})).body;assert.equal(a.status,'draft');assert.equal(a.question.sample,undefined);
  await legacy(id);
  assert.equal((await request('/attempts/'+id,undefined,'bob')).status,404);
  a=(await request('/attempts/'+id+'/recording',Buffer.alloc(200,3),'alice',true)).body;assert.equal(a.recording.bytes,200);assert.equal(a.recording.data,undefined);
  assert.equal((await request('/attempts/'+id+'/recording',Buffer.alloc(200,4),'alice',true)).status,409);
  assert.equal((await request('/attempts/'+id+'/recording',Buffer.alloc(200,3),'alice',true)).status,200,'A lost upload response can retry idempotently');
  const audio=await fetch(base+'/api/speaking/attempts/'+id+'/recording',{headers:{'x-session-token':'alice'}});assert.equal(audio.status,200);assert.equal((await audio.arrayBuffer()).byteLength,200);assert.equal(audio.headers.get('cache-control'),'no-store');
  assert.equal((await fetch(base+'/api/speaking/attempts/'+id+'/recording',{headers:{'x-session-token':'bob'}})).status,404);
  a=(await request('/attempts/'+id+'/transcribe',{})).body;assert.equal(a.transcript,q.text);
  assert.equal((await request('/attempts/'+id+'/transcript',{text:'old text',revision:0})).status,409);
  a=(await request('/attempts/'+id+'/submit',{})).body;assert.equal(a.result.total,a.result.maximum);assert.equal(a.question.sample,q.sample);assert.equal(a.result.pronunciation.score,4);assert.equal(a.result.fluency.score,4);
  assert.equal((await request('/attempts/'+id+'/transcript',{text:'changed',revision:a.revision})).status,409);
  const retry=(await request('/attempts',{id:crypto.randomUUID(),questionId:q.id})).body;assert.equal(retry.transcript,'');assert.equal(retry.recording,null);
  await legacy(retry.id);
  assert.equal((await request('/attempts/'+retry.id+'/submit',{})).status,400);
  assert.equal((await request('/attempts/'+retry.id)).body.status,'draft');
  await request('/attempts/'+retry.id+'/recording',Buffer.alloc(200,5),'alice',true);
  failDelivery=true;let fromAudio=await request('/attempts/'+retry.id+'/submit',{});
  assert.equal(fromAudio.status,200);assert.equal(fromAudio.body.transcript,q.text);assert.equal(fromAudio.body.result.total,fromAudio.body.result.maximum);assert.equal(fromAudio.body.result.pronunciation,null);assert.match(fromAudio.body.result.deliveryStatus,/temporarily unavailable/);
  failDelivery=false;fromAudio=await request('/attempts/'+retry.id+'/submit',{});assert.equal(fromAudio.body.result.pronunciation.score,4);assert.equal(fromAudio.body.result.fluency.score,4);
  assert.equal((await request('/attempts')).body.length,2);assert.equal((await store.list('bob')).length,0);
  const di=bank.questions.find(q=>q.type==='di'),other=crypto.randomUUID();
  await request('/attempts',{id:other,questionId:di.id});await legacy(other);await request('/attempts/'+other+'/transcript',{text:di.sample,revision:0});
  failModel=true;a=(await request('/attempts/'+other+'/submit',{})).body;assert.equal(a.status,'submitted');assert.equal(a.transcript,di.sample);assert.equal(a.question.sample,di.sample);assert(a.result);assert.equal(a.result.scoringMode,'unavailable');assert.equal(a.result.total,null);assert.equal(a.result.score_provisional,true);
  const savedDelivery={score:4,maximum:5,coaching:'Saved audio coaching'};
  await store.update('alice',other,a=>{a.recording={mime:'audio/webm',data:Buffer.alloc(200).toString('base64')};a.result={...a.result,pronunciation:savedDelivery,fluency:savedDelivery,deliveryVersion:delivery.VERSION};return a;});
  failDelivery=true; // A content retry must not call the audio assessor again.
  failModel=false;a=(await request('/attempts/'+other+'/submit',{})).body;
  assert.deepEqual(a.result.pronunciation,savedDelivery);assert.deepEqual(a.result.fluency,savedDelivery);assert.equal(a.result.scoringMode,'ai');assert.equal(a.result.total,6);
  const prompt=await fetch(base+'/speaking-audio/rs-1.mp3',{headers:{Range:'bytes=0-1023'}});assert.equal(prompt.status,206);assert.equal((await prompt.arrayBuffer()).byteLength,1024);
  assert.equal((await fetch(base+'/speaking-image/di-1.svg')).headers.get('content-type').split(';')[0],'image/svg+xml');
  assert.equal((await fetch(base+'/speaking-audio/not-a-question.mp3')).status,404);
});

test('Transcription failures identify provider access and quota without exposing raw messages',async()=>{
 const recording={mime:'audio/webm',data:Buffer.alloc(200).toString('base64')};
 for(const [status,code,expected] of [[401,'invalid_api_key',/key is invalid/],[429,'insufficient_quota',/API credit/],[400,'invalid_value',/could not read this audio/]]){
  await assert.rejects(transcribeRecording(recording,{apiKey:'test-only',fetch:async()=>({ok:false,status,json:async()=>({error:{code,message:'SECRET SHOULD NEVER BE SHOWN'}})})}),e=>{
   assert.match(e.message,expected);assert.match(e.message,/recording is saved/);assert(!e.message.includes('SECRET'));return true;
  });
 }
});


test('A teaching sample cannot certify full content without semantic review',()=>{
  const q=bank.questions.find(q=>q.title==='A noisy shared kitchen');assert(q);
  const result=localEngine.speaking(q,q.sample);
  assert.equal(result.total,null);assert.equal(result.score_provisional,true);assert(result.coverage.every(item=>item.status==='unverified'));
});

test('RTS fallback retains exact phrase diagnostics without asserting coverage',()=>{
  const q=bank.questions.find(q=>q.title==='A noisy shared kitchen');
  const response='Hi everyone, could we please keep the kitchen a little quieter late at night? The conversations make it hard for me to sleep before my morning class. Could we keep our voices low after ten thirty or move longer chats to the lounge? If that does not suit everyone, I am happy to discuss another option.';
  const result=localEngine.speaking(q,response);
  assert.equal(result.total,null);assert(result.coverage.every(item=>item.status==='unverified'));
  assert(result.coverage.some(item=>item.evidence));
  assert(result.coverage.every(item=>!item.evidence||response.includes(item.evidence)));
});

test('Semantic Speaking grading retries one invalid assessment before falling back',async()=>{
  const q=bank.questions.find(q=>q.title==='A noisy shared kitchen');let calls=0;
  const result=await scoring.grade(q,q.sample,async prompt=>{
    calls++;
    if(calls===1)return {total:4,overview:'Incomplete',strengths:[],improvements:[],coverage:[]};
    const data=JSON.parse(prompt.split('DATA=')[1]);return modelResult({type:data.type,facts:data.facts||[]},data.student);
  });
  assert.equal(calls,2);assert.equal(result.scoringMode,'ai');assert.equal(result.total,6);
});

test('Semantic Speaking tasks fall back to local content scoring when the reviewer is offline',async()=>{
  for(const q of bank.questions.filter(q=>['di','rl','sgd','rts'].includes(q.type)).slice(0,8)){
    const result=await scoring.grade(q,q.sample,async()=>{throw Error('offline');});
    assert.equal(result.scoringMode,'local');
    assert.equal(result.maximum,6);
    assert.equal(result.total,null);
    assert.equal(result.score_provisional,true);
    assert.equal(result.contentStatus,'unavailable');
    assert.equal(result.coverage.length,q.facts.length);
  }
});

test('Supplied image questions serve their real asset path and reveal reference content only after submission',()=>{
 const {question}=require('../speaking-lab'),items=require('../content/di-user-predictions.json');
 for(const item of items){const q=bank.questions.find(q=>q.id===item.id),before=question(q),after=question(q,true);
 assert.equal(before.imageUrl,item.imageUrl);assert.equal(before.sample,undefined);
 const verified=require('../speaking-practice-image-feedback');
 assert.equal(after.sample,verified.example(q));assert.deepEqual(after.facts,verified.evidence(q).facts);
 assert.equal(before.predictionSource.sourceId,item.predictionSource.sourceId);
 }
});

test("Original situation questions expose the complete question without a missing audio URL",()=>{
 const rows=require("../content/rts-original-practice.json");assert.equal(rows.length,30);
 for(const row of rows){const q=bank.questions.find(q=>q.id===row.id);assert(q);assert.match(q.text,/What would you say[^?]*\?$/);const shown=question(q);assert.equal(shown.text,row.text);assert.match(shown.audioUrl,/\?prompt=rts-original-20261024-\d+-prompt-20261104-2&v=sha256-/);assert.equal(shown.preparation,10);assert.equal(shown.seconds,40);}
});

test('Archived Speaking Practice feedback converts delivery and hides raw Azure values',()=>{
  const question=bank.questions.find(q=>q.type==='rs');
  const {present}=require('../speaking-lab');
  const attempt={id:'archived-rs',questionId:question.id,status:'submitted',revision:0,
    result:{total:2,maximum:3,scoringMode:'ai',deliveryProvider:'azure-speech-pronunciation',deliveryVersion:delivery.VERSION,
      pronunciation:{score:4,maximum:5,raw:84,accuracy:86,prosody:78,words:[{word:'environmental',accuracy:61}]},
      fluency:{score:3,maximum:5,raw:71,acousticFluency:71},
      azurePronunciationComparison:{prosody:78},nativeFeedback:{accuracy:86}}};
  const result=present(attempt).result;
  assert.equal(result.pronunciation.score90,75.6);
  assert.equal(result.fluency.score90,63.9);
  assert.deepEqual(result.pronunciation.words,[{word:'environmental'}]);
  assert.doesNotMatch(JSON.stringify(result),/"(?:raw|accuracy|prosody|acousticFluency|azurePronunciationComparison|nativeFeedback)":/);
  assert.equal(attempt.result.pronunciation.raw,84);
});
