"""What a typed string is matched against when someone searches for a record.

One predicate for every item search (the items list and its cursor-paginated
twin, the stock summary, the filtered query, the trash), so none misses a code
the others find. A product code can sit on the record or on its template (its
main barcode or a further one), and a scanned one is written to the template,
so the search asks them all.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import ColumnElement, any_, func, or_, select
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import aliased

from app.core.db_utils import (
    SUBSTRING_MIN_LENGTH,
    code_ilike,
    typed_fragment_pattern,
)
from app.models.item import Item
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate


def _own_fields_match(record: type[Item], pattern: str) -> ColumnElement[bool]:
    return or_(
        record.name.ilike(pattern),
        record.brand.ilike(pattern),
        code_ilike(record.barcode, pattern),
        record.label_code.ilike(pattern),
        # Assets are identified by the number on the sticker.
        record.serial_number.ilike(pattern),
    )


def item_matches_text(
    text: str, organization_id: UUID | None = None
) -> ColumnElement[bool]:
    """The record's own fields, plus the product code of its template.

    Asked as a set of record ids with one branch per carrier: each branch uses
    its own trigram indexes, while a single ``OR`` reaching into the template
    can use none and reads every record of every organization.
    *organization_id*, when the caller has it, scopes both branches, so
    neither reads the matches of other organizations.

    One or two letters match the start of each field, as in the product
    picker, because so short a fragment has no trigram to look up. They are
    asked of the row, not as a set (``_matches_a_short_fragment``).
    """
    pattern = typed_fragment_pattern(text)
    if len(text) < SUBSTRING_MIN_LENGTH:
        return _matches_a_short_fragment(text, pattern, organization_id)
    record = aliased(Item)
    own_fields = select(record.id).where(_own_fields_match(record, pattern))
    further_codes = select(ProductBarcode.template_id).where(
        code_ilike(ProductBarcode.barcode, pattern)
    )
    if organization_id is not None:
        further_codes = further_codes.where(
            ProductBarcode.organization_id == organization_id
        )
    by_product_code = select(record.id).where(
        record.template_id.in_(
            select(ProductTemplate.id)
            .where(code_ilike(ProductTemplate.barcode, pattern))
            .union(further_codes)
        )
    )
    if organization_id is not None:
        own_fields = own_fields.where(record.organization_id == organization_id)
        by_product_code = by_product_code.where(
            record.organization_id == organization_id
        )
    return Item.id.in_(own_fields.union(by_product_code))


def _matches_a_short_fragment(
    text: str, pattern: str, organization_id: UUID | None
) -> ColumnElement[bool]:
    """One or two characters, asked of the row itself rather than as a set.

    A letter may begin a tenth of a catalogue, and a set of ids is gathered
    whole before the page keeps fifty. Asked of the row, the planner walks the
    page's order and stops at fifty when the fragment is common, and uses the
    fields' indexes when it is rare.

    That needs the product branch as one small array, so the product code is
    matched whole, as in the picker: its first digits are the country's (every
    Polish EAN begins 590), and a prefix would name most of a catalogue.
    """
    main_codes = select(ProductTemplate.id).where(ProductTemplate.barcode == text)
    further_codes = select(ProductBarcode.template_id).where(
        ProductBarcode.barcode == text
    )
    if organization_id is not None:
        main_codes = main_codes.where(
            ProductTemplate.organization_id == organization_id
        )
        further_codes = further_codes.where(
            ProductBarcode.organization_id == organization_id
        )
    products = main_codes.union(further_codes).subquery()
    return or_(
        _own_fields_match(Item, pattern),
        Item.template_id
        == any_(
            func.array(
                select(products.c.id).scalar_subquery(),
                type_=ARRAY(ProductTemplate.id.type),
            )
        ),
    )
