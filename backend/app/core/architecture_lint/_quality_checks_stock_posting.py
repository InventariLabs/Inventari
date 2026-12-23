"""Guardrail: a stock record's quantity changes only in the shared writer.

Every change to ``Item.quantity`` writes its movement and its cost layer in
the same transaction, and a single record's change goes through
``apply_quantity_change_async`` (``backend/AGENTS.md``, "Stock Posting
Rules"). A bare ``item.quantity = ...`` moves the number and leaves the
journal without a word about it, so the check refuses one anywhere else, with
or without a posting beside it: whether a posting is sure to follow a write
is not something a script can read off the code. In the writer it accepts the
one write of ``item``; that the writer posts it is held by
``tests/integration/test_a_record_change_leaves_its_move_and_its_cost.py``.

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

from ._constants import _is_test_file, _rel

#: The one function that assigns the number, and the record it assigns it on.
_WRITER = (
    Path('services/items/_stock_quant.py'),
    'apply_quantity_change_async',
    'item',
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
) -> list[tuple[ast.Attribute, str]]:
    """The ``.quantity`` targets assigned on a record, and its name, in source order.

    A name rebound to something else stops being a record there.
    """
    records: set[str] = set()
    writes: list[tuple[ast.Attribute, str]] = []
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
                writes.append((target, target.value.id))
    return writes


def _refused_writes(
    path: Path,
    function: ast.FunctionDef | ast.AsyncFunctionDef,
    aliases: set[str],
    getters: set[str],
) -> list[tuple[int, str]]:
    """Lines and names of the writes that are not the shared writer's own one."""
    writes = _record_quantity_writes(function, aliases, getters)
    if writes and (path, function.name, writes[0][1]) == _WRITER:
        writes = writes[1:]
    return [(target.lineno, name) for target, name in writes]


def _check_stock_posting(app_root: Path) -> list[str]:
    """Emit ``::error`` for a record's quantity assigned outside the writer."""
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
    for py_file, tree in trees.items():
        aliases = _item_aliases(tree)
        functions = _functions(tree) if py_file in assigning else ()
        for function in functions:
            errors.extend(
                f'::error file={_rel(py_file)},line={line},'
                f'title=Architecture: stock changed without a posting::'
                f'{function.name}() assigns {name}.quantity, which leaves the '
                f'journal without the movement. Change it through '
                f'apply_quantity_change_async, or core_api.items / '
                f'core_api.stock in a module (backend/AGENTS.md, "Stock '
                f'Posting Rules").'
                for line, name in _refused_writes(
                    py_file.relative_to(app_root), function, aliases, getters
                )
            )
    return errors
