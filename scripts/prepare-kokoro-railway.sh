#!/bin/sh
set -eu

runtime=${1:-/app/.kokoro}
mkdir -p "$runtime"
runtime=$(cd "$runtime" && pwd)
assets=$(mktemp -d "$runtime/.download.XXXXXX")
trap 'rm -rf "$assets"' EXIT

model_repo=https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231
curl -fsSL --retry 3 --retry-max-time 60 --max-time 180 "$model_repo/onnx/model_quantized.onnx" -o "$assets/kokoro.onnx"
curl -fsSL --retry 3 --retry-max-time 60 --max-time 60 "$model_repo/voices/af_heart.bin" -o "$assets/af_heart.bin"
(cd "$assets" && sha256sum -c <<'CHECKSUMS'
fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478  kokoro.onnx
d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b  af_heart.bin
CHECKSUMS
)
python3 -m venv "$runtime/venv"
"$runtime/venv/bin/python" -m pip install --no-cache-dir -r requirements-speaking-kokoro.txt
"$runtime/venv/bin/python" - "$assets" <<'PYTHON'
from pathlib import Path
import sys

import numpy as np

assets = Path(sys.argv[1])
voice = np.fromfile(assets / "af_heart.bin", dtype="<f4").reshape(-1, 1, 256)
np.savez(assets / "kokoro-voices.npz", af_heart=voice)
PYTHON

# Exercise the actual model and voice before publishing the build files.
printf '%s\n' '{"text":"Could we reschedule our meeting for tomorrow?","maxSeconds":1}' |
  "$runtime/venv/bin/python" scripts/generate-kokoro-coaching.py "$assets/kokoro.onnx" "$assets/kokoro-voices.npz" > "$assets/smoke.wav"
node -e 'require("./speaking-kokoro-coaching").wavDuration(require("node:fs").readFileSync(process.argv[1]))' "$assets/smoke.wav"
mv "$assets/kokoro.onnx" "$assets/kokoro-voices.npz" "$runtime/"
sh scripts/prepare-question-voices.sh "$runtime"
printf "%s\\n" "Kokoro runtime ready. Verified model, voice, and synthesized WAV."
