"""create product_barcodes - the further codes one product scans by

The same goods from another supplier or in a new package carry another
barcode. ``product_templates.barcode`` stays the product's main code; the
others get a row each, so that a code names one product of an organization.
No existing row changes.

Revision ID: prodbarcodes01
Revises: useridentity01
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'prodbarcodes01'
down_revision: str | None = 'useridentity01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'product_barcodes',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('organization_id', sa.Uuid(), nullable=False),
        sa.Column('template_id', sa.Uuid(), nullable=False),
        sa.Column('barcode', sa.String(length=50), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ['organization_id'], ['organizations.id'], ondelete='CASCADE'
        ),
        sa.ForeignKeyConstraint(
            ['template_id'], ['product_templates.id'], ondelete='CASCADE'
        ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'organization_id', 'barcode', name='uq_product_barcodes_org_barcode'
        ),
    )
    op.create_index(
        op.f('ix_product_barcodes_template_id'), 'product_barcodes', ['template_id']
    )


def downgrade() -> None:
    op.drop_index(
        op.f('ix_product_barcodes_template_id'), table_name='product_barcodes'
    )
    op.drop_table('product_barcodes')
