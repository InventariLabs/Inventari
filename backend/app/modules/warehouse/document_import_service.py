from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any, SupportsInt
from uuid import UUID

import pandas as pd
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import (
    NotFoundException,
    ServiceRejectionError,
    is_reader_facing_value_error,
    refusal_row,
)
from app.core.file_import import PREVIEW_ROWS, dates_as_stored
from app.core.import_sheet import (
    PASTE_DELIMITERS,
    SheetColumns,
    read_csv_sheet,
    read_rows,
    refuse_beyond_row_cap,
    sku_from_cell,
)
from app.core.logging import get_logger
from app.core.module_sdk import refused_rows_file
from app.core.public_api import core_api
from app.core.uom_resolver import UomResolverAsync

from . import document_types as dt
from ._import_line_builder import _build_document_line, _extract_string
from ._types import ImportedLines, PastedPreview, UnstockedRow
from .models import Document, DocumentLine

logger = get_logger(__name__)

#: The name the refused rows of pasted text come back under.
_PASTED_FILENAME = 'pasted-rows.csv'


def parse_pasted_text(text: str) -> pd.DataFrame:
    """Parse pasted clipboard text (Excel/Sheets) into a DataFrame.

    Reads through the core's tolerant CSV reader (delimiter picked from the
    header's shape, clipboard-first: tab, then semicolon, then comma — a
    paste from a spreadsheet is tabs, and the comma inside a header cell
    ("Name, full") is part of the name), skips blank lines, strips
    surrounding whitespace from each cell, and normalises NaN to None.
    Returns an empty DataFrame (no columns) when the input is blank. A
    paste past the row cap is refused with the same words the file upload
    refuses it.
    """
    if not text or not text.strip():
        return pd.DataFrame()

    normalised = text.replace('\r\n', '\n').replace('\r', '\n')
    lines = [line for line in normalised.split('\n') if line.strip()]
    if not lines:
        return pd.DataFrame()

    try:
        df = read_csv_sheet(
            '\n'.join(lines).encode('utf-8'), delimiters=PASTE_DELIMITERS
        )
    except (pd.errors.ParserError, ValueError, OSError) as e:
        logger.warning('Pasted text unreadable: %s', e)
        raise ServiceRejectionError('pasted_text_unreadable') from e

    df = df.where(pd.notnull(df), None)
    refuse_beyond_row_cap(len(df))
    str_cols = df.select_dtypes(include=['object']).columns
    for col in str_cols:
        df[col] = df[col].map(lambda v: v.strip() if isinstance(v, str) else v)
    return df


async def analyze_pasted_text(text: str) -> PastedPreview:
    """Analyse pasted text and return the same shape as :func:`analyze_import_file`.

    The frontend reuses the same preview UI for file uploads and pasted text,
    so the response contract (``headers`` / ``preview_rows`` /
    ``preview_rows_as_written`` / ``total_rows``) must match exactly. The
    preview rides in two readings as it does for a file: the day a date
    column will be stored, and the cells as they were pasted.
    """
    df = parse_pasted_text(text)
    if df.empty:
        return {
            'headers': [],
            'preview_rows': [],
            'preview_rows_as_written': [],
            'total_rows': 0,
        }

    head = df.head(PREVIEW_ROWS)
    preview_df = dates_as_stored(df, head)
    return {
        'headers': [str(c) for c in df.columns],
        'preview_rows': preview_df.fillna('').to_dict(orient='records'),
        'preview_rows_as_written': head.fillna('').to_dict(orient='records'),
        'total_rows': len(df),
    }


def _row_number(index: SupportsInt) -> int:
    """The row as the import preview numbers it: data rows from 1, no header.

    One numbering for the whole import screen — the preview the reader
    chooses the mapping on, and the refusals the result screen lists.
    """
    return int(index) + 1


async def _acquire_document_import_lock(db: AsyncSession, doc_id: UUID) -> None:
    """Hold a transaction-scoped advisory lock so concurrent imports serialize."""
    await acquire_advisory_lock(db, f'document_import:{doc_id}')


async def _load_draft_document_or_raise(
    db: AsyncSession, doc_id: UUID, org_id: UUID
) -> Document:
    """Fetch the document, or raise 404/400 when not found or not in DRAFT status.

    The document is read under its row lock, the one a confirm takes:
    lines pasted while a confirm is in flight wait for it, and are refused
    once the document has left draft.
    """
    doc = (
        await db.execute(
            select(Document)
            .where(Document.id == doc_id, Document.organization_id == org_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if doc is None:
        raise NotFoundException('document')
    if doc.status != 'DRAFT':
        raise ServiceRejectionError('import_only_draft')
    return doc


def _text_or_none(value: object) -> str | None:
    return str(value) if value is not None else None


def _build_import_response(
    imported: int,
    matched: int,
    unmatched: int,
    stubs_created: int,
    errors: list[dict[str, Any]],
    created_lines: list[DocumentLine],
    no_stock: list[UnstockedRow],
    refused_file: dict[str, str] | None,
) -> ImportedLines:
    """Compose the response body for the import call.

    A line carries everything the line form holds, so the create form can
    take the lines of an import it read before any document existed.
    """
    return {
        'imported': imported,
        'matched': matched,
        'unmatched': unmatched,
        'stubs_created': stubs_created,
        'failed': len(errors),
        'errors': errors[:10],
        'refused_file': refused_file,
        'no_stock': no_stock,
        'lines': [
            {
                'id': str(line.id),
                'name': line.name,
                'brand': line.brand,
                'barcode': line.barcode,
                'quantity': str(line.quantity),
                'product_template_id': _text_or_none(line.product_template_id),
                'product_name': (line.product_snapshot or {}).get('name'),
                'item_id': _text_or_none(line.item_id),
                'uom_id': _text_or_none(line.uom_id),
                'unit_price': _text_or_none(line.unit_price),
                'tax_rate': _text_or_none(line.tax_rate),
                'batch_number': line.batch_number,
                'expiry_date': line.expiry_date,
            }
            for line in created_lines
        ],
    }


async def _name_the_stock_record(
    db: AsyncSession,
    org_id: UUID,
    line: DocumentLine,
    source_location_id: UUID | None,
    partner_id: UUID | None = None,
) -> bool:
    """Give a line that takes goods off a shelf the record it will take from.

    Confirmation refuses a dispatch, issue, transfer or scrap line naming
    only a product, so import gives each such line its record, and a document
    built from a sheet confirms. The record is the first one the
    draw would take: on the document's source shelf (every shelf when it
    names none), in the product's removal strategy's order, among the stock
    nobody has reserved, whoever owns it — the scope the dispatch itself
    takes in, a zone's places at a partner other than *partner_id* left out.
    Returns False when there is nothing free to name.
    """
    if line.product_template_id is None:
        return False
    # A zone names the shelves under it as the place to draw from.
    shelves = (
        await core_api.locations.zone_shelves_async(
            db, org_id, source_location_id, serving_partner_id=partner_id
        )
        if source_location_id is not None
        else []
    )
    among = shelves if len(shelves) > 1 else None
    plan = await core_api.stock.plan_draw_async(
        db,
        org_id,
        line.product_template_id,
        None if among is not None else source_location_id,
        None,
        any_owner=True,
        by_record=True,
        among_shelves=among,
    )
    if not plan:
        return False
    line.item_id = plan[0].record_id
    return True


async def _maybe_create_stub_for_line(
    db: AsyncSession,
    org_id: UUID,
    line: DocumentLine,
    barcode: str | None,
    user_id: UUID | None = None,
    *,
    sku: str | None = None,
    need_barcode: bool = True,
) -> bool:
    """If the line is unmatched, create a stub template via
    ``quick_create_stub_async`` and attach it. Returns True if a stub was
    created (line.product_template_id is now populated).

    With ``need_barcode`` a row without one stays unmatched — the option the
    document import offers is worded around barcodes. Opening stock turns it
    off: every row must end with a product, or posting the draft puts goods on
    the shelf that no movement and no cost layer has heard of.

    The stub is the row's own product: it keeps the row's SKU and is kept in
    the unit the row is written in, so its line converts to the stock unit.
    """
    if line.product_template_id is not None:
        return False
    # _build_document_line refuses rows whose name is missing, so a persisted
    # line.name should be a real string at runtime. Guard anyway to keep
    # mypy happy (line.name: Mapped[str | None]).
    if not line.name or (need_barcode and not barcode):
        return False
    from .product_stub_service import quick_create_stub_async

    template = await quick_create_stub_async(
        db, org_id, line.name, barcode, user_id, sku=sku, uom_id=line.uom_id
    )
    line.product_template_id = template.id
    # Populate snapshot from the freshly created stub so downstream renders
    # show the resolved product (rather than the bare free-text row).
    line.product_snapshot = {
        'name': template.name,
        'brand': template.brand,
        'barcode': template.barcode,
        'uom_id': str(template.uom_id) if template.uom_id else None,
        'uom_symbol': None,
        'image_url': template.image_url,
    }
    # Mirror what _resolve_template_for_barcode returned for matched rows so
    # totals/value calculations see consistent data.
    if template.uom_id and not line.uom_id:
        line.uom_id = template.uom_id
    return True


async def _refuse_a_unit_the_product_cannot_take(
    db: AsyncSession, org_id: UUID, line: DocumentLine
) -> None:
    """Refuse the row whose unit does not convert to its product's stock unit.

    Every posting converts the line into the stock unit, and the document
    detail does too: a line that cannot would leave a draft nobody can read.
    The refusal names both units and rides the row, like any other the sheet
    holds.
    """
    # The line already in the card's own unit (a row that named none) needs
    # no conversion: the card's unit rides on the line's snapshot.
    card_unit = (line.product_snapshot or {}).get('uom_id')
    if line.uom_id is None or str(line.uom_id) == card_unit:
        return
    await core_api.uoms.to_stock_uom_async(
        db, org_id, line.product_template_id, Decimal('1'), line.uom_id
    )


async def _lines_from_rows(
    db: AsyncSession,
    org_id: UUID,
    df: pd.DataFrame,
    column_mapping: dict[str, str],
    *,
    doc_type: str,
    source_location_id: UUID | None,
    partner_id: UUID | None = None,
    doc_id: UUID | None,
    first_line_number: int,
    create_stubs_for_unmatched: bool,
    stubs_need_barcode: bool = True,
    user_id: UUID | None,
    filename: str,
) -> ImportedLines:
    """Build a line from every row and report what became of each.

    With *doc_id* the lines join that document's session; without one they
    are only read back, for a form that has no document yet. A refused row
    leaves nothing behind and comes back in a file named after *filename*.
    """
    uom_resolver = UomResolverAsync(db, org_id)
    sheet = SheetColumns(df)
    needs_stock_row = dt.requires_stock_row(doc_type)
    imported = 0
    matched = 0
    unmatched = 0
    stubs_created = 0
    errors: list[dict[str, Any]] = []
    no_stock: list[UnstockedRow] = []
    created_lines: list[DocumentLine] = []

    line_number = first_line_number
    for index, row in df.iterrows():
        founded = False
        without_stock = False
        try:
            # The row is one savepoint: a refusal met late, while its product
            # is being founded, takes the line and the product with it.
            async with db.begin_nested():
                barcode_value = _extract_string(row, column_mapping.get('barcode'))
                sku_value = _extract_string(row, column_mapping.get('sku'))
                line, was_matched = await _build_document_line(
                    db,
                    org_id,
                    doc_id,
                    row,
                    line_number,
                    column_mapping,
                    uom_resolver,
                    sheet,
                    allow_negative_quantity=dt.allows_negative_quantity(doc_type),
                )
                if was_matched:
                    await _refuse_a_unit_the_product_cannot_take(db, org_id, line)
                elif sku_value and create_stubs_for_unmatched:
                    # The row founds a product: its code takes the shape the
                    # product form holds, or the row is refused.
                    sku_value = sku_from_cell(sku_value, column_mapping['sku'])
                if doc_id is not None:
                    db.add(line)
                if not was_matched and create_stubs_for_unmatched:
                    founded = await _maybe_create_stub_for_line(
                        db,
                        org_id,
                        line,
                        barcode_value,
                        user_id,
                        sku=sku_value,
                        need_barcode=stubs_need_barcode,
                    )
                if needs_stock_row:
                    without_stock = not await _name_the_stock_record(
                        db, org_id, line, source_location_id, partner_id
                    )
            created_lines.append(line)
            imported += 1
            matched += was_matched
            stubs_created += founded
            unmatched += not (was_matched or founded)
            if without_stock:
                no_stock.append({'row': _row_number(index), 'name': line.name})
            line_number += 1
        except (ValueError, SQLAlchemyError, InvalidOperation) as e:
            # The number the reader just saw. The mapping step numbers the
            # rows of *data* from 1, so the header is not row 1 and a refusal
            # points at the row the reader sees.
            if isinstance(e, ValueError) and is_reader_facing_value_error(e):
                # A refusal this codebase wrote, in the request's language.
                errors.append(refusal_row(e, row=_row_number(index)))
            else:
                # A library's text (SQL, a decimal's class name) is not the
                # reader's to see: the traceback goes to the log, the row gets
                # the generic sentence.
                logger.exception('Document import row %d failed', _row_number(index))
                errors.append(
                    refusal_row(
                        ServiceRejectionError('internal_error'),
                        row=_row_number(index),
                    )
                )

    if doc_id is not None:
        # Flush so the response carries the created lines' ids; the commit
        # belongs to the caller (AGENTS.md §3, "the caller commits, you flush").
        await db.flush()

    return _build_import_response(
        imported,
        matched,
        unmatched,
        stubs_created,
        errors,
        created_lines,
        no_stock,
        refused_rows_file(df, errors, filename, sheet),
    )


async def import_lines_from_dataframe(
    db: AsyncSession,
    doc_id: UUID,
    df: pd.DataFrame,
    column_mapping: dict[str, str],
    org_id: UUID,
    *,
    create_stubs_for_unmatched: bool = False,
    stubs_need_barcode: bool = True,
    user_id: UUID | None = None,
    filename: str = _PASTED_FILENAME,
) -> ImportedLines:
    """Import lines from an already-parsed DataFrame into a DRAFT document.

    Shared by :func:`import_lines_from_file` (CSV/Excel upload) and
    :func:`import_lines_from_text` (clipboard paste). Acquires the
    per-document import lock, loads the draft, iterates rows building
    DocumentLines, and flushes — the caller owns the commit, so the lines
    compose with whatever else the caller is writing (the opening-stock
    import in particular is one unit of work, not this import plus a
    second transaction for whose value the draft waits).

    When ``create_stubs_for_unmatched`` is True, unmatched rows that carry a
    barcode auto-create a stub ProductTemplate via quick_create_stub_async
    and are imported as matched.
    """
    await _acquire_document_import_lock(db, doc_id)
    doc = await _load_draft_document_or_raise(db, doc_id, org_id)
    return await _lines_from_rows(
        db,
        org_id,
        df,
        column_mapping,
        doc_type=doc.type,
        source_location_id=doc.source_location_id,
        partner_id=doc.partner_id,
        doc_id=doc_id,
        first_line_number=len(doc.lines) + 1,
        create_stubs_for_unmatched=create_stubs_for_unmatched,
        stubs_need_barcode=stubs_need_barcode,
        user_id=user_id,
        filename=filename,
    )


async def read_lines_for_new_document(
    db: AsyncSession,
    org_id: UUID,
    df: pd.DataFrame,
    column_mapping: dict[str, str],
    *,
    doc_type: str,
    source_location_id: UUID | None,
    create_stubs_for_unmatched: bool = False,
    user_id: UUID | None = None,
    filename: str = _PASTED_FILENAME,
) -> ImportedLines:
    """Read the rows into lines for a document still being written.

    The create form had no import at all: import wrote into a saved draft,
    and a draft cannot be saved without a line — so an order arriving as a
    spreadsheet was typed in by hand. The lines come back for the form to
    hold beside the ones typed; nothing is written but the stubs the caller
    asked for, and the document is saved the way any other is.

    A type that takes from a source shelf is refused without one: every
    record a line names stands on it.
    """
    if dt.requires_source(doc_type) and source_location_id is None:
        raise ServiceRejectionError('document_type_requires_source_location')
    return await _lines_from_rows(
        db,
        org_id,
        df,
        column_mapping,
        doc_type=doc_type,
        source_location_id=source_location_id,
        doc_id=None,
        first_line_number=1,
        create_stubs_for_unmatched=create_stubs_for_unmatched,
        user_id=user_id,
        filename=filename,
    )


async def import_lines_from_file(
    db: AsyncSession,
    doc_id: UUID,
    file_content: bytes,
    filename: str,
    column_mapping: dict[str, str],
    org_id: UUID,
    *,
    create_stubs_for_unmatched: bool = False,
    user_id: UUID | None = None,
) -> ImportedLines:
    """Import lines from a CSV/Excel file into a DRAFT document."""
    df = read_rows(file_content, filename)
    return await import_lines_from_dataframe(
        db,
        doc_id,
        df,
        column_mapping,
        org_id,
        create_stubs_for_unmatched=create_stubs_for_unmatched,
        user_id=user_id,
        filename=filename,
    )


async def import_lines_from_text(
    db: AsyncSession,
    doc_id: UUID,
    text: str,
    column_mapping: dict[str, str],
    org_id: UUID,
    *,
    create_stubs_for_unmatched: bool = False,
    user_id: UUID | None = None,
) -> ImportedLines:
    """Import lines from pasted clipboard text into a DRAFT document.

    Parses the text with :func:`parse_pasted_text` (auto-detected delimiter)
    and delegates to :func:`import_lines_from_dataframe`. Raises HTTPException
    (400) when the text is empty or unparseable.
    """
    df = parse_pasted_text(text)
    if df.empty:
        raise ServiceRejectionError('paste_empty')
    return await import_lines_from_dataframe(
        db,
        doc_id,
        df,
        column_mapping,
        org_id,
        create_stubs_for_unmatched=create_stubs_for_unmatched,
        user_id=user_id,
    )
