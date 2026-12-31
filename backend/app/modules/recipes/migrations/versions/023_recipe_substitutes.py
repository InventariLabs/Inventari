"""substitute products an organization has named, and the one chosen for a line

Upgrade — creates ``recipe_substitutes``, the pairs of goods that stand in for
each other, and ``recipe_substitute_choices``, the product one recipe line is to
be cooked with. Both start empty.

Downgrade — drops both tables and the substitutes named since.

Revision ID: 023_recipe_substitutes
Revises: 022_index_the_planned_product
Create Date: 2026-12-31
"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '023_recipe_substitutes'
down_revision: str | None = '022_index_the_planned_product'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _owner() -> sa.Column[uuid.UUID]:
    return sa.Column(
        'organization_id',
        sa.Uuid(),
        sa.ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )


def _product(
    name: str, ondelete: str, *, nullable: bool = False
) -> sa.Column[uuid.UUID]:
    return sa.Column(
        name,
        sa.Uuid(),
        sa.ForeignKey('product_templates.id', ondelete=ondelete),
        nullable=nullable,
    )


def upgrade() -> None:
    op.create_table(
        'recipe_substitutes',
        sa.Column('id', sa.Uuid(), primary_key=True),
        _owner(),
        sa.Column('name_key', sa.Text(), nullable=False),
        _product('template_id', 'SET NULL', nullable=True),
        _product('substitute_template_id', 'CASCADE'),
        sa.Column('substitute_name_key', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            'organization_id',
            'name_key',
            'substitute_template_id',
            name='uq_recipe_substitutes_org_pair',
        ),
    )
    op.create_index(
        'ix_recipe_substitutes_template_id', 'recipe_substitutes', ['template_id']
    )
    op.create_index(
        'ix_recipe_substitutes_substitute_template_id',
        'recipe_substitutes',
        ['substitute_template_id'],
    )
    op.create_table(
        'recipe_substitute_choices',
        sa.Column(
            'ingredient_id',
            sa.Uuid(),
            sa.ForeignKey('recipe_ingredients.id', ondelete='CASCADE'),
            primary_key=True,
        ),
        _owner(),
        _product('template_id', 'CASCADE'),
    )
    op.create_index(
        'ix_recipe_substitute_choices_organization_id',
        'recipe_substitute_choices',
        ['organization_id'],
    )
    op.create_index(
        'ix_recipe_substitute_choices_template_id',
        'recipe_substitute_choices',
        ['template_id'],
    )


def downgrade() -> None:
    op.drop_table('recipe_substitute_choices')
    op.drop_table('recipe_substitutes')
