"""The installation's sign-in provider as its superuser reads and saves it."""

import re
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, field_validator

from app.core.exceptions import ServiceRejectionError

_Line = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]
_DOMAIN = re.compile(r'^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$')


class SignInConnection(BaseModel):
    """What the connection test needs."""

    issuer: _Line = Field(
        description="The provider's address, exactly as its discovery document names it."
    )
    client_id: _Line
    client_secret: str | None = Field(
        default=None,
        max_length=4096,
        description='Left out, the stored secret is used.',
    )

    @field_validator('client_secret')
    @classmethod
    def blank_means_unchanged(cls, v: str | None) -> str | None:
        return (v or '').strip() or None


class SignInProviderIn(SignInConnection):
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]
    is_enabled: bool
    client_secret_expires_on: date | None = Field(
        default=None,
        description='Left out, the stored date stays unless the secret is new.',
    )
    passwords_enabled: bool = True
    creates_members: bool = False
    member_role: Literal['user', 'viewer'] = 'user'
    member_domains: list[str] = Field(default_factory=list, max_length=50)

    @field_validator('member_domains')
    @classmethod
    def whole_domains(cls, v: list[str]) -> list[str]:
        domains = [entry.strip().lower().removeprefix('@') for entry in v]
        domains = list(dict.fromkeys(entry for entry in domains if entry))
        for domain in domains:
            if len(domain) > 253 or not _DOMAIN.match(domain):
                raise ServiceRejectionError('sign_in_domain_invalid', domain=domain)
        return domains


class SignInProviderOut(BaseModel):
    """``is_configured`` is False while nothing has been saved yet."""

    is_configured: bool
    name: str
    issuer: str
    client_id: str
    has_client_secret: bool
    client_secret_expires_on: date | None
    is_enabled: bool
    passwords_enabled: bool
    #: Whether a superuser has signed in through the current connection, which
    #: is what turning passwords off asks for.
    is_proved: bool
    creates_members: bool
    member_role: str
    member_domains: list[str]
    #: Where new members go; the reader's own organization until it is fixed.
    organization_name: str | None
    #: The address to register at the provider.
    redirect_uri: str
    #: Active people who have not signed in through the provider yet.
    people_not_connected: int
    start_url: str


class SignInOption(BaseModel):
    """The button on the sign-in screen."""

    name: str
    start_url: str
