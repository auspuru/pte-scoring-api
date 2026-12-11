'use strict';

const { readFileSync } = require('node:fs');
const { passageWords } = require('../public/contextual-vocabulary');
const questions = require('./reading-vocabulary-sources');

const [file, completeness] = process.argv.slice(2);
if (!file || (completeness && completeness !== '--complete')) {
  throw Error('Usage: node scripts/audit-reading-vocabulary.js DEFINITIONS.json [--complete]');
}

const data = JSON.parse(readFileSync(file, 'utf8'));
const issues = new Map();

function report(issue, id, position) {
  const details = issues.get(issue) ?? { count: 0, examples: [] };
  details.count++;
  if (details.examples.length < 8) details.examples.push(position == null ? id : id + ' #' + (position + 1));
  issues.set(issue, details);
}

const normalise = text => passageWords(text.normalize('NFKC')).map(match => match[0].toLowerCase()).join(' ');
const contains = (text, phrase) => (' ' + text + ' ').includes(' ' + phrase + ' ');

let passages = 0, positions = 0;
for (const [id, revisions] of Object.entries(data)) {
  const question = questions.get(id);
  const revision = question?.passage;
  if (!revision || Object.keys(revisions).length !== 1 || !Object.hasOwn(revisions, revision)) {
    report('question ID or passage revision mismatch', id);
    continue;
  }
  const words = passageWords(revision);
  const entries = revisions[revision];
  if (!Array.isArray(entries) || entries.length !== words.length) {
    report('wrong position count', id);
    continue;
  }
  const source = revision.split(/\[\[\d+\]\]/u).map(normalise);
  const choices = [...new Set([...((question.options ?? []).flat()), ...(question.bank ?? []), ...(question.choices ?? [])]
    .map(normalise).filter(choice => choice && !source.some(fragment => contains(fragment, choice))))];
  passages++;
  positions += words.length;
  entries.forEach((entry, index) => {
    if (typeof entry?.meaning !== 'string' || !entry.meaning.trim()) {
      report('missing meaning', id, index);
      return;
    }
    const meaning = normalise(entry.meaning);
    const phrase = typeof entry.phrase === 'string' ? normalise(entry.phrase) : '';
    if (!meaning || meaning === normalise(words[index][0])) report('empty or repeated target word', id, index);
    if (meaning.split(' ').length >= 4 && source.some(fragment => contains(fragment, meaning))) {
      report('copied passage text', id, index);
    }
    if (choices.some(choice => contains(meaning, choice) || (phrase && contains(phrase, choice)))) {
      report('mentions an answer choice absent from the passage', id, index);
    }
  });
}

if (completeness === '--complete') {
  for (const id of questions.keys()) {
    if (!Object.hasOwn(data, id)) report('missing passage', id);
  }
}
console.log(passages + '/' + questions.size + ' passage revisions, ' + positions + ' positions checked');
for (const [issue, { count, examples }] of issues) console.log(count + ' ' + issue + ' (' + examples.join(', ') + ')');
if (issues.size) process.exitCode = 1;
