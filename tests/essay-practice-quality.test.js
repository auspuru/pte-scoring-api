'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {withPracticeQuality} = require('../essay-practice-quality');
const {MAXIMA} = require('../public/essay-scoring');
const grade = {scores:{...MAXIMA,total:26},scoreGate:{status:'valid'},taskRelevance:{status:'relevant'},
  promptCoverage:[{status:'addressed'}]};
const quality = result => withPracticeQuality(result).practiceQuality;
test('practice quality keeps gates, verified traits and previous records independent',()=>{
  assert.deepEqual(quality(grade),{version:'1.4',score:90,raw:90});
  assert.equal(grade.practiceQuality,undefined);
  for (const status of ['zero_form','zero_content']) assert.equal(quality({...grade,scoreGate:{status}}).score,10);
  for (const patch of [{score_provisional:true},{ai_feedback_degraded:true},{scores:{total:26}}])
    assert.equal(quality({...grade,...patch}),undefined);
});
test('argument quality matters more than surface accuracy at equal totals',()=>{
  const thin = {...grade,scores:{...MAXIMA,content:5,total:25}};
  const slip = {...grade,scores:{...MAXIMA,spelling:1,total:25}};
  assert.ok(quality(thin).raw < quality(slip).raw);
  assert.ok(quality({...thin,promptCoverage:[{status:'partial'}]}).raw < quality(thin).raw);
  assert.ok(quality({...thin,taskRelevance:{status:'minimal'}}).raw < quality(thin).raw);
  const issue = {category:'reasoning',priority:'major',affectsScore:true};
  assert.ok(quality({...thin,feedbackIssues:[issue]}).raw < quality(thin).raw);
  assert.deepEqual(quality({...thin,feedbackIssues:[{...issue,affectsScore:false}]}),quality(thin));
  assert.ok(!Number.isInteger(quality(thin).raw));
});
