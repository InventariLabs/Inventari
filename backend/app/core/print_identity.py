"""Who a printout is issued by, and the header every print family shares."""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any

from app.core.datetimes import format_date_for
from app.core.logging import get_logger

logger = get_logger(__name__)

# Partials shared by every print family; a module's own templates directory is
# searched first, so it can override one.
PRINT_TEMPLATES_DIR = Path(__file__).parent / 'print_templates'

_LOGO_EXT_TO_MIME = {
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'gif': 'image/gif',
    'webp': 'image/webp',
}


@dataclass
class IssuerContext:
    """Issuer identity passed to the template.

    Built from the ``Organization``, never from a per-module profile. Missing
    data renders an empty block.
    """

    name: str | None = None
    tax_id: str | None = None
    address: str | None = None
    logo: str | None = None  # data URI, read server-side from org storage
    # The snapshot, kept to word the block again if the layout that prints it
    # declares another language. The placeholder catalogue skips the underscore.
    _snapshot: dict[str, Any] | None = field(default=None, repr=False, compare=False)

    @classmethod
    def from_organization(cls, organization: Any, lang: str = 'en') -> IssuerContext:
        if organization is None:
            return cls()
        return cls.from_snapshot(issuer_snapshot(organization), lang)

    @classmethod
    def from_snapshot(
        cls, snapshot: dict[str, Any] | None, lang: str = 'en'
    ) -> IssuerContext:
        """The block as ``issuer_snapshot`` froze it, worded in ``lang``.

        The logo is not in the snapshot: it is presentation, so the current one
        prints.
        """
        from app.services.pdf_utils import format_partner_address

        if not snapshot:
            return cls()
        return cls(
            name=snapshot.get('name'),
            tax_id=snapshot.get('tax_id'),
            address=format_partner_address(snapshot.get('address') or None, lang),
            _snapshot=snapshot,
        )

    def in_language(self, lang: str) -> IssuerContext:
        """The same block, its address worded in ``lang``; the logo is kept."""
        if self._snapshot is None:
            return self
        reworded = IssuerContext.from_snapshot(self._snapshot, lang)
        reworded.logo = self.logo
        return reworded


def issuer_snapshot(organization: Any) -> dict[str, Any]:
    """The organization's own identity as a document states it on the day.

    Stored raw, so it can be worded in any language later. The country, an ISO
    code in its own column, is folded into the address so it prints last.
    """
    address = dict(getattr(organization, 'address', None) or {})
    country = getattr(organization, 'country', None)
    if country:
        address['country'] = country
    return {
        'name': getattr(organization, 'name', None),
        'tax_id': getattr(organization, 'tax_id', None),
        'address': address or None,
    }


async def build_issuer_context(organization: Any, lang: str = 'en') -> IssuerContext:
    """Issuer context with the logo embedded as a data URI.

    WeasyPrint's URL fetcher only loads data URIs. A missing or unreadable
    logo gives None, never a failed PDF.
    """
    from app.core.file_storage.service import FileStorageService

    ctx = IssuerContext.from_organization(organization, lang)
    logo_path = getattr(organization, 'logo_url', None) if organization else None
    if logo_path:
        try:
            # The column holds the absolute storage path, so no org prefix is added:
            # read the service directly, not the module-facing facade.
            content = (await FileStorageService().get(logo_path)).read()
            ext = logo_path.rsplit('.', 1)[-1].lower() if '.' in logo_path else ''
            mime = _LOGO_EXT_TO_MIME.get(ext, 'image/png')
            ctx.logo = f'data:{mime};base64,' + base64.b64encode(content).decode(
                'ascii'
            )
        except Exception as exc:  # noqa: BLE001 — a broken logo must not kill the PDF
            logger.warning('Could not read organization logo %s: %s', logo_path, exc)
    return ctx


def _printed_date(
    lang: str, value: datetime | date | str, country: str | None = None
) -> str:
    """A stamp as the document's language writes it (``format_date_for``).

    A bare string is already text and passes through, cut to ten characters.
    """
    if isinstance(value, str):
        return value[:10]
    return format_date_for(lang, value, country=country)


def print_date_rows(
    entries: list[tuple[str, datetime | date | str | None]],
    lang: str = 'en',
    country: str | None = None,
) -> list[dict[str, str]]:
    """Date rows worth printing, in order.

    An empty value is skipped, and so is a date equal to the row above.
    """
    rows: list[dict[str, str]] = []
    for label, value in entries:
        if value is None or value == '':
            continue
        formatted = _printed_date(lang, value, country)
        if rows and rows[-1]['value'] == formatted:
            continue
        rows.append({'label': label, 'value': formatted})
    return rows
