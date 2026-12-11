const assert = require('node:assert/strict');
const test = require('node:test');
const { findWords, passages } = require('../public/contextual-vocabulary');
const { readingLibraries } = require('../public/practice-catalogue');
const reading = readingLibraries(require('../public/reading-bank.json')).flatMap(library => library.questions);
const swt = require('../passages.json');

test('every curated definition identifies the intended occurrence in the current passage', () => {
  for (const [task, fixtures] of Object.entries(passages)) {
    for (const fixture of fixtures) {
      const source = (task === 'reading' ? reading : swt).find(item => (item.uid ?? item.id) === fixture.id);
      assert(source, fixture.id);
      const text = source.passage || source.text;
      const [occurrence] = findWords(text, task, fixture.id);
      assert.equal(occurrence.id, fixture.id);
      assert.equal(text.slice(occurrence.start, occurrence.start + fixture.word.length), fixture.word);
      assert.equal(findWords(text, task === 'reading' ? 'swt' : 'reading', fixture.id).length, 0);
    }
  }
});

test('the same spelling uses its local part of speech and definition', () => {
  const [verb] = findWords(reading.find(item => item.id === 'RFIB_016').passage, 'reading', 'pte:RFIB_016');
  const [noun] = findWords(swt.find(item => item.id === 18).text, 'swt', 18);
  assert.equal(verb.word, noun.word);
  assert.equal(verb.part, 'verb');
  assert.equal(noun.part, 'plural noun');
  assert.notEqual(verb.meaning, noun.meaning);
});

test('only the approved passage identity and complete source revision offer a definition', () => {
  const { context, id, revision } = passages.reading[0];
  assert.deepEqual(findWords(revision, 'reading'), []);
  assert.deepEqual(findWords(revision, 'reading', 'pte:RFIB_999'), []);
  assert.deepEqual(findWords(revision, 'mock', id), []);
  assert.deepEqual(findWords(context, 'reading', id), []);
  assert.deepEqual(findWords(revision.replace('Proponents argue', 'The study concludes'), 'reading', id), []);
  assert.deepEqual(findWords(revision, 'reading', id, context + ' ' + context), []);
  const review = revision.replace(/\[\[(\d+)\]\]/g, ' [[$1]] ');
  assert.equal(findWords(review, 'reading', id).length, 1);
});
