'use strict';

const { createHash } = require('node:crypto');
const scoring = require('./speaking-scoring');
const content = require('./speaking-pearson-content');
const academy = require('./describe-image-academy');

function gradeTranscript(question, transcript, review, { describeImagePolicy }) {
  return question.type === 'di'
    ? academy.grade(question, transcript, review, { contentPolicy: describeImagePolicy })
    : scoring.grade(question, transcript, review);
}

function create({ transcribe, callModel, model, gradeContent = gradeTranscript }) {
  return async function assessContent(question, recording, { singleReview, timeoutMs, remainingTimeout, describeImagePolicy, savedTranscript, repeatContentPolicy } = {}) {
    if (!content.hasRubric(question?.type) || typeof recording?.data !== 'string' || !recording.hash) return null;
    const audio = Buffer.from(recording.data, 'base64');
    if (!audio.length || createHash('sha256').update(audio).digest('hex') !== recording.hash) return null;

    const version = singleReview ? content.singleReviewVersion(singleReview) : content.VERSION;
    const exact = question.type === 'ra' || question.type === 'rs';
    const referenceWords = exact ? scoring.tokens(question.text).length : 0;
    if (!version || exact && !referenceWords) return null;
    const maximum = question.type === 'ra' ? referenceWords : exact ? 3 : 6;
    const deadline = Number.isFinite(timeoutMs) ? Date.now() + timeoutMs : Infinity;
    function budget() {
      const remaining = Math.min(deadline - Date.now(), remainingTimeout ? remainingTimeout() : Infinity);
      if (remaining <= 0) throw Object.assign(Error('The question assessment window expired.'), { code: 'assessment_deadline' });
      return Number.isFinite(remaining) ? { timeoutMs: remaining } : {};
    }

    const recognised = savedTranscript?.recordingHash === recording.hash
      ? savedTranscript.text
      : await transcribe(recording, budget());
    if (typeof recognised !== 'string' || recognised.length > 6000 || !scoring.tokens(recognised).length) return null;
    const transcript = recognised.trim();
    let providerError;
    const review = async (prompt, context) => {
      if (providerError) throw providerError;
      try {
        return await callModel(prompt, { ...context, ...budget() });
      } catch (error) {
        providerError = error;
        throw error;
      }
    };
    const result = exact
      ? scoring.exact(question, transcript, { requireMeaningfulRepeat: true, orderedMatches: question.type === 'rs' && repeatContentPolicy === content.PRACTICE_REPEAT_80 })
      : await gradeContent(question, transcript, review, { describeImagePolicy });
    if (providerError) throw providerError;
    if (!result || result.maximum !== maximum || !Number.isInteger(result.total) || result.total < 0 || result.total > maximum ||
        result.score_provisional || result.needs_semantic_review ||
        !exact && (result.scoringMode !== 'ai' || result.contentStatus !== 'assessed')) return null;

    return {
      ...result, version, transcript, recordingHash: recording.hash,
      scoringMode: exact ? 'deterministic-transcript' : 'ai',
      status: 'assessed', contentStatus: 'assessed', score_provisional: false,
      contentReview: {
        method: exact ? 'blind-transcript-exact' : 'transcript-rubric',
        marks: [result.total],
        ...(exact ? {} : { model })
      },
      ...(exact ? {} : { scoringProvider: 'openai', scoringModel: model })
    };
  };
}

module.exports = { create };
