"""The organization journal: one immutable row per state-changing act.

- ``audit_log`` (here): what was done to the organization's records, by whom,
  when, with what values. The screen reads it, so a row names its actor and
  carries a snapshot the Detail column can show: ``before``/``after`` for
  changes, flat fields for creates, ``reason`` where one was asked for.
- ``item_history`` (``services/items/history.py``): the item's own movement
  ledger, finer-grained (document links, lot breakdowns, same-location no-ops).
  An act on an item normally writes both; history alone is not enough for an act
  the organization would want to reconstruct.

A journalled act also invalidates the organization's analytics query cache,
except for targets in :data:`_ANALYTICS_NEUTRAL_TARGETS` (see also
``core/public_api/queries.py``). Writes that do not journal, such as bulk item
updates, invalidate explicitly.
"""

import uuid
from collections.abc import Callable, Sequence
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any

from sqlalchemy import (
    ColumnElement,
    Row,
    ScalarSelect,
    and_,
    case,
    false,
    func,
    or_,
    select,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.util import identity_key

from app.core.audit_actor import ACTOR_KEY, ACTOR_TYPE_API_KEY, current_actor
from app.core.cache import cache_invalidate_org_queries
from app.core.contracts import AuditAction, AuditTargetType
from app.core.import_run import IMPORT_KEY, current_import
from app.core.keyset import read_page_after
from app.core.logging import get_logger
from app.core.posting_batch import current_batch
from app.core.utils import isoformat_or_none
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.uom import PIECE_CATEGORY

logger = get_logger(__name__)

#: Journal targets whose entries change no cached analytics read-model (stock,
#: catalogue and custody facts), so they do not invalidate it: access changes and
#: deletions of working notes. ``module`` and ``organization`` are not here: a
#: toggle changes what the stats count, the currency what a valuation may sum.
_ANALYTICS_NEUTRAL_TARGETS: frozenset[str] = frozenset(
    target.value
    for target in (
        # An import's own entry is a tally; each record it wrote has its own.
        AuditTargetType.IMPORT,
        # Access — rights, invitations, keys, delivery channels.
        AuditTargetType.ORG_MEMBER,
        AuditTargetType.DATA_EXPORT,
        AuditTargetType.ROLE,
        AuditTargetType.INVITATION,
        AuditTargetType.API_KEY,
        AuditTargetType.WEBHOOK_ENDPOINT,
        # Working notes — the only entries these ever write are deletions.
        AuditTargetType.RECIPE,
        AuditTargetType.MEAL_PLAN,
        AuditTargetType.RECIPE_COLLECTION,
        AuditTargetType.SHOPPING_LIST,
    )
)


def _entry_changes_analytics(target_type: str) -> bool:
    """Whether a journal entry about *target_type* can stale a cached answer.

    Compared by string value: some callers pass a plain ``str``, not the enum.
    """
    return target_type not in _ANALYTICS_NEUTRAL_TARGETS


def _owner_of(db: AsyncSession, item_id: uuid.UUID) -> str | None:
    """The module that owns the item, when one does.

    A module's record is journalled as ``item``, and an edit, move or archiving
    carries nothing else to tell an asset from a product. Read from the session
    only: a posting must not pay a query.
    """
    record = db.sync_session.identity_map.get(identity_key(Item, item_id))
    return record.__dict__.get('module_name') if isinstance(record, Item) else None


async def log_action_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    user_id: uuid.UUID | None,
    action: AuditAction,
    target_type: str,
    target_id: uuid.UUID,
    snapshot: dict[str, Any] | None = None,
    reason: str | None = None,
    meta_data: dict[str, Any] | None = None,
) -> AuditLog:
    """Persist one AuditLog row inside the caller's transaction.

    Does not commit, which keeps ``approve_stage`` + ``confirm_after_approval``
    atomic.

    UPDATE snapshots carry ``before`` and ``after`` dicts of the changed fields;
    SOFT_DELETE snapshots capture the row, with the why in ``reason``.

    An API-key request adds ``meta_data['actor']`` (type, key prefix, key name)
    and a file import ``meta_data['import']``, beside the caller's keys. The
    snapshot goes through :func:`audit_value`, so compare values before calling.
    """
    actor = current_actor()
    if actor is not None:
        meta_data = {**(meta_data or {}), ACTOR_KEY: actor}
    if (run := current_import()) is not None:
        meta_data = {**(meta_data or {}), IMPORT_KEY: {'file': run.filename}}
    if target_type == AuditTargetType.ITEM and snapshot is not None:
        if (owner := _owner_of(db, target_id)) is not None:
            snapshot = {**snapshot, 'module_name': owner}
    entry = AuditLog(
        organization_id=organization_id,
        user_id=user_id,
        action=action.value,
        target_type=target_type,
        target_id=target_id,
        snapshot=audit_value(snapshot),
        reason=reason,
        meta_data=meta_data,
    )
    # A journalled change can stale the cached analytics. Invalidated before the
    # caller commits (a rollback only costs a recomputation); a cache failure
    # does not fail the write.
    batch = current_batch(db)
    if batch is not None:
        # A posting writes its rows together when it ends and stales the caches once.
        entry.id = uuid.uuid4()
        batch.add(entry)
        if _entry_changes_analytics(target_type):
            batch.organizations_changed.add(organization_id)
    else:
        db.add(entry)
        await db.flush()
        if _entry_changes_analytics(target_type):
            await cache_invalidate_org_queries(organization_id)
    logger.info(
        'AuditLog: action=%s target=%s/%s org=%s user=%s reason=%s',
        entry.action,
        entry.target_type,
        entry.target_id,
        entry.organization_id,
        entry.user_id,
        entry.reason,
    )
    return entry


async def log_purge_async(
    db: AsyncSession,
    *,
    organization_id: uuid.UUID,
    user_id: uuid.UUID | None,
    target_type: str,
    target_id: uuid.UUID,
    snapshot: dict[str, Any] | None = None,
    reason: str | None = None,
    meta_data: dict[str, Any] | None = None,
) -> AuditLog:
    """Deprecated: use ``log_action_async`` with ``action=AuditAction.PURGE``."""
    return await log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.PURGE,
        target_type=target_type,
        target_id=target_id,
        snapshot=snapshot,
        reason=reason,
        meta_data=meta_data,
    )


def quantity_unit_of(item: Item) -> dict[str, str]:
    """``quantity_unit`` for an entry that journals *item*'s quantity.

    Read from what is already loaded: a posting must not cost a query. A record
    in pieces whose card weighs a piece also gets ``piece_measure`` and
    ``piece_measure_unit``, so part of a piece can be shown in grams.
    """
    uom = item.__dict__.get('uom')
    if uom is None:
        return {}
    entry = {'quantity_unit': uom.symbol}
    category = uom.__dict__.get('category')
    template = item.__dict__.get('template')
    weight_uom = template.__dict__.get('weight_uom') if template is not None else None
    weight = template.weight_value if template is not None else None
    if (
        category is not None
        and category.name == PIECE_CATEGORY
        and weight_uom is not None
        and weight is not None
        and weight > 0
    ):
        # A new record may still hold the assigned float.
        entry['piece_measure'] = format(Decimal(str(weight)).normalize(), 'f')
        entry['piece_measure_unit'] = weight_uom.symbol
    return entry


def audit_value(value: Any) -> object:
    """Serialise a field value **for the record** (JSONB snapshot).

    UUIDs, dates and enums become strings or values, containers are walked. A
    ``Decimal`` or ``float`` (shortest round-trip digits) becomes its **exact
    digits as a plain-notation string** (docs/subsystems/AUDIT.md). Use
    :func:`audit_key` to decide whether a value moved.
    """
    return _render(value, decimal=lambda d: format(d, 'f'))


def audit_walk(value: Any) -> object:
    """:func:`audit_value` with numbers left as ``Decimal``, for values still to be
    compared before they are written."""
    return _render(value, decimal=lambda d: d)


def audit_key(value: Any) -> object:
    """Normalise a field value **for comparison**, never for the record.

    Numbers compare as numbers (``Decimal('1.000')`` equals ``1``), and an empty
    string equals a missing value, since a form posts its whole state.
    """
    if value is None or value == '':
        return None
    return _render(value, decimal=float)


def _render(value: Any, *, decimal: Callable[[Decimal], object]) -> object:
    """Shared walk. *decimal* decides what a ``Decimal`` becomes."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, Decimal):
        return decimal(value)
    if isinstance(value, float):
        # Read as the Decimal of its shortest digits (`repr`), which is what was
        # typed: a DOUBLE column journals `1234.567`.
        return decimal(Decimal(repr(value)))
    if isinstance(value, Enum):
        return _render(value.value, decimal=decimal)
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(k): _render(v, decimal=decimal) for k, v in value.items()}
    if isinstance(value, list | tuple | set):
        return [_render(v, decimal=decimal) for v in value]
    if isinstance(value, int | float | str):
        return value
    if hasattr(value, 'value'):
        return _render(value.value, decimal=decimal)
    return str(value)


def item_to_snapshot(item: Item) -> dict[str, Any]:
    data = {
        'id': str(item.id),
        'name': item.name,
        'brand': item.brand,
        'barcode': item.barcode,
        'quantity': audit_value(item.quantity) if item.quantity is not None else '0',
        'category_id': str(item.category_id) if item.category_id else None,
        'template_id': str(item.template_id) if item.template_id else None,
        'storage_location_id': str(item.storage_location_id)
        if item.storage_location_id
        else None,
        'organization_id': str(item.organization_id),
        'is_deleted': item.is_deleted,
        'deletion_reason': item.deletion_reason,
        'deleted_at': isoformat_or_none(item.deleted_at),
        'serial_number': item.serial_number,
        'meta_data': item.meta_data,
        'created_at': isoformat_or_none(item.created_at),
    }
    return data


#: How many of the newest product entries are probed for an asset.
_ASSET_PROBE_ENTRIES = 1000


def _of_kind(target_type: str) -> ColumnElement[bool]:
    """The condition for the screen's object-type filter.

    An asset's create and edit entries are stored as ``item``, its status changes
    as ``equipment_asset``. The ``equipment_asset`` filter also takes ``item``
    entries owned by the module or carrying its ``meta_data`` block; ``item`` is
    the stored type alone, so it lists those too.
    """
    if target_type != 'equipment_asset':
        return AuditLog.target_type == target_type
    snapshot = AuditLog.snapshot
    is_asset_card = and_(
        AuditLog.target_type == 'item',
        func.coalesce(
            or_(
                snapshot['module_name'].as_string() == 'equipment',
                *(
                    side['meta_data']['equipment'].is_not(None)
                    for side in (snapshot, snapshot['before'], snapshot['after'])
                ),
            ),
            false(),
        ),
    )
    return or_(AuditLog.target_type == 'equipment_asset', is_asset_card)


async def list_for_org_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
    *,
    target_type: str | None = None,
    target_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
    actor: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = 500,
    offset: int = 0,
    after: tuple[datetime, uuid.UUID] | None = None,
    known_total: int | None = None,
    count_up_to: int | None = None,
) -> tuple[list[tuple[AuditLog, str | None]], int]:
    """One page of an organization's audit entries, newest first.

    Returns ``(rows, total)``; a row is ``(AuditLog, user_email | None)``, an
    assistant showing its marked name. Filters are ANDed.

    ``actor``: ``'api_key'`` keeps the entries a key wrote, ``'human'`` all the
    others, including rows with no actor recorded; any other value is ignored.

    ``after`` (instant and id of the last row seen) replaces ``offset``, so a
    deep page costs what the first does; ties on the instant are broken by id.
    ``known_total`` skips the count. ``count_up_to`` stops it one entry past the
    cap (``db_utils.LIST_COUNT_CAP``), so a larger total means "more".
    """
    from app.models.user import User

    conditions = [AuditLog.organization_id == organization_id]
    if target_type is not None:
        conditions.append(_of_kind(target_type))
    if target_id is not None:
        conditions.append(AuditLog.target_id == target_id)
    if user_id is not None:
        conditions.append(AuditLog.user_id == user_id)
    # The actor is a key in the JSON column; no index, as the org index already
    # bounds the rows.
    recorded_actor = AuditLog.meta_data[ACTOR_KEY]['type'].as_string()
    if actor == ACTOR_TYPE_API_KEY:
        conditions.append(recorded_actor == ACTOR_TYPE_API_KEY)
    elif actor == 'human':
        conditions.append(func.coalesce(recorded_actor, '') != ACTOR_TYPE_API_KEY)
    if since is not None:
        conditions.append(AuditLog.created_at >= since)
    if until is not None:
        conditions.append(AuditLog.created_at <= until)

    # Not paginate_async: it returns single-entity scalars, this selects two columns.
    counted = select(AuditLog.id).where(*conditions)
    if count_up_to is not None:
        counted = counted.limit(count_up_to + 1)
    total = (
        known_total
        if known_total is not None
        else await db.scalar(select(func.count()).select_from(counted.subquery()))
    )

    async def read(
        extra: Sequence[ColumnElement[bool]], order: Sequence[Any], size: int
    ) -> list[Row[Any]]:
        result = await db.execute(
            select(
                AuditLog,
                case((User.is_assistant, User.full_name), else_=User.email).label(
                    'user_email'
                ),
            )
            .outerjoin(User, AuditLog.user_id == User.id)
            .where(*conditions, *extra)
            .order_by(*order)
            .offset(0 if after else offset)
            .limit(size)
        )
        return list(result.all())

    if after is None:
        page = await read([], [AuditLog.created_at.desc(), AuditLog.id], limit)
    else:
        page = await read_page_after(
            read,
            moment=AuditLog.created_at,
            row_id=AuditLog.id,
            after=after,
            limit=limit,
        )
    return [(row[0], row[1]) for row in page], total or 0


async def list_target_types_async(
    db: AsyncSession, organization_id: uuid.UUID
) -> list[str]:
    """Distinct ``target_type`` values in this organization's log, for the filter,
    so it offers no choice that matches nothing.

    A loose index scan over ``ix_audit_log_org_type_created_at``: one index entry
    per type, where ``SELECT DISTINCT`` would read the whole journal.
    """

    # Not ``min()``: ``ix_audit_log_target`` satisfies it too, and the planner may
    # pick it and read other organizations' entries. This order only the
    # (organization, type, time) index serves without a sort.
    def first_kind(*conditions: ColumnElement[bool]) -> ScalarSelect[str]:
        return (
            select(AuditLog.target_type)
            .where(AuditLog.organization_id == organization_id, *conditions)
            .order_by(AuditLog.target_type, AuditLog.created_at.desc())
            .limit(1)
            .scalar_subquery()
        )

    kinds = select(first_kind().label('target_type')).cte('kinds', recursive=True)
    next_kind = first_kind(AuditLog.target_type > kinds.c.target_type)
    kinds = kinds.union_all(select(next_kind).where(kinds.c.target_type.is_not(None)))
    result = await db.execute(
        select(kinds.c.target_type)
        .where(kinds.c.target_type.is_not(None))
        .order_by(kinds.c.target_type)
    )
    held = list(result.scalars().all())
    # An asset with no status change has only ``item`` entries. Only the newest
    # are probed, to keep the cost flat.
    if 'item' in held and 'equipment_asset' not in held:
        newest = (
            select(AuditLog.id)
            .where(
                AuditLog.organization_id == organization_id,
                AuditLog.target_type == 'item',
            )
            .order_by(AuditLog.created_at.desc())
            .limit(_ASSET_PROBE_ENTRIES)
        )
        found = await db.scalar(
            select(AuditLog.id)
            .where(AuditLog.id.in_(newest), _of_kind('equipment_asset'))
            .limit(1)
        )
        if found is not None:
            held = sorted([*held, 'equipment_asset'])
    return held


async def list_for_target_async(
    db: AsyncSession,
    organization_id: uuid.UUID,
    target_type: str,
    target_id: uuid.UUID,
    *,
    limit: int | None = 200,
) -> list[AuditLog]:
    """Audit entries of one target, newest first; ``limit=None`` returns them all."""
    stmt = (
        select(AuditLog)
        .where(AuditLog.organization_id == organization_id)
        .where(AuditLog.target_type == target_type)
        .where(AuditLog.target_id == target_id)
        .order_by(AuditLog.created_at.desc())
    )
    if limit is not None:
        stmt = stmt.limit(limit)
    result = await db.execute(stmt)
    return list(result.scalars().all())
