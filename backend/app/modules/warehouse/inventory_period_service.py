"""Inventory period service — month-end closure and workflow guards.

Period closure blocks document modifications (confirm, complete, cancel, update)
for any document dated within the closed period.
"""

from datetime import UTC, date, datetime
from uuid import UUID

from babel.dates import format_date
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.db_utils import acquire_advisory_lock, paginate_async
from app.core.exceptions import ConflictRejectionError, PeriodClosedError
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from ._document_day import document_day_column, zone_name
from ._types import PeriodData, PeriodEventData
from .models import Document, DocumentStatus, InventoryPeriod

# Re-export for intra-module relative imports (router.py, _document_workflow_crud.py).
# The canonical definition lives in app.core.exceptions so every module can
# import it without a cross-module dependency on the warehouse module.
__all__ = [
    'PeriodClosedError',
    'check_cost_day_period_open_async',
    'check_period_for_a_correction_async',
    'check_period_not_closed_async',
    'check_stock_change_period_open_async',
    'is_period_closed',
]


async def _get_user_name(
    db: AsyncSession, org_id: UUID, user_id: UUID | None
) -> str | None:
    if user_id is None:
        return None
    user = await core_api.users.get_async(db, org_id, user_id)
    return user.full_name if user else None


def period_is_closed(period: InventoryPeriod) -> bool:
    """Whether the month is locked right now, from which act came last.

    Both stamps are kept, so neither can be read alone. Reopening clears the
    closure without erasing ``closed_at`` and ``closed_by``, so the evidence that
    it happened and who was responsible survives — the one act in the whole
    system where that evidence matters most. Now the
    row holds both dates and the later one wins.
    """
    if period.closed_at is None:
        return False
    return period.reopened_at is None or period.closed_at > period.reopened_at


def period_label(year: int, month: int) -> str:
    """A month as the period screen names it, in the reader's language.

    A refusal in a Polish sentence said "Okres 2026-09" about the month the
    screen calls "wrzesień 2026": the same period under a name the reader has
    to translate before finding it on the list.
    """
    # Babel spells a locale with an underscore; ``pt-BR`` is how a language is
    # stored here.
    locale = get_current_lang().replace('-', '_')
    return format_date(date(year, month, 1), 'LLLL y', locale=locale)


async def is_period_closed(db: AsyncSession, org_id: UUID, doc_date: date) -> bool:
    result = await db.scalars(
        select(InventoryPeriod).where(
            InventoryPeriod.organization_id == org_id,
            InventoryPeriod.year == doc_date.year,
            InventoryPeriod.month == doc_date.month,
            InventoryPeriod.closed_at.isnot(None),
        )
    )
    period = result.first()
    return period is not None and period_is_closed(period)


async def get_period(
    db: AsyncSession, org_id: UUID, year: int, month: int
) -> InventoryPeriod:
    await acquire_advisory_lock(db, f'inventory_period:{org_id}:{year}:{month}')
    result = await db.scalars(
        select(InventoryPeriod).where(
            InventoryPeriod.organization_id == org_id,
            InventoryPeriod.year == year,
            InventoryPeriod.month == month,
        )
    )
    period = result.first()
    if period is None:
        period = InventoryPeriod(
            organization_id=org_id,
            year=year,
            month=month,
        )
        db.add(period)
        await db.flush()
    return period


async def _period_history(
    db: AsyncSession, period: InventoryPeriod
) -> list[PeriodEventData]:
    """Every closing and reopening of the month, newest first.

    Read from the organization log: the period row keeps only the last stamp of
    each kind.
    """
    entries = await core_api.audit_log.list_for_target_async(
        db,
        period.organization_id,
        AuditTargetType.INVENTORY_PERIOD,
        period.id,
        limit=None,
    )
    users = await core_api.users.get_by_ids_async(
        db, period.organization_id, [e.user_id for e in entries if e.user_id]
    )
    names = {user.id: user.full_name for user in users}
    return [
        {
            'closed': entry.snapshot['after']['closed'],
            'at': entry.created_at,
            'by': names.get(entry.user_id) if entry.user_id else None,
            'notes': entry.reason,
        }
        for entry in entries
        if entry.snapshot
    ]


async def _period_to_dict(db: AsyncSession, period: InventoryPeriod) -> PeriodData:
    return {
        'id': period.id,
        'year': period.year,
        'month': period.month,
        # Stated rather than inferred: a non-NULL ``closed_at`` alone does not mean
        # "closed", since reopening keeps the stamp.
        'is_closed': period_is_closed(period),
        'closed_at': period.closed_at,
        'closed_by': await _get_user_name(db, period.organization_id, period.closed_by),
        'reopened_at': period.reopened_at,
        'reopened_by': await _get_user_name(
            db, period.organization_id, period.reopened_by
        ),
        'notes': period.notes,
        'history': await _period_history(db, period),
    }


async def _log_period_event(
    db: AsyncSession,
    org_id: UUID,
    period: InventoryPeriod,
    user_id: UUID,
    *,
    closed: bool,
    notes: str | None,
) -> None:
    """Put the closing — or the undoing of it — in the organization log.

    The row holds the current state and the last stamp of each kind; the log
    holds the sequence. A month closed in March, reopened in June and closed
    again in July leaves three entries here and one row there, and only the
    three entries can answer "who reopened my closed books, and when".
    """
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.INVENTORY_PERIOD,
        target_id=period.id,
        snapshot={
            'name': f'{period.year}-{period.month:02d}',
            'before': {'closed': not closed},
            'after': {'closed': closed},
        },
        reason=notes,
    )


#: A month is not finished while a document dated in it is still a draft, is
#: waiting for approval, or is confirmed and not completed: the lock refuses
#: every act that would end it.
_OPEN_STATUSES = (
    DocumentStatus.DRAFT.value,
    DocumentStatus.PENDING_APPROVAL.value,
    DocumentStatus.CONFIRMED.value,
)


async def open_documents_in_period(
    db: AsyncSession, org_id: UUID, year: int, month: int, *, limit: int = 10
) -> tuple[int, list[Document]]:
    """How many documents dated in a month are not finished, and the first few.

    The date is the one the period guard reads: the scheduled date, else the
    day the document was made. Closing the month over these leaves each one
    unable to be confirmed, completed, edited or cancelled, so the screen
    that closes asks before it does.
    """
    tz = await core_api.organizations.timezone_async(db, org_id)
    dated = document_day_column(zone_name(tz))
    first = date(year, month, 1)
    after = date(year + (month == 12), month % 12 + 1, 1)
    where = (
        Document.organization_id == org_id,
        Document.status.in_(_OPEN_STATUSES),
        dated >= first,
        dated < after,
    )
    count = await db.scalar(select(func.count()).select_from(Document).where(*where))
    rows = await db.scalars(
        select(Document).where(*where).order_by(dated, Document.number).limit(limit)
    )
    return count or 0, list(rows.all())


async def close_period(
    db: AsyncSession,
    org_id: UUID,
    year: int,
    month: int,
    user_id: UUID,
    notes: str | None = None,
) -> PeriodData:
    period = await get_period(db, org_id, year, month)
    if period_is_closed(period):
        raise ConflictRejectionError(
            'period_already_closed', period=period_label(year, month)
        )
    period.closed_at = datetime.now(UTC)
    period.closed_by = user_id
    period.notes = notes
    await _log_period_event(db, org_id, period, user_id, closed=True, notes=notes)
    await db.flush()
    return await _period_to_dict(db, period)


async def reopen_period(
    db: AsyncSession,
    org_id: UUID,
    year: int,
    month: int,
    user_id: UUID,
    notes: str | None = None,
) -> PeriodData:
    period = await get_period(db, org_id, year, month)
    if not period_is_closed(period):
        raise ConflictRejectionError(
            'period_not_closed', period=period_label(year, month)
        )
    period.reopened_at = datetime.now(UTC)
    period.reopened_by = user_id
    period.notes = notes
    await _log_period_event(db, org_id, period, user_id, closed=False, notes=notes)
    await db.flush()
    return await _period_to_dict(db, period)


async def list_periods(
    db: AsyncSession,
    org_id: UUID,
    *,
    year: int | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[PeriodData], int]:
    """One page of the organization's periods, newest first, and the full count."""
    query = select(InventoryPeriod).where(InventoryPeriod.organization_id == org_id)
    if year is not None:
        query = query.where(InventoryPeriod.year == year)
    periods, total = await paginate_async(
        db,
        query.order_by(desc(InventoryPeriod.year), desc(InventoryPeriod.month)),
        limit=limit,
        offset=offset,
    )
    return [await _period_to_dict(db, p) for p in periods], total


async def _refuse_a_closed_period_async(
    db: AsyncSession, org_id: UUID, on: date, sentence: str
) -> None:
    if await is_period_closed(db, org_id, on):
        raise PeriodClosedError(
            get_error_message(
                sentence, get_current_lang(), period=period_label(on.year, on.month)
            )
        )


async def check_period_not_closed_async(
    db: AsyncSession,
    org_id: UUID,
    doc_date: date,
) -> None:
    """Async guard for async lifecycle functions."""
    await _refuse_a_closed_period_async(db, org_id, doc_date, 'period_closed_for_date')


async def check_cost_day_period_open_async(
    db: AsyncSession,
    org_id: UUID,
    on: date,
) -> None:
    """The guard a delivery cost asks about its day, when added and removed.

    The receipt is posted and keeps its date, and a recorded cost cannot be
    moved to another day, so the refusal names the cost and sends the reader
    to whoever may reopen the period.
    """
    await _refuse_a_closed_period_async(db, org_id, on, 'period_closed_for_cost')


async def check_period_for_a_correction_async(
    db: AsyncSession,
    org_id: UUID,
    on: date,
) -> None:
    """The guard a correction asks, at creation and before it is applied.

    A correction carries no date of its own to edit: its period is the day it
    was written, and the screen offers no field to move it. The refusal
    therefore sends the reader to whoever may reopen the period, never to a
    document date the correction does not have.
    """
    await _refuse_a_closed_period_async(db, org_id, on, 'period_closed_for_correction')


async def check_stock_change_period_open_async(
    db: AsyncSession, org_id: UUID, on: date
) -> None:
    """The guard Core's stock doors ask, through the period-guard registry.

    A scan, a move, a quantity change or an import lands on the day it is
    made: the person has no date to change, so the refusal sends them to
    whoever may reopen the period rather than to a document date that the
    screen they are on does not have.
    """
    await _refuse_a_closed_period_async(
        db, org_id, on, 'period_closed_for_stock_change'
    )
