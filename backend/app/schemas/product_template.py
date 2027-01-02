from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.schemas.validators import (
    HyphenlessCode,
    ProductMeasure,
    RemovalStrategy,
    ShelfLifeDays,
    normalize_barcode,
    normalize_sku,
)


class ProductTemplateLookupResult(BaseModel):
    product_template_id: UUID | None = None
    name: str
    brand: str | None
    barcode: str | None
    sku: str | None = None
    uom_id: UUID | None
    uom_symbol: str | None
    #: The unit's own name (`kilogram`), so a form can show the unit without looking it
    #: up.
    uom_name: str | None = None
    #: Unit categories besides the card's own that an amount can be named in: pieces
    #: on a card kept by weight or volume, or the reverse, when the card says what
    #: one piece measures. Any other category is refused on saving.
    bridged_uom_category_ids: list[UUID] = Field(default_factory=list)
    image_url: str | None
    description: str | None
    weight_value: float | None
    #: How many days the product keeps sealed and frozen, so a form adding a
    #: record of it can propose the date; None when the card names no number.
    shelf_life_days: int | None = None
    frozen_shelf_life_days: int | None = None
    source: Literal['local', 'off'] = 'local'


class ProductTemplateStockResponse(BaseModel):
    """How much of one product the organization has on its shelves.

    The number a threshold is measured against: the product's total, not the quantity of
    one record.
    """

    product_template_id: UUID
    #: Summed over internal locations only, the rule the dashboard tile and the
    #: purchasing engine read: stock in a customer or production location has left the
    #: shelf.
    total_quantity: Decimal
    uom_symbol: str | None = None
    #: Whether the organization ever put the product anywhere. One that has no
    #: records is edited on the product itself.
    has_records: bool
    #: Whether the products list has an empty record to show in its used-up
    #: view: a live record with nothing left in it.
    has_used_up_records: bool


class ProductTemplateCountResponse(BaseModel):
    """Answer to "is the product catalog empty"."""

    count: int


class GeneratedProductCode(BaseModel):
    """An internal EAN-13 for a product without a manufacturer's code."""

    barcode: str


class ProductTemplateBase(BaseModel):
    #: Every string bound here mirrors its column's ``String(n)``, so a longer value is
    #: a translated 422 instead of the driver's truncation error (a 500).
    name: str = Field(max_length=255)
    brand: str | None = Field(None, max_length=255)
    barcode: str | None = Field(None, max_length=50)
    #: Already bounded: the validator below caps a SKU at 50 characters,
    #: the length of its column.
    sku: str | None = None

    @field_validator('barcode', mode='before')
    @classmethod
    def normalize_barcode_field(cls, v: Any) -> Any:
        return normalize_barcode(v)

    @field_validator('sku', mode='before')
    @classmethod
    def validate_sku(cls, v: Any) -> Any:
        return normalize_sku(v)

    uom_id: UUID | None = None

    # Logistics 2.0 conversion fields
    weight_value: float | None = None
    weight_uom_id: UUID | None = None
    volume_value: float | None = None
    volume_uom_id: UUID | None = None

    image_url: str | None = Field(None, max_length=500)
    description: str | None = Field(None, max_length=500)
    min_quantity: float | None = None
    #: How many days the goods keep sealed, once opened and frozen; each
    #: proposes the date of a record added, opened or frozen. None names no
    #: number, and nothing is proposed from it.
    shelf_life_days: ShelfLifeDays | None = None
    opened_shelf_life_days: ShelfLifeDays | None = None
    frozen_shelf_life_days: ShelfLifeDays | None = None


class ProductTemplateCreate(ProductTemplateBase):
    """Request body for POST /items/product-templates."""

    meta_data: dict[str, Any] | None = None
    # Bounded here and not on the base, which the response inherits.
    weight_value: ProductMeasure | None = None
    volume_value: ProductMeasure | None = None


class ProductTemplateNutritionUpdate(BaseModel):
    """Lightweight schema for updating only nutrition_info on a template."""

    nutrition_info: dict[str, Any] | None = None


class ProductTemplateDefinitionUpdate(BaseModel):
    """Request body for PATCH /items/product-templates/{id}.

    Only the fields sent are written; a weight, a volume or the days sent as
    null are cleared. A product keeps a name and a unit: neither takes a null, and
    their defaults only make them optional to send.
    """

    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
    ] = Field(default_factory=str)
    uom_id: UUID = Field(default_factory=uuid4)
    #: What one unit of the product weighs, and in which unit.
    weight_value: ProductMeasure | None = None
    weight_uom_id: UUID | None = None
    #: What one unit of the product holds, and in which unit.
    volume_value: ProductMeasure | None = None
    volume_uom_id: UUID | None = None
    #: How many days the goods keep sealed.
    shelf_life_days: ShelfLifeDays | None = None


class ProductTemplateMerge(BaseModel):
    """Request body for POST /items/product-templates/{id}/merge."""

    #: The product that goes away; everything it has moves to the one in the path.
    merged_template_id: UUID


class ProductTemplateClone(BaseModel):
    """Schema for cloning a product template."""

    name: str = Field(max_length=255)
    barcode: HyphenlessCode | None = Field(None, max_length=50)


class ProductTemplate(ProductTemplateBase):
    id: UUID
    organization_id: UUID | None = None
    #: The further barcodes the product scans by, beside ``barcode``. Written
    #: through the item payload, like the threshold (ADR-015).
    extra_barcodes: list[str] = []
    # Module-owned enrichment data (namespaced per module, e.g. meta_data['nutrition']).
    meta_data: dict[str, Any] | None = None
    # This organization's AVCO rate, filled per request from the caller's own valuation
    # layers. Not a column: a global template row is shared with every organization.
    current_valuation_rate: float | None = None
    #: The order this product's stock leaves in; None reads as FIFO. Written
    #: through the item payload, like the threshold (ADR-015).
    removal_strategy: RemovalStrategy | None = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class SkuSchemaConfig(BaseModel):
    prefix: str = ''
    separator: str = '-'
    next_number: int = 1
    pad_length: int = 5
    enabled: bool = False
