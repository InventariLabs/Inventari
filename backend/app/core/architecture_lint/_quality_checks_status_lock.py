"""A row's status decided without the row's lock (the status-machine TOCTOU).

A function loads a row through a loader that takes no lock, compares the
row's ``status`` — directly, or through a predicate of the same file that
does — and then writes: to the row, to something read off it (a line of a
document), or deletes it. A transition committed between the read and the
write is invisible to it, so an edit lands on a document a confirm has just
taken, a delete removes a confirmed document, a cancel stamps a booking that
was just handed out.

The decision belongs under the row's lock. A call takes a row lock when it
asks for one by argument (``for_update=True``, ``with_for_update=True``) or
by name (``with_for_update``, a helper that says ``for_update``, or one with
the word ``lock`` or ``locked`` in it); a function of the same file counts by
what its body does, and a loader there with a ``for_update`` switch only
where a call turns it on. An advisory lock is not a row lock: a transition
that takes the row does not wait for it. A function that is serialised by
one — every writer of the status takes the same key — states that in its
baseline entry. A lock taken before the decision guards it as well.
Whatever the detector cannot see — a row passed in by the caller, a two-step
``execute``/``scalars`` read, a status written without being compared, a helper
of another file that is only named for a lock — it leaves alone: it names the
known shape, it does not prove its absence.

Findings share the TOCTOU baseline (``toctou_risk_baseline.txt``), keyed
``path::qualname`` so that an edit above a function does not move its key.
"""

from __future__ import annotations

import ast
from collections.abc import Callable, Iterable, Iterator
from functools import partial
from pathlib import Path

from ._constants import _is_test_file, _rel, _rel_parts
from ._run_cache import once_per_run

#: Arguments that ask a loader, ``db.get`` or ``db.refresh`` for the row lock.
_LOCK_ARGUMENTS = ('for_update', 'with_for_update')

#: Words of a call's name that say it takes a lock, and the words that say
#: what it names is not a row lock (``acquire_advisory_lock``, a lock key).
_LOCK_WORDS = frozenset({'lock', 'locked'})
_NOT_A_ROW_LOCK_WORDS = frozenset({'advisory', 'key', 'keys'})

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


def _asks_for_a_lock(call: ast.Call) -> bool:
    """Whether *call* passes ``for_update`` as anything but a false constant."""
    return any(
        keyword.arg in _LOCK_ARGUMENTS
        and not (isinstance(keyword.value, ast.Constant) and not keyword.value.value)
        for keyword in call.keywords
    )


def _names_a_row_lock(name: str) -> bool:
    """Whether the name of a call says it takes a row's lock."""
    if 'for_update' in name:
        return True
    words = set(name.split('_'))
    return bool(words & _LOCK_WORDS) and not words & _NOT_A_ROW_LOCK_WORDS


def _takes_a_lock(
    node: ast.AST, functions: dict[str, _Function], locking_helpers: set[str]
) -> bool:
    """Whether a call inside *node* takes a row lock.

    A call of a function of the same file (*functions*) counts when that
    function is one of *locking_helpers*, whatever its name says.
    """
    for inner in ast.walk(node):
        if not isinstance(inner, ast.Call):
            continue
        if _asks_for_a_lock(inner):
            return True
        name = _call_name(inner)
        if name in functions:
            if name in locking_helpers:
                return True
        elif _names_a_row_lock(name):
            return True
    return False


def _locking_helpers(functions: dict[str, _Function]) -> set[str]:
    """Functions of the file that take a row lock whenever they are called.

    One with a ``for_update`` argument locks on request, so each call of it
    answers for itself. Repeated until nothing is added, for a helper that
    locks through another.
    """
    helpers: set[str] = set()
    while True:
        found = {
            name
            for name, fn in functions.items()
            if name not in helpers
            and not any(
                arg.arg in _LOCK_ARGUMENTS
                for arg in (*fn.args.args, *fn.args.kwonlyargs)
            )
            and _takes_a_lock(fn, functions, helpers)
        }
        if not found:
            return helpers
        helpers |= found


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


def _unlocked_loads(fn: _Function, locks: Callable[[ast.AST], bool]) -> dict[str, str]:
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
            and not locks(call)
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
    fn: _Function, locks: Callable[[ast.AST], bool], predicates: set[str]
) -> tuple[int, str, str] | None:
    """``(line, row, loader)`` when *fn* decides unlocked on a status and writes."""
    loads = _unlocked_loads(fn, locks)
    decision = _first_decision(fn, loads, predicates) if loads else None
    if decision is None:
        return None
    line, row = decision
    locked_before = any(
        isinstance(node, ast.Call) and node.lineno < line and locks(node)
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
            locks = partial(
                _takes_a_lock,
                functions=functions,
                locking_helpers=_locking_helpers(functions),
            )
            predicates = _status_predicates(functions)
            rel = str(_rel(py_file))
            for qualname, fn in functions.items():
                hit = _finding(fn, locks, predicates)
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
