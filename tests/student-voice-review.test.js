'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {studentVoiceReview}=require('../speaking-feedback-view');
const {deliveryFeedback}=require('../public/speaking-sample');
const advice={pitch:'Emphasise transport.',pronunciation:'Link your sounds.',fluency:'Finish the phrase.'};
test('voice advice remains visible without word timings or a player',()=>{
  const voiceReview=studentVoiceReview({...advice,holistic:{bonus:3}});
  assert.deepEqual(voiceReview,{...advice,clips:[]});
  const html=deliveryFeedback('Fluency',{voiceReview});
  for(const text of Object.values(advice))assert.ok(html.includes(text));
  assert.doesNotMatch(html,/data-speaking-replay|Review your words|bonus/);
});
test('restart cues replay the surrounding phrase and expose only teaching fields',()=>{
  const clips=['we','can','we','can','<script>','today'].map((word,i)=>({word,start:i,end:i+1,cue:i===2?'restart':'plain',raw:99}));
  const voiceReview=studentVoiceReview({...advice,clips,weights:[1,2]});
  assert.doesNotMatch(JSON.stringify(voiceReview),/raw|weights/);
  const html=deliveryFeedback('Fluency',{voiceReview},{playerId:'sm-review-audio'});
  assert.match(html,/data-start="0" data-end="6"/);
  assert.match(html,/Check restart/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script>/);
});

test('speaking priorities count distinct answers, limit suggestions and escape the example',()=>{
  const {voicePriorities}=require('../public/speaking-sample');
  const review={clips:[{cue:'sound',word:'<example>'},{cue:'sound',word:'again'},
    {cue:'restart'},{pause:'pause',word:'today'}],pitch:'Try bringing out the main idea.',fluency:'Say it once.'};
  const first={label:'Read Aloud 1',review};
  assert.equal(voicePriorities([first,first]),'');
  const html=voicePriorities([first,{label:'Q2',review},{label:'Q3',review:{clips:[review.clips[0]]}}]);
  assert.match(html,/Your top 3 improvement priorities/);
  assert.equal(html.match(/<li>/g).length,3);
  assert.match(html,/Check pronunciation<\/strong> · 3 responses/);
  assert.ok(html.indexOf('Check pronunciation')<html.indexOf('Reduce restarts'));
  assert.match(html,/&lt;example&gt;/);
  assert.doesNotMatch(html,/<example>|Emphasise key words/);
});

test('full and listening feedback only use assessed ungated answers',()=>{
  const {priorities}=require('../public/full-mock-report');
  const row=number=>({number,status:'assessed',feedback:{criteria:[{key:'fluency',delivery:{
    voiceReview:{pitch:'Your pitch shifts were large. Try smaller shifts.',clips:[]}
  }}]}});
  for(const module of ['full','listening']){
    const report={module,priorities:[],items:[row(1),{...row(2),status:'pending'},row(3)]};
    report.items[2].feedback.gated=true;
    assert.doesNotMatch(priorities(report),/Use smaller pitch changes/);
    report.items.push(row(4));
    assert.match(priorities(report),/Use smaller pitch changes<\/strong> · 2 responses/);
  }
});

test('practice plans pair each task with an escaped excerpt and a listener check',()=>{
  const clips=['rainfall','rose','<west>','while','prices','fell'].map((word,i)=>({
    word,start:i,end:i+1,cue:i===1?'stress':i===2?'suggest':'plain',pause:i===2?'pause':undefined
  }));
  const voiceReview=studentVoiceReview({...advice,clips});
  for(const [type,check] of Object.entries({ra:'exact words',rs:'original word order',di:'figure with its unit',
    rl:'supporting example',sgd:'who said what',rts:'what to do next'})){
    const html=deliveryFeedback('Fluency',{voiceReview},{type});
    assert.ok(html.includes(check),type);
    assert.match(html,/Keep doing this.*rose/);
    assert.match(html,/Listen without the transcript/);
    assert.doesNotMatch(html,/<west>|data-speaking-replay/);
    if(type==='rs')assert.doesNotMatch(html,/Pause at/);
    else assert.match(html,/<strong>rose<\/strong> &lt;west&gt; \/ while/);
  }
});
test('no invented voice findings when playback or assessment is missing',()=>{
  assert.doesNotMatch(deliveryFeedback('Fluency',{}, {type:'di'}),/practice plan/);
  const html=deliveryFeedback('Fluency',{voiceReview:studentVoiceReview(advice)},{type:'di'});
  assert.match(html,/Describe Image practice plan/);
  assert.doesNotMatch(html,/Keep doing this|Start here|blockquote|data-speaking-replay/);
});

test('word highlights and exercises follow measured phrases in both the review and booklet',async()=>{
  const engine=require('../speaking-intonation');
  const {project,definition}=require('../public/mock-booklet');
  const text='On Monday I mean Tuesday rainfall in Sydney reached twenty sorry thirty inches';
  const words=text.split(' ').map((word,i)=>({word,start:i*.4,end:i*.4+.35,errorType:i===7?'Mispronunciation':'None'}));
  const run=async (span,peaks)=>{
    const r={deliveryEvidence:{sufficient:true,azureRecognizedFraction:1,spokenWords:words.length},
      pronunciation:{score:4,raw:88},fluency:{score:4,raw:88}};
    await engine.assess(r,{type:'di'},text,words,null,engine.VERSION,()=>true,
      async()=>({span,replaySpan:span,rows:words.map((_,i)=>[peaks[i%peaks.length],1])}));
    return studentVoiceReview(r.voiceReview);
  };
  const review=await run(4,[0,1]);
  const html=deliveryFeedback('Fluency',{voiceReview:review},{type:'di',playerId:'speaking-playback'});
  const record=project({speaking:[{question:{type:'di'},content:{total:5},providers:{azure:{fluency:{voiceReview:review}}}}]});
  const pdf=JSON.stringify(definition({...record,skills:[]}));
  for(const output of [html,pdf]){
    assert.match(output,/Little pitch change/i);
    assert.match(output,/Possible self-correction/i);
    assert.match(output,/Six small snakes slide/);
    assert.doesNotMatch(output,/intonationShadow|proposed|bonus/);
  }
  assert.match(html,/<mark><strong>Sydney/);
  assert.equal(review.clips.filter(c=>c.repair).length,7);
  assert.ok((await run(12,[0,9,0])).clips.some(c=>c.tone==='swing'));
  assert.ok((await run(4,[-2,2])).clips.every(c=>!c.tone));
  assert.ok((await run(null,[0,1])).clips.every(c=>!c.tone));
});

test('short repeats, actual repair cues and locally flat sections stay distinct',async()=>{
  const engine=require('../speaking-intonation');
  async function check(text,type='rts',peaks=[0,3,6,1,-2]){
    const words=text.split(' ').map((word,i)=>({word,start:i*.4,end:i*.4+.35}));
    const r={deliveryEvidence:{sufficient:true,azureRecognizedFraction:1,spokenWords:words.length},
      pronunciation:{score:4,raw:88},fluency:{score:4,raw:88}};
    await engine.assess(r,{type,text},text,words,null,engine.VERSION,()=>true,
      async()=>({span:9,replaySpan:9,rows:words.map((_,i)=>[peaks[i%peaks.length],1])}));
    return studentVoiceReview(r.voiceReview).clips;
  }
  const natural=await check('I mean the first chart and I mean the second chart');
  assert.ok(natural.every(c=>!c.repair));
  const repair=await check('I went to London sorry I went to Paris instead');
  assert.deepEqual(repair.filter(c=>c.repair).map(c=>c.word),'London sorry I went to Paris'.split(' '));
  const short='please help me help me with these broken headphones today';
  assert.equal((await check(short)).filter(c=>c.repeat).length,4);
  assert.ok((await check(short,'ra')).every(c=>!c.repeat));
  const mixed=await check(short,'di',[6,-3,0,1,0,1,0,5,-2,4]);
  assert.deepEqual(mixed.filter(c=>c.tone==='flat').map(c=>c.word),short.split(' ').slice(2,7));
});

test('each pronunciation drill matches its example and the PDF marks the precise pause',()=>{
  const review={...advice,clips:['rain','ship','<example>','today'].map((word,i)=>({
    word,start:i,end:i+.75,cue:i<3?'sound':'plain',pause:i===1?'pause':undefined
  }))};
  const html=deliveryFeedback('Fluency',{voiceReview:review},{type:'di'});
  assert.doesNotMatch(html,/<example>/);
  const record=require('../public/mock-booklet').project({speaking:[{question:{type:'di'},content:{total:5},providers:{azure:{fluency:{voiceReview:review}}}}]});
  const drills=record.groups[0].rows[0].voice.drills;
  for(const [word,example] of [['rain','Red lorry'],['ship','She sells'],['<example>','Clap once']]){
    assert.ok(html.includes(example));
    assert.ok(drills.find(d=>d.exercise.includes(example)).examples[0].some(part=>part.bold&&part.text.trim()===word));
  }
  assert.ok(drills.find(d=>d.title==='Try a short pause').examples[0].some(part=>part.text==='ship / '));
});

test('sound drills follow known pronunciations in the portal and PDF',()=>{
  const examples=[['Phone,','Five fine fish'],['write','Red lorry'],['this','These days'],['think','Three thin'],['psychology','Clap once']];
  const review={...advice,clips:examples.map(([word],i)=>({word,start:i,end:i+.8,cue:'sound'}))};
  const html=deliveryFeedback('Fluency',{voiceReview:review},{type:'di'});
  const report=require('../public/mock-booklet').project({speaking:[{question:{type:'di'},content:{total:5},providers:{azure:{fluency:{voiceReview:review}}}}]});
  for(const [word,tip] of examples){
    assert.ok(html.includes(tip));
    assert.ok(report.groups[0].rows[0].voice.drills.find(d=>d.exercise.includes(tip)).examples[0].some(p=>p.bold&&p.text.trim()===word));
  }
});

test('numerical repairs highlight whole changed values and ignore equivalent forms',async()=>{
  const engine=require('../speaking-intonation');
  async function marked(phrase){
    const text='The answer is '+phrase+' percent overall';
    const words=text.split(' ').map((word,i)=>({word,start:i*.4,end:i*.4+.35}));
    const r={deliveryEvidence:{sufficient:true,azureRecognizedFraction:1,spokenWords:words.length},
      pronunciation:{score:4,raw:88},fluency:{score:4,raw:88}};
    await engine.assess(r,{type:'di'},text,words,null,engine.VERSION,()=>true,
      async()=>({span:8,replaySpan:8,rows:words.map(()=>[1,1])}));
    return studentVoiceReview(r.voiceReview).clips.filter(c=>c.repair).map(c=>c.word).join(' ');
  }
  for(const phrase of ['fifteen, sorry sixteen','zero I mean eleven','twenty five sorry twenty six','thirty-four correction 35','1.5 sorry 15']){
    assert.equal(await marked(phrase),phrase);
  }
  for(const phrase of ['fifteen sorry 15','twenty five I mean 25','15.0 sorry 15','ten sorry ten']){
    assert.equal(await marked(phrase),'');
  }
});

test('Pitch feedback locates a measured phrase without guessing from the overall range',()=>{
  const {pitchExample,voiceReview}=require('../public/speaking-sample');
  const clips='not been doing the cleaning in the kitchen'.split(' ').map((word,i)=>({
    word,start:i*.4,end:(i*4+3)/10,cue:i===4?'stress':'plain',tone:i<2?'swing':undefined
  }));
  assert.equal(pitchExample({clips},4,'rts'),'');
  assert.equal(pitchExample({clips:[]},14,'rts'),'');
  assert.match(pitchExample({clips},14,'rts'),/not been doing the cleaning.*Give “cleaning”/);
  assert.match(voiceReview({clips},'player','rts'),/data-start="0" data-end="1.9">▶ Hear phrase/);
});

test('Pitch summary uses a real phrase only with matching observations',async()=>{
 const {showPitch}=require('../public/speaking-sample');
 const target={isConnected:true},engine={review:async()=>({semitones:14})};
 await showPitch(engine,null,target,{});
 assert.match(target.textContent,/If several words/);
 await showPitch(engine,null,target,{voiceReview:{clips:[{word:'refund',tone:'swing'}]}});
 assert.match(target.textContent,/Listen to “refund”/);
});
