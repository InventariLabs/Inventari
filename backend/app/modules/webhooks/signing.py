"""HMAC-SHA256 signing for outbound webhook payloads.

When an endpoint has a ``secret``, every delivery carries an
``X-Inventari-Signature-256`` header the receiver can verify, in the format GitHub uses:
``sha256=<hex-digest>``.
"""

import hashlib
import hmac


def compute_signature(payload_bytes: bytes, secret: str) -> str:
    """Return HMAC-SHA256 signature as ``'sha256=<hex>'``."""
    mac = hmac.new(secret.encode(), payload_bytes, hashlib.sha256)
    return f'sha256={mac.hexdigest()}'
