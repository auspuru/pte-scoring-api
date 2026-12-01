'use strict';

const version = 'speaking-pearson-pronunciation-v1';
const maximum = 5;

const instructions = `Also score Pronunciation separately from Content. Listen to the whole student recording and judge how understandable the actual production of vowels, consonants, syllables, and word and sentence stress is to regular English listeners. Apply the published Pearson PTE Academic Score Guide pronunciation descriptors (p. 45):

5 Highly proficient: All vowels and consonants are easily understood. Assimilation and deletions are appropriate for connected speech. Word stress is correct throughout and sentence stress is fully appropriate.
4 Advanced: Vowels and consonants are clear and unambiguous. All words are easily understood even if there are a few minor vowel, consonant or stress distortions, including consonant sequences. Common words have correct stress and sentence stress is reasonable.
3 Good: Most sounds are produced correctly. Some consistent errors can make a few words unclear. Some consonants are regularly distorted, omitted or mispronounced in certain contexts. Stress-dependent vowel reduction may affect a few words.
2 Intermediate: Some vowels and consonants are consistently mispronounced, but at least two-thirds of speech is intelligible. Listeners may need to adjust to the accent. Some consonants are regularly omitted, consonant sequences may be simplified, and some word stress may be incorrect or unclear.
1 Intrusive: Many sounds are mispronounced, and listeners may struggle to understand about a third of the words. Many consonants may be distorted or omitted, consonant sequencing or stress may be atypical for English, and some unstressed words or syllables may be reduced, omitted or added.
0 Non-English: Pronunciation is largely characteristic of another language. Many sounds may be mispronounced, reordered or omitted, and listeners may find more than half of the speech unintelligible. Stressed and unstressed syllables differ substantially from English patterns, and several words may have the wrong number of syllables.

Use the descriptors holistically. Decide intelligibility directly from the audio. A regional or national accent, inferred background, or differences from a single preferred accent do not determine the mark. Supported sound and stress differences can distinguish 4 from 5 even when every word is easily understood. Judge the words actually spoken. Missing task content, wording choices, or transcript errors do not count as pronunciation faults. Silence, clipping, noise or too little assessable speech can make the trait unassessable. Return null for the score in that case, with a reason and empty evidence. Reserve zero for assessable speech meeting band 0.

For a scored response give one to three audible examples and time ranges in seconds within the recording. Use strength for a feature that supports the band (empty impact). Use score-impact for a feature that explains a gap in the published descriptor and state that gap, including any audible listener effect. Below 5 include a score-impact example. Quote only speech you can hear, using [unclear speech] when needed. Explain the band briefly in reason. Offer one concrete exercise or a specific strength to retain in coaching. Return this in the pronunciation object alongside the separate Content assessment.`;

function object(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

const schema = object({
  score: { type: ['integer', 'null'], minimum: 0, maximum },
  reason: { type: 'string', minLength: 1, maxLength: 1000 },
  coaching: { type: 'string', minLength: 1, maxLength: 700 },
  evidence: {
    type: 'array', maxItems: 3, items: object({
      kind: { type: 'string', enum: ['score-impact', 'strength'] },
      phrase: { type: 'string', minLength: 1, maxLength: 200 },
      start: { type: 'number', minimum: 0 },
      end: { type: 'number', minimum: 0 },
      observation: { type: 'string', minLength: 1, maxLength: 700 },
      impact: { type: 'string', maxLength: 400 },
    }),
  },
});

function hasText(value, limit) {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0;
}

function assessmentFrom(raw, seconds) {
  const { score, reason, coaching, evidence } = raw || {};
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isInteger(score) || score < 0 || score > maximum ||
      !hasText(reason, 1000) || !hasText(coaching, 700) || !Array.isArray(evidence) || !evidence.length || evidence.length > 3) return null;

  const observations = [];
  for (const item of evidence) {
    const { kind, phrase, start, end, observation, impact } = item || {};
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > seconds ||
        !hasText(phrase, 200) || !hasText(observation, 700) || typeof impact !== 'string' || impact.length > 400) return null;
    if (kind !== 'strength' && kind !== 'score-impact') return null;
    if ((kind === 'score-impact') !== Boolean(impact.trim())) return null;
    observations.push({ kind, phrase: phrase.trim(), start, end, observation: observation.trim(), impact: impact.trim() });
  }
  if (observations.some(item => item.kind === 'score-impact') !== (score < maximum)) return null;

  return { score, maximum, status: 'scored', reason: reason.trim(), coaching: coaching.trim(), evidence: observations, version };
}

module.exports = { instructions, schema, assessmentFrom };
