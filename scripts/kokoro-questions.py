"""Offline authoring only. See docs/kokoro-questions.md for the review workflow."""
import argparse
import hashlib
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


def plan(job):
    q = job['question']
    task, text = q['type'], q['text']
    require(job['reviewed'] is True and job['status'] in ('new', 'missing-unrecoverable')
            and job['evidence'].strip(), 'Missing transcript or recovery review')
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
    for _, line in turns:
        require(line.strip() and not re.search(r'[:\[\]<>]|_{2,}|\b(?:inaudible|beep)\b', line, re.I),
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
    require(not any(OUTPUT.glob(q['id'] + '-*.mp3')), 'Existing recording requires review')
    setup = list(voices.values())
    receipt = OUTPUT / f'pilot-{len(setup)}.json'
    if args.approved_pilot:
        require(args.approved_pilot.resolve() == receipt.resolve(), 'Wrong pilot setup')
        review = json.loads(receipt.read_text())
        require(review['voices'] == setup and review['approved'] is True and
                sha((OUTPUT / review['file']).read_bytes()) == review['sha256'],
                'Pilot needs staging review')
    else:
        require(not receipt.exists(), 'Pilot already exists')
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = ort.InferenceSession(str(args.runtime / 'kokoro.onnx'), sess_options=options,
                                   providers=['CPUExecutionProvider'])
    engine = Kokoro.from_session(session, str(args.runtime / 'questions.npz'))
    raw, wpm = render(engine, turns, voices, bounds, q['type'] == 'smw')
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
        result = Path(tmp) / 'question.mp3'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(RATE), '-ac', '1',
                        '-i', '-', '-ar', '48000', '-b:a', '192k', str(result)], input=raw, check=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-i', str(result), '-f', 'null', '-'], check=True)
        os.link(result, path)
    report = dict(file=path.name, sha256=sha(path.read_bytes()), voices=setup, mapping=voices,
                  wpm=round(wpm, 2), approved=False, evidence=job['evidence'])
    if args.pilot:
        with receipt.open('x') as f:
            json.dump(report, f, indent=2)
    print(json.dumps(report))


if __name__ == '__main__':
    main()
