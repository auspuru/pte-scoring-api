'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const practice = require('../swt-practice-v14');
const format = require('../swt-judge-format');
const feedback = require('../public/swt-feedback');
const studio = require('../public/practice-studio');

test('Practice guidance accepts implicit connections without accepting keyword lists or modifying the mock tool', () => {
  const request = () => format.request('A passage', 'test', {checkSentence:true});
  const before = request();
  const standalone = practice.prepare(request());
  const prompt = standalone.messages[0].content;
  assert.match(prompt, /standalone SWT V1.4/);
  assert.match(prompt, /relationship implied/);
  assert.match(prompt, /disconnected fragments/);
  assert.deepEqual(request(), before);
  assert.ok(!before.tools[0].input_schema.required.includes('practice_percent'));
});

test('SWT practice preserves independent, evidenced estimates and historical displays', () => {
  const answer = 'Darwin gathered more evidence before publishing his controversial theory.';
  const evidence = {practice_excerpt:'gathered more evidence',practice_action:'Keep this sequence.',practice_percent:94};
  const q = practice.verified(evidence, answer, 3);
  assert.equal(q.score,85);
  assert.equal(practice.verified(evidence,answer,0).score,1);
  assert.equal(practice.verified(evidence,'Unrelated response',4),null);
  const saved = {trait_scores:{content:3,form:1,grammar:2,vocabulary:2},practice_version:'1.4',item_score_90:q.score};
  assert.equal(feedback.presentation(saved).score,85);
  assert.equal(studio.latestWritingScore([saved],'swt'),'Latest score: 85 / 90');
  assert.equal(feedback.presentation({...saved,item_score_90:null}).score,null);
  assert.equal(feedback.presentation({...saved,score_provisional:true}).score,null);
  assert.equal(feedback.presentation({...saved,practice_version:'1.3',item_score_90:77}).score,77);
});

test('Standalone direction anchors leave Content and the verified percentage independent', () => {
  const request = practice.prepare(format.request('A passage', 'test', {checkSentence:true}));
  assert.match(request.system, /reversed outcome/);
  assert.match(request.system, /qualitative comparison/);
  assert.match(request.system, /"assembly".*84–88 for practice_percent/);
  assert.match(request.system, /missing central links/);
  assert.equal(format.request('A passage','test').system,undefined);
  const answer = 'This answer expresses the comparison.';
  for (const content of [3,4]) {
    for (const [percent,score] of [[79,71],[96,86]]) {
      const assessment = practice.verified({practice_percent:percent,practice_excerpt:'comparison',
        practice_action:'Retain the comparison.'},answer,content);
      assert.equal(assessment.score,score);
    }
  }
});

test('Standalone provider receives a consistent synthesis check without new marks or output fields', () => {
  const provider = require('../mock-content-provider');
  const original = require('../swt-practice-v13');
  const answers = ['Rising costs reduced consumer demand.', 'Consumer demand fell because costs rose.',
    'Costs rose and higher costs reduced consumer demand.', 'Costs rose because consumer demand fell.'];
  const requests = answers.map(answer => {
    const make = () => format.request('Costs rose. Higher costs reduced consumer demand.\nStudent: '+answer,
      provider.LUNA_MODEL, {checkSentence:true});
    const wire = p => provider.request(p.prepare(make()), {model:provider.LUNA_MODEL});
    const current = wire(practice);
    assert.deepEqual(current.tools,wire(original).tools);
    assert.ok(current.input[0].content.includes(answer));
    return current.instructions;
  });
  assert.equal(new Set(requests).size,1);
  assert.match(requests[0], /both compress the same link/);
  assert.match(requests[0], /simply joins those source clauses/);
  assert.match(requests[0], /reverses the cause/);
  assert.match(requests[0], /same judgment and\s+practice estimate/);
  assert.equal(practice.verified,original.verified);
});
