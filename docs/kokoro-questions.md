# Offline question audio

Use Kokoro for all new synthetic question recordings. Preserve existing files and bindings. Check saved files on the volume and in the repository, previous caches, mocks and backups before marking an original unrecoverable. A playback endpoint can create new content and must never serve as a file check.

From the repository root run these preparation commands once with network access.

```sh
sh scripts/prepare-kokoro-railway.sh /tmp/k
sh scripts/prepare-question-voices.sh /tmp/k
```

Prepare a private JSON job with the unchanged question object under `question`, integer `speakers`, `reviewed: true` after transcript and speaker review, `status` of `new` or `missing-unrecoverable`, and a nonempty `evidence` string describing the checks. These are operator attestations. Never classify an existing unverified item as new. Use the verified spoken source text in `question.text`, including the correct recording transcript for HIW. Flag any conflicts with narration instructions. For SMW supply the incomplete text, choices and zero-based answer index. For dialogue provide ordered `turns` pairs of speaker and utterance matching the labelled lines in text. If an introduction is present, include `narration` and explicitly identify the speaker assigned the introduction in `narrationVoiceOf`. Flag uncertain labels or additional cue requirements.

Run offline with one confirmed pilot per speaker count.

```sh
/tmp/k/venv/bin/python scripts/kokoro-questions.py /tmp/k job.json --pilot
```

Inspect the generated MP3 under content/question-audio. Listen against the original transcript, verify speaker differentiation and order, pace, required cues and the missing ending. Check desktop and phone play and seek on staging with runtime TTS disabled. Record review evidence and only then set approved to true in the corresponding pilot receipt. For subsequent jobs select the matching receipt, for example for two speakers.

```sh
/tmp/k/venv/bin/python scripts/kokoro-questions.py /tmp/k next.json --approved-pilot content/question-audio/pilot-2.json
```

WPM uses whitespace-delimited spoken words over speech duration including pauses and excluding the SMW cue. The target is 107.5 for WFD and HIW, 150 for RS and SGD and 140 otherwise. This tool produces static assets only. Speaking and mock authors must bind new assets through their own authoring workflows. Keep all frozen papers unchanged.
