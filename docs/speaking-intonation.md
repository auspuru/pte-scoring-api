# Holistic speech delivery

New practice attempts, Speaking Mock profiles, Full Mock snapshots and the recorded contributions in Listening use `holistic-delivery-v9-4d`. Saved attempts keep their original policy. The six covered tasks are Read Aloud, Repeat Sentence, Describe Image, Retell Lecture, Summarise Group Discussion and Respond to a Situation. Written and objective listening items retain their rubrics. No additional provider or audio model request is needed.

## Version 4D

For complete six-task reports with valid 3D evidence, retain candidate scores through 75. At 76 or higher require two of mean extended accuracy at least 93%, matched boundaries at least 30%, and pooled emphasis hits over targets at least 70%. On failure remove the mock credit and cap the pre-credit score at 75. Missing or invalid emphasis counts cannot earn that vote. Incomplete delivery calibration retains the previous no-credit fallback. This implements the experimental 4B rule. Frozen 3D attempts retain their original credit.

## Version 3D

Keep 3C response scoring. Apply the experimental adjustment once to the rounded speaking baseline in complete mocks covering all six task types. Exclude omitted responses. Include zero Repeat Sentence marks. Missing extended delivery evidence disables the adjustment. Listening and single practice questions retain 3C behaviour.

Use percentages R (Repeat Sentence content), C (extended response content), A (mean phoneme accuracy across extended responses) and H (total matched pauses divided by total detected boundaries across extended responses). Multiply five linear ramps from zero to one over baseline 55–65, R 40–55, C 60–75, A 85–90 and H 20–40. Multiply the result by the value of `15 + (R-70)/3 + 0.4*(H-50)` clipped to 0–15. Add to the rounded baseline, round and cap at 90. This is an experimental practice estimate based on limited samples.

## Version 3C

Keep the 3B content rules, weights and clarity checks. Use only the strongest positive adjustment for pitch, phrasing or task emphasis, capped at eight raw points with consistent phrasing and four otherwise. Exclude routine greetings and closings from open-response prominence targets. Suppress rewards for repeated disruptive pauses, missed boundaries, weak or repetitive delivery, insufficient emphasis, missing pitch or a span of ten or more. A negative adjustment takes precedence. A wide span alone cannot identify an exaggerated word for coaching.

Require at least two distinct measured silences of 300 ms or longer inside linked phrases, excluding detected boundaries. At rates of 3, 5, 7 and 10 per 100 words, reduce raw fluency by 2, 4, 6 and 8 points respectively. Use the larger deduction if a delivery penalty already applies. A repeated break can remove bonus eligibility for both traits. The deduction itself applies only to fluency.

The earlier component rules below remain applicable to saved attempts. For 3C the combination rules above take precedence.

## Task-specific emphasis

Version 3B, 2B and v3 DI, RL, SGD and RTS responses can earn four extra raw points per delivery trait, once before band conversion and any restart ceiling. Earlier v2 assessments retain the original blend and phrasing rules. No additional deduction applies.

The worker picks distinct transcript targets using task vocabulary, grammatical roles and nearby words. Require at least five measured targets and two possible idea breaks. At least 55% of targets must show prominence, 25% must show two or more signals and half the breaks must align with distinct pauses. Signals are local pitch, loudness and estimated lengthening relative to nearby words. Vowel groups approximate syllable count. These are heuristics, not semantic grading.

Source facts, prompt text and title only help select an example word the student actually said. The server sends teaching text and playback cues to students without reference material or internal thresholds. Offline calibration must key each recording by both attempt and question number using separate fields or an unambiguous separator.

## Evidence and scoring

- Use the mean of Azure PronScore and AccuracyScore for pronunciation and the mean of ProsodyScore and FluencyScore for fluency. Preserve provider evidence and manual overrides. The server uses midpoint bands for question marks and adjusted estimates for the 90-point display. A zero content gate takes precedence.
- Use the same pitch analyser as playback. Praat measures word pitch, intensity and quiet intervals. The English spaCy model estimates word roles and clause boundaries. Local RMS is compared with up to four neighbouring words on either side. Duration contributes to prominence. No separate speed penalty applies.
- A majority of prominent targets with up to four misses earns full emphasis credit. Expression, emphasis, breaks, rhythm and intensity moderate the existing graduated pitch tiers. A missing pitch track supplies no pitch adjustment.
- For longer answers other than Repeat Sentence, compare internal pauses of 0.24 to 1.2 seconds with estimated boundaries. Score each boundary independently using detected clauses and punctuation from a fully aligned transcript. Approximate word alignment only informs coaching. Pitch penalties and phrasing credit are independent. At least two opportunities and five content words are needed for the combined loudness check. Withhold positive pitch credit for continuous long speech or when fewer than half of two or more boundaries have an aligned pause. Keep the neutral 10–11 pitch interval.
- Three repeated sequences within ten seconds and two distinct repeated phrases corroborated in that same window by aligning the independent transcript trigger a fluency ceiling of one band. A single-word sequence requires three occurrences. A lower mark is never raised. Do not infer a change of meaning from a single correction.
- Apply the mock correction once. Compute each skill’s correction only from its own contributing task types. Integrated marks receive the correction in proportion to the oral task contributions. A standalone question has no mock-wide correction. Short responses, limited coverage and missing acoustic evidence cannot establish a negative mock pattern by themselves.
- The server retains evidence separately from the teaching view. Feedback uses timed words, phrase playback and coaching text. Avoid interpreting inferred focus, pitch or a repeated phrase as proof of an error. Model timings can differ from the offline calibration transcripts.

## Version 3B calibration

Keep the 2B rules below with two changes for new attempts.

- For native content marks 1 through 3, cap pronunciation at band 2 when measured mean phoneme accuracy is above zero and below 86. This includes Repeat Sentence at 3/3. Read Aloud is exempt. Preserve lower bands, manual marks and missing evidence. For a capped score the display uses the upper edge of band 2 at one decimal precision, keeping the original provider evidence intact.
- Scale both disruption deductions by the smaller of two linear ramps, each limited to 0–1. Repetitions rise from 0.5 to 1 per 100 words and low-scoring words from 1.5% to 3%. Both measures must exceed their lower thresholds for any deduction.

Saved `holistic-delivery-v5-2b` attempts retain the original thresholds and bands.

## Version 2B calibration

The existing Azure request asks for phoneme detail. Only validated word and sound observations are usable. A missing final sound score is unknown. Per-answer feedback offers short phrase, ending and breath drills. Only teaching text and playback clips are projected to students. Practice never pools independent attempts.

For positive pitch credit, multiply the existing earned fraction by twice the whole semitones above four, capped at eight points. At 5 to below 6 with zero prior adjustment, award two points for at least half emphasis without repetitive movement when ineligible for boundary analysis or consistent.

For a scored mock, apply the following once to the matching profile. Preserve prior aggregate delivery adjustments and content gates. Read Aloud does not contribute to Listening. The shared aggregation module does not read the student identity or prior exam scores.

- Use extended answers of 24 or more words from at least two different task types. Pool detected boundary opportunities and successful pauses. Take the median of the longest uninterrupted stretches, measured within each answer from the first to the last spoken word. A quiet interval of at least 240 ms separates stretches.
- Require mean response phoneme accuracy of at least 94 and at least two boundaries for a bonus. Scale boundary coverage linearly from 30% to 45% and the uninterrupted stretch from nine seconds down to five. Clamp each factor to 0–1, multiply the lower factor by three and round. A long stretch alone never creates a new deduction.
- Apply the three-point disruption adjustment only when immediate repetitions reach one per 100 words and words scoring below 60 reach 3%. A confirmed restart ceiling suppresses the repeat count for that response. Add one point of deduction for each supported risk. These are mean final-sound accuracy below 87, a task PronScore range above five, Repeat Sentence phoneme accuracy below 85, and mean PronScore below 85 together with mean prosody below 80.
- Use the three-point ramp only as a positive eligibility gate. The first pass instead uses the same ramp scaled to five across all extended responses with at least one observed boundary.
- Deduct one per included Read Aloud with a contiguous unmatched reference block of four or more tokens. Recognition errors can trigger this rule. Feedback about unclear words separately requires sound evidence.
- Round the first pass to 10–90. When the eligibility gate is positive add 0.4 per point above 75 up to four. When at least three disruption risks are active subtract 0.25 per point below 60 up to two. Round again and clamp. Integrated profiles use their contributing oral subset for the gate score.


These are experimental practice estimates. A small retrospective replay does not establish equivalence to official exam scores. Never adjust cutoffs to force an individual result.

## Local verification

Use Python 3.12, ffmpeg and Node. Install the local speech worker and run the isolated acoustic fixtures.

```sh
python3 -m venv .venv-speaking-praat
.venv-speaking-praat/bin/python -m pip install --only-binary=:all: -r requirements-intonation.txt
env -i PATH="$PATH" NODE_ENV=test PTE_TEST_INTONATION_AUDIO=1 node --test --test-concurrency=1 tests/speaking-intonation.test.js tests/speaking-praat-profile.test.js tests/student-voice-review.test.js tests/intonation-aggregate.test.js
```

The worker runs locally, serially per process. A worker failure gets one local retry when time permits. A persistent failure or exhausted deadline returns ACOUSTIC_RETRY to the assessment workflow. A completed analysis without reliable pitch keeps the provider blend with neutral pitch. Review missing measurement rates, latency, transcript quality and differences from held-out examination results before release. The calibration sample is small and cannot establish an official score conversion or guarantee against overprediction.
