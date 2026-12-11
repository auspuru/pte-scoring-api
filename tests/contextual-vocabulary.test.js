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

test('all-word Reading definitions match each position of the exact bank passage', () => {
  const { passageWords, readingDefinitions } = require('../public/contextual-vocabulary');
  const data = require('../public/reading-vocabulary-pilot.json');
  const sources = require('../scripts/reading-vocabulary-sources');
  for (const [id, revisions] of Object.entries(data)) {
    const passage = sources.get(id)?.passage;
    assert(passage, id);
    assert.deepEqual(Object.keys(revisions), [passage]);
    const entries = readingDefinitions(data, id, passage);
    const visibleWords = passageWords(passage);
    assert.equal(entries.length, visibleWords.length);
    entries.forEach((entry, index) => {
      assert.equal(entry.position, index);
      assert.equal(entry.word, visibleWords[index][0]);
      assert.match(entry.meaning, /\S/);
    });
    assert.deepEqual(readingDefinitions(data, id, passage + ' '), []);
    assert.deepEqual(readingDefinitions(data, 'other-id', passage), []);
  }

  const water = reading.find(question => question.uid === 'pte:RFIB_045');
  const words = readingDefinitions(data, water.uid, water.passage);
  const accounts = words.findIndex(({ word }) => word === 'accounts');
  assert.equal(words[accounts].phrase, 'accounts for');
  assert.equal(words[accounts + 1].phrase, 'accounts for');
  assert.equal(words[accounts].meaning, words[accounts + 1].meaning);
  assert(new Set(words.filter(({ word }) => word === 'of').map(({ meaning }) => meaning)).size > 1);
});


test('reorder definitions match a stable paragraph key and reject another paragraph or changed text', () => {
  const { paragraphId, readingDefinitions } = require('../public/contextual-vocabulary');
  const data = require('../public/reading-vocabulary-pilot.json');
  const uid = 'pte-nepal:reading-reorder-user-20261125-003';
  const { items } = reading.find(question => question.uid === uid);
  for (const [item, other] of items.map((item, index) => [item, items[(index + 1) % items.length]])) {
    const id = paragraphId(uid, item.key);
    assert(readingDefinitions(data, id, item.text).length > 0);
    assert.deepEqual(readingDefinitions(data, paragraphId(uid, other.key), item.text), []);
    assert.deepEqual(readingDefinitions(data, id, item.text + ' '), []);
  }
});

test('word positions stay aligned across a missing word and the following multiword phrase', () => {
  const { readingDefinitions } = require('../public/contextual-vocabulary');
  const data = require('../public/reading-vocabulary-pilot.json');
  const question = reading.find(item => item.uid === 'pte-nepal:reading-wordbank-user-20261125-106');
  const entries = readingDefinitions(data, question.uid, question.passage);
  const shoelaces = entries.findIndex(entry => entry.word === 'shoelaces');
  assert(shoelaces >= 0);
  assert.equal(entries[shoelaces].meaning, 'Cords used to fasten shoes.');
  assert.deepEqual(entries.slice(shoelaces + 1, shoelaces + 3).map(({ word, phrase, meaning }) => [word, phrase, meaning]), [
    ['Drawing', 'drawing on', 'Using something as a source.'],
    ['on', 'drawing on', 'Using something as a source.']
  ]);
});
