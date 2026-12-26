"""The demo's label sheet: one A4 of the sandbox's own shelves and products.

Every sandbox is seeded from the same rows, with the same shelf numbers and barcodes, so
the sheet printed from one scans in all of them.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import StorageDTO
from app.core.public_api import core_api
from app.modules.printing.services.print_queue_service import location_labels_async
from app.modules.printing.services.product_label_service import (
    ProductLabel,
    generate_product_label_batch_png,
    symbology,
)

#: Four 50 x 24 mm labels across: an A4 page (210 x 297 mm) holds 48 of them at real
#: size, so the printed bars keep the width a scanner reads.
LABEL_WIDTH_MM = 50.0
LABEL_HEIGHT_MM = 24.0
LABEL_COLUMNS = 4

#: How much of the sandbox the one page carries.
MAX_SHELF_LABELS = 40
PRODUCT_LABELS = 8


async def demo_label_sheet_async(
    db: AsyncSession, organization_id: UUID
) -> tuple[list[ProductLabel], bytes]:
    """The sandbox's label sheet: the labels it prints, and the PNG of them.

    Sandboxes seeded from the same rows answer with the same bytes: the labels carry no
    dates, and their order uses no ids.
    """
    shelves = await _shelf_labels(db, organization_id)
    products = await _product_labels(db, organization_id)
    labels = [*shelves, *products]
    png = generate_product_label_batch_png(
        labels, LABEL_WIDTH_MM, LABEL_HEIGHT_MM, columns=LABEL_COLUMNS
    )
    return labels, png


async def _shelf_labels(db: AsyncSession, organization_id: UUID) -> list[ProductLabel]:
    """The sandbox's shelves: every leaf place under a warehouse, in walk order, at most
    ``MAX_SHELF_LABELS`` of them.

    The walk goes by names from the warehouse down, because ids differ between
    sandboxes. A place whose parent is not one of these rows (a non-internal or archived
    parent) was not numbered with the tree and is left out.
    """
    storages = await core_api.locations.list_async(
        db, organization_id, usage='internal', limit=500
    )
    by_id = {storage.id: storage for storage in storages}
    children: dict[UUID, int] = {}
    for storage in storages:
        if storage.parent_id is not None:
            children[storage.parent_id] = children.get(storage.parent_id, 0) + 1

    def walk(storage: StorageDTO) -> str:
        names: list[str] = []
        current: StorageDTO | None = storage
        while current is not None:
            names.append(current.name.casefold())
            current = by_id.get(current.parent_id) if current.parent_id else None
        return '/'.join(reversed(names))

    leaves = [
        storage
        for storage in storages
        if storage.parent_id is not None
        and storage.parent_id in by_id
        and storage.id not in children
    ]
    chosen = sorted(leaves, key=walk)[:MAX_SHELF_LABELS]
    labels, _without_code = await location_labels_async(
        db, organization_id, [storage.id for storage in chosen], qr=False
    )
    return labels


async def _product_labels(
    db: AsyncSession, organization_id: UUID
) -> list[ProductLabel]:
    """The first of the sandbox's own products by name with a code that draws, at most
    ``PRODUCT_LABELS`` of them.

    Name order and no global templates, so every sandbox prints the same ones.
    """
    templates = [
        template
        for template in await core_api.product_templates.list_for_org_async(
            db, organization_id, limit=500
        )
        if template.organization_id == organization_id
    ]
    ordered = sorted(
        templates, key=lambda t: (t.name.casefold(), t.name, t.barcode or '')
    )
    labels: list[ProductLabel] = []
    for template in ordered:
        if not template.barcode or symbology(template.barcode) is None:
            continue
        labels.append(ProductLabel(name=template.name, code=template.barcode))
        if len(labels) == PRODUCT_LABELS:
            break
    return labels
