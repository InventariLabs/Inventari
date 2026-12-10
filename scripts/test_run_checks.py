#!/usr/bin/env python3
"""Check of scripts/run_checks.py: one block per check, and no check skipped.

    python3 scripts/test_run_checks.py

The runner is driven through its command line exactly as the Makefile drives
it, with commands the shell runs in a temporary directory, so the check needs
no stack and no checkout. Standard library only: it runs on the host, where
`make lint` lives.
"""

from __future__ import annotations

import importlib.util
import shlex
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    'run_checks', Path(__file__).with_name('run_checks.py')
)
assert SPEC and SPEC.loader
runner = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = runner
SPEC.loader.exec_module(runner)


class RunChecks(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)

    def run_checks(self, *entries: str, jobs: int = 2) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(Path(runner.__file__)), '--jobs', str(jobs), *entries],
            capture_output=True,
            text=True,
        )

    def test_every_check_runs_and_its_output_stays_in_one_block(self) -> None:
        completed = self.run_checks(
            'first|echo one; echo two',
            'second|echo three',
        )

        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertIn('== first', completed.stdout)
        self.assertIn('one\ntwo', completed.stdout)
        self.assertIn('== second', completed.stdout)
        self.assertIn('three', completed.stdout)
        self.assertIn('checks: 2 passed, 0 failed', completed.stdout)

    def test_the_label_and_the_command_split_at_the_first_pipe(self) -> None:
        completed = self.run_checks('piped|printf "a\\nb\\n" | wc -l', jobs=1)

        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertIn('2', completed.stdout)

    def test_a_red_check_is_named_and_the_others_still_run(self) -> None:
        completed = self.run_checks(
            'good|echo the-good-one-ran',
            'bad|echo the-refusal >&2; exit 3',
        )

        self.assertEqual(completed.returncode, 1)
        self.assertIn('the-good-one-ran', completed.stdout)
        self.assertIn('the-refusal', completed.stdout)
        self.assertIn('failed: bad', completed.stdout)
        self.assertIn('FAILED (exit 3)', completed.stdout)
        self.assertIn('checks: 1 passed, 1 failed', completed.stdout)

    def test_one_job_keeps_the_declaration_order(self) -> None:
        completed = self.run_checks(
            'one|echo 1', 'two|echo 2', 'three|echo 3', jobs=1
        )

        output = completed.stdout
        self.assertLess(output.index('== one'), output.index('== two'))
        self.assertLess(output.index('== two'), output.index('== three'))

    def test_an_entry_without_a_command_is_refused(self) -> None:
        completed = self.run_checks('no-command')

        self.assertEqual(completed.returncode, 2)
        self.assertIn('label|command', completed.stderr)

    def test_a_check_leaves_a_file_behind_only_when_it_ran(self) -> None:
        marker = self.directory / 'ran'
        completed = self.run_checks(
            f'writer|touch {shlex.quote(str(marker))}', 'second|echo ok', jobs=1
        )

        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertTrue(marker.exists())


if __name__ == '__main__':
    unittest.main()
