'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculate}=require('../writing-shadow');
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10, x+' versus '+y);
function fixture(){
  const sentence='Public transport helps commuters reach jobs across the city daily.';
  const questions=['swt','essay','sst','wfd','wfd'].map((type,i)=>({type,text:i===3?'one two three':'four'}));
  const answers=[sentence,Array(21).fill(sentence).join(' '),Array(5).fill(sentence).join(' '),'one two three','four'];
  const results=[9,26,12,3,1].map(maximum=>({maximum,total:maximum}));
  const passes=[0,1].map(()=>[4,7,5].map(n=>({traits90:Array(n).fill(90),quote:'commuters',contentQuote:'reach jobs',evidenceContent90:90})));
  return [{questions,answers,results},passes];
}
test('perfect scores and explicit blanks are bounded with no input mutation',()=>{
  const args=fixture(), before=structuredClone(args);
  const result=calculate(...args);
  assert.deepEqual(args,before);
  assert.equal(result.v11.display,90);
  assert.equal(result.v12.display,90);
  const [a]=args;
  a.answers.fill('');
  a.results.forEach(r=>r.total=0);
  assert.equal(calculate(a,[[],[]]).v12.raw,10);
});
test('pool exact sequence matches and preserve a blank extended response',()=>{
  const [a,p]=fixture();
  a.answers[3]='three one two';
  a.results[3].total=2;
  a.results[2].total=0;
  a.results[2].gated=true;
  const r=calculate(a,p);
  assert.equal(r.components[0].W,.75);
  assert.equal(r.items[2].quality90,0);
  near(r.v11.raw,10+80*(.33+.26+.22*.75)**.46);
  assert.equal(r.v12.raw,r.v11.raw);
});
test('take minima per pass and average Q before conversion',()=>{
  const [a,p]=fixture();
  p[0][0].traits90[0]=9;
  p[1][1].evidenceContent90=18;
  const r=calculate(a,p);
  near(r.items[0].quality90,72);
  near(r.items[1].quality90,72);
  const q=(.33*.6**2.75+.26+.19+.22+.33+.26*.6**1.25+.19+.22)/2;
  near(r.v11.raw,10+80*q**.46);
  near(r.alternative,10+80*Math.cbrt(.6));
  near(r.v12.raw,r.v11.raw+.95*Math.min(4.5,Math.max(0,r.alternative-r.v11.raw)));
});
test('cap upward adjustment and enforce actual partial form',()=>{
  const [a,p]=fixture();
  for(const pass of p)for(const r of pass){r.traits90.fill(36);r.evidenceContent90=36;}
  const r=calculate(a,p);
  near(r.v12.raw-r.v11.raw,4.275);
  a.answers[2]=a.answers[2].split(' ').slice(0,40).join(' ');
  near(calculate(a,p).items[2].quality90,90*5/12);
});
test('hold incomplete, unverified, provisional or contradictory input',()=>{
  for(const change of [
    a=>delete a.answers[1], a=>a.results[0].score_provisional=true,
    a=>a.results[1].needs_semantic_review=true, a=>a.questions.pop()&&a.questions.pop(),
    a=>a.results[3].total=0, (_,p)=>p[0][1].contentQuote='missing',
    (_,p)=>p[0][0].traits90[2]=NaN, (_,p)=>p[1][1].evidenceContent90=0,
    (_,p)=>p[1][0].traits90[0]=0, (_,p)=>p.pop()
  ]){
    const args=fixture();
    change(...args);
    assert.throws(()=>calculate(...args),{code:'WRITING_SHADOW_HOLD'});
  }
});
