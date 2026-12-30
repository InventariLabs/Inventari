"""
Encryption helpers for sensitive values stored in organization settings.

Fernet (AES-128-CBC + HMAC-SHA256) with a key derived from ENCRYPTION_KEY
(SECRET_KEY when it is empty) via PBKDF2-HMAC-SHA256, 600 000 iterations.
Values are read under the previous keys too (``_previous_materials``) and
rewritten under the current one by ``manage.py secrets reencrypt``.

The paths in ``SENSITIVE_PATHS`` are encrypted and decrypted automatically.
"""

import base64
import binascii
import hashlib
import os
from collections.abc import Callable
from functools import lru_cache
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import settings
from app.core.exceptions import ContractViolationError
from app.core.logging import get_logger
from app.core.settings_diff import CIPHERTEXT_PREFIX

logger = get_logger(__name__)


class UndecryptableSecretError(ValueError):
    """Stored ciphertext that no known key opens.

    A different answer from "the secret is empty", so each caller has to decide
    what an unreadable secret means: refuse delivery, ask to re-enter, or degrade
    on a display path. The message is for logs and the ``secrets`` CLI:
    ``reader_facing = False`` makes an uncaught one answer with the generic
    translated sentence, and a caller asking to re-enter uses its own key.
    """

    reader_facing = False


class ModuleSecretBindingError(PermissionError):
    """A module asked for a secret not bound to it, or whose binding was edited.

    A ``PermissionError``, so callers that refuse on one do so here; the message
    is for logs and the ``secrets`` CLI, not the reader.
    """

    reader_facing = False


# Prefix of a ciphertext as stored. The journal recognises it too and cannot import
# this module, so the spelling lives in the core.
_ENC_PREFIX = CIPHERTEXT_PREFIX

# Module-bound secrets: the owner module is authenticated data inside the
# cipher (AES-256-GCM), not a readable tag beside it.
_MODULE_AEAD_MARK = 'mod1:'
_MODULE_AEAD_PREFIX = _ENC_PREFIX + _MODULE_AEAD_MARK
_MODULE_AEAD_NONCE_BYTES = 12
_MODULE_AAD = b'inventari/module-secret/v1'
_MODULE_KDF_INFO = b'inventari/module-secret-binding/v1'

# Sent to the frontend instead of a set secret
MASKED_VALUE = '**********'
# Dot-paths of sensitive leaf values in organization settings, any depth >= 2
SENSITIVE_PATHS: list[tuple[str, ...]] = [
    ('llm', 'api_key'),
    ('smtp', 'password'),
    ('modules', 'recipes', 'jina', 'api_key'),
]


_KDF_ITERATIONS = 600_000


def _read_leaf(data: dict[str, Any], path: tuple[str, ...]) -> str | None:
    """The value at the nested path, or None if a segment is missing or not a dict.
    An empty string comes back as is ("cleared" differs from "absent")."""
    cur: dict[str, Any] | None = data
    for segment in path[:-1]:
        if not isinstance(cur, dict):
            return None
        cur = cur.get(segment)
        if cur is None:
            return None
    if not isinstance(cur, dict):
        return None
    return cur.get(path[-1])


def _set_leaf(
    data: dict[str, Any], path: tuple[str, ...], value: str
) -> dict[str, Any]:
    """A copy of *data* with the leaf at *path* set to *value*; only the branches on
    the path are copied, and the original is not mutated."""
    if len(path) == 1:
        new_data = {**data}
        new_data[path[0]] = value
        return new_data

    head = path[0]
    branch = data.get(head)
    new_branch: dict[str, Any] = {**branch} if isinstance(branch, dict) else {}
    new_branch = _set_leaf(new_branch, path[1:], value)
    new_data = {**data}
    new_data[head] = new_branch
    return new_data


def _fernet_from(material: str) -> Fernet:
    """A Fernet key derived from *material* with the per-deployment
    ``settings.FERNET_SALT``."""
    key_bytes = hashlib.pbkdf2_hmac(
        'sha256',
        material.encode(),
        settings.FERNET_SALT.encode('utf-8'),
        _KDF_ITERATIONS,
    )
    return Fernet(base64.urlsafe_b64encode(key_bytes))


def _current_material() -> str:
    """``ENCRYPTION_KEY`` when the deployment sets one, ``SECRET_KEY`` otherwise."""
    return settings.ENCRYPTION_KEY or settings.SECRET_KEY


def _previous_materials() -> tuple[str, ...]:
    """Keys a stored value may still be sealed with, tried after the current one.

    ``PREVIOUS_ENCRYPTION_KEY`` is the key being rotated away from, readable
    until ``manage.py secrets reencrypt`` rewrites everything; ``SECRET_KEY``
    covers values written without ``ENCRYPTION_KEY``. Never the current key.
    """
    current = _current_material()
    found: list[str] = []
    for material in (settings.PREVIOUS_ENCRYPTION_KEY, settings.SECRET_KEY):
        if material and material != current and material not in found:
            found.append(material)
    return tuple(found)


@lru_cache(maxsize=1)
def _get_fernet() -> Fernet:
    """The key everything is written with.

    ``ENCRYPTION_KEY``, falling back to ``SECRET_KEY`` for installs that never
    set it. A separate key lets an operator rotate ``SECRET_KEY`` after a token
    leak without destroying the stored secrets.

    Cached: PBKDF2 is deliberately slow and this is on the settings read path.
    """
    return _fernet_from(_current_material())


@lru_cache(maxsize=1)
def _previous_fernets() -> tuple[Fernet, ...]:
    """The Fernet keys of :func:`_previous_materials`, for reading only."""
    return tuple(_fernet_from(material) for material in _previous_materials())


def encrypt_value(value: str) -> str:
    """Encrypt a plain-text secret. Returns 'enc:<ciphertext>'.
    Idempotent: already-encrypted values are returned unchanged.
    """
    if not value or value.startswith(_ENC_PREFIX):
        return value
    return _ENC_PREFIX + _get_fernet().encrypt(value.encode()).decode()


def encrypt_app_secret(value: str) -> str:
    """Encrypt a secret that belongs to the installation, not to a module.

    For secrets core code reads (SMTP password, LLM provider key). A module's
    secret goes through ``encrypt_module_secret``; the architecture lint refuses
    a module that calls this one.
    """
    return encrypt_value(value)


def decrypt_app_secret(value: str) -> str:
    """Read a value written by :func:`encrypt_app_secret`.

    Raises :class:`UndecryptableSecretError` rather than return an empty string,
    since callers act on the value (send, sign, authenticate).
    """
    return decrypt_value(value)


def decrypt_value(value: str) -> str:
    """Decrypt a secret, or raise :class:`UndecryptableSecretError`.

    An empty string and plain text (saved before encryption) pass through. A
    ciphertext no known key opens (FERNET_SALT or key rotation) raises and stays
    in the DB until the next save; display paths use
    :func:`decrypt_value_lenient`.
    """
    if not value:
        return value
    if not value.startswith(_ENC_PREFIX):
        return value  # legacy plain text, encrypted on the next save
    ciphertext = value[len(_ENC_PREFIX) :].encode()
    # Current key first, then the previous ones; the next save or
    # `manage.py secrets reencrypt` rewrites under the current key.
    for fernet in (_get_fernet(), *_previous_fernets()):
        try:
            return fernet.decrypt(ciphertext).decode()
        except InvalidToken:
            continue

    logger.warning(
        'Failed to decrypt a settings secret — FERNET_SALT or the encryption '
        'key has changed since this value was saved (C4 hard break). '
        'Re-enter the secret in the settings UI.'
    )
    raise UndecryptableSecretError(
        'the stored value cannot be decrypted with any known key '
        '(the encryption key or salt has rotated since it was saved) — '
        're-enter the secret'
    )


def decrypt_value_lenient(value: str) -> str:
    """:func:`decrypt_value` that reads an unreadable secret as empty.

    Only for rendering stored state (settings walk, mask), so the page still
    loads and the secret can be re-entered. Anything that sends, signs or
    authenticates with the value uses the strict function.
    """
    try:
        return decrypt_value(value)
    except UndecryptableSecretError:
        return ''


def _module_aad(module_name: str) -> bytes:
    """Associated data: a domain marker plus the owner's name, so a value sealed
    for one module does not open as another's."""
    return _MODULE_AAD + b'\x00' + module_name.encode('utf-8')


def _module_aead_from(material: str) -> AESGCM:
    """The module-secret AEAD key: same material and KDF cost as Fernet, with a
    domain-separated salt so one derived key never serves two algorithms."""
    salt = settings.FERNET_SALT.encode('utf-8') + _MODULE_KDF_INFO
    key = hashlib.pbkdf2_hmac('sha256', material.encode('utf-8'), salt, _KDF_ITERATIONS)
    return AESGCM(key)


@lru_cache(maxsize=1)
def _get_module_aead() -> AESGCM:
    """The AEAD key module secrets are written with; cached like ``_get_fernet``."""
    return _module_aead_from(_current_material())


@lru_cache(maxsize=1)
def _previous_module_aeads() -> tuple[AESGCM, ...]:
    """The AEAD keys of :func:`_previous_materials`, for reading only."""
    return tuple(_module_aead_from(material) for material in _previous_materials())


def _open_bound(module_name: str, body: str, keys: tuple[AESGCM, ...]) -> str | None:
    """Plaintext of a bound body under the first of *keys* that opens it for
    *module_name*, or ``None``."""
    try:
        blob = base64.b64decode(body, altchars=b'-_', validate=True)
    except (binascii.Error, ValueError):
        return None
    for key in keys:
        try:
            plain = key.decrypt(
                blob[:_MODULE_AEAD_NONCE_BYTES],
                blob[_MODULE_AEAD_NONCE_BYTES:],
                _module_aad(module_name),
            )
        except (InvalidTag, ValueError):
            continue
        return plain.decode('utf-8')
    return None


def encrypt_module_secret(module_name: str, value: str) -> str:
    """Encrypt *value* bound to *module_name*.

    Returns ``enc:mod1:<nonce+ciphertext>`` (AES-256-GCM, module name as
    associated data): decrypting under another name, or after an edit of the
    stored text, fails.
    """
    if ':' in module_name:
        raise ContractViolationError('module name must not contain a colon')
    nonce = os.urandom(_MODULE_AEAD_NONCE_BYTES)
    sealed = _get_module_aead().encrypt(
        nonce, value.encode('utf-8'), _module_aad(module_name)
    )
    return _MODULE_AEAD_PREFIX + base64.urlsafe_b64encode(nonce + sealed).decode(
        'ascii'
    )


def _looks_like_fernet_token(segment: str) -> bool:
    """Structural check: urlsafe base64 starting with the version byte 0x80 and long
    enough for timestamp, IV and HMAC. A key rotation does not change the shape,
    so unreadable legacy values are not refused as edited."""
    if len(segment) < 76:  # an empty-plaintext token encodes to 76 chars
        return False
    try:
        raw = base64.b64decode(segment, altchars=b'-_', validate=True)
    except (binascii.Error, ValueError):
        return False
    return len(raw) >= 57 and raw[0] == 0x80


def _looks_like_sealed_blob(segment: str) -> bool:
    """Urlsafe base64 long enough for nonce and tag (38 chars seal an empty string).

    The first byte is a random nonce, so about 1 long body in 256 passes for a
    Fernet token; with its marker stripped it reads as legacy, not refused.
    """
    if len(segment) < 38:
        return False
    try:
        base64.b64decode(segment, altchars=b'-_', validate=True)
    except (binascii.Error, ValueError):
        return False
    return True


def _carries_an_edited_marker(value: str) -> bool:
    """A bound secret whose ``enc:mod1:`` marker was renamed or stripped: a sealed
    body with no Fernet token in front of it, which both legacy formats have.

    A long bound value (29+ bytes of plaintext) can rarely look Fernet-like and
    read as empty instead of being refused."""
    segments = value[len(_ENC_PREFIX) :].split(':')
    return _looks_like_sealed_blob(segments[-1]) and not _looks_like_fernet_token(
        segments[0]
    )


def decrypt_module_secret(module_name: str, value: str) -> str:
    """Read a value written by :func:`encrypt_module_secret`.

    Raises ``PermissionError`` when the value is not bound to *module_name*
    (another module's secret or edited text), with one sentence so the two cannot
    be told apart. A sealed body whose ``enc:mod1:`` marker was renamed or
    stripped is refused too: read as legacy it would yield an empty string and an
    empty signing key.

    Two unbound shapes are read without verification:

    - ``enc:<cipher>:<name>``: the retired suffix format, whose name never
      authenticated anything. Re-save through :func:`encrypt_module_secret`.
    - ``enc:<cipher>`` or plaintext, from :func:`encrypt_value`.
    """
    if value.startswith(_MODULE_AEAD_PREFIX):
        plain = _open_bound(
            module_name,
            value[len(_MODULE_AEAD_PREFIX) :],
            (_get_module_aead(), *_previous_module_aeads()),
        )
        if plain is None:
            raise ModuleSecretBindingError(
                f'Module {module_name!r} cannot decrypt a secret not bound to it'
            )
        return plain

    if value.startswith(_ENC_PREFIX) and _carries_an_edited_marker(value):
        raise ModuleSecretBindingError(
            f'Module {module_name!r} cannot read a secret whose binding '
            'marker was edited: the stored text carries a sealed body but '
            'no readable marker. Re-enter and save the value to bind it '
            'again.'
        )

    if value.startswith(_ENC_PREFIX) and value.count(':') >= 2:
        cipher, _tag = value.rsplit(':', 1)
        return decrypt_value(cipher)

    return decrypt_value(value)


def reencrypt_app_secret(value: str) -> str | None:
    """*value* sealed again under the current key, for a key rotation.

    ``None`` when there is nothing to rewrite (empty, plain text, already
    current). Raises :class:`UndecryptableSecretError` when no known key opens
    it; the caller reports it and leaves it stored.
    """
    if not value or not value.startswith(_ENC_PREFIX):
        return None
    try:
        _get_fernet().decrypt(value[len(_ENC_PREFIX) :].encode())
        return None
    except InvalidToken:
        pass
    plain = decrypt_value(value)
    return _ENC_PREFIX + _get_fernet().encrypt(plain.encode()).decode()


def reencrypt_module_secret(module_name: str, value: str) -> str | None:
    """*value* sealed again for *module_name* under the current key.

    ``None`` when there is nothing to rewrite (empty, plain text, already bound
    and current). An unbound legacy shape comes back bound. Raises
    ``PermissionError`` or :class:`UndecryptableSecretError` when it cannot be
    opened.
    """
    if not value or not value.startswith(_ENC_PREFIX):
        return None
    if value.startswith(_MODULE_AEAD_PREFIX):
        body = value[len(_MODULE_AEAD_PREFIX) :]
        if _open_bound(module_name, body, (_get_module_aead(),)) is not None:
            return None
    elif not _carries_an_edited_marker(value):
        cipher = value.rsplit(':', 1)[0] if value.count(':') >= 2 else value
        try:
            _get_fernet().decrypt(cipher[len(_ENC_PREFIX) :].encode())
            return None
        except InvalidToken:
            pass
    return encrypt_module_secret(module_name, decrypt_module_secret(module_name, value))


def _transform_sensitive(
    org_settings: dict[str, Any],
    transformer: Callable[[str], str],
) -> dict[str, Any]:
    """Apply *transformer* to every non-empty ``SENSITIVE_PATHS`` leaf, returning a
    copy; the original is not mutated."""
    result: dict[str, Any] = {**org_settings}
    for path in SENSITIVE_PATHS:
        leaf = _read_leaf(result, path)
        if leaf:
            result = _set_leaf(result, path, transformer(leaf))
    return result


def decrypt_settings(org_settings: dict[str, Any]) -> dict[str, Any]:
    """Copy of org_settings with sensitive leaves decrypted, for internal calls
    (Vision, SMTP); never return it to the frontend.

    Lenient: an undecryptable leaf reads as empty. A value a caller acts on (the
    SMTP password) is re-read strictly by that caller.
    """
    return _transform_sensitive(org_settings, decrypt_value_lenient)


def mask_settings(org_settings: dict[str, Any]) -> dict[str, Any]:
    """Copy of org_settings safe for API responses: set sensitive values become
    MASKED_VALUE."""
    return _transform_sensitive(org_settings, lambda v: MASKED_VALUE if v else v)


def _speaks_of(data: dict[str, object], path: tuple[str, ...]) -> bool:
    """Whether *data* says anything about the leaf at *path*: the leaf itself, or a
    null or a scalar above it. Leaving it out says nothing."""
    cur: object = data
    for segment in path:
        if not isinstance(cur, dict):
            return True
        if segment not in cur:
            return False
        cur = cur[segment]
    return True


def merge_incoming_settings(
    incoming: dict[str, Any],
    existing_encrypted: dict[str, Any] | None,
) -> dict[str, Any]:
    """The stored settings with the keys of one write laid over them.

    A top-level key the write does not name stays as stored, one named ``None``
    is removed, and any other value replaces the stored one whole. Per
    ``SENSITIVE_PATHS`` path: leaving the secret out or sending ``MASKED_VALUE``
    keeps the stored one; an empty string or ``None`` clears it; anything else is
    encrypted.
    """
    existing = existing_encrypted or {}
    result: dict[str, Any] = {**existing, **incoming}
    for key, value in incoming.items():
        if value is None:
            del result[key]

    for path in SENSITIVE_PATHS:
        stored = _read_leaf(existing, path)
        if not _speaks_of(incoming, path):
            # A block replaced whole takes its unnamed secret with it
            if stored:
                result = _set_leaf(result, path, stored)
            continue

        incoming_val = _read_leaf(incoming, path)

        if incoming_val is None or incoming_val == '':
            continue

        if incoming_val == MASKED_VALUE:
            # Untouched: restore the stored encrypted value
            result = _set_leaf(result, path, stored or '')
        else:
            # A new value
            result = _set_leaf(result, path, encrypt_value(incoming_val))

    return result
