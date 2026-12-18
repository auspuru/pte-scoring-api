'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const legacy=require('../public/writing-lab-report');
const {summarize}=require('../public/writing-v12-report');
const questions=['swt','swt','essay','sst','wfd','wfd'].map((type,i)=>({type,text:i===4?'one':'one two three'}));
const results=questions.map(q=>({total:legacy.maximumFor(q),maximum:legacy.maximumFor(q)}));
results[4].total=0;
const writingV12={version:'1.2',score90:82,items:[72,87,81,85,0,90].map((quality90,index)=>({quality90,index}))};
const a={kind:'mock',module:'writing',status:'submitted',questions};
test('persisted V1.2 estimate and question qualities take precedence over native marks',()=>{
  const summary=summarize(questions,results,{...a,writingV12});
  assert.equal(summary.score90,82);
  assert.equal(summary.weighting,null);
  assert.deepEqual(summary.byType.map(g=>g.score90),[80,81,85,68]);
  assert.deepEqual(summary.itemQuality90,[72,87,81,85,0,90]);
});
test('incomplete, duplicate or pending quality never flashes the old score',()=>{
  for(const extra of [{writingV12Enabled:true},{writingV12Pending:true},{writingV12:{...writingV12,items:writingV12.items.map(i=>({...i,index:0}))}}]){
    const summary=summarize(questions,results,{...a,...extra});
    assert.equal(summary.score90,null);
    assert.equal(summary.writingV12Pending,true);
  }
});
test('history and unrelated profiles keep their original calculations with explicit native fallback',()=>{
  for(const att of [a,{...a,kind:'essay',writingV12},{...a,module:'listening',writingV12}])
    assert.deepEqual(summarize(questions,results,att),legacy.summarize(questions,results,att));
  const fallback=summarize(questions,results,{...a,writingV12Enabled:true,writingV12Fallback:true});
  assert.equal(fallback.score90,legacy.summarize(questions,results,a).score90);
  assert.equal(fallback.writingV12Fallback,true);
});
test('V1.3 preserves the exact published 67 across report, history, portable booklet and progress',()=>{
  const saved={...writingV12,version:'1.3',score90:67};
  const attempt={...a,writingV12:saved};
  const summary=summarize(questions,results,attempt);
  assert.equal(summary.writingVersion,'1.3');
  assert.equal(summary.score90,67);
  assert.equal(summary.weighting,null);
  const ui=require('../public/mock-report-ui');
  assert.match(ui.historyCard({score:summary.score90}),/>67 <small>\/90/);
  const old=globalThis.MockBooklet;
  try{
    globalThis.MockBooklet={project:()=>({})};
    const html=ui.hero({overall:summary.score90,skills:[{name:'Writing',value:summary.score90}],booklet:{lab:attempt}});
    assert.match(html,/Writing 67\/90/);
    assert.match(html,/Overall score   67\/90/);
  }finally{globalThis.MockBooklet=old;}
  require('../public/student-progress');
  const [item]=globalThis.StudentProgress.model({},[{...attempt,...summary,writingV12:saved,score90:75}]).mocks;
  assert.equal(item.score,67);
  assert.equal(item.detail,'IPT Writing V1.3 practice score');
});
test('pending and fallback use the new version without leaking pending native estimates',()=>{
  const pending={...a,writingV12Pending:true,writingVersion:'1.3'};
  const summary=summarize(questions,results,pending);
  assert.equal(summary.score90,null);
  assert.equal(summary.writingVersion,'1.3');
  require('../public/student-progress');
  const [item]=globalThis.StudentProgress.model({},[{...pending,total:32,maximum:60,score90:78}]).mocks;
  assert.equal(item.score,null);
  assert.equal(item.detail,'Preparing Writing V1.3');
  const fallback=summarize(questions,results,{...a,writingVersion:'1.3',writingV12Fallback:true});
  assert.equal(fallback.writingVersion,'1.3');
  assert.equal(fallback.score90,null);
});
