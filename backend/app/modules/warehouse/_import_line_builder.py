"""Turn one DataFrame row of a document import into a ``DocumentLine``."""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pandas as pd
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import fold_hyphens
from app.core.exceptions import ServiceRejectionError
from app.core.import_sheet import SheetColumns, cell_text
from app.core.logging import get_logger
from app.core.module_sdk import PRICE_MAX, QUANTITY_MAX, stated_quantity
from app.core.public_api import core_api
from app.core.uom_resolver import UomResolverAsync

from .models import DocumentLine

logger = get_logger(__name__)

#: ``DocumentLine.name`` and ``ProductTemplate.name`` are both ``String(255)``.
_NAME_LIMIT = 255


def _extract_string(row: pd.Series, col_name: str | None) -> str | None:
    """A string cell as typed, or None when blank.

    Through the shared cell reader: ``str()`` of a NaN is "nan", which would pass
    for a name, a barcode or a lot; a whole float goes back to its digits, so
    barcodes survive.
    """
    if not col_name:
        return None
    return cell_text(row.get(col_name))


def _extract_decimal(
    row: pd.Series,
    col_name: str | None,
    sheet: SheetColumns,
    *,
    default: Decimal | None = None,
    money: bool = False,
) -> Decimal | None:
    """A decimal cell, or ``default`` when blank.

    A cell that is not a number refuses the row, naming column and cell: a guess
    would put a wrong figure into an opening balance unnoticed. The refusal is a
    translated one, so the whole line is in the reader's language.
    """
    if not col_name:
        return default
    text = cell_text(row.get(col_name))  # None for a blank, NaN included
    if text is None:
        return default
    try:
        return sheet.number(text, col_name, money=money)
    except ValueError as exc:
        raise ServiceRejectionError(
            'import_column_not_a_number', column=col_name, value=text
        ) from exc


def _extract_date(row: pd.Series, col_name: str | None, sheet: SheetColumns) -> Any:
    """A date cell, read as its column writes dates; blank is None.

    Anything else refuses the row, naming column and cell: a dropped expiry would
    go unnoticed.
    """
    if not col_name:
        return None
    val = row.get(col_name)
    text = cell_text(val)
    if text is None:
        return None
    try:
        return sheet.date(val, col_name)
    except (ValueError, TypeError, OSError) as exc:
        logger.debug('Invalid %s value: %s', col_name, text)
        raise ServiceRejectionError(
            'import_date_invalid', column=col_name, value=text
        ) from exc


async def _resolve_template_for_barcode(
    db: AsyncSession, org_id: UUID, barcode: str | None
) -> tuple[UUID | None, dict[str, Any] | None, UUID | None]:
    """``(template_id, product_snapshot, uom_id)`` of the barcode's product, or Nones."""
    if not barcode:
        return None, None, None
    from app.core.barcode import normalize_barcode

    normalized = normalize_barcode(barcode) or barcode
    template = await core_api.product_templates.lookup_by_barcode_async(
        db, org_id, normalized
    )
    if not template:
        return None, None, None
    return (
        template.id,
        {
            'name': template.name,
            'brand': template.brand,
            'barcode': template.barcode,
            'uom_id': str(template.uom_id) if template.uom_id else None,
            'uom_symbol': None,
            'image_url': template.image_url,
        },
        template.uom_id,
    )


def _snapshot_of(template: Any) -> dict[str, Any]:
    return {
        'name': template.name,
        'brand': template.brand,
        'barcode': template.barcode,
        'uom_id': str(template.uom_id) if template.uom_id else None,
        'uom_symbol': None,
        'image_url': template.image_url,
    }


async def _resolve_template(
    db: AsyncSession,
    org_id: UUID,
    *,
    barcode: str | None,
    sku: str | None,
    name: str,
) -> tuple[UUID | None, dict[str, Any] | None, UUID | None]:
    """The product a row names: by barcode, then by SKU, then by its exact name.

    Sheets kept elsewhere rarely carry barcodes, and a row left unmatched would
    post with no product, movement or cost layer.
    """
    found = await _resolve_template_for_barcode(db, org_id, barcode)
    if found[0] is not None:
        return found
    if sku:
        template = await core_api.product_templates.lookup_by_sku_async(db, org_id, sku)
        if template is None:
            # A code is a code whatever case the sheet keeps it in.
            template = await _ranked_exact(db, org_id, sku, field='sku')
        if template is not None:
            return template.id, _snapshot_of(template), template.uom_id
        # The app calls the barcode "Product code", so a column headed "code" is
        # read as the SKU and may hold barcodes.
        found = await _resolve_template_for_barcode(db, org_id, sku)
        if found[0] is not None:
            return found
    template = await _ranked_exact(db, org_id, name, field='name')
    if template is not None:
        return template.id, _snapshot_of(template), template.uom_id
    return None, None, None


async def _ranked_exact(
    db: AsyncSession, org_id: UUID, wanted: str, *, field: str
) -> Any:
    """The template whose *field* equals *wanted* in any letter case, if one does."""
    key = wanted.strip().lower()
    for template in await core_api.product_templates.search_ranked_async(
        db, org_id, wanted, limit=5
    ):
        if (getattr(template, field, None) or '').strip().lower() == key:
            return template
    return None


async def _build_document_line(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID | None,
    row: pd.Series,
    line_number: int,
    column_mapping: dict[str, str],
    uom_resolver: UomResolverAsync,
    sheet: SheetColumns,
    *,
    allow_negative_quantity: bool = False,
) -> tuple[DocumentLine, bool]:
    """One ``DocumentLine`` from a row, and whether a product matched.

    Raises ``ValueError`` when the row cannot be a line (no name, not a number),
    so the caller reports the row instead of skipping it.
    """
    barcode = _extract_string(row, column_mapping.get('barcode'))
    barcode = fold_hyphens(barcode) if barcode else barcode
    sku = _extract_string(row, column_mapping.get('sku'))
    # A "code,quantity" sheet has no name column: the code names the row until
    # the catalogue says what the product is called.
    given_name = _extract_string(row, column_mapping.get('name'))
    name = given_name or sku or barcode
    if not name:
        raise ServiceRejectionError('import_line_name_missing')
    if len(name) > _NAME_LIMIT:
        # The line and a new product stub share this column; the driver's
        # truncation error would reach the reader as "an internal error".
        source = 'name' if given_name else 'sku' if sku else 'barcode'
        raise ServiceRejectionError(
            'import_column_too_long',
            column=column_mapping.get(source),
            limit=_NAME_LIMIT,
        )

    brand = _extract_string(row, column_mapping.get('brand'))
    quantity = _extract_decimal(
        row, column_mapping.get('quantity'), sheet, default=Decimal('1')
    )
    # As the form asks: only a type whose lines are deltas (a correction) may
    # hold a quantity of zero or less.
    if not allow_negative_quantity and quantity is not None and quantity <= 0:
        raise ServiceRejectionError(
            'import_quantity_not_positive',
            column=column_mapping.get('quantity'),
            value=quantity,
        )
    if quantity is not None and abs(quantity) > QUANTITY_MAX:
        raise ServiceRejectionError(
            'item_quantity_above_ceiling',
            quantity=stated_quantity(quantity),
            ceiling=stated_quantity(QUANTITY_MAX),
        )
    # The cell reader again: the resolver takes text, and a numeric blank is NaN.
    uom_id = await uom_resolver.resolve(
        _extract_string(row, column_mapping.get('uom_symbol'))
    )
    unit_price = _extract_decimal(
        row, column_mapping.get('unit_price'), sheet, money=True
    )
    if unit_price is not None and not 0 <= unit_price <= PRICE_MAX:
        column = column_mapping.get('unit_price')
        raise ServiceRejectionError(
            'import_price_invalid',
            column=column,
            value=cell_text(row.get(column)),
        )
    tax_rate = _extract_decimal(row, column_mapping.get('tax_rate'), sheet)
    batch_number = _extract_string(row, column_mapping.get('batch_number'))
    expiry_date = _extract_date(row, column_mapping.get('expiry_date'), sheet)

    (
        product_template_id,
        product_snapshot,
        template_uom_id,
    ) = await _resolve_template(
        db,
        org_id,
        barcode=barcode,
        sku=sku,
        name=name,
    )
    matched = product_template_id is not None
    if not given_name and product_snapshot and product_snapshot.get('name'):
        name = product_snapshot['name']

    if product_snapshot:
        # Backfill brand/uom from the template when the row did not provide them.
        if not brand and product_snapshot.get('brand'):
            brand = product_snapshot['brand']
        if not uom_id and template_uom_id:
            uom_id = template_uom_id

    line = DocumentLine(
        id=uuid4(),
        document_id=doc_id,
        product_template_id=product_template_id,
        name=name,
        brand=brand,
        barcode=barcode,
        quantity=quantity,
        expected_quantity=quantity,
        done_quantity=Decimal('0'),
        uom_id=uom_id,
        unit_price=unit_price,
        tax_rate=tax_rate,
        batch_number=batch_number,
        expiry_date=expiry_date,
        line_number=line_number,
        product_snapshot=product_snapshot,
    )
    return line, matched
