# Desktop practice layouts

This is on by default. Use a local test account and finish any open attempt before reloading. In the browser console on the test origin, run:

```js
localStorage.removeItem('ipt.practice.desktop')
location.reload()
```

To limit the layout, set `ipt.practice.desktop` to comma-separated catalogue routes such as `swt,speaking-di,dictation`. This setting persists across users of the same browser profile and origin. To disable it between attempts:

```js
localStorage.setItem('ipt.practice.desktop', 'off')
location.reload()
```

The pilot targets individual speaking, writing and listening practice at 1024 CSS pixels and wider. Reading and protected exams are excluded. Existing controllers own submissions, scores, drafts and audio. The SWT review shows available saved feedback and does not request new corrections.

## Desktop checks

Run `node --test tests/desktop-practice.system.js` for task navigation, scope and fullscreen fallback checks. Set `IPT_TEST_DESKTOP=1` for enhanced-layout cases in the practice navigation browser suite. Use desktop name filters when testing desktop only.

For desktop regression testing, verify real microphone capture, playback and waveform seeking, older saved results, and fullscreen exit on supported browsers. Compare scores and saved answers before and after toggling the pilot. Keep the pilot disabled if any task loses its existing controls or feedback.

## Full mock desktop layout

The full and listening mocks share a player switch. On a local test origin between attempts run
`localStorage.setItem('ipt.mock.desktop', 'off')` and reload. Remove that key
and reload to restore the default layout. The layout applies from 1024 CSS pixels to equipment
setup, non-reading section introductions, personal introduction, speaking,
writing and listening questions. Reading questions and the
exam guard keep their existing presentation. Desktop speaking and writing sectionals, mock selection and reports use desktop-mocks.css from 1024 CSS pixels. The player switch does not disable these independent styles.
The progress bar uses the current question number and scored question count.
The actual timer and submission controls remain under the full mock controller.
