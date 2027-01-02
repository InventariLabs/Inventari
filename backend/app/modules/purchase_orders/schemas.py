"""Purchase Order Pydantic schemas."""

from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from sqlalchemy import inspect as sa_inspect

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import PRICE_MAX, PRICE_SCALE, QUANTITY_MAX
from app.core.money import line_amounts
from app.schemas.pagination import PaginatedResponse

# A closed set, so "DOL" cannot be written. Mirrored in
# frontend/src/lib/currencies.ts and pinned equal by currencies.test.ts.
CURRENCY_CODES: frozenset[str] = frozenset(
    {
        'AED',
        'AUD',
        'BGN',
        'BRL',
        'CAD',
        'CHF',
        'CNY',
        'CZK',
        'DKK',
        'EUR',
        'GBP',
        'HKD',
        'HUF',
        'ILS',
        'INR',
        'ISK',
        'JPY',
        'KRW',
        'MXN',
        'NOK',
        'NZD',
        'PLN',
        'RON',
        'SEK',
        'SGD',
        'TRY',
        'UAH',
        'USD',
        'ZAR',
    }
)


class _CurrencyValidationMixin(BaseModel):
    """Normalise and validate ``currency`` against ``CURRENCY_CODES``.

    Inheriting schemas declare the field themselves.
    """

    @field_validator('currency', mode='before', check_fields=False)
    @classmethod
    def _validate_currency(cls, value: object) -> str | None:
        if value is None or value == '':
            return None
        code = str(value).strip().upper()
        if code not in CURRENCY_CODES:
            raise ServiceRejectionError('invalid_currency_code')
        return code


class PurchaseOrderLineCreate(BaseModel):
    """Line item for PO creation."""

    product_template_id: UUID | None = None
    name: str | None = Field(default=None, max_length=255)
    quantity_ordered: Decimal = Field(gt=0, le=QUANTITY_MAX)
    unit_price: Decimal | None = Field(
        default=None, ge=0, le=PRICE_MAX, decimal_places=PRICE_SCALE
    )
    uom_id: UUID | None = None
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    notes: str | None = None
    # Provenance: the reorder rule whose alert this line replenishes.
    # Set by the draft-from-alerts flow; None on a hand-written order.
    source_reorder_rule_id: UUID | None = None

    @model_validator(mode='after')
    def validate_item_or_name(self) -> Self:
        if not self.product_template_id and not self.name:
            raise ValueError('Provide product_template_id or name')
        return self


class PurchaseOrderLineSchema(BaseModel):
    """PO line in response."""

    id: UUID
    purchase_order_id: UUID
    product_template_id: UUID | None
    name: str
    quantity_ordered: Decimal
    quantity_received: Decimal
    #: Of what was received, how much arrived damaged or on a quality hold.
    #: Answered when one order is read; absent elsewhere.
    quantity_held: Decimal | None = None
    unit_price: Decimal | None
    uom_id: UUID | None
    uom_symbol: str | None = None
    tax_rate: Decimal | None
    line_number: int
    notes: str | None
    source_reorder_rule_id: UUID | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode='before')
    @classmethod
    def _populate_uom_symbol(cls, data: Any) -> Any:
        if isinstance(data, dict):
            return data
        uom = getattr(data, 'uom', None)
        # A freshly created order may carry the template unloaded, and a lazy
        # load fails in the async session. The create service re-reads it.
        state = sa_inspect(data)
        template = (
            data.product_template if 'product_template' not in state.unloaded else None
        )
        # A unit on the line wins (a supplier may sell in boxes); else the
        # product's, for a client that names only the product.
        if uom is None and template is not None:
            uom = template.uom
        # A line may be stored with no name; answer with the template's and
        # leave the column as written.
        name = data.name or (template.name if template is not None else '')
        return {
            'id': data.id,
            'purchase_order_id': data.purchase_order_id,
            'product_template_id': data.product_template_id,
            'name': name,
            'quantity_ordered': data.quantity_ordered,
            'quantity_received': data.quantity_received,
            'unit_price': data.unit_price,
            'uom_id': data.uom_id,
            'uom_symbol': uom.symbol if uom is not None else None,
            'tax_rate': data.tax_rate,
            'line_number': data.line_number,
            'notes': data.notes,
            'source_reorder_rule_id': data.source_reorder_rule_id,
        }


class PurchaseOrderCreate(_CurrencyValidationMixin):
    """Request body for PO creation."""

    partner_id: UUID | None = None
    scheduled_date: date | None = None
    lines: list[PurchaseOrderLineCreate] = Field(min_length=1)
    notes: str | None = None
    currency: str | None = Field(default=None, max_length=3)


class PurchaseOrderUpdate(_CurrencyValidationMixin):
    """Request body for PO update."""

    partner_id: UUID | None = None
    scheduled_date: date | None = None
    notes: str | None = None
    # Omitted ``lines`` stay untouched; an empty list is refused, so a draft
    # cannot be emptied and then confirmed and e-mailed.
    lines: list[PurchaseOrderLineCreate] | None = Field(default=None, min_length=1)
    currency: str | None = Field(default=None, max_length=3)


class PurchaseOrderSchema(BaseModel):
    """Full PO response."""

    id: UUID
    organization_id: UUID
    number: str
    status: Literal[
        'DRAFT', 'PENDING_APPROVAL', 'CONFIRMED', 'CLOSED', 'CANCELLED', 'COMPLETED'
    ]
    partner_id: UUID | None
    partner_name: str | None = None
    scheduled_date: date | None
    notes: str | None
    currency: str | None = None
    created_by: UUID
    confirmed_by: UUID | None
    confirmed_at: datetime | None
    cancelled_by: UUID | None
    cancelled_at: datetime | None
    created_at: datetime
    updated_at: datetime
    lines: list[PurchaseOrderLineSchema]
    total_net: Decimal | None = None
    total_tax: Decimal | None = None
    total_gross: Decimal | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode='before')
    @classmethod
    def _attach_partner_and_totals(cls, data: Any) -> Any:
        """Attach partner name and line totals; both relations load eagerly.

        One unpriced line leaves all three totals ``None``, as in
        ``po_net_total``: a partial sum would misstate the order's worth.
        """
        if isinstance(data, dict):
            return data
        partner = getattr(data, 'partner', None)
        partner_name = None
        if partner is not None:
            partner_name = getattr(partner, 'name', None)
        lines = getattr(data, 'lines', None) or []
        total_net = Decimal('0.00')
        total_tax = Decimal('0.00')
        every_line_priced = True
        for line in lines:
            price = getattr(line, 'unit_price', None)
            qty = getattr(line, 'quantity_ordered', None)
            if price is None or qty is None:
                every_line_priced = False
                continue
            amounts = line_amounts(qty, price, getattr(line, 'tax_rate', None))
            total_net += amounts.net
            total_tax += amounts.tax
        return {
            'id': data.id,
            'organization_id': data.organization_id,
            'number': data.number,
            'status': data.status,
            'partner_id': data.partner_id,
            'partner_name': partner_name,
            'scheduled_date': data.scheduled_date,
            'notes': data.notes,
            'currency': data.currency,
            'created_by': data.created_by,
            'confirmed_by': data.confirmed_by,
            'confirmed_at': data.confirmed_at,
            'cancelled_by': data.cancelled_by,
            'cancelled_at': data.cancelled_at,
            'created_at': data.created_at,
            'updated_at': data.updated_at,
            'lines': [PurchaseOrderLineSchema.model_validate(line) for line in lines],
            'total_net': total_net if every_line_priced else None,
            'total_tax': total_tax if every_line_priced else None,
            'total_gross': total_net + total_tax if every_line_priced else None,
        }


class PurchaseOrderTargetSummaryDTO(BaseModel):
    """What an approver needs to see about a purchase order.

    ``total_value`` is the net total, the figure the approval threshold is
    compared against.
    """

    id: UUID
    number: str
    partner_name: str | None = None
    total_value: Decimal | None = None
    currency: str | None = None
    lines_count: int = 0
    #: What the first lines order, in the order's own sequence.
    line_names: list[str] = Field(default_factory=list)
    #: When the goods are expected.
    scheduled_date: date | None = None

    model_config = ConfigDict(from_attributes=True)


class PurchaseOrderUnitProgressSchema(BaseModel):
    """What an order's lines in one unit ordered and received, summed.

    Kept per unit: 20 pcs and 12.5 kg are not 32.5 of anything.
    """

    unit: str | None
    ordered: Decimal
    received: Decimal


@dataclass
class OrderLineTally:
    """An order's lines as the list prints them, summed in the database.

    ``net`` and ``tax`` add up each priced line's rounded amounts, as the card
    does; any ``unpriced`` line leaves the order without a total.
    """

    count: int = 0
    unit_progress: list[PurchaseOrderUnitProgressSchema] = field(default_factory=list)
    net: Decimal | None = None
    tax: Decimal | None = None
    unpriced: int = 0


class PurchaseOrderListRowSchema(PurchaseOrderSchema):
    """An order as the list shows it: its lines counted and summed.

    ``lines`` is empty unless the list is asked ``with_lines``, which keeps a
    page of orders small.
    """

    line_count: int
    unit_progress: list[PurchaseOrderUnitProgressSchema]

    @classmethod
    def of(cls, order: PurchaseOrderSchema, tally: OrderLineTally) -> Self:
        net = tally.net if tally.net is not None else Decimal('0.00')
        tax = tally.tax if tally.tax is not None else Decimal('0.00')
        known = not tally.unpriced
        return cls(
            **order.model_dump(exclude={'total_net', 'total_tax', 'total_gross'}),
            line_count=tally.count,
            unit_progress=tally.unit_progress,
            total_net=net if known else None,
            total_tax=tax if known else None,
            total_gross=net + tax if known else None,
        )


class PurchaseOrderApprovalRequirement(BaseModel):
    """What confirming this order would do, for the person asking.

    ``approval_required`` says whether confirming goes to approval.
    ``approval_solvable`` is ``False`` where a request raised now, by confirming
    or directly, would wait at a stage nobody could decide for them, required
    by the rules or not. ``undecidable_reason`` (a stable code of the approvals
    module) and ``undecidable_stage`` say why and where.
    """

    approval_required: bool
    approval_solvable: bool = True
    undecidable_reason: str | None = None
    undecidable_stage: str | None = None


class PurchaseOrderListResponse(PaginatedResponse[PurchaseOrderListRowSchema]):
    """Paginated PO list response."""


class ReceiptLineInput(BaseModel):
    """Single line input for partial receipt."""

    po_line_id: UUID
    quantity: Decimal = Field(gt=0, le=QUANTITY_MAX)
    #: Names the product for a line typed by hand, and stays on the order line.
    #: A line that already names a product keeps its own.
    product_template_id: UUID | None = None


class CreateReceiptFromPO(BaseModel):
    """Request body for creating PZ from PO."""

    target_location_id: UUID
    lines: list[ReceiptLineInput] | None = None


class LinkedReceiptSchema(BaseModel):
    """Minimal document summary for linked receipts."""

    id: UUID
    number: str
    type: str
    status: str
    created_at: datetime
    #: When it was posted; none while it has not been.
    completed_at: datetime | None = None
    #: A line of this receipt still expects goods an order line still owes. A
    #: correction, or a draft for goods the order does not expect, does not count.
    holds_owed_goods: bool = False

    model_config = ConfigDict(from_attributes=True)


class ReceiptLineSchema(BaseModel):
    """Document line returned within a receipt created from PO."""

    id: UUID
    document_id: UUID
    product_template_id: UUID | None = None
    name: str | None = None
    quantity: Decimal
    expected_quantity: Decimal
    done_quantity: Decimal
    uom_id: UUID | None = None
    source_po_line_id: UUID | None = None
    unit_price: Decimal | None = None
    tax_rate: Decimal | None = None
    line_number: int
    notes: str | None = None

    model_config = ConfigDict(from_attributes=True)


class ReceiptFromPOSchema(BaseModel):
    """Document created from a Purchase Order."""

    # Not ``DocumentSchema``: warehouse internals are not imported here.

    id: UUID
    organization_id: UUID
    type: str
    number: str
    status: str
    partner_id: UUID | None = None
    target_location_id: UUID | None = None
    scheduled_date: date | None = None
    notes: str | None = None
    external_reference: str | None = None
    lines: list[ReceiptLineSchema] = []
    created_by: UUID
    confirmed_by: UUID | None = None
    completed_by: UUID | None = None
    created_at: datetime
    confirmed_at: datetime | None = None
    completed_at: datetime | None = None
    total_net: Decimal | None = None
    total_tax: Decimal | None = None
    total_gross: Decimal | None = None
    # The totals are the order's amounts, so this is the order's currency, not
    # the organization's.
    currency: str | None = None

    model_config = ConfigDict(from_attributes=True)


class PartnerPricelistCreate(_CurrencyValidationMixin):
    """Create a new supplier price list entry."""

    partner_id: UUID
    product_template_id: UUID
    unit_price: Decimal = Field(gt=0, le=PRICE_MAX, decimal_places=PRICE_SCALE)
    # No default: a guessed currency puts foreign prices onto order lines.
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    uom_id: UUID | None = None
    min_quantity: Decimal | None = Field(
        default=None, gt=0, max_digits=12, decimal_places=3
    )
    valid_from: date
    valid_to: date | None = None
    notes: str | None = None

    model_config = ConfigDict(from_attributes=True)


class PartnerPricelistUpdate(_CurrencyValidationMixin):
    """Patch an existing supplier price list entry."""

    unit_price: Decimal | None = Field(
        default=None, gt=0, le=PRICE_MAX, decimal_places=PRICE_SCALE
    )
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    uom_id: UUID | None = None
    min_quantity: Decimal | None = Field(
        default=None, gt=0, max_digits=12, decimal_places=3
    )
    valid_from: date | None = None
    valid_to: date | None = None
    notes: str | None = None

    model_config = ConfigDict(from_attributes=True)


class PartnerPricelistSchema(BaseModel):
    """Response schema for a supplier price list entry."""

    id: UUID
    organization_id: UUID
    partner_id: UUID
    product_template_id: UUID
    product_name: str = ''
    unit_price: Decimal
    currency: str
    uom_id: UUID | None = None
    # The symbol of ``uom_id``, the unit of the price and minimum quantity.
    uom_symbol: str | None = None
    min_quantity: Decimal | None = None
    valid_from: date
    valid_to: date | None = None
    notes: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode='before')
    @classmethod
    def _populate_uom_symbol(cls, data: Any) -> Any:
        if isinstance(data, dict):
            return data
        # An entry just created may carry the unit relationship unloaded;
        # reading it there would start a lazy load the async session refuses.
        loaded = 'uom' not in sa_inspect(data).unloaded
        uom = data.uom if loaded else None
        values = {
            name: getattr(data, name, field.default)
            for name, field in cls.model_fields.items()
            if name != 'uom_symbol'
        }
        return {**values, 'uom_symbol': uom.symbol if uom is not None else None}


class ReorderRuleCreate(BaseModel):
    """Create a reorder rule for one (product, location) pair.

    ``min_quantity`` is the threshold that makes the rule fire, so it must be
    above zero; ``max_quantity`` is the level to reach once it has.
    """

    product_template_id: UUID
    location_id: UUID
    min_quantity: Decimal = Field(gt=0, le=QUANTITY_MAX)
    max_quantity: Decimal = Field(gt=0, le=QUANTITY_MAX)
    safety_stock: Decimal = Field(default=Decimal('0'), ge=0, le=QUANTITY_MAX)
    preferred_partner_id: UUID | None = None
    notes: str | None = None


class ReorderRuleUpdate(BaseModel):
    """Patch an existing reorder rule.

    None means "leave it alone"; a value has to be one the engine can act on,
    so a rule cannot be edited down into the state it cannot be created in.
    """

    min_quantity: Decimal | None = Field(default=None, gt=0, le=QUANTITY_MAX)
    max_quantity: Decimal | None = Field(default=None, le=QUANTITY_MAX)
    safety_stock: Decimal | None = Field(default=None, le=QUANTITY_MAX)
    preferred_partner_id: UUID | None = None
    notes: str | None = None


class ReorderRuleSchema(BaseModel):
    """Response schema for a reorder rule."""

    id: UUID
    organization_id: UUID
    product_template_id: UUID
    product_name: str = ''
    # Resolved from the product template so the edit form can show the unit
    # next to the thresholds; None when the product has no unit.
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    location_id: UUID
    min_quantity: Decimal
    max_quantity: Decimal
    safety_stock: Decimal
    preferred_partner_id: UUID | None = None
    # The supplier's name, so the list prints it without reading each partner.
    preferred_partner_name: str | None = None
    notes: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    # The shelf's capacity for this pair, resolved by the router. None means no
    # limit, not zero. ``over_capacity`` warns, it does not refuse.
    capacity_max_quantity: Decimal | None = None
    over_capacity: bool = False

    model_config = ConfigDict(from_attributes=True)


class POSettingsSchema(BaseModel):
    """Response schema for per-org PO approval settings."""

    id: UUID
    organization_id: UUID
    approval_threshold: Decimal | None = None
    approval_required: bool = False
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class POSettingsUpdate(BaseModel):
    """Update payload for PO approval settings."""

    approval_threshold: Decimal | None = Field(
        default=None, ge=0, le=Decimal('999999999999.99')
    )
    approval_required: bool | None = None


class ReplenishmentDraftPosCreate(BaseModel):
    """Reorder rules whose current alerts should become draft purchase orders,
    one per supplier and currency.
    """

    reorder_rule_ids: list[UUID] = Field(min_length=1)


class ReplenishmentDraftSkipped(BaseModel):
    """A requested rule that did not become a PO line, with the reason.

    ``reason`` is a stable code the UI translates: ``not_found`` (not in this
    organization), ``not_alerting`` (stock is not short now),
    ``covered_by_reserve`` (the proposed internal move covers the whole
    shortage, so there is nothing to buy), ``already_on_order`` (open orders
    cover what reserve does not), ``no_supplier`` (neither rule nor price list
    names one; reported, never turned into an empty order), ``made_here`` (it
    has a recipe, so it is produced).
    """

    reorder_rule_id: UUID
    product_name: str = ''
    reason: str


class ReplenishmentDraftPosResult(BaseModel):
    """Result of the draft-from-alerts action: the orders created and
    the requested rules left out, each with its reason."""

    created: list[PurchaseOrderSchema]
    skipped: list[ReplenishmentDraftSkipped]
