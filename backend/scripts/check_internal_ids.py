#!/usr/bin/env python3
"""Backlog identifiers do not belong in a public tree.

The backlog is private: an identifier such as ``INV-<number>``, or the dated name
of a private decision record, points an outside reader at something they cannot
open. Citations of *published* documents (AGENTS.md and UI_GUIDELINES sections,
ADR numbers, RFCs) stay.

``--public-tree`` scans every directory that ships and every file at the
repository root; nothing is exempt by location, this gate's own suite included
(it assembles its planted identifiers at run time). File names are read too.

Usage: ``check_internal_ids.py --public-tree`` or
``check_internal_ids.py <root> [<root> ...]``. Findings not in
``internal_id_baseline.txt`` fail the run. A baseline entry names its finding by
file, identifier and line text, not line number, and needs an owner and an
expiry; an expired entry, or one whose line lost the identifier, fails the run
too. The baseline is kept by hand, with ``internal_id_baseline_sizes.txt`` bumped
to match; there is no write flag.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from bisect import bisect_right
from collections.abc import Iterable, Iterator
from datetime import date
from itertools import accumulate
from pathlib import Path

#: The one prefix the public tree may name. The private ones are not listed here
#: (that would show how the board is divided); they are read from the first
#: found of:
#:
#:   1. the path in ``INVENTARI_ID_PREFIXES``,
#:   2. ``internal_id_prefixes.local`` next to this script (gitignored).
#:
#: One entry per line, ``#`` comments; an entry is a prefix, optionally followed
#: by the longest number it is read with (``XX 3``). A checkout without either
#: still catches ``INV-<number>``.
#:
#: The public prefix reads five digits; a private one without its own limit reads
#: ``_SHORT_DEFAULT``, as longer tails are data (an asset code, a barcode).
_PUBLIC_PREFIXES = {'INV': 5}
_SHORT_DEFAULT = 4
_LOCAL_PREFIXES = Path(__file__).resolve().parent / 'internal_id_prefixes.local'


def _private_file(variable: str, local: Path) -> Path | None:
    """The file ``variable`` names, else ``local``; None when neither exists."""
    given = os.environ.get(variable)
    candidates = [*([Path(given)] if given else []), local]
    return next((c for c in candidates if c.is_file()), None)


def load_prefixes(path: Path | None = None) -> dict[str, int]:
    """Prefix -> the most digits a task number carries, public prefix included.

    ``path`` reads that one file; without it the first existing candidate is
    used, and none at all leaves the public prefix alone.
    """
    prefixes = dict(_PUBLIC_PREFIXES)
    source = (
        path
        if path is not None
        else _private_file('INVENTARI_ID_PREFIXES', _LOCAL_PREFIXES)
    )
    if source is None or not source.is_file():
        return prefixes
    for raw in source.read_text(encoding='utf-8').splitlines():
        parts = raw.split('#', 1)[0].split()
        if parts and re.fullmatch(r'[A-Z]{1,8}', parts[0]):
            digits = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None
            prefixes.setdefault(parts[0], digits or _SHORT_DEFAULT)
    return prefixes


def ticket_pattern(prefixes: dict[str, int]) -> re.Pattern[str]:
    """A task number has no leading zero (``INV-0042`` is a fixture's label code),
    and each prefix is read only up to its digit limit.
    """
    parts = [
        rf'\b{word}-[1-9]\d{{0,{digits - 1}}}\b'
        for word, digits in sorted(
            prefixes.items(), key=lambda kv: (-len(kv[0]), kv[0])
        )
    ]
    return re.compile('|'.join(parts))


_TICKET = ticket_pattern(load_prefixes())

#: Internal plan vocabulary and paths into the private plans directory. A bare
#: "Phase 1" is deliberately absent: it often describes an algorithm, which a
#: checker cannot tell from a plan step.
_PLAN_WORDS = re.compile(
    r'\b(?:Wave|WAVE|Fala|FALA)\s+\d'
    r'|\bFaza\s+[\dA-Z]'
    r'|\bOpcja\s+[A-Z]\b'
    r'|\bQA\s+S\d+\b'
    r'|\bPhase\s+\d[a-z]?\s+S\d'
    # a plan step: a phase number followed by "F" and a digit, by "step"
    # and a number, or a dotted step. A bare "Phase 1" stays allowed (see
    # above).
    r'|\bPhase\s+\d+\s+(?:F\d|step\s+\d)'
    r'|\bPhase\s+\d+\.\d'
    # an acceptance criterion of a private task.
    r'|\bAC\s?#\d'
    # private working directories, cited by path.
    r'|(?<![\w/-])docs/(?:superpowers|reviews|plans|ux|business|marketing)/'
    r'|(?<![\w/])tasks/[A-Za-z0-9_.-]+\.md'
    r'|(?<![\w/])lessons\.md'
    # an ignore-file line that names the private directories themselves.
    r'|^\s*/?(?:plans|tasks)/?\s*$'
    # any case: plan files are named in prose too.
    r'|(?<![\w/])plans/[A-Za-z0-9_-]+\.md'
    # the private lessons file, cited by path the same way.
    r'|(?<![\w/])tasks/lessons\.md'
    # a private decision record, cited by its dated name: after the word or
    # its directory, or alone when the name opens with a task-like prefix.
    r'|(?i:\bdecisions?[\s:/]+[`\'"]?[a-z0-9]+(?:-[a-z0-9]+)+-20\d\d-\d\d-\d\d)'
    r'|\b[a-z]{2,4}\d{1,3}(?:-[a-z0-9]+)+-20\d\d-\d\d-\d\d'
)

#: Every alternative of ``_PLAN_WORDS`` contains one of these (a decision
#: record's name carries its year); a new alternative needs its word here. The
#: prefilter spares the slow pattern all but a few thousand lines.
_PLAN_NEEDLE = re.compile(
    r'Wave|WAVE|Fala|FALA|Faza|Opcja|QA|Phase|AC|docs/|tasks|plans|lessons\.md|-20'
)

#: Every task number has a dash and a non-zero digit: a cheap prefilter for the
#: ticket pattern.
_TICKET_HINT = re.compile(r'-[1-9]')

#: Prose, code, config and template formats are all read, as identifiers have
#: turned up in each. This gate's own baseline must stay unscanned: its lines
#: are identifiers by design.
_SUFFIXES = {
    '.py',
    '.ts',
    '.tsx',
    '.md',
    '.txt',
    '.yml',
    '.yaml',
    '.json',
    '.toml',
    '.ini',
    '.cfg',
    '.mjs',
    '.cjs',
    '.js',
    '.sh',
    '.html',
    '.mako',
    '.css',
}

#: Suffixless files the scan reads by name.
_SUFFIXLESS_FILES = {
    'Makefile',
    'Caddyfile',
    'Dockerfile',
    '.gitignore',
    '.dockerignore',
    '.gitattributes',
}
#: Local agent entry points that are gitignored and never published.
_UNPUBLISHED_ROOT_FILES = frozenset({'CLAUDE.md', 'GEMINI.md'})
_SKIP = (
    '__pycache__',
    '/node_modules/',
    '/.git/',
    '/.venv/',
    '/dist/',
    '/coverage/',
    '/playwright-report/',
    '/test-results/',
    '/graphify-out/',
    '/.opencode/',
    'internal_id_baseline.txt',
    # generated or vendored, no prose of ours
    'package-lock.json',
    'uv.lock',
    # the coverage report: gitignored, one ten-megabyte line, slow to scan
    'coverage.json',
)
#: A file name that carries a plan step: ``Page.eq9.test.tsx``,
#: ``test_phase_c.py``, ``clusterBStates.test.tsx``.
_PLAN_FILENAME = re.compile(
    r'(?i:(?:^|[._-])(?:eq\d+|phase[_-]?[a-z0-9])(?=[._-]|$))|cluster[A-Z]'
)
#: The directories (under the repository root) the public tree ships.
_PUBLIC_DIRS = (
    'backend',
    'frontend',
    'docs',
    '.github',
    'scripts',
    'docker',
    'load_tests',
    'print-agent',
    'signatures',
    'modules-workspace',
    '.devcontainer',
)
#: These roots must exist: a container without ``frontend/`` would otherwise
#: report a third of the tree clean.
_REQUIRED_PUBLIC_DIRS = ('backend', 'frontend', 'docs')
#: Gitignored directories under docs/, the list check_docs_paths.py also skips:
#: the result must not depend on a checkout's untracked files.
_DOCS_EXCLUDED_DIRS = frozenset(
    {'business', 'marketing', 'plans', 'reviews', 'superpowers', 'ux'}
)
_BACKEND_ROOT = Path(__file__).resolve().parents[1]
_REPO_ROOT = _BACKEND_ROOT.parent
_BASELINE = (
    Path(__file__).resolve().parent.parent
    / 'app'
    / 'core'
    / ('internal_id_baseline.txt')
)

#: ``(path, line number, the identifier, the line)`` for each hit.
Hit = tuple[str, int, str, str]


def _display(path: Path) -> str:
    """The path as the baseline spells it, independent of the checkout layout.

    Anything under the backend directory is prefixed ``backend/``, though the
    container mounts it at ``/app``. The ``/repo`` prefix of the second,
    read-only mount (docker-compose.yml) is stripped, so container findings key
    as the host wrote them.
    """
    resolved = path.resolve()
    try:
        return 'backend/' + resolved.relative_to(_BACKEND_ROOT).as_posix()
    except ValueError:
        pass
    text = str(resolved)
    if text.startswith('/repo/'):
        return text[len('/repo/') :]
    try:
        return resolved.relative_to(_REPO_ROOT).as_posix()
    except ValueError:
        return str(path)


def public_tree_roots(repo_root: Path | None = None) -> list[Path]:
    """Every directory that ships, plus each file at the repository root. Shared
    by ``make lint`` and the suite, so their root lists cannot drift.
    """
    root = repo_root or Path(os.environ.get('INVENTARI_REPO_ROOT') or _REPO_ROOT)
    missing = [name for name in _REQUIRED_PUBLIC_DIRS if not (root / name).is_dir()]
    if missing:
        raise FileNotFoundError(
            f'public tree root(s) {missing} not found under {root}: a checkout '
            'the gate cannot see must fail the run, not report a smaller tree clean'
        )
    dirs = [root / name for name in _PUBLIC_DIRS if (root / name).is_dir()]
    files = sorted(
        path
        for path in root.iterdir()
        if path.is_file() and path.name not in _UNPUBLISHED_ROOT_FILES
    )
    return dirs + files


def _is_scanned(path: Path) -> bool:
    text = str(path)
    if not path.is_file():
        return False
    named = path.name in _SUFFIXLESS_FILES or path.name.startswith('Dockerfile')
    if path.suffix not in _SUFFIXES and not named:
        return False
    if any(part in text for part in _SKIP):
        return False
    parts = path.parts
    return not any(
        parent == 'docs' and child in _DOCS_EXCLUDED_DIRS
        for parent, child in zip(parts, parts[1:], strict=False)
    )


#: The directories ``_SKIP`` names, which a walk need not enter at all: the
#: dependency tree under ``frontend/`` is most of the files a checkout holds.
_SKIP_DIRS = frozenset(
    part.strip('/') for part in _SKIP if part.startswith('/') and part.endswith('/')
) | {'__pycache__'}


def _files_under(root: Path) -> Iterator[Path]:
    for directory, subdirectories, names in os.walk(root):
        subdirectories[:] = [name for name in subdirectories if name not in _SKIP_DIRS]
        for name in names:
            yield Path(directory) / name


def _candidate_lines(text: str) -> list[tuple[int, str]]:
    """``(line number, line)`` for each line that may hold a finding.

    The prefilters run once over the whole text, as searching line by line made a
    million and a half calls a scan.
    """
    places = [match.start() for match in _TICKET_HINT.finditer(text)]
    places += [match.start() for match in _PLAN_NEEDLE.finditer(text)]
    if not places:
        return []
    lines = text.splitlines(keepends=True)
    ends = list(accumulate(map(len, lines)))
    wanted = sorted({bisect_right(ends, place) for place in places})
    return [(index + 1, lines[index].splitlines()[0]) for index in wanted]


def scan(roots: list[Path]) -> list[Hit]:
    """``(relative path, line number, the identifier, the line)`` for each hit.

    A root may be a directory or a single file. A root that does not exist is an
    error, never an empty scan.
    """
    found: list[Hit] = []
    for root in roots:
        if not root.exists():
            raise FileNotFoundError(f'scan root does not exist: {root}')
        paths = [root] if root.is_file() else sorted(_files_under(root))
        for path in paths:
            if not _is_scanned(path):
                continue
            name_hit = _PLAN_FILENAME.search(path.name)
            if name_hit:
                found.append(
                    (_display(path), 0, name_hit.group(0).strip('._-'), path.name)
                )
            for lineno, line in _candidate_lines(path.read_text(encoding='utf-8')):
                match = _TICKET.search(line) or _PLAN_WORDS.search(line)
                if match:
                    found.append((_display(path), lineno, match.group(0), line.strip()))
    return found


def hit_key(hit: Hit) -> str:
    """``<path>:<identifier>:<line text>`` — a finding's address is its
    content, not its row number."""
    return f'{hit[0]}:{hit[2]}:{hit[3]}'


def new_findings(roots: list[Path], baseline: set[str]) -> list[Hit]:
    """Findings the baseline does not already own."""
    return [hit for hit in scan(roots) if hit_key(hit) not in baseline]


def stale_entries(roots: list[Path], baseline: set[str]) -> list[str]:
    """Baseline entries no live line matches, sorted; the fix is deletion, not
    renewal.
    """
    covered = {hit_key(hit) for hit in scan(roots)}
    return sorted(baseline - covered)


def _parse_entry(
    line: str, lineno: int, source: str, today: date
) -> tuple[str | None, str | None]:
    """``(key, problem)`` for one baseline line; exactly one of them is set."""
    parts = [part.strip() for part in line.split('|')]
    if len(parts) < 4 or not parts[3]:
        return None, (
            f'::error file={source},line={lineno},title=Internal id baseline: '
            f'malformed entry::Expected "<path>:<identifier>:<line text> | '
            f'owner=<who> | expires=<YYYY-MM-DD> | <reason>", got: {line}'
        )
    key, owner, expires = parts[0], parts[1], parts[2]
    if not owner.startswith('owner=') or len(owner) <= len('owner='):
        return None, (
            f'::error file={source},line={lineno},title=Internal id baseline: '
            f"entry names nobody::'{key}' has no owner=<who> — an unowned "
            f'suppression is how this gap got here.'
        )
    if not expires.startswith('expires='):
        return None, (
            f'::error file={source},line={lineno},title=Internal id baseline: '
            f"entry never expires::'{key}' needs expires=<YYYY-MM-DD>."
        )
    try:
        deadline = date.fromisoformat(expires[len('expires=') :])
    except ValueError:
        return None, (
            f'::error file={source},line={lineno},title=Internal id baseline: '
            f"unreadable expiry::'{key}' has expires='{expires[len('expires=') :]}'; "
            f'expected YYYY-MM-DD.'
        )
    if deadline < today:
        return None, (
            f'::error file={source},line={lineno},title=Internal id baseline: '
            f"entry expired::'{key}' expired on {deadline.isoformat()} — "
            f'{owner[len("owner=") :]} was to recheck it.'
        )
    return key, None


def load_baseline(path: Path | None = None) -> tuple[set[str], list[str]]:
    """``(keys, problems)`` read from the suppression list.

    Format, one entry per line::

        <path>:<identifier>:<line text> | owner=<who> | expires=<YYYY-MM-DD> | <reason>

    Owner and expiry are mandatory and checked. A malformed or expired entry
    suppresses nothing and is reported.
    """
    path = path or _BASELINE
    if not path.exists():
        return set(), []
    source = _display(path)
    today = date.today()
    keys: set[str] = set()
    problems: list[str] = []
    for lineno, raw in enumerate(
        path.read_text(encoding='utf-8').splitlines(), start=1
    ):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        key, problem = _parse_entry(line, lineno, source, today)
        if problem:
            problems.append(problem)
        elif key:
            keys.add(key)
    return keys, problems


# --- commit messages -------------------------------------------------------
#
# A commit message is published with the tree: no task or plan identifier, no
# branch name, nothing about who made the change. A GitHub issue reference
# ("Fixes #12") and a commit hash are public and pass.

#: Words kept out of the published history come from a private file:
#: ``INVENTARI_PRIVATE_WORDS``, then ``internal_private_words.local`` next to
#: this script (gitignored). One regular expression per line, matched in any
#: case; ``#`` starts a comment line. Without it only identifiers and branch
#: names are checked.
_LOCAL_PRIVATE_WORDS = Path(__file__).resolve().parent / 'internal_private_words.local'

#: Milestones of the private board (``m-101``).
_MILESTONE = re.compile(r'\bm-\d+\b', re.IGNORECASE)
#: A work branch, with or without its remote: ``fix/the-thing``,
#: ``origin/feature/x``. ``_is_path`` tells these from file paths.
_BRANCH_REF = re.compile(
    r'(?<![\w/.-])(?:origin/)?'
    r'(?:feature|feat|fix|bugfix|hotfix|chore|docs?|refactor|perf|test|spike|release)'
    r'/[\w.-]+(?:/[\w.-]+)*',
    re.IGNORECASE,
)
#: A known branch is matched only when a separator makes it read as one
#: (``release/0.14``): ``main`` or ``dev`` are ordinary words. Prefixed names are
#: left to ``_BRANCH_REF``.
_BRANCH_SEPARATOR = re.compile(r'[^\w]')
_FILE_SUFFIX = re.compile(r'\.[A-Za-z]\w{0,5}$')
#: The subject git writes for a merge when nobody wrote one.
_GIT_MERGE_SUBJECT = re.compile(
    r'^merge\s+(?:commit|branch|remote-tracking|pull request)\b', re.IGNORECASE
)
#: ...and the one a branch gets each time it catches up with dev, for which the
#: hook writes the prose instead of refusing the merge.
_DEV_MERGE_SUBJECT = re.compile(
    r"^Merge (?:remote-tracking )?branch '(?:origin/)?dev'(?: of \S+)?(?: into \S+)?$"
)
PROSE_DEV_MERGE = 'Merge the development line'
_SCISSORS = '# ------------------------ >8 ------------------------'
_GIT_MERGE_FINDING = "git's own merge subject, not prose"
_BRANCH_FINDING = 'a branch name'
#: Not private, only poor prose: the hook refuses it while a reword is free, the
#: push-side check just reports it, as a reword would rewrite published history.
_WORDING_ONLY = frozenset({_GIT_MERGE_FINDING, _BRANCH_FINDING})

#: ``(what kind of thing, the text that is it)`` for each finding.
MessageFinding = tuple[str, str]


def load_private_words(path: Path | None = None) -> re.Pattern[str] | None:
    """The private word list as one pattern, or None without a file.

    An invalid expression fails loudly: a dropped entry would let its word through.
    """
    if path is None:
        path = _private_file('INVENTARI_PRIVATE_WORDS', _LOCAL_PRIVATE_WORDS)
    if path is None or not path.is_file():
        return None
    parts: list[str] = []
    for lineno, raw in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        try:
            re.compile(line)
        except re.error as exc:
            raise ValueError(
                f'{path}:{lineno}: not a regular expression: {exc}'
            ) from exc
        parts.append(f'(?:{line})')
    return re.compile('|'.join(parts), re.IGNORECASE) if parts else None


def _is_path(token: str, repo_root: Path) -> bool:
    """A token shaped like a branch that names a file or directory instead."""
    bare = token.removeprefix('origin/').rstrip('.')
    return bool(_FILE_SUFFIX.search(bare)) or (repo_root / bare).exists()


def load_branches(repo: Path | None = None) -> set[str]:
    """The branch names the checkout knows, local and remote, unqualified, so a
    branch without a ``fix/``-style prefix is caught too. Empty without a
    repository or git.
    """
    root = repo or _REPO_ROOT
    try:
        refs = subprocess.run(
            [
                'git',
                'for-each-ref',
                '--format=%(refname)',
                'refs/heads',
                'refs/remotes',
            ],
            cwd=root,
            capture_output=True,
            text=True,
            check=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return set()
    names: set[str] = set()
    for ref in refs.splitlines():
        if ref.startswith('refs/heads/'):
            names.add(ref.removeprefix('refs/heads/'))
        elif ref.startswith('refs/remotes/'):
            name = ref.removeprefix('refs/remotes/')
            if name.endswith('/HEAD'):
                continue
            # A remote branch is read without its remote's name; the pattern
            # takes the optional ``origin/`` a message may write.
            names.add(name.split('/', 1)[-1])
    return names


def _branch_reference(branches: Iterable[str]) -> re.Pattern[str] | None:
    """One pattern for the known branch names that read as a branch, less those
    ``_BRANCH_REF`` already matches.
    """
    names = sorted(
        {
            name
            for name in branches
            if _BRANCH_SEPARATOR.search(name) and not _BRANCH_REF.fullmatch(name)
        },
        key=len,
        reverse=True,
    )
    if not names:
        return None
    return re.compile(
        r'(?<![\w/.-])(?:origin/)?(?:'
        + '|'.join(re.escape(name) for name in names)
        + r')(?![\w/-])'
    )


def _message_lines(text: str) -> list[str]:
    """The lines git keeps: no comment lines, nothing below the scissors."""
    kept: list[str] = []
    for line in text.splitlines():
        if line.startswith(_SCISSORS):
            break
        if not line.startswith('#'):
            kept.append(line)
    return kept


def message_findings(
    text: str,
    *,
    ticket: re.Pattern[str] | None = None,
    private_words: re.Pattern[str] | None = None,
    repo_root: Path | None = None,
    branches: Iterable[str] = (),
) -> list[MessageFinding]:
    """What in a commit message may not be published, in reading order."""
    ticket = re.compile((ticket or _TICKET).pattern, re.IGNORECASE)
    root = repo_root or _REPO_ROOT
    branch_reference = _branch_reference(branches or ())
    lines = [line for line in _message_lines(text) if line.strip()]
    found: list[MessageFinding] = []
    if lines and _GIT_MERGE_SUBJECT.search(lines[0]):
        found.append((_GIT_MERGE_FINDING, lines[0]))
    for line in lines:
        for rx, what in (
            (ticket, 'a task identifier'),
            (_MILESTONE, 'a milestone identifier'),
            (_PLAN_WORDS, 'plan vocabulary'),
            (private_words, 'private vocabulary'),
        ):
            if rx is not None:
                found.extend((what, m.group(0)) for m in rx.finditer(line))
        found.extend(
            (_BRANCH_FINDING, m.group(0))
            for m in _BRANCH_REF.finditer(line)
            if not _is_path(m.group(0), root)
        )
        if branch_reference is not None:
            found.extend(
                (_BRANCH_FINDING, m.group(0))
                for m in branch_reference.finditer(line)
                if not _is_path(m.group(0), root)
            )
    return found


def _report_message(findings: list[MessageFinding], where: str) -> None:
    for what, token in findings:
        print(f'{where}: {what} («{token}»)')


def check_commit_msg_file(
    path: Path, private_words: re.Pattern[str] | None, repo: Path | None = None
) -> int:
    """The ``commit-msg`` hook: refuse a message that is not prose.

    git's default subject for catching a branch up with dev is replaced in place;
    anything else is refused with what to write instead.
    """
    text = path.read_text(encoding='utf-8')
    first, _, rest = text.partition('\n')
    if _DEV_MERGE_SUBJECT.match(first.strip()):
        text = f'{PROSE_DEV_MERGE}\n{rest}'
        path.write_text(text, encoding='utf-8')
    findings = message_findings(
        text,
        private_words=private_words,
        repo_root=repo,
        branches=load_branches(repo),
    )
    if not findings:
        return 0
    _report_message(findings, 'commit message')
    print(
        'A commit message is published with the code: say what changed and why '
        'in prose. The task lives on the board and the branch in git, not in the '
        'message. A merge takes its subject with -m "<what the merge brings>". '
        '"Fixes #<issue>" and commit hashes are fine.'
    )
    return 1


def check_commits(
    rev_range: str, private_words: re.Pattern[str] | None, repo: Path | None = None
) -> int:
    """The messages of the commits ``rev_range`` would publish.

    Fails on what must not become public; wording alone is reported.
    """
    root = repo or _REPO_ROOT
    branches = load_branches(root)
    log = subprocess.run(
        ['git', 'log', '--format=%H%x1f%B%x1e', rev_range],
        cwd=root,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    bad = worded = 0
    for record in log.split('\x1e'):
        sha, sep, body = record.strip('\n').partition('\x1f')
        if not sep:
            continue
        findings = message_findings(
            body, private_words=private_words, repo_root=root, branches=branches
        )
        if findings:
            if all(what in _WORDING_ONLY for what, _ in findings):
                worded += 1
            else:
                bad += 1
            subject = body.splitlines()[0] if body else ''
            _report_message(findings, f'{sha[:9]} {subject[:60]}')
    if worded:
        print(
            f'commit messages: {worded} commit(s) in {rev_range} read short of '
            'prose — reported, not failed: a pushed commit is not reworded'
        )
    if bad:
        print(
            f'commit messages: {bad} commit(s) in {rev_range} would publish '
            'what is private'
        )
        return 1
    print(f'commit messages: nothing private in {rev_range}')
    return 0


def main() -> int:
    args = sys.argv[1:]
    if len(args) == 2 and args[0] == '--commit-msg':
        return check_commit_msg_file(Path(args[1]), load_private_words())
    if len(args) == 2 and args[0] == '--commits':
        return check_commits(args[1], load_private_words())
    if args == ['--public-tree']:
        roots = public_tree_roots()
    else:
        roots = [Path(arg) for arg in args] or [Path('app')]
    baseline, problems = load_baseline()
    new = new_findings(roots, baseline)
    stale = stale_entries(roots, baseline)

    if not new and not problems and not stale:
        # Several lines can share one content key, so report both counts.
        entries = sum(
            1
            for line in _BASELINE.read_text().splitlines()
            if line.strip() and not line.lstrip().startswith('#')
        )
        detail = (
            f'{entries} entries, {len(baseline)} unique keys'
            if entries != len(baseline)
            else f'{entries} entries'
        )
        print(f'internal-ids: clean ({detail}) — no task ids in the public tree')
        return 0

    for problem in problems:
        print(problem)
    for key in stale:
        print(
            f'::error file={_display(_BASELINE)},title=Internal id baseline: '
            f"entry suppresses nothing::'{key}' — the line no longer carries "
            f'this identifier; delete the entry.'
        )
    for path, lineno, ident, line in new:
        print(
            f'::error file={path},line={lineno},title=Internal identifier in a '
            f"public tree::'{ident}' points at a private backlog. Say the reason "
            f'instead: {line[:90]}'
        )
    if problems:
        print(f'internal-ids: {len(problems)} baseline problem(s)')
    if stale:
        print(f'internal-ids: {len(stale)} stale entr(y/ies)')
    if new:
        print(f'internal-ids: {len(new)} new finding(s)')
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
