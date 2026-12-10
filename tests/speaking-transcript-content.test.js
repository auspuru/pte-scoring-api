'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { create } = require('../speaking-transcript-content');
const content = require('../speaking-pearson-content');

const audio = Buffer.from('synthetic learner recording');
const recording = {
  mime: 'audio/wav',
  data: audio.toString('base64'),
  hash: createHash('sha256').update(audio).digest('hex')
};
const image = {
  type: 'di', title: 'Campus trips', imageCategory: 'line',
  facts: ['Trips rose from 200 to 450, with a brief fall in 2021.']
};
const description = 'Trips rose from 200 to 450 despite the brief fall.';
const model = 'text-model-fixture';

test('Read Aloud and Repeat Sentence use deterministic transcript marks without a content model call', async () => {
  let transcribes = 0;
  const assess = create({
    transcribe: async (saved, options) => {
      assert.equal(saved, recording);
      assert.equal(options.timeoutMs, 1000);
      transcribes++;
      return 'The library opens early.';
    },
    callModel: () => assert.fail('Word matching needs no content model'),
    model
  });
  for (const type of ['ra', 'rs']) {
    const result = await assess({ type, text: 'The library opens early.' }, recording, {
      singleReview: true, remainingTimeout: () => 1000
    });
    assert.equal(result.total, type === 'ra' ? 4 : 3);
    assert.equal(result.contentReview.method, 'blind-transcript-exact');
    assert.equal(result.contentReview.model, undefined);
    assert.equal(content.confirmed(result, recording, { singleReview: true }), true);
  }
  assert.equal(transcribes, 2);
});

test('Describe Image sends only transcript and source evidence to the text reviewer', async () => {
  let calls = 0;
  const assess = create({
    transcribe: async () => description,
    callModel: async (prompt, context) => {
      calls++;
      assert.equal(context.transcript, description);
      assert.equal(context.question, image);
      assert.match(prompt, /Trips rose from 200 to 450/);
      assert.doesNotMatch(JSON.stringify({ prompt, context }), new RegExp(recording.data));
      return {
        judgment: {
          score: 6, relevance: 'image-specific', accuracy: 'accurate', scoreImpact: null,
          requiredEvidence: { quote: 'Trips rose from 200 to 450', factIndices: [0], kind: 'relationship' },
          otherEvidence: []
        },
        reason: 'You linked the main increase with its exception.',
        nextStep: 'Keep the overall trend and the exception together.'
      };
    },
    model
  });
  const result = await assess(image, recording, { singleReview: true });
  assert.equal(calls, 1);
  assert.equal(result.total, 6);
  assert.equal(result.scoringModel, model);
  assert.equal(result.contentReview.method, 'transcript-rubric');
  assert.equal(content.confirmed(result, recording, { singleReview: true }), true);
});

test('An invalid recording, empty recognition or unverified rubric grade produces no mark', async () => {
  const assess = create({
    transcribe: async () => '...',
    callModel: () => assert.fail('No intelligible transcript reached the reviewer'),
    model
  });
  assert.equal(await assess(image, recording, { singleReview: true }), null);
  const neverTranscribe = create({ transcribe: () => assert.fail('Hash mismatch was sent to the recogniser') });
  assert.equal(await neverTranscribe(image, { ...recording, hash: 'different' }, { singleReview: true }), null);
  const unverified = create({ transcribe: async () => description, callModel: async () => null, model });
  assert.equal(await unverified(image, recording, { singleReview: true }), null);
});

test('A failed text request reaches the worker without a duplicate paid attempt', async () => {
  let calls = 0;
  const unavailable = Object.assign(Error('Text reviewer unavailable'), { status: 429 });
  const assess = create({
    transcribe: async () => 'The speaker explained the experiment.',
    callModel: async () => {
      calls++;
      throw unavailable;
    },
    model
  });
  const lecture = { type: 'rl', text: 'A lecture on experiments', facts: ['The speaker explained the experiment.'] };
  await assert.rejects(assess(lecture, recording, { singleReview: true }), error => error === unavailable);
  assert.equal(calls, 1);
});

for (const nativeAzureFeedback of [false,true]) test('Full Mock reuses the transcript and any confirmed Azure work after a Content failure ('+
  (nativeAzureFeedback?'native Azure':'saved delivery policy')+')', async () => {
  const { createAdapters } = require('../full-mock/adapters');
  const { ALL_QUESTIONS_POLICY } = require('../full-mock/aggregation');
  const { AZURE_CONTENT_VERSION } = require('../speaking-fluency');
  let transcribes = 0, reviews = 0, delivery = 0;
  const transcribe = async () => { transcribes++; return description; };
  const gradePearsonContent = create({
    transcribe, model,
    callModel: async () => {
      reviews++;
      if (reviews === 1) throw Object.assign(Error('Provider unavailable'), { status: 503 });
      return {
        judgment: {
          score: 6, relevance: 'image-specific', accuracy: 'accurate', scoreImpact: null,
          requiredEvidence: { quote: 'Trips rose from 200 to 450', factIndices: [0], kind: 'relationship' },
          otherEvidence: []
        },
        reason: 'You linked the main increase with its exception.',
        nextStep: 'Keep the overall trend and the exception together.'
      };
    }
  });
  const adapters = createAdapters({
    transcribe, gradePearsonContent, reviewFluency: null,
    assessLegacyDelivery: async (_, options) => {
      assert.equal(nativeAzureFeedback, false);
      assert.equal(options.transcript, description);
      delivery++;
      return { deliveryProvider: 'azure-speech-pronunciation', pronunciation: { score: 4 }, fluency: { score: 5 } };
    },
    assessNativeDelivery: async (audio, options) => {
      assert.equal(nativeAzureFeedback, true);
      assert.equal(audio, recording);
      assert.equal(options.transcript, undefined);
      assert.equal(options.nativeFeedback, true);
      delivery++;
      return { deliveryProvider: 'azure-speech-pronunciation', pronunciation: { score: 4 }, fluency: { score: 5 } };
    }
  });
  const response = { sealed: true, segments: [{ finished: true, chunkCount: 1 }] };
  const options = { recording, fluencyPolicy: AZURE_CONTENT_VERSION, completionPolicy: ALL_QUESTIONS_POLICY, nativeAzureFeedback };
  const failed = await adapters.assess(image, response, options);
  assert.equal(failed.reason, 'content-unavailable');
  assert.equal(failed.stages.transcription.value, description);
  assert.equal(failed.stages.nativeAzure?.status, nativeAzureFeedback?'complete':undefined);
  const assessed = await adapters.assess(image, response, { ...options, previous: failed.stages, run: 2 });
  assert.deepEqual(assessed.scores, { content: 6, pronunciation: 4, fluency: 5 });
  assert.equal(assessed.stages.content.value.contentReview.model, model);
  assert.deepEqual([transcribes, reviews, delivery], [1, 2, 1]);
});

test('Repeat Sentence practice applies the 80% rule only with the saved practice policy', async () => {
  const assess = create({
    transcribe: async () => 'one three two four five',
    callModel: () => assert.fail('Word matching needs no content model')
  });
  const question = { type: 'rs', text: 'one two three four five' };
  const saved = await assess(question, recording, { singleReview: true });
  const practice = await assess(question, recording, { singleReview: true, repeatContentPolicy: content.PRACTICE_REPEAT_80 });
  assert.equal(saved.total, 2);
  assert.equal(practice.total, 3);
  assert.deepEqual(practice.contentReview.marks, [3]);
  assert.match(practice.overview, /4 of 5 reference words in order \(80%\)/);
});
