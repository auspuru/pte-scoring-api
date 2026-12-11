'use strict';

const { existsSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { resolve, sep } = require('node:path');
const { passageWords } = require('../public/contextual-vocabulary');
const questions = require('./reading-vocabulary-sources');

const batchSize = 16;
const model = process.env.PTE_READING_VOCAB_MODEL || 'qwen2.5-1.5b-instruct';


const args = process.argv.slice(2);
const allModel = args.includes('--all-model');
const wholeBank = args.includes('--bank');
const resume = args.includes('--resume');
const [output, ...ids] = args.filter(arg => !['--all-model', '--bank', '--resume'].includes(arg));

// Keep the pilot list narrow. Words such as "by", "over" and "wind" need sentence context.
const reviewedGlosses = new Map(Object.entries({
  agricultural: 'Connected with farming.',
  aquifers: 'Layers of rock or soil that hold groundwater.',
  billion: 'A thousand million.',
  forty: 'The number 40.',
  glaciers: 'Large masses of ice that move slowly.',
  groundwater: 'Water held below the ground in soil and rock.',
  kilometres: 'Units of distance equal to a thousand metres.',
  kilometre: 'A unit of distance equal to a thousand metres.',
  million: 'One thousand thousand.',
  mountains: 'Very high areas of land.',
  percent: 'Parts out of every hundred.',
  scenery: 'The natural views in a place.',
  seventy: 'The number 70.',
  three: 'The number 3.',
  trillion: 'A thousand billion.',
  two: 'The number 2.'
}));

const reviewedPhrases = new Map(Object.entries({
  'on the other hand': 'Introduces a different side of the issue.',
  'as a result of': 'Because of what is mentioned next.',
  'in addition to': 'Along with the thing already mentioned.',
  'in contrast to': 'Shows how two things differ.',
  'in spite of': 'Even with the difficulty mentioned.',
  'in order to': 'For the purpose described next.',
  'on behalf of': 'Representing or acting for someone else.',
  'as a result': 'Because of what happened before.',
  'for example': 'Introduces a specific case.',
  'for instance': 'Introduces a specific case.',
  'such as': 'Introduces examples of the group.',
  'rather than': 'Shows which of two things is chosen or described.',
  'because of': 'Introduces the reason for something.',
  'even though': 'Shows that something happened despite a fact or difficulty.',
  'in contrast': 'Introduces a difference from what came before.'
}));

function phraseEntries(revision, words) {
  const entries = new Map();
  for (const [phrase, meaning] of reviewedPhrases) {
    const termCount = phrase.split(' ').length;
    for (let index = 0; index <= words.length - termCount; index++) {
      if (words.slice(index, index + termCount).some((_, offset) => entries.has(index + offset))) continue;
      const end = words[index + termCount - 1];
      const text = revision.slice(words[index].index, end.index + end[0].length).toLowerCase();
      if (text.replace(/\s+/gu, ' ') !== phrase) continue;
      for (let offset = 0; offset < termCount; offset++) entries.set(index + offset, { phrase, meaning });
    }
  }
  return entries;
}

async function batch(revision, targets) {
  let annotated = revision;
  for (const { word, position, offset } of [...targets].reverse()) {
    annotated = annotated.slice(0, offset) + '«' + word + '»{' + position + '}' + annotated.slice(offset + word.length);
  }
  annotated = annotated.replace(/\[\[\d+\]\]/g, '<blank>');
  const keys = targets.map(({ position }) => String(position));
  const schema = {
    type: 'object',
    properties: Object.fromEntries(keys.map(key => [key, { type: 'string', minLength: 3, maxLength: 90 }])),
    required: keys,
    additionalProperties: false
  };
  const response = await fetch('http://127.0.0.1:3102/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(180000),
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 680,
      response_format: { type: 'json_schema', schema },
      messages: [
        { role: 'system', content: 'You write brief definitions for English learners. Define each marked word as used in its sentence, even if it is a common word. Use 3 to 9 simple words. Explain the whole expression for a phrasal verb or idiom. Never supply a missing <blank> answer. For "We «set»{0} «off»{1} «at»{2} noon" return {"0":"began the journey","1":"began the journey","2":"indicates the time of departure"}. Output only the JSON object.' },
        { role: 'user', content: annotated }
      ]
    })
  });
  if (!response.ok) throw Error('Local model returned HTTP ' + response.status);
  const result = await response.json();
  const content = result.choices?.[0]?.message?.content ?? '';
  const parsed = JSON.parse(content);
  if (!keys.every(key => typeof parsed[key] === 'string' && parsed[key].trim())) {
    throw Error('Missing definitions: ' + content);
  }
  return keys.map(key => ({ meaning: parsed[key].trim() }));
}

async function main() {
  if (!output || [output, ...ids].some(arg => arg.startsWith('--')) || wholeBank === Boolean(ids.length)) {
    throw Error('Usage: node scripts/generate-reading-vocabulary.js [--all-model] [--resume] OUTPUT.json (--bank | QUESTION_ID ...)');
  }
  const publicDirectory = resolve(__dirname, '../public');
  const destination = resolve(output);
  if (destination === publicDirectory || destination.startsWith(publicDirectory + sep)) {
    throw Error('Write model drafts outside the public directory for review.');
  }
  const selected = wholeBank ? [...questions.keys()] : ids;
  for (const id of selected) {
    if (!questions.has(id)) throw Error('No Reading passage for ' + id);
  }
  const data = resume && existsSync(destination) ? JSON.parse(readFileSync(destination, 'utf8')) : {};
  let complete = 0;
  for (const id of selected) {
    const { passage: revision } = questions.get(id);
    const words = passageWords(revision);
    const saved = data[id]?.[revision];
    if (Array.isArray(saved) && saved.length === words.length && saved.every(entry => entry?.meaning?.trim())) {
      complete++;
      continue;
    }
    const started = performance.now();
    const entries = new Array(words.length);
    const phrases = allModel ? new Map() : phraseEntries(revision, words);
    const targets = [];
    for (const [position, match] of words.entries()) {
      const word = match[0];
      const meaning = allModel ? undefined : reviewedGlosses.get(word.toLowerCase());
      if (phrases.has(position)) entries[position] = phrases.get(position);
      else if (meaning) entries[position] = { meaning };
      else targets.push({ word, offset: match.index, position });
    }
    const generate = async group => {
      const definitions = await batch(revision, group);
      group.forEach(({ position }, index) => { entries[position] = definitions[index]; });
    };
    for (let start = 0; start < targets.length; start += batchSize) {
      const group = targets.slice(start, start + batchSize);
      try {
        await generate(group);
      } catch (error) {
        console.error(id, 'batch', start, error.message);
        for (let index = 0; index < group.length; index += 4) await generate(group.slice(index, index + 4));
      }
    }
    console.log(++complete + '/' + selected.length, id, words.length + ' words', targets.length + ' generated', (words.length - targets.length) + ' reused',
      ((performance.now() - started) / 1000).toFixed(1) + ' seconds');
    data[id] = { [revision]: entries };
    const temporary = destination + '.tmp';
    writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n');
    renameSync(temporary, destination);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
