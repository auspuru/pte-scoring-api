'use strict';

function deliveryTrait(trait) {
  if (!trait) return null;
  const {score, maximum, status, descriptor, reason, coaching, nextStep} = trait;
  const words = Array.isArray(trait.words) ? trait.words.map(({word}) => ({word})) : [];
  const evidence = Array.isArray(trait.evidence) ? trait.evidence.map(({kind, phrase, start, end, impact, observation}) =>
    ({kind, phrase, start, end, impact, observation})) : [];
  return {score, maximum, status, descriptor, reason, coaching, nextStep, words, evidence};
}

module.exports = {deliveryTrait};
