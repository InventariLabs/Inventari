from __future__ import annotations

import uuid
from datetime import UTC, datetime

from sqlalchemy import DateTime, ForeignKey, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class RecipeSubstitute(Base):
    """Two goods somebody said stand in for each other.

    One side is what a recipe line asked for, known by its folded name and, when the
    line was linked, its product. The other is a product.
    """

    __tablename__ = 'recipe_substitutes'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'name_key',
            'substitute_template_id',
            name='uq_recipe_substitutes_org_pair',
        ),
        {'extend_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False
    )
    name_key: Mapped[str] = mapped_column(Text, nullable=False)
    template_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('product_templates.id', ondelete='SET NULL'), index=True
    )
    substitute_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
    substitute_name_key: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )


class RecipeSubstituteChoice(Base):
    """The product one recipe line is to be cooked with, until it is cooked."""

    __tablename__ = 'recipe_substitute_choices'
    __table_args__ = {'extend_existing': True}

    ingredient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('recipe_ingredients.id', ondelete='CASCADE'), primary_key=True
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'), nullable=False, index=True
    )
    template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=False,
        index=True,
    )
