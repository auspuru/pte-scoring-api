'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {place,swt,essay,sst}=require('../practice-standard');
for (const [task,a,b,c,d] of [['swt',7,3,8,4],['essay',19,4,23,5],['sst',8,3,10,4]]) {
  test(task+' inclusive standards, qualification and review boundaries',()=>{
    const display=(score,raw,content,core=true,high=true)=>place(task,score,raw,content,core,high,'response evidence').display;
    assert.equal(display(65,a,b),69);
    assert.equal(display(64,a,b),67);
    assert.equal(display(81,c,d),85);
    assert.equal(display(80,c,d),83);
    assert.equal(display(88,c,d,true,false),84);
    assert.equal(display(89,c,d,true,false),87);
    assert.equal(display(70,a,b,false,false),68);
    assert.equal(display(70,a-1,b),68);
    assert.equal(display(84,c,d-1),84);
    assert.equal(display(85,c,d,false,true),null);
  });
}
test('SWT credits implied synthesis, uses verified content and rejects missing evidence',()=>{
  const p={score:84,quote:'before publishing',initialContent:4};
  const g={sentence_complete:true,summary_assessment:{main_idea_accurate:true,relationships_clear:true,
    material_meaning_change:false,conclusion_status:'clearly_implied',main_idea_span:[1,3],supporting_spans:[[4,7]],
    synthesis_quality:'effective',missing_dependencies:[],relationship_explanation:'Evidence gathering precedes publication.'}};
  assert.equal(swt(p,g,8,4).display,85);
  assert.equal(swt(p,g,8,3).display,84);
  assert.equal(swt(p,{},8,4).display,null);
});
test('Review preserves raw Essay traits without a conflicting estimate',()=>{
  const e={practiceQuality:{score:90,raw:90},scoreGate:{status:'valid'},scores:{form:2,content:6,total:26}};
  assert.equal(essay(e).practiceQuality,null);
  assert.equal(essay(e).scores.total,26);
  assert.equal(essay(e).practiceStandard.status,'review');
});
test('SST publishes the same midpoint in both score fields',()=>{
  const r=sst({scores:{content:4},total:12,feedback:{content:'The main direction is reversed.'},
    itemScore90:88,sstV14:{quality90:88,ratings:{meaning:35,links:38}}},4);
  assert.equal(r.itemScore90,78);
  assert.equal(r.sstV14.quality90,78);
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

test('Independent work: accurate assembly preserves survey links and the midpoint outside the four-point limit',()=>{
  const p={quote:'up to 162 million people',initialContent:3};
  const a={main_idea_accurate:true,relationships_clear:true,material_meaning_change:false,
    main_idea_evidence:'Millions of people work independently',supporting_evidence:[p.quote],
    conclusion_status:'captured',missing_dependencies:[],synthesis:{quality:'assembly'},
    relationship_explanation:'The survey establishes scale although the four categories are only named.'};
  const score=(score,changes={},raw=8)=>swt({...p,score},{sentence_complete:true,summary_assessment:{...a,...changes}},raw,3).display;
  assert.equal(score(64,{relationships_clear:false}),64);
  assert.equal(score(70),73);
  assert.equal(score(71),75);
  assert.equal(score(79),79);
  assert.equal(score(81),81);
  assert.equal(score(71,{},7),71);
  assert.equal(score(64,{relationships_clear:false,missing_dependencies:[{effect:'missing central mechanism'}]}),64);
});

test('Accurate assembly calibration respects cohesion, missing evidence and adjacent raw marks',()=>{
  const assessment = {main_idea_accurate:true,relationships_clear:true,material_meaning_change:false,
    main_idea_span:[1,5],supporting_spans:[[6,12]],conclusion_status:'clearly_implied',missing_dependencies:[],
    synthesis_quality:'assembly',relationship_explanation:'The mechanism accounts for the result.'};
  const check=(score, changes={}, cohesion='adequate', raw=8)=>swt({score,quote:'the result',initialContent:3},
    {sentence_complete:true,cohesion,summary_assessment:{...assessment,...changes}},raw,3);
  for(let estimate=1;estimate<=90;estimate++){
    const display=check(estimate).display;
    if(estimate<71||estimate>88) assert.equal(display,Math.round((estimate+(estimate<71?75:84))/2));
    else {
      assert.ok(display>=75 && display<=84);
      assert.ok(Math.abs(display-estimate)<=4);
    }
  }
  assert.equal(check(74,{},'weak').display,74);
  assert.equal(check(74,{supporting_spans:[]}).display,71);
  assert.equal(check(74,{synthesis_quality:'partial'}).display,74);
  assert.equal(check(74,{conclusion_status:'missing'}).display,74);
  assert.equal(check(74,{},'strong',7.5).display,74);
  assert.equal(check(64,{material_meaning_change:true}).display,64);
  assert.equal(check(74,{missing_dependencies:[{effect:'the result'}]}).display,74);
});
