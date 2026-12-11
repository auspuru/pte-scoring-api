# PTE Practice Lab portal pilot

The portal pilot starts with the first Read Aloud and Repeat Sentence questions and a curated set of Reading and Summarise Written Text passages. Word pronunciation and fixed Kokoro clips are pre-generated and tied to the approved text. A changed passage needs matching coverage before it can offer the controls.

To include the SWT contextual vocabulary pilot, open the portal with `?practiceVocabulary=1`. Test Reading blank controls, screen-reader and keyboard behavior, the SWT editor and its saved review. Use the site’s original exercise audio when testing Repeat Sentence, Retell Lecture and Summarise Group Discussion.

## Reading all-word pilot

Reviewed Reading definitions are enabled by default. Open a covered question through the Reading practice libraries. Add `?practiceVocabulary=0` to turn the controls off, or `?practiceVocabulary=1` to include the existing SWT pilot. The release covers all 416 in-scope questions, with 40,460 definition positions. Examples from the original pilot are listed below.

| Question | Task | Visible words |
| --- | --- | ---: |
| Water Scarcity (`pte:RFIB_045`) | Drop-down blanks | 84 |
| Mountain Forest (`pte-nepal:reading-wordbank-user-20261125-003`) | Drag-and-drop blanks | 28 |
| How Winds Form (`pte:RFIB_001`) | Drop-down blanks | 77 |
| Bird Navigation (`pte:RFIB_003`) | Drop-down blanks | 93 |
| Bus routes (`v3:8`) | Multiple choice, multiple answers | 81 |

The static vocabulary file stores definitions by question UID, exact passage text and zero-based word position. Blank markers and answer controls are outside the word sequence. Edit the passage in the bank and regenerate and review its definitions before replacing the saved revision.

For offline drafting, run Qwen2.5-1.5B-Instruct Q4_K_M GGUF in llama.cpp on loopback, then run the generator from the repository root.

```bash
llama-server -m /path/to/qwen2.5-1.5b-instruct-q4_k_m.gguf --alias qwen2.5-1.5b-instruct --host 127.0.0.1 --port 3102 -t 2 -c 4096 -np 1
node scripts/generate-reading-vocabulary.js /tmp/reading-draft.json pte:RFIB_045
```

Review every draft in context before copying it into `public/reading-vocabulary-pilot.json`. Check repeated occurrences, function words and phrases, and remove anything that gives away a blank answer. Add a `phrase` only when the phrase explains the meaning better, and apply the same gloss to its words.

On the two-CPU Cloud workspace, llama.cpp b12977 took 32.3 seconds for Water Scarcity in six batches and 15.7 seconds for Mountain Forest in two batches. This measures generation after model load. At the Water Scarcity rate, the 36,950 words across 372 Reading practice passages would take about four hours of serial CPU generation. That estimate excludes review. The model draft had frequent copying and contextual errors, and the two pilot passages were edited word by word. On a page load, the portal requests the static JSON once when an eligible Reading practice passage opens. SWT vocabulary stays opt-in.

### Reuse reviewed definitions during offline drafting

The generator uses reviewed glossary entries by default and sends the remaining positions to Qwen. To benchmark Qwen without glossary reuse, run `node scripts/generate-reading-vocabulary.js --all-model /tmp/reading-all-model-draft.json pte:RFIB_045`. The mode leaves ambiguous words such as “by” and “wind” to the model and still requires contextual review. Keep the reviewed static definitions in the portal while evaluating drafts.

The trial reused 11 of 84 positions in Water Scarcity and 3 of 28 in Mountain Forest. In a paired run on the same two-CPU model server, Water Scarcity took 25.8 seconds with reuse versus 28.4 seconds with all-model drafting. Mountain Forest took 6.6 versus 7.1 seconds. Combined generation time fell by about 9%. These are single-run measurements and exclude model load and review. The benchmark glossary covered 116 of 36,950 positions across the current Reading bank and would remove 7 of 2,483 requests at the current batch size. Meaningful bank-wide savings will require more reviewed entries or reviewed rules for common words. The model echoed “by,” “accounts,” “for,” and “wind” during spot checks, so review remains necessary.

### Draft the Reading passage bank

The batch covers 416 Reading questions across Drop-down, Drag-and-drop, Multiple Answers, and Reorder Paragraphs. It includes 366 questions with a single passage and 211 separately keyed paragraphs in 50 Reorder Paragraphs questions. Single Answer practice retains its existing passage display. For a reviewed Reorder question, open Word meanings alongside the original sorting controls. The glossary uses the visible source and target order without reading the answer key.

```bash
node scripts/generate-reading-vocabulary.js --bank --resume /path/to/workspace/reading-bank-draft.json
node scripts/audit-reading-vocabulary.js /path/to/workspace/reading-bank-draft.json --complete
```

Generation checkpoints each completed passage or paragraph revision. Keep the draft outside `public/`. The audit flags stale revisions, missing positions, repeated target words, copied text and literal mentions of answer choices that aren't in the original passage. Each definition still needs a contextual review before it is served to learners. The Qwen3 4B Q4_K_M comparison filled all 112 positions in the benchmark passages in 68.9 seconds and still returned 39 verbatim echoes or empty meanings. It also glossed the winding route as “blow.” Neither comparison draft was added to the served file.

## Configure open-response comparison on an isolated portal instance

Install `requirements-speaking-kokoro.txt` into a Python virtual environment. Obtain the quantized Kokoro v1.0 ONNX model and `af_heart.bin` voice from the [Kokoro model repository](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/tree/1939ad2a8e416c0acfeecc08a694d14ef25f2231). The files used by the lab have the following SHA-256 values.

| Asset | SHA-256 |
| --- | --- |
| `onnx/model_quantized.onnx` | `fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478` |
| `voices/af_heart.bin` | `d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b` |

Convert the voice file with NumPy before starting the portal.

```bash
python -c 'import numpy as np; np.savez("kokoro-voices.npz", af_heart=np.fromfile("af_heart.bin", dtype="<f4").reshape(-1, 1, 256))'
```

Provide absolute paths for `PTE_KOKORO_PYTHON`, `PTE_KOKORO_MODEL` and `PTE_KOKORO_VOICES` in that instance. The first points to the virtual environment’s Python binary. The others point to the quantized ONNX model and converted voice archive. Comparison controls appear when all three settings are provided. Run the API regression with those same settings to include real inference.

For Railway, set `PTE_KOKORO_BUILD=1` to install the runtime in the build image. The build script verifies the model and voice checksums and synthesizes a short smoke-test clip. Set the runtime variables to the resulting paths.

| Variable | Railway build path |
| --- | --- |
| `PTE_KOKORO_PYTHON` | `/app/.kokoro/venv/bin/python` |
| `PTE_KOKORO_MODEL` | `/app/.kokoro/kokoro.onnx` |
| `PTE_KOKORO_VOICES` | `/app/.kokoro/kokoro-voices.npz` |

```bash
node --test tests/speaking-kokoro-coaching.test.js
```

The portal uses its existing recorded-response transcript as the starting text. Coaching edits and generated WAV audio are saved independently under the same authenticated attempt. Each instance runs one synthesis job at a time. Requests wait in the queue while workers are busy, and a pending request can resume after a restart. Use shared PostgreSQL and the same Kokoro configuration on every portal instance for a multi-instance pilot. The file-backed queue is for single-process local testing with synthetic accounts.

For Summarise Group Discussion, Kokoro reads the full transcript when it fits. Longer audio plays for 90 seconds with a short fade at the cutoff. The full transcript remains available, and the student has two minutes to record.

## Before extending coverage

Check physical microphones, cold generation time and playback on representative student devices. Verify the current attempt, grading input, authenticated replay and older saved feedback through the normal portal flows. Expand the two curated banks after approving the pilot audio and meanings, and integrate generation into question preparation before an all-bank release. Scored-mock review remains a separate rollout after individual practice validation.
