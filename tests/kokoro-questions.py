"""Run with the prepared Kokoro Python environment from the repository root."""
import json
from pathlib import Path
import tempfile
import runpy
import unittest

import numpy as np

module = runpy.run_path('scripts/kokoro-questions.py')


class Questions(unittest.TestCase):
    def test_mapping_and_transcript(self):
        turns = [['A', 'Hello.'], ['B', 'Hi.'], ['C', 'Good morning.'], ['A', 'Welcome.']]
        question = dict(id='test', type='sgd', turns=turns,
                        text='\n'.join(a + ': ' + b for a, b in turns))
        job = dict(question=question, status='new', reviewed=True, speakers=3, evidence='fixture')
        lines, mapping, _ = module['plan'](job)
        self.assertEqual([list(t) for t in lines], turns)
        self.assertEqual(len(set(mapping.values())), 3)
        question['text'] += ' Added words.'
        self.assertRaises(ValueError, module['plan'], job)

    def test_pilot_scope_and_integrity(self):
        with tempfile.TemporaryDirectory() as root:
            out = Path(root)
            name = 'sample-' + 'a' * 64 + '.mp3'
            pilot = out / name
            pilot.write_bytes(b'fixture')
            setup = ['af_heart']
            receipt = out / 'pilot-1.json'
            review = dict(file=name, sha256=module['sha'](pilot.read_bytes()),
                          voices=setup, approved=False)
            receipt.write_text(json.dumps(review))
            self.assertRaises(ValueError, module['approved'], out, setup)
            review['approved'] = True
            receipt.write_text(json.dumps(review))
            module['approved'](out, setup)
            self.assertRaises(ValueError, module['approved'], out, ['am_michael'])
            pilot.write_bytes(b'changed')
            self.assertRaises(ValueError, module['approved'], out, setup)
            review['file'] = '../' + name
            receipt.write_text(json.dumps(review))
            self.assertRaises(ValueError, module['approved'], out, setup)

    def test_two_speakers(self):
        q = dict(type='rl', id='test', turns=[['A', 'Hi.'], ['B', 'Hello.']],
                 text='A: Hi.\nB: Hello.')
        job = dict(question=q, status='new', reviewed=True, speakers=2, evidence='fixture')
        _, voices, bounds = module['plan'](job)
        self.assertEqual(len(set(voices.values())), 2)
        self.assertEqual(bounds, (130, 150))
        q.pop('turns')
        q['text'] = 'Speaker 1 - Hello.'
        job['speakers'] = 1
        self.assertRaises(ValueError, module['plan'], job)

    def test_rate_and_cue(self):
        class Fake:
            def create(self, *args, **kwargs):
                return np.sin(np.arange(48000) / 10), 24000

        raw, rate = module['render'](Fake(), [('solo', 'Today we will travel to')],
                                     {'solo': 'af_heart'}, (95, 120), True)
        self.assertTrue(95 <= rate <= 120)
        cue = np.frombuffer(raw, dtype='<f4')[-8400:]
        self.assertEqual(np.argmax(abs(np.fft.rfft(cue))), 350)

    def test_fail_closed(self):
        job = dict(question=dict(type='smw', id='fixture', choices=['the park'], answer=0,
                                 text='We went to the park'), reviewed=True, speakers=1,
                   status='new', evidence='fixture')
        self.assertRaises(ValueError, module['plan'], job)
        job['question']['text'] = 'We went to'
        job['status'] = 'unverified'
        self.assertRaises(ValueError, module['plan'], job)


if __name__ == '__main__':
    unittest.main()
