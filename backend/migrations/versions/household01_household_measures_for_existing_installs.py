"""add the household measures where the kitchen measures already are

The food profile's seed carries the pinch, the clove, the cube and the sheet,
and a seed runs only when an organization is onboarded or switches profile. An
installation that took the cup and the spoons earlier has the conversion table's
rows for these measures but no unit to pick them by, so a recipe line written
in "szczypta" has nothing to land on. This inserts the four units into every
installation that already has the US cup, which is how the food profile's
kitchen measures are recognised, and leaves one that never took them alone.

Each unit is the reference of a category of its own, as the seed writes it: a
pinch of salt and a pinch of pepper have no ratio to one another, and the
recipes module's conversion table states the amount per ingredient. A unit and
its category are matched by name, so a row someone added by hand under the same
name stays as it is.

Revision ID: household01
Revises: price6dp01
Create Date: 2026-12-08
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = 'household01'
down_revision: str | None = 'price6dp01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


_HOUSEHOLD_MEASURES = (
    ('Pinch', 'pinch'),
    ('Clove', 'clove'),
    ('Cube', 'cube'),
    ('Sheet', 'sheet'),
)


def upgrade() -> None:
    for name, symbol in _HOUSEHOLD_MEASURES:
        op.execute(
            text(
                """
                INSERT INTO uom_categories (id, name)
                SELECT gen_random_uuid(), :name
                 WHERE EXISTS (
                           SELECT 1 FROM uoms cup
                            WHERE cup.name = 'Cup (US)'
                              AND cup.organization_id IS NULL
                       )
                   AND NOT EXISTS (SELECT 1 FROM uom_categories WHERE name = :name)
                   AND NOT EXISTS (SELECT 1 FROM uoms WHERE name = :name)
                """
            ).bindparams(name=name)
        )
        op.execute(
            text(
                """
                INSERT INTO uoms
                    (id, organization_id, category_id, name, symbol, factor,
                     is_reference, is_system, rounding)
                SELECT gen_random_uuid(), NULL, category.id, :name,
                       :symbol, 1.0, true, true, 1.0
                  FROM uom_categories category
                 WHERE category.name = :name
                   AND NOT EXISTS (SELECT 1 FROM uoms WHERE name = :name)
                 ORDER BY category.organization_id NULLS FIRST
                 LIMIT 1
                """
            ).bindparams(name=name, symbol=symbol)
        )


def downgrade() -> None:
    # A measure may be on an ingredient or a recipe line by now; removing the
    # row would orphan them. No-op, by design.
    pass
