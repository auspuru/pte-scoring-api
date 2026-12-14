"""Offline authoring and server-local question synthesis. See docs/kokoro-questions.md for the review workflow."""
import argparse
import hashlib
import fcntl
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile

import numpy as np

RATE = 24000
OUTPUT = Path('content/question-audio')
VOICES = ('af_heart', 'am_michael', 'bf_emma')
phrases = runpy.run_path(str(Path(__file__).with_name('generate-kokoro-coaching.py')))['phrase_parts']


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verify_runtime(runtime, setup):
    # Match the pinned model and embeddings from the two preparation scripts.
    require(sha((runtime / 'kokoro.onnx').read_bytes()) ==
            'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478', 'Unexpected model')
    digests = {
        'af_heart': 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
        'am_michael': '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
        'bf_emma': '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
    }
    with np.load(runtime / 'questions.npz') as bank:
        for voice in setup:
            require(voice in bank and sha(bank[voice].tobytes()) == digests[voice],
                    'Unexpected Kokoro voice ' + voice)


def approved(output, setup):
    receipt = output / f'pilot-{len(setup)}.json'
    require(not receipt.is_symlink(), 'Unexpected pilot link')
    review = json.loads(receipt.read_text())
    require(re.fullmatch(r'[A-Za-z0-9_-]+-[a-f0-9]{64}\.mp3', review['file']),
            'Unexpected pilot filename')
    pilot = output / review['file']
    require(review['voices'] == setup and review['approved'] is True
            and not pilot.is_symlink() and sha(pilot.read_bytes()) == review['sha256'],
            'Pilot needs staging review')


def plan(job):
    require(job['reviewed'] is True and job['status'] in ('new', 'missing-unrecoverable')
            and job['evidence'].strip(), 'Missing transcript or recovery review')
    return transcript_plan(job)


def transcript_plan(job):
    q = job['question']
    task, text = q['type'], q['text']
    require(re.fullmatch(r'[A-Za-z0-9_-]+', q['id']), 'Unsafe question ID')
    require(not q.get('audioUrl') and not q.get('audioKey') and not q.get('audioSource'),
            'Resolve existing bindings first')
    require(not q.get('audioAmbience') and not q.get('audioCues')
            and (not q.get('audioEndCue') or task == 'smw'), 'Unresolved cue')
    if task == 'smw':
        i = q['answer']
        require(type(i) is int and 0 <= i < len(q['choices']), 'Missing answer key')
        answer = q['choices'][i].strip().casefold()
        require(answer and answer not in text.casefold(), 'Check missing ending')
    if q.get('turns'):
        require(isinstance(q['turns'], list) and all(isinstance(t, list) and len(t) == 2
                and all(isinstance(x, str) for x in t) for t in q['turns']), 'Invalid turns')
        turns = [(name, line) for name, line in q['turns']]
        expected = [f'{name}: {line}' for name, line in turns]
        if q.get('narration'):
            expected.insert(0, 'Narration: ' + q['narration'])
        require(text == '\n'.join(expected), 'Turn order or transcript mismatch')
    else:
        require(not q.get('narration'), 'Unmapped narration')
        turns = [('solo', text)]
    names = list(dict.fromkeys(name for name, _ in turns))
    require(len(names) == job['speakers'] and len(names) in ((3,) if task == 'sgd' else (1, 2)),
            'Unclear speaker count')
    require(len({name.strip().casefold() for name in names}) == len(names)
            and all(name.strip() and name.strip().lower() not in ('?', 'unknown', 'narration')
                    for name in names), 'Unclear labels')
    voices = dict(zip(names, VOICES))
    if q.get('narration'):
        require(job.get('narrationVoiceOf') in names, 'Assign the introduction explicitly')
        turns.insert(0, (job['narrationVoiceOf'], q['narration']))
    # Only exact reviewed SST scripts may use colons as punctuation.
    checked_colons = False
    if ':' in text and task == 'sst' and not q.get('turns'):
        catalogue = Path(__file__).resolve().parents[1] / 'content/kokoro-reviewed-colons.json'
        checked_colons = json.loads(catalogue.read_text()).get(q['id']) == sha(text.encode())
    for _, line in turns:
        require(checked_colons or ':' not in line, 'Unresolved speaker label')
        require(not re.search(r'^\s*(?:speaker|student|person)\s*(?:\d+|[a-z])\s*[-–—.)]', line, re.I | re.M),
                'Unresolved speaker label')
        require(line.strip() and not re.search(r'[\[\]<>]|_{2,}|\b(?:inaudible|beep)\b', line, re.I),
                'Unresolved speaker label, cue or transcript')
    bounds = {'wfd': (95, 120), 'hiw': (95, 120), 'rs': (140, 160),
              'sgd': (140, 160)}.get(task, (130, 150))
    return turns, voices, bounds


def render(engine, turns, voices, bounds, beep):
    parts = []
    for name, line in turns:
        voice = voices[name]
        chunks = list(phrases(line))
        require(''.join(''.join(chunks).split()) == ''.join(line.split()), 'Phrase loss')
        for phrase in chunks:
            if parts:
                parts.append(np.zeros(3000))
            pcm, rate = engine.create(phrase, voice=voice, speed=0.95,
                                      lang='en-gb' if voice.startswith('b') else 'en-us')
            require(rate == RATE and len(pcm) > 1000 and np.isfinite(pcm).all()
                    and np.max(np.abs(pcm)) > .01, 'Invalid synthesis')
            parts.append(pcm)
    audio = np.concatenate(parts).astype('<f4')
    words = sum(len(line.split()) for _, line in turns)
    target = sum(bounds) / 2
    tempo = len(audio) * target / (words * 60 * RATE)
    require(.5 <= tempo <= 2, 'Extreme tempo change requires review')
    raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(RATE),
                                   '-ac', '1', '-i', '-', '-af', f'atempo={tempo}',
                                   '-f', 'f32le', '-'], input=audio.tobytes())
    wpm = words * 60 * RATE * 4 / len(raw)
    require(bounds[0] <= wpm <= bounds[1], 'Check speech rate')
    if beep:
        tone = .075 * np.sin(2 * np.pi * 1000 * np.arange(8400) / RATE)
        raw += np.concatenate([np.zeros(3600), tone]).astype('<f4').tobytes()
    return raw, wpm


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runtime', type=Path)
    parser.add_argument('job', type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--pilot', action='store_true')
    mode.add_argument('--approved-pilot', type=Path)
    args = parser.parse_args()
    job = json.loads(args.job.read_text())
    turns, voices, bounds = plan(job)
    q = job['question']
    path = OUTPUT / (q['id'] + '-' + sha(q['text'].encode()) + '.mp3')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    # Serialize the pilot check and publication, including concurrent CLI invocations.
    fd = os.open(OUTPUT, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        publish(args, job, turns, voices, bounds, path)
    finally:
        os.close(fd)


def publish(args, job, turns, voices, bounds, path):
    q = job['question']
    pattern = re.escape(q['id']) + r'-[0-9a-f]{64}\.mp3'
    require(not any(re.fullmatch(pattern, item.name) for item in OUTPUT.iterdir()),
            'Existing recording requires review')
    setup = list(voices.values())
    receipt = OUTPUT / f'pilot-{len(setup)}.json'
    if args.approved_pilot:
        require(args.approved_pilot.resolve() == receipt.resolve(), 'Wrong pilot setup')
        approved(OUTPUT, setup)
    else:
        require(not receipt.exists(), 'Pilot already exists')
    wpm = encode_question(args.runtime, path, q, turns, voices, bounds)
    report = dict(file=path.name, sha256=sha(path.read_bytes()), voices=setup, mapping=voices,
                  wpm=round(wpm, 2), approved=False, evidence=job['evidence'])
    if args.pilot:
        with receipt.open('x') as f:
            json.dump(report, f, indent=2)
    print(json.dumps(report))


def encode_question(runtime, path, q, turns, voices, bounds):
    setup = list(voices.values())
    verify_runtime(runtime, setup)
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(runtime / 'kokoro.onnx'), sess_options=options,
                                   providers=['CPUExecutionProvider'])
    engine = Kokoro.from_session(session, str(runtime / 'questions.npz'))
    raw, wpm = render(engine, turns, voices, bounds, q['type'] == 'smw')
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        result = Path(tmp) / 'question.mp3'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(RATE), '-ac', '1',
                        '-i', '-', '-ar', '48000', '-b:a', '192k', str(result)], input=raw, check=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-i', str(result), '-f', 'null', '-'], check=True)
        os.link(result, path)
    return wpm


if __name__ == '__main__':
    main()
