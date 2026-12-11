"""Write a bounded 24 kHz mono PCM WAV for an editable coaching transcript."""

import argparse
import contextlib
import io
import json
import re
import struct
import sys
import textwrap
import wave

SAMPLE_RATE = 24_000
PCM_BYTES = 2
VOICE = "af_heart"
PAUSE_FRAMES = SAMPLE_RATE // 8
PAUSE = bytes(PAUSE_FRAMES * PCM_BYTES)
SENTENCE_END = re.compile(r"""(?<=[.!?])\s+(?=[A-Z“‘"'])|\n+""")
CLAUSE_END = re.compile(r"(?<=[,;:])\s+")
PHRASE_LENGTH = 180


def phrase_parts(text):
    for sentence in SENTENCE_END.split(text):
        if len(sentence) <= PHRASE_LENGTH:
            if sentence.strip():
                yield sentence.strip()
            continue
        for clause in CLAUSE_END.split(sentence):
            yield from textwrap.wrap(clause, width=PHRASE_LENGTH)


def fade_pcm(pcm):
    fade_frames = min(SAMPLE_RATE // 50, len(pcm) // PCM_BYTES)
    if fade_frames == 0:
        return pcm
    boundary = len(pcm) - fade_frames * PCM_BYTES
    layout = f"<{fade_frames}h"
    tail = struct.unpack_from(layout, pcm, boundary)
    steps = max(1, fade_frames - 1)
    faded = (round(sample * (fade_frames - index - 1) / steps)
             for index, sample in enumerate(tail))
    return pcm[:boundary] + struct.pack(layout, *faded)


def render_wav(synthesize, text, max_seconds, fill_limit=False):
    remaining = int(max_seconds * SAMPLE_RATE)
    frames = 0
    segments = []
    output = io.BytesIO()
    with wave.open(output, "wb") as stream:
        stream.setparams((1, PCM_BYTES, SAMPLE_RATE, 0, "NONE", "not compressed"))
        for phrase in phrase_parts(text):
            if not any(character.isalnum() for character in phrase):
                continue
            pcm = synthesize(phrase)
            phrase_frames = len(pcm) // PCM_BYTES
            pause = PAUSE_FRAMES if frames else 0
            complete = phrase_frames + pause <= remaining
            if not complete:
                if frames and not fill_limit:
                    break
                pause = min(pause, remaining)
                phrase_frames = remaining - pause
                pcm = fade_pcm(pcm[:phrase_frames * PCM_BYTES])
            if pause:
                stream.writeframesraw(PAUSE[:pause * PCM_BYTES])
                frames += pause
            stream.writeframesraw(pcm)
            if complete:
                segments.append({
                    "text": phrase,
                    "start": frames / SAMPLE_RATE,
                    "end": (frames + phrase_frames) / SAMPLE_RATE,
                })
            frames += phrase_frames
            remaining -= phrase_frames + pause
            if remaining == 0 or (not fill_limit and remaining <= PAUSE_FRAMES):
                break
        if not frames:
            raise ValueError("No speech audio was generated")
    return output.getvalue(), segments


def create_synthesizer(model, voices):
    import numpy as np
    import onnxruntime
    from kokoro_onnx import Kokoro

    settings = onnxruntime.SessionOptions()
    settings.intra_op_num_threads = 2
    settings.inter_op_num_threads = 1
    session = onnxruntime.InferenceSession(
        model, sess_options=settings, providers=["CPUExecutionProvider"]
    )
    kokoro = Kokoro.from_session(session, voices)

    def synthesize(phrase):
        samples, sample_rate = kokoro.create(phrase, voice=VOICE, speed=0.95, lang="en-us")
        if sample_rate != SAMPLE_RATE or not np.isfinite(samples).all():
            raise ValueError("Kokoro returned unsupported audio")
        if samples.size == 0 or np.max(np.abs(samples)) < 1 / 32767:
            raise ValueError("Kokoro returned silent audio")
        return (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()

    return synthesize


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("voices")
    args = parser.parse_args()
    payload = json.load(sys.stdin)
    text = payload["text"]
    max_seconds = payload["maxSeconds"]
    fill_limit = payload.get("fillLimit", False)
    if not isinstance(text, str) or not text.strip() or len(text) > 6000:
        raise ValueError("Expected a transcript of 1 to 6,000 characters")
    if type(max_seconds) not in (int, float) or not 1 <= max_seconds <= 120:
        raise ValueError("Expected a duration cap from 1 to 120 seconds")
    if not isinstance(fill_limit, bool):
        raise ValueError("Expected a boolean fillLimit")

    binary_stdout = sys.stdout.buffer
    with contextlib.redirect_stdout(sys.stderr):
        synthesize = create_synthesizer(args.model, args.voices)
        output, segments = render_wav(synthesize, text, max_seconds, fill_limit)
    print("COACHING_SEGMENTS=" + json.dumps(segments, separators=(",", ":")), file=sys.stderr)
    binary_stdout.write(output)


if __name__ == "__main__":
    main()
