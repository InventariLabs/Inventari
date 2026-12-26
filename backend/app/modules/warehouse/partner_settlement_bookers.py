"""Who books a settlement with a partner: the warehouse, or a module's order.

Unclaimed, what sold leaves as a dispatch to the partner. A module that keeps
orders registers a booker at import; while enabled for the organization it gets
every settlement, from the warehouse's door and its own, so the sale has one
record. It runs as its module (so it may announce its own events), writes its
order around the dispatch and posts it through *post*, in the settlement's
transaction.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Protocol
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import acting_for
from app.core.public_api import core_api

from .models import Document
from .schemas import DocumentCreate

#: The posted dispatch as a booking module sees it.
PostedDocument = Document


class PostDispatch(Protocol):
    """Post *document* as *module*, in *currency* when given; returns the posted dispatch."""

    async def __call__(
        self,
        document: DocumentCreate,
        module: str | None = None,
        *,
        currency: str | None = None,
    ) -> Document: ...


class SettlementBooker(Protocol):
    """Book a settlement around *dispatch* and return the posted document.

    Without *exchange_rate* the booker takes the last rate used for the
    customer's currency.
    """

    async def __call__(
        self,
        db: AsyncSession,
        org_id: UUID,
        user_id: UUID,
        dispatch: DocumentCreate,
        post: PostDispatch,
        *,
        exchange_rate: Decimal | None = None,
    ) -> Document: ...


class SettlementTerms(Protocol):
    """The currency a settlement is written in for a partner, and its last rate.

    A ``None`` currency: the warehouse's own document currency stands.
    """

    async def __call__(
        self, db: AsyncSession, org_id: UUID, partner_id: UUID
    ) -> tuple[str | None, Decimal | None]: ...


_BOOKERS: dict[str, SettlementBooker] = {}
_TERMS: dict[str, SettlementTerms] = {}


def register_partner_settlement_booker(module: str, booker: SettlementBooker) -> None:
    """Claim the settlements of the organizations that have *module* enabled.

    Registering twice for the same module replaces the earlier booker.
    """
    _BOOKERS[module] = booker


def register_partner_settlement_terms(module: str, terms: SettlementTerms) -> None:
    """Declare how the settlements of one module are priced before they are posted.

    Registering twice for the same module replaces the earlier reader.
    """
    _TERMS[module] = terms


async def settlement_terms(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> tuple[str | None, Decimal | None] | None:
    """The currency and last rate the enabled booker of the settlement names.

    The first enabled module by name answers; ``None`` when none keeps books.
    """
    for module, terms in sorted(_TERMS.items()):
        if await core_api.organizations.is_module_enabled_async(db, org_id, module):
            return await terms(db, org_id, partner_id)
    return None


async def settlement_booker(db: AsyncSession, org_id: UUID) -> SettlementBooker | None:
    """The booker of the organization's settlements: the first enabled by name.

    Its error propagates: a dispatch without the order it owes would record the
    sale in one place only.
    """
    for module, booker in sorted(_BOOKERS.items()):
        if await core_api.organizations.is_module_enabled_async(db, org_id, module):
            return _as_module(module, booker)
    return None


def _as_module(module: str, booker: SettlementBooker) -> SettlementBooker:
    """*booker* run under *module*'s identity, its posting under the caller's."""

    async def book(
        db: AsyncSession,
        org_id: UUID,
        user_id: UUID,
        dispatch: DocumentCreate,
        post: PostDispatch,
        *,
        exchange_rate: Decimal | None = None,
    ) -> Document:
        with acting_for(module) as as_caller:

            async def post_as_caller(
                document: DocumentCreate,
                module: str | None = None,
                *,
                currency: str | None = None,
            ) -> Document:
                with as_caller():
                    return await post(document, module, currency=currency)

            return await booker(
                db,
                org_id,
                user_id,
                dispatch,
                post_as_caller,
                exchange_rate=exchange_rate,
            )

    return book
