"""Guardrail: a stock record's quantity changes only where it is posted.

Every change to ``Item.quantity`` writes its movement and its cost layer in
the same transaction (``backend/AGENTS.md``, "Stock Posting Rules"). A bare
``item.quantity = ...`` moves the number and leaves the journal without a
word about it, so the check refuses one in a function that does not call the
posting itself.

``quantity`` is also a column of document lines, promises, cost layers and
shopping lists, so an assignment is judged only when its receiver is known to
be a stock record: a name annotated ``Item``, or bound to ``Item(...)``,
``db.get(Item, ...)``, a ``select(Item)`` or a function that returns one, and
a loop over any of these. A receiver the file does not identify is left
alone. Not read: ``setattr``, a bulk ``update(Item)`` and the ``quantity=``
of a constructor.
"""

from __future__ import annotations

import ast
from collections.abc import Iterator
from pathlib import Path

from ._constants import _is_test_file, _rel, _rel_parts

#: The call that writes the movement and the cost layer.
_POSTING = '_post_the_change_async'

#: Functions that restate a record's number without moving any goods. Named
#: one by one, so that adding one is a decision taken in review; an entry
#: whose function no longer assigns a quantity fails the check.
GRANTED: frozenset[tuple[str, str]] = frozenset(
    {
        # The same stock counted in the card's unit instead of the record's,
        # converted by the factor between the two, before the record joins
        # the card's ledger.
        (
            'services/items/_bind_template.py',
            '_restate_record_into_card_unit_async',
        ),
    }
)

#: What a statement or a result is chained through and still yields records.
_CHAIN = frozenset(
    {
        'where', 'join', 'outerjoin', 'options', 'order_by', 'limit',
        'with_for_update', 'execution_options', 'scalars', 'unique', 'all',
        'first', 'one', 'one_or_none', 'scalar_one', 'scalar_one_or_none',
    }
)  # fmt: skip

_FUNCTION = (ast.FunctionDef, ast.AsyncFunctionDef)


def _names_item(annotation: ast.expr | None, aliases: set[str]) -> bool:
    return annotation is not None and any(
        isinstance(node, ast.Name) and node.id in aliases
        for node in ast.walk(annotation)
    )


def _item_aliases(tree: ast.Module) -> set[str]:
    """What the file calls the ``Item`` model."""
    return {
        alias.asname or alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom)
        and node.module in ('app.models', 'app.models.item')
        for alias in node.names
        if alias.name == 'Item'
    }


def _functions(node: ast.AST) -> Iterator[ast.FunctionDef | ast.AsyncFunctionDef]:
    """The outermost functions; one nested inside is read as part of its owner."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, _FUNCTION):
            yield child
        else:
            yield from _functions(child)


def _record_getters(trees: dict[Path, ast.Module]) -> set[str]:
    """Functions that return a record, unless the name also returns something else."""
    returns: dict[str, set[bool]] = {}
    for tree in trees.values():
        aliases = _item_aliases(tree)
        for node in ast.walk(tree):
            if isinstance(node, _FUNCTION):
                returns.setdefault(node.name, set()).add(
                    _names_item(node.returns, aliases)
                )
    return {name for name, answers in returns.items() if answers == {True}}


def _is_record(
    expr: ast.expr, records: set[str], aliases: set[str], getters: set[str]
) -> bool:
    """Whether *expr* yields a stock record, or a result or statement over them."""
    while True:
        if isinstance(expr, ast.Await):
            expr = expr.value
            continue
        if isinstance(expr, ast.Name):
            return expr.id in records
        if not isinstance(expr, ast.Call):
            return False
        func, args = expr.func, expr.args
        of_item = bool(args) and isinstance(args[0], ast.Name) and args[0].id in aliases
        if isinstance(func, ast.Name):
            return func.id in aliases | getters or (func.id == 'select' and of_item)
        if not isinstance(func, ast.Attribute):
            return False
        if func.attr == 'get' and of_item:
            return True
        if func.attr in ('execute', 'scalar', 'scalars') and args:
            expr = args[0]
        elif func.attr in _CHAIN:
            expr = func.value
        else:
            return False


def _flat(targets: list[ast.expr]) -> Iterator[ast.expr]:
    for target in targets:
        if isinstance(target, ast.Tuple | ast.List):
            yield from _flat(target.elts)
        else:
            yield target


def _record_quantity_writes(
    function: ast.FunctionDef | ast.AsyncFunctionDef,
    aliases: set[str],
    getters: set[str],
) -> list[int]:
    """Lines assigning ``.quantity`` of a record, read in source order.

    A name rebound to something else stops being a record there.
    """
    records: set[str] = set()
    lines: list[int] = []
    bindings = [
        node
        for node in ast.walk(function)
        if isinstance(
            node,
            ast.arg
            | ast.Assign
            | ast.AugAssign
            | ast.AnnAssign
            | ast.NamedExpr
            | ast.For
            | ast.AsyncFor,
        )
    ]
    for node in sorted(bindings, key=lambda n: (n.lineno, n.col_offset)):
        if isinstance(node, ast.arg):
            if _names_item(node.annotation, aliases):
                records.add(node.arg)
            else:
                records.discard(node.arg)
            continue
        if isinstance(node, ast.For | ast.AsyncFor):
            yields = _is_record(node.iter, records, aliases, getters)
        elif isinstance(node, ast.AnnAssign):
            yields = _names_item(node.annotation, aliases)
        else:
            yields = _is_record(node.value, records, aliases, getters)
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        for target in _flat(targets):
            if isinstance(target, ast.Name):
                # Only a value bound whole is known; a tuple's parts are not.
                if yields and target in targets:
                    records.add(target.id)
                else:
                    records.discard(target.id)
            elif (
                isinstance(target, ast.Attribute)
                and target.attr == 'quantity'
                and isinstance(target.value, ast.Name)
                and target.value.id in records
            ):
                lines.append(target.lineno)
    return lines


def _posts(function: ast.AST) -> bool:
    return any(
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == _POSTING
        for node in ast.walk(function)
    )


def _check_stock_posting(
    app_root: Path, granted: frozenset[tuple[str, str]] = GRANTED
) -> list[str]:
    """Emit ``::error`` for a record's quantity assigned without its posting."""
    trees: dict[Path, ast.Module] = {}
    assigning: set[Path] = set()
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root):
            continue
        try:
            source = py_file.read_text(encoding='utf-8')
            trees[py_file] = ast.parse(source)
        except (OSError, SyntaxError, UnicodeDecodeError, ValueError):
            continue
        if '.quantity' in source:
            assigning.add(py_file)
    getters = _record_getters(trees)

    errors: list[str] = []
    used: set[tuple[str, str]] = set()
    for py_file, tree in trees.items():
        aliases = _item_aliases(tree)
        rel_path = '/'.join(_rel_parts(py_file, app_root))
        functions = _functions(tree) if py_file in assigning else ()
        for function in functions:
            lines = _record_quantity_writes(function, aliases, getters)
            if not lines or _posts(function):
                continue
            if (rel_path, function.name) in granted:
                used.add((rel_path, function.name))
                continue
            errors.extend(
                f'::error file={_rel(py_file)},line={line},'
                f'title=Architecture: stock changed without a posting::'
                f"{function.name}() assigns a stock record's quantity and writes "
                f'no movement for it. Change it through '
                f'apply_quantity_change_async, or core_api.items / '
                f'core_api.stock in a module (backend/AGENTS.md, "Stock '
                f'Posting Rules").'
                for line in lines
            )
    errors.extend(
        f'::error title=Architecture: stale stock posting grant::'
        f"{path}::{name} no longer assigns a stock record's quantity; drop it "
        f'from GRANTED in _quality_checks_stock_posting.py.'
        for path, name in sorted(granted - used)
    )
    return errors
