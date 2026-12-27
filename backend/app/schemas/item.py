from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ModelWrapValidatorHandler,
    PrivateAttr,
    field_validator,
    model_validator,
)

from app.core.exceptions import ServiceRejectionError
from app.core.open_package import effective_expiry, use_by_of
from app.schemas._common import RefusedRowsFile
from app.schemas.category import Category
from app.schemas.pagination import KeysetPaginatedResponse, PaginatedResponse
from app.schemas.product_template import ProductTemplate
from app.schemas.uom import UomInfoWithCategory
from app.schemas.validators import (
    QUANTITY_MAX,
    ProductBarcode,
    ProductMeasure,
    RemovalStrategy,
    ShelfLifeDays,
    UnitPrice,
    decimal_from_int_float,
    empty_string_to_none,
    normalize_barcode,
    normalize_sku,
    quantize_quantity,
)

#: Shared with documents and shopping lists, so the step a unit is counted in cannot
#: drift between them.
UomInfo = UomInfoWithCategory


class _QuantityAsNamed(BaseModel):
    """Keeps the quantity the client named beside the store's rounded one.

    The schema cuts ``quantity`` to three places, so the unit's precision gate must read
    ``quantity_as_named``: 1.1234 kg would reach it as 1.123 and pass.
    """

    _quantity_as_named: Decimal | None = PrivateAttr(default=None)

    @model_validator(mode='wrap')
    @classmethod
    def _remember_quantity_as_named(
        cls, data: Any, handler: ModelWrapValidatorHandler[Self]
    ) -> Self:
        model = handler(data)
        if isinstance(data, dict) and data.get('quantity') is not None:
            model._quantity_as_named = Decimal(decimal_from_int_float(data['quantity']))
        return model

    @property
    def quantity_as_named(self) -> Decimal | None:
        """The quantity before the store's rounding; ``quantity`` when unset."""
        if self._quantity_as_named is not None:
            return self._quantity_as_named
        quantity: Decimal | None = getattr(self, 'quantity', None)
        return quantity


class ItemBase(BaseModel):
    name: str
    brand: str | None = None
    description: str | None = None
    uom_id: UUID | None = None  # Logistics 2.0
    #: ``le`` mirrors the column (numeric(12, 3)), so an over-large value is refused
    #: with the bound named, not by the driver's overflow.
    quantity: Decimal = Field(default=Decimal('1.0'), ge=0, le=QUANTITY_MAX)
    barcode: str | None = None
    serial_number: str | None = None
    expiry_date: date | None = None
    freeze_date: date | None = None  # freeze date/date added to storage
    shelf_location: str | None = None
    metadata: dict[str, Any] | None = None

    # Conversion helpers (Logistics 2.0)
    weight_value: ProductMeasure | None = None
    weight_uom_id: UUID | None = None
    volume_value: ProductMeasure | None = None
    volume_uom_id: UUID | None = None

    # COST TRACKING
    purchase_price: Decimal | None = None
    currency: str | None = None

    @field_validator('barcode', mode='before')
    @classmethod
    def normalize_barcode_field(cls, v: Any) -> Any:
        return normalize_barcode(v)

    @field_validator(
        'brand',
        'shelf_location',
        'category_id',
        mode='before',
        check_fields=False,
    )
    @classmethod
    def empty_string_to_none_field(cls, v: Any) -> Any:
        return empty_string_to_none(v)

    @field_validator('expiry_date', 'freeze_date', mode='before')
    @classmethod
    def empty_string_date_to_none(cls, v: Any) -> Any:
        if v == '' or v is None:
            return None
        return v

    @field_validator('quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)

    @field_validator('quantity', mode='after')
    @classmethod
    def to_store_precision(cls, v: Any) -> Any:
        return quantize_quantity(v)


#: A record's unit is its product template's, the reference every other reader works
#: from. Keeping a record in another unit is a deliberate choice: the caller says so
#: here, and the record's history keeps it. The ``items`` table has no such column, so
#: create and update pop it from the payload.
_UNIT_CONFIRMATION_FIELD = 'unit_confirmed_over_template'


def _take_unit_confirmation(update_data: dict[str, Any]) -> bool:
    """Pop the confirmation flag off the payload; ``False`` when nobody sent it."""
    return bool(update_data.pop(_UNIT_CONFIRMATION_FIELD, False))


def _fold_meta_data_spelling(data: Any) -> Any:
    """Accept ``meta_data``, the column's own name, for this schema's ``metadata``.

    Pydantic drops an unknown key silently, so the documented name would answer 201 and
    lose the payload. Both spellings at once are refused, not settled for one of them.

    The value is saved as sent, validated like a module's own write
    (``core_api.items.update_meta_data_async``). No whitelist of namespaces applies
    here: that gate is for ``ProductTemplate.meta_data`` only.
    """
    if isinstance(data, BaseModel):
        return data
    try:
        payload = dict(data)
    except (TypeError, ValueError):
        return data
    if 'meta_data' not in payload:
        return data
    if 'metadata' in payload:
        raise ServiceRejectionError('meta_data_spelled_twice')
    payload['metadata'] = payload.pop('meta_data')
    return payload


class ItemCreate(_QuantityAsNamed, ItemBase):
    location_id: UUID
    category_id: UUID | None = None
    template_id: UUID | None = None
    image_url: str | None = None
    #: The receipt date of the goods, for a writer that knows it (a bulk import, a split
    #: off an older record). Unset or null, it is today where the organization is.
    added_date: date | None = None
    #: ``True`` says the caller knows the unit differs from the matched product
    #: template's and wants it anyway (AGENTS.md §4). Ignored when the two agree.
    unit_confirmed_over_template: bool = False
    #: Written to the product card the record joins, like ``weight_value`` above
    #: (ADR-015): the threshold is the product's, not the record's.
    min_quantity: float | None = None
    #: The order the product's stock leaves in, written to the card like
    #: ``min_quantity``. Left unset, a card minted by this call takes its
    #: category's default; a card that already exists keeps its own.
    removal_strategy: RemovalStrategy | None = None
    #: The product's SKU, written to the card like ``min_quantity``. Left unset, a card
    #: minted by this call takes the organization's next number.
    sku: str | None = None
    #: How long the product keeps sealed, opened and frozen, in days, written
    #: to the card like ``min_quantity``. Left unset, the card keeps its own.
    shelf_life_days: ShelfLifeDays | None = None
    opened_shelf_life_days: ShelfLifeDays | None = None
    frozen_shelf_life_days: ShelfLifeDays | None = None
    # Bounded here and not on ``ItemBase``, which the response model shares.
    purchase_price: UnitPrice | None = None

    @field_validator('sku', mode='before')
    @classmethod
    def normalize_sku_field(cls, v: Any) -> Any:
        return normalize_sku(v)

    @model_validator(mode='before')
    @classmethod
    def _accept_meta_data_spelling(cls, data: Any) -> Any:
        return _fold_meta_data_spelling(data)

    @field_validator('currency', mode='before')
    @classmethod
    def default_currency(cls, v: Any) -> Any:
        return v or None


class ItemUpdate(_QuantityAsNamed):
    name: str | None = None
    brand: str | None = None
    description: str | None = None
    uom_id: UUID | None = None  # Logistics 2.0
    quantity: Decimal | None = Field(default=None, ge=0, le=QUANTITY_MAX)
    barcode: str | None = None
    serial_number: str | None = None
    location_id: UUID | None = None
    #: See :data:`_UNIT_CONFIRMATION_FIELD`: the confirmation an update owes
    #: when it moves a record onto a unit its template does not keep.
    unit_confirmed_over_template: bool = False

    @field_validator('barcode', mode='before')
    @classmethod
    def normalize_barcode_field(cls, v: Any) -> Any:
        return normalize_barcode(v)

    expiry_date: date | None = None
    freeze_date: date | None = None  # freeze date/date added to storage
    shelf_location: str | None = None
    category_id: UUID | None = None
    metadata: dict[str, Any] | None = None
    image_url: str | None = None

    # COST TRACKING
    purchase_price: UnitPrice | None = None
    currency: str | None = None

    # Product-level fields, written to the item's template (ADR-015)
    min_quantity: float | None = None
    weight_value: ProductMeasure | None = None
    weight_uom_id: UUID | None = None
    removal_strategy: RemovalStrategy | None = None
    #: The further barcodes the product scans by, beside its own: the whole
    #: list, changed on its card. An empty one (or ``None``) clears them.
    extra_barcodes: list[ProductBarcode] | None = None
    #: The product's SKU, changed on its card. ``None`` (or blank) clears it.
    sku: str | None = None
    #: How long the product keeps sealed, opened and frozen, changed on its
    #: card. ``None`` clears a number.
    shelf_life_days: ShelfLifeDays | None = None
    opened_shelf_life_days: ShelfLifeDays | None = None
    frozen_shelf_life_days: ShelfLifeDays | None = None

    @field_validator('sku', mode='before')
    @classmethod
    def normalize_sku_field(cls, v: Any) -> Any:
        return normalize_sku(v)

    @field_validator('quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)

    @field_validator('quantity', mode='after')
    @classmethod
    def to_store_precision(cls, v: Any) -> Any:
        return quantize_quantity(v)

    @model_validator(mode='before')
    @classmethod
    def _accept_meta_data_spelling(cls, data: Any) -> Any:
        return _fold_meta_data_spelling(data)


class ItemMove(BaseModel):
    to_location_id: UUID
    notes: str | None = None
    #: The date the goods keep to once moved, when the move changes it —
    #: into a freezer, where the card's frozen days propose one. Left out,
    #: the record keeps its own.
    expiry_date: date | None = None


class ItemQuantityUpdate(_QuantityAsNamed):
    #: No ``le`` on purpose: a stock take also builds this from values its own endpoint
    #: has parsed, where a pydantic refusal would surface as a defect. The ceiling
    #: stands on the writer, ``apply_quantity_change_async``.
    quantity: Decimal = Field(ge=0)

    @field_validator('quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)

    @field_validator('quantity', mode='after')
    @classmethod
    def to_store_precision(cls, v: Any) -> Any:
        return quantize_quantity(v)


class ItemQuantityAdd(ItemQuantityUpdate):
    """A step added to a record's quantity, not the figure it ends at.

    It is added to the number read under the record's lock, so two people adding one
    each leave it two higher.
    """

    quantity: Decimal = Field(gt=0)


class ItemImportMapping(BaseModel):
    name: str
    brand: str | None = None
    quantity: str | None = None
    expiry_date: str | None = None
    barcode: str | None = None
    location: str | None = None
    category: str | None = None
    purchase_price: str | None = None


#: The kinds of record a move from Grocy does not bring, as the summary names
#: them.
LeftBehindKind = Literal[
    'inactive_products',
    'inactive_locations',
    'inactive_product_groups',
    'inactive_stores',
    'extra_barcodes',
    'unit_conversions',
    'units_as_pieces',
    'prices_below_a_cent',
    'days_after_thawing',
    'pictures',
    'parent_products',
    'own_field_values',
    'shopping_list_entries',
    'recipes',
    'meal_plan',
    'chores',
    'batteries',
    'tasks',
    'equipment',
]


class ImportLeftBehind(BaseModel):
    """One kind of record the file holds and the move did not bring."""

    what: LeftBehindKind
    count: int
    #: For ``units_as_pieces``: the units no unit here matched, whose stock
    #: came across counted in pieces.
    names: list[str] = []
    #: A switched-on module was to bring this kind, and its part failed: none
    #: of it came across, and a second run of the file tries again.
    failed: bool = False


class ImportBarcodeJoin(BaseModel):
    """A product of the file that a barcode puts under one of another name."""

    name: str
    #: The product that has the barcode, by its own name.
    product: str


class ImportBrought(BaseModel):
    """A module's part of a move, as one sentence in the reader's language."""

    module: str
    sentence: str


#: What of a row named the product it was matched to.
ImportMatchedBy = Literal['record_id', 'label_code', 'sku', 'barcode', 'name']

#: Why a row that names stock already here was added all the same: the
#: product had no record at the row's location, or earlier rows of the sheet
#: had already written every record it has.
ImportAddedBecause = Literal['new_location', 'records_written']


class ImportRowOutcome(BaseModel):
    """What became of one row of a sheet that was not refused, and why."""

    #: Data rows from 1, as the refusals number them.
    row: int
    #: The name the row gives; ``product`` keeps its own where the two differ.
    name: str
    #: ``joined`` went under a product that was here before the file; ``added``
    #: did not, so it made a product or went under one an earlier row made.
    outcome: Literal['added', 'joined', 'updated', 'skipped']
    #: The product the row was matched to, named as it was before the row.
    product: str | None = None
    matched_by: ImportMatchedBy | None = None
    added_because: ImportAddedBecause | None = None


class ItemImportResponse(BaseModel):
    """What one import did, including the locations and categories it created.

    ``updated`` and ``skipped`` count rows that named stock already here, under the mode
    chosen; a product without stock that is already here counts as skipped in every
    mode. ``rows`` says what became of each row that was not refused; ``errors`` holds
    the refused ones. A row with a quantity column per location counts once for every
    location it puts stock into, in ``total`` as in ``imported``.

    ``joined_existing`` counts the imported rows filed under a product that already
    existed, by its barcode or by its name and brand. When two rows of one sheet make a
    product together, the second counts here, and ``joined_earlier`` says how many
    joined a product the file itself made.

    A Grocy database file answers in the same shape, its products and batches standing
    for rows: ``skipped`` counts what an earlier run brought, ``created_suppliers`` the
    stores it created, ``left_behind`` what the move did not bring, ``joined_by_barcode``
    the products a barcode put under one of another name, and ``rows`` stays empty. A
    sheet leaves ``created_suppliers``, ``left_behind`` and ``joined_by_barcode`` empty.
    """

    total: int
    imported: int
    joined_existing: int = 0
    joined_earlier: int = 0
    updated: int = 0
    skipped: int = 0
    failed: int
    errors: list[dict[str, Any]] = []
    rows: list[ImportRowOutcome] = []
    #: Every refused row of a sheet, to correct and upload alone.
    refused_file: RefusedRowsFile | None = None
    created_locations: list[str] = []
    created_categories: list[str] = []
    created_suppliers: list[str] = []
    joined_by_barcode: list[ImportBarcodeJoin] = []
    left_behind: list[ImportLeftBehind] = []
    #: What switched-on modules brought from the same file (a Grocy move's
    #: shopping lists); empty for a sheet.
    brought_by_modules: list[ImportBrought] = []


class ImportStockChange(BaseModel):
    """A record's number before and after an import, in the record's unit."""

    product_id: UUID
    name: str
    location: str
    unit: str | None
    before: Decimal
    after: Decimal


class ItemImportCheckResponse(BaseModel):
    """What a sheet would do to stock that is already here.

    ``rows`` and ``rows_in_stock`` are zero for a sheet that carries no stock.
    The changes are those of an import that overwrites: the first few, and the
    number of records and of products they are out of.
    """

    rows: int
    rows_in_stock: int
    changed_products: int = 0
    changed_records: int = 0
    changes: list[ImportStockChange] = []


class GrocyFileAnalysis(BaseModel):
    """What a Grocy database file holds, read before anything is written.

    ``already_imported`` is what an earlier run brought; the ``new_`` lists name what
    the move would create. ``currency`` is the organization's: Grocy keeps its own
    outside the file, so prices are read in this one. ``steps`` is what the move's
    progress counts: every batch, and every product without stock.
    ``joined_by_barcode`` names the products the move would put under one of another
    name, because it has their barcode.
    """

    products: int
    stock_entries: int
    already_imported: int
    locations: int
    product_groups: int
    stores: int
    shopping_list_entries: int
    new_locations: list[str]
    new_categories: list[str]
    new_suppliers: list[str]
    currency: str | None
    steps: int
    joined_by_barcode: list[ImportBarcodeJoin]
    left_behind: list[ImportLeftBehind]


class ItemImportJobResponse(BaseModel):
    """An import running in the background, and how far it has got.

    A sheet too long for one request is answered with this (HTTP 202). Read it again at
    ``GET /items/import/jobs/{id}`` until ``status`` is ``done`` (``result`` holds the
    synchronous answer) or ``failed`` (``error`` says why).
    """

    id: UUID
    status: Literal['running', 'done', 'failed']
    total: int
    processed: int
    result: ItemImportResponse | None = None
    error: str | None = None


class ItemExportJobResponse(BaseModel):
    """An export running in the background, and how far it has got.

    A sheet too long for one request is answered with this (HTTP 202). Read it again at
    ``GET /items/export/jobs/{id}`` until ``status`` is ``done`` (the workbook is at
    ``GET /items/export/jobs/{id}/file`` for a day) or ``failed`` (``error`` says why).
    ``total`` counts the records the sheet holds.
    """

    id: UUID
    status: Literal['running', 'done', 'failed']
    total: int
    processed: int
    error: str | None = None


class Item(ItemBase):
    id: UUID
    location_id: UUID
    category_id: UUID | None = None
    template_id: UUID | None = None
    label_code: str | None = None
    added_date: date
    freeze_date: date | None = None  # freeze date/date added to storage
    image_url: str | None = None
    created_at: datetime
    updated_at: datetime
    #: The number of the record's last write, the one its ETag carries: an
    #: edit that sends it back as ``If-Match`` is refused when it moved.
    version: int
    category: Category | None = None
    template: ProductTemplate | None = None
    min_quantity: float | None = None  # from ProductTemplate via property
    # Weight of the line, computed from the template's unit weight
    # (app.services.items.weight): read-only, never stored on the item.
    weight: Decimal | None = None
    # The unit of ``weight``: 'kg', or 'l' for items counted by volume.
    weight_unit: str | None = None
    uom: UomInfo | None = None  # Logistics 2.0 – embedded for frontend display
    source_document_id: UUID | None = None  # PZ/WZ/MM that created this item
    #: The use-by given when the package was opened, and the day the record is judged
    #: by: the earlier of that and the batch's ``expiry_date``. Both are read-only.
    use_by_date: date | None = None
    effective_expiry_date: date | None = None
    #: The name of the batch the record holds, which tells two records of one
    #: product apart. Read by the items list and the record page.
    lot_name: str | None = None
    #: How much of this record other documents hold, and how much can still be taken.
    #: Set only where the caller asked for availability.
    reserved_quantity: Decimal | None = None
    available_quantity: Decimal | None = None
    #: The production run that made this record, when its birth says a run
    #: did. Read on the record page so its cost and batch are named right.
    production_order_number: str | None = None

    # SOFT DELETE fields (for archived items)
    is_deleted: bool = False
    deleted_at: datetime | None = None
    deleted_by: UUID | None = None
    deletion_reason: str | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode='before')
    @classmethod
    def map_meta_data_to_metadata(cls, data: Any) -> Any:
        # A Pydantic instance, such as the CoreAPI's ItemDTO. Its UomDTO has no
        # ``category`` relation, so ``from_orm_with_category`` would raise
        # AttributeError: build UomInfo from the flat fields.
        if isinstance(data, BaseModel):
            data_dict = data.model_dump()
            uom = data_dict.get('uom')
            if isinstance(uom, dict) and uom.get('id') is not None:
                # Without a rounding in the DTO the schema default stands in.
                step = uom.get('rounding')
                data_dict['uom'] = UomInfo(
                    id=uom['id'],
                    name=uom.get('name', ''),
                    symbol=uom.get('symbol', ''),
                    category_name='',
                    **({'rounding': step} if step is not None else {}),
                )
            if 'meta_data' in data_dict:
                data_dict['metadata'] = data_dict.pop('meta_data')
            elif 'metadata' not in data_dict:
                data_dict['metadata'] = None
            return data_dict
        # Handle SQLAlchemy model instances
        if hasattr(data, '__dict__') and 'meta_data' in data.__dict__:
            data_dict = data.__dict__.copy()
            # ``freeze_date`` is kept in meta_data['food']; the API shows it flat.
            _food = (data_dict.get('meta_data') or {}).get('food') or {}
            if _food.get('freeze_date') is not None:
                data_dict['freeze_date'] = _food['freeze_date']
            data_dict['metadata'] = data_dict.pop('meta_data')
            # Only where the query loaded it: reading it here would query.
            lot = data_dict.get('lot')
            data_dict['lot_name'] = lot.name if lot is not None else None
            # Populate uom from the relationship if available
            if hasattr(data, 'uom') and data.uom is not None:
                data_dict['uom'] = UomInfo.from_orm_with_category(data.uom)
            # The column sits in ``__dict__`` under its own name, not the API's.
            data_dict['location_id'] = data.location_id
            # Properties are not in ``__dict__``. ``image_url`` is built from the stored
            # key (app/core/file_reference.py).
            data_dict['image_url'] = data.image_url
            if hasattr(data, 'min_quantity'):
                data_dict['min_quantity'] = data.min_quantity
            if hasattr(data, 'total_weight'):
                data_dict['weight'] = data.total_weight
            if hasattr(data, 'total_weight_unit'):
                data_dict['weight_unit'] = data.total_weight_unit
            return data_dict
        # Handle dict input
        elif isinstance(data, dict):
            if 'meta_data' in data:
                data['metadata'] = data.pop('meta_data')
            elif 'metadata' not in data:
                data['metadata'] = None
        return data

    @model_validator(mode='after')
    def fix_metadata_property(self) -> Self:
        # Override the SQLAlchemy .metadata property with the actual meta_data value
        if hasattr(self, '__dict__') and 'meta_data' in self.__dict__:
            object.__setattr__(self, 'metadata', self.__dict__['meta_data'])
        self.use_by_date = use_by_of(self.metadata)
        self.effective_expiry_date = effective_expiry(self.expiry_date, self.metadata)
        return self


class ItemConsumeRequest(BaseModel):
    quantity: Decimal = Field(default=Decimal('1.0'), gt=0)
    #: The unit ``quantity`` is said in, one of the same kind as the record's.
    #: Left out, the number is in the record's own unit.
    uom_id: UUID | None = None
    reason: str | None = 'USED'
    notes: str | None = None

    @field_validator('quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)


class ItemUsePartiallyRequest(BaseModel):
    """What is left of a package, said in the unit the person sees on it.

    ``left`` absent only marks the package as opened. ``left_uom_id`` is the
    unit ``left`` is in — the weight or volume on the bag; without it the
    number is in the product's own unit (0.75 of a piece).
    """

    left: Decimal | None = Field(default=None, ge=0)
    left_uom_id: UUID | None = None
    #: Optional day after which the opened package should not be used. Sent
    #: as ``null`` it clears one; left out it changes nothing.
    use_by: date | None = None

    @field_validator('left', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)


class ItemUseByRequest(BaseModel):
    """The use-by of an opened package: a date, or ``null`` to clear it."""

    use_by: date | None = None


class ItemDiscardRequest(BaseModel):
    quantity: Decimal = Field(default=Decimal('1.0'), gt=0)
    #: As on :class:`ItemConsumeRequest`.
    uom_id: UUID | None = None
    reason: str  # 'expired', 'damaged', 'lost'
    notes: str | None = None

    @field_validator('quantity', mode='before')
    @classmethod
    def to_decimal(cls, v: Any) -> Any:
        return decimal_from_int_float(v)


class ItemDeleteRequest(BaseModel):
    #: The reason the delete carried, or None. Never default it: the bulk confirmation
    #: and the mobile swipe do not ask, and the archive reads a missing reason as
    #: unknown.
    reason: str | None = None
    notes: str | None = None


class ItemBulkUpdate(BaseModel):
    item_ids: list[UUID]

    update_data: ItemUpdate


class ProductPacks(BaseModel):
    """The records one row of a per-product list stands for."""

    #: Every record of the row, the one that goes first standing first.
    ids: list[UUID]
    #: What they hold together, in the unit of the row's own record.
    quantity: Decimal
    #: How many different locations they stand in.
    places: int


class ItemListRow(Item):
    """A row of the items list: a record, or the records of one product."""

    #: Filled only when the list is asked for one row per product.
    packs: ProductPacks | None = None


class ItemListResponse(PaginatedResponse[ItemListRow]):
    """A page of the items list.

    A named type, so the OpenAPI schema and the generated client stay stable.
    """

    limit: int = 100
    offset: int = 0
    has_more: bool = False


class UnitQuantity(BaseModel):
    """A quantity of stock in one unit: 12 packs, 40 pieces."""

    uom_symbol: str
    quantity: Decimal


class ItemAggregates(BaseModel):
    """Totals over the whole filtered set, for the list footer.

    ``total_weight`` is in kilograms. A line counted in a volume unit adds litres to
    ``total_volume`` instead, by the rule of ``Item.total_weight_unit``. A row without a
    weight adds to neither.

    ``value_source`` says where ``total_value`` comes from: the cost ledger, each record
    at its product's layer-average rate, where the organization keeps one; otherwise the
    price on each record. ``unpriced_count`` is how many rows had nothing to price them
    with. The ledger knows products, not locations, so for a filtered request it answers
    ``total_value`` null and ``value_source`` ``not_available_under_filter``; a value
    read from record prices is given under a filter too.
    """

    count: int
    product_count: int
    total_weight: float
    total_volume: float
    #: The stock counted in whole units (pieces, packs), per unit: what the
    #: weight and the volume do not carry.
    counted_units: list[UnitQuantity] = []
    total_value: float | None
    #: The part of ``total_value`` that belongs to no record on a shelf: what
    #: production runs under way took off the shelves and have not put back.
    #: Zero unless the ledger prices the whole organization and a run is open.
    work_in_progress_value: float = 0.0
    value_source: str
    unpriced_count: int
    #: Records whose product has a priced cost history only in a currency other than the
    #: organization's: left out of the figure for that, not for a missing history.
    excluded_currency_count: int = 0
    #: The currencies that history is in, named for the reader.
    excluded_currencies: list[str] = []
    #: True when the summed set leaves out the items a vertical module owns, as the
    #: default view does. The statistics tile sums the whole ledger, so the figures
    #: differ by those items and the footer says so.
    excludes_module_items: bool = False
    #: True when the ledger holds open layers for products this list has no
    #: record of — the other reason the footer is below the statistics tile.
    excludes_unlisted_layers: bool = False


class AttentionCounts(BaseModel):
    """How much of the stock needs a hand, one number per rule.

    ``expired`` and ``expiring_soon`` count records in internal locations; ``low_stock``
    counts products, because the threshold belongs to the product. ``records`` is the
    number of rows the "needs attention" list opens with, not the sum of the three,
    whose units differ.
    """

    expired: int
    expiring_soon: int
    low_stock: int
    records: int


class ArchivedCategoryBrief(BaseModel):
    id: UUID
    name: str
    #: The seed code, when this category has one — the reader's language
    #: names the category through it, and the record name is the fallback.
    code: str | None = None
    icon: str | None = None


class ArchivedItemSchema(BaseModel):
    id: UUID
    name: str
    location_id: UUID
    #: The shelf inside the location, when the record named one.
    shelf_location: str | None = None
    category_id: UUID | None = None
    quantity: Decimal = Decimal('0')
    #: The unit the quantity is counted in, so the restore line can state it.
    uom_symbol: str | None = None
    purchase_price: Decimal | None = None
    currency: str | None = None
    is_deleted: bool = True
    deleted_at: datetime | None = None
    deleted_by: UUID | None = None
    deletion_reason: str | None = None
    #: What the person typed under "Notes" in the delete dialog, if anything.
    deletion_notes: str | None = None
    category: ArchivedCategoryBrief | None = None


class ArchivedItemListResponse(KeysetPaginatedResponse[ArchivedItemSchema]):
    """A page of the archived items list, paged by the last row seen."""

    limit: int = 50
    offset: int = 0
    has_more: bool = False
