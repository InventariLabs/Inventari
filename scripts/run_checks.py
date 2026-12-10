#!/usr/bin/env python3
"""Run a gate side's independent checks at once, one log each.

    python3 scripts/run_checks.py --jobs 6 \
        "eslint|docker compose exec -T frontend npm run lint" \
        "prettier|docker compose exec -T frontend npm run format:check"

Each entry is ``label|command``; the label is the progress line the gate prints
above that command's output, and the command runs through the shell exactly as
a recipe line would. Up to ``--jobs`` entries run at once. Each one's output is
kept together and printed as it finishes, so a log still reads one check at a
time and a name in it points at one command.

A red check does not stop the others: a stage that stops at its first failure
hides the second one behind it, and the next run pays for the whole stage again
to find it. When every check has finished, the failed ones are named and the
exit status is 1 if there are any.

``--jobs`` comes from ``scripts/test-workers.py checks``; the Makefile passes
it, so no target carries a count fixed for one machine.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed


def split_entry(entry: str) -> tuple[str, str]:
    """``label|command``, split at the first pipe so the command may carry one."""
    label, separator, command = entry.partition('|')
    if not separator or not label or not command:
        raise ValueError(f'an entry needs "label|command": {entry!r}')
    return label, command


def run(entry: str) -> tuple[str, str, int, str]:
    """Run one check to completion and hand back what it printed."""
    label, command = split_entry(entry)
    completed = subprocess.run(
        command,
        shell=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors='replace',
    )
    return label, command, completed.returncode, completed.stdout


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--jobs', type=int, default=1, help='how many checks run at once'
    )
    parser.add_argument('entries', nargs='+', metavar='LABEL|COMMAND')
    args = parser.parse_args(argv)
    if args.jobs < 1:
        parser.error('--jobs must be at least 1')
    try:
        for entry in args.entries:
            split_entry(entry)
    except ValueError as exc:
        parser.error(str(exc))

    started = time.perf_counter()
    failures: list[str] = []
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        futures = [pool.submit(run, entry) for entry in args.entries]
        for future in as_completed(futures):
            label, command, code, output = future.result()
            print(f'\n== {label}')
            print(f'   $ {command}')
            sys.stdout.write(output)
            if output and not output.endswith('\n'):
                print()
            if code != 0:
                failures.append(label)
                print(f'   FAILED (exit {code})')

    elapsed = time.perf_counter() - started
    print(
        f'\nchecks: {len(args.entries) - len(failures)} passed, '
        f'{len(failures)} failed in {elapsed:.1f}s'
    )
    if failures:
        print('failed: ' + ', '.join(failures))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
