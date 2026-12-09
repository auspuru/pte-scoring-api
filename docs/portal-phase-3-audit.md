# Phase 3 practice timing, audio and mobile controls

Baseline `b18ff94`. Phase 3 applies to individual practice. The current Listening engine owns the new response-clock flow. The older HIW and HCS banks continue to use the Reading player's historical audio sequence. Protected mocks and mock-backed sets retain their exam clocks and navigation.

| Plan criterion | Implementation and audit evidence |
| --- | --- |
| Untimed Start and response clock | Speaking and current Listening wait for Start question. For Listening, audio finish or skip opens the response through the existing server begin action. SWT and Essay start their response clocks when the editor opens. Reading objective practice starts its configured clock when the inputs open. |
| Skip before or during audio | Untimed Speaking and Listening let students select Skip audio before Start. The pre-start action does not open the microphone, play audio or start a response clock. Timed practice can skip during the existing lead-in. In-progress skip stops the current player and follows the regular preparation/response path. |
| Expiry and submission | Listening guards manual, timer and duplicate confirmation paths and retains the same response for retry. Speaking uses the existing single recording stop/upload path. Essay’s queued expiry callback is bound to its original prompt, clock and owner. SWT uses an absolute response deadline to account for throttled browser ticks. |
| Preserve mode and response on resume | SWT stores the response deadline, remaining time when paused, and practice mode by owner and passage in the current tab. Essay saves the clock when the editor opens, including an empty draft. Listening stores the pre-start skip choice by owner and attempt and retains the existing saved playback policy. |
| Empty responses and failures | Listening submits unanswered at expiry through the normal attempt handler. Reading completes the empty response with its normal objective result. SWT and Essay keep the existing empty-response rule and show the expiry message without grading an empty submission. Speaking retains the existing empty-recording handling. |
| Mobile and accessible controls | Listening announces the prompt stage and exposes the pre-start skip through the keyboard. Its submit control stays in the short editing viewport while an answer field is focused. Speaking moves focus to Start when the pre-start Skip control closes. |

No grading policies or provider configuration are changed. Use the standard frontend build and retain the existing content-addressed asset references. Local checks use synthetic accounts, recorded browser fixtures and fake providers. A short Chromium viewport simulates the reduced space available during mobile editing. It does not verify a physical phone keyboard. GitHub Actions checks were skipped as requested.

## Local verification

- The client suites cover manual start, Timed SST skip during the lead-in, Untimed SST and WFD skip before start, skip during playback, single submission under timer/manual races, failed submission retry, and Reading objective expiry.
- Chromium covers Speaking with a synthetic microphone, all eight Timed Listening tasks, Untimed Dictation keyboard operation in a 320×450 viewport, SWT clock reload, and Essay guide timing. The Essay guide fixture waits for the asynchronous question picker before opening the custom editor.
- The source and bundle checks passed. Both frozen Full Mock compatibility fixtures completed while retaining their earlier assessment snapshot and all 65 confirmed marks.

Roll back by reverting the Phase 3 commit. The SWT timer checkpoints are browser-session metadata and require no server migration.
