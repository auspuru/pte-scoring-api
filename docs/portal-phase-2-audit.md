# Phase 2 audit and Listening implementation

The first Phase 2 change migrates the eight individual Listening routes. The Phase 1 commit is `2152e62`.

| Plan criterion | Implementation and verification |
| --- | --- |
| Shared question controls and separate bank and queue numbers | The shared toolbar accepts a canonical bank number separately from queue position. Listening uses Previous, Question list and Next in keyboard order. Dictation #87 shows the same number in its list, navigation and feedback. First and last movement controls disable at the applicable boundary. |
| Restore the task library | Listening restores focus to the question action used to enter it, or to an available action on the current row. The existing store carries search, filter and scroll. A single-result Dictation fixture checks the search and exact feedback button after return. |
| Keep counts scoped | Listening library rows show separate submitted and draft counts. The Smile of Mother fixture retains two submissions and one draft while feedback presents the other submission separately. |
| Preserve empty and filtered selections | The existing queue helper preserves an explicitly empty ID array; the no-match Dictation fixture shows zero rows. Current Listening libraries render the complete filtered list, so the legacy DOM fallback was left in place. |
| Mobile dock | Chromium checks passed at 320, 390 and 1363 px after giving the Listening dock buttons room to wrap at narrow widths. |

The completion notes below record the remaining migrations and browser history coverage.

## Later phases checked against current source

- Phase 3 starts from the existing Start question and Skip audio controls in the Speaking and Reading engines. The remaining work is a per-engine timing and save matrix covering expiry, duplicate submission and mobile keyboard behavior.
- Phase 4A has existing Full Mock task practice links in `public/full-mock-report.js`. Audit the displayed priority limits, exact historical answer links and sectional coverage before adding UI.
- Phase 4B has fixture evidence for automatic recovery after provider failure and instructor publication for a seeded interrupted recording. Fresh interrupted-upload recovery and student-visible publication are still open.
- Phase 5 has a practice-set API and launcher. The fixed weekly and exam-week sets and public entry copy remain in scope.
- Phase 6 remains after core navigation. Accessibility, performance and search benchmarking are still open.

GitHub Actions checks were skipped by request. The first Phase 2 change updates individual Listening navigation and shared presentation. Revert either Phase 2 commit with its bundle and asset fingerprints if that change needs to be rolled back.

## Completion across practice areas

- Speaking, Reading, SWT and Essay now use the shared question toolbar with a stable bank number, queue position, Previous, Question list and Next. Submitted and draft counts are labelled on the question rows. Speaking counts are scoped to the practice mode.
- Owner-bound browser history retains the selected queue and list context. The list entry is refreshed before opening a question. The community sort, Revision and New filters are captured with the task and restored on Back, Forward and reload. The SWT browser fixture exercises a Completed queue with an intervening unattempted item, then checks Back, reload and Forward with the reported sort selected.
- The individual practice libraries render the full filtered result set. Queue construction uses that selection and its visible sort, including when it spans the bank's legacy page boundaries. An explicitly empty render remains empty. Direct saved-answer links without a valid queue keep feedback available with movement disabled.
- The Reading navigation source is shared with protected Full Mock code. The compatibility bridge is pinned to the preceding exact sources. Frozen assessment fixtures check that both preceding snapshots complete and retain their confirmed marks.

Chromium coverage includes Speaking at 320, 390 and 1365 px, Listening at 320, 390 and 1363 px, and integrated Reading, SWT and Essay at 320 and 390 px. Tests use synthetic accounts and responses. GitHub Actions and deployment remain outside this local stack.
