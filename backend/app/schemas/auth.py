"""Response schemas for the authentication endpoints."""

from enum import StrEnum

from pydantic import BaseModel


class EmailDeliveryCoverage(StrEnum):
    """How much of an installation a mail server can reach.

    An anonymous screen cannot name the organization an address belongs to,
    and a per-address answer would tell a prober which addresses hold
    accounts. ``ALL`` means a reset link can reach any account (the
    installation's own mail server, or one in Settings for every
    organization); ``NONE`` means nobody's can; ``SOME`` is the mixed
    installation, where the screen must not promise a letter to an account
    whose organization has no server.
    """

    ALL = 'all'
    SOME = 'some'
    NONE = 'none'


class PasswordResetRequestOut(BaseModel):
    """What the reset-request endpoint can say without naming the account.

    ``email_delivery_configured`` describes the installation, not the address,
    so it leaks nothing about who has an account here — and it is the
    difference between "check your inbox" and a screen that waits for a letter
    nobody will send. ``email_delivery_coverage`` says whether that promise
    holds for every organization or only for some of them.
    """

    status: str
    email_delivery_configured: bool
    email_delivery_coverage: EmailDeliveryCoverage
