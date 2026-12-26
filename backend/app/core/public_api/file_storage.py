"""CoreFileStorageAPI — module-safe access to the file storage backend.

Works over the configured backend (local or S3). Every method rebuilds an
``<org>/<module>/`` prefix from its arguments, so a stored relative path cannot be read
outside its namespace.
"""

from __future__ import annotations

from io import BytesIO
from uuid import UUID

from app.core.demo_upload_cap import demo_upload_admission
from app.core.file_storage.errors import StorageError
from app.core.file_storage.service import FileStorageService
from app.core.logging import get_logger

# FileStorageService is a singleton: calling it in each method returns the same
# initialised instance.
from app.core.public_api._access import reads, writes

logger = get_logger(__name__)


class CoreFileStorageAPI:
    """Public Core API for modules to use the configured file storage."""

    @staticmethod
    def _scoped_path(organization_id: UUID, module_name: str, file_path: str) -> str:
        """Build an org+module-scoped path: ``<org>/<module>/<file_path>``.

        Strips a leading ``/`` from *file_path*, and refuses a ``..`` segment with
        ``StorageError``: the local backend keeps every organization's files under one
        base directory, so a path that climbs out of the prefix would land in somebody
        else's namespace.
        """
        clean = file_path.lstrip('/')
        if '..' in clean.split('/'):
            raise StorageError(
                f'A stored path may not climb out of its namespace: {file_path}'
            )
        return f'{organization_id}/{module_name}/{clean}'

    @writes
    async def save_for_org_async(
        self,
        organization_id: UUID,
        module_name: str,
        file_path: str,
        content: bytes,
        content_type: str = 'application/octet-stream',
    ) -> str:
        """Save *content* under an enforced ``<org>/<module>/`` prefix.

        Returns the full scoped path that was stored.
        """
        scoped = self._scoped_path(organization_id, module_name, file_path)
        service = FileStorageService()
        async with demo_upload_admission(len(content)):
            await service.save(scoped, BytesIO(content), content_type)
        return scoped

    @reads
    async def get_for_org_async(
        self, organization_id: UUID, module_name: str, file_path: str
    ) -> bytes:
        """Retrieve a file saved via :meth:`save_for_org_async`."""
        scoped = self._scoped_path(organization_id, module_name, file_path)
        buf: BytesIO = await FileStorageService().get(scoped)
        return buf.read()

    @reads
    async def get_url_for_org_async(
        self,
        organization_id: UUID,
        module_name: str,
        file_path: str,
        expires_in: int | None = None,
    ) -> str:
        """Get a URL for a file saved via :meth:`save_for_org_async`."""
        scoped = self._scoped_path(organization_id, module_name, file_path)
        return await FileStorageService().get_url(scoped, expires_in)

    @writes
    async def delete_for_org_async(
        self, organization_id: UUID, module_name: str, file_path: str
    ) -> None:
        """Delete a file saved via :meth:`save_for_org_async`."""
        scoped = self._scoped_path(organization_id, module_name, file_path)
        await FileStorageService().delete(scoped)

    @reads
    async def exists_for_org_async(
        self, organization_id: UUID, module_name: str, file_path: str
    ) -> bool:
        """Check whether a file saved via :meth:`save_for_org_async` exists."""
        scoped = self._scoped_path(organization_id, module_name, file_path)
        return await FileStorageService().exists(scoped)
