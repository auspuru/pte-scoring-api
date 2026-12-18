'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {logWeighted,logEstimate}=require('../writing-diagnostics');
const {summarize,maximumFor}=require('../public/writing-lab-report');
function mock(questions,results){
  return summarize(questions,results,{kind:'mock',module:'writing'});
}
test('No score or diagnostic for invalid, missing, zero-denominator or out-of-range evidence',()=>{
  for(const value of [undefined,{total:0,maximum:0},{total:1},{total:-1,maximum:9},
      {total:10,maximum:9},{total:9,maximum:10},{total:Infinity,maximum:9}]) {
    const s=mock([{type:'swt'}],[value]);
    assert.equal(s.score90,null);
    let emitted=false;
    logWeighted(s,()=>{emitted=true;});
    assert.equal(emitted,false);
  }
  assert.equal(mock([],[]).score90,null);
  assert.equal(mock([{type:'wfd',text:''}],[{total:0,maximum:0}]).score90,null);
});
test('Filtered report preserves the original ratio and logs the pre-round boundary without text',()=>{
  const s=mock([{type:'wfd',text:'private '.repeat(400)}],[{total:343,maximum:400}]);
  const before=structuredClone(s);
  let logged;
  logWeighted(s,(_,line)=>{logged=JSON.parse(line);});
  assert.equal(logged.activeWeight,23);
  assert.equal(logged.ratio,343/400);
  assert.ok(Math.abs(logged.unrounded-78.6)<1e-12);
  assert.equal(s.score90,79);
  assert.equal(JSON.stringify(logged).includes('private'),false);
  logWeighted(s,()=>{throw Error('logger down');});
  assert.deepEqual(s,before);
});
test('WFD marginal effect depends on pooled words, with unchanged task caps and weights',()=>{
  for(const words of [10,40]) {
    const q=[{type:'swt'},{type:'essay'},{type:'sst'},{type:'wfd',text:'word '.repeat(words)}];
    assert.deepEqual(q.map(maximumFor),[9,26,12,words]);
    const s=mock(q,q.map(x=>({total:0,maximum:maximumFor(x)})));
    let values;
    logWeighted(s,(_,line)=>{values=JSON.parse(line);});
    assert.equal(values.pointsPerWord,18.4/words);
    assert.equal(s.score90,10);
  }
});
test('Versioned estimates retain the actual unrounded score without applying the legacy formula',()=>{
  for(const version of ['1.2','1.3']){
    let values;
    logEstimate(version,{raw:78.6,display:79},(_,s)=>{values=JSON.parse(s);});
    assert.deepEqual(values,{version,unrounded:78.6,display:79});
  }
});
