# Practice and mock score recovery

## What to check first

A successful HTTP response from `POST /api/grade` can contain a provisional result. Look at the response status, the provisional and review flags, and the receipt. An access check made by the account reminder is separate from the grading request. Never copy session headers into an issue or a log.

## Summarise Written Text practice

1. The student submits a summary against the current passage. The existing form gate still applies. For an accepted PostgreSQL job, a server-generated provisional practice score accompanies the receipt. Only the signed-in owner can read the submission.
2. The browser checks the receipt and reloads saved responses after navigation, reconnection or a restart. The original student, passage, answer, model, reference and scoring policy identify reusable work. The same submission returns its saved receipt, including after completion.
3. A worker uses the original grader. Transient failures retry after 30 seconds, 2 minutes and 10 minutes, or later if the provider specifies a longer delay. A lost worker after dispatch with no saved result requires a deliberate retry. Authentication, billing, source and validation problems require review.
4. A completed grade is saved before the worker updates history. The history entry, statistics and receipt commit together. A failed history write can resume from the saved grade. A later draft remains intact.
5. A provisional number stays out of confirmed scores, progress averages and mock calculations. Historical responses need complete, consistent marks and a matching passage to display a provisional score. A saved review cannot displace a confirmed result. Up to ten confirmed results and one additional review can be retained per passage.

The PostgreSQL schema is installed at portal startup. A file-only instance uses the synchronous route without a persistent job queue. The receipt table contains student responses and should be handled like other private student data. Account deletion cascades to the receipts. Do not truncate the table on rollback.

## Mock tests

- Full and Listening workers retry storage operations against the same run, lease, input and snapshot. Independent questions continue after an interrupted write. The next worker can reuse a verified stage. A provider request with an unknown outcome may still need a manual check.
- For a Full Mock, an unaffected skill can be shown once all its required marks are verified. An incomplete mock stays incomplete. The existing provisional deadline, publication policy, missing-answer rules, rubrics and weighting continue to apply. Instructor holds remain in force.
- Full and Listening history isolate failed snapshot checks. Speaking history reads the same verified interim marks as the individual report. A failed earlier Listening archive or stale summary cannot prevent newer results from refreshing.
- Reading and Writing workers verify immutable inputs before continuing interrupted work. The new Reading and section-level Writing claims can resume once before dispatch. A completed result can retry its database write without rerunning the examiner.

For optional local diagnostics, set `IPT_WRITING_DIAGNOSTICS=1`. The legacy weighted report logs the ratio, pre-round value, active weight and dictation word sensitivity. Versioned reports log their native pre-round values. No answer text is included. A missing or invalid denominator cannot supply a valid mark. A shorter dictation set still gives each word more influence under the existing weights.

## Release and rollback

Use synthetic accounts and a disposable local database for the worker and browser tests in `tests/swt-queue-postgres.system.js`, `tests/swt-recovery-browser.system.js`, `tests/sectional-score-recovery.test.js` and `tests/full-mock-worker-storage.test.js`. Exercise a duplicate submission, reload, account switch, interrupted save and recovery. Compare totals and counts with the original scoring fixtures.

After an authorized deployment, check the queue and error rates before allowing retries on real records. For rollback, drain workers first, keep the database and receipts intact, and retain compatible readers for any mocks already started on the new snapshot. A prior binary alone cannot be assumed to understand a newer frozen snapshot.
