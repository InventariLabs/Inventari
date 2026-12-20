"""The currency a new organization starts in follows where it lives or speaks.

A new organization created without an explicit currency takes the currency its
country names when one is given, otherwise the currency its creator's language
points to. Only when neither has an answer does it fall back to USD.
"""

from __future__ import annotations

import pytest

from app.core.currencies import CURRENCY_BY_COUNTRY, default_currency_for


@pytest.mark.parametrize(
    ('language', 'expected'),
    [
        ('pl', 'PLN'),
        ('pl-PL', 'PLN'),
        ('de', 'EUR'),
        ('fr', 'EUR'),
        ('es', 'EUR'),
        ('pt', 'BRL'),
        ('pt-BR', 'BRL'),
        ('pt-PT', 'EUR'),
        ('en-GB', 'GBP'),
        ('en', 'USD'),
        ('ru', 'USD'),
        (None, 'USD'),
    ],
)
def test_language_points_to_its_currency(language: str | None, expected: str) -> None:
    assert default_currency_for(language=language) == expected


@pytest.mark.parametrize(
    ('country', 'expected'),
    [
        ('PL', 'PLN'),
        ('de', 'EUR'),
        ('GB', 'GBP'),
        ('BR', 'BRL'),
        ('CH', 'CHF'),
        ('US', 'USD'),
    ],
)
def test_country_answers_before_language(country: str, expected: str) -> None:
    assert default_currency_for(language='pl', country=country) == expected


def test_unknown_country_and_language_fall_back_to_usd() -> None:
    assert default_currency_for(language='xx', country='ZZ') == 'USD'


def test_every_mapped_country_is_a_supported_currency() -> None:
    from app.modules.purchase_orders.schemas import CURRENCY_CODES

    assert set(CURRENCY_BY_COUNTRY.values()) <= CURRENCY_CODES
