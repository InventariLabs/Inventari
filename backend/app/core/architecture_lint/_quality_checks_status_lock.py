"""A row's status decided without the row's lock (the status-machine TOCTOU).

A function loads a row through a loader that takes no lock, compares the
row's ``status`` — directly, or through a predicate of the same file that
does — and then writes: to the row, to something read off it (a line of a
document), or deletes it. A transition committed between the read and the
write is invisible to it, so an edit lands on a document a confirm has just
taken, a delete removes a confirmed document, a cancel stamps a booking that
was just handed out.

The decision belongs under the row's lock. A loader counts as locking when
its call takes one by name (``with_for_update``, or a helper that says
``for_update`` or ``lock``), or when it is a function of the same file whose
body does; a lock taken before the decision guards it as well. Whatever the
detector cannot see — a row passed in by the caller, a two-step
``execute``/``scalars`` read — it leaves alone: it names the known shape,
it does not prove its absence.

Findings share the TOCTOU baseline (``toctou_risk_baseline.txt``), keyed
``path::qualname`` so that an edit above a function does not move its key.
"""

from __future__ import annotations

import ast
from collections.abc import Iterable, Iterator
from pathlib import Path

from ._constants import _is_test_file, _rel, _rel_parts
from ._run_cache import once_per_run

#: Words a call's name carries when it takes a lock.
_LOCK_WORDS = ('for_update', 'lock')

#: Words a call's name carries when it reads a row: ``get_or_raise``,
#: ``_require_booking``, ``db.get``, ``db.scalar``. A call named otherwise
#: builds something in memory, whose status is nobody's to race for.
_LOAD_WORDS = ('get', 'load', 'require', 'fetch', 'find', 'scalar', 'first', 'one')

_Function = ast.FunctionDef | ast.AsyncFunctionDef


def _call_name(call: ast.Call) -> str:
    func = call.func
    if isinstance(func, ast.Attribute):
        return func.attr
    if isinstance(func, ast.Name):
        return func.id
    return ''


def _takes_a_lock(node: ast.AST, locking_helpers: set[str]) -> bool:
    """Whether a call inside *node* takes a lock, by its name or its helper."""
    for inner in ast.walk(node):
        if not isinstance(inner, ast.Call):
            continue
        name = _call_name(inner)
        if name in locking_helpers or any(word in name for word in _LOCK_WORDS):
            return True
    return False


def _status_of(node: ast.AST) -> str | None:
    """The name whose ``status`` *node* reads (``doc.status`` -> ``doc``)."""
    if (
        isinstance(node, ast.Attribute)
        and node.attr == 'status'
        and isinstance(node.value, ast.Name)
    ):
        return node.value.id
    return None


def _status_predicates(functions: dict[str, _Function]) -> set[str]:
    """Functions of the file that compare their first parameter's status."""
    predicates: set[str] = set()
    for name, fn in functions.items():
        if not fn.args.args:
            continue
        first = fn.args.args[0].arg
        for node in ast.walk(fn):
            if isinstance(node, ast.Compare) and first in {
                _status_of(side) for side in (node.left, *node.comparators)
            }:
                predicates.add(name)
                break
    return predicates


def _unlocked_loads(fn: _Function, locking_helpers: set[str]) -> dict[str, str]:
    """``{row: loader}`` for each ``row = await loader(...)`` reading unlocked."""
    loads: dict[str, str] = {}
    for node in ast.walk(fn):
        if not (
            isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Await)
            and isinstance(node.value.value, ast.Call)
        ):
            continue
        row, call = node.targets[0].id, node.value.value
        name = _call_name(call)
        if (
            row not in loads
            and any(word in name for word in _LOAD_WORDS)
            and not _takes_a_lock(call, locking_helpers)
        ):
            loads[row] = name
    return loads


def _first_decision(
    fn: _Function, loads: dict[str, str], predicates: set[str]
) -> tuple[int, str] | None:
    """The earliest line that decides on a loaded row's status, and the row."""
    decisions: list[tuple[int, str]] = []
    for node in ast.walk(fn):
        if isinstance(node, ast.Compare):
            decisions.extend(
                (node.lineno, row)
                for side in (node.left, *node.comparators)
                if (row := _status_of(side)) in loads
            )
        elif (
            isinstance(node, ast.Call)
            and _call_name(node) in predicates
            and node.args
            and isinstance(node.args[0], ast.Name)
            and node.args[0].id in loads
        ):
            decisions.append((node.lineno, node.args[0].id))
    return min(decisions) if decisions else None


def _read_off(fn: _Function, row: str) -> set[str]:
    """The row and the names read off it (``line = next(... doc.lines ...)``)."""
    family = {row}
    for node in ast.walk(fn):
        if isinstance(node, ast.Assign):
            sources, targets = node.value, node.targets
        elif isinstance(node, (ast.For, ast.AsyncFor)):
            sources, targets = node.iter, [node.target]
        else:
            continue
        if row in {n.id for n in ast.walk(sources) if isinstance(n, ast.Name)}:
            family.update(
                t.id
                for target in targets
                for t in ast.walk(target)
                if isinstance(t, ast.Name)
            )
    return family


def _writes(node: ast.AST, family: set[str]) -> bool:
    """Whether *node* writes an attribute of, deletes or ``setattr``s the family."""
    if isinstance(node, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        return any(
            isinstance(t, ast.Attribute)
            and isinstance(t.value, ast.Name)
            and t.value.id in family
            for t in targets
        )
    if isinstance(node, ast.Call) and _call_name(node) in ('delete', 'setattr'):
        return any(isinstance(a, ast.Name) and a.id in family for a in node.args)
    return False


def _finding(
    fn: _Function, locking_helpers: set[str], predicates: set[str]
) -> tuple[int, str, str] | None:
    """``(line, row, loader)`` when *fn* decides unlocked on a status and writes."""
    loads = _unlocked_loads(fn, locking_helpers)
    decision = _first_decision(fn, loads, predicates) if loads else None
    if decision is None:
        return None
    line, row = decision
    locked_before = any(
        isinstance(node, ast.Call)
        and node.lineno < line
        and _takes_a_lock(node, locking_helpers)
        for node in ast.walk(fn)
    )
    if locked_before:
        return None
    family = _read_off(fn, row)
    if any(
        getattr(node, 'lineno', 0) > line and _writes(node, family)
        for node in ast.walk(fn)
    ):
        return line, row, loads[row]
    return None


def _functions_of(tree: ast.Module) -> Iterator[tuple[str, _Function]]:
    """``(qualname, node)`` for the module's functions and its classes' methods."""
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            yield node.name, node
        elif isinstance(node, ast.ClassDef):
            for inner in node.body:
                if isinstance(inner, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    yield f'{node.name}.{inner.name}', inner


@once_per_run
def collect_status_decisions_without_lock(
    roots: Iterable[Path],
) -> dict[str, tuple[str, int, str]]:
    """``{path::qualname: (rel, line, message)}`` for every unlocked status decision."""
    found: dict[str, tuple[str, int, str]] = {}
    for root in roots:
        for py_file in sorted(root.rglob('*.py')):
            if _is_test_file(py_file, root) or '__pycache__' in _rel_parts(
                py_file, root
            ):
                continue
            try:
                tree = ast.parse(py_file.read_text(encoding='utf-8'))
            except (SyntaxError, OSError):
                continue
            functions = dict(_functions_of(tree))
            locking_helpers = {
                name for name, fn in functions.items() if _takes_a_lock(fn, set())
            }
            predicates = _status_predicates(functions)
            rel = str(_rel(py_file))
            for qualname, fn in functions.items():
                hit = _finding(fn, locking_helpers, predicates)
                if hit is None:
                    continue
                line, row, loader = hit
                found[f'{rel}::{qualname}'] = (
                    rel,
                    line,
                    f'{qualname}() decides on {row}.status read through '
                    f'{loader}(), which takes no lock, and writes after it. '
                    'Load the row under its lock (with_for_update, or the '
                    "module's *_for_update loader) so the decision waits for "
                    'a transition in flight.',
                )
    return found


def _check_status_decided_without_lock(
    roots: Iterable[Path], baseline: set[str] | None = None
) -> list[str]:
    """Emit ``::error`` for a status decided without the row's lock.

    Baselined functions emit ``::notice``.
    """
    baseline = baseline or set()
    return [
        f'::{"notice" if key in baseline else "error"} file={rel},line={line},'
        f"title=Architecture: status decided without the row's lock::{message}"
        for key, (rel, line, message) in collect_status_decisions_without_lock(
            tuple(roots)
        ).items()
    ]
