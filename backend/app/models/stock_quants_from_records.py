"""The quants as the records tell them: a view over the records, not a table.

``stock_quants_from_records`` sums the live records of each ``(organization, product,
shelf, batch, owner)`` group and the reservation rows of the same group. The core
baseline migration (``baseline_002``) creates it and says what each column is made of;
its statement is the one that runs. What the view says is the stock;
``docs/subsystems/STOCK.md`` names its readers.

A ``Table`` on its own ``MetaData``, not a model on ``Base``:
``Base.metadata.create_all`` would build it as a table, empty and written by nobody.
"""

from __future__ import annotations

from sqlalchemy import Column, DateTime, MetaData, Numeric, String, Table, Uuid

stock_quants_from_records = Table(
    'stock_quants_from_records',
    MetaData(),
    Column('id', Uuid, primary_key=True),
    Column('organization_id', Uuid, nullable=False),
    Column('product_template_id', Uuid, nullable=False),
    # NULL for records that stand on no shelf.
    Column('storage_location_id', Uuid),
    Column('lot_id', Uuid),
    Column('owner_id', Uuid),
    Column('quantity', Numeric(12, 3), nullable=False),
    Column('reserved_quantity', Numeric(12, 3), nullable=False),
    Column('removal_strategy', String(10), nullable=False),
    Column('created_at', DateTime(timezone=True)),
    Column('updated_at', DateTime(timezone=True)),
)
