"""Exceptions for file storage module."""


class StorageError(Exception):
    """Base exception for storage operations."""

    pass


class FileStorageConfigError(StorageError):
    """Configuration error."""

    pass


class StoredFileNotFoundError(StorageError, FileNotFoundError):
    """The file a path names is not in storage.

    Also a ``FileNotFoundError``, which callers catch, while ``StorageError``
    stays the one handler for every storage failure.
    """
