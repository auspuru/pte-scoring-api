'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {VERSION,adjustment,midpoint}=require('../full-mock/intonation-aggregate');
const review=(span,consistent=false,targets=10,loud=1)=>({
  version:VERSION,holistic:{span,consistent,targets,loud,eligible:true,long:true}
});
test('holistic adjustment applies once and ignores missing and legacy measurements',()=>{
  assert.equal(adjustment([review(8,true)],'praat-delivery-v1'),0);
  assert.equal(adjustment([null,review(NaN),review(null),{version:'praat-delivery-v1'}],VERSION),0);
  assert.equal(adjustment([review(8,true),review(7)],VERSION),3);
  assert.equal(adjustment([review(8,true),review(7),review(6)],VERSION),-1);
  assert.equal(adjustment([review(4),review(7)],VERSION),-1);
  assert.equal(adjustment([review(4),review(6)],VERSION),-5);
  assert.equal(adjustment([review(4,false,4,1)],VERSION),0);
  assert.equal(adjustment([review(4,false,4,3),review(4,false,20,1)],VERSION),-5);
});
test('both mock paths use the same inclusive midpoint thresholds',()=>{
  for(const [name,thresholds] of Object.entries({pronunciation:[40,66.5,78,89,95.5],fluency:[40,66.5,78,87,94.5]})){
    thresholds.forEach((raw,index)=>{
      assert.equal(midpoint(name,raw-.01),index);
      assert.equal(midpoint(name,raw),index+1);
    });
  }
});
test('only eligible long responses establish sustained emphasis',()=>{
  const short=review(4,true,100,100),ineligible=review(4,true,100,100);
  short.holistic.long=false;
  ineligible.holistic.eligible=false;
  assert.equal(adjustment([review(4,true),short,ineligible],VERSION),0);
  assert.equal(adjustment([review(4),review(4),short,ineligible],VERSION),-5);
});
test('Listening uses only integrated pitch observations and respects the two-answer minimum',()=>{
  const {deliveryOffsets}=require('../full-mock/aggregation');
  const configured=require('../full-mock/profiles').SNAPSHOT;
  const rows=['rl','sgd','di','ra','rts'].map(type=>({type,id:type,valid:true,result:{scores:{content:1}}}));
  const items=Object.fromEntries(rows.map(({id},index)=>[id,{stages:{delivery:{status:'complete',
    intonationShadow:index<2?review(4):review(9,true,10,10)}}}]));
  const state={assessment:{items,snapshot:{scoringSources:{files:{'full-mock/intonation-aggregate.js':{version:VERSION}}}}}};
  const offsets=name=>deliveryOffsets(rows,state,configured,80,configured.profiles[name]);
  assert.deepEqual(offsets('listening'),{rs:-5/80,rl:-5/80,sgd:-5/80});
  assert.equal(offsets('speaking').ra,3/80);
  assert.deepEqual(offsets('writing'),{});
  rows[0].valid=false;
  assert.equal(offsets('listening').sgd,0);
});
