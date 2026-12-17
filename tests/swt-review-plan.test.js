const test = require('node:test');
const assert = require('node:assert/strict');
const plans = require('../public/swt-review-plans');
const highlights = require('../public/swt-highlight-guide');
const { findPlan } = require('../public/swt-mock-feedback');
const { renderPlan } = require('../public/swt-mock-feedback');

test('each curated source has a summary plan', () => {
  assert.deepEqual(Object.keys(plans).sort(), Object.keys(highlights).sort());
  for (const plan of Object.values(plans)) {
    assert.ok(plan.main.trim() && plan.essential.trim());
    assert.equal(renderPlan(plan).includes("Optional detail"), !!plan.optional.trim());
  }
});
test('unknown sources stay blank and guide text is escaped', async () => {
  assert.equal(renderPlan(await findPlan('unrelated passage', plans)), '');
  assert.match(renderPlan({main:'<img>',essential:'x'}), /&lt;img&gt;/);
});
test('show guidance only for the original revision', async () => {
  const source = require('../passages.json').find(x => x.title === 'Product Life Cycle').text;
  assert.match((await findPlan(source, plans)).main, /product life cycle/i);
  assert.equal(await findPlan(source + ' Updated.', plans), null);
});
