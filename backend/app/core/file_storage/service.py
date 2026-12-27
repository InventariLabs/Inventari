"""File storage service - main facade."""

from collections.abc import AsyncGenerator
from io import BytesIO
from pathlib import Path

from app.core.db_retry import mark_external_effect
from app.core.file_storage.providers import (
    LocalStorageProvider,
    S3StorageProvider,
    StorageProvider,
)
from app.core.file_storage.providers.base import FileInfo
from app.core.file_storage.schemas import StorageConfigSchema
from app.core.logging import get_logger

from .errors import FileStorageConfigError

logger = get_logger(__name__)


class FileStorageService:
    """Singleton facade over the configured storage backend."""

    _instance = None
    _provider: StorageProvider | None = None

    def __new__(cls) -> 'FileStorageService':
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    @classmethod
    def initialize(cls, config: StorageConfigSchema) -> 'FileStorageService':
        """
        Set up the backend from *config*. Call once during app startup
        (in module.py).
        """
        instance = cls()

        if config.backend == 'local':
            if not config.local_path:
                raise FileStorageConfigError('local_path required for local backend')
            instance._provider = LocalStorageProvider(config.local_path)
            logger.info('Initialized local storage: %s', config.local_path)

        elif config.backend == 's3':
            if not all([config.s3_bucket, config.s3_access_key, config.s3_secret_key]):
                raise FileStorageConfigError(
                    'S3 credentials required: bucket, access_key, secret_key'
                )
            instance._provider = S3StorageProvider(
                bucket_name=config.s3_bucket or '',
                access_key=config.s3_access_key or '',
                secret_key=config.s3_secret_key or '',
                region=config.s3_region,
                endpoint_url=config.s3_endpoint_url,
            )
            logger.info('Initialized S3 storage: %s', config.s3_bucket)

        else:
            raise FileStorageConfigError(f'Unknown backend: {config.backend}')

        return instance

    @classmethod
    def initialize_from_settings(cls) -> 'FileStorageService':
        """Initialize from the application settings, as the API does at start-up.

        For CLI commands that store files (the demo reset), which never start
        the API.
        """
        from app.config import settings

        return cls.initialize(
            StorageConfigSchema(
                backend=settings.FILE_STORAGE_BACKEND,
                local_path=settings.FILE_STORAGE_LOCAL_PATH,
                s3_bucket=settings.FILE_STORAGE_S3_BUCKET,
                s3_access_key=settings.FILE_STORAGE_S3_ACCESS_KEY,
                s3_secret_key=settings.FILE_STORAGE_S3_SECRET_KEY,
                s3_region=settings.FILE_STORAGE_S3_REGION,
                s3_endpoint_url=settings.FILE_STORAGE_S3_ENDPOINT_URL,
            )
        )

    def _ensure_initialized(self) -> StorageProvider:
        """Check that service is initialized and return the provider."""
        if self._provider is None:
            raise FileStorageConfigError(
                'FileStorageService not initialized. Call initialize() first.'
            )
        return self._provider

    async def save(
        self,
        file_path: str,
        file_content: BytesIO,
        content_type: str = 'application/octet-stream',
    ) -> FileInfo:
        # A storage write survives rollback: no request retry (db_retry).
        mark_external_effect(f'file-storage:save:{file_path}')
        provider = self._ensure_initialized()
        return await provider.save(file_path, file_content, content_type)

    async def get(self, file_path: str) -> BytesIO:
        """Retrieve file from configured storage backend."""
        provider = self._ensure_initialized()
        return await provider.get(file_path)

    async def delete(self, file_path: str) -> None:
        """Delete file from configured storage backend."""
        # A delete cannot be rolled back either (db_retry).
        mark_external_effect(f'file-storage:delete:{file_path}')
        provider = self._ensure_initialized()
        return await provider.delete(file_path)

    async def empty(self) -> int:
        """Delete every object in object storage; returns how many.

        Used by the demo reset, after the rows pointing at the objects are gone.
        The local backend raises here on purpose: its files are emptied by the
        command's guarded directory walk (keeps the mount point, refuses a
        non-uploads path), the one place for that refusal.
        """
        provider = self._ensure_initialized()
        if isinstance(provider, S3StorageProvider):
            # Not rolled back with the request's transaction (db_retry).
            mark_external_effect('file-storage:empty')
            return await provider.empty()
        raise FileStorageConfigError(
            f'cannot empty {type(provider).__name__} through the service: the '
            f'local backend empties through the uploads directory walk.'
        )

    async def exists(self, file_path: str) -> bool:
        """Check if file exists in configured storage backend."""
        provider = self._ensure_initialized()
        return await provider.exists(file_path)

    async def list_files(self, prefix: str) -> list[str]:
        """The paths of every file under the folder *prefix*."""
        return await self._ensure_initialized().list_files(prefix)

    def iter_chunks(self, file_path: str) -> AsyncGenerator[bytes]:
        """A file's content piece by piece, for one too large to hold."""
        return self._ensure_initialized().iter_chunks(file_path)

    async def save_path(
        self,
        file_path: str,
        source: Path,
        content_type: str = 'application/octet-stream',
    ) -> None:
        """Store the local file *source* without reading it into memory."""
        # A storage write survives rollback: no request retry (db_retry).
        mark_external_effect(f'file-storage:save:{file_path}')
        await self._ensure_initialized().save_path(file_path, source, content_type)

    async def get_url(
        self,
        file_path: str,
        expires_in_seconds: int | None = None,
    ) -> str:
        """Get URL for file."""
        provider = self._ensure_initialized()
        return await provider.get_url(file_path, expires_in_seconds)
