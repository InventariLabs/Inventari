"""A limit written in one currency weighs no document priced in another.

The approval threshold is denominated in the currency documents are written
in, and nothing here converts between currencies. Comparing the bare numbers
let a 200 EUR receipt pass a 500 PLN limit without an approval, so the person
who was meant to decide that spend never saw it. A document in another
currency is held instead — the rule the purchase-order settings already state.
"""

from decimal import Decimal
from unittest.mock import MagicMock

import pytest

from app.modules.warehouse.approval_service import is_approval_required


def _doc(
    *,
    currency: str | None = 'PLN',
    status: str = 'CONFIRMED',
    doc_type: str = 'IN',
) -> MagicMock:
    doc = MagicMock()
    doc.currency = currency
    doc.status = status
    doc.type = doc_type
    return doc


def _profile(*, threshold: str | None = '500.00') -> MagicMock:
    profile = MagicMock()
    profile.approval_threshold = None if threshold is None else Decimal(threshold)
    profile.approval_required_for_types = []
    return profile


@pytest.mark.unit
class TestAThresholdWeighsOnlyItsOwnCurrency:
    def test_a_receipt_in_another_currency_is_held_under_its_limit(self) -> None:
        """200 EUR would pass a 500 PLN limit on the numbers alone."""
        required = is_approval_required(
            _doc(currency='EUR'),
            _profile(threshold='500.00'),
            value=Decimal('200.00'),
            threshold_currency='PLN',
        )
        assert required is True

    def test_a_receipt_in_the_limits_currency_is_still_weighed(self) -> None:
        """The control: the same numbers in the limit's own money pass."""
        required = is_approval_required(
            _doc(currency='PLN'),
            _profile(threshold='500.00'),
            value=Decimal('200.00'),
            threshold_currency='PLN',
        )
        assert required is False

    def test_a_document_with_no_currency_is_read_in_the_limits(self) -> None:
        """A row written before the currency was recorded means its prices' own."""
        required = is_approval_required(
            _doc(currency=None),
            _profile(threshold='500.00'),
            value=Decimal('200.00'),
            threshold_currency='PLN',
        )
        assert required is False

    def test_a_draft_in_another_currency_is_not_weighed_yet(self) -> None:
        required = is_approval_required(
            _doc(currency='EUR', status='DRAFT'),
            _profile(threshold='500.00'),
            value=Decimal('200.00'),
            threshold_currency='PLN',
        )
        assert required is False

    def test_without_a_threshold_a_currency_names_nothing(self) -> None:
        required = is_approval_required(
            _doc(currency='EUR'),
            _profile(threshold=None),
            value=Decimal('200.00'),
            threshold_currency='PLN',
        )
        assert required is False
