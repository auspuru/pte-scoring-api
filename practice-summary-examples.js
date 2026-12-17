'use strict';

const {createHash} = require('node:crypto');
const revisions = require('./content/practice-summary-examples.json');

// Display-only. A new transcript, passage or authored answer invalidates the
// revision. Neither the model nor the score conversion receives this lookup.
function example(task,question) {
  const original = task==='swt' ? question.teachingSample || question.sampleResponse : question.sample;
  if (!original || !question.text) return original;
  const key = createHash('sha256').update(JSON.stringify([task,question.text,original])).digest('hex');
  return revisions[key] || original;
}
function written(projected) {
  const sample=example('swt',projected);
  if (!sample || sample===(projected.teachingSample || projected.sampleResponse)) return projected;
  return {...projected,teachingSample:sample};
}
module.exports={example,written};
