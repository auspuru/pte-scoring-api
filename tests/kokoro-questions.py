"""Run with the prepared Kokoro Python environment from the repository root."""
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
