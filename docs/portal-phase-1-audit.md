# Phase 1 implementation audit

Compared the local change with the saved-feedback phase in the 8 December IPT portal plan. Baseline `02f0935b0160199a80c88b5a21bb928955ff74be`. Phase 0 is the preceding local commit.

| Acceptance criterion | Implementation and evidence |
| --- | --- |
| Review transitions stay read-only | Speaking, Reading, Listening, SWT and Essay distinguish the review transition from active practice. A completed neighbor opens its saved response. A draft or new neighbor remains in feedback with the question and explicit next action. Targeted browser checks cover saved-to-empty and saved-to-draft transitions. |
| Preserve historical submissions and audio | Exact attempt or timestamp lookup is retained. Other submissions are separate. Speaking review defers playback and binds asynchronous media to attempt, account and navigation. Legacy Read Aloud can load a recording locally to derive its missing pitch indicator. |
| Prevent review side effects | Speaking skips microphone and pending-upload recovery on review entry. Listening uses read-only retrieval and retains the existing player until the intended destination resolves. Writing and Reading show review without editors or timers. Speaking browser tests exercise invalid links, account changes and duplicate Next. |
| Preserve save paths and explicit practice | Active practice retains its save guards and fresh reattempt paths. Existing blocked-save fixtures keep the outgoing attempt in place. Listening’s browser regression verifies the attempt count changes only after selecting Practise. |
| Preserve mock compatibility | Reading shares a pinned Full Mock source. The exact preceding snapshot and checksums are recorded separately and tested with a synthetic saved assessment. The test completes the preceding snapshot and verifies a retry retains all 65 confirmed marks. |

Backend scoring and production deployment are outside this change. The standard frontend generator refreshes the main bundle, with content fingerprints updated for changed assets. GitHub Actions checks were skipped by request. Local verification uses synthetic sessions and fixtures. Full PostgreSQL-backed system verification and signed-in production verification remain outstanding.

Roll back by reverting the phase commit, including the generated bundle and compatibility pins.
