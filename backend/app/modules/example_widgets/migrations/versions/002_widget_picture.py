"""example_widgets: a widget may have a picture

Revision ID: 002_widget_picture
Revises: 001_initial
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '002_widget_picture'
down_revision: str | None = '001_initial'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _has_picture() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns('example_widgets')
    return any(column['name'] == 'picture' for column in columns)


def upgrade() -> None:
    if not _has_picture():
        op.add_column(
            'example_widgets',
            sa.Column('picture', sa.String(500), nullable=True),
        )


def downgrade() -> None:
    if _has_picture():
        op.drop_column('example_widgets', 'picture')
