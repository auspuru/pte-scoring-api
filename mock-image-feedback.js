'use strict';

const { hash } = require('./scoring-jobs');
const { review, example, evidence } = require('./speaking-practice-image-feedback');

const overview = 'Describe Image content reviewed.';

function available(question, transcript) {
  return question?.type === 'di' && !!question.facts?.length && typeof transcript === 'string'
    && transcript.length <= 6000 && !!transcript.trim();
}

function createReviewer(callModel) {
  const pending = new Map();
  return async (owner, attempt, item, question, transcript) => {
    if (typeof callModel !== 'function') return null;
    const key = hash({ owner, attempt, item, question, transcript });
    if (!pending.has(key)) {
      const request = review(question, transcript, callModel).catch(() => null).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return pending.get(key);
  };
}

function limit(keyGenerator) {
  return require('express-rate-limit')({windowMs:60000,max:30,keyGenerator,standardHeaders:true,legacyHeaders:false,
    message:{error:'Please wait before requesting more image feedback.'}});
}

module.exports = { available, createReviewer, limit, overview, example, evidence };
