"""Schemas for the import preview, product search and quick create."""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    RootModel,
    field_validator,
)

from app.core.barcode import fold_hyphens
from app.core.module_sdk import RefusedRowsFile

ImportPreviewValue = str | int | float | None

#: A product code as a request types it: an ISBN loses its hyphens.
TypedProductCode = Annotated[str, AfterValidator(fold_hyphens)]


class ImportPreviewRow(RootModel[dict[str, ImportPreviewValue]]):
    """A preview row: column name (from the file's header) to value."""

    root: dict[str, ImportPreviewValue]


class ScannedGoods(BaseModel):
    """What a supplier's GS1 code says about the goods it is on."""

    #: The GTIN, in the form a product stores it.
    product_code: str
    batch_number: str | None = None
    #: The code's expiry date, or its best-before when it has no expiry.
    expiry_date: date | None = None
    #: The GTIN names a pack of a product, not the product itself.
    carton: bool = False
    #: The code carried a lot that cannot be read off it.
    lot_unclear: bool = False
    #: The named lot is on record, so its own date applies and no shelf-life
    #: suggestion is offered.
    lot_known: bool = False


class ProductSearchResult(BaseModel):
    """A product search result.

    Without ``location_id`` the search ranks product templates and ``item_id`` is
    absent. With one it ranks the stock there: ``item_id`` is the record a
    dispatch line has to reference, and ``product_template_id`` may be empty.
    """

    product_template_id: str | None = None
    item_id: str | None = None
    available_quantity: Decimal | None = None
    #: Stock search only, for a line drawing wider than the row's record: free on
    #: the shelf of the product, of the row's batch and of stock with no batch.
    shelf_quantity: Decimal | None = None
    lot_quantity: Decimal | None = None
    batchless_quantity: Decimal | None = None
    #: Summed rows only: free stock with no best-before and no serial, all that a
    #: write-off of the row can take.
    undated_quantity: Decimal | None = None
    #: Records of one product on one shelf differ by best-before or serial.
    expiry_date: date | None = None
    serial_number: str | None = None
    #: The record's label code. Typing it (or the serial) names the record, so
    #: the line keeps its batch. A merged row has none.
    label_code: str | None = None
    #: A per-record row's batch; a line built from it draws that batch only. A
    #: merged row names none.
    batch_number: str | None = None
    #: When the record was added ("Added on"); per-record rows only.
    added_date: date | None = None
    #: The row totals several interchangeable records; ``item_id`` is one of
    #: them. Optional so that a client building its own hit need not send it.
    merged: bool | None = None
    #: The hit's shelf, often all that tells same-named rows apart: a zone
    #: searches the shelves below it, a scrap the whole organization.
    location_name: str | None = None
    #: The shelf by id: a line naming a record that stands elsewhere would show
    #: one shelf's stock while the movement takes another's.
    location_id: str | None = None
    #: The partner the shelf is at: its goods are offered to that partner only.
    at_partner_name: str | None = None
    name: str
    sku: str | None = None
    barcode: str | None = None
    brand: str | None = None
    uom_id: str | None = None
    uom_symbol: str | None = None
    #: Catalogue search only: the price on the newest priced stock record; a
    #: purchase line starts from it.
    purchase_price: Decimal | None = None
    #: A line's rate under the organization's tax handling: the product or
    #: category rate, else the document default.
    tax_rate: Decimal | None = None
    image_url: str | None = None
    is_stub: bool = False

    model_config = ConfigDict(from_attributes=True)


class DocumentImportAnalyzeResponse(BaseModel):
    headers: list[str]
    preview_rows: list[ImportPreviewRow]
    #: The rows with cells as the file writes them, for text-field columns.
    preview_rows_as_written: list[ImportPreviewRow]
    total_rows: int

    @field_validator('preview_rows', 'preview_rows_as_written', mode='before')
    @classmethod
    def _coerce_preview_rows(cls, value: Any) -> Any:
        """Wrap raw dict rows; the JSON payload is unchanged."""
        if value and isinstance(value, list) and isinstance(value[0], dict):
            return [ImportPreviewRow.model_validate(row) for row in value]
        return value


class DocumentImportLineResponse(BaseModel):
    id: str
    name: str | None = None
    brand: str | None = None
    barcode: str | None = None
    quantity: str
    product_template_id: str | None = None
    #: The matched (or created) product's name; ``name`` keeps what the sheet wrote.
    product_name: str | None = None
    item_id: str | None = None
    uom_id: str | None = None
    unit_price: str | None = None
    tax_rate: str | None = None
    batch_number: str | None = None
    expiry_date: date | None = None


class DocumentImportNoStockRow(BaseModel):
    """A row whose line takes goods off a shelf that has none of it free."""

    row: int
    name: str | None = None


class DocumentImportErrorResponse(BaseModel):
    row: int
    error: str
    # The refusal's catalogue code, so a client can branch without the sentence.
    code: str | None = None


class DocumentImportLinesResponse(BaseModel):
    imported: int
    matched: int
    unmatched: int
    stubs_created: int = 0
    # The server's count of refused rows; ``errors`` lists only the first few.
    failed: int = 0
    errors: list[DocumentImportErrorResponse]
    # Every refused row, to correct and upload alone.
    refused_file: RefusedRowsFile | None = None
    # Rows whose line found no stock to take; only types that take from shelves.
    no_stock: list[DocumentImportNoStockRow] = []
    lines: list[DocumentImportLineResponse]


class OpeningStockImportResponse(BaseModel):
    """What an opening-stock sheet became: one draft receipt, or nothing.

    ``document_id`` is None when no row could be read: no empty draft is left.
    """

    document_id: str | None
    number: str | None
    total: int
    imported: int
    failed: int
    errors: list[DocumentImportErrorResponse]
    refused_file: RefusedRowsFile | None = None
    matched: int
    unmatched: int
    stubs_created: int


@dataclass
class PartnerContext:
    """Lightweight partner context for document rendering."""

    name: str | None = None
    code: str | None = None
    tax_id: str | None = None
    address: str | None = None


class QuickCreateStub(BaseModel):
    """Request body for POST /product-search/quick-create."""

    name: str = Field(min_length=1, max_length=255)
    barcode: TypedProductCode | None = Field(default=None, max_length=50)
