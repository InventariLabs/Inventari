import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from math import isfinite
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    cast,
    func,
    text,
)
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import (
    InstrumentedAttribute,
    Mapped,
    mapped_column,
    relationship,
    synonym,
)
from sqlalchemy.types import TypeDecorator

from app.core.file_reference import served_url, stored_reference
from app.core.open_package import OPENED_KEY, USE_BY_KEY, effective_expiry
from app.database import Base
from app.schemas.validators import PRICE_MAX_DIGITS, PRICE_SCALE

if TYPE_CHECKING:
    from app.models.category import Category
    from app.models.item_attachment import ItemAttachment
    from app.models.item_history import ItemHistory
    from app.models.organization import Organization
    from app.models.partner import Partner
    from app.models.product_template import ProductTemplate
    from app.models.stock_lot import StockLot
    from app.models.storage_location import StorageLocation
    from app.models.uom import Uom
    from app.modules.stock_takes.models import StockTakeItem
    from app.modules.warehouse.models.document import Document


class FiniteNumeric(TypeDecorator[Any]):
    """Numeric column that refuses non-finite values and heals them on read.

    PostgreSQL stores ``NaN``, and a ``quantity >= 0`` CHECK passes it because NaN sorts
    above every number; one such row breaks the whole items list and the history's JSON.
    The Pydantic schemas guard only HTTP input, not an ORM write such as
    ``Item(**kwargs)``.

    Writes: a non-finite value bound to the column raises ``ValueError``, in ORM
    attribute sets and Core ``update()`` statements alike.

    Reads: one already stored loads as ``nonfinite_read_default``, so the row stays
    readable and deletable from the app.
    """

    impl = Numeric
    cache_ok = True

    def __init__(
        self,
        precision: int,
        scale: int,
        *,
        nonfinite_read_default: Decimal | None,
    ) -> None:
        super().__init__(precision, scale)
        self.nonfinite_read_default = nonfinite_read_default

    def process_bind_param(self, value: Any, dialect: Any) -> Any:
        if isinstance(value, Decimal) and not value.is_finite():
            raise ValueError(f'expected a finite number, got {value!r}')
        if isinstance(value, float) and not isfinite(value):
            raise ValueError(f'expected a finite number, got {value!r}')
        return value

    def process_result_value(self, value: Any, dialect: Any) -> Any:
        if isinstance(value, Decimal) and not value.is_finite():
            return self.nonfinite_read_default
        return value


class Item(Base):
    """Inventory record stored in a specific location."""

    __tablename__ = 'items'
    __table_args__ = (
        Index('ix_items_org_not_deleted', 'organization_id', 'is_deleted'),
        Index(
            'ix_items_org_barcode_active', 'organization_id', 'barcode', 'is_deleted'
        ),
        # One active record per barcode in an organization — the rule the
        # migrations build, declared here so the test databases enforce it.
        Index(
            'uq_items_org_barcode_active',
            'organization_id',
            'barcode',
            unique=True,
            postgresql_where=text('barcode IS NOT NULL AND is_deleted = false'),
        ),
        Index(
            'ix_items_org_template_active',
            'organization_id',
            'template_id',
            'is_deleted',
        ),
        Index(
            'ix_items_org_category_active',
            'organization_id',
            'category_id',
            'is_deleted',
        ),
        Index(
            'ix_items_org_created',
            'organization_id',
            'is_deleted',
            text('created_at DESC'),
        ),
        # The archive's own order, paged by the last row seen
        # (``get_archived_items_async``). The id ascends inside the descending date and
        # breaks ties between records archived at one instant, so a page is read in
        # order, not sorted. Not a partial index: PostgreSQL reads no statistics from
        # one, and without knowing how many records share a date the planner sorts a
        # large group of one instant whole.
        Index(
            'ix_items_org_archived_at',
            'organization_id',
            'is_deleted',
            text('coalesce(deleted_at, created_at) DESC'),
            'id',
        ),
        Index('ix_items_meta_data_gin', 'meta_data', postgresql_using='gin'),
        Index(
            'uq_items_org_serial',
            'organization_id',
            'serial_number',
            unique=True,
            postgresql_where=text('serial_number IS NOT NULL AND is_deleted = false'),
        ),
        # The quant's key, from the records' side: what one batch of one owner holds on
        # one shelf is a sum over this index. With the included columns the stock page's
        # count and each anchor's groups are read off the index alone.
        Index(
            'ix_items_stock_group',
            'organization_id',
            'template_id',
            'storage_location_id',
            'lot_id',
            'owner_id',
            postgresql_include=['quantity', 'is_deleted'],
        ),
        CheckConstraint('quantity >= 0', name='ck_items_quantity_nonneg'),
        # A record with a product stands in a group that has an anchor, the row every
        # write to the group locks (``core_api.stock.lock_async`` creates it). Writing a
        # record into a new group without that lock fails here. MATCH SIMPLE: a record
        # without a product is not checked.
        ForeignKeyConstraint(
            ['organization_id', 'template_id', 'storage_location_id'],
            [
                'stock_anchors.organization_id',
                'stock_anchors.product_template_id',
                'stock_anchors.storage_location_id',
            ],
            name='fk_items_stock_anchor',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    storage_location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='CASCADE'),
        index=True,
    )
    #: The name the API and the contract DTOs give this column: a client
    #: meets a location, the table keeps its storage_location spelling.
    location_id: Mapped[uuid.UUID] = synonym('storage_location_id')
    category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey('categories.id'))
    # The vertical module this record belongs to, if any: the general lists keep a
    # module's records out by it. The category's own ``context_tag`` speaks first, so
    # re-filing a record moves it. Set from the ``meta_data`` namespace a module writes
    # under (AGENTS.md "meta_data namespace convention"), never from the request body.
    module_name: Mapped[str | None] = mapped_column(String(50), index=True)

    name: Mapped[str] = mapped_column(String(255))
    brand: Mapped[str | None] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(String(500))
    uom_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('uoms.id')
    )  # New UoM system
    template_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('product_templates.id')
    )  # Logistics 2.0
    # FiniteNumeric is the real gate against NaN: the `quantity >= 0` CHECK lets it
    # through. The width is that of the records' view this column is summed into; a
    # narrower record could not hold every value the sums can.
    quantity: Mapped[Decimal] = mapped_column(
        FiniteNumeric(12, 3, nonfinite_read_default=Decimal('1.0')),
        # A Decimal, as the column reads back: the ORM keeps the default it sent on the
        # object, and a float would raise in the first sum with a Decimal.
        default=Decimal('1'),
        index=True,
    )
    # A code for a record that has no template. The barcode of a *product* belongs to
    # ``product_templates.barcode``, where a receipt writes it and a scan reads it.
    # ``uq_items_org_barcode_active`` allows a single active bearer, so this column
    # cannot answer for stock standing in two places.
    barcode: Mapped[str | None] = mapped_column(String(50), index=True)
    serial_number: Mapped[str | None] = mapped_column(String(100), index=True)

    # The default is the server's UTC day, which around midnight is the wrong day for an
    # organization east or west of Greenwich. The create path sets the organization's own
    # day; other code that adds a row has to set the date itself.
    added_date: Mapped[date] = mapped_column(Date, default=date.today)
    # expiry_date: justified 3-vertical exception (food/pharma/cosmetics, indexed for
    # FEFO rotation). See backend/AGENTS.md §4, "Permitted exceptions on Item". The
    # freeze date is kept in meta_data['food']['freeze_date'] and the API field reads it
    # from there (services/items/_date_meta.py); the production date in
    # meta_data['manufacturing']['production_date'].
    expiry_date: Mapped[date | None] = mapped_column(Date, index=True)

    shelf_location: Mapped[str | None] = mapped_column(
        String(255)
    )  # e.g. "Top Drawer", "Shelf 2"
    #: The cover picture's reference, never its address: the org-scoped storage key the
    #: upload wrote (``<org>/items/<item_id>/cover.<digest>.<ext>``) or a foreign
    #: ``http(s)`` address. ``image_url`` below builds the address, so moving the files
    #: or switching storage backends changes no row. See ``app.core.file_reference`` and
    #: ``docs/subsystems/FILE_STORAGE.md``.
    image_key: Mapped[str | None] = mapped_column('image_url', String(500))
    meta_data: Mapped[dict[str, Any] | None] = mapped_column(
        postgresql.JSONB
    )  # Vision LLM info, user notes

    # COST TRACKING
    purchase_price: Mapped[Decimal | None] = mapped_column(
        # An empty spreadsheet cell reads as float('nan') here as it does for quantity.
        # Heals to NULL: an unknown price.
        FiniteNumeric(PRICE_MAX_DIGITS, PRICE_SCALE, nonfinite_read_default=None)
    )  # the rate per one stock unit, to a ten-thousandth of a grosz or cent
    currency: Mapped[str | None] = mapped_column(String(3))
    # `purchase_price` above *is* the per-unit rate: it opens a valuation layer at that
    # unit cost, AVCO comes off those layers, and a production cost is rate × quantity.

    # SOFT DELETE
    is_deleted: Mapped[bool] = mapped_column(default=False, index=True)
    is_catalog_entry: Mapped[bool] = mapped_column(default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey('users.id'))
    deletion_reason: Mapped[str | None] = mapped_column(
        String(100)
    )  # USED, DISPOSED, DAMAGED, LOST, EXPIRED

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )
    #: The ORM raises it with every UPDATE, whose WHERE clause names the number it read
    #: (``version_id_col`` below), so a write over a row changed since matches nothing
    #: and is refused. The API sends it as the record's ETag and refuses an edit whose
    #: ``If-Match`` names an older one. A statement-level ``update(Item)`` leaves it
    #: alone unless it raises it itself, as
    #: ``services.items._update.stamp_card_change_async`` does.
    version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default=text('1')
    )

    __mapper_args__ = {'version_id_col': version}

    # Relationships
    organization: Mapped['Organization'] = relationship(back_populates='items')
    storage_location: Mapped['StorageLocation'] = relationship(
        back_populates='items', lazy='selectin'
    )
    category: Mapped['Category | None'] = relationship(
        back_populates='items', lazy='selectin'
    )
    uom: Mapped['Uom | None'] = relationship(lazy='selectin')
    template: Mapped['ProductTemplate | None'] = relationship(
        back_populates='items', lazy='selectin'
    )
    history: Mapped[list['ItemHistory']] = relationship(
        back_populates='item', cascade='all, delete-orphan'
    )
    stock_take_items: Mapped[list['StockTakeItem']] = relationship(
        back_populates='item'
    )
    attachments: Mapped[list['ItemAttachment']] = relationship(
        back_populates='item', cascade='all, delete-orphan'
    )
    # References label_pool.short_code without a database FK: that column is only unique
    # per organization, which a single-column FK cannot express. The label API is the
    # sole writer and keeps it valid.
    label_code: Mapped[str | None] = mapped_column(String(20))

    # Partner / supplier link (core entity)
    partner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'),
        nullable=True,
        index=True,
    )
    partner: Mapped['Partner | None'] = relationship(
        'Partner',
        back_populates='items',
        lazy='select',
        foreign_keys=[partner_id],
    )

    # The batch and the owner this record's stock belongs to. There is one record per
    # batch per owner, so the records' quantities are the only stock number and a quant
    # is their sum. A posting, a move, production, a stock take and the document
    # executor change the record's own batch and owner (backend/AGENTS.md §4).
    lot_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('stock_lots.id', ondelete='SET NULL'),
        nullable=True,
    )
    #: Read-only, for showing the batch's name: the column above is what a
    #: stock path writes.
    lot: Mapped['StockLot | None'] = relationship(viewonly=True)
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'),
        nullable=True,
    )

    # Nothing writes this column. Provenance is ``ItemHistory.source_document_id``, one
    # row per event, which is also what the ``source_document_id`` filter on the items
    # list endpoints reads.
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('documents.id', ondelete='SET NULL'),
        nullable=True,
        index=True,
    )
    source_document: Mapped['Document | None'] = relationship(
        'Document',
        lazy='select',
    )

    def __repr__(self) -> str:
        return f'<Item(name="{self.name}", brand="{self.brand}", quantity={self.quantity})>'

    @hybrid_property
    def effective_expiry_date(self) -> date | None:
        """The earlier of the batch's date and the use-by given at opening."""
        return effective_expiry(self.expiry_date, self.meta_data)

    @effective_expiry_date.inplace.expression
    @classmethod
    def _effective_expiry_date_expression(cls) -> ColumnElement[Any]:
        """The same rule in SQL; ``least`` skips the side that has no date."""
        use_by = cast(cls.meta_data[OPENED_KEY][USE_BY_KEY].astext, Date)
        return func.least(cls.expiry_date, use_by)

    @hybrid_property
    def image_url(self) -> str | None:
        """The cover address a reader loads, built from :attr:`image_key`.

        A foreign address kept on the row is returned as it is.
        """
        return served_url(self.image_key)

    @image_url.inplace.setter
    def _image_url_setter(self, value: str | None) -> None:
        self.image_key = stored_reference(value)

    @image_url.inplace.expression
    @classmethod
    def _image_url_expression(cls) -> InstrumentedAttribute[str | None]:
        """Filters on the column: ``Item.image_url.is_(None)`` keeps working."""
        return cls.image_key

    @property
    def min_quantity(self) -> float | None:
        if self.template is not None and self.template.min_quantity:
            return float(self.template.min_quantity)
        return None

    @property
    def total_weight(self) -> Decimal | None:
        """Weight of this line, in kilograms (or litres for volume).

        A quantity counted in a weight or volume unit is the weight itself; anything
        counted in pieces multiplies the unit weight from its product template.
        Computed, never stored: see ``app.services.items.weight`` and ADR-015.
        """
        measure = self._measure()
        return measure[0] if measure else None

    @property
    def total_weight_unit(self) -> str | None:
        """Which unit ``total_weight`` is expressed in: ``kg`` or ``l``.

        Whichever unit produced the number names it: the line's own, or the template's
        for a line counted in pieces, so six 1.5 l bottles are nine litres. A product
        without a weight unit falls back to kilograms, as ``total_weight`` does.
        """
        measure = self._measure()
        return measure[1] if measure else None

    def _measure(self) -> tuple[Decimal, str] | None:
        from app.services.items.weight import line_measure

        template = self.template
        weight_uom = template.weight_uom if template is not None else None
        return line_measure(
            self.quantity,
            uom_category=self.uom.category.name
            if self.uom is not None and self.uom.category is not None
            else None,
            uom_factor=self.uom.factor if self.uom is not None else None,
            weight_value=template.weight_value if template is not None else None,
            weight_uom_factor=weight_uom.factor if weight_uom is not None else None,
            weight_uom_category=weight_uom.category.name
            if weight_uom is not None and weight_uom.category is not None
            else None,
        )

    @property
    def storage_location_name(self) -> str | None:
        return self.storage_location.name if self.storage_location else None

    @property
    def location_name(self) -> str | None:
        """The name the API gives :attr:`storage_location_name`."""
        return self.storage_location_name

    @property
    def uom_symbol(self) -> str | None:
        return self.uom.symbol if self.uom else None

    @property
    def template_name(self) -> str | None:
        return self.template.name if self.template else None

    @property
    def template_barcode(self) -> str | None:
        """The code on the product card, where a scanned or typed code is kept."""
        return self.template.barcode if self.template else None
