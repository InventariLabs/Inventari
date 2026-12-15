"""sales: returned goods, standing orders and a customer's minimum shelf life

Revision ID: 004_returns_standing_orders
Revises: 003_promises
Create Date: 2026-12-14

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from app.core.module_sdk import create_index_if_absent, create_table_if_absent
from sqlalchemy.dialects import postgresql

revision: str = '004_returns_standing_orders'
down_revision: str | None = '003_promises'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_UUID = postgresql.UUID(as_uuid=True)


def _added() -> tuple[tuple[str, sa.Column], ...]:
    return (
        ('sales_orders', sa.Column('last_returned_on', sa.Date())),
        (
            'sales_order_lines',
            sa.Column(
                'quantity_returned',
                sa.Numeric(12, 3),
                nullable=False,
                server_default='0',
            ),
        ),
        ('sales_customer_terms', sa.Column('min_shelf_life_percent', sa.Integer())),
        (
            'sales_customer_terms',
            sa.Column(
                'standing_as_offer',
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
        ),
    )


def _fk(name: str, target: str, ondelete: str, nullable: bool = False) -> sa.Column:
    return sa.Column(
        name, _UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable
    )


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    for table, column in _added():
        if column.name not in {c['name'] for c in inspector.get_columns(table)}:
            op.add_column(table, column)
    create_table_if_absent(
        'sales_standing_orders',
        sa.Column('id', _UUID, primary_key=True),
        _fk('organization_id', 'organizations.id', 'CASCADE'),
        _fk('partner_id', 'partners.id', 'CASCADE'),
        sa.Column('every_days', sa.Integer(), nullable=False),
        sa.Column('next_date', sa.Date(), nullable=False),
        sa.Column('end_date', sa.Date()),
        sa.Column('problem', sa.Text()),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        _fk('created_by', 'users.id', 'SET NULL', nullable=True),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
    )
    create_table_if_absent(
        'sales_standing_lines',
        sa.Column('id', _UUID, primary_key=True),
        _fk('organization_id', 'organizations.id', 'CASCADE'),
        _fk('standing_order_id', 'sales_standing_orders.id', 'CASCADE'),
        sa.Column('line_number', sa.Integer(), nullable=False, server_default='1'),
        _fk('product_template_id', 'product_templates.id', 'CASCADE', nullable=True),
        sa.Column('name', sa.String(255)),
        sa.Column('quantity', sa.Numeric(12, 3), nullable=False),
        sa.Column('unit_price', sa.Numeric(14, 6)),
    )
    for table, column_name in (
        ('sales_standing_orders', 'organization_id'),
        ('sales_standing_orders', 'partner_id'),
        ('sales_standing_lines', 'organization_id'),
        ('sales_standing_lines', 'standing_order_id'),
    ):
        create_index_if_absent(f'ix_{table}_{column_name}', table, [column_name])
    create_index_if_absent(
        'ix_sales_standing_orders_due', 'sales_standing_orders', ['next_date']
    )


def downgrade() -> None:
    op.drop_table('sales_standing_lines')
    op.drop_table('sales_standing_orders')
    for table, column in reversed(_added()):
        op.drop_column(table, column.name)
