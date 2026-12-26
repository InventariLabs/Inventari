"""Raw-ValueError-sentence scan shared by the rejection gate and its ledger
generator, so the two cannot drift.

The gate (``tests/unit/test_service_rejection_messages_i18n.py``) refuses a
plain ``ValueError`` sentence in any non-test module unless it is in the ledger
(``value_error_sentences_baseline.txt``). The ledger is debt, not permission.
"""

from __future__ import annotations

import ast
from pathlib import Path
from typing import NamedTuple

from ._constants import _is_test_file, _rel_parts

#: The ledger file, in ``CORE_DIR`` so the baseline ratchet counts it.
REJECTION_LEDGER_FILE = (
    Path(__file__).resolve().parents[1] / 'value_error_sentences_baseline.txt'
)

#: Ledger of service-denial and HTTP exceptions that carry a sentence instead of
#: a key. Same format, ratchet and debt-not-permission contract.
REFUSAL_LEDGER_FILE = (
    Path(__file__).resolve().parents[1] / 'refusal_sentences_baseline.txt'
)

#: A raise is a refusal when its class is, or descends through ``app/``'s own
#: class definitions from, one of these. Plain ``ValueError`` itself has its own
#: rule and ledger above; only its subclasses count here.
REFUSAL_ROOTS: frozenset[str] = frozenset(
    {'ValueError', 'HTTPException', 'AppException', 'PermissionError'}
)

#: Classes excluded by name, with their subclasses, each with the reason.
REFUSAL_EXCLUDED: dict[str, str] = {
    'ServiceRejectionError': (
        'carries a translation key by contract; the key is the message, and'
        ' the handler resolves it per reader'
    ),
    'UndecryptableSecretError': (
        'its message tells an operator which key or salt rotated and is written'
        ' for the log and the secrets CLI; the class is not reader-facing at'
        ' runtime (``reader_facing = False``), so an uncaught one is answered'
        ' with the generic translated sentence'
    ),
    'ModuleSecretBindingError': (
        'names the module that asked for a secret it does not own and is written'
        ' for the log and the secrets CLI; the class is not reader-facing at'
        ' runtime (``reader_facing = False``)'
    ),
    'OperatorError': (
        'its message is written for whoever runs a command or starts the'
        ' process (boot, ``manage.py``, manifest and seed-profile validation);'
        ' no request reaches it and the class is not reader-facing at runtime'
        ' (``reader_facing = False``)'
    ),
    'LlmContractError': (
        'its message quotes what a model sent and is written for the log; the'
        ' class is not reader-facing at runtime (``reader_facing = False``),'
        ' so an uncaught one is answered with the generic translated sentence'
    ),
}


def refusal_class_names(trees: list[tuple[str, ast.AST]]) -> frozenset[str]:
    """Names of every class a raise can use to refuse a reader: those reaching
    :data:`REFUSAL_ROOTS` minus :data:`REFUSAL_EXCLUDED`. Matched by bare name.
    """
    bases: dict[str, set[str]] = {}
    for _, tree in trees:
        for node in ast.walk(tree):
            if isinstance(node, ast.ClassDef):
                names = bases.setdefault(node.name, set())
                for base in node.bases:
                    target = base.value if isinstance(base, ast.Subscript) else base
                    if isinstance(target, ast.Name):
                        names.add(target.id)
                    elif isinstance(target, ast.Attribute):
                        names.add(target.attr)

    def reaches(name: str, goals: frozenset[str], seen: frozenset[str]) -> bool:
        if name in goals:
            return True
        if name in seen:
            return False
        return any(reaches(b, goals, seen | {name}) for b in bases.get(name, ()))

    excluded = frozenset(REFUSAL_EXCLUDED)
    found = {
        name
        for name in bases
        if name != 'ValueError'
        and reaches(name, REFUSAL_ROOTS, frozenset())
        and not reaches(name, excluded, frozenset())
    }
    return frozenset(found | (REFUSAL_ROOTS - {'ValueError'}))


#: Reachability groups; the first whose prefix matches the path wins. Split by
#: reachable mechanism: a sentence in ``app/core/contracts`` reaches a client
#: through the 422 envelope, so "core" alone is not a group.
REJECTION_GROUPS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        'client-400',
        (
            'raised inside request handling; the global 400 handler maps it to'
            ' a client toast. Pending keyed migration (ServiceRejectionError),'
            ' the way maker/production_service was migrated'
        ),
        ('app/modules/', 'app/services/', 'app/api/'),
    ),
    (
        'client-422',
        (
            'Pydantic validator refusals: they reach the client through the'
            ' 422 RequestValidationError envelope, which is a different path'
            ' than the 400 envelope this gate guards — raw English here is'
            ' real, tracked debt of the 422 class'
        ),
        ('app/schemas/', 'app/models/', 'app/core/contracts/'),
    ),
    (
        'client-guards',
        (
            'core guards that fire during requests (imports, uploads, SSRF'
            ' checks, settings saves): they can reach the 400 envelope the'
            ' same way group one does, and head for the same keyed migration'
        ),
        (
            'app/core/ssrf_guard.py',
            'app/core/file_import.py',
            'app/core/import_sheet.py',
            'app/core/upload_validation.py',
            'app/core/product_profiles.py',
            'app/core/product_template_metadata.py',
            'app/core/db_utils.py',
            'app/core/file_storage/',
            'app/core/settings_validator.py',
            'app/core/scoped_session.py',
            'app/core/token_blacklist.py',
            'app/core/llm/',
            'app/core/public_api/',
        ),
    ),
    (
        'internal-invariant',
        (
            "a guard on a caller's mistake or on a model's malformed answer:"
            ' no request supplies the value, so no reader is meant to see the'
            ' sentence. Kept as a plain ``ValueError`` on purpose — the 400'
            ' handler logs a plain one with its traceback, which is what a'
            ' defect wearing a 400 should leave. Assigned per entry, never by'
            ' path'
        ),
        (),
    ),
)


#: First line of the generated block. Above it is hand-written prose; from here
#: down the generator replaces everything.
COUNTS_BEGIN = '# BEGIN COUNTS (generated — do not edit by hand)'
COUNTS_END = '# END COUNTS (generated)'


def escape_literal(text: str) -> str:
    """Make a literal one ledger line: backslash first, then the newlines."""
    return text.replace('\\', '\\\\').replace('\n', '\\n').replace('\r', '\\r')


def unescape_literal(text: str) -> str:
    inverse: list[str] = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == '\\' and i + 1 < len(text):
            nxt = text[i + 1]
            if nxt == 'n':
                inverse.append('\n')
                i += 2
                continue
            if nxt == 'r':
                inverse.append('\r')
                i += 2
                continue
            if nxt == '\\':
                inverse.append('\\')
                i += 2
                continue
        inverse.append(ch)
        i += 1
    return ''.join(inverse)


def is_key_or_code(literal: str) -> bool:
    """True for i18n keys (snake_case) and machine codes (ALL_CAPS); any other
    literal is a sentence.
    """
    if not literal:
        return True
    if not any(c.isalnum() for c in literal):
        return True  # join separators (", ") and the like — not messages
    if literal.lower() != literal and literal.upper() != literal:
        return False  # mixed case — a sentence fragment
    return all(c.isalnum() or c == '_' for c in literal)


def is_plain_value_error(exc: ast.expr) -> bool:
    """True when the raised exception is literally ``ValueError``, which the
    global 400 handler maps; subclasses are out of this rule's scope.
    """
    target = exc.func if isinstance(exc, ast.Call) else exc
    return isinstance(target, ast.Name) and target.id == 'ValueError'


def sentence_constants(exc: ast.expr) -> list[str]:
    """Sentence-shaped string literals inside one ``raise`` expression, f-string
    parts included.
    """
    return [
        child.value
        for child in ast.walk(exc)
        if isinstance(child, ast.Constant)
        and isinstance(child.value, str)
        and not is_key_or_code(child.value)
    ]


def _app_trees(app_root: Path) -> list[tuple[str, ast.AST]]:
    """Parse every non-test ``app/`` module once, as (repo-relative, tree)."""
    pairs: list[tuple[str, ast.AST]] = []
    for py_file in sorted(app_root.rglob('*.py')):
        if _is_test_file(py_file, app_root) or '__pycache__' in _rel_parts(
            py_file, app_root
        ):
            continue
        try:
            tree = ast.parse(py_file.read_text(encoding='utf-8'))
        except (SyntaxError, UnicodeDecodeError):
            continue
        rel = py_file.relative_to(app_root.parent).as_posix()
        pairs.append((rel, tree))
    return pairs


def raw_value_error_sentence_entries(app_root: Path) -> set[str]:
    """Every ``relpath::literal`` the gate's rule flags in *app_root*.

    Literals are raw (real newlines); the ledger escapes them only at write time.
    """
    entries: set[str] = set()
    for rel, tree in _app_trees(app_root):
        for node in ast.walk(tree):
            if not isinstance(node, ast.Raise) or node.exc is None:
                continue
            if not is_plain_value_error(node.exc):
                continue
            for literal in sentence_constants(node.exc):
                entries.add(f'{rel}::{literal}')
    return entries


def _raised_name(exc: ast.expr) -> str | None:
    target = exc.func if isinstance(exc, ast.Call) else exc
    if isinstance(target, ast.Name):
        return target.id
    if isinstance(target, ast.Attribute):
        return target.attr
    return None


def raw_refusal_sentence_entries(app_root: Path) -> set[str]:
    """Every ``relpath::literal`` a refusal exception carries as a sentence, e.g.
    ``PeriodClosedError('...')`` or ``HTTPException(detail='...')``.
    """
    entries: set[str] = set()
    trees = _app_trees(app_root)
    refusal_names = refusal_class_names(trees)
    for rel, tree in trees:
        for node in ast.walk(tree):
            if not isinstance(node, ast.Raise) or node.exc is None:
                continue
            if _raised_name(node.exc) not in refusal_names:
                continue
            exc = node.exc
            if isinstance(exc, ast.Call):
                # ``headers=`` carries protocol tokens (Bearer, WWW-Authenticate),
                # not a message.
                exc = ast.Call(
                    func=exc.func,
                    args=exc.args,
                    keywords=[k for k in exc.keywords if k.arg != 'headers'],
                )
            for literal in sentence_constants(exc):
                entries.add(f'{rel}::{literal}')
    return entries


def keyed_dynamic_value_error_entries(app_root: Path) -> set[str]:
    """``relpath::keyed:<what>`` for raises the catalogue already translates.

    ``raise ValueError(get_error_message('key', lang))`` (and ``*.translated``)
    is invisible to the raw-sentence scan, so the ledger's count is a floor. The
    entry names the key if literal, else the helper. Not debt: never ledgered.

    Known limit: a sentence built around a keyed call
    (``get_error_message('k', lang) + ' extra'``) is seen by neither scan.
    """
    entries: set[str] = set()
    for rel, tree in _app_trees(app_root):
        for node in ast.walk(tree):
            if not isinstance(node, ast.Raise) or node.exc is None:
                continue
            if not (isinstance(node.exc, ast.Call) and is_plain_value_error(node.exc)):
                continue
            if not node.exc.args:
                continue
            first = node.exc.args[0]
            if not isinstance(first, ast.Call):
                continue
            func = first.func
            is_get_error = isinstance(func, ast.Name) and (func.id in _KEYED_CALL_NAMES)
            is_translated = isinstance(func, ast.Attribute) and (
                func.attr in _KEYED_CALL_NAMES
            )
            if not (is_get_error or is_translated):
                continue
            if isinstance(func, ast.Name):
                helper = func.id
            elif isinstance(func, ast.Attribute):
                helper = func.attr
            else:
                continue
            key = ''
            if first.args and isinstance(first.args[0], ast.Constant):
                value = first.args[0].value
                if isinstance(value, str):
                    key = value
            entries.add(f'{rel}::keyed:{key or helper}')
    return entries


def rejection_group(rel_path: str) -> str:
    """The reachability group a ledger entry's file belongs to."""
    for name, _reason, prefixes in REJECTION_GROUPS:
        if any(rel_path.startswith(prefix) for prefix in prefixes):
            return name
    return 'unclassified'


#: Per-entry overrides of the path rule, keyed by the full ``relpath::literal``
#: so one cannot re-file a file's other sentences. E.g. a Pydantic validator in
#: ``app/api/`` refuses through the 422 envelope, not the 400 handler.
REJECTION_GROUP_OVERRIDES: dict[str, str] = {
    'app/api/organizations.py::Provide exactly one of role or role_id': 'client-422',
    'app/api/stock_lots.py::reason must not be blank': 'client-422',
    # Not a validator: the Numeric bind guard fires on ORM writes that skip the
    # schemas (bulk import), so the 400 handler answers it.
    'app/models/item.py::expected a finite number, got ': 'client-guards',
    # Pydantic validators in module schemas refuse through the 422 envelope.
    **{
        f'{path}::{literal}': 'client-422'
        for path, literals in {
            'app/modules/equipment/_schemas_equipment.py': (
                'name must not contain null bytes',
            ),
            'app/modules/purchase_orders/schemas.py': (
                'Provide product_template_id or name',
            ),
            'app/modules/recipes/_schemas_admin.py': (
                '. Use #RGB or #RRGGBB format.',
                'Invalid hex color ',
            ),
            'app/modules/recipes/_schemas_picking.py': (
                'servings must be <= ',
                'servings must be >= 1',
            ),
            'app/modules/recipes/_schemas_recipe.py': (
                'Unknown allergen keys: ',
                'image_source_url must be an http(s) URL',
                'image_url must be a valid URL or relative path',
                'name must not contain null bytes',
                'source_url must be an http(s) URL',
            ),
            'app/modules/warehouse/_schemas_profile.py': (
                'tax_handling must be NONE, SIMPLE_RATE, or PER_LINE_RATE',
                'type_labels keys must be IN, OUT, INT, INTERNAL_IN,'
                ' INTERNAL_OUT, ADJUSTMENT, CORRECTION, or SCRAP; got ',
            ),
            'app/modules/warehouse/putaway_schemas.py': (
                'At least one of product_template_id, category_id, context_tag,'
                ' storage_type_code must be set.',
                'Provide location_ids (ordered) or target_location_id.',
                'location_ids must not repeat a location.',
            ),
            'app/modules/warehouse/schemas.py': (
                'Correction reason is required',
                'Invalid type. Allowed: ',
                'Provide item_id, product_template_id, or at least a name',
                'Return reason is required',
                'Use POST /warehouse/corrections to create correction documents',
                'must not contain null bytes',
                'notes must not contain null bytes',
            ),
            'app/modules/webhooks/schemas.py': (
                '. Valid values: ',
                'Unknown event type(s): ',
            ),
        }.items()
        for literal in literals
    },
    # Guards on a caller's mistake or a model's malformed answer; no request
    # supplies the value (see the ``internal-invariant`` group).
    **{
        f'{path}::{literal}': 'internal-invariant'
        for path, literals in {
            # The module registry is declared in code; a cycle is a manifest bug.
            'app/api/modules.py': ('Circular dependency detected: ',),
            # The organization id comes from the signed-in user, never typed.
            'app/services/analytics/_common.py': (
                ' has no currency configured',
                'Organization ',
            ),
            'app/services/module_service.py': (' not found', 'Organization '),
            # Caller-supplied constants, checked as programming errors.
            'app/services/crypto_service.py': ('module name must not contain a colon',),
            # The module name is a constant in the router ('nutrition'); the
            # router answers any ValueError with the generic model-failure text.
            'app/modules/vision/service.py': (
                'No label fields are registered by module "',
            ),
        }.items()
        for literal in literals
    },
}


def rejection_group_for_entry(entry: str) -> str:
    """The group of a ledger entry: the override first, then the path rule."""
    overridden = REJECTION_GROUP_OVERRIDES.get(entry)
    if overridden is not None:
        return overridden
    return rejection_group(entry.split('::', 1)[0])


def counts_by_group(entries: set[str]) -> dict[str, int]:
    counts: dict[str, int] = {name: 0 for name, _r, _p in REJECTION_GROUPS}
    counts['unclassified'] = 0
    for entry in entries:
        counts[rejection_group_for_entry(entry)] += 1
    return counts


def ledger_entries(ledger_file: Path) -> set[str]:
    """The ``relpath::literal`` pairs a ledger permits, literals unescaped.

    Only the newline is stripped: f-string fragments often begin or end with a
    space (``' not found'``). Comment lines are not entries.
    """
    if not ledger_file.exists():
        return set()
    entries: set[str] = set()
    for line in ledger_file.read_text(encoding='utf-8').splitlines():
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        rel, sep, escaped = line.partition('::')
        if not sep:
            raise AssertionError(f'ledger line without "::" separator: {line!r}')
        entries.add(f'{rel}::{unescape_literal(escaped)}')
    return entries


#: Groups a client can read through: a new sentence in one is refused by the
#: generator, not ledgered. Existing entries stay.
CLIENT_FACING_GROUPS: frozenset[str] = frozenset(
    {'client-400', 'client-422', 'client-guards'}
)

#: Calls whose return value is already a catalogue message, counted separately
#: because the raw scan cannot see them.
_KEYED_CALL_NAMES = ('get_error_message', 'get_plural_error_message', 'translated')


class LedgerRewrite(NamedTuple):
    """What one regeneration did, in the terms a reader needs to check it."""

    counts: dict[str, int]
    added: list[str]
    removed: list[str]
    #: New sentences the regeneration refused. When non-empty the ledger on disk
    #: is unchanged and the caller must fail the build: those sites raise
    #: ``ServiceRejectionError('<key>')`` instead.
    refused: list[str]


def write_refusal_ledger(app_root: Path, ledger_file: Path) -> LedgerRewrite:
    """Regenerate the refusal ledger; a new sentence is refused, not ledgered
    (except into an empty ledger). There are no reachability groups: every
    refusal is raised to be read.
    """
    entries = raw_refusal_sentence_entries(app_root)
    previous = ledger_entries(ledger_file)
    # An empty ledger is the first generation: it takes the debt as it stands.
    refused = sorted(entries - previous) if previous else []
    counts = {'refusals': len(entries)}
    if refused:
        return LedgerRewrite(counts=counts, added=[], removed=[], refused=refused)

    prose: list[str] = []
    if ledger_file.exists():
        for line in ledger_file.read_text(encoding='utf-8').splitlines():
            if line == COUNTS_BEGIN or not line.startswith('#'):
                break
            prose.append(line)
    lines = [*prose, COUNTS_BEGIN, f'# Refusals: {len(entries)}.', COUNTS_END]
    lines.extend(
        sorted(
            f'{rel}::{escape_literal(literal)}'
            for rel, _, literal in (e.partition('::') for e in entries)
        )
    )
    ledger_file.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return LedgerRewrite(
        counts=counts,
        added=sorted(entries - previous),
        removed=sorted(previous - entries),
        refused=[],
    )


def write_rejection_ledger(app_root: Path, ledger_file: Path) -> LedgerRewrite:
    """Regenerate the ledger's entries; the prose above the counts marker stays.

    From the marker on, everything is rewritten: the counts line, then one entry
    per line. The result says which entries were added and removed.
    """
    entries = raw_value_error_sentence_entries(app_root)
    previous = ledger_entries(ledger_file)
    counts = counts_by_group(entries)
    counts['keyed-dynamic'] = len(keyed_dynamic_value_error_entries(app_root))

    # A new client-facing sentence may not enter the ledger, or regenerating
    # would be the door debt walks in through.

    refused = sorted(
        entry
        for entry in entries - previous
        if rejection_group_for_entry(entry) in CLIENT_FACING_GROUPS
    )
    if refused:
        return LedgerRewrite(counts=counts, added=[], removed=[], refused=refused)

    prose: list[str] = []
    if ledger_file.exists():
        for line in ledger_file.read_text(encoding='utf-8').splitlines():
            if line == COUNTS_BEGIN or not line.startswith('#'):
                break
            prose.append(line)

    lines = list(prose)
    lines.append(COUNTS_BEGIN)
    lines.append(
        '# Counts by reachability group: '
        + ', '.join(f'{name} {count}' for name, count in counts.items())
        + '.'
    )
    lines.append(COUNTS_END)

    def _split(entry: str) -> tuple[str, str]:
        rel, _, literal = entry.partition('::')
        return rel, literal

    lines.extend(
        sorted(
            f'{rel}::{escape_literal(literal)}' for rel, literal in map(_split, entries)
        )
    )
    ledger_file.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return LedgerRewrite(
        counts=counts,
        added=sorted(entries - previous),
        removed=sorted(previous - entries),
        refused=[],
    )
