# Holistic speech delivery

New practice attempts, Speaking Mock profiles, Full Mock snapshots and the recorded contributions in Listening use `holistic-delivery-v3`. Saved attempts keep their original policy. The six covered tasks are Read Aloud, Repeat Sentence, Describe Image, Retell Lecture, Summarise Group Discussion and Respond to a Situation. Written and objective listening items retain their rubrics. No additional provider or audio model request is needed.

## Task-specific emphasis

Only new v3 DI, RL, SGD and RTS responses can earn four extra raw points per delivery trait, once before band conversion and any restart ceiling. Earlier v2 assessments retain the original blend and phrasing rules. No additional deduction applies.

The worker picks distinct transcript targets using task vocabulary, grammatical roles and nearby words. Require at least five measured targets and two possible idea breaks. At least 55% of targets must show prominence, 25% must show two or more signals and half the breaks must align with distinct pauses. Signals are local pitch, loudness and estimated lengthening relative to nearby words. Vowel groups approximate syllable count. These are heuristics, not semantic grading.

Source facts, prompt text and title only help select an example word the student actually said. The server sends teaching text and playback cues to students without reference material or internal thresholds. Offline calibration must key each recording by both attempt and question number using separate fields or an unambiguous separator.

## Evidence and scoring

- Use the mean of Azure PronScore and AccuracyScore for pronunciation and the mean of ProsodyScore and FluencyScore for fluency. Preserve provider evidence and manual overrides. The server uses midpoint bands for question marks and adjusted estimates for the 90-point display. A zero content gate takes precedence.
- Use the same pitch analyser as playback. Praat measures word pitch, intensity and quiet intervals. The English spaCy model estimates word roles and clause boundaries. Local RMS is compared with up to four neighbouring words on either side. Duration contributes to prominence. No separate speed penalty applies.
- A majority of prominent targets with up to four misses earns full emphasis credit. Expression, emphasis, breaks, rhythm and intensity moderate the existing graduated pitch tiers. A missing pitch track supplies no pitch adjustment.
- For longer answers other than Repeat Sentence, compare internal pauses of 0.24 to 1.2 seconds with estimated boundaries. Score each boundary independently using detected clauses and punctuation from a fully aligned transcript. Approximate word alignment only informs coaching. Pitch penalties and phrasing credit are independent. At least two opportunities and five content words are needed for the combined loudness check. Withhold positive pitch credit for continuous long speech or when fewer than half of two or more boundaries have an aligned pause. Keep the neutral 10–11 pitch interval.
- Three repeated sequences within ten seconds and two distinct repeated phrases corroborated in that same window by aligning the independent transcript trigger a fluency ceiling of one band. A single-word sequence requires three occurrences. A lower mark is never raised. Do not infer a change of meaning from a single correction.
- Apply the conservative mock correction once when at least two eligible long responses are available. Compute each skill’s correction only from its own contributing task types. Integrated marks receive the correction in proportion to the oral task contributions. A standalone question has no mock-wide correction. Short responses, limited coverage and missing acoustic evidence cannot establish a negative mock pattern by themselves.
- The server retains evidence separately from the teaching view. Feedback uses timed words, phrase playback and coaching text. Avoid interpreting inferred focus, pitch or a repeated phrase as proof of an error. Model timings can differ from the offline calibration transcripts.

## Local verification

Use Python 3.12, ffmpeg and Node. Install the local speech worker and run the isolated acoustic fixtures.

```sh
python3 -m venv .venv-speaking-praat
.venv-speaking-praat/bin/python -m pip install --only-binary=:all: -r requirements-intonation.txt
env -i PATH="$PATH" NODE_ENV=test PTE_TEST_INTONATION_AUDIO=1 node --test --test-concurrency=1 tests/speaking-intonation.test.js tests/speaking-praat-profile.test.js tests/student-voice-review.test.js tests/intonation-aggregate.test.js
```

The worker runs locally, serially per process. A worker failure gets one local retry when time permits. A persistent failure or exhausted deadline returns ACOUSTIC_RETRY to the assessment workflow. A completed analysis without reliable pitch keeps the provider blend with neutral pitch. Review missing measurement rates, latency, transcript quality and differences from held-out examination results before release. The calibration sample is small and cannot establish an official score conversion or guarantee against overprediction.
