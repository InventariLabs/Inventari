"""equipment: inspection plans, their results and the reminders sent for them

Revision ID: 012_inspection_plans
Revises: 011_campaign_closed_at
Create Date: 2026-12-24

A service log entry names one next date and repeats nothing. A plan says how
often an asset, or every asset of a category, has to be inspected; an entry
recording such an inspection carries the plan, its result and its attachment.

Upgrade adds the two tables and four nullable columns to the service log.
Existing entries are untouched. Downgrade drops them, and with them the plans
and which entry recorded which inspection.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '012_inspection_plans'
down_revision: str | None = '011_campaign_closed_at'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'equipment_inspection_plans',
        sa.Column('id', sa.Uuid(), primary_key=True),
        sa.Column(
            'organization_id',
            sa.Uuid(),
            sa.ForeignKey('organizations.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column(
            'category_id',
            sa.Uuid(),
            sa.ForeignKey('categories.id', ondelete='CASCADE'),
            nullable=True,
        ),
        sa.Column(
            'item_id',
            sa.Uuid(),
            sa.ForeignKey('items.id', ondelete='CASCADE'),
            nullable=True,
        ),
        sa.Column('interval_months', sa.Integer(), nullable=False),
        sa.Column('first_due_date', sa.Date(), nullable=False),
        sa.Column('reminder_days', sa.Integer(), nullable=False),
        sa.Column('usual_performer', sa.String(255), nullable=True),
        sa.Column(
            'created_by',
            sa.Uuid(),
            sa.ForeignKey('users.id', ondelete='SET NULL'),
            nullable=True,
        ),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            '(category_id IS NULL) <> (item_id IS NULL)',
            name='ck_eq_inspection_plans_one_target',
        ),
        sa.CheckConstraint(
            'interval_months > 0', name='ck_eq_inspection_plans_interval'
        ),
        sa.CheckConstraint('reminder_days >= 0', name='ck_eq_inspection_plans_lead'),
    )
    op.create_index(
        'ix_equipment_inspection_plans_organization_id',
        'equipment_inspection_plans',
        ['organization_id'],
    )

    op.create_table(
        'equipment_inspection_reminders',
        sa.Column('id', sa.Uuid(), primary_key=True),
        sa.Column(
            'organization_id',
            sa.Uuid(),
            sa.ForeignKey('organizations.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column(
            'plan_id',
            sa.Uuid(),
            sa.ForeignKey('equipment_inspection_plans.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column(
            'item_id',
            sa.Uuid(),
            sa.ForeignKey('items.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('due_date', sa.Date(), nullable=False),
        sa.Column('kind', sa.String(10), nullable=False),
        sa.Column('sent_at', sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "kind IN ('AHEAD', 'OVERDUE')", name='ck_eq_inspection_reminders_kind'
        ),
    )
    op.create_index(
        'ix_equipment_inspection_reminders_organization_id',
        'equipment_inspection_reminders',
        ['organization_id'],
    )
    op.create_index(
        'uq_eq_inspection_reminders_term',
        'equipment_inspection_reminders',
        ['plan_id', 'item_id', 'due_date', 'kind'],
        unique=True,
    )

    op.add_column(
        'equipment_maintenance_logs',
        sa.Column(
            'plan_id',
            sa.Uuid(),
            sa.ForeignKey('equipment_inspection_plans.id', ondelete='SET NULL'),
            nullable=True,
        ),
    )
    op.add_column(
        'equipment_maintenance_logs',
        sa.Column('inspection_result', sa.String(10), nullable=True),
    )
    op.add_column(
        'equipment_maintenance_logs',
        sa.Column(
            'attachment_id',
            sa.Uuid(),
            sa.ForeignKey('equipment_attachments.id', ondelete='SET NULL'),
            nullable=True,
        ),
    )
    op.add_column(
        'equipment_maintenance_logs',
        sa.Column('record_key', sa.Uuid(), nullable=True),
    )
    op.create_check_constraint(
        'ck_eq_maintenance_inspection_result',
        'equipment_maintenance_logs',
        "inspection_result IN ('PASSED', 'FAILED')",
    )
    op.create_index(
        'uq_eq_maintenance_record_term',
        'equipment_maintenance_logs',
        ['organization_id', 'record_key', 'plan_id', 'item_id'],
        unique=True,
        postgresql_where=sa.text('record_key IS NOT NULL'),
    )


def downgrade() -> None:
    op.drop_index(
        'uq_eq_maintenance_record_term', table_name='equipment_maintenance_logs'
    )
    op.drop_constraint(
        'ck_eq_maintenance_inspection_result',
        'equipment_maintenance_logs',
        type_='check',
    )
    for column in ('record_key', 'attachment_id', 'inspection_result', 'plan_id'):
        op.drop_column('equipment_maintenance_logs', column)
    op.drop_table('equipment_inspection_reminders')
    op.drop_table('equipment_inspection_plans')
