# Writing comparison and revision coaching

## Writing sectional mocks from V1.2

New complete Writing sectional mocks use two verified examiner passes by default. The server saves only the final V1.2 section estimate and continuous item qualities alongside the existing rubric results. Native results remain available for diagnosis. The client displays a pending state while the examiner is working. Missing credentials, inconsistent assessments or an expired ten-minute claim lead to an explicitly labelled native fallback. A claimed assessment is never automatically recharged. Assessments can require four additional model requests per eligible submission. Cost depends on actual tokens and provider pricing.

Set IPT_WRITING_V12=0 to stop new V1.2 grading. Existing saved V1.2 scores remain readable. There is no backfill. New V1.2 mocks include coaching cards. The separate coaching and private comparison switches below govern other flows. Keep the private comparison disabled for ordinary releases.

The 69 and 85 thresholds are evaluation targets. There is no guarantee of matching Pearson or automatic score adjustment based on a known result.

## Scope

- IPT_WRITING_COACH=1 enables additional coaching in Writing Lab after submission and standalone SWT and Essay practice. It reuses the published assessment. The standalone SWT page checks the feature flag without sending the answer again. The optional essay cards may be included in newly saved client history. Existing essay revision and SWT practice workflows remain in place.
- In Writing Lab, use **Practise a rewrite** followed by **Check my rewrite**. The authenticated POST to /api/writing-lab/attempts/:id/rewrite/:index accepts a draft only. It reloads the caller's saved task, runs a separate practice assessment and returns native marks, trait changes and evidence. The server never replaces the original. The draft is temporary. A normal practice reattempt starts a separate attempt. Comparing new work with an old score may reflect changes in assessment policy.
- IPT_WRITING_SHADOW=1 and OPENAI_API_KEY enable the server-only comparison for newly started, submitted Writing sectional mocks on that process. Private comparisons require all expected items, final grades and references. No history reads, polling requests or draft checks should initiate another paid comparison. Multi-skill Full Mock, Listening, Speaking and Reading calculations are unchanged.
- Disable the flags and restart to stop new work. Existing private files are retained. Keep the data directory outside all public static roots.

## Assessment flow

The saved grade is authoritative. Hold missing or contradictory evidence, gate blanks and no-credit submissions, and recompute WFD matching with the existing ordered word algorithm. Use the unrounded sum of matched words divided by the sum of reference words. No keyword weighting.

For eligible extended tasks, two separate Luna high passes receive only the task index, type, original source, answer and deterministic form value. Each pass uses a second blind essay content call with local sentence pointers. This is a lightweight cue extractor, not the complete offline NLP benchmark. The provider uses store=false. No Pearson targets or saved scores go to these calls. Exact quotations are checked for presence, which cannot by itself guarantee the explanation is correct.

For each pass, normalise the 0–90 traits. Use actual form. Weight SWT by 4/1/2/2, SST by 4/2/2/2/2 and Essay by 6/2/6/6/2/2/2 in examiner order. Average the essay fraction with its separate idea-only content fraction. Use means within each extended task type. Let S, E, T and W be the resulting fractions.

```
Q = 0.33 S^2.75 + 0.26 E^1.25 + 0.19 T + 0.22 W
V1.1 = 10 + 80 mean(Q)^0.46
C = 10 + 80 cbrt(mean(min(S,E,T))) W^0.25
V1.2 = V1.1 + 0.95 clamp(C - V1.1, 0, 4.5)
```

Means outside the task calculations are across passes. Round only the display value. Compare the native display, both combined estimates and the separate passes at 69 and 85. The runner never returns these numbers to a student. V1.2 can add up to 4.275, so an upward crossing alone is insufficient evidence of readiness.

## Operations and audit

Use one isolated worker and a private persistent volume. The private queue holds at most four jobs including the active one. It is best effort, serial and process local. Saturation, restarts, different replicas and unavailable storage can leave missing comparisons. A new job can make four additional paid requests. Draft checks have a separate per-user limit of eight requests per ten minutes and one concurrent draft per process. Extended drafts can incur native grading charges. WFD uses local matching.

An exclusive claim uses a hash of version, owner, attempt, start time, ordered sources and answers. Claims prevent automatic retries on shared storage. The sibling writing-shadow-private directory has mode 0700. Numeric results, boundary disagreements, model and usage are written atomically in files with mode 0600. No student names, original answers or free-text model comments are written to these files. Treat hashes and results as private data.

```sh
node scripts/audit-writing-shadow.js "$DATA_DIR/writing-shadow-private"
node --test tests/writing-shadow*.test.js tests/writing-coach*.test.js tests/practice-writing-coach.test.js tests/writing-rewrite.test.js
```

The CLI reports complete, held, unfinished and invalid records. Unfinished includes in-flight calls. Completed token counts exclude failed calls. Inspect provider billing separately. No automated requeue or publication is provided. Clearing a claim can cause another charge.

## Review evidence

The JavaScript equations reproduced the archived Python calculations for 14 pairs using frozen traits, synthetic text to exercise form checks and the same assumed WFD fractions. Maximum numerical discrepancy was below 0.0000000001. This verifies calculation parity only. The original comparisons used related practice attempts, mostly assumed perfect dictation and one reconstructed result. Neither the live examiner nor the 69/85 decisions have independent Pearson validation.

For ongoing validation, review fresh complete, source-matched attempts with known WFD credit. Separate practice tests and real exams, group repeated papers and inspect false-positive and false-negative rates at both thresholds.
