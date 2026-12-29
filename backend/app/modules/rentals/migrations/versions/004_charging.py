"""rentals: price list, company terms and the charges of a booking

Revision ID: 004_charging
Revises: 003_overdue_announced
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = '004_charging'
down_revision: str | None = '003_overdue_announced'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _id() -> sa.Column:
    return sa.Column('id', sa.Uuid(), primary_key=True)


def _organization(*, primary_key: bool = False) -> sa.Column:
    return sa.Column(
        'organization_id',
        sa.Uuid(),
        sa.ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
        primary_key=primary_key,
    )


def _money(name: str, precision: int = 12) -> sa.Column:
    return sa.Column(name, sa.Numeric(precision, 2), nullable=True)


def _when(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=True)


def _who(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey('users.id', ondelete='SET NULL'),
        nullable=True,
    )


def _stamp(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.func.now(),
        nullable=False,
    )


def upgrade() -> None:
    op.create_table(
        'rental_price_rules',
        _id(),
        _organization(),
        sa.Column('model', sa.String(255), nullable=True),
        sa.Column(
            'category_id',
            sa.Uuid(),
            sa.ForeignKey('categories.id', ondelete='CASCADE'),
            nullable=True,
        ),
        _money('hour'),
        _money('day'),
        _money('extra_day'),
        _money('week'),
        _money('month'),
        _money('deposit_amount'),
        _money('deposit_percent', 5),
        _money('late_fee'),
        _stamp('created_at'),
        sa.CheckConstraint(
            '(model IS NOT NULL) <> (category_id IS NOT NULL)',
            name='ck_rental_price_rules_one_target',
        ),
        sa.CheckConstraint(
            'deposit_amount IS NULL OR deposit_percent IS NULL',
            name='ck_rental_price_rules_one_deposit',
        ),
    )
    op.create_index(
        'ix_rental_price_rules_organization_id',
        'rental_price_rules',
        ['organization_id'],
    )
    op.create_index(
        'uq_rental_price_rules_org_model',
        'rental_price_rules',
        ['organization_id', 'model'],
        unique=True,
        postgresql_where=sa.text('model IS NOT NULL'),
    )
    op.create_index(
        'uq_rental_price_rules_org_category',
        'rental_price_rules',
        ['organization_id', 'category_id'],
        unique=True,
        postgresql_where=sa.text('category_id IS NOT NULL'),
    )

    op.create_table(
        'rental_terms',
        _organization(primary_key=True),
        sa.Column('body', sa.Text(), nullable=False),
        _stamp('updated_at'),
    )

    op.create_table(
        'rental_charges',
        _id(),
        _organization(),
        sa.Column(
            'booking_id',
            sa.Uuid(),
            sa.ForeignKey('rental_bookings.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('currency', sa.String(3), nullable=True),
        sa.Column('prices', postgresql.JSONB(), nullable=False),
        sa.Column('number_year', sa.Integer(), nullable=False),
        sa.Column('number_seq', sa.Integer(), nullable=False),
        sa.Column('quote_number', sa.String(32), nullable=False),
        sa.Column('agreement_number', sa.String(32), nullable=False),
        _money('manual_total'),
        sa.Column('manual_reason', sa.String(500), nullable=True),
        _money('paid_amount'),
        _when('paid_at'),
        _who('paid_by'),
        _money('deposit_held'),
        _when('deposit_taken_at'),
        _who('deposit_taken_by'),
        _money('deposit_returned'),
        _when('deposit_returned_at'),
        _who('deposit_returned_by'),
        sa.Column('deposit_kept_reason', sa.String(500), nullable=True),
        sa.Column('late_cancel_reason', sa.String(500), nullable=True),
        _when('late_cancelled_at'),
        _who('late_cancelled_by'),
        sa.Column('document_number', sa.String(100), nullable=True),
        sa.Column('additional_terms', sa.Text(), nullable=True),
        _when('link_sent_at'),
        sa.Column('link_sent_to', sa.String(255), nullable=True),
        _when('confirmed_at'),
        sa.Column('confirmed_content', postgresql.JSONB(), nullable=True),
        sa.Column('problem_message', sa.String(2000), nullable=True),
        _when('problem_at'),
        _stamp('created_at'),
    )
    op.create_index(
        'ix_rental_charges_organization_id', 'rental_charges', ['organization_id']
    )
    op.create_index(
        'uq_rental_charges_booking', 'rental_charges', ['booking_id'], unique=True
    )
    op.create_index(
        'uq_rental_charges_org_number',
        'rental_charges',
        ['organization_id', 'number_year', 'number_seq'],
        unique=True,
    )


def downgrade() -> None:
    op.drop_table('rental_charges')
    op.drop_table('rental_terms')
    op.drop_table('rental_price_rules')
