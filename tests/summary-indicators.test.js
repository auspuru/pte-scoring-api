'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {summaryIndicators,feedbackScore} = require('../public/practice-studio');
const swt = {trait_scores:{content:2,grammar:2,vocabulary:2,form:1},raw_score:7,item_score_90:41};
const sst = {scores:{content:3,grammar:2,vocabulary:2,form:2,spelling:1},
  maxima:{content:4,grammar:2,vocabulary:2,form:2,spelling:2},total:10,maximum:12};
test('raw marks scale independently without changing performance or inventing corrections',()=>{
  const before=JSON.stringify([swt,sst]);
  const html=summaryIndicators('swt',{...swt,diagnostic_trait_scores:{content:4}});
  assert.equal(html.match(/<progress/g).length,4);
  assert.match(html,/Content<\/span><span>45\/90/);
  assert.doesNotMatch(html,/Spelling|41\/90|error/i);
  const spoken=feedbackScore({estimate:'57/90',sstResult:{...sst,sstCoveragePending:true}});
  assert.match(spoken,/57\/90/);
  assert.match(spoken,/Content<\/span><span>68\/90/);
  assert.match(spoken,/Spelling<\/span><span>45\/90/);
  assert.equal(spoken.match(/<progress/g).length,5);
  assert.equal(JSON.stringify([swt,sst]),before);
});
test('suppress incomplete, gated, unconfirmed and contradictory breakdowns',()=>{
  for(const patch of [{score_provisional:true},{ai_feedback_degraded:true},{practiceStandard:{status:'review'}},
    {mode:'local'},{content_details:{source:'local_fallback'}},{raw_score:8},{form_gate_triggered:true},
    {trait_scores:{...swt.trait_scores,content_max:2}},{trait_scores:{...swt.trait_scores,grammar:null}},
    {trait_scores:{...swt.trait_scores,form:0},raw_score:6}])
    assert.equal(summaryIndicators('swt',{...swt,...patch}),'');
  for(const patch of [{gated:true},{needs_semantic_review:true},{total:11},{maxima:{}},{scores:{}},
    {scores:{...sst.scores,spelling:-1},total:8}])
    assert.equal(summaryIndicators('sst',{...sst,...patch}),'');
  assert.equal(summaryIndicators('essay',swt),'');
});
