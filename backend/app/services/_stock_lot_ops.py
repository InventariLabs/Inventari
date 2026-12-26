"""StockLot operations: get-or-create, list, detail, status and expiry.

A lot has its own states (see ``LotStatus``), which decide
what a draw may take.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    LotLocationDTO,
    LotStatusEventDTO,
    StockLotDetailDTO,
)
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.stock_lot import LotStatus, StockLot, effective_status_expression
from app.models.stock_quants_from_records import stock_quants_from_records
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.services.analytics._common import org_today_async
from app.services.audit_service import log_action_async


async def get_or_create_lot_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    name: str,
    is_serial: bool = False,
    expiry_date: date | None = None,
    production_date: date | None = None,
    use_by_date: date | None = None,
) -> StockLot:
    result = await db.scalars(
        select(StockLot).where(
            StockLot.organization_id == organization_id,
            StockLot.product_template_id == product_template_id,
            StockLot.name == name,
        )
    )
    lot = result.first()
    if lot:
        return lot

    # Two receipts posting one new batch at once both read nothing above. ON
    # CONFLICT DO NOTHING waits for the other transaction, and the read after it
    # returns whichever row stands, with the first writer's dates.
    await db.execute(
        pg_insert(StockLot)
        .values(
            organization_id=organization_id,
            product_template_id=product_template_id,
            name=name,
            is_serial=is_serial,
            expiry_date=expiry_date,
            production_date=production_date,
            use_by_date=use_by_date,
        )
        .on_conflict_do_nothing(constraint='uq_lot_org_product_name')
    )
    lot = (
        await db.scalars(
            select(StockLot).where(
                StockLot.organization_id == organization_id,
                StockLot.product_template_id == product_template_id,
                StockLot.name == name,
            )
        )
    ).first()
    if lot is None:
        raise RuntimeError(f'stock lot {name!r} vanished after its insert')
    return lot


async def list_lots_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID | None = None,
    product_template_ids: Collection[UUID] | None = None,
) -> list[StockLot]:
    """Every batch of the organization, or of the products named; the whole list.

    It grows with batch history: a caller that knows which batches it needs uses
    ``get_lot_async``, ``get_lot_by_name_async`` or ``get_lots_by_ids_async``.
    """
    stmt = select(StockLot).where(StockLot.organization_id == organization_id)
    if product_template_id:
        stmt = stmt.where(StockLot.product_template_id == product_template_id)
    elif product_template_ids is not None:
        stmt = stmt.where(StockLot.product_template_id.in_(product_template_ids))
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def get_lot_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_id: UUID,
) -> StockLot | None:
    """One batch by its id, or None when this organization has no such batch."""
    return cast(
        StockLot | None,
        await db.scalar(
            select(StockLot).where(
                StockLot.id == lot_id,
                StockLot.organization_id == organization_id,
            )
        ),
    )


async def get_lot_by_name_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    name: str,
) -> StockLot | None:
    """One batch of a product by the name its label carries.

    Matched exactly, case included, as the (organization, product, name) key is.
    """
    return cast(
        StockLot | None,
        await db.scalar(
            select(StockLot).where(
                StockLot.organization_id == organization_id,
                StockLot.product_template_id == product_template_id,
                StockLot.name == name,
            )
        ),
    )


async def get_lots_by_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_ids: Sequence[UUID],
) -> list[StockLot]:
    """The batches those ids name, read in one statement.

    Another organization's ids are left out; no ids reads nothing.
    """
    if not lot_ids:
        return []
    result = await db.execute(
        select(StockLot).where(
            StockLot.organization_id == organization_id,
            StockLot.id.in_(lot_ids),
        )
    )
    return list(result.scalars().all())


async def _locked_lot_async(
    db: AsyncSession, organization_id: UUID, lot_id: UUID
) -> StockLot | None:
    """The batch whose status is about to change, its row locked first.

    So a concurrent hold or release is waited for and journalled as the previous
    state. ``populate_existing``, or a locking select returns the session's
    instance without re-reading its columns.
    """
    return cast(
        StockLot | None,
        await db.scalar(
            select(StockLot)
            .where(StockLot.id == lot_id, StockLot.organization_id == organization_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ),
    )


async def _journal_status_async(
    db: AsyncSession,
    lot: StockLot,
    previous_status: str,
    *,
    reason: str | None,
    user_id: UUID | None,
) -> None:
    """The journal entry for a batch whose fitness to use was decided.

    Every door that sets a status writes it here, module paths included: a hold
    raised by code is as much a custody act as one a person typed.
    """
    await log_action_async(
        db,
        organization_id=lot.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_LOT,
        target_id=lot.id,
        snapshot={
            'lot_name': lot.name,
            'previous_status': previous_status,
            'status': lot.status,
        },
        reason=reason,
    )


async def quarantine_lot_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_id: UUID,
    reason: str | None = None,
    *,
    user_id: UUID | None = None,
) -> StockLot | None:
    """Set a lot's status to QUARANTINED — blocks consumption/reservation/picking.

    Journalled unless nothing changes (already quarantined, no new reason).
    """
    lot = await _locked_lot_async(db, organization_id, lot_id)
    if lot is None:
        return None
    previous_status = lot.status
    lot.status = LotStatus.QUARANTINED
    if reason:
        # Rebuilt, not patched in place (see ``_meta_with_status_entry``).
        meta = dict(lot.meta_data or {})
        meta['quarantine'] = {**meta.get('quarantine', {}), 'reason': reason}
        lot.meta_data = meta
    if reason or previous_status != lot.status:
        await _journal_status_async(
            db, lot, previous_status, reason=reason, user_id=user_id
        )
    await db.flush()
    return lot


async def release_lot_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_id: UUID,
    *,
    user_id: UUID | None = None,
) -> StockLot | None:
    """Release a quarantined/held lot back to ACTIVE status.

    Releasing an active lot changes nothing and journals nothing.
    """
    lot = await _locked_lot_async(db, organization_id, lot_id)
    if lot is None:
        return None
    previous_status = lot.status
    lot.status = LotStatus.ACTIVE
    if previous_status != lot.status:
        await _journal_status_async(
            db, lot, previous_status, reason=None, user_id=user_id
        )
    await db.flush()
    return lot


async def set_lot_expiry_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_id: UUID,
    expiry_date: date | None,
    *,
    rejected_expiry_date: date | None = None,
    document_number: str | None = None,
    user_id: UUID | None = None,
) -> StockLot | None:
    """Set or clear the date a batch expires on, and move its records with it.

    Records holding the old date are restated (the expiry lists read the copy);
    one with a date of its own (an opened package) keeps it. Journalled even
    when the date stays, as a delivery claimed otherwise and was overruled.
    """
    lot = await _locked_lot_async(db, organization_id, lot_id)
    if lot is None:
        return None
    previous = lot.expiry_date
    if previous != expiry_date:
        lot.expiry_date = expiry_date
        await db.execute(
            update(Item)
            .where(
                Item.organization_id == organization_id,
                Item.lot_id == lot_id,
                Item.expiry_date.is_not_distinct_from(previous),
            )
            .values(expiry_date=expiry_date)
            .execution_options(synchronize_session='fetch')
        )
    await log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_LOT,
        target_id=lot.id,
        snapshot={
            'lot_name': lot.name,
            'previous_expiry_date': previous and previous.isoformat(),
            'expiry_date': expiry_date and expiry_date.isoformat(),
            'rejected_expiry_date': rejected_expiry_date
            and rejected_expiry_date.isoformat(),
            'document_number': document_number,
        },
        reason='lot_expiry_chosen',
    )
    await db.flush()
    return lot


async def get_lot_detail_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_id: UUID,
) -> StockLotDetailDTO | None:
    """One batch, with the product it belongs to and what is left of it.

    Quantities come from the records (``stock_quants_from_records``), not from
    replaying the ledger, so a reader can see when the two differ.
    """
    row = (
        await db.execute(
            select(StockLot, ProductTemplate.name, Uom.symbol)
            .outerjoin(
                ProductTemplate, ProductTemplate.id == StockLot.product_template_id
            )
            .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
            .where(
                StockLot.id == lot_id,
                StockLot.organization_id == organization_id,
            )
        )
    ).first()
    if row is None:
        return None
    lot, product_name, uom_symbol = row

    # What each shelf holds of this batch and what of it is promised.
    quants = (
        await db.execute(
            select(
                stock_quants_from_records.c.storage_location_id,
                StorageLocation.name,
                func.sum(stock_quants_from_records.c.quantity),
                func.sum(stock_quants_from_records.c.reserved_quantity),
            )
            .outerjoin(
                StorageLocation,
                StorageLocation.id == stock_quants_from_records.c.storage_location_id,
            )
            .where(
                stock_quants_from_records.c.organization_id == organization_id,
                stock_quants_from_records.c.lot_id == lot_id,
                # A drained group keeps its shelf, which would answer "where is
                # it" with a place holding none.
                stock_quants_from_records.c.quantity != 0,
            )
            .group_by(
                stock_quants_from_records.c.storage_location_id, StorageLocation.name
            )
            .order_by(StorageLocation.name)
        )
    ).all()

    locations = [
        LotLocationDTO(
            location_id=location_id,
            location_name=location_name,
            quantity=quantity or Decimal('0'),
            reserved_quantity=reserved or Decimal('0'),
        )
        for location_id, location_name, quantity, reserved in quants
    ]

    detail = StockLotDetailDTO.model_validate(lot)
    detail.status = lot.effective_status_at(await org_today_async(db, organization_id))
    detail.product_name = product_name
    detail.uom_symbol = uom_symbol
    detail.locations = locations
    detail.on_hand = sum((place.quantity for place in locations), start=Decimal('0'))
    detail.status_history = await _read_status_history_async(db, lot)
    return detail


async def _read_status_history_async(
    db: AsyncSession, lot: StockLot
) -> list[LotStatusEventDTO]:
    """The batch's decisions from ``meta_data['status_history']``, newest first.

    Author names are read in one statement, the email where there is no name.
    Paths that append no entry (the module paths) are not listed.
    """
    entries = (lot.meta_data or {}).get('status_history') or []
    entries = [entry for entry in entries if isinstance(entry, dict)]

    author_ids: set[UUID] = set()
    for entry in entries:
        raw = entry.get('by')
        if raw:
            try:
                author_ids.add(UUID(str(raw)))
            except ValueError:
                pass
    names: dict[UUID, str] = {}
    if author_ids:
        rows = await db.execute(
            select(
                User.id,
                func.coalesce(User.full_name, User.email).label('author_name'),
            ).where(User.id.in_(author_ids))
        )
        for user_id, author_name in rows:
            names[user_id] = author_name

    history: list[LotStatusEventDTO] = []
    for entry in reversed(entries):
        at = entry.get('at')
        try:
            moment = datetime.fromisoformat(str(at)) if at else None
        except ValueError:
            moment = None
        by = entry.get('by')
        history.append(
            LotStatusEventDTO(
                status=str(entry.get('status', '')),
                reason=entry.get('reason')
                if isinstance(entry.get('reason'), str)
                else None,
                at=moment,
                by_name=names.get(UUID(str(by))) if by else None,
            )
        )
    return history


async def list_lot_rows_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None = None,
    status: str | None = None,
    limit: int = 200,
    offset: int = 0,
) -> tuple[list[StockLotDetailDTO], int]:
    """One page of batches, with the product they belong to and what is left.

    ``on_hand`` is summed from the same view as ``get_lot_detail_async``, so the
    two show one number. ``locations`` is left empty; the batch's own screen has
    it.
    """
    today = await org_today_async(db, organization_id)
    conditions = [StockLot.organization_id == organization_id]
    if product_template_id is not None:
        conditions.append(StockLot.product_template_id == product_template_id)
    if status is not None:
        # The effective status (date included), or "Expired" could not be
        # filtered for.
        conditions.append(effective_status_expression(today) == status)

    total = (
        await db.scalar(select(func.count()).select_from(StockLot).where(*conditions))
    ) or 0

    # Summed per batch on the page only, not for every batch of the organization
    # and then joined.
    view = stock_quants_from_records
    on_hand = (
        select(func.sum(view.c.quantity))
        .where(
            view.c.organization_id == organization_id,
            view.c.product_template_id == StockLot.product_template_id,
            view.c.lot_id == StockLot.id,
        )
        .correlate(StockLot)
        .scalar_subquery()
    )

    # Not ``paginate_async``, which wraps a single-entity select.
    stmt = (
        select(StockLot, ProductTemplate.name, Uom.symbol, on_hand)
        .outerjoin(ProductTemplate, ProductTemplate.id == StockLot.product_template_id)
        .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
        .where(*conditions)
        .order_by(StockLot.created_at.desc())
        .limit(limit)
        .offset(offset)
    )

    rows: list[StockLotDetailDTO] = []
    for lot, product_name, uom_symbol, quantity in (await db.execute(stmt)).all():
        detail = StockLotDetailDTO.model_validate(lot)
        detail.status = lot.effective_status_at(today)
        detail.product_name = product_name
        detail.uom_symbol = uom_symbol
        detail.on_hand = quantity or Decimal('0')
        rows.append(detail)
    return rows, int(total)


def _meta_with_status_entry(
    meta_data: dict[str, Any] | None, entry: dict[str, Any]
) -> dict[str, Any]:
    """``meta_data`` with one more status entry, sharing nothing with the old.

    SQLAlchemy detects a JSONB change by comparing with the loaded value, so
    appending in place would emit no UPDATE and lose the write silently.
    """
    old = meta_data or {}
    history = [*old.get('status_history', []), entry]
    return {**old, 'status_history': history}


async def set_lot_status_async(
    db: AsyncSession,
    organization_id: UUID,
    lot_id: UUID,
    status: str,
    reason: str | None = None,
    user_id: UUID | None = None,
) -> StockLot | None:
    """Put a batch into any of its states, keeping the reason it was given.

    ``quarantine_lot_async`` / ``release_lot_async``, which the modules call,
    cover two of the five states. With a reason, the status history records it
    with when and by whom.
    """
    lot = await _locked_lot_async(db, organization_id, lot_id)
    if lot is None:
        return None
    previous_status = lot.status
    lot.status = status
    if reason:
        lot.meta_data = _meta_with_status_entry(
            lot.meta_data,
            {
                'status': status,
                'reason': reason,
                'at': datetime.now(UTC).isoformat(),
                'by': str(user_id) if user_id else None,
            },
        )
    await _journal_status_async(
        db, lot, previous_status, reason=reason, user_id=user_id
    )
    await db.flush()
    return lot
