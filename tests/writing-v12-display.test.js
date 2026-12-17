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
