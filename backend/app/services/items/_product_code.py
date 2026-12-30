"""Which carrier keeps a product code: the record, or its catalogue row.

One answer for the doors that create a record: the scan, the quick-add form,
and the resolver that mints a catalogue row for a product nobody entered yet.
"""

from __future__ import annotations

from typing import Any, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import fold_hyphens
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.services.items._module_owner import resolve_module_owner
from app.services.product_barcodes import another_product_carries_async


def code_belongs_to_the_record(
    item_data: dict[str, Any],
    *,
    card_named: bool = False,
) -> bool:
    """Whether the payload's code describes *this record* rather than its card.

    True in two cases. A card pinned by ``template_id`` was identified before
    the code, so the code says nothing about the product. A ``meta_data``
    namespace a vertical module claims makes the record a *unit*, and its code
    that unit's own tag: the asset tag of one laptop, not the model's number.

    Otherwise (the scan, the quick-add form) the code is a product's EAN and
    is offered to the catalogue row.
    """
    if card_named:
        return True
    return resolve_module_owner(item_data.get('meta_data')) is not None


async def live_record_wearing_async(
    db: AsyncSession,
    org_id: UUID,
    barcode: str,
) -> Item | None:
    """The live record that already wears *barcode*, if there is one.

    Not an edge case: records older than the catalogue code keep theirs on the
    row, in every installation that has them.
    """
    return cast(
        Item | None,
        await db.scalar(
            select(Item).where(
                Item.organization_id == org_id,
                Item.barcode == barcode,
                Item.is_deleted.is_(False),
            )
        ),
    )


async def place_product_code_async(
    db: AsyncSession,
    org_id: UUID,
    item_data: dict[str, Any],
    template: ProductTemplate,
    *,
    card_named: bool = False,
) -> dict[str, tuple[Any, Any]]:
    """Decide which carrier keeps a scanned code, for every door that creates.

    A product's code belongs on its template, where receipts write it and
    scans read it. Copied onto the record as well, it would make the second
    record of the product collide on ``uq_items_org_barcode_active``. The code
    stays on the record when:

    * the template carries a *different* code;
    * it is a *unit's* code (:func:`code_belongs_to_the_record`;
      ``card_named`` says the caller named the card itself), unless the very
      same code is one of the card's, main or further, since a code keeps one
      carrier;
    * a live record of a *different* product already wears it: a second carrier
      would take over the scan's answer and hide the older record, so the
      uniqueness check below refuses it by name. A record of the *same*
      product is no conflict.

    Returns the card's change, so the create path moves the version of the
    records already on the card, as it does for the card's other fields.
    """
    scanned_barcode = item_data.get('barcode')
    if not scanned_barcode:
        return {}

    changes: dict[str, tuple[Any, Any]] = {}
    rides_with_the_record = code_belongs_to_the_record(item_data, card_named=card_named)

    if template.carries_barcode(scanned_barcode):
        item_data.pop('barcode')
    elif (
        not rides_with_the_record
        and template.organization_id == org_id
        and not template.barcode
    ):
        if not await _code_worn_by_another_product_async(
            db, org_id, scanned_barcode, template.id
        ):
            template.barcode = scanned_barcode
            db.add(template)
            item_data.pop('barcode')
            changes['barcode'] = (None, scanned_barcode)

    if item_data.get('barcode'):
        # Only a code left on the record can collide with another record's.
        # The refusal runs after the resolver, so a request that ends here has
        # minted nothing.
        from ._create import _ensure_barcode_unique_async

        await _ensure_barcode_unique_async(db, org_id, item_data['barcode'])
    return changes


async def place_edited_product_code_async(
    db: AsyncSession,
    org_id: UUID,
    item: Item,
    update_data: dict[str, Any],
) -> dict[str, tuple[Any, Any]]:
    """The edit form's door to :func:`place_product_code_async`.

    Receiving and picking scans read only the catalogue row, so a code typed
    for a record that has one goes to the row when the row has none. The row's
    own code sent back unchanged (the form posts its whole state) is no change.
    A code another product's row carries is refused. A module-owned record's
    unit tag, and a code that differs from the row's, stay on the record.

    A further code of the product is not copied onto the record: it takes the
    place of the main one when the row has none, and is no change otherwise.
    One that the same edit takes off the further codes is typed like any other.

    An emptied field clears the product's code too, because the form shows it
    when the record has none and would go on showing it after the save. A
    module-owned record is the exception: emptying its unit tag must not take
    the product's code from the catalogue.

    Returns the row's change, for the audit entry the record's edit writes.
    """
    if 'barcode' not in update_data or item.template_id is None:
        return {}
    code = update_data['barcode']
    if not code:
        return await _clear_product_code_async(db, org_id, item)
    if code == item.barcode:
        return {}
    template = await db.get(ProductTemplate, item.template_id)
    if template is None:
        return {}
    further = update_data.get('extra_barcodes', template.extra_barcodes) or []
    if template.barcode == code or (template.barcode and code in further):
        update_data.pop('barcode')
        return {}

    if await another_product_carries_async(db, org_id, code, template.id):
        from ._create import refuse_taken_barcode

        refuse_taken_barcode(code)

    if not item.barcode and template.barcode and fold_hyphens(template.barcode) == code:
        # The row's own code, stored with its hyphens: it is not a second one.
        update_data.pop('barcode')
        if template.organization_id != org_id:
            return {}
        was, template.barcode = template.barcode, code
        db.add(template)
        return {'barcode': (was, code)}

    if (
        resolve_module_owner(item.meta_data) is not None
        or template.organization_id != org_id
        or template.barcode
    ):
        return {}
    template.barcode = code
    db.add(template)
    update_data.pop('barcode')
    if code in template.extra_barcodes:
        # Writing the list leaves the main code out of it.
        update_data.setdefault('extra_barcodes', template.extra_barcodes)
    return {'barcode': (None, code)}


async def _clear_product_code_async(
    db: AsyncSession,
    org_id: UUID,
    item: Item,
) -> dict[str, tuple[Any, Any]]:
    """Take the code off the record's own catalogue row, when it is the org's."""
    if resolve_module_owner(item.meta_data) is not None:
        return {}
    template = await db.get(ProductTemplate, item.template_id)
    if template is None or template.organization_id != org_id or not template.barcode:
        return {}
    was, template.barcode = template.barcode, None
    db.add(template)
    return {'barcode': (was, None)}


async def _code_worn_by_another_product_async(
    db: AsyncSession,
    org_id: UUID,
    barcode: str,
    template_id: UUID,
) -> bool:
    """True when a live record of a different product already wears *barcode*."""
    carrier = await live_record_wearing_async(db, org_id, barcode)
    return carrier is not None and carrier.template_id != template_id
