"""maker module — each product's shelf life moves onto its card.

How many days a made product keeps was this module's own row per
organization and product (``maker_shelf_lives``). It is now the product
card's sealed days (``product_templates.shelf_life_days``), the one number
every door that dates a record of the product reads, so each row is copied
onto its card here, before the next revision drops the table.

A card the organization owns takes its own row. A shared catalogue card has
one number for every organization, so it takes the rows' number only where
every organization that named one named the same; where they disagree, the
card keeps none rather than one organization's. A card that already carries
a number keeps it.

Core's revision that adds the column runs before any module's, so the
column is there.

Revision ID: 026_shelf_life_onto_the_card
Revises: 025_consumption_rule
Create Date: 2026-11-29
"""

from collections.abc import Sequence

from alembic import op

revision: str = '026_shelf_life_onto_the_card'
down_revision: str | None = '025_consumption_rule'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE product_templates AS card
        SET shelf_life_days = own.shelf_life_days
        FROM maker_shelf_lives AS own
        WHERE own.product_template_id = card.id
          AND own.organization_id = card.organization_id
          AND card.shelf_life_days IS NULL
        """
    )
    op.execute(
        """
        UPDATE product_templates AS card
        SET shelf_life_days = agreed.days
        FROM (
            SELECT product_template_id, min(shelf_life_days) AS days
            FROM maker_shelf_lives
            GROUP BY product_template_id
            HAVING count(DISTINCT shelf_life_days) = 1
        ) AS agreed
        WHERE agreed.product_template_id = card.id
          AND card.organization_id IS NULL
          AND card.shelf_life_days IS NULL
        """
    )


def downgrade() -> None:
    op.execute(
        """
        INSERT INTO maker_shelf_lives (
            id, organization_id, product_template_id, shelf_life_days,
            created_at, updated_at
        )
        SELECT gen_random_uuid(), card.organization_id, card.id,
               card.shelf_life_days, now(), now()
        FROM product_templates AS card
        WHERE card.shelf_life_days IS NOT NULL
          AND card.organization_id IS NOT NULL
        ON CONFLICT (organization_id, product_template_id) DO NOTHING
        """
    )
