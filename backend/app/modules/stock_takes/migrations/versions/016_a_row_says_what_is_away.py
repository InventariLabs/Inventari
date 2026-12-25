"""A count's row says what of its record is away from the shelf.

``away_quantity`` is what is added to the number counted: goods picked for a
document, an asset that is out, held goods the counter says they did not
count. ``away`` names who the goods are for and what still waits for an
answer.

Existing rows were posted from the number counted alone, so they start at
zero with nothing to say.

``downgrade`` drops both columns.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '016_a_row_says_what_is_away'
down_revision: str | None = '015_child_rows_find_their_parent'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'stock_take_items',
        sa.Column(
            'away_quantity',
            sa.Numeric(12, 3),
            nullable=False,
            server_default='0',
        ),
    )
    op.add_column('stock_take_items', sa.Column('away', postgresql.JSONB()))


def downgrade() -> None:
    op.drop_column('stock_take_items', 'away')
    op.drop_column('stock_take_items', 'away_quantity')
