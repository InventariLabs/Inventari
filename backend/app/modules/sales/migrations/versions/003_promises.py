"""sales: promises from goods on their way, and urgent orders

Revision ID: 003_promises
Revises: 002_invoice_records
Create Date: 2026-12-12

A promise is what an order line waits for from one planned production run or
one purchase order line; an urgent order is served first when the goods arrive.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from app.core.module_sdk import create_index_if_absent, create_table_if_absent
from sqlalchemy.dialects import postgresql

revision: str = '003_promises'
down_revision: str | None = '002_invoice_records'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_UUID = postgresql.UUID(as_uuid=True)


def _has_urgent() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns('sales_orders')
    return any(column['name'] == 'urgent' for column in columns)


def _fk(name: str, target: str, ondelete: str, nullable: bool = False) -> sa.Column:
    return sa.Column(
        name, _UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable
    )


def upgrade() -> None:
    if not _has_urgent():
        op.add_column(
            'sales_orders',
            sa.Column(
                'urgent', sa.Boolean(), nullable=False, server_default=sa.false()
            ),
        )
    create_table_if_absent(
        'sales_promises',
        sa.Column('id', _UUID, primary_key=True),
        _fk('organization_id', 'organizations.id', 'CASCADE'),
        _fk('order_id', 'sales_orders.id', 'CASCADE'),
        _fk('line_id', 'sales_order_lines.id', 'CASCADE'),
        sa.Column('source_type', sa.String(10), nullable=False),
        sa.Column('source_id', _UUID, nullable=False),
        sa.Column('source_group_id', _UUID, nullable=False),
        sa.Column('source_number', sa.String(50)),
        sa.Column('quantity', sa.Numeric(12, 3), nullable=False),
        sa.Column('expected_date', sa.Date()),
        sa.Column('arrived_seen', sa.Numeric(12, 3), nullable=False, server_default='0'),
        sa.Column('status', sa.String(10), nullable=False, server_default='open'),
        sa.Column('change', sa.String(10)),
        sa.Column('previous_date', sa.Date()),
        sa.Column('missing', sa.Numeric(12, 3)),
        _fk('created_by', 'users.id', 'SET NULL', nullable=True),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
    )
    for column in ('organization_id', 'order_id', 'line_id'):
        create_index_if_absent(
            f'ix_sales_promises_{column}', 'sales_promises', [column]
        )
    create_index_if_absent(
        'ix_sales_promises_source', 'sales_promises', ['source_group_id']
    )


def downgrade() -> None:
    op.drop_table('sales_promises')
    op.drop_column('sales_orders', 'urgent')
