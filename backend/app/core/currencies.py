"""Which currency a new organization starts in.

The first price has to be in the place's own money: a Polish organization
starts in złoty even when nobody has opened Settings yet. The country the
founder names is the strongest answer; without one, the interface language
points to the currency its speakers use. USD remains the fallback when
neither gives an answer.
"""

from __future__ import annotations

FALLBACK_CURRENCY = 'USD'

#: The currency each offered country pays in — mirrored in
#: ``frontend/src/lib/currencies.ts`` (the onboarding picker reads that one).
CURRENCY_BY_COUNTRY: dict[str, str] = {
    'PL': 'PLN',
    'DE': 'EUR',
    'GB': 'GBP',
    'US': 'USD',
    'FR': 'EUR',
    'ES': 'EUR',
    'IT': 'EUR',
    'NL': 'EUR',
    'BE': 'EUR',
    'AT': 'EUR',
    'CH': 'CHF',
    'CZ': 'CZK',
    'SK': 'EUR',
    'UA': 'UAH',
    'LT': 'EUR',
    'LV': 'EUR',
    'EE': 'EUR',
    'SE': 'SEK',
    'NO': 'NOK',
    'DK': 'DKK',
    'FI': 'EUR',
    'IE': 'EUR',
    'LU': 'EUR',
    'PT': 'EUR',
    'GR': 'EUR',
    'HU': 'HUF',
    'RO': 'RON',
    'BG': 'EUR',
    'HR': 'EUR',
    'SI': 'EUR',
    'CA': 'CAD',
    'AU': 'AUD',
    'NZ': 'NZD',
    'JP': 'JPY',
    'CN': 'CNY',
    'IN': 'INR',
    'BR': 'BRL',
    'MX': 'MXN',
    'TR': 'TRY',
    'IL': 'ILS',
}

#: The currency each interface language points to; a regional tag such as
#: ``en-GB`` or ``pt-PT`` is read against the country table first.
CURRENCY_BY_LANGUAGE: dict[str, str] = {
    'pl': 'PLN',
    'de': 'EUR',
    'fr': 'EUR',
    'es': 'EUR',
    'pt': 'BRL',
}


def default_currency_for(
    *, language: str | None = None, country: str | None = None
) -> str:
    """The currency a new organization starts in for *country* or *language*."""
    country_code = (country or '').strip().upper()
    if country_code in CURRENCY_BY_COUNTRY:
        return CURRENCY_BY_COUNTRY[country_code]
    tag = (language or '').strip().replace('_', '-')
    if tag:
        region = tag.rsplit('-', 1)[-1].upper() if '-' in tag else ''
        if region in CURRENCY_BY_COUNTRY:
            return CURRENCY_BY_COUNTRY[region]
        base = tag.split('-', 1)[0].lower()
        if base in CURRENCY_BY_LANGUAGE:
            return CURRENCY_BY_LANGUAGE[base]
    return FALLBACK_CURRENCY
