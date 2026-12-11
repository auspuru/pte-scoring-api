"""Exercise the production PCM renderer without the optional model runtime."""

import io
from pathlib import Path
import runpy
import struct
import unittest
import wave

GENERATOR = Path(__file__).resolve().parents[2] / "scripts" / "generate-kokoro-coaching.py"
RENDER = runpy.run_path(str(GENERATOR))["render_wav"]
SAMPLE_RATE = 24_000
LIMIT_FRAMES = 90 * SAMPLE_RATE
SPOKEN_FRAME = struct.pack("<h", 16_000)


def render(*lengths, fill_limit=True):
    phrases = " ".join(f"Phrase {index}." for index in range(len(lengths)))
    remaining_lengths = iter(lengths)

    def synthesize(_):
        return SPOKEN_FRAME * next(remaining_lengths)

    wav, segments = RENDER(synthesize, phrases, 90, fill_limit=fill_limit)
    with wave.open(io.BytesIO(wav), "rb") as recording:
        return recording.readframes(recording.getnframes()), segments


class CoachingBoundary(unittest.TestCase):
    def test_overlong_response_fades_at_exactly_ninety_seconds(self):
        first_phrase = 86 * SAMPLE_RATE
        pcm, segments = render(first_phrase, 5 * SAMPLE_RATE)
        self.assertEqual(len(pcm), LIMIT_FRAMES * 2)
        fade_bytes = (SAMPLE_RATE // 50) * 2
        self.assertEqual(pcm[-fade_bytes - 2:-fade_bytes], SPOKEN_FRAME)
        self.assertEqual(pcm[-2:], b"\0\0")
        self.assertEqual(segments, [{"text": "Phrase 0.", "start": 0, "end": 86}])

    def test_cutoff_inside_transition_pause(self):
        first_phrase = LIMIT_FRAMES - 10
        pcm, segments = render(first_phrase, 20)
        self.assertEqual(len(pcm), LIMIT_FRAMES * 2)
        self.assertEqual(pcm[-22:], SPOKEN_FRAME + bytes(20))
        self.assertEqual(len(segments), 1)

    def test_complete_short_response_stays_its_natural_length(self):
        for frames in (5 * SAMPLE_RATE, LIMIT_FRAMES - 10):
            with self.subTest(frames=frames):
                pcm, segments = render(frames)
                self.assertEqual(len(pcm), frames * 2)
                self.assertEqual(len(segments), 1)
                self.assertEqual(pcm[-2:], SPOKEN_FRAME)

    def test_single_clipped_speech_sample_fades_to_zero(self):
        transition_frames = SAMPLE_RATE // 8
        pcm, segments = render(LIMIT_FRAMES - transition_frames - 1, 2)
        self.assertEqual(len(pcm), LIMIT_FRAMES * 2)
        self.assertEqual(pcm[-(transition_frames + 1) * 2:], bytes((transition_frames + 1) * 2))
        self.assertEqual(len(segments), 1)

    def test_uncapped_tasks_keep_the_complete_phrase_policy(self):
        pcm, segments = render(86 * SAMPLE_RATE, 5 * SAMPLE_RATE, fill_limit=False)
        self.assertEqual(len(pcm), 86 * SAMPLE_RATE * 2)
        self.assertEqual(len(segments), 1)


if __name__ == "__main__":
    unittest.main()
