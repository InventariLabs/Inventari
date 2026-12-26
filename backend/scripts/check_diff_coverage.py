#!/usr/bin/env python3
"""Gate: lines this branch changed must be covered by the test suite.

Changed lines rather than a global percentage, which lets untested modules hide
behind well-covered old code. ``diff-cover`` cannot run where the report is made
(the backend container has no usable ``.git``), so the container writes the
report and this script reads it on the host, through the ``./backend:/app``
mount.

It reads the JSON report (``--cov-report=json``): standard library only, and its
file keys are relative to the tree the suite ran in.

WHAT IS COMPARED, as ``diff-cover`` does:

- Three-dot diff: from ``git merge-base <base> HEAD`` to the working tree, so an
  uncommitted edit is judged against a report of the same bytes.
- Only *added* lines count.
- An added line whose code (without its trailing comment) equals a line its hunk
  removed is a comment edit and carries no verdict. Each removed line excuses one
  added line, so a duplicated statement still counts.
- A changed line counts only when the report lists it.
- No measurable changed line is not a failure.

WHERE IT IS STRICTER. A changed ``app/*.py`` the report does not describe is an
error (``--cov=app`` lists every file, so the report predates the change), as are
a changed Python file newer than the report and a missing report. Non-Python
files under ``app/`` are exempt, as coverage never describes them.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tokenize
from collections import Counter
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[2]
_BACKEND_DIR = _ROOT / 'backend'
_BACKEND_PREFIX = 'backend/'

DEFAULT_COMPARE_BRANCH = 'origin/dev'
DEFAULT_FAIL_UNDER = 80.0

# `@@ -old_start,old_count +new_start,new_count @@` — a count is omitted when
# it is 1, so both are optional.
_HUNK_HEADER = re.compile(r'^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@')
_DIFF_TARGET = re.compile(r'^\+\+\+ (?:b/)?(.+)$')


class GateError(Exception):
    """The gate could not reach a verdict (as opposed to reaching "red")."""


def git(*args: str) -> str:
    try:
        result = subprocess.run(
            ['git', *args], cwd=_ROOT, capture_output=True, text=True, check=False
        )
    except FileNotFoundError as exc:  # pragma: no cover - no git on PATH
        raise GateError(f'git is not on PATH — run this on the host: {exc}') from exc
    if result.returncode != 0:
        raise GateError(f'git {" ".join(args)} failed:\n{result.stderr.strip()}')
    return result.stdout


def changed_lines(compare_branch: str) -> dict[str, set[int]]:
    """Lines added on this branch, per path relative to ``backend/``.

    From the merge base to the *working tree*, not HEAD, as the report describes
    the files on disk. Untracked files are not in the diff: `git add` them first.
    Only the backend tree is returned, which the report describes.
    """
    base = git('merge-base', compare_branch, 'HEAD').strip()
    if not base:
        raise GateError(
            f'no merge base between {compare_branch} and HEAD — fetch it first '
            f'(`git fetch origin`) and try again.'
        )
    return added_lines(git('diff', '--no-ext-diff', '--no-color', '-U0', base))


def added_lines(diff: str) -> dict[str, set[int]]:
    """New-file line numbers of the lines a ``-U0`` diff adds, minus comment edits.

    A hunk is read by its header's counts, so a line starting ``--`` or ``++`` is
    never taken for a file header.
    """
    changed: dict[str, set[int]] = {}
    current: set[int] | None = None
    removed: Counter[str] = Counter()
    added: list[tuple[int, str]] = []
    old_left = new_left = cursor = 0

    def close_hunk() -> None:
        for number, text in added:
            code = _code(text)
            if removed[code]:
                removed[code] -= 1  # the same statement, only its comment changed
            elif current is not None:
                current.add(number)
        removed.clear()
        added.clear()

    for line in diff.splitlines():
        if old_left or new_left:
            if line.startswith('-') and old_left:
                old_left -= 1
                removed[_code(line[1:])] += 1
            elif line.startswith('+') and new_left:
                new_left -= 1
                added.append((cursor, line[1:]))
                cursor += 1
            # anything else here is `\ No newline at end of file`
            continue

        close_hunk()
        header = _HUNK_HEADER.match(line)
        if header:
            old_count, new_start, new_count = header.groups()
            old_left = 1 if old_count is None else int(old_count)
            new_left = 1 if new_count is None else int(new_count)
            cursor = int(new_start)
            continue

        target = _DIFF_TARGET.match(line)
        if target:
            path = target.group(1).strip()
            # `/dev/null` is a deletion: nothing was added to judge.
            if path == '/dev/null' or not path.startswith(_BACKEND_PREFIX):
                current = None
            else:
                current = changed.setdefault(path[len(_BACKEND_PREFIX) :], set())

    close_hunk()
    return changed


def _code(line: str) -> str:
    """The line without its trailing comment, as Python's tokenizer sees it.

    A ``#`` inside a string literal is code. A line the tokenizer cannot read
    alone (it opens a bracket or multi-line string) is returned whole, so only an
    identical removed line excuses it.
    """
    try:
        for token in tokenize.generate_tokens(iter([line]).__next__):
            if token.type == tokenize.COMMENT:
                return line[: token.start[1]].rstrip()
    except (tokenize.TokenError, SyntaxError):
        return line
    return line.rstrip()


def read_coverage(path: Path) -> tuple[dict[str, dict[str, set[int]]], tuple[str, ...]]:
    """Return ``(measured lines under backend/, described top-level roots)``.

    ``measured`` is ``{path relative to backend/: {'covered': set, 'missed':
    set}}``. The roots are the top-level directories the report describes
    (``app/``); a changed file beneath one must appear in the report.
    """
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, json.JSONDecodeError) as exc:
        raise GateError(f'{path} is not readable as coverage JSON: {exc}') from exc

    measured: dict[str, dict[str, set[int]]] = {}
    for filename, entry in (data.get('files') or {}).items():
        if not isinstance(entry, dict):
            continue
        measured[_normalise(filename)] = {
            'covered': {int(n) for n in entry.get('executed_lines') or ()},
            'missed': {int(n) for n in entry.get('missing_lines') or ()},
        }

    roots = tuple(
        sorted({f'{key.split("/", 1)[0]}/' for key in measured if '/' in key})
    )
    return measured, roots


def _normalise(filename: str) -> str:
    filename = filename.replace('\\', '/')
    while filename.startswith('./'):
        filename = filename[2:]
    if filename.startswith(_BACKEND_PREFIX):
        filename = filename[len(_BACKEND_PREFIX) :]
    return filename


def _coverage_measures(path: str) -> bool:
    """Whether the report could have described this file at all.

    Coverage measures Python. ``app/`` also holds data — ``baseline_sizes.txt``,
    ``vulture-baseline.txt``, snapshot JSON — which never appears in a report,
    so a change to one of those must not be read as a missing report.
    """
    return path.endswith('.py')


def judge(
    changed: dict[str, set[int]],
    measured: dict[str, dict[str, set[int]]],
    roots: tuple[str, ...],
) -> tuple[list[str], int, int]:
    """Return ``(uncovered, covered_count, missed_count)``.

    Raises when a changed *Python* file under a described top-level root is
    absent from the report: the report cannot judge a change it does not
    describe.
    """
    uncovered: list[str] = []
    covered = missed = 0

    for path in sorted(changed):
        if not changed[path]:
            # Only lines were removed: nothing was added to judge, so the
            # report not describing the file (a migration env.py the suite
            # never imports) is not a stale report.
            continue
        file_lines = measured.get(path)
        if (
            file_lines is None
            and roots
            and path.startswith(roots)
            and _coverage_measures(path)
        ):
            raise GateError(
                f'the coverage report does not describe {_BACKEND_PREFIX}{path}, '
                f'which this branch changed. The report predates the change — '
                f're-run the suite with coverage and read it again.'
            )
        if not file_lines:
            continue
        for number in sorted(changed[path]):
            if number in file_lines['covered']:
                covered += 1
            elif number in file_lines['missed']:
                missed += 1
                uncovered.append(f'{path}:{number}')
            # else: not an executable line — no verdict either way
    return uncovered, covered, missed


def check_freshness(
    changed: dict[str, set[int]], roots: tuple[str, ...], report: Path
) -> None:
    """Refuse to judge a change with a report written before it.

    Such a report does not mention the new lines, so they would carry no verdict.
    Only Python under a described root is checked; editing a backend script or a
    data file needs no new suite run.
    """
    if not roots:
        return
    report_time = report.stat().st_mtime
    stale = [
        f'{_BACKEND_PREFIX}{path}'
        for path in sorted(changed)
        if path.startswith(roots)
        and _coverage_measures(path)
        and (_BACKEND_DIR / path).is_file()
        and (_BACKEND_DIR / path).stat().st_mtime > report_time
    ]
    if stale:
        raise GateError(
            f'{report} was written before these changed files: '
            + ', '.join(stale)
            + '. It cannot judge them — run `make test-coverage`, which runs '
            'the suite and this check in that order.'
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        'coverage_json',
        nargs='?',
        default=str(_BACKEND_DIR / 'coverage.json'),
        help='coverage report to read (default: backend/coverage.json)',
    )
    parser.add_argument(
        '--compare-branch',
        default=os.environ.get('DIFF_BASE_REF', DEFAULT_COMPARE_BRANCH),
        help=f'branch to diff against '
        f'(default: $DIFF_BASE_REF or {DEFAULT_COMPARE_BRANCH})',
    )
    parser.add_argument(
        '--fail-under',
        type=float,
        default=DEFAULT_FAIL_UNDER,
        help=f'minimum percentage on changed lines (default: {DEFAULT_FAIL_UNDER:g})',
    )
    args = parser.parse_args(argv)

    report = Path(args.coverage_json)
    try:
        if not report.exists():
            raise GateError(
                f'{report} not found — this gate reads the report a coverage run '
                f'writes. Run `make test-coverage`, which runs the suite and then '
                f'this check, or point this script at another report.'
            )
        changed = changed_lines(args.compare_branch)
        measured, roots = read_coverage(report)
        check_freshness(changed, roots, report)
        uncovered, covered, missed = judge(changed, measured, roots)
    except GateError as exc:
        print(f'check_diff_coverage: {exc}', file=sys.stderr)
        return 2

    total = covered + missed
    if total == 0:
        print(
            f'check_diff_coverage: no changed line carries coverage information '
            f'(against {args.compare_branch}) — nothing to measure.'
        )
        return 0

    percent = covered / total * 100
    verdict = (
        f'{percent:.1f}% of changed lines covered ({covered}/{total}), '
        f'threshold {args.fail_under:g}%'
    )

    if percent >= args.fail_under:
        print(f'check_diff_coverage: {verdict} — ok.')
        return 0

    print(f'check_diff_coverage: {verdict} — FAILED.', file=sys.stderr)
    print('Uncovered changed lines:', file=sys.stderr)
    for item in uncovered:
        print(f'  {item}', file=sys.stderr)
    print(
        'Cover them with a test, or take them out of the change. The global '
        'floor does not answer for this: it is the changed lines the gate holds.',
        file=sys.stderr,
    )
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
