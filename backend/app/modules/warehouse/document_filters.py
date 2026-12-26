"""Filters a module adds to the documents list.

A module that keeps its own facts on the lines (a certificate, a customs code) registers
a provider under its name and a filter name, at import time. The list asks it when the
reader turns the filter on and narrows on the server, where paging and count are.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentFilterDTO
from app.core.public_api import core_api

#: ``(db, org_id) -> what the list narrows to``. Asked inside the list's own
#: read; it must not write.
DocumentFilterProvider = Callable[[AsyncSession, UUID], Awaitable[DocumentFilterDTO]]

_FILTERS: dict[tuple[str, str], DocumentFilterProvider] = {}


class UnknownDocumentFilterError(ValueError):
    """The list was asked for a filter no enabled module answers."""


def register_document_filter(
    module: str, name: str, provider: DocumentFilterProvider
) -> None:
    """Claim a filter of the documents list for one module.

    The list names it ``<module>:<name>``. Registering the pair again replaces the
    provider, so module reloads and tests do not pile up entries.
    """
    _FILTERS[(module, name)] = provider


async def resolve_document_filters_async(
    db: AsyncSession, org_id: UUID, names: list[str]
) -> list[tuple[str, DocumentFilterDTO]]:
    """Ask each named filter's provider, beside the module that owns it.

    An unregistered name, or one whose module is off for the organization, is refused:
    skipping it would show every document under a chip that says some.
    """
    answers: list[tuple[str, DocumentFilterDTO]] = []
    for full_name in names:
        module, _, name = full_name.partition(':')
        provider = _FILTERS.get((module, name))
        if provider is None or not await core_api.organizations.is_module_enabled_async(
            db, org_id, module
        ):
            raise UnknownDocumentFilterError(full_name)
        answers.append((module, await provider(db, org_id)))
    return answers
