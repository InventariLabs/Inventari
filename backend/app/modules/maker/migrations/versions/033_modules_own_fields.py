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

_TABLES = ('maker_recipes', 'maker_bom_lines', 'maker_production_orders')


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column(
                'meta_data',
                postgresql.JSONB(astext_type=sa.Text()),
                nullable=False,
                server_default=sa.text("'{}'::jsonb"),
            ),
        )


def downgrade() -> None:
    for table in reversed(_TABLES):
        op.drop_column(table, 'meta_data')
