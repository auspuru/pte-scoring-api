# IPT portal Phase 0 baseline

Baseline from current GitHub main `02f0935b0160199a80c88b5a21bb928955ff74be`. The 8 December handoff recorded production at `3239105aabc8a1af89a9df854d643b83000a40b6`. Current production revision and signed-in behavior were not independently verified. Since the handoff revision, main added Speaking Practice prosody scoring and Full Mock compatibility pins. Keep those changes when editing either shared runtime.

## Implementation order

| Phase | Scope and acceptance |
| --- | --- |
| 0 | Establish current-main evidence and fixtures. Record reproducible behavior, current test expectations and coverage gaps. |
| 1 | Make saved-answer Previous and Next read-only across Speaking, SWT, Essay, Reading and Listening. Show the exact submission or an explicit Resume draft or Practise action. Require zero starts, grading calls and automatic recording uploads from review. Preserve historical playback, save retries and protected mocks. |
| 2 | Migrate to one toolbar and owner-scoped list context. Verify canonical bank numbers separately from queue position, submitted and draft counts, list restoration, and explicitly empty results. |
| 3 | Align individual practice start, skip audio, timeout and retry with each engine's clock policy. Exercise duplicate submits, delayed saves and mobile controls. |
| 4A | Link verified report priorities to the task library and cited evidence to the exact historical response. Verify report completeness and exclusions. |
| 4B | Independently reproduce mock publication holds in a disposable database. Prove eligible automatic recovery and publication with fake providers, preserving confirmed results and genuine manual exceptions. Advance this work when a blocker is reproduced. |
| 5 | Add approved, fixed practice sets and public sign-in copy for all four skills, mocks and feedback. |
| 6 | Add measurable accessibility and performance checks, then benchmark current search before evaluating new search tooling. |

## Saved-answer matrix

Use synthetic submissions and drafts. In each task library choose View feedback or enter via My Progress with the saved attempt ID. For list-origin reviews, start with an explicit filter. Keep submitted-to-submitted, submitted-to-draft, and submitted-to-unattempted transitions separate. For My Progress with absent or mismatched context, keep the exact answer visible and disable movement. Capture the selected question ID, attempt ID, route view, player and timer state, and request method and path. On explicit draft resume, check the original response persists. On an explicit reattempt, check the new attempt has a distinct ID.

| Route and mode | Baseline observation | Phase 1 acceptance |
| --- | --- | --- |
| Repeat Sentence and Describe Image, Speaking individual practice | Source `speaking-practice.js` `moveQuestion` prefers a submitted record, otherwise resumes a draft with capture enabled or calls start. The shared resume path can prefetch saved playback or recover a pending recording. | Next across completed, draft and new items stays in feedback. The exact older recording plays on request only. Invalid and late results never replace the visible answer. |
| SWT, Writing individual practice | `practice-writing-workspace.js` `moveFeedback` opens the target's saved response, otherwise calls `openSwt` with start enabled. The older results handler in `index.js` also falls through to practice. | Completed filter stays on its selected queue. All-filter movement to draft or new targets shows read-only question details. Return restores selection and keeps the saved response intact. |
| Essay, Writing individual practice | The shared Writing feedback handler falls through to `openEssayQuestion` with resume and start. Legacy `moveEssayQuestion` in `index.js` can restore a draft/write state from results. | Keep the exact submission and question identity. No guide or timer begins until an explicit practice action. |
| Reading Drag & Drop, Reading individual practice | `reading-practice.js` `clickPracticeReview` shows a submitted response if one exists, otherwise resumes a draft or starts practice. A case in `reading-practice.test.js` currently asserts the old behavior. | Replace that expectation with an empty review, check draft and new targets, and retain the saved position for the four other Reading routes. |
| SST and Dictation, Listening individual practice via Writing Lab | `writing-lab-client.js` `movePractice` uses `openFeedback` for submitted neighbors, otherwise calls resume or start. The SST browser fixture reproduces a new ready attempt being created by Next. | Open saved feedback or `showEmptyFeedback` with the appropriate explicit action. Assert no attempt POST, prompt playback, timer or score request. Keep the failed-save and empty-context cases. |
| Protected Full and sectional mocks | These use distinct assessment state, clocks and report paths. Existing tests cover read-only submitted SWT mock reports and protected Writing input. | Verify mock navigation stays governed by its own mode. Compare pinned shared sources to the current exact compatibility baseline if Phase 1 changes them. |

For Phase 4B, `full-mock/recording.js` marks multi-container audio as interrupted. The instructor ledger in `mock-result-review.js` holds an opted-in report until publication. Five targeted Full Mock and instructor-review tests passed. They cover publication after provider recovery, preservation of verified marks during recovery, interrupted review handoff, and instructor exclusion and publication for a seeded interrupted recording. A fresh interrupted-upload fixture must still establish the route to that review state before any policy adjustment.

The catalogue coverage anchor is the unified-library browser case for 21 routes, including six Speaking, two Writing, five Reading and eight Listening routes. It checks library entry across the catalogue. Route-specific review transitions still need assertions when the shared controllers change.

## 2 December regression targets

| Historical symptom | Stable fixture and check | Status |
| --- | --- | --- |
| SWT Origin of Species leaves Completed | Bank ID `910498`. Seed two submitted responses with an unattempted bank item between them. Filter Completed, open Origin of Species, advance to the second submission and check timer and assessment calls. The fixture supplies the named passage and synthetic neighbors because the isolated server catalogue did not contain that ID at startup. | Passed at 390 px. Next stayed in Completed and opened the exact second submission with no timer or assessment call. |
| WFD #87 shows another number in feedback | At this baseline `wfd-practice-48` is canonical #87. Filter for #87 and open synthetic saved feedback. | Passed at 390 px. An unmatched number shows zero rows. Both surfaces show #87 and the attempt count stays unchanged. |
| SST Smile of Mother shows different counts | `pred26-user-sst-01`. Seed two submissions and one draft. Compare library status and actions with the feedback history. | Reproduced the count scope difference at 390 px. The library shows two submissions and offers the draft. Feedback shows the one other submission. No fixture record was lost. |

## Verification and rollback

Portal CI runs `npm ci`, checks committed frontend assets, then invokes `scripts/verify-full-mock-systems.js` against disposable PostgreSQL and Chromium. That runner invokes `verify-release.js` and runs the Speaking, Reading, Writing, Listening, practice library, authentication and Full Mock browser/system suites. The workflow explicitly skips browser cases named `Essay guide:`. Both push and pull-request workflow lookups returned zero runs for the exact baseline SHA, which carries `[skip ci]`.

Local verification used Node 24 and headless Chromium with synthetic accounts and responses. The focused unit batch passed all 291 cases. The 1366 px unified library check and the mobile My Progress, Listening save failure and empty-context, Writing workspaces, Describe Image and historical Read Aloud checks passed. The broader SWT review and Reading workspace checks at 390 px initially timed out at page navigation. Both passed on retry with Chromium restricted to local fixture traffic. Full PostgreSQL-backed systems, signed-in live flows and physical devices remain unverified.

Run Phase 1 on a separate branch from the baseline. Extend existing browser tests to assert the read-only replacement behavior, with completed-to-completed, draft and unattempted targets, old audio replay, invalid links, owner change, stale callbacks and rapid Next. Use the full safe release launcher for shared runtime changes and keep local, CI and live evidence distinct.

Phase 0 changes only test fixtures and this document. Roll back by reverting those changes. No runtime configuration, production data or deployment is involved.
