"""A public link: one record of a module, opened without an account.

A module declares its links once and offers them on its signed-in router; its
public router asks who a visitor's token is::

    LINKS = PublicLinks('warranty_tracker', page='/public/warranty-tracker')

    @router_public.get('/warranty')
    async def read(visit: PublicLinkVisit = Depends(LINKS.visitor)): ...

The token rides in the address's fragment, which no server is ever sent, and the
page passes it on in the ``X-Public-Link`` header, so no access log holds it. The
database finds it by its hash. An unknown token, a replaced or switched-off link,
another module's link and a module that is off are all answered alike.

A page shows stored pictures through :meth:`PublicLinkVisit.picture_url`, and
names the organization through :meth:`PublicLinkVisit.page_owner`.

Core does not know the module's records: the module checks that a record is the
organization's before it issues a link, and answers :func:`unknown_public_link`
when the record behind a link is gone.

A module that keeps its links in a table of its own uses the functions here.
"""

from __future__ import annotations

import hashlib
import secrets
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from ipaddress import ip_address
from typing import Protocol
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import Depends, Header, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction
from app.core.db_utils import acquire_advisory_lock
from app.core.deps import get_async_db
from app.core.exceptions import AppException, catalogue_status_refusal
from app.core.module_identity import refuse_foreign_module
from app.core.product_profiles import get_profile
from app.core.public_api import core_api
from app.core.public_pictures import signed_picture_url
from app.i18n.service import get_current_lang
from app.models.public_link import PublicLink
from app.schemas.public_link import PublicLinkState, PublicPageOwner
from app.services.crypto_service import (
    UndecryptableSecretError,
    decrypt_app_secret,
    encrypt_app_secret,
)

#: The header a public page sends its token in. Not ``Authorization``: the rate
#: limiter reads a session or an API key there.
PUBLIC_LINK_HEADER = 'X-Public-Link'


def new_public_token() -> str:
    return secrets.token_urlsafe(32)


def public_token_hash(token: str) -> str:
    """What a stored link is found by."""
    return hashlib.sha256(token.encode()).hexdigest()


def public_link_address(page: str, token: str) -> str:
    """The address of *page* (``/public/…``) opened with *token*."""
    return f'{core_api.settings.public_address()}{page}#{token}'


def is_private_address(address: str) -> bool:
    """Whether a link to *address* opens only inside its owner's own network."""
    host = urlsplit(address).hostname or ''
    try:
        return not ip_address(host).is_global
    except ValueError:
        return '.' not in host or host.endswith(
            ('.local', '.lan', '.localhost', '.home.arpa', '.internal')
        )


def unknown_public_link() -> AppException:
    """The one answer to a link that opens nothing, whatever the reason."""
    return catalogue_status_refusal('public_link_unknown', status.HTTP_404_NOT_FOUND)


class PublicLinkRow(Protocol):
    """A stored link. Its model also has the ``token_sha256`` it is found by."""

    organization_id: UUID


async def find_public_link[Link: PublicLinkRow](
    db: AsyncSession, model: type[Link], token: str | None, *, modules: Iterable[str]
) -> Link:
    """The row of *model* that *token* names, where every one of *modules* is on.

    Says nothing of the link's state: a caller whose replaced links still answer
    something reads it from the row.
    """
    link: Link | None = (
        await db.scalar(select(model).filter_by(token_sha256=public_token_hash(token)))
        if token
        else None
    )
    if link is None:
        raise unknown_public_link()
    for module in modules:
        if not await core_api.organizations.is_module_enabled_async(
            db, link.organization_id, module
        ):
            raise unknown_public_link()
    return link


async def open_link_organization(db: AsyncSession, link_id: UUID) -> UUID | None:
    """Whose pages the link *link_id* opens; None once it is replaced or switched
    off, or its module is."""
    link = await db.get(PublicLink, link_id)
    if (
        link is None
        or link.status != 'ACTIVE'
        or not await core_api.organizations.is_module_enabled_async(
            db, link.organization_id, link.module
        )
    ):
        return None
    return link.organization_id


def product_profile_theme(profile_id: str | None) -> dict[str, str] | None:
    """The CSS variable palette a product profile declares, if any."""
    if not profile_id:
        return None
    profile = get_profile(profile_id)
    return dict(profile.theme) if profile and profile.theme else None


async def public_page_owner(db: AsyncSession, organization_id: UUID) -> PublicPageOwner:
    organization = await core_api.organizations.get_async(db, organization_id)
    if organization is None:
        return PublicPageOwner(name='')
    return PublicPageOwner(
        name=organization.name,
        theme=product_profile_theme(organization.active_profile_id),
    )


@dataclass(frozen=True)
class PublicLinkVisit:
    """What a working link names. The record is the module's own to read, by both
    ids."""

    organization_id: UUID
    record_id: UUID
    link_id: UUID | None = None

    def picture_url(self, reference: str | None) -> str | None:
        """An address a stranger can load the stored picture *reference* from.

        It works for a short time and while this link does. None for anything
        but a picture in the organization's own storage.
        """
        if self.link_id is None:
            return None
        return signed_picture_url(self.link_id, self.organization_id, reference)

    async def page_owner(self, db: AsyncSession) -> PublicPageOwner:
        """The organization as :func:`public_page_owner` names it, with its logo
        and its address for the page's frame."""
        owner = await public_page_owner(db, self.organization_id)
        organization = await core_api.organizations.get_async(db, self.organization_id)
        if organization is None:
            return owner
        return owner.model_copy(
            update={
                'logo_url': self.picture_url(organization.logo_url),
                'address': core_api.pdf.format_partner_address(
                    organization.address, get_current_lang()
                ),
            }
        )


class PublicLinks:
    """The public links to one module's records.

    One link per record is active at a time. Nothing here commits, and every
    change is journalled under the record.
    """

    def __init__(self, module: str, *, page: str) -> None:
        """*page* is the path ``public.ts`` declares, ``/public/<module>``."""
        self.module = module
        self.page = page

    async def read_async(
        self, db: AsyncSession, organization_id: UUID, record_id: UUID
    ) -> PublicLinkState:
        self._speak_for_itself('read_async')
        link = await self._latest(db, organization_id, record_id)
        return self._state(link)

    async def issue_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        *,
        user_id: UUID | None,
        name: str,
    ) -> PublicLinkState:
        """The record's link, made now if none is active.

        *name* is the record's, for the journal.
        """
        self._speak_for_itself('issue_async')
        link = await self._locked(db, organization_id, record_id)
        if link is None or link.status != 'ACTIVE':
            link = await self._add(db, organization_id, record_id, user_id)
            await self._journal(db, link, user_id, name, 'issued')
        return self._state(link)

    async def replace_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        *,
        user_id: UUID | None,
        name: str,
    ) -> PublicLinkState:
        """A new link; the one before it stops working at once."""
        self._speak_for_itself('replace_async')
        previous = await self._locked(db, organization_id, record_id)
        replaces = previous is not None and previous.status == 'ACTIVE'
        if previous is not None and replaces:
            await self._end(db, previous, 'REPLACED', user_id)
        link = await self._add(db, organization_id, record_id, user_id)
        await self._journal(
            db, link, user_id, name, 'replaced' if replaces else 'issued'
        )
        return self._state(link)

    async def switch_off_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        *,
        user_id: UUID | None,
        name: str,
    ) -> PublicLinkState:
        """End the record's link; nothing happens where none is active."""
        self._speak_for_itself('switch_off_async')
        link = await self._locked(db, organization_id, record_id)
        if link is not None and link.status == 'ACTIVE':
            await self._end(db, link, 'OFF', user_id)
            await self._journal(db, link, user_id, name, 'switched_off')
        return self._state(link)

    async def visitor(
        self,
        token: str | None = Header(None, alias=PUBLIC_LINK_HEADER),
        db: AsyncSession = Depends(get_async_db, scope='function'),
    ) -> PublicLinkVisit:
        """A FastAPI dependency: the organization and record a request may read."""
        self._speak_for_itself('visitor')
        link = await find_public_link(db, PublicLink, token, modules=(self.module,))
        if link.module != self.module or link.status != 'ACTIVE':
            raise unknown_public_link()
        return PublicLinkVisit(
            organization_id=link.organization_id,
            record_id=link.record_id,
            link_id=link.id,
        )

    def _speak_for_itself(self, api: str) -> None:
        refuse_foreign_module(self.module, api=f'PublicLinks.{api}')

    async def _latest(
        self, db: AsyncSession, organization_id: UUID, record_id: UUID
    ) -> PublicLink | None:
        """The active link, else the one made last."""
        latest: PublicLink | None = await db.scalar(
            select(PublicLink)
            .where(
                PublicLink.organization_id == organization_id,
                PublicLink.module == self.module,
                PublicLink.record_id == record_id,
            )
            .order_by(
                (PublicLink.status == 'ACTIVE').desc(), PublicLink.created_at.desc()
            )
            .limit(1)
            .execution_options(populate_existing=True)
        )
        return latest

    async def _locked(
        self, db: AsyncSession, organization_id: UUID, record_id: UUID
    ) -> PublicLink | None:
        # A first link has no row to lock, so the record is locked by name.
        await acquire_advisory_lock(
            db, f'public-link:{organization_id}:{self.module}:{record_id}'
        )
        return await self._latest(db, organization_id, record_id)

    async def _add(
        self,
        db: AsyncSession,
        organization_id: UUID,
        record_id: UUID,
        user_id: UUID | None,
    ) -> PublicLink:
        token = new_public_token()
        link = PublicLink(
            organization_id=organization_id,
            module=self.module,
            record_id=record_id,
            token_sha256=public_token_hash(token),
            token_sealed=encrypt_app_secret(token),
            status='ACTIVE',
            created_by=user_id,
        )
        db.add(link)
        await db.flush()
        return link

    async def _end(
        self, db: AsyncSession, link: PublicLink, state: str, user_id: UUID | None
    ) -> None:
        link.status = state
        link.ended_at = datetime.now(UTC)
        link.ended_by = user_id
        # Before the next link is added: one active link per record is unique.
        await db.flush()

    async def _journal(
        self,
        db: AsyncSession,
        link: PublicLink,
        user_id: UUID | None,
        name: str,
        act: str,
    ) -> None:
        await core_api.audit_log.log_action_async(
            db,
            organization_id=link.organization_id,
            user_id=user_id,
            action=AuditAction.CREATE if act == 'issued' else AuditAction.UPDATE,
            target_type=self.module,
            target_id=link.record_id,
            snapshot={'name': name, 'act': act},
        )

    def _state(self, link: PublicLink | None) -> PublicLinkState:
        if link is None:
            return PublicLinkState(state='none')
        if link.status != 'ACTIVE':
            return PublicLinkState(state='off')
        private = is_private_address(core_api.settings.public_address())
        try:
            token = decrypt_app_secret(link.token_sealed)
        except UndecryptableSecretError:
            return PublicLinkState(state='active', private_address=private)
        url = public_link_address(self.page, token)
        return PublicLinkState(
            state='active',
            url=url,
            qr=core_api.pdf.generate_qr_base64(url),
            private_address=private,
        )


__all__ = [
    'PUBLIC_LINK_HEADER',
    'PublicLinkRow',
    'PublicLinkState',
    'PublicLinkVisit',
    'PublicLinks',
    'PublicPageOwner',
    'find_public_link',
    'is_private_address',
    'new_public_token',
    'product_profile_theme',
    'public_link_address',
    'public_page_owner',
    'public_token_hash',
    'unknown_public_link',
]
