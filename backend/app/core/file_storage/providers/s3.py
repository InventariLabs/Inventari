"""
S3-compatible storage provider (AWS S3, Cloudflare R2, OVH Object Storage).
"""

from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from typing import Any

import aioboto3  # type: ignore[import-untyped]
from botocore.exceptions import (  # type: ignore[import-untyped]
    BotoCoreError,
    ClientError,
)

from app.core.logging import get_logger

from ..errors import StorageError, StoredFileNotFoundError
from .base import CHUNK_SIZE, FileInfo, StorageProvider

logger = get_logger(__name__)

#: What a store without the versions listing answers (Cloudflare R2 implements
#: no versioning at all). Only these fall back to the current-object listing:
#: deleting by key on a versioned bucket only adds delete markers and leaves
#: every version readable.
_NO_VERSION_LISTING = frozenset(
    {
        'NotImplemented',
        'MethodNotAllowed',
        'MalformedXML',
        'InvalidArgument',
        '501',
        '405',
        '400',
    }
)


class S3StorageProvider(StorageProvider):
    """S3-compatible storage (AWS S3, Cloudflare R2, OVH Object Storage)."""

    def __init__(
        self,
        bucket_name: str,
        access_key: str,
        secret_key: str,
        region: str = 'us-east-1',
        endpoint_url: str | None = None,
    ):
        """
        Args:
            endpoint_url: Custom endpoint URL for R2/OVH. None = AWS S3

        Examples:
            # AWS S3
            S3StorageProvider('my-bucket', 'AKIAIOSFODNN7EXAMPLE', '...', region='eu-west-1')

            # Cloudflare R2
            S3StorageProvider(
                'my-bucket',
                'account-id.access-key',
                '...',
                endpoint_url='https://<account-id>.r2.cloudflarestorage.com'
            )

            # OVH Object Storage
            S3StorageProvider(
                'my-bucket',
                'region:my-bucket',  # region:bucket format
                '...',
                endpoint_url='https://s3.<region>.perf.cloud.ovh.net'
            )
        """
        self.bucket_name = bucket_name
        self.access_key = access_key
        self.secret_key = secret_key
        self.region = region
        # An unset variable arrives from compose as "", which botocore rejects.
        self.endpoint_url = endpoint_url or None

        self.session = aioboto3.Session(
            aws_access_key_id=access_key,
            aws_secret_access_key=secret_key,
            region_name=region,
        )

    async def _get_s3_client(self) -> Any:
        """Create S3 client with custom endpoint if provided."""
        return self.session.client(
            's3',
            region_name=self.region,
            endpoint_url=self.endpoint_url,
        )

    async def save(
        self,
        file_path: str,
        file_content: BytesIO,
        content_type: str = 'application/octet-stream',
    ) -> FileInfo:
        """Upload file to S3."""
        file_content.seek(0)
        size = len(file_content.getvalue())

        async with await self._get_s3_client() as client:
            try:
                response = await client.put_object(
                    Bucket=self.bucket_name,
                    Key=file_path,
                    Body=file_content,
                    ContentType=content_type,
                )
                etag = response.get('ETag', '').strip('"')
            except (BotoCoreError, ClientError) as e:
                logger.error('Failed to upload %s: %s', file_path, e)
                raise

        return FileInfo(
            path=file_path,
            size=size,
            created_at=datetime.now(UTC),
            content_type=content_type,
            etag=etag,
        )

    async def get(self, file_path: str) -> BytesIO:
        """Download file from S3."""
        async with await self._get_s3_client() as client:
            try:
                response = await client.get_object(
                    Bucket=self.bucket_name,
                    Key=file_path,
                )
                body = response['Body']
                content = await body.read()
                return BytesIO(content)
            except client.exceptions.NoSuchKey:
                raise StoredFileNotFoundError(f'File not found: {file_path}') from None
            except (BotoCoreError, ClientError) as e:
                logger.error('Failed to get %s: %s', file_path, e)
                raise

    async def delete(self, file_path: str) -> None:
        """Delete file from S3."""
        async with await self._get_s3_client() as client:
            try:
                await client.delete_object(
                    Bucket=self.bucket_name,
                    Key=file_path,
                )
                logger.info('Deleted S3 object: %s', file_path)
            except (BotoCoreError, ClientError) as e:
                logger.error('Failed to delete %s: %s', file_path, e)
                raise

    async def empty(self) -> int:
        """Delete everything the bucket holds, every version included; returns
        how many entries.

        On a versioned bucket, deleting a key only adds a delete marker, so the
        versions listing is used and each entry goes with its ``VersionId``
        (``null`` where versioning was never on). A store without that listing
        is emptied through the current-object one (``_first_page``).

        A page holds at most 1000 entries: delete it and list again from the top
        until empty, since a continuation token would point into a listing that
        has moved. Any entry the store refuses to delete raises, as listing it
        again would loop forever.
        """
        removed = 0
        async with await self._get_s3_client() as client:
            by_version, page = await self._first_page(client)
            while True:
                if by_version:
                    entries = [
                        {'Key': item['Key'], 'VersionId': item['VersionId']}
                        for item in (page.get('Versions') or [])
                        + (page.get('DeleteMarkers') or [])
                    ]
                else:
                    entries = [
                        {'Key': item['Key']} for item in (page.get('Contents') or [])
                    ]
                if not entries:
                    break
                response = await client.delete_objects(
                    Bucket=self.bucket_name,
                    Delete={'Objects': entries},
                )
                errors = response.get('Errors') or []
                if errors:
                    raise StorageError(
                        f'could not delete {len(errors)} of {len(entries)} entries '
                        f'from {self.bucket_name}: {errors[0].get("Message", "")}'
                    )
                removed += len(entries)
                if by_version:
                    page = await client.list_object_versions(Bucket=self.bucket_name)
                else:
                    page = await client.list_objects_v2(Bucket=self.bucket_name)
        logger.info('Emptied S3 bucket %s: %d entries', self.bucket_name, removed)
        return removed

    async def _first_page(self, client: Any) -> tuple[bool, Any]:
        """The listing this store has, and its first page: ``(versions?, page)``.

        Falls back to the current-object listing only for
        ``_NO_VERSION_LISTING``. Any other error is raised: it is never a reason
        to delete by key.
        """
        try:
            return True, await client.list_object_versions(Bucket=self.bucket_name)
        except ClientError as exc:
            code = str(exc.response.get('Error', {}).get('Code', ''))
            if code not in _NO_VERSION_LISTING:
                raise
            logger.warning(
                'S3 store does not list object versions (%s): emptying %s '
                'through its current-object listing.',
                code,
                self.bucket_name,
            )
            return False, await client.list_objects_v2(Bucket=self.bucket_name)

    async def exists(self, file_path: str) -> bool:
        """Check if file exists in S3."""
        try:
            async with await self._get_s3_client() as client:
                await client.head_object(
                    Bucket=self.bucket_name,
                    Key=file_path,
                )
            return True
        except ClientError as e:
            error_code = e.response['Error']['Code']
            if error_code in ('404', 'NoSuchKey'):
                return False
            logger.error('S3 exists() check failed for %s: %s', file_path, e)
            raise

    async def list_files(self, prefix: str) -> list[str]:
        paths: list[str] = []
        async with await self._get_s3_client() as client:
            pages = client.get_paginator('list_objects_v2')
            async for page in pages.paginate(Bucket=self.bucket_name, Prefix=prefix):
                paths += [item['Key'] for item in page.get('Contents') or []]
        return sorted(paths)

    async def iter_chunks(self, file_path: str) -> AsyncGenerator[bytes]:
        async with await self._get_s3_client() as client:
            try:
                response = await client.get_object(
                    Bucket=self.bucket_name, Key=file_path
                )
            except client.exceptions.NoSuchKey:
                raise StoredFileNotFoundError(f'File not found: {file_path}') from None
            body = response['Body']
            while chunk := await body.read(CHUNK_SIZE):
                yield chunk

    async def save_path(
        self,
        file_path: str,
        source: Path,
        content_type: str = 'application/octet-stream',
    ) -> None:
        """A managed upload: in parts, so past the single-request size limit."""
        async with await self._get_s3_client() as client:
            await client.upload_file(
                str(source),
                self.bucket_name,
                file_path,
                ExtraArgs={'ContentType': content_type},
            )

    async def get_url(
        self,
        file_path: str,
        expires_in_seconds: int | None = None,
    ) -> str:
        """
        Args:
            expires_in_seconds: Expiration for signed URL. None = public URL
        """
        if not await self.exists(file_path):
            raise StoredFileNotFoundError(f'File not found: {file_path}')

        async with await self._get_s3_client() as client:
            if expires_in_seconds:
                # Signed URL (requires presign permissions)
                url: str = client.generate_presigned_url(
                    'get_object',
                    Params={
                        'Bucket': self.bucket_name,
                        'Key': file_path,
                    },
                    ExpiresIn=expires_in_seconds,
                )
            else:
                # Public URL
                if self.endpoint_url:
                    # Custom endpoint (R2, OVH)
                    url = f'{self.endpoint_url}/{self.bucket_name}/{file_path}'
                else:
                    # AWS S3
                    url = f'https://{self.bucket_name}.s3.{self.region}.amazonaws.com/{file_path}'

        return url
