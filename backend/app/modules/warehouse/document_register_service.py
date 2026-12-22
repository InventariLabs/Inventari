from __future__ import annotations

from datetime import date, tzinfo
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import ColumnElement, case, func, null, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import PaginatedResponse, paginate_async, rows_to_csv
from app.core.public_api import core_api

from . import _register_csv_words as words
from . import document_types as dt
from ._document_day import document_day_column, local_day, zone_name
from ._status_words import status_word
from .document_numbering_service import has_register_number
from .document_profile_service import get_profile
from .models import Document, DocumentShipment, DocumentStatus
from .schemas import (
    RegisterCurrencyTotal,
    RegisterDirectionTotal,
    RegisterDocumentRow,
    RegisterGroup,
    RegisterResponse,
    RegisterSummary,
)
from .shipment_service import attach_shipments_async

_VALID_GROUP_BY = ('type', 'partner', 'location', 'month')
_VALID_STATUSES = frozenset({'DRAFT', 'CONFIRMED', 'COMPLETED', 'CANCELLED'})
# Grouping key for documents with no partner / no location. Only ever an
# identity — the group's ``label`` is None so the reader names it.
_NO_VALUE_KEY = ''
# The types whose documents are worth something: goods bought, sold, or
# written off. A transfer or a correction has no value of its own, so a
# document of those types without one is not "missing" anything.
_VALUE_TYPES = sorted(
    {t for t in (*dt.ALL_TYPES, *dt.LEGACY_MAP) if dt.carries_value(t)} | {dt.SCRAP}
)
# What each type's money says about the side the goods moved. A write-off
# takes stock off the shelf, so it counts with the issues; receipts and
# dispatches keep their own side. Everything else — transfers, corrections,
# adjustments — is ``other``.
_RECEIPT_TYPES = tuple(
    sorted(t for t in (*dt.ALL_TYPES, *dt.LEGACY_MAP) if dt.is_receipt(t))
)
_DISPATCH_TYPES = tuple(
    sorted(
        {t for t in (*dt.ALL_TYPES, *dt.LEGACY_MAP) if dt.is_dispatch(t)} | {dt.SCRAP}
    )
)
_DIRECTION_ORDER: tuple[Literal['in', 'out', 'other'], ...] = ('in', 'out', 'other')
# Rows per page the register serves. The window can hold a year of
# a busy warehouse; the rows endpoint is the only thing that must not try to
# render it in one answer.
DEFAULT_ROWS_LIMIT = 50

# One ``GROUP BY`` row's money: currency, net, tax, gross. A bucket with a
# currency but no figure still counts — two currencies make the scope
# multi-currency, and the split has to say so.
_CurrencyBucket = tuple[str | None, Decimal | None, Decimal | None, Decimal | None]


def _direction_column() -> ColumnElement[str]:
    """The side of the register a document's money belongs to."""
    return case(
        (Document.type.in_(_RECEIPT_TYPES), 'in'),
        (Document.type.in_(_DISPATCH_TYPES), 'out'),
        else_='other',
    )


def _asked_status(status_filter: str | None) -> str | None:
    """The status a caller narrows the register to; ``None`` for all of it."""
    asked = (status_filter or '').upper()
    return asked if asked in _VALID_STATUSES else None


def _counted(status_filter: str | None) -> ColumnElement[bool]:
    """Whether a listed document's money is in the totals.

    Only a completed document is money in the books; a status asked for by
    name is totalled as asked.
    """
    counted = _asked_status(status_filter) or DocumentStatus.COMPLETED.value
    return Document.status == counted


def _window_conditions(
    org_id: UUID,
    date_from: date,
    date_to: date,
    doc_type: str | None,
    status_filter: str | None,
    partner_id: UUID | None,
    location_id: UUID | None,
    filed_on: ColumnElement[Any],
    number: str | None = None,
) -> list[Any]:
    asked = _asked_status(status_filter)

    # A document an Undo reversed, and the reversal it wrote, are not in
    # force: the stock is back where it was, and the register totals the
    # books are closed from must not count either. Imported here because the
    # document query service already reads this module's date column.
    from .document_query_service import not_undone_conditions, number_matches

    # A number names its document whenever it was filed, so a search by one
    # reads every date instead of the window.
    searched = (number or '').strip()
    period = (
        [number_matches(searched)]
        if searched
        else [filed_on >= date_from, filed_on <= date_to]
    )

    conditions: list[Any] = [
        Document.organization_id == org_id,
        *period,
        # Every number handed out is accounted for, whatever became of it. A
        # draft that never drew one leaves no gap to explain.
        Document.status == asked if asked else has_register_number(),
        *not_undone_conditions(),
    ]
    if doc_type:
        conditions.append(Document.type == doc_type.upper())
    if partner_id:
        conditions.append(Document.partner_id == partner_id)
    if location_id:
        conditions.append(
            (Document.source_location_id == location_id)
            | (Document.target_location_id == location_id)
        )
    return conditions


def document_date_column(zone: str) -> ColumnElement[Any]:
    """The date a document is *for* — the one date the module files it under.

    ``scheduled_date`` is what the period guard closes on and what the cost
    layers queue by; an undated document falls back to the organization's day
    of ``created_at``, the moment somebody typed it in. The register used the
    server's UTC day for the second, so a delivery entered on 2 January and
    dated to 31 December belonged to December for the books and to January
    for the register, and one typed after local midnight in Warsaw belonged
    to the month before for the guard and the day after for the register.
    One date, asked once, and the same one the guard asks — and the same one
    the plain list filters and sorts by, so a range asked of the list and of
    the register names the same documents.
    """
    return document_day_column(zone)


async def _partner_names_async(
    db: AsyncSession, org_id: UUID, conditions: list[Any]
) -> dict[UUID, str]:
    """The names of the partners the window of documents names."""
    partner_ids = {
        partner_id
        for partner_id in (
            await db.scalars(
                select(Document.partner_id)
                .where(*conditions, Document.partner_id.is_not(None))
                .distinct()
            )
        ).all()
        if partner_id is not None
    }
    return await core_api.queries.get_partner_display_names_async(
        db, org_id, partner_ids
    )


async def _location_names_async(
    db: AsyncSession, org_id: UUID, conditions: list[Any]
) -> dict[UUID, str]:
    """The names of the shelves the window of documents moves between.

    Both foreign keys point at the same table, so their ids are asked in one
    read; the map is what lets a grouping or a row print the name without a
    join to Core's table.
    """
    source_ids = (
        select(Document.source_location_id)
        .where(*conditions, Document.source_location_id.is_not(None))
        .distinct()
    )
    target_ids = (
        select(Document.target_location_id)
        .where(*conditions, Document.target_location_id.is_not(None))
        .distinct()
    )
    location_ids = {
        location_id
        for location_id in (await db.scalars(source_ids.union(target_ids))).all()
        if location_id is not None
    }
    return await core_api.queries.get_storage_display_names_async(
        db, org_id, location_ids
    )


def _name_lookup(column: Any, names: dict[UUID, str]) -> ColumnElement[Any]:
    """A ``CASE`` naming each id, or ``NULL`` when the map is empty.

    The map is small — the ids of one register window — and it is what the
    grouping expression reads instead of a joined Core table.
    """
    if not names:
        return null()
    return case(*[(column == name_id, name) for name_id, name in names.items()])


def _group_column(
    group_by: str,
    partner_names: dict[UUID, str],
    location_names: dict[UUID, str],
    filed_on: ColumnElement[Any],
) -> ColumnElement[Any]:
    """The SQL expression whose value is a group's key.

    A location group is keyed by the place's id, since two places may share a
    name; every other key is also the group's label. The grouping happens in
    the database, not in Python after every row is fetched; the expression
    does it so the sums describe the whole window while the rows stay a page.
    ``partner`` reads the frozen snapshot first and falls back to the live
    partner — the same order ``_row`` uses for its column.
    """
    if group_by == 'month':
        return func.to_char(filed_on, 'YYYY-MM')
    if group_by == 'partner':
        return func.coalesce(
            Document.partner_snapshot['name'].as_string(),
            _name_lookup(Document.partner_id, partner_names),
        )
    if group_by == 'location':
        # Only the places that can be named: a document into one that cannot
        # is filed under where it left from.
        keys = {location_id: str(location_id) for location_id in location_names}
        return func.coalesce(
            _name_lookup(Document.target_location_id, keys),
            _name_lookup(Document.source_location_id, keys),
        )
    # An ORM column IS a column element; mypy's plugin narrows the attribute
    # to its own type and cannot see that.
    return Document.type  # type: ignore[return-value]


def _fold_currency_totals(
    buckets: list[_CurrencyBucket],
) -> tuple[
    Decimal | None,
    Decimal | None,
    Decimal | None,
    str | None,
    list[RegisterCurrencyTotal],
]:
    """sums must never cross currencies — now over aggregated tuples.

    One tuple per (group, currency) arrives from the SQL ``GROUP BY``, so a
    grouped window carries one tuple per GROUP for the same currency — and
    the window summary answers per currency, not per group. Same-currency
    tuples therefore merge into one bucket here, so three type groups of PLN make
    one PLN entry in the summary, the React list above keys one child "PLN", and
    the window total reads as one amount. A bucket with a currency counts even
    when it sums to nothing (two currencies make the scope multi-currency),
    while a bucket with neither a currency nor a figure is not a currency
    at all.
    """
    merged: dict[str | None, list[Decimal | None]] = {}
    for cur, net, tax, gross in buckets:
        if cur is None and net is None and tax is None and gross is None:
            continue
        slot = merged.setdefault(cur, [None, None, None])
        for index, value in enumerate((net, tax, gross)):
            if value is None:
                continue
            current = slot[index]
            slot[index] = value if current is None else current + value
    totals = [
        RegisterCurrencyTotal(
            currency=cur, total_net=net, total_tax=tax, total_gross=gross
        )
        for cur, (net, tax, gross) in sorted(
            merged.items(), key=lambda item: item[0] or ''
        )
    ]
    if len(totals) == 1:
        only = totals[0]
        return only.total_net, only.total_tax, only.total_gross, only.currency, totals
    return None, None, None, None, totals


def _direction_totals(
    buckets: dict[str, list[_CurrencyBucket]],
    counts: dict[str, int],
) -> list[RegisterDirectionTotal]:
    """One line per side of the money, in the order the reader expects.

    The summary and each group split their money the same way, so the answer
    a card states and the answer a group header states agree line for line.
    """
    totals: list[RegisterDirectionTotal] = []
    for direction in _DIRECTION_ORDER:
        if direction not in buckets:
            continue
        net, tax, gross, currency, by_currency = _fold_currency_totals(
            buckets[direction]
        )
        totals.append(
            RegisterDirectionTotal(
                direction=direction,
                document_count=counts[direction],
                total_net=net,
                total_tax=tax,
                total_gross=gross,
                currency=currency,
                totals_by_currency=by_currency,
            )
        )
    return totals


async def get_register_summary_async(
    db: AsyncSession,
    org_id: UUID,
    date_from: date,
    date_to: date,
    doc_type: str | None,
    status_filter: str | None,
    partner_id: UUID | None,
    location_id: UUID | None,
    group_by: str,
    number: str | None = None,
) -> RegisterResponse:
    """Groups and totals over the whole window — no document rows.

    With ``number`` they are over the documents whose number holds it, of
    any date.

    The window is summed in the database, so the answer and the DOM it feeds
    do not grow with the window. The sums still describe the whole window,
    but one tuple per (group, currency) is all that crosses the wire.
    """
    if group_by not in _VALID_GROUP_BY:
        group_by = 'type'

    tz = await core_api.organizations.timezone_async(db, org_id)
    filed_on = document_date_column(zone_name(tz))
    conditions = _window_conditions(
        org_id,
        date_from,
        date_to,
        doc_type,
        status_filter,
        partner_id,
        location_id,
        filed_on,
        number,
    )
    partner_names = (
        await _partner_names_async(db, org_id, conditions)
        if group_by == 'partner'
        else {}
    )
    location_names = (
        await _location_names_async(db, org_id, conditions)
        if group_by == 'location'
        else {}
    )
    group_col = _group_column(group_by, partner_names, location_names, filed_on)
    direction_col = _direction_column()
    counted = _counted(status_filter)
    # A document outside the totals brings no currency either, or a cancelled
    # one in another money would split a window it adds nothing to.
    currency_col = case((counted, Document.currency))

    result = await db.execute(
        select(
            group_col.label('gkey'),
            currency_col.label('currency'),
            direction_col.label('direction'),
            func.count().label('listed'),
            func.count().filter(counted).label('doc_count'),
            func.sum(Document.total_net).filter(counted).label('net'),
            func.sum(Document.total_tax).filter(counted).label('tax'),
            func.sum(Document.total_gross).filter(counted).label('gross'),
        )
        .where(*conditions)
        .group_by(group_col, currency_col, direction_col)
    )
    agg_rows = result.all()

    buckets_by_key: dict[str, list[_CurrencyBucket]] = {}
    counts: dict[str, int] = {}
    not_counted: dict[str, int] = {}
    labels: dict[str, str | None] = {}
    direction_buckets: dict[str, list[_CurrencyBucket]] = {}
    direction_counts: dict[str, int] = {}
    group_direction_buckets: dict[str, dict[str, list[_CurrencyBucket]]] = {}
    group_direction_counts: dict[str, dict[str, int]] = {}
    for row in agg_rows:
        # A NULL group (no partner / no location) keeps its anonymous key so
        # the frontend can name the absence; the label stays None.
        key = row.gkey if row.gkey is not None else _NO_VALUE_KEY
        labels[key] = (
            location_names[UUID(row.gkey)]
            if group_by == 'location' and row.gkey is not None
            else row.gkey
        )
        bucket = (row.currency, row.net, row.tax, row.gross)
        buckets_by_key.setdefault(key, []).append(bucket)
        counts[key] = counts.get(key, 0) + row.listed
        not_counted[key] = not_counted.get(key, 0) + row.listed - row.doc_count
        if not row.doc_count:
            continue
        direction_buckets.setdefault(row.direction, []).append(bucket)
        direction_counts[row.direction] = (
            direction_counts.get(row.direction, 0) + row.doc_count
        )
        group_buckets = group_direction_buckets.setdefault(key, {})
        group_buckets.setdefault(row.direction, []).append(bucket)
        group_counts = group_direction_counts.setdefault(key, {})
        group_counts[row.direction] = group_counts.get(row.direction, 0) + row.doc_count

    groups: list[RegisterGroup] = []
    window_buckets: list[_CurrencyBucket] = []
    # By what the reader sees; the key only settles the order of namesakes.
    for key in sorted(buckets_by_key, key=lambda k: (labels[k] or '', k)):
        buckets = buckets_by_key[key]
        net, tax, gross, currency, by_currency = _fold_currency_totals(buckets)
        groups.append(
            RegisterGroup(
                key=key,
                label=labels[key],
                document_count=counts[key],
                documents_not_counted=not_counted[key],
                total_net=net,
                total_tax=tax,
                total_gross=gross,
                currency=currency,
                totals_by_currency=by_currency,
                totals_by_direction=_direction_totals(
                    group_direction_buckets.get(key, {}),
                    group_direction_counts.get(key, {}),
                ),
            )
        )
        window_buckets.extend(buckets)

    net, tax, gross, currency, by_currency = _fold_currency_totals(window_buckets)
    totals_by_direction = _direction_totals(direction_buckets, direction_counts)
    # Whether the register has anything to put in a carrier column at all.
    # Asked over the same window as the rows, so a column shown here is one
    # some row under it can fill.
    has_shipments = bool(
        await db.scalar(
            select(func.count())
            .select_from(DocumentShipment)
            .join(Document, Document.id == DocumentShipment.document_id)
            .where(DocumentShipment.organization_id == org_id, *conditions)
        )
    )
    scrap_documents = await db.scalar(
        select(func.count())
        .select_from(Document)
        .where(*conditions, counted, Document.type == dt.SCRAP)
    )
    profile = await get_profile(db, org_id)
    documents_without_value = (
        await db.scalar(
            select(func.count())
            .select_from(Document)
            .where(
                *conditions,
                counted,
                Document.total_net.is_(None),
                Document.type.in_(_VALUE_TYPES),
            )
        )
        if profile is not None and profile.value_tracking_enabled
        else 0
    )
    summary = RegisterSummary(
        total_documents=sum(counts.values()),
        documents_not_counted=sum(not_counted.values()),
        total_net=net,
        total_tax=tax,
        total_gross=gross,
        currency=currency,
        totals_by_currency=by_currency,
        totals_by_direction=totals_by_direction,
        has_shipments=has_shipments,
        scrap_documents=scrap_documents or 0,
        documents_without_value=documents_without_value or 0,
    )

    return RegisterResponse(
        date_from=date_from,
        date_to=date_to,
        group_by=group_by,
        groups=groups,
        summary=summary,
    )


async def get_register_rows_async(
    db: AsyncSession,
    org_id: UUID,
    date_from: date,
    date_to: date,
    doc_type: str | None,
    status_filter: str | None,
    partner_id: UUID | None,
    location_id: UUID | None,
    group_by: str,
    group_key: str,
    offset: int,
    limit: int,
    number: str | None = None,
) -> PaginatedResponse[RegisterDocumentRow]:
    """One group's documents, one page at a time.

    Always inside a single group and always ordered the way the register
    reads (oldest first) — the sums above stay true for the whole window,
    this is only the page under them.
    """
    if group_by not in _VALID_GROUP_BY:
        group_by = 'type'

    tz = await core_api.organizations.timezone_async(db, org_id)
    filed_on = document_date_column(zone_name(tz))
    conditions = _window_conditions(
        org_id,
        date_from,
        date_to,
        doc_type,
        status_filter,
        partner_id,
        location_id,
        filed_on,
        number,
    )
    partner_names = await _partner_names_async(db, org_id, conditions)
    location_names = await _location_names_async(db, org_id, conditions)
    group_col = _group_column(group_by, partner_names, location_names, filed_on)
    if group_key == _NO_VALUE_KEY and group_by in ('partner', 'location'):
        conditions.append(group_col.is_(None))
    else:
        conditions.append(group_col == group_key)

    rows_stmt = (
        select(Document)
        .where(*conditions)
        # Oldest first by the date the register is about; the write time
        # breaks ties so a page boundary lands in the same place twice.
        .order_by(filed_on.asc(), Document.created_at.asc())
    )
    docs, total = await paginate_async(db, rows_stmt, limit=limit, offset=offset)
    await attach_shipments_async(db, org_id, docs)
    counted = _asked_status(status_filter) or DocumentStatus.COMPLETED.value

    return PaginatedResponse[RegisterDocumentRow].from_slice(
        [_row(doc, partner_names, location_names, tz, counted) for doc in docs],
        offset=offset,
        limit=limit,
        total=total,
    )


def _row(
    doc: Document,
    partner_names: dict[UUID, str],
    location_names: dict[UUID, str],
    tz: tzinfo,
    counted: str,
) -> RegisterDocumentRow:
    partner_name: str | None = None
    if doc.partner_snapshot and isinstance(doc.partner_snapshot, dict):
        partner_name = doc.partner_snapshot.get('name')
    if not partner_name and doc.partner_id:
        partner_name = partner_names.get(doc.partner_id)

    shipment = getattr(doc, 'shipment', None)
    # The column a reader adds up has to reach the total above it.
    in_totals = doc.status == counted

    return RegisterDocumentRow(
        id=doc.id,
        number=doc.number,
        type=doc.type,
        status=doc.status,
        # The date it is filed under, so the row cannot show one outside
        # the window that returned it.
        date=doc.scheduled_date or local_day(doc.created_at, tz),
        partner_name=partner_name,
        source_location_id=doc.source_location_id,
        target_location_id=doc.target_location_id,
        source_location_name=(
            location_names.get(doc.source_location_id)
            if doc.source_location_id
            else None
        ),
        target_location_name=(
            location_names.get(doc.target_location_id)
            if doc.target_location_id
            else None
        ),
        total_net=doc.total_net if in_totals else None,
        total_tax=doc.total_tax if in_totals else None,
        total_gross=doc.total_gross if in_totals else None,
        currency=doc.currency,
        carrier=shipment.carrier if shipment is not None else None,
        tracking_number=shipment.tracking_number if shipment is not None else None,
        tracking_url=shipment.tracking_url if shipment is not None else None,
    )


async def get_register_csv(
    db: AsyncSession,
    org_id: UUID,
    date_from: date,
    date_to: date,
    doc_type: str | None,
    status_filter: str | None,
    partner_id: UUID | None,
    location_id: UUID | None,
    number: str | None = None,
) -> str:
    """The export stays the one way to get everything.

    It queries its own rows rather than reading the register's groups, so no page
    limit touches it.

    It reads only the columns it prints: a whole ``Document`` brings every
    line, product, partner and user through its relations, none of which the
    file shows. A reversed range is refused here and not on the screen's own
    reads, whose answers stay empty while somebody is typing the two dates.
    """
    if date_from > date_to and not (number or '').strip():
        raise ServiceRejectionError('register_date_from_after_date_to')
    tz = await core_api.organizations.timezone_async(db, org_id)
    filed_on = document_date_column(zone_name(tz))
    conditions = _window_conditions(
        org_id,
        date_from,
        date_to,
        doc_type,
        status_filter,
        partner_id,
        location_id,
        filed_on,
        number,
    )
    partner_names = await _partner_names_async(db, org_id, conditions)
    location_names = await _location_names_async(db, org_id, conditions)
    counted = _counted(status_filter)
    result = await db.execute(
        select(
            Document.number,
            Document.type,
            filed_on.label('filed_on'),
            Document.partner_snapshot['name'].as_string().label('frozen_partner'),
            Document.partner_id,
            Document.source_location_id,
            Document.target_location_id,
            case((counted, Document.total_net)).label('total_net'),
            case((counted, Document.total_tax)).label('total_tax'),
            case((counted, Document.total_gross)).label('total_gross'),
            Document.currency,
            Document.status,
        )
        .where(*conditions)
        .order_by(filed_on.asc(), Document.created_at.asc())
    )

    return rows_to_csv(
        words.headers(),
        (
            (
                row.number,
                words.type_word(row.type),
                row.filed_on.strftime('%Y-%m-%d'),
                row.frozen_partner or partner_names.get(row.partner_id) or '',
                location_names.get(row.source_location_id) or '',
                location_names.get(row.target_location_id) or '',
                words.amount(row.total_net),
                words.amount(row.total_tax),
                words.amount(row.total_gross),
                row.currency or '',
                status_word(row.status),
            )
            for row in result
        ),
    )
