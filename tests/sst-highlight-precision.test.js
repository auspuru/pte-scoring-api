'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseHTML} = require('linkedom');
const vm = require('node:vm');
const fs = require('node:fs');
const {render} = require('../public/sst-feedback');
const script = fs.readFileSync(require.resolve('../public/sst-feedback'),'utf8');
const input = {
  transcript:'A and B. C and D.',
  response:'C flows from B and A.',
  highlights:[['A and B','D.'],['B. C']],
  ideas:[
    {status:'partial',main:'First claim',supporting:['Detail'],evidence:'B and A'},
    {status:'covered',main:'Second claim',evidence:'C flows from B'}
  ]
};
test('shared SST source words belong to each relevant idea and remain literal',()=>{
  const {document}=parseHTML(render(input));
  assert.equal(document.querySelector('.sst-transcript-text').textContent,input.transcript);
  assert.equal(document.querySelector('.sst-saved-summary').textContent,input.response);
  assert.equal(document.querySelectorAll('[data-sst-passage]').length,2);
  assert.match(document.querySelector('[data-sst-row="0"] details').textContent,/Optional supporting details/);
  assert.equal(document.querySelector('[data-sst-idea="0 1"]').textContent,'B');
  assert.equal(document.querySelector('[data-sst-evidence="0 1"]').textContent,'B');
});
test('ambiguous source and answer evidence never jump to an arbitrary occurrence',()=>{
  const {document}=parseHTML(render({transcript:'Two words. Two words.',response:'Again. Again.',highlights:[['Two words.']],
    ideas:[{main:'Point',status:'partial',evidence:'Again.'}]}));
  assert.equal(document.querySelector('mark, [data-sst-passage]'),null);
  assert.equal(document.querySelector('blockquote').textContent,'Again.');
});
test('SST jump selects every linked segment and resets only its own panel',()=>{
  const {document}=parseHTML('<html><body>'+render(input)+render(input)+'</body></html>');
  vm.runInNewContext(script,{document});
  const [one,two]=document.querySelectorAll('.sst-idea-feedback');
  const active=(panel,attribute)=>Array.from(panel.querySelectorAll('['+attribute+'].sst-highlight-active'),el=>el.textContent).join('');
  for(const panel of [one,two])panel.querySelector('[data-sst-passage="0"]').click();
  assert.equal(active(one,'data-sst-idea'),'A and BD.');
  assert.equal(active(one,'data-sst-evidence'),'B and A');
  one.querySelector('[data-sst-passage="1"]').click();
  assert.equal(active(one,'data-sst-idea'),'B. C');
  assert.equal(active(one,'data-sst-evidence'),'C flows from B');
  assert.equal(active(two,'data-sst-idea'),'A and BD.');
  assert.equal(one.querySelector('[aria-pressed="true"]').dataset.sstPassage,'1');
});
