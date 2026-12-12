"""Generate individual Read Aloud practice samples offline from the speaking bank.

From the repository root, run sh scripts/prepare-kokoro-railway.sh /tmp/kokoro
then /tmp/kokoro/venv/bin/python scripts/generate-ra-previews.py /tmp/kokoro.
Requires Node and ffmpeg. Only changed or missing samples are rendered.
"""

import argparse
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

DIRECTORY = Path('public/assets/ra-preview')
EMMA_URL = ('https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/'
            'resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/voices/bf_emma.bin')
EMMA_HASH = '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73'
phrase_parts = runpy.run_path('scripts/generate-kokoro-coaching.py')['phrase_parts']


def render(engine, text, voice, locale):
    samples = []
    for phrase in phrase_parts(text):
        audio, rate = engine.create(phrase, voice=voice, speed=0.95, lang=locale)
        if (rate != 24000 or len(audio) <= 1000 or not np.isfinite(audio).all()
                or np.max(np.abs(audio)) <= 0.01):
            raise ValueError('Invalid synthesis for ' + phrase)
        samples.extend((audio, np.zeros(3000)))
    pcm = np.concatenate(samples).astype('<f4')
    if not 4 < len(pcm) / 24000 < 100:
        raise ValueError('Unexpected sample duration')
    return subprocess.run([
        'ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', '24000', '-ac', '1',
        '-i', '-', '-b:a', '56k', '-f', 'mp3', '-'
    ], input=pcm.tobytes(), stdout=subprocess.PIPE, check=True).stdout


def generate(runtime, temp):
    bank = json.loads(subprocess.check_output([
        'node', '-p', "JSON.stringify(require('./content/speaking-bank').questions.filter(q=>q.type==='ra'))"
    ]))
    passages = {q['id']: q['text'] for q in bank}
    DIRECTORY.mkdir(exist_ok=True, parents=True)
    manifest = DIRECTORY / 'passages.json'
    previous = json.loads(manifest.read_text()) if manifest.exists() else {}
    emma = subprocess.check_output(['curl', '-fsSL', '--retry', '3', EMMA_URL])
    if hashlib.sha256(emma).hexdigest() != EMMA_HASH:
        raise ValueError('Unexpected Kokoro British voice checksum')
    voices = temp / 'voices.npz'
    with np.load(runtime / 'kokoro-voices.npz') as source:
        np.savez(voices, af_heart=source['af_heart'],
                 bf_emma=np.frombuffer(emma, dtype='<f4').reshape(-1, 1, 256))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(runtime / 'kokoro.onnx'), sess_options=options,
                                   providers=['CPUExecutionProvider'])
    engine = Kokoro.from_session(session, str(voices))
    for key, text in passages.items():
        for locale, voice in [('en-us', 'af_heart'), ('en-gb', 'bf_emma')]:
            dest = DIRECTORY / f'{key}-{locale}.mp3'
            if dest.exists() and previous.get(key) == text:
                continue
            print('Rendering', dest, flush=True)
            dest.write_bytes(render(engine, text, voice, locale))
    manifest.write_text(json.dumps(passages, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runtime', type=Path)
    with TemporaryDirectory() as temp:
        generate(parser.parse_args().runtime, Path(temp))
