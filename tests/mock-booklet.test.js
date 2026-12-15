const test=require('node:test');
const assert=require('node:assert/strict');
const {project,definition}=require('../public/mock-booklet');
const {hero}=require('../public/mock-report-ui');
const voiceReview={pitch:'Stress highest',fluency:'Pause after north',pronunciation:'Check north',bonus:99,
  clips:[{word:'highest',cue:'stress'},{word:'north',pause:'pause'},{word:'south'}]};
const response={question:{type:'di'},content:{total:5},providers:{azure:{fluency:{voiceReview}}},recording:'private-audio'};
const labels={di:'Describe Image'};
test('the completed report renders one escaped download button and pending scores have none',()=>{
  globalThis.MockBooklet={project};
  try{
    const args={title:'<script>',overall:72,booklet:{labels,speaking:[response]}};
    for(const status of ['Provisional','Assessing'])assert.doesNotMatch(hero({...args,status}),/data-mock-booklet/);
    assert.doesNotMatch(hero({...args,overall:'Unavailable'}),/data-mock-booklet/);
    const html=hero(args);
    assert.equal(html.match(/data-mock-booklet/g).length,1);
    assert.doesNotMatch(html,/private-audio|bonus|<script>/);
  }finally{delete globalThis.MockBooklet;}
});
test('speaking booklet uses verified cues and places the score before personalised practice',()=>{
  const result=project({labels,speaking:[response,response,...['pendingAssessment','exclusion','contentGated','unanswered'].map(k=>({...response,[k]:true}))]});
  assert.equal(result.groups[0].rows.filter(r=>r.voice).length,2);
  const pdf=definition({...result,title:'Speaking',user:'Test',at:'Today',skills:[],score:'Speaking 72/90',status:'Completed'});
  const data=JSON.stringify(pdf);
  assert.ok(data.indexOf('Speaking 72/90')<data.indexOf('Stress highest'));
  assert.match(data,/2 answers/);
  assert.match(data,/north \/ /);
  assert.match(data,/14-day plan/);
  assert.doesNotMatch(data,/private-audio|bonus|providers/);
});
test('full and listening reports omit gated, pending and excluded voice evidence',()=>{
  for(const module of ['full','listening']){
    const item={type:'di',number:5,status:'assessed',label:labels.di,feedback:{criteria:[{key:'fluency',delivery:{voiceReview}}]}};
    const full={module,items:[item,{...item,status:'pending'},{...item,status:'excluded'},{...item,feedback:{...item.feedback,gated:true}}]};
    assert.equal(project({full}).groups[0].rows.filter(r=>r.voice).length,1);
  }
});
test('reading and writing use student feedback without including source answers or hidden fields',()=>{
  const reading=project({reading:[{q:{type:'dropdown',reasoning:{correct:'Check word order'}},status:'review'}]});
  assert.equal(reading.groups[0].rows[0].advice,'Check word order');
  const writing=project({lab:{questions:[{type:'essay'}],answers:['private text'],results:[{improvements:['Give a reason'],raw:'private'}]}});
  assert.match(JSON.stringify(writing),/Give a reason/);
  assert.doesNotMatch(JSON.stringify(writing),/private/);
});
test('only assessed tasks guide practice and student-facing criterion details survive',()=>{
  const result=project({full:{items:[
    {type:'di',number:1,label:'Describe Image',status:'excluded'},
    {type:'rs',number:2,label:'Repeat Sentence',status:'assessed',feedback:{overview:'Full native marks awarded.',criteria:[{nextStep:'Echo the ending'}]}},
    {type:'rs',number:3,label:'Repeat Sentence',status:'assessed',feedback:{gated:true,strengths:['Incorrect praise']}}
  ]}});
  const pdf=JSON.stringify(definition({...result,skills:[]}));
  assert.match(pdf,/Practise one question from Repeat Sentence/);
  assert.match(pdf,/Echo the ending/);
  assert.doesNotMatch(pdf,/native marks|Incorrect praise/);
});
