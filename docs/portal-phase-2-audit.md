# Phase 2 audit and Listening implementation

This commit starts the shared question navigation migration with the eight individual Listening routes. The preceding Phase 1 commit is `2152e62`.

| Plan criterion | Implementation and verification |
| --- | --- |
| Shared question controls and separate bank and queue numbers | The shared toolbar accepts a canonical bank number separately from queue position. Listening uses Previous, Question list and Next in keyboard order. Dictation #87 shows the same number in its list, navigation and feedback. First and last movement controls disable at the applicable boundary. |
| Restore the task library | Listening restores focus to the question action used to enter it, or to an available action on the current row. The existing store carries search, filter and scroll. A single-result Dictation fixture checks the search and exact feedback button after return. |
| Keep counts scoped | Listening library rows show separate submitted and draft counts. The Smile of Mother fixture retains two submissions and one draft while feedback presents the other submission separately. |
| Preserve empty and filtered selections | The existing queue helper preserves an explicitly empty ID array; the no-match Dictation fixture shows zero rows. Current Listening libraries render the complete filtered list, so the legacy DOM fallback was left in place. |
| Mobile dock | Chromium checks passed at 320, 390 and 1363 px after giving the Listening dock buttons room to wrap at narrow widths. |

Remaining Phase 2 scope includes moving Speaking, Reading, SWT and Essay to the same toolbar pattern and checking cross-page selection, sort restoration after reload, and Back and Forward in the full portal.

## Later phases checked against current source

- Phase 3 starts from the existing Start question and Skip audio controls in the Speaking and Reading engines. The remaining work is a per-engine timing and save matrix covering expiry, duplicate submission and mobile keyboard behavior.
- Phase 4A has existing Full Mock task practice links in `public/full-mock-report.js`. Audit the displayed priority limits, exact historical answer links and sectional coverage before adding UI.
- Phase 4B has fixture evidence for automatic recovery after provider failure and instructor publication for a seeded interrupted recording. Fresh interrupted-upload recovery and student-visible publication are still open.
- Phase 5 has a practice-set API and launcher. The fixed weekly and exam-week sets and public entry copy remain in scope.
- Phase 6 remains after core navigation. Accessibility, performance and search benchmarking are still open.

GitHub Actions checks were skipped by request. Phase 2 changed individual Listening navigation and shared presentation. Roll back by reverting this commit, including the bundle and asset fingerprints.
