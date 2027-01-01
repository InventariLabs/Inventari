"""Unit schemas shared by items, document lines and shopping lists."""

from typing import TYPE_CHECKING

from app.core.contracts import UomInfoDTO

if TYPE_CHECKING:
    from app.models.uom import Uom


class UomInfo(UomInfoDTO):
    """Compact unit for embedding in other schemas.

    ``UomInfoDTO`` under the component name this API has always published.
    """


class UomInfoWithCategory(UomInfo):
    """The embedded UoM plus the category name, as item responses carry it."""

    category_name: str | None = None

    @classmethod
    def from_orm_with_category(cls, uom: 'Uom') -> 'UomInfoWithCategory':
        return cls(
            id=uom.id,
            name=uom.name,
            symbol=uom.symbol,
            rounding=uom.rounding,
            category_name=uom.category.name if uom.category else None,
        )


__all__ = ['UomInfo', 'UomInfoWithCategory']
