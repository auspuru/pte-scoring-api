# PTE Practice Lab portal pilot

The portal pilot starts with the first Read Aloud and Repeat Sentence questions and a curated set of Reading and Summarise Written Text passages. Word pronunciation and fixed Kokoro clips are pre-generated and tied to the approved text. A changed passage needs matching coverage before it can offer the controls.

To exercise the contextual vocabulary pilot, open the portal with `?practiceVocabulary=1`. Test Reading blank controls, screen-reader and keyboard behavior, the SWT editor and its saved review. Use the site’s original exercise audio when testing Repeat Sentence, Retell Lecture and Summarise Group Discussion.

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
