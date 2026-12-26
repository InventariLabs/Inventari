"""maker module — the ingredients a recipe names but has no line for.

A recipe made from a kitchen recipe cannot carry an ingredient that names no
product. It keeps those here, so the recipe and its label can name them until
each is linked to a product or removed.

Revision ID: 034_missing_ingredients
Revises: 033_modules_own_fields
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '034_missing_ingredients'
down_revision: str | None = '033_modules_own_fields'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'maker_recipes',
        sa.Column(
            'missing_ingredients',
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column('maker_recipes', 'missing_ingredients')
