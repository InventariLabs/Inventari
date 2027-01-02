"""A count's row says whether the count opened the record it counts.

A find on a shelf that holds no record of those goods opens an empty one. A
count that ends without putting anything on it archives it again, and this
column is how it tells that record from one that was there before.

Existing rows start as not having opened theirs, so no record is archived on
a guess.

``downgrade`` drops the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '017_a_row_opened_its_record'
down_revision: str | None = '016_a_row_says_what_is_away'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'stock_take_items',
        sa.Column(
            'opened_record',
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column('stock_take_items', 'opened_record')
