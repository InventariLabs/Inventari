from __future__ import annotations

from abc import ABC
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from app.core.logging import get_logger

if TYPE_CHECKING:
    from app.core.context import ModuleContext

logger = get_logger(__name__)


class InterceptorError(Exception):
    """Raised by interceptors to block an operation with a user-visible message.

    ``details`` carries structured context (e.g. a purge blocker list) that
    routers put verbatim in the error envelope.
    """

    def __init__(
        self,
        message: str,
        error_code: str = 'INTERCEPTOR_BLOCKED',
        details: dict[str, Any] | None = None,
    ) -> None:
        self.message = message
        self.error_code = error_code
        self.details = details
        super().__init__(message)


class ItemInterceptor(ABC):  # noqa: B024 — every hook has a default
    """Base class for interceptors that hook into item CRUD operations.

    Every hook lets the operation through by default; override what you need.

    ``after_*`` hooks run after the write is ``flush()``-ed but **before
    commit**, in the same transaction. They are read-only and must NOT cause
    external side effects (webhook / email / print / SMS): use the EventBus
    (ADR-007), and its outbox (``emit_transactional``) for an event that must
    agree with the write. Their exceptions are logged and swallowed.
    """

    #: Lower value = executed first in the pipeline.
    priority: int = 100

    async def before_create(
        self, data: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Return the item data dict to create from, modified or not.

        Raise :class:`InterceptorError` to abort the operation.
        """
        return data

    async def before_update(
        self, item_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Return the changes dict to apply, modified or not.

        Raise :class:`InterceptorError` to abort the operation.
        """
        return changes

    async def before_delete(  # noqa: B027
        self, item_id: UUID, context: ModuleContext
    ) -> None:
        """Raise :class:`InterceptorError` to abort the item's (soft) deletion."""
        ...

    async def before_purge(  # noqa: B027
        self, item_id: UUID, context: ModuleContext
    ) -> None:
        """Called before an archived item is permanently purged.

        Raise :class:`InterceptorError` to abort. The soft delete has its own
        ``before_delete``, so a module can veto a purge (posted documents,
        stock-take evidence) without blocking everyday archiving.
        """
        ...

    async def after_create(  # noqa: B027
        self, item_id: UUID, data: dict[str, Any], context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""
        ...

    async def after_update(  # noqa: B027
        self, item_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""
        ...

    async def after_delete(  # noqa: B027
        self, item_id: UUID, context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""
        ...

    async def before_consume(  # noqa: B027
        self, item_id: UUID, quantity: Decimal, context: ModuleContext
    ) -> None:
        """Raise :class:`InterceptorError` to abort (e.g. the item is lent out)."""

    async def after_consume(  # noqa: B027
        self, item_id: UUID, quantity: Decimal, context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""

    async def before_discard(  # noqa: B027
        self, item_id: UUID, quantity: Decimal, context: ModuleContext
    ) -> None:
        """Raise :class:`InterceptorError` to abort the discard."""

    async def after_discard(  # noqa: B027
        self, item_id: UUID, quantity: Decimal, context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""


class StorageInterceptor(ABC):  # noqa: B024
    """Base class for interceptors that hook into storage location CRUD operations.

    ``after_*`` hooks run after the write is flushed but before commit, in the
    same transaction. They are read-only, without external side effects: use the
    EventBus (ADR-007). Their exceptions are logged and swallowed.
    """

    #: Lower value = executed first in the pipeline.
    priority: int = 100

    async def before_create(
        self, data: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Return the data dict, modified or not; raise InterceptorError to block."""
        return data

    async def before_update(
        self, storage_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Return the changes dict, modified or not; raise InterceptorError to block."""
        return changes

    async def before_delete(  # noqa: B027
        self, storage_id: UUID, context: ModuleContext
    ) -> None:
        """Raise InterceptorError to block the deletion."""
        ...

    async def after_create(  # noqa: B027
        self, storage_id: UUID, data: dict[str, Any], context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""

    async def after_update(  # noqa: B027
        self, storage_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""

    async def after_delete(  # noqa: B027
        self, storage_id: UUID, context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""


class CategoryInterceptor(ABC):  # noqa: B024
    """Base class for interceptors that hook into category CRUD operations.

    ``after_*`` hooks run after the write is flushed but before commit, in the
    same transaction. They are read-only, without external side effects: use the
    EventBus (ADR-007). Their exceptions are logged and swallowed.
    """

    #: Lower value = executed first in the pipeline.
    priority: int = 100

    async def before_create(
        self, data: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Return the data dict, modified or not; raise InterceptorError to block."""
        return data

    async def before_update(
        self, category_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> dict[str, Any]:
        """Return the changes dict, modified or not; raise InterceptorError to block."""
        return changes

    async def before_delete(  # noqa: B027
        self, category_id: UUID, context: ModuleContext
    ) -> None:
        """Raise InterceptorError to block the deletion."""
        ...

    async def after_create(  # noqa: B027
        self, category_id: UUID, data: dict[str, Any], context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""

    async def after_update(  # noqa: B027
        self, category_id: UUID, changes: dict[str, Any], context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""

    async def after_delete(  # noqa: B027
        self, category_id: UUID, context: ModuleContext
    ) -> None:
        """Pre-commit, read-only; see the class docstring."""
