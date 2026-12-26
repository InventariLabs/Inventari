"""Settle what a record's response will read without asking the database twice."""

from __future__ import annotations

from typing import Any

from sqlalchemy import inspect
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.core.posting_batch import current_batch
from app.models.category import Category
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.uom import Uom

#: The relationships a record is read with; a response reads all of them.
_EAGER = frozenset({'category', 'uom', 'template', 'storage_location'})


async def settle_category(db: AsyncSession, item: Item) -> None:
    """Make ``item.category`` the category ``item.category_id`` names.

    Inside a posting, a record whose relationships are all loaded and whose
    category already agrees is not read again: that would cost a statement per
    line. Elsewhere it is, since a response may read further into the record
    (a product card's weight unit).
    """
    if current_batch(db) is not None:
        state = inspect(item)
        if not _EAGER & state.unloaded:
            loaded = item.category
            if (loaded.id if loaded is not None else None) == item.category_id:
                return
    await db.refresh(item, ['category'])


async def read_back_a_new_record(
    db: AsyncSession,
    item: Item,
    *,
    storage: Any,
    category: Any,
    template: Any,
) -> None:
    """Load the relationships of a record just written, ready to be read.

    A posting opening a record per line already has those rows, so it hands
    them over instead of paying three statements a line. The columns carry
    Python-side defaults only, so nothing else waits for the database.
    """
    if current_batch(db) is None:
        await db.refresh(item)
    else:
        set_committed_value(item, 'storage_location', storage)
        set_committed_value(item, 'category', category)
        set_committed_value(item, 'template', template)
        set_committed_value(
            item,
            'uom',
            await db.get(Uom, item.uom_id) if item.uom_id is not None else None,
        )
    await load_weight_unit(db, item)


async def load_weight_unit(db: AsyncSession, item: Item) -> None:
    """Load the unit the product's weight is in, which a record's weight reads.

    A product this request minted or gave another weight unit does not have it
    loaded, refreshing the record does not reload the product, and the
    response cannot load it while being serialised.
    """
    card = item.template
    if (
        card is not None
        and card.weight_uom_id is not None
        and 'weight_uom' in inspect(card).unloaded
    ):
        await db.refresh(card, ['weight_uom'])


async def give_the_card_and_category(db: AsyncSession, record: Item) -> None:
    """Load a record's product and category by identity, as its loaders would.

    For a record read with the two left unloaded: a posting has the product in
    the session already and must not send a statement per record.
    """
    set_committed_value(
        record,
        'template',
        await db.get(ProductTemplate, record.template_id)
        if record.template_id is not None
        else None,
    )
    set_committed_value(
        record,
        'category',
        await db.get(Category, record.category_id)
        if record.category_id is not None
        else None,
    )
