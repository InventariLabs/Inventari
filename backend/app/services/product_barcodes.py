"""The barcodes a product is known by: its own, and the further ones.

The same goods bought from another supplier or in a new package carry another
code. ``ProductTemplate.barcode`` is the code the organization prints;
``ProductBarcode`` rows are the others. Every lookup that asks "which product
is this code?" goes through :func:`names_product`, so that a further code
scans, imports and searches as the same product everywhere.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import ColumnElement, delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.core.barcode import fold_hyphens, is_carton_gtin, normalize_barcode
from app.core.exceptions import ConflictRejectionError, ServiceRejectionError
from app.models.item import Item
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate


def names_product(org_id: UUID, code: str) -> ColumnElement[bool]:
    """Whether *code* is a barcode of the product, main or further.

    The further code is resolved first, as one value (the table's constraint
    allows one row), so the comparison with the product's id uses its index.
    """
    return or_(
        ProductTemplate.barcode == code,
        ProductTemplate.id
        == select(ProductBarcode.template_id)
        .where(ProductBarcode.organization_id == org_id, ProductBarcode.barcode == code)
        .scalar_subquery(),
    )


async def another_product_carries_async(
    db: AsyncSession, org_id: UUID, code: str, template_id: UUID | None = None
) -> bool:
    """Whether a product of the organization other than *template_id* has *code*.

    Two concurrent writes, one placing the code as a main barcode and one as a
    further one, can both pass: no constraint spans the two tables. The lookup
    then answers the product whose main code it is.
    """
    stmt = select(ProductTemplate.id).where(
        ProductTemplate.organization_id == org_id, names_product(org_id, code)
    )
    if template_id is not None:
        stmt = stmt.where(ProductTemplate.id != template_id)
    return await db.scalar(stmt.limit(1)) is not None


async def stays_hyphenated_async(
    db: AsyncSession,
    org_id: UUID,
    held: str,
    sent: str,
    *,
    template_id: UUID | None,
    item_id: UUID | None = None,
) -> bool:
    """Whether *sent* is the *held* code without its hyphens, and is taken.

    A stored ISBN kept its hyphens when its digits already name something else.
    A form sends it back folded, which is no change to the code, so the rest of
    that save must not be refused over it.
    """
    if sent == held or fold_hyphens(held) != sent:
        return False
    worn = await db.scalar(
        select(Item.id)
        .where(
            Item.organization_id == org_id,
            Item.barcode == sent,
            Item.is_deleted.is_(False),
            Item.id.is_distinct_from(item_id),
        )
        .limit(1)
    )
    return worn is not None or await another_product_carries_async(
        db, org_id, sent, template_id
    )


async def _refuse_a_code_not_for_this_product_async(
    db: AsyncSession, org_id: UUID, template: ProductTemplate, code: str
) -> None:
    """Refuse a carton's code, and one that another product or its record has."""
    if is_carton_gtin(code):
        # It would scan as one piece where the carton holds many.
        raise ServiceRejectionError('barcode_is_a_carton_code', barcode=code)
    worn_elsewhere = await db.scalar(
        select(Item.id)
        .where(
            Item.organization_id == org_id,
            Item.barcode == code,
            Item.is_deleted.is_(False),
            Item.template_id.is_distinct_from(template.id),
        )
        .limit(1)
    )
    if worn_elsewhere is not None or await another_product_carries_async(
        db, org_id, code, template.id
    ):
        raise ConflictRejectionError('barcode_in_use', barcode=code)


async def set_extra_barcodes_async(
    db: AsyncSession, org_id: UUID, template: ProductTemplate, codes: Iterable[str]
) -> dict[str, tuple[list[str], list[str]]]:
    """Make *codes* the product's further barcodes, and return what changed.

    The product's main code and a repeated one are left out. Only a code that
    is new here is checked, so a list posted back unchanged always saves.
    """
    before = template.extra_barcodes
    wanted = list(
        dict.fromkeys(
            code
            for raw in codes
            if (code := normalize_barcode(raw)) and code != template.barcode
        )
    )
    held = {fold_hyphens(code): code for code in before}
    for index, code in enumerate(wanted):
        if code in held and await stays_hyphenated_async(
            db, org_id, held[code], code, template_id=template.id
        ):
            wanted[index] = held[code]
    if set(wanted) == set(before):
        return {}
    if template.organization_id != org_id:
        raise ServiceRejectionError('shared_product_edit')
    added = [code for code in wanted if code not in before]
    for code in added:
        await _refuse_a_code_not_for_this_product_async(db, org_id, template, code)
    try:
        async with db.begin_nested():
            await db.execute(
                delete(ProductBarcode).where(
                    ProductBarcode.template_id == template.id,
                    ProductBarcode.barcode.not_in(wanted),
                )
            )
            db.add_all(
                ProductBarcode(
                    organization_id=org_id, template_id=template.id, barcode=code
                )
                for code in added
            )
            await db.flush()
    except IntegrityError as exc:
        # Another request gave the code to another product in the meantime.
        if 'uq_product_barcodes_org_barcode' not in str(exc.orig):
            raise
        raise ConflictRejectionError(
            'barcode_in_use', barcode=', '.join(added)
        ) from exc
    after = [code for code in before if code in wanted] + added
    set_committed_value(template, 'extra_barcodes', after)
    return {'extra_barcodes': (before, after)}
