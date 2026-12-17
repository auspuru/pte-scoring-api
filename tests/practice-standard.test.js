'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {place,swt,essay,sst}=require('../practice-standard');
for (const [task,a,b,c,d] of [['swt',7,3,8,4],['essay',19,4,23,5],['sst',8,3,10,4]]) {
  test(task+' inclusive standards, qualification and review boundaries',()=>{
    const display=(score,raw,content,core=true,high=true)=>place(task,score,raw,content,core,high,'response evidence').display;
    assert.equal(display(65,a,b),69);
    assert.equal(display(64,a,b),null);
    assert.equal(display(81,c,d),85);
    assert.equal(display(80,c,d),null);
    assert.equal(display(88,c,d,true,false),84);
    assert.equal(display(89,c,d,true,false),null);
    assert.equal(display(70,a,b,false,false),68);
    assert.equal(display(70,a-1,b),68);
    assert.equal(display(84,c,d-1),84);
    assert.equal(display(85,c,d,false,true),null);
  });
}
test('SWT credits implied synthesis, withholds a conflicted or missing assessment',()=>{
  const p={score:84,quote:'before publishing',initialContent:4};
  const g={sentence_complete:true,summary_assessment:{main_idea_accurate:true,relationships_clear:true,
    material_meaning_change:false,conclusion_status:'clearly_implied',main_idea_span:[1,3],supporting_spans:[[4,7]],
    synthesis_quality:'effective',missing_dependencies:[],relationship_explanation:'Evidence gathering precedes publication.'}};
  assert.equal(swt(p,g,8,4).display,85);
  assert.equal(swt(p,g,8,3).display,null);
  assert.equal(swt(p,{},8,4).display,null);
});
test('Review preserves raw Essay traits without a conflicting estimate',()=>{
  const e={practiceQuality:{score:90,raw:90},scoreGate:{status:'valid'},scores:{form:2,content:6,total:26}};
  assert.equal(essay(e).practiceQuality,null);
  assert.equal(essay(e).scores.total,26);
  assert.equal(essay(e).practiceStandard.status,'review');
});
test('SST review does not create a retry flag or leave an alternate display',()=>{
  const r=sst({scores:{content:4},total:12,feedback:{content:'The main direction is reversed.'},
    itemScore90:88,sstV14:{quality90:88,ratings:{meaning:35,links:38}}},4);
  assert.equal(r.itemScore90,null);
  assert.equal(r.sstV14.quality90,null);
  assert.equal(r.total,12);
  assert.equal(r.needs_semantic_review,undefined);
});
test('Full-credit summaries earn 90 only with corroborating evidence within four points',()=>{
  for(const [task,max] of [['swt',9],['sst',12]]){
    const score=(estimate,raw,developed=true)=>place(task,estimate,raw,4,true,developed,'verified relationship').display;
    assert.equal(score(86,max),90);
    assert.equal(score(85,max),85);
    assert.equal(score(86,max-1),86);
    assert.equal(score(86,max,false),84);
    assert.equal(score(86,max+1),null);
  }
  assert.equal(place('essay',86,26,6,true,true,'fully developed').display,86);
});
