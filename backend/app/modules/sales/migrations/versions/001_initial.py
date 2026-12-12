"""sales module baseline: orders, lines, payments, prices and customer terms.

Revision ID: 001_initial
Revises: None
Create Date: 2026-12-12

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from app.core.module_sdk import create_index_if_absent, create_table_if_absent
from sqlalchemy.dialects import postgresql

revision: str = '001_initial'
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = ('sales',)
depends_on: str | Sequence[str] | None = None

_UUID = postgresql.UUID(as_uuid=True)
_TABLES = (
    'sales_settings',
    'sales_customer_prices',
    'sales_customer_terms',
    'sales_price_list_rows',
    'sales_price_lists',
    'sales_base_prices',
    'sales_payments',
    'sales_order_documents',
    'sales_order_lines',
    'sales_orders',
)


def _org() -> sa.Column:
    return sa.Column(
        'organization_id',
        _UUID,
        sa.ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )


def _id() -> sa.Column:
    return sa.Column('id', _UUID, primary_key=True)


def _fk(name: str, target: str, ondelete: str, nullable: bool = True) -> sa.Column:
    return sa.Column(
        name, _UUID, sa.ForeignKey(target, ondelete=ondelete), nullable=nullable
    )


def _stamp(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.text('now()'),
        nullable=False,
    )


def upgrade() -> None:
    create_table_if_absent(
        'sales_orders',
        _id(),
        _org(),
        sa.Column('number', sa.String(50), nullable=False),
        sa.Column('status', sa.String(12), nullable=False),
        sa.Column('origin', sa.String(10), nullable=False, server_default='typed'),
        _fk('partner_id', 'partners.id', 'SET NULL'),
        sa.Column('promised_date', sa.Date()),
        sa.Column('customer_reference', sa.String(100)),
        sa.Column('delivery_address', sa.Text()),
        sa.Column('payment_terms_days', sa.Integer()),
        sa.Column('note', sa.Text()),
        sa.Column('currency', sa.String(3)),
        sa.Column('exchange_rate', sa.Numeric(18, 8)),
        sa.Column('valid_until', sa.Date()),
        _fk('dispatch_location_id', 'storage_locations.id', 'SET NULL'),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('ended_by', sa.String(10)),
        sa.Column('ended_reason', sa.Text()),
        sa.Column('ended_at', sa.DateTime(timezone=True)),
        _fk('ended_by_user', 'users.id', 'SET NULL'),
        sa.Column('last_shipped_on', sa.Date()),
        sa.Column('external_invoice_number', sa.String(100)),
        _fk('created_by', 'users.id', 'SET NULL'),
        sa.Column('confirmed_at', sa.DateTime(timezone=True)),
        _stamp('created_at'),
        _stamp('updated_at'),
        sa.UniqueConstraint(
            'organization_id', 'number', name='uq_sales_orders_org_number'
        ),
    )
    for column in ('organization_id', 'number', 'status', 'partner_id'):
        create_index_if_absent(f'ix_sales_orders_{column}', 'sales_orders', [column])

    create_table_if_absent(
        'sales_order_lines',
        _id(),
        _fk('order_id', 'sales_orders.id', 'CASCADE', nullable=False),
        sa.Column('line_number', sa.Integer(), nullable=False, server_default='1'),
        _fk('product_template_id', 'product_templates.id', 'SET NULL'),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column(
            'is_stock', sa.Boolean(), nullable=False, server_default=sa.text('true')
        ),
        sa.Column('quantity', sa.Numeric(12, 3), nullable=False),
        sa.Column('uom_id', _UUID, sa.ForeignKey('uoms.id')),
        sa.Column('list_price', sa.Numeric(14, 6)),
        sa.Column('price_source', sa.String(12)),
        sa.Column('price_source_name', sa.String(120)),
        sa.Column(
            'discount_percent', sa.Numeric(5, 2), nullable=False, server_default='0'
        ),
        sa.Column('unit_price', sa.Numeric(12, 2)),
        sa.Column('tax_rate', sa.Numeric(5, 2)),
        sa.Column('promised_date', sa.Date()),
        sa.Column('line_net', sa.Numeric(14, 2)),
        sa.Column('line_tax', sa.Numeric(14, 2)),
        sa.Column('line_gross', sa.Numeric(14, 2)),
        sa.Column(
            'quantity_shipped', sa.Numeric(12, 3), nullable=False, server_default='0'
        ),
        sa.Column(
            'quantity_reserved', sa.Numeric(12, 3), nullable=False, server_default='0'
        ),
        sa.Column('note', sa.Text()),
    )
    create_index_if_absent(
        'ix_sales_order_lines_order_id', 'sales_order_lines', ['order_id']
    )

    create_table_if_absent(
        'sales_order_documents',
        _id(),
        _fk('order_id', 'sales_orders.id', 'CASCADE', nullable=False),
        sa.Column('document_id', _UUID, nullable=False),
        _stamp('created_at'),
        sa.UniqueConstraint('document_id', name='uq_sales_order_documents_document'),
    )
    for column in ('order_id', 'document_id'):
        create_index_if_absent(
            f'ix_sales_order_documents_{column}', 'sales_order_documents', [column]
        )

    create_table_if_absent(
        'sales_payments',
        _id(),
        _org(),
        _fk('order_id', 'sales_orders.id', 'CASCADE', nullable=False),
        sa.Column('paid_on', sa.Date(), nullable=False),
        sa.Column('amount', sa.Numeric(14, 2), nullable=False),
        sa.Column('method', sa.String(40)),
        sa.Column('note', sa.Text()),
        _fk('created_by', 'users.id', 'SET NULL'),
        _stamp('created_at'),
    )
    for column in ('organization_id', 'order_id'):
        create_index_if_absent(f'ix_sales_payments_{column}', 'sales_payments', [column])

    create_table_if_absent(
        'sales_base_prices',
        _id(),
        _org(),
        _fk('product_template_id', 'product_templates.id', 'CASCADE', nullable=False),
        sa.Column('price', sa.Numeric(14, 6), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.UniqueConstraint(
            'organization_id', 'product_template_id', name='uq_sales_base_price'
        ),
    )
    create_index_if_absent(
        'ix_sales_base_prices_organization_id', 'sales_base_prices', ['organization_id']
    )

    create_table_if_absent(
        'sales_price_lists',
        _id(),
        _org(),
        sa.Column('name', sa.String(120), nullable=False),
        sa.Column('rule_percent', sa.Numeric(6, 2)),
        sa.Column('currency', sa.String(3)),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.UniqueConstraint('organization_id', 'name', name='uq_sales_price_list_name'),
    )
    create_index_if_absent(
        'ix_sales_price_lists_organization_id',
        'sales_price_lists',
        ['organization_id'],
    )

    create_table_if_absent(
        'sales_price_list_rows',
        _id(),
        _org(),
        _fk('price_list_id', 'sales_price_lists.id', 'CASCADE', nullable=False),
        _fk('product_template_id', 'product_templates.id', 'CASCADE', nullable=False),
        sa.Column(
            'min_quantity', sa.Numeric(12, 3), nullable=False, server_default='1'
        ),
        sa.Column('price', sa.Numeric(14, 6), nullable=False),
        sa.UniqueConstraint(
            'price_list_id',
            'product_template_id',
            'min_quantity',
            name='uq_sales_price_list_row',
        ),
    )
    for column in ('organization_id', 'price_list_id'):
        create_index_if_absent(
            f'ix_sales_price_list_rows_{column}', 'sales_price_list_rows', [column]
        )

    create_table_if_absent(
        'sales_customer_terms',
        _id(),
        _org(),
        _fk('partner_id', 'partners.id', 'CASCADE', nullable=False),
        _fk('price_list_id', 'sales_price_lists.id', 'SET NULL'),
        sa.Column('payment_terms_days', sa.Integer()),
        sa.Column('delivery_address', sa.Text()),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.UniqueConstraint(
            'organization_id', 'partner_id', name='uq_sales_terms_partner'
        ),
    )
    create_index_if_absent(
        'ix_sales_customer_terms_organization_id',
        'sales_customer_terms',
        ['organization_id'],
    )

    create_table_if_absent(
        'sales_customer_prices',
        _id(),
        _org(),
        _fk('partner_id', 'partners.id', 'CASCADE', nullable=False),
        _fk('product_template_id', 'product_templates.id', 'CASCADE', nullable=False),
        sa.Column('price', sa.Numeric(14, 6), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False, server_default='1'),
        sa.UniqueConstraint(
            'organization_id',
            'partner_id',
            'product_template_id',
            name='uq_sales_customer_price',
        ),
    )
    for column in ('organization_id', 'partner_id'):
        create_index_if_absent(
            f'ix_sales_customer_prices_{column}', 'sales_customer_prices', [column]
        )

    create_table_if_absent(
        'sales_settings',
        _id(),
        _org(),
        _fk('dispatch_location_id', 'storage_locations.id', 'SET NULL'),
        sa.UniqueConstraint('organization_id', name='uq_sales_settings_org'),
    )
    create_index_if_absent('ix_sales_settings_org', 'sales_settings', ['organization_id'])


def downgrade() -> None:
    for table in _TABLES:
        op.drop_table(table)
