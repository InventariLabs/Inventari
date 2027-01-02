"""The over-receipt rule, in one place.

A surplus within the organization's over-receipt tolerance is allowed to anyone who may
receive; past it needs ``warehouse:receive_over_tolerance``. Every door that raises a
received quantity (scan, short receive, completion, order guard, positive correction)
asks here.

Past an optional hard ceiling nobody may receive; empty means no ceiling, 0 means no
surplus at all. On the receive screen and in the receiving session a permission holder
is asked to confirm a surplus past tolerance (``OverReceiptRefusedError`` carries the
question).

Quantities are in the caller's unit; against an order line the caller converts to the
stock unit first, as ``_po_receipt_guard`` does. A refusal on an order line names the
open documents that hold the rest of it.
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_unit_label,
    stated_quantity,
)

from ._order_line_claims import OrderLineClaim, order_line_claims_async
from ._order_side import order_side_async
from .models import DocumentStatus

if TYPE_CHECKING:
    from .models import DocumentLine

#: The organization setting this module reads. Stored under
#: ``module:warehouse`` through the module settings schema.
TOLERANCE_SETTING_KEY = 'over_receipt_tolerance_percent'

#: Percent, on the tolerance's basis, past which nobody may receive. 0 means no surplus,
#: empty no ceiling. Before settings version 2, 0 meant no ceiling;
#: ``migrate_ceiling_setting`` translates.
CEILING_SETTING_KEY = 'over_receipt_ceiling_percent'

#: The settings shape from which 0 in the ceiling means "no surplus at all".
CEILING_ZERO_MEANS_NONE_SINCE = 2

#: The reason code every surplus line carries, rendered in the reader's language.
SURPLUS_CODE = 'SURPLUS'


def is_surplus(
    doc_line: DocumentLine | None,
    quantity: Decimal,
    expected: Decimal,
    *,
    receiving: bool = True,
) -> bool:
    """Whether *quantity* is goods beyond what somebody promised.

    A typed count (``expected_is_count``) promised nothing, so exceeding it is no
    surplus. Only receiving reads it so: with *receiving* False a line still stops at
    the quantity asked for.
    """
    if receiving and doc_line is not None and doc_line.expected_is_count:
        return False
    return quantity > expected


async def over_receipt_tolerance_percent_async(
    db: AsyncSession, org_id: UUID
) -> Decimal:
    """The organization's over-receipt tolerance in percent, 0 by default.

    A non-numeric or negative stored value reads as no tolerance.
    """
    raw = await core_api.settings.get_async(
        db, org_id, 'warehouse', TOLERANCE_SETTING_KEY, default=0
    )
    try:
        percent = Decimal(str(raw))
    except (InvalidOperation, TypeError, ValueError):
        return Decimal('0')
    return percent if percent > 0 else Decimal('0')


class OverReceiptRefusedError(ValueError):
    """A surplus past the tolerance, refused for want of the permission.

    The message is the refusal; *question* is what a permission holder is asked instead,
    naming the surplus and line in the reader's language, and ``None`` when a yes would
    not help. *holders* are the claims of open documents on the order line; the answer
    names those documents beside the message.
    """

    def __init__(
        self,
        message: str,
        *,
        question: str | None,
        holders: Sequence[OrderLineClaim] = (),
    ) -> None:
        super().__init__(message)
        self.question = question
        self.holders = tuple(holders)
        documents = {
            claim.document_id: {
                'id': str(claim.document_id),
                'number': claim.number,
                'type': claim.type,
                'status': claim.status,
            }
            for claim in self.holders
        }
        #: What ``app.main`` adds to the error's ``detail``.
        self.answer_extra = {'documents': list(documents.values())} if documents else {}


class SurplusNeedsConfirmationError(AppException):
    """409 — a permission holder is asked before the surplus is written.

    The screen repeats the call with the confirmation; the refusal rolled everything
    back.
    """

    def __init__(self, question: str) -> None:
        super().__init__(
            status_code=409, code='SURPLUS_NEEDS_CONFIRMATION', message=question
        )


@contextmanager
def asking_the_holder(may_exceed: bool) -> Iterator[None]:
    """Turn a surplus refusal into a question for a holder of the permission.

    A door that can ask passes ``may_exceed and confirm_surplus`` down, so an
    unconfirmed holder is refused like anyone; here that becomes the question. Others
    keep the refusal.
    """
    try:
        yield
    except OverReceiptRefusedError as exc:
        if may_exceed and exc.question:
            raise SurplusNeedsConfirmationError(exc.question) from exc
        raise


async def _unit_symbol_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    uom_id: UUID | None,
    product_template_id: UUID | None,
) -> str | None:
    """The symbol of *uom_id*; with none named, of the product's stock unit."""
    if uom_id is None and product_template_id is not None:
        template = await core_api.product_templates.get_async(
            db, org_id, product_template_id
        )
        uom_id = template.uom_id if template is not None else None
    if uom_id is None:
        return None
    uom = await core_api.uoms.get_async(db, uom_id, org_id)
    return uom.symbol if uom is not None else None


def _figure(quantity: Decimal, unit: str | None) -> str:
    """*quantity* as a sentence states it, with its *unit*."""
    lang = get_current_lang()
    suffix = f' {get_unit_label(unit, lang)}' if unit else ''
    return stated_quantity(quantity, lang) + suffix


def surplus_question(
    *,
    product: str | None,
    quantity: Decimal,
    basis: Decimal,
    unit: str | None = None,
    order_label: tuple[str, int] | None = None,
) -> str:
    """The question a holder is asked: the surplus, and the line it lands on.

    Every figure names its *unit* symbol, so an extra pack is not read as a piece. An
    order line is named by order number and line number (*order_label*).
    """
    lang = get_current_lang()
    figures = {
        'product': product or '',
        'quantity': _figure(quantity, unit),
        'surplus': _figure(quantity - basis, unit),
        'basis': _figure(basis, unit),
    }
    if order_label is None:
        return get_error_message('over_receipt_confirm_surplus', lang, **figures)
    order_number, line_number = order_label
    return get_error_message(
        'over_receipt_confirm_order_surplus',
        lang,
        order=order_number,
        line=line_number,
        **figures,
    )


async def order_label_async(
    db: AsyncSession, org_id: UUID, order_line_id: UUID | None
) -> tuple[str, int] | None:
    """How the order names the line, when the order is there to be asked."""
    if order_line_id is None:
        return None
    orders = await order_side_async(db, org_id)
    if orders is None:
        return None
    return (await orders.get_line_labels_async(db, org_id, [order_line_id])).get(
        order_line_id
    )


async def assert_under_ceiling_async(
    db: AsyncSession, org_id: UUID, *, quantity: Decimal, basis: Decimal
) -> None:
    """Refuse *quantity* past the organization's hard ceiling, for anyone.

    Empty means no ceiling; a non-numeric value reads as 0, no surplus.
    """
    raw = await core_api.settings.get_async(
        db, org_id, 'warehouse', CEILING_SETTING_KEY, default=None
    )
    if raw is None:
        return
    try:
        ceiling = Decimal(str(raw))
    except (InvalidOperation, TypeError, ValueError):
        ceiling = Decimal('0')
    if quantity <= over_receipt_ceiling(basis, ceiling):
        return
    lang = get_current_lang()
    raise ServiceRejectionError(
        'over_receipt_past_ceiling',
        quantity=stated_quantity(quantity, lang),
        basis=stated_quantity(basis, lang),
        ceiling=ceiling,
    )


def check_tolerance_below_ceiling(settings: dict[str, object]) -> None:
    """Refuse a tolerance above a ceiling that is set, since it could never apply. Empty
    means no ceiling; 0 admits only tolerance 0.
    """
    raw_ceiling = settings.get(CEILING_SETTING_KEY)
    try:
        tolerance = Decimal(str(settings.get(TOLERANCE_SETTING_KEY) or 0))
        ceiling = None if raw_ceiling is None else Decimal(str(raw_ceiling))
    except InvalidOperation:
        return
    if ceiling is not None and tolerance > ceiling:
        raise ServiceRejectionError(
            'over_receipt_tolerance_above_ceiling',
            tolerance=format(tolerance.normalize(), 'f'),
            ceiling=format(ceiling.normalize(), 'f'),
        )


def migrate_ceiling_setting(
    _organization_id: UUID, from_version: int, settings: dict[str, object]
) -> dict[str, object] | None:
    """Read a ceiling of 0 saved before version 2 as no ceiling.

    Version 2 reads 0 as no surplus, so an older 0 becomes empty; a version 2 blob is
    kept as written.
    """
    if from_version >= CEILING_ZERO_MEANS_NONE_SINCE:
        return None
    raw = settings.get(CEILING_SETTING_KEY)
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or raw != 0:
        return None
    return {**settings, CEILING_SETTING_KEY: None}


def over_receipt_ceiling(basis: Decimal, tolerance_percent: Decimal) -> Decimal:
    """The most may be recorded without the permission: *basis* plus its percent."""
    return basis * (Decimal('1') + tolerance_percent / Decimal('100'))


async def order_surplus_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    quantity: Decimal,
    remaining: Decimal,
    may_exceed: bool,
    product: str | None,
    order_label: tuple[str, int] | None,
    order_line_id: UUID,
    excluding_document_id: UUID | None,
    product_template_id: UUID | None = None,
    uom_id: UUID | None = None,
) -> OverReceiptRefusedError | None:
    """The refusal of a surplus on an order line, for the caller to raise.

    *quantity* is past *remaining* on the order line, both in the product's stock unit,
    taken from *product_template_id*, or *uom_id* for a product that has none.
    *excluding_document_id* is the document being weighed. ``None`` when the surplus
    may stand (permission held, or within tolerance). Past the hard ceiling it is
    refused for anyone, with no question.
    """
    # Other documents may have taken more than was ordered; none is left then.
    left = max(remaining, Decimal('0'))
    past_ceiling: ServiceRejectionError | None = None
    try:
        await assert_under_ceiling_async(db, org_id, quantity=quantity, basis=left)
    except ServiceRejectionError as exc:
        past_ceiling = exc
    tolerance = await over_receipt_tolerance_percent_async(db, org_id)
    if past_ceiling is None and (
        may_exceed or quantity <= over_receipt_ceiling(left, tolerance)
    ):
        return None
    holders = [
        claim
        for claim in await order_line_claims_async(
            db, org_id, excluding_document_id, [order_line_id]
        )
        if claim.status != DocumentStatus.COMPLETED.value and claim.quantity > 0
    ]
    if past_ceiling is not None and not holders:
        raise past_ceiling

    unit = await _unit_symbol_async(
        db, org_id, uom_id=None, product_template_id=product_template_id
    ) or await _unit_symbol_async(db, org_id, uom_id=uom_id, product_template_id=None)
    lang = get_current_lang()
    where = product or ''
    if order_label is not None:
        order_number, line_number = order_label
        where = get_error_message(
            'order_line_named',
            lang,
            order=order_number,
            line=line_number,
            product=where,
        )
    figures = {
        'where': where,
        'quantity': _figure(quantity, unit),
        'remaining': _figure(left, unit),
    }
    if holders:
        held = sum((claim.quantity for claim in holders), Decimal('0'))
        refusal = get_error_message(
            'document_exceeds_order_line_held',
            lang,
            held=_figure(held, unit),
            **figures,
        )
    else:
        refusal = get_error_message(
            'document_exceeds_order_line',
            lang,
            tolerance=stated_quantity(tolerance, lang),
            **figures,
        )
    question = (
        None
        if past_ceiling is not None
        else surplus_question(
            product=product,
            quantity=quantity,
            basis=left,
            unit=unit,
            order_label=order_label,
        )
    )
    return OverReceiptRefusedError(refusal, question=question, holders=holders)


async def assert_over_receipt_allowed_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    quantity: Decimal,
    basis: Decimal,
    may_exceed: bool,
    product: str | None = None,
    product_template_id: UUID | None = None,
    uom_id: UUID | None = None,
) -> None:
    """Refuse *quantity* past *basis* when the caller may not exceed tolerance.

    *quantity* is what the line would stand at after this action; *basis* is its
    expected quantity (a line naming an order line goes to ``order_surplus_async``). The
    permission lifts the tolerance up to the hard ceiling. *product* is what a holder is
    asked about, in *uom_id*, else the stock unit of *product_template_id*.
    """
    if quantity <= basis:
        return
    await assert_under_ceiling_async(db, org_id, quantity=quantity, basis=basis)
    if may_exceed:
        return
    tolerance = await over_receipt_tolerance_percent_async(db, org_id)
    if quantity <= over_receipt_ceiling(basis, tolerance):
        return
    unit = await _unit_symbol_async(
        db, org_id, uom_id=uom_id, product_template_id=product_template_id
    )
    raise OverReceiptRefusedError(
        get_error_message(
            'over_receipt_needs_permission',
            get_current_lang(),
            quantity=_figure(quantity, unit),
            tolerance=stated_quantity(tolerance, get_current_lang()),
        ),
        question=surplus_question(
            product=product,
            quantity=quantity,
            basis=basis,
            unit=unit,
        ),
    )
