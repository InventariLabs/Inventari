import uuid
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, ForeignKey, Integer, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.item import Item
    from app.models.organization import Organization


class Category(Base):
    """Classification groups for inventory items, in any vertical: "Dairy", "Power
    Tools", "Fiction".
    """

    __tablename__ = 'categories'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100))
    code: Mapped[str | None] = mapped_column(String(100), index=True)
    # ``context_tag`` says who owns the category (a module or vertical, set in the
    # module's declarations; it feeds module_scope) and is never user-editable.
    # ``group_label`` is the organization's own grouping, typed by the user: a label,
    # not a code, kept verbatim.
    context_tag: Mapped[str | None] = mapped_column(
        String(100), index=True
    )  # Neutral context label for vertical-agnostic routing (e.g. 'cold_storage', 'equipment', 'media').
    group_label: Mapped[str | None] = mapped_column(String(50))
    icon: Mapped[str | None] = mapped_column(String(100))
    # Both optional: NULL leaves the frontend to resolve them by cascade. ``emoji`` is a
    # single glyph; ``color`` is a Tailwind palette KEY (e.g. "indigo"), not a hex
    # value, because Tailwind's JIT purge strips dynamic ``bg-[#...]`` classes.
    emoji: Mapped[str | None] = mapped_column(String(32))
    color: Mapped[str | None] = mapped_column(String(16))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    meta_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # The removal strategy ('FIFO' or 'FEFO') a product minted under this
    # category starts with. Read once, when the product is created; the
    # product's own ``removal_strategy`` is what the stock engine reads.
    default_removal_strategy: Mapped[str | None] = mapped_column(String(10))

    # Module integration fields
    module_name: Mapped[str | None] = mapped_column(String(50), index=True)
    is_active: Mapped[bool] = mapped_column(default=True, index=True)

    # JSON array of field definitions
    # Example: [{"key": "author", "label": "Author", "type": "text", "visible": true, "required": false}]
    field_definitions: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, server_default='[]'
    )

    # Relationships
    organization: Mapped['Organization'] = relationship(backref='custom_categories')
    items: Mapped[list['Item']] = relationship(back_populates='category')

    def __repr__(self) -> str:
        return f'<Category(name="{self.name}", tag="{self.context_tag}")>'
