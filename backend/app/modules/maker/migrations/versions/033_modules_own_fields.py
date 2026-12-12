"""maker module — a place for other modules' own fields on a recipe, a line, a run.

``meta_data`` holds one key per module (``{'<module>': {...}}``) on a recipe,
one of its lines and a production run, so a trade add-on keeps its fields
without production gaining a table for each.

Revision ID: 033_modules_own_fields
Revises: 030_run_rates_six_places
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '033_modules_own_fields'
down_revision: str | None = '030_run_rates_six_places'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Each table and column named literally: ``db stamp-baseline`` reads the
    # migration's DDL from the AST to know which columns a pending revision
    # adds, and it cannot see names held in a variable or built by a helper.
    op.add_column(
        'maker_recipes',
        sa.Column(
            'meta_data',
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        'maker_bom_lines',
        sa.Column(
            'meta_data',
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )
    op.add_column(
        'maker_production_orders',
        sa.Column(
            'meta_data',
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
    )


def downgrade() -> None:
    op.drop_column('maker_production_orders', 'meta_data')
    op.drop_column('maker_bom_lines', 'meta_data')
    op.drop_column('maker_recipes', 'meta_data')
