# Phase 4B mock recovery and publication audit

The baseline is `612cbf1`. The fixture reproduces the Full Mock hold using a sealed Repeat Sentence response with two audio containers. With the last chunk outstanding, the report stays pending. The predecessor's manual-review fixture also confirms the existing instructor route and preserves its evidence.

## Implemented policy

A Full Mock worker can automatically publish a report when its sole unresolved item is an interrupted spoken answer, another answer of that task is assessed, and the worker verifies both recorded segments from durable storage. Verification requires matching chunk hashes, successful decoding, bounded duration and an input- and snapshot-matched pending assessment with no saved grading stage. The publication records the interruption, recording evidence, question, exception note and deterministic operation. It does not score the missing interval between the segments.

An incomplete upload, corrupt or late media, provider outage, uncertain call, partial confirmed assessment, opted-in instructor hold or whole-task exclusion is insufficient for this release. Fresh Full and current Listening mocks already use the complete-coverage policy and continue recovering eligible provider failures rather than excluding them on a timer. Earlier available-marks snapshots retain their historical report policy. No historical records were backfilled.

The Full and current Listening status clock starts when eligible assessment begins, after media assembly where needed. Speaking uses the saved recording receipt time for each unresolved answer. The 10-minute threshold changes status messaging only. Retry budgets, valid provisional score denominators and publication permissions retain their existing contracts. Old entries without a trustworthy per-answer timestamp remain pending or held under their saved policy.

## Verification

| Requirement | Fixture |
| --- | --- |
| Upload, restart, concurrent workers, exactly-once publication | Two actual stored WAV containers, synthetic chunk receipts and two competing engines. The incomplete result stays pending. The last receipt releases the report with 64 assessed and one excluded. The owner sees it from the normal report and history HTTP endpoints, while a second synthetic account cannot read it. No grading provider is called. |
| Preserve original evidence | Compare all saved response manifests, confirmed jobs and the assessment snapshot before and after release. Check the one operation remains stable on rescan. |
| Recover provider errors without premature scores | Fake clock and provider replay for the complete-coverage 429 case, plus existing uncertainty, auth, billing and partial-grade checks. |
| Accurate pending status | Test the exact 10-minute boundary and a later Speaking recording whose own threshold has not yet elapsed. Confirm the status read changes neither score nor assessment state. |
| Preserve report claims and playback | Existing one-Read-Aloud provisional denominator, first-second Azure PCM and saved prosody tests. Staff review still requires explicit publication while the instructor ledger is held. |
| Frozen snapshots | Add exact source compatibility pins and test previous snapshots through completion without regrading confirmed work. |

The patch uses the existing worker lease and job state, and adds no database schema changes. The synthetic publication fixture uses the file-backed store and real local HTTP endpoints. GitHub Actions, mobile checks, live publication and PostgreSQL-backed browser systems were outside this run.

Local verification passed 148 focused tests plus four frozen-snapshot and provider-recovery checks. Desktop Chromium at 1365 px showed assessed, pending and excluded counts, the delay message, and a pending overall score for incomplete coverage.

The local commit can be reverted before release. If this policy has published reports in a deployed environment, a mitigation must keep the new exclusion reader and frozen-source compatibility so previously published reports stay readable.
