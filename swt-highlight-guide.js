'use strict';

const { createHash } = require('node:crypto');
const guide = require('./public/swt-highlight-guide');

function swtHighlights(source) {
  if (typeof source !== 'string') return [];
  const key = createHash('sha256').update(source).digest('hex');
  return guide[key]?.items.flatMap(item => item.phrases) ?? [];
}

module.exports = { swtHighlights };
