"""The Inventari keys that certify a module (ADR-019), shipped with the release.

A package signed with one of them installs without any setting. The private halves
are held by the maintainers, outside every repository and every installation.

Replacing a key is a release: mark the old entry ``withdrawn`` and add the new one
under the next id. Never delete an entry or use its id again: an operator could
otherwise list the lost key under it, and installed modules could not tell that
their signer was withdrawn.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Literal

from app.core.module_tracking import ModuleTrackingEntry

#: Whose signature an installed package carries.
SignatureAuthority = Literal['inventari', 'inventari_withdrawn', 'operator']


@dataclass(frozen=True)
class ShippedKey:
    key_id: str
    #: Base64 of the raw 32-byte Ed25519 public key.
    public_key: str
    withdrawn: bool = False

    @property
    def raw(self) -> bytes:
        return base64.b64decode(self.public_key, validate=True)


SHIPPED_KEYS: tuple[ShippedKey, ...] = (
    ShippedKey('inventari-1', 'kRLJyj7zha2xD9L0qPKh5iiZY4MtFunTlFZ9xk8kar4='),
)


def shipped_key(key_id: str) -> ShippedKey | None:
    """The shipped key of that id, a withdrawn one included."""
    return next((key for key in SHIPPED_KEYS if key.key_id == key_id), None)


def signature_authority(entry: ModuleTrackingEntry) -> SignatureAuthority | None:
    """Whose key vouches for a tracked module, or ``None`` when nobody's does.

    ``signature_certified`` is what the install verified. The key id alone proves
    nothing: an entry may date from when an operator's own key had that id.
    """
    if entry.get('signature_status') != 'verified':
        return None
    if entry.get('signature_certified') is not True:
        return 'operator'
    key = shipped_key(str(entry.get('signature_key_id')))
    if key is None or key.withdrawn:
        return 'inventari_withdrawn'
    return 'inventari'
