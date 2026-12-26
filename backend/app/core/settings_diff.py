"""What changed between two readings of one settings record, for the journal.

Shared by the module-settings path and the modules' own configuration
endpoints, so both name the changed keys and mask the secrets the same way.
"""

from typing import Any, cast

from sqlalchemy import inspect

#: Shown in place of a secret. The crypto module re-exports it.
MASKED_VALUE = '**********'

#: How a stored secret starts. Defined here because the journal must recognise a
#: ciphertext without importing the crypto layer above it; ``crypto_service``
#: reads its prefix from here.
CIPHERTEXT_PREFIX = 'enc:'

#: The "after" side of a replaced secret. Two masks would be equal, and the
#: reading side drops a line whose halves are equal. The interface turns this
#: into words.
ROTATED_VALUE = 'ROTATED_VALUE'


async def journal_config_change(
    db: Any,
    org_id: Any,
    user_id: Any,
    *,
    module: str,
    subject: str,
    keys: set[str],
    before: Any,
    after: Any,
    secret_paths: frozenset[tuple[str, ...]] | set[tuple[str, ...]] | None = None,
    context: dict[str, Any] | None = None,
    currency: str | None = None,
    money_keys: frozenset[str] = frozenset(),
) -> None:
    """Journal one module-owned configuration write, only if something changed.

    `before` and `after` are the same record read on both sides of the write;
    ``after=None`` reads as a deletion. `keys` limits the comparison to what the
    payload could change, so a refreshed timestamp is not a change.

    `secret_paths` names the leaves to mask; None reads them from the module's
    own settings schema.

    `context` says which record the entry is about, by id and by the name it had
    then, and is written whatever changed (AUDIT.md, "A reference is written
    with its name").

    `money_keys` names the leaves that are amounts; `currency` is written only
    when one of them changed.
    """
    from app.core.contracts import AuditAction, AuditTargetType
    from app.core.public_api import core_api
    from app.services.audit_service import audit_value

    before_map = _restricted(before, keys)
    after_map = _restricted(after, keys)
    if secret_paths is None:
        secret_paths = _module_secret_paths(module)
    snapshot = changed_settings_snapshot(before_map, after_map, secret_paths)
    if snapshot is None:
        return
    if currency and money_keys & (snapshot['before'].keys() | snapshot['after'].keys()):
        context = {**(context or {}), 'currency': currency}
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MODULE,
        target_id=org_id,
        snapshot={
            'name': module,
            'subject': subject,
            **cast('dict[str, Any]', audit_value(context or {})),
            **snapshot,
        },
    )


def _restricted(record: Any, keys: set[str]) -> dict[str, Any]:
    if record is None:
        return {}
    return {key: value for key, value in record_settings(record).items() if key in keys}


def _module_secret_paths(module: str) -> frozenset[tuple[str, ...]]:
    """The leaves the module's own settings schema declares secret.

    A module-owned route journals rows, whose columns the schema need not name;
    the ciphertext check in ``_mask_leaf`` covers those.
    """
    from app.core.logging import get_logger
    from app.core.module_registry import module_registry
    from app.core.settings_validator import iter_secret_paths

    instance = module_registry.get(module)
    if instance is None:
        return frozenset()
    try:
        schema = instance.get_settings_schema()
    except Exception:  # noqa: BLE001 — a module's own code; logged with its traceback
        # Masking nothing is the unsafe direction, so it is logged; the
        # ciphertext check in ``_mask_leaf`` still holds.
        get_logger(__name__).exception(
            'Module %s raised in get_settings_schema()', module
        )
        return frozenset()
    if not schema:
        return frozenset()
    return frozenset(iter_secret_paths(schema))


def _mask_leaf(
    value: Any,
    path: tuple[str, ...],
    secret_paths: frozenset[tuple[str, ...]] | set[tuple[str, ...]],
) -> Any:
    """The value, or the mask when it is secret.

    Secret means declared so by the schema, or already stored as ciphertext: a
    column no schema describes would otherwise reach a journal that roles
    outside that configuration can read.
    """
    if not isinstance(value, str) or not value:
        return value
    if path in secret_paths or value.startswith(CIPHERTEXT_PREFIX):
        return MASKED_VALUE
    return value


def _masked_pair(
    before: Any,
    after: Any,
    path: tuple[str, ...],
    secret_paths: frozenset[tuple[str, ...]] | set[tuple[str, ...]],
) -> tuple[Any, Any]:
    """Both readings of one leaf, masked together.

    Only the pair still knows that two masked values differed.
    """
    if isinstance(before, dict) or isinstance(after, dict):
        before_fields = before if isinstance(before, dict) else None
        after_fields = after if isinstance(after, dict) else None
        keys = sorted(set(before_fields or {}) | set(after_fields or {}))
        pairs = {
            key: _masked_pair(
                (before_fields or {}).get(key),
                (after_fields or {}).get(key),
                path + (key,),
                secret_paths,
            )
            for key in keys
        }
        return (
            {key: pairs[key][0] for key in before_fields}
            if before_fields is not None
            else before,
            {key: pairs[key][1] for key in after_fields}
            if after_fields is not None
            else after,
        )

    masked_before = _mask_leaf(before, path, secret_paths)
    masked_after = _mask_leaf(after, path, secret_paths)
    if before != after and masked_before == masked_after == MASKED_VALUE:
        masked_after = ROTATED_VALUE
    return masked_before, masked_after


def record_settings(record: Any) -> dict[str, Any]:
    """A row or a mapping as a plain settings dict, rendered by ``audit_walk``.

    A number (``Decimal`` or ``float``, at any depth) stays a number: as digits,
    the ``8.00`` a column holds and the ``8`` a form posts would read as a
    change.
    """
    from app.services.audit_service import audit_walk

    if isinstance(record, dict):
        items: list[tuple[str, Any]] = list(record.items())
    else:
        items = [
            (column.key, getattr(record, column.key))
            for column in inspect(record).mapper.column_attrs
        ]
    return {key: audit_walk(value) for key, value in items}


def changed_settings_snapshot(
    before: dict[str, Any],
    after: dict[str, Any],
    secret_paths: frozenset[tuple[str, ...]] | set[tuple[str, ...]] = frozenset(),
) -> dict[str, dict[str, Any]] | None:
    """Before/after for the top-level keys that changed, secrets masked, or
    ``None`` when none did.

    Raw values are compared, by ``audit_key`` like every other journal entry: a
    number as a number, a mapping whatever its key order. A replaced secret shows
    as the mask and ``ROTATED_VALUE``, not as two equal masks.
    """
    from app.services.audit_service import audit_key, audit_value

    changed = [
        key
        for key in sorted(set(before) | set(after))
        if audit_key(before.get(key)) != audit_key(after.get(key))
    ]
    if not changed:
        return None
    pairs = {
        key: _masked_pair(before.get(key), after.get(key), (key,), secret_paths)
        for key in changed
    }
    return {
        'before': {key: audit_value(pair[0]) for key, pair in pairs.items()},
        'after': {key: audit_value(pair[1]) for key, pair in pairs.items()},
    }
