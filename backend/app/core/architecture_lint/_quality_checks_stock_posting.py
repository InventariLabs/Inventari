"""Guardrail: a stock record's quantity changes only where it is posted.

Every change to ``Item.quantity`` writes its movement and its cost layer in
the same transaction (``backend/AGENTS.md``, "Stock Posting Rules"). A bare
``item.quantity = ...`` moves the number and leaves the journal without a
word about it, so the check refuses one unless the same function posts that
very record (``_post_the_change_async(db, item, ...)``) after it, on every way
the write takes: no condition the write does not share, and no ``return``,
``break``, ``continue`` or rebinding of the name in between.
``if post_the_change:`` is the one exception, the shared writer's switch for a
caller that posts for itself.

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

#: The call that writes the movement and the cost layer.
_POSTING = '_post_the_change_async'

#: The shared writer's switch for a caller that writes the movement itself.
_OPT_OUT = 'post_the_change'

#: The fields whose statements may not run although their owner does.
_SKIPPABLE: dict[type[ast.AST], tuple[str, ...]] = {
    ast.If: ('body', 'orelse'),
    ast.IfExp: ('body', 'orelse'),
    ast.For: ('body', 'orelse'),
    ast.AsyncFor: ('body', 'orelse'),
    ast.While: ('body', 'orelse'),
    ast.Try: ('handlers', 'orelse'),
    ast.match_case: ('body',),
    ast.FunctionDef: ('body',),
    ast.AsyncFunctionDef: ('body',),
}

#: What a statement or a result is chained through and still yields records.
_CHAIN = frozenset(
    {
        'where', 'join', 'outerjoin', 'options', 'order_by', 'limit',
        'with_for_update', 'execution_options', 'scalars', 'unique', 'all',
        'first', 'one', 'one_or_none', 'scalar_one', 'scalar_one_or_none',
    }
)  # fmt: skip

_FUNCTION = (ast.FunctionDef, ast.AsyncFunctionDef)
_LOOP = (ast.For, ast.AsyncFor, ast.While)

#: The branches a node runs under, each as its owner and the owner's field.
_Held = frozenset[tuple[ast.AST, str]]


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


def _conditions(
    node: ast.AST, held: _Held = frozenset()
) -> Iterator[tuple[ast.AST, _Held]]:
    """Every node under *node* with the conditions its running hangs on."""
    yield node, held
    opted_out = (
        isinstance(node, ast.If)
        and isinstance(node.test, ast.Name)
        and node.test.id == _OPT_OUT
    )
    for field, value in ast.iter_fields(node):
        inner = held
        if field in _SKIPPABLE.get(type(node), ()) and not (
            opted_out and field == 'body'
        ):
            inner = held | {(node, field)}
        for child in value if isinstance(value, list) else [value]:
            if isinstance(child, ast.AST):
                yield from _conditions(child, inner)


def _posted_record(node: ast.AST) -> str | None:
    """The name of the record *node* hands to the posting, if it is that call."""
    if not (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == _POSTING
    ):
        return None
    record = node.args[1] if len(node.args) > 1 else None
    record = record or next(
        (kw.value for kw in node.keywords if kw.arg == 'item'), None
    )
    return record.id if isinstance(record, ast.Name) else None


def _loops(held: _Held) -> set[ast.AST]:
    return {node for node, field in held if field == 'body' and isinstance(node, _LOOP)}


def _is_covered(
    write: ast.Attribute, name: str, posting: ast.Call, held: dict[ast.AST, _Held]
) -> bool:
    """Whether *posting* is sure to run after *write*, on the record it changed."""
    if posting.lineno <= write.lineno or not held[posting] <= held[write]:
        return False
    around = _loops(held[posting])
    # A loop that repeats the write and not the posting must keep the record.
    repeated = {
        node for loop in _loops(held[write]) - around for node in ast.walk(loop)
    }
    for node, needed in held.items():
        if isinstance(node, ast.Name):
            if node.id != name or not isinstance(node.ctx, ast.Store):
                continue
            if node in repeated:
                return False
        elif isinstance(node, ast.Break | ast.Continue):
            # Out of a loop the posting is not in, the way still leads to it.
            if not _loops(needed) <= around:
                continue
        elif not isinstance(node, ast.Return):
            continue
        if write.lineno < node.lineno < posting.lineno:
            return False
    return True


def _unposted_writes(
    function: ast.FunctionDef | ast.AsyncFunctionDef,
    aliases: set[str],
    getters: set[str],
) -> list[tuple[int, str]]:
    """Lines and names of the writes no posting of their record is sure to follow."""
    writes = _record_quantity_writes(function, aliases, getters)
    if not writes:
        return []
    held = dict(_conditions(function))
    postings = [
        (node, record)
        for node in held
        if isinstance(node, ast.Call) and (record := _posted_record(node))
    ]
    return [
        (write.lineno, name)
        for write, name in writes
        if not any(
            record == name and _is_covered(write, name, posting, held)
            for posting, record in postings
        )
    ]


def _check_stock_posting(app_root: Path) -> list[str]:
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
    for py_file, tree in trees.items():
        aliases = _item_aliases(tree)
        functions = _functions(tree) if py_file in assigning else ()
        for function in functions:
            errors.extend(
                f'::error file={_rel(py_file)},line={line},'
                f'title=Architecture: stock changed without a posting::'
                f'{function.name}() assigns {name}.quantity and does not post '
                f'{name} to the journal. Change it through '
                f'apply_quantity_change_async, or core_api.items / '
                f'core_api.stock in a module (backend/AGENTS.md, "Stock '
                f'Posting Rules").'
                for line, name in _unposted_writes(function, aliases, getters)
            )
    return errors
