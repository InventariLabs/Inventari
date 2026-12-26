from __future__ import annotations

from app.core.public_api._items_reads import CoreItemsReadMixin
from app.core.public_api._items_stock_ops import CoreItemsStockOpsMixin
from app.core.public_api._items_writes import CoreItemsWritesMixin


class CoreItemsAPI(
    CoreItemsReadMixin,
    CoreItemsWritesMixin,
    CoreItemsStockOpsMixin,
):
    """Public Core API for modules that need read and write access to items.

    Write methods run interceptors and emit events through the service pipeline.
    """
