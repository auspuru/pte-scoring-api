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
