"""a meal plan entry remembers when it joined the plan

Revision ID: 017_meal_plan_entry_created_at
Revises: 016_backfill_price_unit
Create Date: 2026-12-05

A cook started from the recipe page completes a meal of its recipe on the day
it finished. The entry carries no timestamp, so a meal added after that cook
takes the session and reads as cooked, with no way left to cook it from the
plan. ``created_at`` records when the meal joined the plan; a cook that began
earlier does not complete it.

Existing rows take their plan's ``created_at``, the earliest moment the plan
could have held them: that keeps the marks a plan already shows, and an entry
added to an old plan before this revision cannot be told apart from one the
plan started with.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '017_meal_plan_entry_created_at'
down_revision: str | None = '016_backfill_price_unit'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'meal_plan_entries',
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        'UPDATE meal_plan_entries SET created_at = meal_plans.created_at '
        'FROM meal_plans WHERE meal_plan_entries.meal_plan_id = meal_plans.id'
    )
    op.execute(
        'UPDATE meal_plan_entries SET created_at = now() WHERE created_at IS NULL'
    )
    op.alter_column('meal_plan_entries', 'created_at', nullable=False)


def downgrade() -> None:
    op.drop_column('meal_plan_entries', 'created_at')
