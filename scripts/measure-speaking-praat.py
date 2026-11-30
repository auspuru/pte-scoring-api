"""Measure the recording windows selected by the spoken-feedback reviewer."""
import io
import json
import sys
import wave

import numpy as np
import parselmouth
from parselmouth.praat import call


def read_sound():
    # The portal audio converter emits 16 kHz, mono, signed 16-bit PCM.
    data = sys.stdin.buffer.read(4_300_001)
    if len(data) > 4_300_000:
        raise ValueError("Audio exceeds measurement limit")
    with wave.open(io.BytesIO(data), "rb") as audio:
        if audio.getnchannels() != 1 or audio.getsampwidth() != 2 or audio.getframerate() != 16000:
            raise ValueError("Unexpected converted audio format")
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2")
    if not 0 < len(samples) <= 130 * 16000:
        raise ValueError("Unexpected converted audio duration")
    return parselmouth.Sound(samples.astype(float) / 32768, sampling_frequency=16000)


def quiet_intervals(sound):
    grid = call(sound, "To TextGrid (silences)", 75, 0, -25, .24, .10, "quiet", "speech")
    count = call(grid, "Get number of intervals", 1)
    for i in range(1, count + 1):
        if call(grid, "Get label of interval", 1, i) != "quiet":
            continue
        start = call(grid, "Get start point", 1, i)
        end = call(grid, "Get end point", 1, i)
        if start > 0 and end < sound.duration - .001:
            yield start, end


def measure(sound, windows, scan_pauses=False):
    if not np.any(sound.values):
        return {"measurements": [None] * len(windows), "pauses": []} if scan_pauses else [None] * len(windows)
    stops = list(quiet_intervals(sound))
    pitch = sound.to_pitch_ac(time_step=.01, pitch_floor=75, pitch_ceiling=550)
    pitch_times = pitch.xs()
    frequencies = pitch.selected_array["frequency"]
    loudness = sound.to_intensity(minimum_pitch=75, time_step=.01)
    loudness_times = loudness.xs()
    levels = loudness.values[0]
    voiced = np.interp(loudness_times, pitch_times, (frequencies > 0).astype(float)) > .99
    reference_levels = levels[voiced]
    results = []
    for start, end in windows:
        if not 0 <= start < end <= sound.duration + .001:
            raise ValueError("Timestamp is outside the recording")
        span = frequencies[(frequencies > 0) & (pitch_times >= start) & (pitch_times <= end)]
        local_levels = levels[voiced & (loudness_times >= start) & (loudness_times <= end)]
        longest = max((min(end, b) - max(start, a) for a, b in stops), default=0)
        pitch_span = None
        if span.size >= 12:
            low, high = np.percentile(span, [10, 90])
            pitch_span = round(float(12 * np.log2(high / low)), 1)
        intensity_delta = None
        if local_levels.size >= 12 and reference_levels.size >= 12:
            intensity_delta = round(float(np.median(local_levels) - np.median(reference_levels)), 1)
        results.append({"pauseSeconds": round(float(longest), 2) if longest >= .24 else None,
                        "pitchSpanSemitones": pitch_span, "intensityDeltaDb": intensity_delta})
    if not scan_pauses:
        return results
    voice_times = pitch_times[frequencies > 0]
    # Only consider internal gaps with evidence of speech nearby on both sides.
    candidates = [(a, b) for a, b in stops if b - a >= .75
                  and np.count_nonzero((voice_times >= a - .7) & (voice_times < a)) >= 12
                  and np.count_nonzero((voice_times > b) & (voice_times <= b + .7)) >= 12]
    longest = sorted(candidates, key=lambda gap: gap[0] - gap[1])[:4]
    pauses = [{"start": round(a, 3), "end": round(b, 3)} for a, b in sorted(longest)]
    return {"measurements": results, "pauses": pauses}


if __name__ == "__main__":
    windows = json.loads(sys.argv[1])
    scan_pauses = sys.argv[2:] == ["scan-pauses"]
    if not (0 if scan_pauses else 1) <= len(windows) <= 3:
        raise ValueError("Unexpected number of replay spans")
    print(json.dumps(measure(read_sound(), windows, scan_pauses), allow_nan=False))
