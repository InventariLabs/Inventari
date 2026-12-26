"""The numbers and requirements a country gives an organization's documents.

A preset says how an organization works; the law (tax rate, whether a partner
must carry a tax id) follows the organization's country unless the preset has
its own entry, as with the currency.

Adding a country is a row in ``COUNTRY_RULES``: no preset or frontend list
changes. A country with no row means no rate and no requirement, never an error.
The Polish tax-id requirement is a B2B product default, not a statute; otherwise
only a row grounded in the country's law says ``True``.
"""

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class CountryTaxRule:
    """The numbers and requirements one country's documents follow."""

    #: Standard VAT rate the country applies when the profile names none.
    default_tax_rate: Decimal
    #: Whether the default expects a partner's tax id: a warehouse document warns
    #: and can still confirm, an invoice stays strict.
    require_partner_tax_id: bool
    #: Reduced rates besides the standard one, offered as a starting table; which
    #: goods a rate applies to is the organization's to say.
    reduced_tax_rates: tuple[Decimal, ...] = ()
    #: What the country calls the tax, for the names of the rates it offers.
    tax_name: str = 'VAT'
    #: The preset with the country's paperwork, offered at onboarding. ``None``:
    #: only the rate and the requirement above apply.
    document_preset: str | None = None


COUNTRY_RULES: dict[str, CountryTaxRule] = {
    'PL': CountryTaxRule(
        default_tax_rate=Decimal('23.00'),
        require_partner_tax_id=True,
        reduced_tax_rates=(Decimal('8.00'), Decimal('5.00')),
        document_preset='PL Magazyn',
    ),
    # §14(4) UStG names only the supplier's number; the recipient's USt-IdNr.
    # matters for intra-EU supplies and reverse charge, and a delivery note has no
    # such field. An organization wanting the check turns it on in its profile.
    'DE': CountryTaxRule(
        default_tax_rate=Decimal('19.00'),
        require_partner_tax_id=False,
        reduced_tax_rates=(Decimal('7.00'),),
        tax_name='USt.',
        document_preset='DE Lager',
    ),
    'GB': CountryTaxRule(
        default_tax_rate=Decimal('20.00'),
        require_partner_tax_id=False,
        # Zero-rated is a rate, not "untaxed": the line still goes on the return.
        reduced_tax_rates=(Decimal('5.00'), Decimal('0.00')),
        document_preset='UK Warehouse',
    ),
    # Standard rate: Code général des impôts, art. 278. A B2B invoice names
    # the customer's SIREN, and its VAT number for intra-EU supplies (CGI
    # annexe IV, art. 242 nonies A; art. 289) — the requirement a consumer
    # is exempt from (``Partner.is_consumer``).
    'FR': CountryTaxRule(
        default_tax_rate=Decimal('20.00'),
        require_partner_tax_id=True,
        # CGI art. 279 (10 %), 278-0 bis (5.5 %, most food), 281 quater (2.1 %).
        reduced_tax_rates=(Decimal('10.00'), Decimal('5.50'), Decimal('2.10')),
        tax_name='TVA',
        document_preset='FR Entrepôt',
    ),
    # Standard rate: Ley 37/1992 del IVA, art. 90. An invoice to a business
    # carries the recipient's NIF (Real Decreto 1619/2012, art. 6.1.d).
    'ES': CountryTaxRule(
        default_tax_rate=Decimal('21.00'),
        require_partner_tax_id=True,
        # Ley 37/1992, art. 91: 10 % and, for basic food, 4 %.
        reduced_tax_rates=(Decimal('10.00'), Decimal('4.00')),
        tax_name='IVA',
        document_preset='ES Almacén',
    ),
}


def get_country_rule(country: str | None) -> CountryTaxRule | None:
    """The rule for a country (ISO-2, any case), or None when it has no row.

    None reads as "the profile stands", never as an error.
    """
    if not country:
        return None
    return COUNTRY_RULES.get(country.upper())


def country_requires_partner_tax_id(country: str | None) -> bool:
    """Whether the country's default expects a partner's tax id.

    The one place that default is read (settings offer, warehouse warning, strict
    invoice check), so they cannot drift apart. No country or no row expects
    nothing.
    """
    rule = get_country_rule(country)
    return rule.require_partner_tax_id if rule else False
