"""Recipe tag config, ingredient nutrition defaults, and unit conversions."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class RecipeTagConfig(Base):
    """Display color per tag name, per organization."""

    __tablename__ = 'recipe_tag_configs'
    __table_args__ = (
        UniqueConstraint(
            'organization_id', 'name', name='uq_recipe_tag_configs_org_name'
        ),
        {'extend_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100))
    color: Mapped[str | None] = mapped_column(String(20))  # e.g. '#FF5733'
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )


class IngredientNutritionDefault(Base):
    """Per-language ingredient nutrition defaults.

    ``organization_id`` NULL marks a system default (seeded, read-only for users); an
    organization's own row wins over it.

    Deliberately not connected to ``item.meta_data['nutrition']``. This table says
    roughly what is in wheat flour, by ingredient *name*, for recipe lines with no
    linked product. ``meta_data`` holds what the label of one product says, is
    authoritative for it, and must never be filled or overwritten from here silently.
    """

    __tablename__ = 'ingredient_nutrition_defaults'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'lang',
            'name_normalized',
            name='uq_ingredient_defaults_org_lang_name',
        ),
        Index(
            'ix_ingredient_defaults_lookup',
            'name_normalized',
            'lang',
            'organization_id',
        ),
        {'extend_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=True,
        index=True,
    )
    lang: Mapped[str] = mapped_column(String(5), default='en')
    name: Mapped[str] = mapped_column(String(255))
    name_normalized: Mapped[str] = mapped_column(String(255), index=True)

    calories_kcal: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    protein_g: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    fat_g: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    carbs_g: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    fiber_g: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    sugar_g: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    salt_g: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)

    source: Mapped[str] = mapped_column(String(50), default='system')
    is_system: Mapped[bool] = mapped_column(Boolean, default=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )


class UnitConversion(Base):
    """Culinary-to-metric unit conversion reference.

    ``organization_id`` NULL marks a system default (seeded, read-only for users); an
    organization's own row wins over it.
    """

    __tablename__ = 'unit_conversions'
    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'ingredient_key',
            'source_unit',
            'lang',
            name='uq_unit_conv_org_ingredient_unit_lang',
        ),
        Index(
            'ix_unit_conv_lookup',
            'ingredient_key',
            'source_unit',
            'lang',
            'organization_id',
        ),
        {'extend_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=True,
        index=True,
    )
    lang: Mapped[str] = mapped_column(String(5), default='en')
    ingredient_key: Mapped[str] = mapped_column(String(100), index=True)
    ingredient_name: Mapped[str] = mapped_column(String(200))
    source_unit: Mapped[str] = mapped_column(String(50))
    metric_quantity: Mapped[Decimal] = mapped_column(Numeric(10, 3))
    metric_unit: Mapped[str] = mapped_column(String(10))
    category: Mapped[str] = mapped_column(String(50), default='other')
    is_system: Mapped[bool] = mapped_column(Boolean, default=False)
