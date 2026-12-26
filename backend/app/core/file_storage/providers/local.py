"""
Local filesystem storage provider.
"""

import asyncio
import shutil
from collections.abc import AsyncGenerator
from datetime import datetime
from io import BytesIO
from pathlib import Path

from app.core.logging import get_logger

from ..errors import StoredFileNotFoundError
from .base import CHUNK_SIZE, FileInfo, StorageProvider

logger = get_logger(__name__)


class LocalStorageProvider(StorageProvider):
    """Stores files on local VPS filesystem."""

    def __init__(self, base_path: str | Path):
        """``base_path``: root directory for files (e.g., '/app/uploads')."""
        self.base_path = Path(base_path)
        self.base_path.mkdir(parents=True, exist_ok=True)

    def _get_full_path(self, file_path: str) -> Path:
        """
        Resolve a relative path, refusing path traversal.

        Raises:
            RuntimeError: If path tries to escape base_path (the upload route
            refuses such a path first, so no reader sees this)
        """
        base_resolved = self.base_path.resolve()
        full_path = (self.base_path / file_path).resolve()
        if not full_path.is_relative_to(base_resolved):
            raise RuntimeError(f'Path traversal attempted: {file_path}')
        return full_path

    async def save(
        self,
        file_path: str,
        file_content: BytesIO,
        content_type: str = 'application/octet-stream',
    ) -> FileInfo:
        """Save file to local filesystem."""
        full_path = self._get_full_path(file_path)
        full_path.parent.mkdir(parents=True, exist_ok=True)

        def _write() -> int:
            file_content.seek(0)
            with open(full_path, 'wb') as f:
                f.write(file_content.read())
            size = full_path.stat().st_size
            return size

        size = await asyncio.to_thread(_write)
        stat = full_path.stat()

        return FileInfo(
            path=file_path,
            size=size,
            created_at=datetime.fromtimestamp(stat.st_ctime),
            content_type=content_type,
            etag=None,
        )

    async def get(self, file_path: str) -> BytesIO:
        """Retrieve file from local filesystem."""
        full_path = self._get_full_path(file_path)

        if not full_path.exists():
            raise StoredFileNotFoundError(f'File not found: {file_path}')

        def _read() -> BytesIO:
            with open(full_path, 'rb') as f:
                content = f.read()
            return BytesIO(content)

        return await asyncio.to_thread(_read)

    async def delete(self, file_path: str) -> None:
        """Delete file from local filesystem."""
        full_path = self._get_full_path(file_path)

        if not full_path.exists():
            raise StoredFileNotFoundError(f'File not found: {file_path}')

        def _delete() -> None:
            full_path.unlink()

        await asyncio.to_thread(_delete)
        logger.info('Deleted file: %s', file_path)

    async def exists(self, file_path: str) -> bool:
        """Check if file exists; a path outside the base is a file that is not there."""
        try:
            full_path = self._get_full_path(file_path)
        except RuntimeError:
            return False
        return full_path.exists()

    async def list_files(self, prefix: str) -> list[str]:
        """The files under the folder *prefix*; none when there is no folder."""
        folder = self._get_full_path(prefix)

        def _list() -> list[str]:
            base = self.base_path.resolve()
            return sorted(
                path.relative_to(base).as_posix()
                for path in folder.rglob('*')
                if path.is_file() and not path.is_symlink()
            )

        return await asyncio.to_thread(_list)

    async def iter_chunks(self, file_path: str) -> AsyncGenerator[bytes]:
        full_path = self._get_full_path(file_path)
        try:
            handle = await asyncio.to_thread(open, full_path, 'rb')
        except FileNotFoundError:
            raise StoredFileNotFoundError(f'File not found: {file_path}') from None
        with handle:
            while chunk := await asyncio.to_thread(handle.read, CHUNK_SIZE):
                yield chunk

    async def save_path(
        self,
        file_path: str,
        source: Path,
        content_type: str = 'application/octet-stream',
    ) -> None:
        full_path = self._get_full_path(file_path)
        full_path.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(shutil.copyfile, source, full_path)

    async def get_url(
        self,
        file_path: str,
        expires_in_seconds: int | None = None,
    ) -> str:
        """
        Get a relative URL to the file: the app's own ``/uploads/<path>`` route,
        which checks ownership before serving (``app/api/uploads.py``).
        """
        if not await self.exists(file_path):
            raise StoredFileNotFoundError(f'File not found: {file_path}')

        return f'/uploads/{file_path}'
