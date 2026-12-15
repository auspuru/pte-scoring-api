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
    else assert.match(html,/&lt;west&gt;<\/strong> \/ while/);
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
  const text='I mean the highest rainfall was in Sydney I mean the lowest was in Perth';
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
  assert.equal(review.clips.filter(c=>c.repair).length,4);
  assert.ok((await run(12,[0,9,0])).clips.some(c=>c.tone==='swing'));
  assert.ok((await run(4,[-2,2])).clips.every(c=>!c.tone));
  assert.ok((await run(null,[0,1])).clips.every(c=>!c.tone));
});
