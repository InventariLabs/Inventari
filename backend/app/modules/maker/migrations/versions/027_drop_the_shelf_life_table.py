"""maker module — drop ``maker_shelf_lives``.

Each row was copied onto its product card by the previous revision; the
card's sealed days are the shelf life a run dates its batch from.

Revision ID: 027_drop_the_shelf_life_table
Revises: 026_shelf_life_onto_the_card
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '027_drop_the_shelf_life_table'
down_revision: str | None = '026_shelf_life_onto_the_card'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_table('maker_shelf_lives')


def downgrade() -> None:
    op.create_table(
        'maker_shelf_lives',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('organization_id', sa.Uuid(), nullable=False),
        sa.Column('product_template_id', sa.Uuid(), nullable=False),
        sa.Column('shelf_life_days', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint('shelf_life_days > 0', name='ck_maker_shelf_life_positive'),
        sa.ForeignKeyConstraint(
            ['organization_id'], ['organizations.id'], ondelete='CASCADE'
        ),
        sa.ForeignKeyConstraint(
            ['product_template_id'], ['product_templates.id'], ondelete='CASCADE'
        ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'organization_id',
            'product_template_id',
            name='uq_maker_shelf_life_org_template',
        ),
    )
