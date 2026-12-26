from __future__ import annotations

from datetime import date
from pathlib import Path

from ._constants import (
    AUDIT_COVERAGE_ALLOWLIST_FILE,
    AUDIT_COVERAGE_BASELINE_FILE,
    BARE_EMIT_BASELINE_FILE,
    CORE_API_MODEL_LEAK_BASELINE_FILE,
    COREAPI_SIGNATURE_LEGALITY_BASELINE_FILE,
    COREAPI_WRITE_USER_CONTEXT_BASELINE_FILE,
    ESCAPE_HATCH_ORG_FILTER_BASELINE_FILE,
    ESCAPE_HATCH_QUERY_SCOPE_BASELINE_FILE,
    GET_DB_BASELINE_FILE,
    MANIFEST_PERMISSION_DEFERRALS_FILE,
    MIXED_STATUS_ASSERT_BASELINE_FILE,
    MODULE_IMPORT_SURFACE_BASELINE_FILE,
    MODULE_MIGRATIONS_BASELINE_FILE,
    PUBLIC_API_MISSING_ORG_BASELINE_FILE,
    RAW_HTTP_EXCEPTION_BASELINE_FILE,
    REQUEST_SCOPE_BASELINE_FILE,
    SERVICES_PUBLIC_API_IMPORT_BASELINE_FILE,
    SYNC_ASYNC_TWIN_BASELINE_FILE,
    TEST_SKIP_BASELINE_FILE,
    TOCTOU_RISK_BASELINE_FILE,
    TRANSACTION_OWNER_ALLOWLIST_FILE,
    TRANSACTION_OWNERSHIP_BASELINE_FILE,
    TRANSACTION_ROLLBACK_BASELINE_FILE,
    UNREAD_ORG_PARAMETER_BASELINE_FILE,
)


def _load_baseline(baseline_file: Path | None) -> set[str]:
    if baseline_file is None or not baseline_file.exists():
        return set()

    lines = baseline_file.read_text(encoding='utf-8').splitlines()
    return {
        line.strip()
        for line in lines
        if line.strip() and not line.strip().startswith('#')
    }


def _write_baseline(
    baseline_file: Path,
    keys: set[str],
    key_format: str = 'relative/path.py::import.path',
) -> None:
    """Write a key list whose header states the key format, which differs per
    baseline.
    """
    content = [
        '# Architecture lint baseline',
        f'# Format: {key_format}',
    ]
    content.extend(sorted(keys))
    baseline_file.write_text('\n'.join(content) + '\n', encoding='utf-8')


def _load_bare_emit_baseline() -> set[str]:
    """Emit call sites grandfathered when the ratchet went in; the number only
    goes down.
    """
    return _load_baseline(BARE_EMIT_BASELINE_FILE)


def _load_mixed_status_assert_baseline() -> set[str]:
    """Assertions taking a 2xx and a 4xx at once, keyed ``path::test_name``.

    Meant to stay empty: an entry keeps an assertion that cannot fail.
    """
    return _load_baseline(MIXED_STATUS_ASSERT_BASELINE_FILE)


def _load_request_scope_baseline() -> set[str]:
    """Endpoints that are global by design: superuser views spanning tenants,
    everything before a session exists, public pages reached by a signed token.
    Not deferred fixes; the list should stay short.
    """
    return _load_baseline(REQUEST_SCOPE_BASELINE_FILE)


def _load_raw_http_exception_baseline() -> set[str]:
    """Raw ``raise HTTPException`` sites accepted until conversion to a typed
    ``AppException``, keyed ``path::qualname@N`` (the Nth in that function).
    """
    return _load_baseline(RAW_HTTP_EXCEPTION_BASELINE_FILE)


def _load_get_db_baseline() -> set[str]:
    return _load_baseline(GET_DB_BASELINE_FILE)


def _load_module_migrations_baseline() -> set[str]:
    """Load the set of module names whose migration gaps are grandfathered."""
    return _load_baseline(MODULE_MIGRATIONS_BASELINE_FILE)


def _load_sync_async_twin_baseline() -> set[str]:
    return _load_baseline(SYNC_ASYNC_TWIN_BASELINE_FILE)


def _load_toctou_risk_baseline(
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Select-then-mutate sites accepted for now, each with a dated premise.

    A premise can be false (e.g. a lock that serialises nothing), so it has to be
    re-checked, not merely recorded.
    """
    return _load_owned_entries(
        TOCTOU_RISK_BASELINE_FILE,
        noun='TOCTOU baseline entry',
        today=today,
    )


def _parse_surface_block_header(
    raw: str, rel: str, lineno: int, today: date
) -> tuple[str | None, list[str]]:
    """Validate one ``<module> | owner= | expires= | reason`` line.

    Returns the module name and any findings. ``None`` voids the block. A block
    past its date warns and holds.
    """
    parts = [part.strip() for part in raw.split('|')]
    if len(parts) < 4 or not parts[3]:
        return None, [
            f'::error file=app/core/{rel},line={lineno},title=Architecture: '
            f'malformed module surface entry::'
            f'Expected "<module> | owner=<who> | expires=<YYYY-MM-DD> | '
            f'<reason>", got: {raw}'
        ]
    module, owner, expires = parts[0], parts[1], parts[2]
    if not owner.startswith('owner=') or len(owner) <= len('owner='):
        return None, [
            f'::error file=app/core/{rel},line={lineno},title=Architecture: '
            f'module surface entry without owner::'
            f"Entry '{module}' names nobody. Add owner=<who>."
        ]
    if not expires.startswith('expires='):
        return None, [
            f'::error file=app/core/{rel},line={lineno},title=Architecture: '
            f'module surface entry without expiry::'
            f"Entry '{module}' never expires. Add expires=<YYYY-MM-DD>."
        ]
    try:
        deadline = date.fromisoformat(expires[len('expires=') :])
    except ValueError:
        return None, [
            f'::error file=app/core/{rel},line={lineno},title=Architecture: '
            f'module surface entry with unreadable expiry::'
            f"Entry '{module}' has expires='{expires[len('expires=') :]}'; "
            f'expected YYYY-MM-DD.'
        ]
    if deadline < today:
        return module, [
            _expired(
                f'app/core/{rel}',
                lineno,
                'module surface entry',
                module,
                deadline,
                owner[len('owner=') :],
            )
        ]
    return module, []


def _load_module_import_surface_baseline(
    today: date | None = None,
) -> tuple[dict[str, set[str]], list[str]]:
    """App paths each shipped module still imports, per module, with a reason.

    Format, one block per module::

        <module> | owner=<who> | expires=<YYYY-MM-DD> | <reason>
          <app path>
          <app path>

    The decision is one per module, and every path is listed so a new import
    shows in this file's diff too. Owner and date are mandatory; a passed date
    warns (:func:`_expired`).
    """
    if not MODULE_IMPORT_SURFACE_BASELINE_FILE.exists():
        return {}, []

    today = today or date.today()
    rel = MODULE_IMPORT_SURFACE_BASELINE_FILE.name
    modules: dict[str, set[str]] = {}
    errors: list[str] = []
    current: str | None = None
    #: A header that failed voids its block: one error, not one per path under it.
    voided = False

    for lineno, raw in enumerate(
        MODULE_IMPORT_SURFACE_BASELINE_FILE.read_text(encoding='utf-8').splitlines(),
        start=1,
    ):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if raw[:1].isspace():
            # A continuation line: one core path under the module above it.
            if voided:
                continue
            if current is None:
                errors.append(
                    f'::error file=app/core/{rel},line={lineno},title=Architecture: '
                    f'module surface entry without a module::'
                    f"'{line}' sits under no module line. Put it after a "
                    f'`<module> | owner=... | expires=... | <reason>` line.'
                )
                continue
            modules[current].add(line)
            continue

        module, header_errors = _parse_surface_block_header(raw, rel, lineno, today)
        errors.extend(header_errors)
        current = module
        voided = module is None
        if module is not None:
            modules.setdefault(module, set())

    return modules, errors


def _load_audit_coverage_baseline(
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Write paths that reach no journal entry, from both of their lists.

    By-design ones (login runs before a session; a working note is its author's)
    sit in ``audit_coverage_allowlist.txt``, dateless; debt sits in
    ``audit_coverage_baseline.txt`` with an owner and a date.
    """
    by_design, design_findings = _load_audit_coverage_allowlist()
    debt, debt_findings = _load_audit_coverage_debt(today)
    return by_design | debt, design_findings + debt_findings


def _load_audit_coverage_debt(
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Write paths that should journal and do not yet: owned, dated debt."""
    return _load_owned_entries(
        AUDIT_COVERAGE_BASELINE_FILE,
        noun='audit coverage baseline entry',
        today=today,
    )


def _load_audit_coverage_allowlist() -> tuple[set[str], list[str]]:
    """Write paths that do not journal by design.

    Format, one entry per line::

        <key> | <reason>

    The reason is mandatory. No owner or date: a date marks debt, so a dated line
    is refused and belongs in ``audit_coverage_baseline.txt``.
    """
    path = AUDIT_COVERAGE_ALLOWLIST_FILE
    if not path.exists():
        return set(), []

    noun = 'audit coverage allowlist entry'
    keys: set[str] = set()
    errors: list[str] = []
    rel = path.name
    for lineno, raw in enumerate(
        path.read_text(encoding='utf-8').splitlines(), start=1
    ):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        key, _, reason = (part.strip() for part in line.partition('|'))
        if not reason:
            errors.append(
                f'::error file=app/core/{rel},line={lineno},title=Architecture: malformed {noun}::'
                f'Expected "<key> | <reason>", got: {line}'
            )
            continue
        if any(field.strip().startswith('expires=') for field in reason.split('|')[:2]):
            errors.append(
                f'::error file=app/core/{rel},line={lineno},title=Architecture: dated {noun}::'
                f"Entry '{key}' carries a date. An exception by design has none; "
                f'one that waits for a fix is debt — move it to '
                f'app/core/{AUDIT_COVERAGE_BASELINE_FILE.name}.'
            )
            continue
        keys.add(key)
    return keys, errors


def _load_transaction_ownership_baseline() -> set[str]:
    """Mid-stack commit sites accepted until converted, ``path::qualname@N`` (the
    Nth commit in that function). Each still owes its commit to its caller.
    """
    return _load_baseline(TRANSACTION_OWNERSHIP_BASELINE_FILE)


def _load_services_public_api_import_baseline() -> set[str]:
    """Service places that still import the core_api facade, keyed
    ``path::Class::function``. Nothing is ever added: each leaves as it is rewired
    to import the service it calls.
    """
    return _load_baseline(SERVICES_PUBLIC_API_IMPORT_BASELINE_FILE)


def _load_transaction_rollback_baseline() -> set[str]:
    """Mid-stack rollback sites accepted until converted, keyed like the commit
    baseline.
    """
    return _load_baseline(TRANSACTION_ROLLBACK_BASELINE_FILE)


def _load_transaction_owner_allowlist() -> set[str]:
    """Functions that own their transaction and may commit/rollback freely, keyed
    ``path::qualname``: background jobs, module routers holding their own
    session, seeds, CLI entry points, session wrappers, test helpers. A grant,
    not a baseline.
    """
    return _load_baseline(TRANSACTION_OWNER_ALLOWLIST_FILE)


def _load_core_api_model_leak_baseline() -> set[str]:
    return _load_baseline(CORE_API_MODEL_LEAK_BASELINE_FILE)


def _load_escape_hatch_org_filter_baseline() -> set[str]:
    return _load_baseline(ESCAPE_HATCH_ORG_FILTER_BASELINE_FILE)


def _load_escape_hatch_query_scope_baseline(
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Per-query escape-hatch suppressions, each with an owner and a date.

    An entry names one function, so it cannot cover a query added beside it.
    """
    return _load_owned_entries(
        ESCAPE_HATCH_QUERY_SCOPE_BASELINE_FILE,
        noun='escape-hatch query-scope baseline entry',
        today=today,
    )


def _load_public_api_missing_org_baseline() -> set[str]:
    """Methods grandfathered until their org parameter lands."""
    return _load_baseline(PUBLIC_API_MISSING_ORG_BASELINE_FILE)


def _load_unread_org_parameter_baseline() -> set[str]:
    """Functions allowed to take an organization they do not read."""
    return _load_baseline(UNREAD_ORG_PARAMETER_BASELINE_FILE)


def _load_coreapi_signature_legality_baseline() -> set[str]:
    return _load_baseline(COREAPI_SIGNATURE_LEGALITY_BASELINE_FILE)


def _load_coreapi_write_user_context_baseline() -> set[str]:
    """CoreAPI write methods from before the rule that one takes the user."""
    return _load_baseline(COREAPI_WRITE_USER_CONTEXT_BASELINE_FILE)


def _load_owned_entries(
    path: Path,
    *,
    noun: str,
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Read a debt list where every entry names an owner and a date.

    Format, one entry per line::

        <key> | owner=<who> | expires=<YYYY-MM-DD> | <reason>

    Owner, date and reason are mandatory. A passed date warns and the entry still
    holds (:func:`_expired`). *noun* names the kind of entry in the finding.
    """
    if not path.exists():
        return set(), []

    today = today or date.today()
    keys: set[str] = set()
    errors: list[str] = []
    rel = path.name
    for lineno, raw in enumerate(
        path.read_text(encoding='utf-8').splitlines(), start=1
    ):
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        parts = [part.strip() for part in line.split('|')]
        if len(parts) < 4 or not parts[3]:
            errors.append(
                f'::error file=app/core/{rel},line={lineno},title=Architecture: malformed {noun}::'
                f'Expected "<key> | owner=<who> | expires=<YYYY-MM-DD> | <reason>", got: {line}'
            )
            continue
        key, owner, expires = parts[0], parts[1], parts[2]
        if not owner.startswith('owner=') or len(owner) <= len('owner='):
            errors.append(
                f'::error file=app/core/{rel},line={lineno},title=Architecture: {noun} without owner::'
                f"Entry '{key}' names nobody. Add owner=<who> — an unowned suppression is how this gap got here."
            )
            continue
        if not expires.startswith('expires='):
            errors.append(
                f'::error file=app/core/{rel},line={lineno},title=Architecture: {noun} without expiry::'
                f"Entry '{key}' never expires. Add expires=<YYYY-MM-DD>."
            )
            continue
        try:
            deadline = date.fromisoformat(expires[len('expires=') :])
        except ValueError:
            errors.append(
                f'::error file=app/core/{rel},line={lineno},title=Architecture: {noun} with unreadable expiry::'
                f"Entry '{key}' has expires='{expires[len('expires=') :]}'; expected YYYY-MM-DD."
            )
            continue
        if deadline < today:
            errors.append(
                _expired(
                    f'app/core/{rel}',
                    lineno,
                    noun,
                    key,
                    deadline,
                    owner[len('owner=') :],
                )
            )
        keys.add(key)
    return keys, errors


def _expired(
    where: str, lineno: int, noun: str, key: str, deadline: date, owner: str
) -> str:
    """The ``::warning`` for a dated exception past its date; it keeps holding.

    An error would refuse whoever commits that day, not the entry's owner: in a
    public repository an outside contributor, and every released version would
    turn red for good.
    """
    return (
        f'::warning file={where},line={lineno},title=Architecture: {noun} expired::'
        f"Entry '{key}' expired on {deadline.isoformat()} — {owner} was to "
        f'recheck the premise it rests on. Settle it, or move the date in a '
        f'commit that says what was deferred and why. Nothing is refused.'
    )


def _load_test_skip_baseline(
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Tests that skip because of where they run, each with an owner and a date.

    Only the environment belongs here: a skip on missing data passes when the
    feature is deleted, so it needs an assertion instead.
    """
    return _load_owned_entries(
        TEST_SKIP_BASELINE_FILE,
        noun='test skip entry',
        today=today,
    )


def _load_manifest_permission_deferrals(
    today: date | None = None,
) -> tuple[set[str], list[str]]:
    """Manifest permissions declared but enforced nowhere, deferred on purpose.

    Meant to stay empty.
    """

    return _load_owned_entries(
        MANIFEST_PERMISSION_DEFERRALS_FILE,
        noun='permission deferral',
        today=today,
    )
