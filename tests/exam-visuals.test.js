'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Lecture and discussion visuals resolve locally for existing mock papers', () => {
  const root = path.resolve(__dirname,'../public');
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root,'exam-visuals.js'),'utf8'), {window});
  const questions = [
    ...require('../content/speaking-mocks').papers.flatMap(p=>p.questions),
    ...[...require('../full-mock/paper').registeredPapers(),
      ...require('../listening-mock/papers').registeredPapers()].flatMap(p=>p.questions.map(x=>x.question))
  ];
  for (const q of questions) {
    const html = window.examVisual(q);
    if (!['rl','sgd'].includes(q.type) || q.imageUrl || q.image) {
      assert.equal(html,'');
      continue;
    }
    const url = html.match(/src="(\/[^"]+)"/)?.[1];
    assert.ok(url && fs.statSync(path.join(root,url)).size > 0, q.id);
    assert.equal(window.examVisual({...q,imageUrl:'/original'}),'');
    assert.equal(window.examVisual({...q,image:true}),'');
  }
  assert.equal(window.examVisual({type:'rl',id:'unknown'}),'');
});
