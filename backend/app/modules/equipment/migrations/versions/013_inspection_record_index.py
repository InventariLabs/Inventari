"""equipment: one service log entry per term of a filled-in inspection form

The unique index is what keeps a form sent again from recording a term twice.
The service log holds rows on a live installation, so the index is built
``CONCURRENTLY``, in a revision of its own: the concurrent form is not
transactional, and an interrupted build is retried here, without the columns
being added a second time. It can leave an ``INVALID`` index behind, which
``IF NOT EXISTS`` would keep, so the leftover is dropped first.

The statement names the index literally: ``db stamp-baseline`` reads the name
from this source to know the index is still to come.

``downgrade`` drops the index the same way.

Revision ID: 013_inspection_record_index
Revises: 012_inspection_plans
Create Date: 2026-12-25
"""

from collections.abc import Sequence

from alembic import op

revision: str = '013_inspection_record_index'
down_revision: str | None = '012_inspection_plans'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        invalid = conn.exec_driver_sql(
            'SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
            "WHERE c.relname = 'uq_eq_maintenance_record_term' "
            'AND i.indisvalid = false'
        ).fetchone()
        if invalid:
            conn.exec_driver_sql(
                'DROP INDEX CONCURRENTLY IF EXISTS uq_eq_maintenance_record_term'
            )
        conn.exec_driver_sql(
            'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS '
            'uq_eq_maintenance_record_term ON equipment_maintenance_logs '
            '(organization_id, record_key, plan_id, item_id) '
            'WHERE record_key IS NOT NULL'
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.get_bind().exec_driver_sql(
            'DROP INDEX CONCURRENTLY IF EXISTS uq_eq_maintenance_record_term'
        )
