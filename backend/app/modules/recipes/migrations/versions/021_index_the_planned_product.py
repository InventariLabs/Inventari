"""index the product a meal plan entry names

Revision ID: 021_index_the_planned_product
Revises: 020_meal_plan_products_and_notes
Create Date: 2026-12-29

Built ``CONCURRENTLY``, in a revision of its own so that an interrupted build
is run again without repeating the columns.
"""

from collections.abc import Sequence

from alembic import op

revision: str = '021_index_the_planned_product'
down_revision: str | None = '020_meal_plan_products_and_notes'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEX = 'ix_meal_plan_entries_template'


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        invalid = conn.exec_driver_sql(
            'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
            'WHERE c.relname = %s AND i.indisvalid = false',
            (_INDEX,),
        ).fetchone()
        if invalid:
            conn.exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
        conn.exec_driver_sql(
            f'CREATE INDEX CONCURRENTLY IF NOT EXISTS {_INDEX} '
            'ON meal_plan_entries (template_id)'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.get_bind().exec_driver_sql(f'DROP INDEX CONCURRENTLY IF EXISTS {_INDEX}')
