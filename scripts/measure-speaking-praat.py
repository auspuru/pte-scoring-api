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


def measure(sound, windows, scan_pauses=False, profile=False):
    if not np.any(sound.values):
        if profile:
            return None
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
    if profile:
        # Legacy Praat estimate. Replay uses its own pitch tracker.
        hz = frequencies[frequencies > 0]
        if hz.size < max(60, .15 * frequencies.size) or reference_levels.size < 30:
            return None
        low, middle, high = np.percentile(hz, [10, 50, 90])
        # Frequent octave jumps suggest tracking errors.
        adjacent = (frequencies[1:] > 0) & (frequencies[:-1] > 0)
        jumps = np.abs(np.diff(np.log2(np.maximum(frequencies, 1))))[adjacent]
        if not jumps.size or np.mean(jumps > .8) > .03:
            return None
        baseline = np.median(reference_levels)
        rows = []
        for start, end in windows:
            if not 0 <= start < end <= sound.duration + .01:
                return None
            local = frequencies[(pitch_times >= start) & (pitch_times < end)]
            local = local[local > 0]
            energy = levels[voiced & (loudness_times >= start) & (loudness_times < end)]
            if local.size < 4 or energy.size < 3:
                rows.append(None)
                continue
            peak = 12 * np.log2(np.percentile(local, 80) / middle)
            rows.append([round(float(peak), 2), round(float(np.median(energy) - baseline), 2)])
        # Compare word RMS in dB against up to four nearby words per side.
        # Exclude very short windows from both the estimate and the baseline.
        db = {}
        samples = sound.values[0]
        for i, (start, end) in enumerate(windows):
            if end - start < .05:
                continue
            region = samples[int(start * 16000):int(end * 16000)]
            if region.size:
                db[i] = 10 * np.log10(1 + np.mean((32768 * region) ** 2))
        loud = [False] * len(windows)
        for i, value in db.items():
            neighbors = [db[j] for j in range(i - 4, i + 5) if j != i and j in db]
            if len(neighbors) >= 3:
                loud[i] = bool(value >= np.median(neighbors) + 2)
        return {"span": round(float(12 * np.log2(high / low)), 1), "rows": rows,
                "quiet": stops, "loud": loud}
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


ANCHORS = {
    "di": set("account compare contrast decline decrease difference double drop equal exceed fall grow higher highest increase largest least less lower lowest maximum minimum more most peak percent percentage reach rise smallest trend triple".split()),
    "rl": set("affect because benefit cause conclude conclusion consequence effect example explain impact important lead main problem reason result solution therefore".split()),
    "sgd": set("agree argue believe but concern consider disagree first however idea instead opinion oppose prefer recommend second solution suggest support think third view want whereas".split()),
    "rts": set("alternative appreciate arrange ask book broken cancel change could delay fix help issue late miss need please problem refund repair replace request reschedule resolve return sorry stop unable urgent want would".split()),
}
OMIT = set("actually also basically can chart clear conclude describe detail different discuss explain firstly following give going good graph guy hello hi image information lastly lecture lecturer like mention name overall person picture provide question really say see show speak speaker student table talk tell thank thing think today topic".split())


def idea_profile(nlp, words, windows, profile, context):
    """Measure distinct spoken targets independently of the reference material."""
    from spacy.tokens import Doc
    import difflib
    import re
    from statistics import median

    task = context["task"]
    tokens = [word.lower() for word in words]
    doc = nlp(Doc(nlp.vocab, words=tokens))
    anchors = ANCHORS[task]
    core = {i for i, t in enumerate(doc)
            if t.lemma_ in anchors or t.text in anchors
            or (task in ("di", "rl") and t.like_num)}
    targets = set(core)
    for i, t in enumerate(doc):
        if t.lemma_ in OMIT or t.is_stop or t.pos_ not in {"NOUN", "VERB", "PROPN", "ADJ"}:
            continue
        role = (t.pos_ == "PROPN" if task == "di" else
                t.dep_ in {"dobj", "pobj", "nsubj", "attr", "ROOT", "ccomp", "conj", "xcomp"})
        if role or any(j in core for j in range(i-6, i)):
            targets.add(i)

    # Compare duration per vowel group against the local speaking rate.
    lengths = [(end-start)/max(1, len(re.findall("[aeiouy]+", word)))
               for word, (start, end) in zip(tokens, windows)]
    signals = {}
    for i in sorted(targets):
        row = profile["rows"][i]
        lemma = doc[i].lemma_
        if not row or None in row or lemma in signals:
            continue
        stretch = lengths[i] >= 1.25 * median(lengths[max(0,i-4):i+5])
        signals[lemma] = (i, sum([row[0] >= 1.2, profile["loud"][i] or row[1] >= 2, stretch]))

    # Match transcript punctuation around omissions. Count each pause at most once.
    text = re.findall("[a-z0-9']+[.!?]*", context["transcript"].lower())
    aligned = difflib.SequenceMatcher(None, [t.rstrip(".?!") for t in text], tokens, autojunk=False)
    ends = {v+j+1 for u,v,size in aligned.get_matching_blocks()
            for j in range(size) if text[u+j][-1] in ".!?"}
    breaks = [i for i in range(3, len(tokens)-2) if i in ends or profile["boundaries"][i]]
    used = set()
    for i in breaks:
        mid = (windows[i-1][1]+windows[i][0])/2
        for j,(start,end) in enumerate(profile["quiet"]):
            if j not in used and .24 <= end-start <= 1.2 and start-.18 <= mid <= end+.18:
                used.add(j)
                break

    result = dict(targets=len(signals), hits=sum(h>=1 for _,h in signals.values()),
                  strong=sum(h>=2 for _,h in signals.values()), breaks=len(breaks), placed=len(used))
    # Only return an index into the student's own speech for coaching.
    if context.get("source"):
        reference = {t.lemma_ for t in nlp(context["source"].lower()) if not t.is_stop}
        matches = [(h,i) for lemma,(i,h) in signals.items() if lemma in reference and lemma not in OMIT]
        if matches:
            strength, index = min(matches)
            result.update(example=index, emphasized=strength>0)
    return result


if __name__ == "__main__":
    windows = json.loads(sys.argv[1])
    scan_pauses = sys.argv[2:] == ["scan-pauses"]
    profile = sys.argv[2:] == ["profile"]
    if not (0 if scan_pauses else 1) <= len(windows) <= (650 if profile else 3):
        raise ValueError("Unexpected number of replay spans")
    words = json.loads(sys.stdin.buffer.readline(262144)) if profile else []
    context = words if isinstance(words, dict) else None
    if context:
        words = context["words"]
    result = measure(read_sound(), windows, scan_pauses, profile)
    if profile and result and len(words) == len(windows):
        # Preserve alignment including contractions. No network or model download.
        import en_core_web_sm
        from spacy.tokens import Doc
        nlp = en_core_web_sm.load(exclude=["ner"] if context else ["ner", "lemmatizer"])
        doc = nlp(Doc(nlp.vocab, words=words))
        result["targets"] = [t.pos_ in {"NOUN", "PROPN", "VERB", "ADJ", "ADV", "NUM"} for t in doc]
        result["boundaries"] = [bool(t.is_sent_start or t.dep_ in {"cc", "mark"}) for t in doc]
        if context:
            result["ideas"] = idea_profile(nlp, words, windows, result, context)
    print(json.dumps(result, allow_nan=False))
