"""Module-safe wrapper around core crypto utilities.

Modules MUST import from here, never from app.services.crypto_service.

The owner module is authenticated data INSIDE the cipher (AES-256-GCM AAD), so a secret
stored for one module is unreadable as another's, and edited text is refused. Two legacy
shapes still in the database are read without verification; re-saving a value binds it.
"""

from app.core.module_identity import refuse_foreign_module
from app.core.public_api._access import reads
from app.services.crypto_service import MASKED_VALUE
from app.services.crypto_service import decrypt_module_secret as _decrypt_bound
from app.services.crypto_service import encrypt_module_secret as _encrypt_bound


class CoreSecretsAPI:
    """Basic encryption helpers for module use."""

    #: Sentinel returned to callers instead of the raw secret.
    MASKED = MASKED_VALUE

    @reads
    def encrypt_for_module(self, module_name: str, value: str) -> str:
        """Encrypt *value* cryptographically bound to *module_name*.

        Returns ``enc:mod1:<ciphertext>``, which no other module's name decrypts. Raises
        ``PermissionError`` when the caller is a module naming a different module's
        namespace (``app.core.module_identity``).
        """
        refuse_foreign_module(module_name, api='core_api.secrets.encrypt_for_module')
        return _encrypt_bound(module_name, value)

    @reads
    def decrypt_for_module(self, module_name: str, value: str) -> str:
        """Decrypt *value* written by :meth:`encrypt_for_module`.

        Raises ``PermissionError`` when the value is not bound to *module_name* (another
        module's secret, edited text, or a renamed or stripped ``enc:mod1:`` marker),
        and when the caller is a module naming a different module's namespace
        (``app.core.module_identity``).

        Raises :class:`~app.services.crypto_service.UndecryptableSecretError` when the
        body is well-shaped but no known key opens it (a rotation since it was saved):
        an unreadable secret must not arrive as an empty one.

        Two legacy shapes are decrypted WITHOUT verification, because nothing ever bound
        them to a module. Re-save the value to bind it:

        - ``enc:<cipher>:<name>``: the name is only a label beside the cipher.
        - ``enc:<cipher>`` or plaintext.
        """
        refuse_foreign_module(module_name, api='core_api.secrets.decrypt_for_module')
        return _decrypt_bound(module_name, value)
