"""rentals: the customer page and the requests sent through it

Revision ID: 005_customer_page
Revises: 004_charging
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '005_customer_page'
down_revision: str | None = '004_charging'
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


def _text(name: str, length: int | None = None, *, nullable: bool = True) -> sa.Column:
    kind = sa.Text() if length is None else sa.String(length)
    return sa.Column(name, kind, nullable=nullable)


def _flag(name: str) -> sa.Column:
    return sa.Column(name, sa.Boolean(), nullable=False)


def upgrade() -> None:
    op.create_table(
        'rental_catalogues',
        _organization(primary_key=True),
        _flag('show_prices'),
        _flag('delivery_offered'),
        _text('phone', 50),
        _text('opening_hours', 200),
    )

    op.create_table(
        'rental_catalogue_entries',
        _id(),
        _organization(),
        _text('key', 300, nullable=False),
        _flag('shown'),
        _text('description'),
    )
    op.create_index(
        'ix_rental_catalogue_entries_organization_id',
        'rental_catalogue_entries',
        ['organization_id'],
    )
    op.create_index(
        'uq_rental_catalogue_entries_org_key',
        'rental_catalogue_entries',
        ['organization_id', 'key'],
        unique=True,
    )

    op.create_table(
        'rental_requests',
        _id(),
        _organization(),
        sa.Column('submission_id', sa.Uuid(), nullable=False),
        _text('status', 20, nullable=False),
        _flag('is_company'),
        _text('name', 255),
        _text('tax_id', 50),
        _text('phone', 50),
        _text('email', 255),
        _flag('delivery'),
        _text('delivery_address', 500),
        _text('note'),
        _text('language', 8, nullable=False),
        sa.Column('start_date', sa.Date(), nullable=False),
        sa.Column('end_date', sa.Date(), nullable=False),
        _text('currency', 3),
        sa.Column('total', sa.Numeric(12, 2), nullable=True),
        sa.Column('deposit', sa.Numeric(12, 2), nullable=True),
        _flag('partly_priced'),
        sa.Column(
            'booking_id',
            sa.Uuid(),
            sa.ForeignKey('rental_bookings.id', ondelete='SET NULL'),
            nullable=True,
        ),
        sa.Column('closed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('emailed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('WAITING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN')",
            name='ck_rental_requests_status',
        ),
        sa.CheckConstraint('end_date >= start_date', name='ck_rental_requests_days'),
    )
    op.create_index(
        'ix_rental_requests_organization_id', 'rental_requests', ['organization_id']
    )
    op.create_index(
        'uq_rental_requests_org_submission',
        'rental_requests',
        ['organization_id', 'submission_id'],
        unique=True,
    )
    op.create_index(
        'ix_rental_requests_org_status',
        'rental_requests',
        ['organization_id', 'status'],
    )

    op.create_table(
        'rental_request_lines',
        _id(),
        _organization(),
        sa.Column(
            'request_id',
            sa.Uuid(),
            sa.ForeignKey('rental_requests.id', ondelete='CASCADE'),
            nullable=False,
        ),
        sa.Column('position', sa.Integer(), nullable=False),
        _text('key', 300, nullable=False),
        _text('name', 255, nullable=False),
        sa.Column('quantity', sa.Integer(), nullable=False),
        sa.CheckConstraint('quantity > 0', name='ck_rental_request_lines_quantity'),
    )
    for column in ('organization_id', 'request_id'):
        op.create_index(
            f'ix_rental_request_lines_{column}', 'rental_request_lines', [column]
        )


def downgrade() -> None:
    for table in (
        'rental_request_lines',
        'rental_requests',
        'rental_catalogue_entries',
        'rental_catalogues',
    ):
        op.drop_table(table)
