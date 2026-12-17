import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name('commit_english.py')


def run(commits):
    env = {**os.environ, 'COMMITS': json.dumps(commits)}
    return subprocess.run([sys.executable, '-I', str(SCRIPT)], env=env, capture_output=True, text=True).returncode


class CommitEnglishTest(unittest.TestCase):
    def test_english_message_with_trailers_passes(self):
        msg = 'fix: switches that are off no longer show the red track\n\nCo-Authored-By: Example <dev@example.test>'
        self.assertEqual(run([{'id': 'a' * 40, 'message': msg}]), 0)

    def test_german_messages_fail(self):
        for msg in ('fix: Bot in x01 – Zurück im Bot-Zug', 'fix: Statuspunkt und Anzeige ausgeblendet'):
            with self.subTest(msg=msg):
                self.assertEqual(run([{'id': 'b' * 40, 'message': msg}]), 1)

    def test_missing_payload_is_an_error(self):
        env = {k: v for k, v in os.environ.items() if k != 'COMMITS'}
        r = subprocess.run([sys.executable, '-I', str(SCRIPT)], env=env, capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)


if __name__ == '__main__':
    unittest.main()
