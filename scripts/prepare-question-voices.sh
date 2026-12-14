#!/bin/sh
set -eu
runtime=${1:?Pass the runtime prepared by scripts/prepare-kokoro-railway.sh}
cd "$runtime"
repo=https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/voices
for voice in am_michael bf_emma; do
  test -f "$voice.bin" || curl -fsSL --retry 3 "$repo/$voice.bin" -o "$voice.bin"
done
sha256sum -c <<'SUM'
1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1  am_michael.bin
669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73  bf_emma.bin
SUM
venv/bin/python - <<'PY'
import numpy as np
with np.load('kokoro-voices.npz') as source:
    voices = {'af_heart': source['af_heart']}
for name in ('am_michael', 'bf_emma'):
    voices[name] = np.fromfile(name+'.bin', dtype='<f4').reshape(-1,1,256)
np.savez('questions.npz', **voices)
PY
