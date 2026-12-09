# Phase 5 audit

## Curated practice

- Practice Hub opens a catalogue with Weekly practice and Exam-week practice. Each edition has a five-question Repeat Sentence, Describe Image and Write From Dictation set. Cards show the edition, IPT question bank source, count and a **Start this set** button. The existing random selector remains available.
- The server resolves the set ID against the versioned manifest and validates each bank item and its required media. A missing item hides the set from the catalogue and causes a stale launch to return HTTP 422. An unknown or retired set returns HTTP 410. Use a new set ID when publishing a different question order.
- The catalogue reads the existing **Seen in exam** reports for these tasks and displays the sum across the selected questions when the data supports a count. The label identifies student reports. A report lookup failure leaves the set available.
- The speaking and dictation engines save the ordered questions with the attempt. Saved history uses the attempt ID to resume and the set ID to repeat. Opening an active attempt restores the saved position and reapplies the existing fullscreen and timing rules. Going forward saves the current response, and the final item submits the set.
- The catalogue requires a signed-in account, and speaking cards follow the production speaking entitlement. Attempts retain owner checks and use the existing speaking and dictation endpoints. Teacher assignment routes, question progression, grading and report publication keep their existing behavior.

## Public entry

- Sign-in, registration and social metadata describe PTE Speaking, Writing, Reading and Listening, mock tests and feedback. The sign-in controls and IPT logo retain their existing markup and behavior apart from the displayed copy.

## Verification

- Focused tests cover all six manifest orders, repeat selection, missing and retired sets, tampered inputs, account isolation, timing metadata, and speaking reattempts.
- The desktop browser run uses synthetic accounts and audio. The local Chromium installation stalled on a minimal native fullscreen request, so the browser fixture simulates the fullscreen API while exercising the actual portal guard and runner.
- The frontend was rebuilt through the committed build script. Asset validation, scoped layout preservation checks and the saved Full Mock interruption regression tests ran locally. GitHub Actions and mobile checks were skipped.
