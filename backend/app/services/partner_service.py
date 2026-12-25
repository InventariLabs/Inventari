import re
import uuid
from collections.abc import Iterable
from decimal import Decimal
from typing import Any, Literal, cast

from sqlalchemy import ColumnElement, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from app.core.db_utils import escape_ilike, hit_constraint, paginate_async
from app.core.events import SystemEvent, emit_safe
from app.core.exceptions import (
    ConflictRejectionError,
    ServiceRejectionError,
)
from app.core.logging import get_logger
from app.i18n.service import get_partner_type_label
from app.models.audit_log import AuditAction, AuditTargetType
from app.models.item import Item
from app.models.partner import Partner
from app.schemas.partner import (
    PartnerCreate,
    PartnerListItem,
    PartnerPlace,
    PartnerStock,
    PartnerStockLine,
    PartnerUpdate,
)
from app.services.audit_service import audit_key, audit_value, log_action_async

logger = get_logger(__name__)

SortBy = Literal['name', 'created_at', 'type']
SortOrder = Literal['asc', 'desc']

_NOT_CLEARABLE = frozenset({'name', 'type', 'is_consumer'})
_SORTABLE_COLUMNS = {
    'name': Partner.name,
    'created_at': Partner.created_at,
    'type': Partner.type,
}

# The pair this module's update entry draws its keys from: `before` and
# `after` are cut from the payload, so every key is a field the schema and
# the model share (backend/scripts/export_audit_snapshot_keys.py).
AUDIT_PAYLOAD_SCHEMA = ('PartnerUpdate', 'Partner')


def _identity(partner: Partner) -> dict[str, Any]:
    """What names a partner in the journal, after the row itself is gone."""
    return {'name': partner.name, 'type': partner.type, 'code': partner.code}


async def _journal_change_async(
    db: AsyncSession,
    partner: Partner,
    before: dict[str, Any],
    after: dict[str, Any],
    user_id: uuid.UUID | None,
) -> None:
    """One UPDATE entry for the fields that moved; none when nothing did."""
    changed = [f for f in after if audit_key(before[f]) != audit_key(after[f])]
    if not changed:
        return
    await log_action_async(
        db,
        organization_id=partner.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.PARTNER,
        target_id=partner.id,
        snapshot={
            'name': partner.name,
            'before': {f: audit_value(before[f]) for f in changed},
            'after': {f: audit_value(after[f]) for f in changed},
        },
    )


async def create_async(
    db: AsyncSession, org_id: uuid.UUID, data: PartnerCreate, user_id: uuid.UUID
) -> Partner:
    await _check_unique_async(db, org_id, data.name, data.type)
    if data.code is not None:
        await _check_code_unique_async(db, org_id, data.code)
    partner = Partner(
        organization_id=org_id,
        created_by=user_id,
        **data.model_dump(),
    )
    await _flush_partner_async(db, partner)
    await db.refresh(partner)
    await log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.PARTNER,
        target_id=partner.id,
        snapshot=_identity(partner),
    )
    logger.info('Partner created: %s (org=%s)', partner.id, org_id)
    return partner


async def _flush_partner_async(
    db: AsyncSession, partner: Partner, changes: dict[str, Any] | None = None
) -> None:
    """Write the partner, answering a lost race for its name or code as a refusal.

    The look in ``_check_unique_async`` and the write are two statements: two
    requests that met the same new name or code both looked, found nothing and
    wrote, and the second hit the organization's unique key. The savepoint
    keeps the surrounding transaction usable, and the answer is the one a
    request arriving a moment later gets from the look — not a 500.

    *changes* are set on the row inside the savepoint: ``begin_nested`` flushes
    what is pending before it opens, so a change set beforehand would be written
    outside it and a lost race would end the whole transaction.
    """
    changes = changes or {}
    # Read before the savepoint: its rollback expires the row, and a lazy load
    # in the handler below would be I/O outside the event loop's greenlet.
    name = changes.get('name', partner.name)
    partner_type = get_partner_type_label(changes.get('type', partner.type))
    code = changes.get('code', partner.code)
    try:
        async with db.begin_nested():
            for field, value in changes.items():
                setattr(partner, field, value)
            # Added inside the savepoint, so that its rollback takes a row
            # that lost the race out of the session with it; a no-op for a
            # partner already there.
            db.add(partner)
            await db.flush()
    except IntegrityError as exc:
        if hit_constraint(exc, 'uq_partner_org_name_type'):
            raise ConflictRejectionError(
                'partner_name_exists', name=name, partner_type=partner_type
            ) from exc
        if hit_constraint(exc, 'uq_partner_org_code'):
            raise ConflictRejectionError('partner_code_exists', code=code) from exc
        raise


async def _check_unique_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    name: str,
    partner_type: str,
    exclude_id: uuid.UUID | None = None,
) -> None:
    q = select(Partner).where(
        Partner.organization_id == org_id,
        Partner.name == name,
        Partner.type == partner_type,
    )
    if exclude_id is not None:
        q = q.where(Partner.id != exclude_id)
    if await db.scalar(q) is not None:
        raise ConflictRejectionError(
            'partner_name_exists',
            name=name,
            partner_type=get_partner_type_label(partner_type),
        )


async def _check_code_unique_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    code: str,
    exclude_id: uuid.UUID | None = None,
) -> None:
    q = select(Partner).where(
        Partner.organization_id == org_id,
        Partner.code == code,
    )
    if exclude_id is not None:
        q = q.where(Partner.id != exclude_id)
    if await db.scalar(q) is not None:
        raise ConflictRejectionError('partner_code_exists', code=code)


async def get_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
    *,
    for_update: bool = False,
) -> Partner | None:
    """The partner, or ``None``; ``for_update`` locks the row first.

    A write locks it before it reads what it journals as ``before``: a
    concurrent edit is then waited for and read, not overwritten in the
    journal by the state from before it. ``populate_existing`` because a
    locking select otherwise hands back the instance already in the session
    without its columns read again.
    """
    stmt = select(Partner).where(
        Partner.organization_id == org_id, Partner.id == partner_id
    )
    if for_update:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    return cast(Partner | None, await db.scalar(stmt))


async def display_names_by_ids_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_ids: Iterable[uuid.UUID],
) -> dict[uuid.UUID, str]:
    """The display name of each partner these ids name, in one query.

    A screen printing a name beside a stored partner id asks for exactly
    the ids it shows: one read for the page instead of a fetch per row,
    and no walk of the organization's whole partner book to resolve a
    handful. Deactivated partners answer too — a document filed under one
    still prints the name it was filed with — and an id another
    organization owns, or that is deleted, is simply absent, so the
    caller falls back to the name it froze with the row itself.
    """
    ids = list(dict.fromkeys(partner_ids))
    if not ids:
        return {}
    rows = await db.execute(
        select(Partner.id, Partner.name).where(
            Partner.organization_id == org_id,
            Partner.id.in_(ids),
        )
    )
    names: dict[uuid.UUID, str] = {}
    for partner_id, name in rows.all():
        names[partner_id] = name
    return names


async def ids_named_like_async(
    db: AsyncSession, org_id: uuid.UUID, term: str
) -> list[uuid.UUID]:
    """Ids of this organization's partners whose name contains *term*.

    The read a screen asks to match a document by the partner it names: it
    answers with ids only, for the caller's own query, instead of
    materializing a partner list that a limit could truncate. Match is
    case-insensitive on the name alone, and deactivated partners answer —
    a document filed under a vendor that has since been retired still has
    to be found by that vendor's name.
    """
    pattern = f'%{escape_ilike(term)}%'
    rows = await db.scalars(
        select(Partner.id).where(
            Partner.organization_id == org_id,
            Partner.name.ilike(pattern),
        )
    )
    return list(rows.all())


async def list_identified_by_async(
    db: AsyncSession, org_id: uuid.UUID, text: str
) -> list[Partner]:
    """The active partners whose whole name, code or tax number is *text*.

    Case and the space around words do not matter, nor does the punctuation a
    tax number is printed with. A part of a name matches nobody.
    """
    wanted = ' '.join(text.split()).lower()
    if not wanted:
        return []
    digits = re.sub(r'[^0-9a-z]', '', wanted)

    def plain(
        column: InstrumentedAttribute[str] | InstrumentedAttribute[str | None],
    ) -> ColumnElement[str]:
        return func.lower(func.regexp_replace(func.trim(column), r'\s+', ' ', 'g'))

    matches = [plain(Partner.name) == wanted, plain(Partner.code) == wanted]
    if digits:
        matches.append(
            func.regexp_replace(func.lower(Partner.tax_id), '[^0-9a-z]', '', 'g')
            == digits
        )
    rows = await db.scalars(
        select(Partner)
        .where(
            Partner.organization_id == org_id,
            Partner.is_active.is_(True),
            or_(*matches),
        )
        .order_by(Partner.name, Partner.id)
    )
    return list(rows.all())


async def list_partners_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    search: str | None = None,
    partner_type: str | None = None,
    partner_types: list[str] | None = None,
    is_active: bool | None = True,
    limit: int = 100,
    offset: int = 0,
    sort_by: SortBy = 'name',
    sort_order: SortOrder = 'asc',
) -> tuple[list[PartnerListItem], int]:
    sort_col = _SORTABLE_COLUMNS.get(sort_by)
    if sort_col is None:
        raise ServiceRejectionError('invalid_input')
    q = select(Partner).where(Partner.organization_id == org_id)
    if is_active is not None:
        q = q.where(Partner.is_active == is_active)

    if partner_types:
        q = q.where(Partner.type.in_(partner_types))
    elif partner_type is not None:
        q = q.where(Partner.type == partner_type.upper())

    if search:
        pattern = f'%{escape_ilike(search)}%'
        q = q.where(
            (Partner.name.ilike(pattern))
            | (Partner.code.ilike(pattern))
            | (Partner.tax_id.ilike(pattern))
            | (Partner.contact_person.ilike(pattern))
            | (Partner.email.ilike(pattern))
        )

    q = q.order_by(sort_col.desc() if sort_order == 'desc' else sort_col)

    partners, total = await paginate_async(db, q, limit=limit, offset=offset)
    items = await _attach_document_stats_async(db, org_id, partners)
    return items, total


async def get_with_stats_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
) -> PartnerListItem | None:
    """The partner with the counts its list row carries, or ``None``.

    A partner opened by its address has no list row behind it; its page shows
    the same numbers the list does, counted the same way.
    """
    partner = await get_async(db, org_id, partner_id)
    if partner is None:
        return None
    (item,) = await _attach_document_stats_async(db, org_id, [partner])
    return item


async def _attach_document_stats_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partners: list[Partner],
) -> list[PartnerListItem]:
    """Attach per-partner document collaboration stats.

       One grouped query over ``documents`` for the page's partner ids.
       Turnover and last activity count only COMPLETED documents — one whose
       goods actually arrived or left: a document waiting for approval, a
       confirmed one or a draft adds nothing, so an ordered but undelivered
       document never reads as business already done. The document count
       beside them lists every document that has left draft and was not
       cancelled, the same set the Documents tab shows, so the number above
       the tab matches its rows.

       Turnover is the net of the partner's business, not a sum of
       magnitudes. A document with no relation behind it — a receipt from a
       supplier or a delivery to a customer — adds its total. The direction
       then follows the chain: a return reverses the direction of the
       document it returns, so a return to a supplier or from a customer
       takes its total away and a return of that return adds it back. A
       correction — an undo included, whether its relation says ``corrects``
       or ``reverses`` — keeps the direction of the document it corrects,
       and its own total already carries the sign of the difference it
       records: correcting part of a receipt takes that part away, while
       correcting a return puts the same part back. Cancelling a document
       drops it from the count and the total without changing what its
       returns and corrections were worth.

       Turnover is summed per ``currency`` and never mixes currencies:
       ``total_amount`` carries a total only when the partner's completed
       documents fall under exactly one currency (an unknown/NULL currency
       counts as a single group); a partner whose completed documents are
       absent or carry no value has a total of zero; otherwise it stays
       ``None`` so the UI can say "multiple currencies" instead of labelling
       a mixed sum with the organization's currency. A confirmed document's
       sum is NULL and is left out of this check, so its currency cannot make
       a single-currency total read as mixed. ``turnover_currency`` names the
       currency of a shown total so the UI labels the amount correctly.

    A second grouped query counts the partner's purchase orders. It counts
    EVERY order — all statuses, DRAFT and CANCELLED included — because the
    link this number backs opens the purchase-order list, whose status filter
    defaults to ALL. The documents count beside it deliberately excludes
    DRAFT and CANCELLED; the difference between the two is intended, not
    accidental.
    """
    items: list[PartnerListItem] = [
        PartnerListItem.model_validate(p, from_attributes=True) for p in partners
    ]
    if not items:
        return items

    rows = (
        await db.execute(
            text(
                """
                WITH RECURSIVE
                -- Each relation as an edge that carries a factor from one
                -- document's direction to the other's. A return reverses
                -- the direction of the document it returns; a correction
                -- (an undo included) keeps the direction of the one it
                -- corrects.
                edges (from_id, to_id, factor) AS (
                    SELECT source_document_id, target_document_id, -1
                    FROM document_relations
                    WHERE relation_type = 'returns'
                    UNION ALL
                    SELECT target_document_id, source_document_id, -1
                    FROM document_relations
                    WHERE relation_type = 'returns'
                    UNION ALL
                    SELECT source_document_id, target_document_id, 1
                    FROM document_relations
                    WHERE relation_type IN ('corrects', 'reverses')
                    UNION ALL
                    SELECT target_document_id, source_document_id, 1
                    FROM document_relations
                    WHERE relation_type IN ('corrects', 'reverses')
                ),
                -- A document with no relation behind it starts the chain
                -- adding its total. Documents a chain reaches follow it.
                directions (document_id, sign) AS (
                    SELECT documents.id, 1
                    FROM documents
                    WHERE documents.organization_id = :org
                      AND documents.partner_id = ANY(:ids)
                      AND NOT EXISTS (
                          SELECT 1
                          FROM document_relations
                          WHERE document_relations.target_document_id
                                = documents.id
                            AND document_relations.relation_type = 'returns'
                      )
                      AND NOT EXISTS (
                          SELECT 1
                          FROM document_relations
                          WHERE document_relations.source_document_id
                                = documents.id
                            AND document_relations.relation_type
                                IN ('corrects', 'reverses')
                      )
                    UNION
                    SELECT edges.to_id, directions.sign * edges.factor
                    FROM directions
                    JOIN edges ON edges.from_id = directions.document_id
                ),
                -- A contradicted chain would give one document two signs;
                -- keep one row per document so it still counts once. A
                -- document no chain reaches (relations that only form a
                -- cycle) keeps the plain adding direction, as a document
                -- without a relation does.
                signed AS (
                    SELECT document_id, MAX(sign) AS sign
                    FROM directions
                    GROUP BY document_id
                )
                SELECT documents.partner_id,
                       documents.currency,
                       COUNT(*) AS document_count,
                       SUM(
                           documents.total_gross * COALESCE(signed.sign, 1)
                       ) FILTER (
                           WHERE documents.status = 'COMPLETED'
                       ) AS total_amount,
                       MAX(documents.created_at) FILTER (
                           WHERE documents.status = 'COMPLETED'
                       ) AS last_activity_at
                FROM documents
                LEFT JOIN signed ON signed.document_id = documents.id
                WHERE documents.organization_id = :org
                  AND documents.partner_id = ANY(:ids)
                  AND documents.status NOT IN ('DRAFT', 'CANCELLED')
                GROUP BY documents.partner_id, documents.currency
                """
            ),
            {'org': org_id, 'ids': [p.id for p in partners]},
        )
    ).all()
    # One grouped query over the module's own table: every status counts,
    # DRAFT and CANCELLED included — see the docstring above for why this
    # differs from document_count.
    po_rows = (
        await db.execute(
            text(
                """
                SELECT partner_id,
                       COUNT(*) AS purchase_order_count
                FROM purchase_orders
                WHERE organization_id = :org
                  AND partner_id = ANY(:ids)
                GROUP BY partner_id
                """
            ),
            {'org': org_id, 'ids': [p.id for p in partners]},
        )
    ).all()
    po_counts: dict[uuid.UUID, int] = {
        row.partner_id: row.purchase_order_count for row in po_rows
    }

    stats: dict[uuid.UUID, list[Any]] = {}
    for row in rows:
        stats.setdefault(row.partner_id, []).append(row)
    for item in items:
        item.purchase_order_count = po_counts.get(item.id, 0)
        partner_rows = stats.get(item.id)
        if not partner_rows:
            continue
        item.document_count = sum(r.document_count for r in partner_rows)
        item.last_activity_at = max(
            (
                r.last_activity_at
                for r in partner_rows
                if r.last_activity_at is not None
            ),
            default=None,
        )
        # A currency with no gross total contributes nothing to turnover, so
        # only rows with a non-NULL SUM participate in the single-currency
        # check. Mixing two real currencies (or a real currency with unknown)
        # leaves the total unset rather than emitting a cross-currency sum.
        totals = [
            (r.currency, r.total_amount)
            for r in partner_rows
            if r.total_amount is not None
        ]
        currencies = {currency for currency, _ in totals}
        if not totals:
            # Documents without a value add up to nothing — not to a mix.
            item.total_amount = Decimal(0)
            item.turnover_currency = None
        elif len(currencies) == 1:
            item.total_amount = sum(amount for _, amount in totals)
            # name the currency of the total so the UI can label the
            # amount instead of guessing (or printing a bare number).
            item.turnover_currency = next(iter(currencies))
        else:
            item.total_amount = None
            item.turnover_currency = None
    return items


async def update_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
    data: PartnerUpdate,
    *,
    user_id: uuid.UUID | None = None,
) -> Partner | None:
    partner = await get_async(db, org_id, partner_id, for_update=True)
    if partner is None:
        return None

    updates = data.model_dump(exclude_unset=True)
    # name, type and is_consumer back NOT NULL columns: a null naming one is
    # refused by name (backend/AGENTS.md §2b) instead of reaching setattr.
    cleared = sorted(f for f in _NOT_CLEARABLE & updates.keys() if updates[f] is None)
    if cleared:
        raise ServiceRejectionError(
            'field_cannot_be_cleared', fields=', '.join(cleared)
        )
    new_name = updates.get('name', partner.name)
    new_type = updates.get('type', partner.type)
    new_code = updates.get('code', partner.code)
    if new_name != partner.name or new_type != partner.type:
        await _check_unique_async(db, org_id, new_name, new_type, exclude_id=partner_id)
    if 'code' in updates and new_code is not None and new_code != partner.code:
        await _check_code_unique_async(db, org_id, new_code, exclude_id=partner_id)

    audited = [f for f in updates if hasattr(partner, f)]
    before = {f: getattr(partner, f) for f in audited}
    await _flush_partner_async(db, partner, updates)
    await db.refresh(partner)
    after = {f: getattr(partner, f) for f in audited}
    await _journal_change_async(db, partner, before, after, user_id)
    return partner


async def deactivate_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
    *,
    user_id: uuid.UUID | None = None,
) -> Partner | None:
    partner = await get_async(db, org_id, partner_id, for_update=True)
    if partner is None:
        return None
    was_active = partner.is_active
    partner.is_active = False
    await db.flush()
    await db.refresh(partner)
    await _journal_change_async(
        db, partner, {'is_active': was_active}, {'is_active': False}, user_id
    )
    payload = {'partner_id': str(partner.id), 'organization_id': str(org_id)}
    await emit_safe(SystemEvent.PARTNER_DEACTIVATED, payload)
    return partner


async def activate_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
    *,
    user_id: uuid.UUID | None = None,
) -> Partner | None:
    partner = await get_async(db, org_id, partner_id, for_update=True)
    if partner is None:
        return None
    was_active = partner.is_active
    partner.is_active = True
    await db.flush()
    await db.refresh(partner)
    await _journal_change_async(
        db, partner, {'is_active': was_active}, {'is_active': True}, user_id
    )
    payload = {'partner_id': str(partner.id), 'organization_id': str(org_id)}
    await emit_safe(SystemEvent.PARTNER_ACTIVATED, payload)
    return partner


async def delete_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
    *,
    user_id: uuid.UUID | None = None,
) -> bool:
    partner = await get_async(db, org_id, partner_id, for_update=True)
    if partner is None:
        return False

    open_po_count = await db.scalar(
        text(
            'SELECT COUNT(*) FROM purchase_orders '
            'WHERE partner_id = :pid AND organization_id = :oid '
            "AND status IN ('DRAFT', 'CONFIRMED', 'PENDING_APPROVAL')"
        ),
        {'pid': partner_id, 'oid': org_id},
    )
    if open_po_count:
        raise ConflictRejectionError(
            'partner_delete_open_purchase_orders',
            plural=open_po_count,
            count=open_po_count,
        )

    # Unlink items referencing this partner
    items_q = select(Item).where(
        Item.organization_id == org_id,
        Item.partner_id == partner_id,
    )
    items = (await db.scalars(items_q)).all()
    for item in items:
        item.partner_id = None
    # Written before the row goes: after it, nothing is left to read the
    # name from.
    await log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.HARD_DELETE,
        target_type=AuditTargetType.PARTNER,
        target_id=partner.id,
        snapshot=_identity(partner),
    )
    await db.delete(partner)
    await db.flush()
    logger.info(
        'Partner deleted: %s (org=%s, unlinked %d items)',
        partner_id,
        org_id,
        len(items),
    )
    return True


async def get_items_async(
    db: AsyncSession,
    org_id: uuid.UUID,
    partner_id: uuid.UUID,
    limit: int = 100,
    offset: int = 0,
) -> tuple[list[Item], int]:
    q = select(Item).where(
        Item.organization_id == org_id,
        Item.partner_id == partner_id,
        Item.is_deleted.is_(False),
    )
    return await paginate_async(db, q, limit=limit, offset=offset)


async def stock_at_places_async(
    db: AsyncSession, org_id: uuid.UUID, partner_id: uuid.UUID
) -> PartnerStock:
    """What stands at the partner's places, per product, in quantity and value.

    The places are the ones that name the partner and every place below them
    (``services/storage/_partners.py``). The goods there are the
    organization's stock, so they are valued the way the rest of it is: at
    the organization's average cost of the product.
    """
    from sqlalchemy import func

    from app.models.organization import Organization
    from app.models.product_template import ProductTemplate
    from app.models.storage_location import StorageLocation
    from app.models.uom import Uom
    from app.services.storage._partners import places_of_partner_async
    from app.services.storage_query_service import location_paths_async
    from app.services.valuation_service import ValuationService

    place_ids = await places_of_partner_async(db, org_id, partner_id)
    if not place_ids:
        return PartnerStock()
    locations = list(
        (
            await db.scalars(
                select(StorageLocation).where(
                    StorageLocation.organization_id == org_id,
                    StorageLocation.id.in_(place_ids),
                )
            )
        ).all()
    )
    paths = await location_paths_async(db, org_id, locations)
    places = sorted(
        (
            PartnerPlace(id=loc.id, name=loc.name, full_path=paths.get(loc.id))
            for loc in locations
        ),
        key=lambda p: (p.full_path or p.name).casefold(),
    )
    rows = (
        await db.execute(
            select(
                Item.template_id,
                ProductTemplate.name,
                Uom.symbol,
                func.sum(Item.quantity),
            )
            .join(ProductTemplate, ProductTemplate.id == Item.template_id)
            .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
            .where(
                Item.organization_id == org_id,
                Item.storage_location_id.in_(place_ids),
                Item.is_deleted.is_(False),
                Item.quantity > 0,
            )
            .group_by(Item.template_id, ProductTemplate.name, Uom.symbol)
            .order_by(ProductTemplate.name)
        )
    ).all()
    rates = await ValuationService.get_valuation_rates_batch_async(
        db, org_id, [row[0] for row in rows]
    )
    lines = [
        PartnerStockLine(
            product_template_id=template_id,
            product_name=name,
            uom_symbol=symbol,
            quantity=quantity,
            value=(
                (quantity * rates[template_id]).quantize(Decimal('0.01'))
                if rates.get(template_id) is not None
                else None
            ),
        )
        for template_id, name, symbol, quantity in rows
    ]
    known = [line.value for line in lines if line.value is not None]
    return PartnerStock(
        places=places,
        lines=lines,
        total_value=sum(known, Decimal('0')) if known else None,
        currency=await db.scalar(
            select(Organization.currency).where(Organization.id == org_id)
        ),
    )
