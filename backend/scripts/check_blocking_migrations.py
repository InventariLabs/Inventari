#!/usr/bin/env python3
"""Gate: a new revision does not hold a large table up.

A revision runs on installations whose tables hold millions of rows, and the
deploy waits for it. What ``upgrade()`` of each core and module revision does
is read from its source, and two things are refused:

* **index** -- an index built without ``CONCURRENTLY``, a unique or primary
  key constraint included, which builds one;
* **rows** -- an ``UPDATE`` or ``DELETE`` that is not batched: outside an
  ``autocommit_block()``, or with neither a ``LIMIT`` of its own nor the ids
  of a page read with one.

A table the same revision creates is exempt: nobody else sees it yet. A
statement the reader cannot follow back to its text is refused as well
(**sql**); write it as a literal, a constant or an f-string over them. The
documented forms, and why, are in docs/subsystems/MIGRATION_OWNERSHIP.md.

A legitimate exception is a line of the revision's docstring that names the
table and gives the reason, which may run on to the lines below it:

    Blocks writes to widget_settings: one row per organization.

``blocking-migrations-baseline.json`` freezes the revisions older than this
gate. It only shrinks: ``--write-baseline`` refuses to add an entry, and an
entry that matches nothing fails, because either a frozen revision changed or
this reader stopped seeing it.

Known limit: any ``LIMIT`` above 1 in a statement counts as its batch, a
``LIMIT`` in the subquery of a ``SET`` too. Standard library only: it runs on
the host, where ``make lint`` lives.

    python3 backend/scripts/check_blocking_migrations.py [--write-baseline]
"""

from __future__ import annotations

import argparse
import ast
import itertools
import json
import math
import re
import sys
from collections.abc import Iterable, Iterator
from pathlib import Path

_BACKEND = Path(__file__).resolve().parents[1]
BASELINE = Path(__file__).with_name('blocking-migrations-baseline.json')
_SECTION = (
    'docs/subsystems/MIGRATION_OWNERSHIP.md, '
    '"Revisions on a Table That Already Holds Rows"'
)

#: What a part of the source the reader cannot evaluate stands for.
_UNKNOWN = '?'
_MOST_VARIANTS = 256

_FORMS = {
    'index': (
        'builds an index on {table} without CONCURRENTLY. Documented form: '
        'CREATE INDEX CONCURRENTLY IF NOT EXISTS ... inside '
        'op.get_context().autocommit_block(), after dropping an INVALID leftover'
    ),
    'rows': (
        'updates or deletes rows of {table} without batches. Documented form: a '
        'revision of its own that walks the key inside '
        'op.get_context().autocommit_block(), WITH batch AS (SELECT id ... '
        'ORDER BY id LIMIT n) UPDATE ... FROM batch'
    ),
    'sql': (
        'runs a statement this check cannot read. Write it as a literal, a '
        'constant or an f-string over them'
    ),
}

_EXECUTES = frozenset(
    {'execute', 'exec_driver_sql', 'executemany', 'scalar', 'scalars'}
)
_STATEMENT_ARGUMENTS = ('sqltext', 'statement')
_CREATES_TABLE = frozenset({'create_table', 'create_table_if_absent'})
_BUILDS_INDEX = frozenset(
    {
        'create_index',
        'create_index_if_absent',
        'create_unique_constraint',
        'create_primary_key',
        'create_exclude_constraint',
    }
)
_INDEXED_COLUMN = '<indexed column>'

_FLAGS = re.IGNORECASE | re.DOTALL
_COMMENT = re.compile(r'--[^\n]*|/\*.*?\*/', re.DOTALL)
#: Scanned together: an apostrophe in a comment opens no literal, and a dash
#: in a literal opens no comment. A dollar-quoted text is a function's body.
_COMMENT_OR_LITERAL = re.compile(
    rf"'(?:[^']|'')*'|{_COMMENT.pattern}|\$(\w*)\$.*?\$\1\$", re.DOTALL
)
_DO_BLOCK = re.compile(r'\s*DO\b', _FLAGS)
_VERB = re.compile(
    r'[\s(]*(?:ALTER|ANALYZE|CALL|COMMENT|COPY|CREATE|DELETE|DO|DROP|GRANT|INSERT|LOCK'
    r'|MERGE|REFRESH|REINDEX|RESET|REVOKE|SELECT|SET|SHOW|TRUNCATE|UPDATE|VACUUM'
    r'|VALUES|WITH)\b',
    _FLAGS,
)
_SQL_TABLE = re.compile(
    r'\bCREATE\s+(?:\w+\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)', _FLAGS
)
_SQL_INDEX = re.compile(
    r'\bCREATE\s+(?:UNIQUE\s+)?INDEX\b(?!\s+CONCURRENTLY\b).*?\bON\s+(?:ONLY\s+)?'
    r'([^\s(]+)',
    _FLAGS,
)
_SQL_KEY = re.compile(
    r'\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([^\s(]+).*?\bADD\b.*?'
    r'\b(?:UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b(?!\s+USING\s+INDEX)',
    _FLAGS,
)
#: ``SET`` tells the statement from FOR UPDATE, ON UPDATE and a trigger's event.
_SQL_UPDATE = re.compile(
    r'\bUPDATE\s+(?:ONLY\s+)?(?!SET\b)([^\s(]+)\s+(?:(?:AS\s+)?\w+\s+)?SET\b', _FLAGS
)
_SQL_DELETE = re.compile(r'\bDELETE\s+FROM\s+(?:ONLY\s+)?([^\s(]+)', _FLAGS)
_LIMIT = re.compile(r'\bLIMIT\b(?!\s+(?:1|ALL|NULL)\b)', _FLAGS)
#: The row's own ``id`` against bound ids; ``recipe_id = :id`` names many rows.
_KEYED = re.compile(
    r'\bWHERE\b.*?(?<!\w)id\s*(?:=\s*(?:ANY\s*\(\s*)?|IN\s*\(?\s*)(?::\w|%)', _FLAGS
)
_READS = re.compile(r'\b(?:FROM|JOIN)\s+([^\s(,]+)', _FLAGS)

_EXCEPTION = re.compile(
    r'^[ \t]*Blocks writes to `*(\w+)`*:(.*?)'
    r'(?=^[ \t]*Blocks writes to |^[ \t]*$|\Z)',
    re.DOTALL | re.MULTILINE,
)

#: One value an expression may have: a text, a sequence holding what each of
#: its elements may be, or a function of the revision.
Value = str | tuple | ast.FunctionDef
Values = tuple[Value, ...]
Names = dict[str, Values]


def _any_of(*parts: Iterable[Value]) -> Values:
    return tuple(dict.fromkeys(itertools.chain(*parts))) or (_UNKNOWN,)


def _texts(values: Iterable[Value]) -> Iterator[str]:
    for value in values:
        if isinstance(value, str):
            yield value
        elif isinstance(value, tuple):
            for element in value:
                yield from _texts(element)


def _somewhere_in(*parts: Values) -> Values:
    """What an expression that is not modelled may be: a text of its parts."""
    return _any_of(text for part in parts for text in _texts(part) if text != _UNKNOWN)


def _joined(*parts: Values) -> Values:
    """Every text the parts make in a row; the varied ones unknown if too many."""
    texts = [[v if isinstance(v, str) else _UNKNOWN for v in part] for part in parts]
    if math.prod(len(text) for text in texts) > _MOST_VARIANTS:
        texts = [text if len(text) == 1 else [_UNKNOWN] for text in texts]
    return _any_of(''.join(chosen) for chosen in itertools.product(*texts))


def _table(name: str) -> str:
    return name.replace('"', '').rstrip(';,)').removeprefix('public.')


def _sets(node: ast.Call, *names: str) -> bool:
    """Whether the call passes ``True`` for one of these keywords."""
    return any(
        k.arg in names and isinstance(k.value, ast.Constant) and k.value.value is True
        for k in node.keywords
    )


class _Revision:
    """What ``upgrade()`` does, read by following it without running it.

    Both sides of a branch are taken, a loop's body once with its names
    standing for all their values, and nothing stops at a ``return``.
    """

    def __init__(self, source: str) -> None:
        tree = ast.parse(source)
        self.created: set[str] = set()
        self.indexes: list[tuple[str, int]] = []
        #: (statement, line, inside an autocommit block)
        self.statements: list[tuple[str, int, bool]] = []
        self.autocommit = False
        self.entered: list[ast.FunctionDef] = []
        self.returned: list[Value] = []
        # A constant may be made by a function defined below it.
        self.module: Names = {
            node.name: (node,)
            for node in tree.body
            if isinstance(node, ast.FunctionDef)
        }
        self.run(tree.body, self.module)
        for function in self.module.get('upgrade', ()):
            if isinstance(function, ast.FunctionDef):
                self.enter(function, {})

    # -- statements ----------------------------------------------------------

    def run(self, body: Iterable[ast.AST], names: Names) -> None:
        for node in body:
            if isinstance(node, ast.expr):
                self.value(node, names)
            else:
                self.step(node, names)

    def step(self, node: ast.AST, names: Names) -> None:
        if isinstance(node, ast.FunctionDef):
            names[node.name] = (node,)
        elif isinstance(node, ast.Assign):
            value = self.value(node.value, names)
            for target in node.targets:
                self.bind(target, value, names)
        elif isinstance(node, ast.AnnAssign):
            if node.value:
                self.bind(node.target, self.value(node.value, names), names)
        elif isinstance(node, ast.AugAssign):
            value = self.add(
                self.value(node.target, names), self.value(node.value, names)
            )
            self.bind(node.target, value, names)
        elif isinstance(node, ast.Return):
            if node.value:
                self.returned.extend(self.value(node.value, names))
        elif isinstance(node, ast.If):
            self.value(node.test, names)
            other = dict(names)
            self.run(node.body, names)
            self.run(node.orelse, other)
            for name, value in other.items():
                names[name] = _any_of(names.get(name, ()), value)
        elif isinstance(node, ast.For):
            self.loop(node.target, node.iter, names)
            self.run([*node.body, *node.orelse], names)
        elif isinstance(node, ast.With):
            before = self.autocommit
            opened = [item.context_expr for item in node.items]
            self.run(opened, names)
            self.autocommit = before or any(
                isinstance(call, ast.Call)
                and isinstance(call.func, ast.Attribute)
                and call.func.attr == 'autocommit_block'
                for call in opened
            )
            self.run(node.body, names)
            self.autocommit = before
        else:
            self.run(ast.iter_child_nodes(node), names)

    def loop(self, target: ast.expr, over: ast.expr, names: Names) -> None:
        elements: list[Value] = []
        for value in self.value(over, names):
            if isinstance(value, tuple):
                elements.extend(itertools.chain(*value))
            else:
                elements.append(value)
        self.bind(target, _any_of(elements), names)

    def bind(self, target: ast.expr, value: Values, names: Names) -> None:
        if isinstance(target, ast.Name):
            names[target.id] = value
        elif isinstance(target, (ast.Tuple, ast.List)):
            width = len(target.elts)
            rows = [v for v in value if isinstance(v, tuple) and len(v) == width]
            loose = tuple(_texts(v for v in value if v not in rows))
            for place, element in enumerate(target.elts):
                self.bind(element, _any_of(*(r[place] for r in rows), loose), names)

    def enter(self, function: ast.FunctionDef, names: Names) -> Values:
        """The values *function* returns, called with *names* for arguments."""
        if function in self.entered:
            return (_UNKNOWN,)
        spec = function.args
        positional = [*spec.posonlyargs, *spec.args]
        inner = dict(self.module)
        for arg in [*positional, *spec.kwonlyargs]:
            inner[arg.arg] = (_UNKNOWN,)
        defaulted = positional[len(positional) - len(spec.defaults) :]
        for arg, default in [
            *zip(defaulted, spec.defaults, strict=True),
            *zip(spec.kwonlyargs, spec.kw_defaults, strict=True),
        ]:
            if default is not None:
                inner[arg.arg] = self.value(default, self.module)
        inner.update(names)
        outer, self.returned = self.returned, []
        self.entered.append(function)
        self.run(function.body, inner)
        self.entered.pop()
        returned, self.returned = self.returned, outer
        return _any_of(returned)

    # -- expressions ---------------------------------------------------------

    def value(self, node: ast.expr, names: Names) -> Values:
        """The values *node* may have; notes what evaluating it would execute."""
        if isinstance(node, ast.Constant):
            return (str(node.value),)
        if isinstance(node, ast.Name):
            return names.get(node.id, (_UNKNOWN,))
        if isinstance(node, ast.JoinedStr):
            return _joined(*(self.value(part, names) for part in node.values))
        if isinstance(node, (ast.FormattedValue, ast.Attribute, ast.Starred)):
            return self.value(node.value, names)
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            return self.add(self.value(node.left, names), self.value(node.right, names))
        if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
            return (tuple(self.value(element, names) for element in node.elts),)
        if isinstance(node, ast.Dict):
            # Its pairs, which is what ``.items()`` walks.
            pairs = [
                (self.value(key, names), self.value(value, names))
                for key, value in zip(node.keys, node.values, strict=True)
                if key is not None
            ]
            return (tuple((pair,) for pair in pairs),)
        if isinstance(node, ast.IfExp):
            self.value(node.test, names)
            return _any_of(self.value(node.body, names), self.value(node.orelse, names))
        if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp)):
            inner = dict(names)
            for generator in node.generators:
                self.loop(generator.target, generator.iter, inner)
                self.run(generator.ifs, inner)
            return ((self.value(node.elt, inner),),)
        if isinstance(node, ast.NamedExpr):
            value = self.value(node.value, names)
            self.bind(node.target, value, names)
            return value
        if isinstance(node, ast.Call):
            return self.call(node, names)
        return _somewhere_in(
            *(
                self.value(child, names)
                for child in ast.iter_child_nodes(node)
                if isinstance(child, ast.expr)
            )
        )

    @staticmethod
    def add(left: Values, right: Values) -> Values:
        rows = [v for v in (*left, *right) if isinstance(v, tuple)]
        return (tuple(itertools.chain(*rows)),) if rows else _joined(left, right)

    def call(self, node: ast.Call, names: Names) -> Values:
        base = self.value(node.func, names)
        args = [self.value(arg, names) for arg in node.args]
        keywords = {k.arg: self.value(k.value, names) for k in node.keywords}
        functions = [value for value in base if isinstance(value, ast.FunctionDef)]
        if functions:
            return _any_of(
                *(
                    self.enter(f, self.arguments(f, node, args, keywords))
                    for f in functions
                )
            )

        method = isinstance(node.func, ast.Attribute)
        first = args[0] if args else keywords.get('table_name', ())
        called = getattr(node.func, 'attr', getattr(node.func, 'id', ''))
        if called in _EXECUTES:
            given = args[:1] or [
                keywords[k] for k in _STATEMENT_ARGUMENTS if k in keywords
            ]
            for statement in _any_of(*map(_texts, given)) if given else ():
                self.statements.append((str(statement), node.lineno, self.autocommit))
            return (_UNKNOWN,)
        if called in _CREATES_TABLE:
            self.created.update(_texts(first))
            return (_UNKNOWN,)
        if called in _BUILDS_INDEX and not _sets(node, 'postgresql_concurrently'):
            table = args[1] if len(args) > 1 else keywords.get('table_name', ())
            # A batch operation's second argument is the columns, not a table.
            named = _any_of(name for name in table if isinstance(name, str))
            self.indexes += [(str(name), node.lineno) for name in named]
            return (_UNKNOWN,)
        if called == 'add_column':
            column = _any_of(*args[1:], *keywords.values())
            if _INDEXED_COLUMN in column:
                self.indexes += [(text, node.lineno) for text in _texts(first)]
            return (_UNKNOWN,)
        if called == 'Column':
            indexed = _sets(node, 'index', 'unique', 'primary_key')
            return (_INDEXED_COLUMN if indexed else _UNKNOWN,)
        if called in {'text', 'table', 'Table'} and args:
            return args[0]
        if called in {'select', 'insert'}:
            return (called.upper(),)
        # ``table.update()`` or ``sa.update(table)``; a dict's takes the values.
        if called in {'update', 'delete'} and (len(args) == 1 or (method and not args)):
            verb = 'UPDATE {} SET' if called == 'update' else 'DELETE FROM {}'
            return _any_of(verb.format(t) for t in _texts(args[0] if args else base))
        return base if base != (_UNKNOWN,) else _somewhere_in(*args)

    @staticmethod
    def arguments(
        function: ast.FunctionDef,
        node: ast.Call,
        args: list[Values],
        keywords: dict[str | None, Values],
    ) -> Names:
        spec = function.args
        names = [arg.arg for arg in [*spec.posonlyargs, *spec.args]]
        rest = args[len(names) :]
        if any(isinstance(arg, ast.Starred) for arg in node.args):
            # Which parameter each lands in is not followed: any may.
            spread = _any_of(*map(_texts, args))
            args, rest = [spread] * len(names), [spread]
        bound = dict(zip(names, args, strict=False))
        if spec.vararg:
            bound[spec.vararg.arg] = (tuple(rest),)
        return bound | {name: value for name, value in keywords.items() if name}


def _statement_parts(statement: str) -> list[str]:
    """The SQL to match against: no comments, literals or function bodies."""
    uncommented = _COMMENT.sub(' ', statement)
    if _DO_BLOCK.match(uncommented):
        return [uncommented]
    return _COMMENT_OR_LITERAL.sub(" '' ", statement).split(';')


def _is_batched(part: str, table: str, pages: list[str]) -> bool:
    if _DO_BLOCK.match(part):
        return False
    return bool(_LIMIT.search(part)) or bool(
        _KEYED.search(part)
        and any(table in map(_table, _READS.findall(page)) for page in pages)
    )


def scan(source: str) -> dict[str, int]:
    """What the upgrade of one revision holds up, and the line of each."""
    revision = _Revision(source)
    read: list[tuple[str, int, bool]] = []
    found: list[tuple[str, int]] = []
    for statement, line, autocommit in revision.statements:
        if not _VERB.match(_COMMENT.sub(' ', statement)):
            found.append(('sql', line))
        read += [(part, line, autocommit) for part in _statement_parts(statement)]

    created = {_table(name) for name in revision.created}
    for part, _line, _autocommit in read:
        created.update(_table(name) for name in _SQL_TABLE.findall(part))
    # An unreadable name excuses nothing.
    created = {name for name in created if _UNKNOWN not in name}

    held = [('index', _table(name), line) for name, line in revision.indexes]
    pages = [
        part
        for part, _line, _autocommit in read
        if _LIMIT.search(part) and not _SQL_UPDATE.search(part)
    ]
    for part, line, autocommit in read:
        for pattern in (_SQL_INDEX, _SQL_KEY):
            held += [('index', _table(name), line) for name in pattern.findall(part)]
        for pattern in (_SQL_UPDATE, _SQL_DELETE):
            for name in map(_table, pattern.findall(part)):
                if not (autocommit and _is_batched(part, name, pages)):
                    held.append(('rows', name, line))
    found += [
        (f'{kind} {name}', line) for kind, name, line in held if name not in created
    ]
    return dict(reversed(found))


def exceptions(source: str) -> dict[str, str]:
    """Table -> the reason the revision's docstring gives for blocking it."""
    docstring = ast.get_docstring(ast.parse(source)) or ''
    return {
        table: ' '.join(reason.split())
        for table, reason in _EXCEPTION.findall(docstring)
    }


def check(
    revisions: dict[str, str], baseline: dict[str, list[str]]
) -> tuple[list[str], dict[str, list[str]]]:
    """(what fails the gate, what the baseline would hold for this tree)."""
    failures: list[str] = []
    current: dict[str, list[str]] = {}
    for path, source in sorted(revisions.items()):
        reasons = exceptions(source)
        failures += [
            f'{path}: "Blocks writes to {table}:" gives no reason.'
            for table, reason in reasons.items()
            if not reason
        ]
        frozen = baseline.get(path, [])
        for what, line in sorted(scan(source).items()):
            kind, _, table = what.partition(' ')
            if reasons.get(table):
                continue
            current.setdefault(path, []).append(what)
            if what not in frozen:
                named = 'a table whose name it does not spell out'
                named = named if _UNKNOWN in table else table
                failures.append(f'{path}:{line}: {_FORMS[kind].format(table=named)}.')
    failures += [
        f'{path}: {BASELINE.name} records "{what}", which is not found there. Either '
        'the revision changed, and --write-baseline drops the entry, or this check '
        'no longer reads it.'
        for path, frozen in sorted(baseline.items())
        for what in frozen
        if what not in current.get(path, [])
    ]
    return failures, current


def grown(current: dict[str, list[str]], baseline: dict[str, list[str]]) -> list[str]:
    """The findings a rewrite of the baseline would add to it."""
    return [
        f'{path}: {what}'
        for path, found in current.items()
        for what in found
        if what not in baseline.get(path, [])
    ]


def read_revisions() -> dict[str, str]:
    """Path from the repository root -> source, a file not yet added included."""
    paths = [
        *_BACKEND.glob('migrations/versions/*.py'),
        *_BACKEND.glob('app/modules/*/migrations/versions/*.py'),
    ]
    return {
        f'backend/{path.relative_to(_BACKEND).as_posix()}': path.read_text('utf-8')
        for path in paths
    }


def read_baseline() -> dict[str, list[str]]:
    if not BASELINE.exists():
        return {}
    return json.loads(BASELINE.read_text(encoding='utf-8'))['revisions']


def write_baseline(current: dict[str, list[str]]) -> None:
    body = {
        'about': (
            'Revisions older than the check that hold a large table up, and how. '
            'Written only by `python3 backend/scripts/check_blocking_migrations.py '
            '--write-baseline`, which removes entries and adds none.'
        ),
        'revisions': current,
    }
    BASELINE.write_text(json.dumps(body, indent=1) + '\n', encoding='utf-8')


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--write-baseline', action='store_true')
    args = parser.parse_args(argv)

    revisions = read_revisions()
    if not revisions:
        print('check_blocking_migrations: no revisions found', file=sys.stderr)
        return 2
    baseline = read_baseline()
    failures, current = check(revisions, baseline)
    if args.write_baseline:
        if BASELINE.exists() and (added := grown(current, baseline)):
            print('The baseline only shrinks; not recorded:', *added, sep='\n  ')
            return 1
        write_baseline(current)
        print(f'blocking migrations baseline written: {len(current)} revisions')
        return 0
    for failure in failures:
        print(f'FAIL: {failure}', file=sys.stderr)
    if failures:
        print(
            f'The documented forms: {_SECTION}. A table that cannot grow, or a '
            "revision that needs one consistent snapshot, says so in the revision's "
            'docstring: "Blocks writes to <table>: <reason>".',
            file=sys.stderr,
        )
        return 1
    print(f'blocking migrations: {len(revisions)} revisions, {len(current)} frozen')
    return 0


if __name__ == '__main__':
    sys.exit(main())
