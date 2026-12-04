'use strict';

const {addMeasurements} = require('./speaking-praat');

function projectEvidence({kind, phrase, start, end, impact, observation, praat} = {}) {
  if (kind !== 'acoustic-observation') return {kind, phrase, start, end, impact, observation};
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start ||
      typeof observation !== 'string' || !observation.trim()) return null;
  return addMeasurements([{kind, start, end, observation: observation.trim()}], [praat])[0];
}

function azureScore90(raw) {
  return Number.isFinite(raw) && raw >= 0 && raw <= 100 ? Math.round(raw * 9) / 10 : null;
}

function deliveryTrait(trait, {strictAzure=false}={}) {
  if (!trait) return null;
  const {score, maximum, status, descriptor, reason, coaching, nextStep} = trait;
  const words = Array.isArray(trait.words) ? trait.words.map(({word}) => ({word})) : [];
  const evidence = Array.isArray(trait.evidence) ? trait.evidence.filter(Boolean).map(projectEvidence).filter(Boolean) : [];
  return {score, maximum, status, descriptor, reason, coaching, nextStep, words, evidence,
    ...(strictAzure ? {score90: Number.isFinite(score) && trait.manualOverride !== true && trait.provider !== 'openai'
      ? azureScore90(trait.raw) : null} : {})};
}

module.exports = {deliveryTrait, azureScore90};
