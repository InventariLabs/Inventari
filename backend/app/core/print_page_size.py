"""The paper a printout goes on.

Paper belongs to the office printer, not to the document type, so the
organization answers: its country (US, CA, MX print Letter, others A4) unless
``print_page_size`` says otherwise. The answer is appended to the rendered
HTML, where the last ``@page`` rule wins, so it also overrides saved layouts
with their own ``size``.

``print_page_size`` is deferred on the model, and touching it unloaded fires a
lazy load that fails in async code: use :func:`resolve_page_size_async`, or
:func:`page_size_of` for an object that already carries it.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

#: Explicit values of ``print_page_size``, lowercase; NULL lets the country
#: decide.
PAGE_SIZES: frozenset[str] = frozenset({'a4', 'letter'})

#: Countries whose offices print Letter by default.
LETTER_COUNTRIES: frozenset[str] = frozenset({'US', 'CA', 'MX'})

#: The CSS keyword WeasyPrint reads, per stored value.
_CSS_NAMES: dict[str, str] = {'a4': 'A4', 'letter': 'Letter'}


def decide_page_size(override: object, country: object) -> str:
    """The decision on the two columns that carry it, whatever loaded them."""
    if isinstance(override, str) and override.strip().lower() in PAGE_SIZES:
        return override.strip().lower()
    if isinstance(country, str) and country.strip().upper() in LETTER_COUNTRIES:
        return 'letter'
    return 'a4'


def page_size_of(organization: Any) -> str:
    """The paper an already-loaded organization carries; not a DB read.

    For an ``OrganizationDTO`` or an ORM instance with the column loaded. A
    render with no organization is A4.
    """
    if organization is None:
        return 'a4'
    return decide_page_size(
        getattr(organization, 'print_page_size', None),
        getattr(organization, 'country', None),
    )


async def resolve_page_size_async(db: AsyncSession, org_id: UUID) -> str:
    """Which paper *org_id* prints on, reading only the two columns needed."""
    from sqlalchemy import select

    from app.models.organization import Organization

    result = await db.execute(
        select(Organization.print_page_size, Organization.country).where(
            Organization.id == org_id
        )
    )
    row = result.first()
    if row is None:
        return 'a4'
    return decide_page_size(row.print_page_size, row.country)


def apply_page_size(html: str, page_size: str) -> str:
    """State the page size at the end of the document, so it wins the cascade
    over any earlier ``size``."""
    css_name = _CSS_NAMES.get(page_size, 'A4')
    rule = f'\n<style>@page {{ size: {css_name}; }}</style>\n'
    head, sep, tail = html.rpartition('</body>')
    if sep:
        return head + rule + sep + tail
    return html + rule
