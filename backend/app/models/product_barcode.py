import uuid
from datetime import UTC, datetime

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ProductBarcode(Base):
    """A further barcode a product is known by, beside its own.

    The same goods from another supplier or in a new package carry another
    code, and scan as one product. ``ProductTemplate.barcode`` stays the code
    that labels, documents and exports print; the ones here are only read.

    Only an organization's own product has them: a shared one is everybody's.
    The constraint keeps a code to one product here; that no other product has
    it as its *main* code is checked by ``app.services.product_barcodes``.
    """

    __tablename__ = 'product_barcodes'
    __table_args__ = (
        UniqueConstraint(
            'organization_id', 'barcode', name='uq_product_barcodes_org_barcode'
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE')
    )
    template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'), index=True
    )
    barcode: Mapped[str] = mapped_column(String(50))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
