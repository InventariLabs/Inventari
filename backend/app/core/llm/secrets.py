"""Encrypt, decrypt and mask ``AiConnection.api_key_enc``.

The key is a column of its own, outside ``Organization.settings``, so the
``crypto_service.SENSITIVE_PATHS`` walk does not reach it and every access
needs an explicit call. Callers import these helpers, not
``crypto_service``, so the scheme has one place to change.
"""

from app.services.crypto_service import (
    MASKED_VALUE,
    UndecryptableSecretError,
    decrypt_app_secret,
    encrypt_app_secret,
)

__all__ = [
    'encrypt_connection_secret',
    'decrypt_connection_secret',
    'mask_connection_secret',
]


def encrypt_connection_secret(api_key: str) -> str:
    """Encrypt a provider API key for at-rest storage.

    Encrypted app-wide: it is the installation's credential, not a module's.
    Idempotent, so a value read back from the DB may be passed again.
    """
    return encrypt_app_secret(api_key)


def decrypt_connection_secret(enc: str) -> str:
    """Decrypt a stored provider API key.

    Plaintext rows from before encryption pass through unchanged. An
    undecryptable value (key or salt rotated) raises ``RuntimeError`` naming
    the fix.
    """
    try:
        return decrypt_app_secret(enc)
    except UndecryptableSecretError as exc:
        raise RuntimeError(
            'the stored API key cannot be decrypted — the encryption key '
            'or salt has rotated since it was saved; re-enter the key in '
            'the AI connection form'
        ) from exc


def mask_connection_secret(enc: str) -> str:
    """Return the value safe to send to the frontend.

    Empty stays empty, so the password field renders blank; any stored key,
    plaintext or encrypted, becomes ``MASKED_VALUE``.
    """
    if not enc:
        return ''
    return MASKED_VALUE
