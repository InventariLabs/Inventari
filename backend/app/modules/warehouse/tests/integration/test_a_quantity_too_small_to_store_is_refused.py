"""A quantity too small for the product's stock unit is refused in words.

0.4 g of a product kept in kilograms is less than the last decimal stock holds.
Every document that would post it says so, before anything is written.
"""

from __future__ import annotations

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.exceptions import ServiceRejectionError
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.modules.warehouse._document_workflow_transitions import post_new_document
from app.modules.warehouse.schemas import DocumentCreate, DocumentLineCreate

from .test_a_correction_keeps_the_books_on_every_shelf import Scene, scene

__all__ = ['scene']

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


@pytest.mark.parametrize(
    ('doc_type', 'source', 'target'),
    [
        ('IN', None, 'A'),
        ('OUT', 'A', None),
        ('INT', 'A', 'B'),
        ('ADJUSTMENT', 'A', None),
    ],
)
async def test_a_document_in_grams_refuses_what_kilograms_cannot_hold(
    scene: Scene, doc_type: str, source: str | None, target: str | None
) -> None:
    db = scene.db
    units = {
        unit.symbol: unit.id
        for unit in await db.scalars(select(Uom).where(Uom.symbol.in_(['g', 'kg'])))
    }
    template = await db.get(ProductTemplate, scene.template_id)
    assert template is not None
    template.uom_id = units['kg']
    await db.flush()
    _doc, item_id = await scene.receive('1')
    before = await scene.books()

    with pytest.raises(ServiceRejectionError) as refused:
        async with db.begin_nested():
            await post_new_document(
                db,
                scene.organization_id,
                DocumentCreate(
                    type=doc_type,
                    source_location_id=scene.shelves[source] if source else None,
                    target_location_id=scene.shelves[target] if target else None,
                    lines=[
                        DocumentLineCreate(
                            item_id=None if source is None else item_id,
                            product_template_id=scene.template_id,
                            expected_quantity=Decimal('0.4'),
                            uom_id=units['g'],
                        )
                    ],
                ),
                scene.user_id,
            )

    assert refused.value.key == 'stock_quantity_below_precision'
    assert await scene.books() == before
