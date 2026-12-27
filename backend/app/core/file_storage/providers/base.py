"""
Abstract base class for storage providers.
"""

from abc import ABC, abstractmethod
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from datetime import datetime
from io import BytesIO
from pathlib import Path

#: Bytes read from storage at a time by :meth:`StorageProvider.iter_chunks`.
CHUNK_SIZE = 1024 * 1024


@dataclass
class FileInfo:
    """Metadata about a stored file."""

    path: str
    size: int
    created_at: datetime
    content_type: str
    etag: str | None = None


class StorageProvider(ABC):
    """Abstract base class for storage backends."""

    @abstractmethod
    async def save(
        self,
        file_path: str,
        file_content: BytesIO,
        content_type: str = 'application/octet-stream',
    ) -> FileInfo:
        """
        Save a file to storage.

        Args:
            file_path: Path/key in storage (e.g., 'uploads/2026/02/photo.webp')

        Raises:
            StorageError: If save fails
        """
        pass

    @abstractmethod
    async def get(self, file_path: str) -> BytesIO:
        """
        Retrieve file content.

        Raises:
            StoredFileNotFoundError: If file doesn't exist (a ``StorageError``
                and a built-in ``FileNotFoundError``)
            StorageError: If retrieval fails
        """
        pass

    @abstractmethod
    async def delete(self, file_path: str) -> None:
        """
        Delete a file.

        Raises:
            StoredFileNotFoundError: If file doesn't exist (a ``StorageError``
                and a built-in ``FileNotFoundError``)
            StorageError: If delete fails
        """
        pass

    @abstractmethod
    async def exists(self, file_path: str) -> bool:
        """Check if file exists."""
        pass

    @abstractmethod
    async def list_files(self, prefix: str) -> list[str]:
        """The paths of every file under the folder *prefix* (ends with ``/``),
        sorted."""

    @abstractmethod
    def iter_chunks(self, file_path: str) -> AsyncGenerator[bytes]:
        """The file's content, :data:`CHUNK_SIZE` at a time.

        Raises:
            StoredFileNotFoundError: If file doesn't exist, before the first chunk
        """

    @abstractmethod
    async def save_path(
        self,
        file_path: str,
        source: Path,
        content_type: str = 'application/octet-stream',
    ) -> None:
        """Save the local file *source*, without reading it into memory."""

    @abstractmethod
    async def get_url(
        self,
        file_path: str,
        expires_in_seconds: int | None = None,
    ) -> str:
        """
        Get a URL to access the file.

        Args:
            expires_in_seconds: For signed URLs, expiration time. None = public URL

        Raises:
            StoredFileNotFoundError: If file doesn't exist (a ``StorageError``
                and a built-in ``FileNotFoundError``)
        """
        pass
