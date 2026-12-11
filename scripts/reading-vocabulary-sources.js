'use strict';

const { paragraphId } = require('../public/contextual-vocabulary');
const { readingLibraries } = require('../public/practice-catalogue');
const bank = require('../public/reading-bank.json');

const readingTypes = new Set(['dropdown', 'wordbank', 'mcma', 'mcsa', 'reorder']);
const questions = readingLibraries(bank).filter(library => readingTypes.has(library.id))
  .flatMap(library => library.questions);
const sources = new Map(questions.flatMap(question => question.type === 'reorder'
  ? question.items.map(item => [paragraphId(question.uid, item.key), { passage: item.text }])
  : question.passage ? [[question.uid, question]] : []));

module.exports = sources;
