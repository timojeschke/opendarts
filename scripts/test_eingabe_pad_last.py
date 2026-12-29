"""The load wait of tests/e2e_eingabe_pad.py has one budget for the whole run: a busy machine slows the run down, it does not stretch it to hours."""
import importlib.util
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

PAD = Path(__file__).resolve().parent.parent / 'tests' / 'e2e_eingabe_pad.py'


def load_module():
    spec = importlib.util.spec_from_file_location('e2e_eingabe_pad', PAD)
    module = importlib.util.module_from_spec(spec)
    with mock.patch.object(sys, 'argv', [str(PAD)]):   # the module reads its arguments on import
        spec.loader.exec_module(module)
    return module


class WaitLoadBudget(unittest.TestCase):
    def setUp(self):
        self.pad = load_module()
        self.slept = []
        patcher = mock.patch.object(self.pad.time, 'sleep', self.slept.append)
        patcher.start()
        self.addCleanup(patcher.stop)
        env = mock.patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        os.environ.pop('SCHWER_LAUF_PLATZ', None)

    def test_many_calls_on_a_busy_machine_wait_at_most_the_budget(self):
        self.pad.load1 = lambda: 80.0
        for _ in range(100):   # one call per page and size, like the real run
            self.pad.wait_load()
        self.assertEqual(sum(self.slept), self.pad.LOAD_WAIT_BUDGET_S)

    def test_a_free_machine_does_not_wait(self):
        self.pad.load1 = lambda: 3.0
        self.pad.wait_load()
        self.assertEqual(self.slept, [])

    def test_load_that_drops_ends_the_wait_and_spends_only_what_it_waited(self):
        loads = iter([50.0, 50.0, 4.0])
        self.pad.load1 = lambda: next(loads)
        self.pad.wait_load()
        self.assertEqual(sum(self.slept), 2 * self.pad.LOAD_POLL_S)

    def test_a_run_that_holds_a_queue_slot_never_waits(self):
        os.environ['SCHWER_LAUF_PLATZ'] = '1'
        self.pad.load1 = lambda: 80.0
        self.pad.wait_load()
        self.assertEqual(self.slept, [])


if __name__ == '__main__':
    unittest.main()
