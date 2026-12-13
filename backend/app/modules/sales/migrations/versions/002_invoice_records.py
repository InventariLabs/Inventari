"""sales invoice records: what each shipment makes ready to invoice.

Revision ID: 002_invoice_records
Revises: 001_initial
Create Date: 2026-12-12

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from app.core.module_sdk import create_index_if_absent, create_table_if_absent
from sqlalchemy.dialects import postgresql

revision: str = '002_invoice_records'
down_revision: str | None = '001_initial'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_UUID = postgresql.UUID(as_uuid=True)
_TABLE = 'sales_invoice_records'


def _stamp(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.text('now()'),
        nullable=False,
    )


def upgrade() -> None:
    create_table_if_absent(
        _TABLE,
        sa.Column('id', _UUID, primary_key=True),
        sa.Column(
            'organization_id',
            _UUID,
            sa.ForeignKey('organizations.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column(
            'order_id',
            _UUID,
            sa.ForeignKey('sales_orders.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('document_id', _UUID),
        sa.Column('data', postgresql.JSONB(), nullable=False),
        sa.Column('state', sa.String(10), nullable=False, server_default='ready'),
        sa.Column('invoice_number', sa.String(100)),
        sa.Column('invoice_url', sa.String(500)),
        sa.Column('invoice_id', sa.String(100)),
        sa.Column('failure_reason', sa.Text()),
        sa.Column('retry_may_help', sa.Boolean()),
        _stamp('created_at'),
        _stamp('updated_at'),
        sa.UniqueConstraint('document_id', name='uq_sales_invoice_records_document'),
    )
    create_index_if_absent(
        'ix_sales_invoice_records_state',
        _TABLE,
        ['organization_id', 'state', 'created_at'],
    )
    create_index_if_absent(
        'ix_sales_invoice_records_organization_id', _TABLE, ['organization_id']
    )
    create_index_if_absent('ix_sales_invoice_records_order_id', _TABLE, ['order_id'])


def downgrade() -> None:
    op.drop_table(_TABLE)
