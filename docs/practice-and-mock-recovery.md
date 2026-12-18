# Practice and mock score recovery

## What to check first

Check the grade receipt independently of the account reminder. A background access error in admin view does not determine the grade. Never include session headers or student answers in logs.

## Practice

- Return a completed result as soon as it is ready. Practice targets one minute including retries. SWT, Essay and Speaking budget 54 seconds for server work and up to 58 seconds for the browser wait. SST has a one-minute window. Outages, invalid evidence and overloaded queues can still prevent a grade. Keep the answer available without showing an unverified number.
- The standalone writing standard retains the existing adjustments up to four points. Larger differences between validated values on the same 90-point scale use the rounded midpoint. Current two-reader SWT mocks reconcile native traits only after checking both readers. Full Content still requires corroboration. Disputes over form or zero credit retain the existing gate checks.
- In PostgreSQL, SWT returns a private receipt without a score until complete. Transient retries use 1, 3 and 8 seconds within the shared budget, respecting longer provider delays. Owner retries start a new budget. A verified checkpoint survives a history write failure. Replaying a successful submission returns the saved result. A file-only instance grades synchronously.
- Keep the receipt table private. Account deletion cascades to receipts. Preserve it during rollback.

## Mock tests

Target ten minutes for grading. Publish immediately when complete. At 15 minutes exclude unresolved questions, including unusable audio, from both earned and possible marks. An intentional blank or an assessed zero keeps its original treatment. No verified marks means no numerical score. Instructor holds and failed integrity checks remain protected.

New Full and integrated Listening sessions carry the deadline policy. Previously frozen sessions retain their original policy. The worker checks deadlines and report reads can finalize overdue attempts. Late responses cannot revise a released score. Speaking, Reading, Writing and legacy Listening use their own saved records to enforce the same cutoff. Writing uses the native weighted report on the remaining validated results if the versioned report could not finish.

For optional local diagnostics, set `IPT_WRITING_DIAGNOSTICS=1`. The legacy weighted report logs the ratio, pre-round value, active weight and dictation word sensitivity. Versioned reports log their native pre-round values. No answer text is included. A missing or invalid denominator cannot supply a valid mark. A shorter dictation set still gives each word more influence under the existing weights.

## Release and rollback

Use synthetic accounts and a disposable local database for the worker and browser tests in `tests/swt-queue-postgres.system.js`, `tests/swt-recovery-browser.system.js`, `tests/sectional-score-recovery.test.js` and `tests/full-mock-worker-storage.test.js`. Exercise a duplicate submission, reload, account switch, interrupted save and recovery. Compare totals and counts with the original scoring fixtures.

After an authorized deployment, check the queue and error rates before allowing retries on real records. For rollback, drain workers first, keep the database and receipts intact, and retain compatible readers for any mocks already started on the new snapshot. A prior binary alone cannot be assumed to understand a newer frozen snapshot.
