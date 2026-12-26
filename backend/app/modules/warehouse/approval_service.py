"""The document profile's half of the approval rule: *what* needs approval.

A listed type, or a value over the threshold; a value in another currency than the limit
is held, as nothing converts between them. *Who* approves belongs to the workflow. The
approvals module's document gate reads this half through
``warehouse_api.document_sign_off_async`` and holds the one rule for confirmation and
completion: a workflow alone demands approval only while the profile names nothing, and
a configured threshold or type list filters what it carries out.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.money import quantise
from app.core.public_api import core_api

from . import document_types as dt
from .models import Document, DocumentLine

if TYPE_CHECKING:
    from .models import DocumentProfile


class ApprovalError(ValueError):
    """Raised for approval workflow violations."""


def document_value(doc: Document) -> Decimal | None:
    """What the document is worth, or ``None`` when nobody has said.

    Unknown is not zero: the threshold must be able to tell them apart.
    """
    return doc.total_net


async def _line_template_id_async(
    db: AsyncSession, doc: Document, line: DocumentLine
) -> UUID | None:
    """The product whose cost layers the line would draw, the executor's way."""
    if line.product_template_id is not None or line.item_id is None:
        return line.product_template_id
    item = await core_api.items.get_async(db, doc.organization_id, line.item_id)
    return item.template_id if item is not None else None


async def weighed_value_async(db: AsyncSession, doc: Document) -> Decimal | None:
    """What the threshold weighs: the stated value, or what a write-off will cost.

    A write-off states no price, and its cost is written only at posting, so the cost
    layers' current rate is used. A line nothing can value leaves the whole document
    unknown.
    """
    value = document_value(doc)
    if value is not None or not dt.is_scrap(doc.type):
        return value
    templates = [await _line_template_id_async(db, doc, line) for line in doc.lines]
    known = [template_id for template_id in templates if template_id is not None]
    rates = await core_api.valuation.get_rates_batch_async(
        db, doc.organization_id, known
    )
    total = Decimal('0')
    for line, template_id in zip(doc.lines, templates, strict=True):
        rate = rates.get(template_id) if template_id is not None else None
        if rate is None:
            return None
        try:
            quantity = await core_api.uoms.to_stock_uom_async(
                db,
                doc.organization_id,
                template_id,
                line.expected_quantity,
                line.uom_id,
            )
        except ValueError:
            return None
        total += quantity * rate
    return quantise(total)


def required_types(profile: DocumentProfile) -> list[str]:
    """The profile's "always require approval for" list, however it is stored.

    The column holds a JSON list, but older rows may hold a comma-joined string.
    """
    types = profile.approval_required_for_types or []
    if isinstance(types, str):
        return [name for name in types.split(',') if name]
    return list(types)


def profile_names_what_needs_approval(profile: DocumentProfile) -> bool:
    """Whether the profile itself names what needs signing off.

    A threshold (zero counts) or a non-empty type list. With neither, ``_approval_gate``
    lets the workflow alone decide.
    """
    return profile.approval_threshold is not None or bool(required_types(profile))


def is_approval_required(
    doc: Document,
    profile: DocumentProfile,
    *,
    value: Decimal | None,
    status: str | None = None,
    threshold_currency: str | None = None,
) -> bool:
    """Whether the profile asks for an approval of this document.

    ``value`` is what the threshold weighs (``weighed_value_async``). ``status`` weighs
    the document at a status other than its current one, because ``document_sign_off``
    asks about both halves of the rule at the same status. ``threshold_currency`` is the
    limit's currency (``resolve_document_currency``): a document in another one is held,
    not compared.
    """
    weighed_status = doc.status if status is None else status
    if weighed_status not in {'CONFIRMED', 'PENDING_APPROVAL'}:
        return False

    if doc.type in required_types(profile):
        return True

    threshold = profile.approval_threshold
    if threshold is not None:
        # There is no exchange rate: on bare numbers a 200 EUR receipt would pass a 500
        # PLN limit. A document with no currency is read in the limit's own.
        document_currency = doc.currency or threshold_currency
        if threshold_currency is not None and document_currency != threshold_currency:
            return True
        # An unpriced document cannot be shown to be under the limit: price it or have
        # it approved.
        if value is None or value > threshold:
            return True

    return False


#: What the profile says about signing a document off: it asks for it, it
#: names what needs it and this is not that, or it names nothing at all.
SignOff = Literal['required', 'not_required', 'unspecified']


def document_sign_off(
    doc: Document,
    profile: DocumentProfile,
    *,
    value: Decimal | None,
    status: str | None = None,
    threshold_currency: str | None = None,
) -> SignOff:
    """The profile's half of the approval rule, about one document.

    ``unspecified`` is the profile's silence, which the approvals module reads as "the
    workflow alone decides". Only a document being confirmed or executed is weighed. A
    document priced in another currency than ``threshold_currency`` is held.
    """
    weighed_status = doc.status if status is None else status
    if is_approval_required(
        doc,
        profile,
        value=value,
        status=weighed_status,
        threshold_currency=threshold_currency,
    ):
        return 'required'
    if weighed_status not in {'CONFIRMED', 'PENDING_APPROVAL'}:
        return 'not_required'
    if profile_names_what_needs_approval(profile):
        return 'not_required'
    return 'unspecified'
