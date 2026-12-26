"""Response schemas for the authentication endpoints."""

from enum import StrEnum

from pydantic import BaseModel


class EmailDeliveryCoverage(StrEnum):
    """How much of an installation a mail server can reach.

    ``ALL``: a reset link can reach any account, through the installation's own mail
    server or one in Settings for every organization. ``NONE``: it can reach nobody.
    ``SOME``: some organizations have no server, so the screen must not promise a
    letter. An answer per address would tell a prober which addresses hold accounts.
    """

    ALL = 'all'
    SOME = 'some'
    NONE = 'none'


class PasswordResetRequestOut(BaseModel):
    """The reset-request answer, which never says whether the account exists.

    Both delivery fields describe the installation, not the address.
    ``email_delivery_configured`` tells "check your inbox" from waiting for a letter
    nobody will send; ``email_delivery_coverage`` says whether that holds for every
    organization or only some.
    """

    status: str
    email_delivery_configured: bool
    email_delivery_coverage: EmailDeliveryCoverage
