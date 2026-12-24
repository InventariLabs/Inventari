"""PickingSession and PickingSessionItem models."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from sqlalchemy import DateTime, ForeignKey, Integer, Numeric, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from .recipe import Recipe, RecipeIngredient


class PickingSession(Base):
    __tablename__ = 'picking_sessions'
    __table_args__ = {'extend_existing': True}

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    recipe_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('recipes.id', ondelete='CASCADE')
    )
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('users.id'), index=True)
    # The meal-plan entry whose Cook Now started this session, so the plan marks that
    # card and not another of the same recipe. NULL for a session started from the
    # recipe page, which the plan attributes by the day it finished.
    meal_plan_entry_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('meal_plan_entries.id', ondelete='SET NULL'), index=True
    )
    servings: Mapped[int] = mapped_column(Integer, default=1)
    # How much of the recipe this session cooks, as a multiplier. It wins over
    # ``servings`` on every read; NULL means the multiplier is derived from
    # ``servings``, so rows stored before this column stay readable without a
    # backfill.
    scale: Mapped[Decimal | None] = mapped_column(Numeric(10, 3), nullable=True)
    status: Mapped[str] = mapped_column(
        String(20), default='active'
    )  # active | completed | cancelled
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    notes: Mapped[str | None] = mapped_column(Text)
    rating: Mapped[int | None] = mapped_column(Integer)  # 1-5 stars
    # How many of the portions cooked went back into stock as leftovers.
    leftover_portions: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))

    recipe: Mapped[Recipe] = relationship('Recipe', lazy='selectin')
    items: Mapped[list[PickingSessionItem]] = relationship(
        'PickingSessionItem',
        back_populates='session',
        cascade='all, delete-orphan',
        lazy='selectin',
    )


class PickingSessionItem(Base):
    __tablename__ = 'picking_session_items'
    __table_args__ = {'extend_existing': True}

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('picking_sessions.id', ondelete='CASCADE'),
        index=True,
    )
    # Nullable on purpose: the consumption record outlives an ingredient dropped from
    # the recipe and reads through the snapshot columns below.
    ingredient_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('recipe_ingredients.id', ondelete='SET NULL'),
    )
    # What the recipe asked for at session start.
    ingredient_name: Mapped[str | None] = mapped_column(String(255))
    required_quantity: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))
    required_uom_symbol: Mapped[str | None] = mapped_column(String(10))
    # The amount the cook gave for this line, in the recipe's unit; it replaces the
    # recipe's amount for this session. NULL follows the recipe.
    chosen_quantity: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='SET NULL')
    )
    quantity_consumed: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))
    # Every record a multi-item pick took from, for restore on undo or cancel:
    # [{"item_id": "<uuid>", "quantity": "<decimal>"}]
    picked_items: Mapped[list[Any] | None] = mapped_column(
        JSONB, nullable=True, default=None
    )
    # AVCO rate at consume time, so undo restores at the same cost.
    consumed_valuation_rate: Mapped[Decimal | None] = mapped_column(
        Numeric(12, 2), nullable=True, default=None
    )
    # Value of the stock taken, as the cost layers stated it at that moment. NULL when
    # none of it carried a price.
    consumed_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    status: Mapped[str] = mapped_column(
        String(20), default='pending'
    )  # pending | picked | skipped

    session: Mapped[PickingSession] = relationship(
        'PickingSession', back_populates='items'
    )
    ingredient: Mapped[RecipeIngredient | None] = relationship('RecipeIngredient')
