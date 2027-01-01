import uuid
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

#: The category a piece is counted in. A pack, a can or a box each seed into
#: a category of their own, and only a piece is what the card's weight or
#: volume describes (ADR-015) — a pack holds a number of pieces nobody wrote.
PIECE_CATEGORY = 'Unit'


class UomCategory(Base):
    """Category of units, e.g. Weight, Volume, Unit, Length.

    Units can only be converted within the same category. organization_id is NULL for
    system-provided categories.
    """

    __tablename__ = 'uom_categories'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(50))

    uoms: Mapped[list['Uom']] = relationship(back_populates='category')

    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'name',
            name='uq_uom_category_org_name',
        ),
    )


class Uom(Base):
    """Unit of Measure, e.g. kg, g, lb, oz.

    organization_id is NULL for system-provided units.
    """

    __tablename__ = 'uoms'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
        nullable=True,
    )
    category_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('uom_categories.id'))
    name: Mapped[str] = mapped_column(String(50))
    symbol: Mapped[str] = mapped_column(String(10))

    #: How many reference units one of this unit is. Exact: against a ``double
    #: precision`` factor every SQL expression that multiplies a stored quantity would
    #: finish in binary floating point. The digits cover a US gallon in millilitres
    #: (3785.41) and a milligram in grams (0.001).
    factor: Mapped[Decimal] = mapped_column(Numeric(18, 9), default=Decimal('1'))
    is_reference: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
    )
    is_system: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
    )

    #: The smallest step this unit is counted in — 1 for pieces, 0.001 for grams. Exact
    #: like ``factor``: it is compared against ``numeric`` quantities.
    rounding: Mapped[Decimal] = mapped_column(Numeric(12, 6), default=Decimal('0.01'))

    category: Mapped['UomCategory'] = relationship(
        back_populates='uoms', lazy='selectin'
    )

    @property
    def category_name(self) -> str | None:
        """The kind of unit, or None when the category is not loaded.

        Reading it must not query: an async session refuses a lazy load.
        """
        category = self.__dict__.get('category')
        return category.name if category is not None else None

    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'name',
            name='uq_uom_org_name',
        ),
        # One reference unit per category: every conversion in the category
        # is a factor against it.
        Index(
            'uq_uom_category_reference',
            'category_id',
            unique=True,
            postgresql_where=text('is_reference = true'),
        ),
    )
