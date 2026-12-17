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

test('3D applies the frozen complete-mock formula once and keeps saved policies unchanged',()=>{
  const {V3C}=require('../full-mock/intonation-aggregate');
  const rows=[{type:'ra',score:50},{type:'rs',score:2},...['di','rl','sgd','rts'].map((type,i)=>({
    type,score:5,review:{version:VERSION,holistic:{calibration:{type,accuracy:94,placed:i?10:11,breaks:i?23:25}}}
  }))];
  const score=(base,items=rows,policy=VERSION)=>Math.round(base+adjustment([],policy,base,items));
  assert.equal(score(74),85);
  assert.equal(score(83),90);
  assert.equal(score(55),55);
  assert.equal(score(74,rows,V3C),74);
  assert.equal(score(74,rows.slice(1)),74);
  assert.equal(score(74,rows.filter(row=>['rs','rl','sgd'].includes(row.type))),74);
  for(const patch of [{accuracy:null},{accuracy:85},{placed:26},{type:'rs'},{breaks:NaN}]){
    const copy=structuredClone(rows);
    for(const r of copy.slice(2))Object.assign(r.review.holistic.calibration,patch);
    assert.equal(score(74,copy),74);
  }
  const stale=structuredClone(rows);
  stale[3].review.version=V3C;
  assert.equal(score(74,stale),74);
  assert.equal(score(74,[...rows,{type:'rs',score:0}]),74);
});

test('4D gates only rounded scores above 75 and preserves frozen 3D',()=>{
  const {V3D}=require('../full-mock/intonation-aggregate');
  function score(base,accuracy,placed,hits,version=VERSION,content=5){
    const rows=[{type:'ra',score:48},{type:'rs',score:3},...['di','rl','sgd','rts'].map(type=>({
      type,score:content,review:{version,hits,targets:10,holistic:{calibration:{type,accuracy,placed,breaks:10}}}
    }))];
    return Math.round(base+adjustment([],version,base,rows));
  }
  assert.equal(score(60,92,5,6),68);
  assert.equal(score(72,92,5,6),72);
  assert.equal(score(72,92,5,6,V3D),87);
  assert.equal(score(77,92,5,6),75);
  assert.equal(score(90,92,5,6),75);
  assert.equal(score(75,92,3,6,VERSION,3),75);
  assert.equal(score(76,92,3,6,VERSION,3),75);
  assert.equal(score(76,93,3,6,VERSION,3),76);
  assert.equal(score(76,92,3,7,VERSION,3),76);
  assert.equal(score(76,93,2,7,VERSION,3),76);
  assert.equal(score(76,92,3,11,VERSION,3),75);
});
