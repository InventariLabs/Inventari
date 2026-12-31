"""when the sign-in provider's client secret expires

``sign_in_providers`` keeps the date the administrator gave and which warning
about it has been sent.

Revision ID: signinexp01
Revises: publicrequest01
Create Date: 2026-12-31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'signinexp01'
down_revision: str | None = 'publicrequest01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        'sign_in_providers',
        sa.Column('client_secret_expires_on', sa.Date(), nullable=True),
    )
    op.add_column(
        'sign_in_providers',
        sa.Column('client_secret_warned', sa.String(8), nullable=True),
    )


def downgrade() -> None:
    op.drop_column('sign_in_providers', 'client_secret_warned')
    op.drop_column('sign_in_providers', 'client_secret_expires_on')
