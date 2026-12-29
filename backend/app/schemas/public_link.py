"""What a public link answers with."""

from typing import Literal

from pydantic import BaseModel


class PublicPageOwner(BaseModel):
    """Whose public page it is: the name and the colours its frame takes."""

    name: str
    #: The CSS variables of the organization's product profile, if it has any.
    theme: dict[str, str] | None = None
    #: Filled by ``PublicLinkVisit.page_owner``; the frame shows each where given.
    logo_url: str | None = None
    address: str | None = None


class PublicLinkState(BaseModel):
    """One record's link, as the person who manages it sees it."""

    state: Literal['none', 'active', 'off']
    #: The address of an active link. Empty when no known key opens the stored
    #: token any more: the link works, and only a new one can be shown.
    url: str | None = None
    #: The address as a QR code, a PNG data URI.
    qr: str | None = None
    #: The installation's address opens only inside its own network.
    private_address: bool = False
