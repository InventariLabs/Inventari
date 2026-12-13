"""name the currency of an ingredient price that was stored without one

A recipe ingredient's price belongs to the currency it was typed in. The
editor did not send one, so the column stayed empty and the cost estimate
read the bare number as the organization's current currency — a price typed
in zloty read as euro after the organization changed currency, and the
recipe's total followed it.

Upgrade — sets ``price_currency`` to the currency of the organization that
owns the recipe, for every line that has a price and no currency, in ``id``
order a bounded page at a time. The column never recorded which currency was
in force when the amount was typed, so the organization's currency as the
migration runs is the one the number is named in; amounts are not converted.
Downgrade — no-op by design: a backfilled currency cannot be told apart from
one a writer supplied.

Revision ID: 019_ingredient_price_currency
Revises: 018_cooked_amounts_and_leftovers
Create Date: 2026-12-13
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '019_ingredient_price_currency'
down_revision: str | None = '018_cooked_amounts_and_leftovers'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BATCH = 1000

_PAGE = sa.text(
    'SELECT ri.id FROM recipe_ingredients AS ri '
    'JOIN recipes AS r ON r.id = ri.recipe_id '
    'JOIN organizations AS o ON o.id = r.organization_id '
    'WHERE ri.price IS NOT NULL AND ri.price_currency IS NULL '
    'AND o.currency IS NOT NULL AND ri.id > :after '
    'ORDER BY ri.id LIMIT :limit'
)
_FILL = sa.text(
    'UPDATE recipe_ingredients AS ri SET price_currency = o.currency '
    'FROM recipes AS r JOIN organizations AS o ON o.id = r.organization_id '
    'WHERE ri.recipe_id = r.id AND ri.id = ANY(:ids) '
    'AND ri.price_currency IS NULL'
)


def upgrade() -> None:
    """Name each priced line's currency after its own organization, page by page."""
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        after = uuid.UUID(int=0)
        while True:
            ids = [
                row.id for row in conn.execute(_PAGE, {'after': after, 'limit': _BATCH})
            ]
            if not ids:
                break
            conn.execute(_FILL, {'ids': ids})
            after = ids[-1]


def downgrade() -> None:
    """No-op: a backfilled currency cannot be told apart from one a writer sent."""
