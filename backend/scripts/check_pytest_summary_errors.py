"""Fail when the pytest summary line carries errors, not only failures.

An ERROR at setup is not a failed test: a run filtered for "failed" reads green,
and a pipe swallows the exit code. This reads the run's log and fails on a
summary line counting one or more errors.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

# Only the ``=====`` summary lines: test output may mention "1 error" on its own.
_SUMMARY_WITH_ERRORS = re.compile(r'^=+ .*[1-9][0-9]* errors?\b', re.MULTILINE)


def summary_carries_errors(log: str) -> bool:
    return bool(_SUMMARY_WITH_ERRORS.search(log))


def main() -> int:
    if len(sys.argv) != 2:
        print('usage: check_pytest_summary_errors.py <pytest-log-path>')
        return 2
    log = Path(sys.argv[1]).read_text(errors='replace')
    if summary_carries_errors(log):
        match = _SUMMARY_WITH_ERRORS.search(log)
        print(
            'the pytest summary carries errors — tests reported as errors '
            f'DID NOT RUN ({match.group(0).strip("=").strip() if match else ""}). '
            'Do not read the passed count as the whole story.'
        )
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
