"""SSRF protection for outbound URLs (webhooks, URL fetchers).

Every address that is not globally routable is refused unless the operator
sets ``WEBHOOKS_ALLOW_PRIVATE_NETWORKS``. Hostnames are resolved at
validation time against DNS rebinding; one that does not resolve is rejected.

The default is ``false`` because on a multi-organization install an admin
choosing the URL would aim the server at its own network; a single-tenant
operator flips it for local targets (Home Assistant).
"""

import ipaddress
import socket
from urllib.parse import urlparse

from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.i18n import Language
from app.i18n.service import get_current_lang, get_error_message

logger = get_logger(__name__)

#: Refused although `is_global`: 192.0.0.9 and .10 (RFC 7723, RFC 8880) are
#: reachable protocol infrastructure, never a webhook target.
_ALWAYS_REFUSED: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = (
    ipaddress.ip_network('192.0.0.0/24'),
)

_LOOPBACK_HOSTNAMES = frozenset(['localhost', 'ip6-localhost', 'ip6-loopback'])

_ALLOWED_SCHEMES = ('http', 'https')


class WebhookUrlRejectedError(ValueError):
    """A URL refused by the guard, carrying *why*.

    ``reason`` is the tail of a ``webhook_url_<reason>`` key, so callers that
    word it differently (the AI connection form) can branch on it.
    """

    def __init__(
        self,
        reason: str,
        *,
        host: str,
        resolved: str | None = None,
    ) -> None:
        self.reason = reason
        self.host = host
        self.resolved = resolved
        super().__init__(self.sentence(get_current_lang()))

    def sentence(self, lang: Language) -> str:
        """The refusal in *lang*, for a reader that stores or shows it in another."""
        return get_error_message(
            f'webhook_url_{self.reason}',
            lang,
            host=self.host,
            resolved=self.resolved or '',
        )


def _is_private_ip(raw: str) -> bool:
    """Return True if *raw* is an IP literal we must not aim the server at.

    The rule is "not globally routable" (IANA registries, via ``is_global``), not
    a list of ranges, which misses pools such as carrier NAT (100.64.0.0/10,
    Tailscale). IPv6-mapped IPv4 is unwrapped.
    """
    try:
        ip = ipaddress.ip_address(raw)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return not ip.is_global or any(ip in net for net in _ALWAYS_REFUSED)


def validate_webhook_url(url: str, allow_private: bool = False) -> str:
    """Validate *url* is safe for outbound webhook delivery.

    Returns the resolved IP, pinned against DNS rebinding (the hostname itself
    when ``allow_private`` and it does not resolve). ``allow_private`` permits
    private and loopback targets.

    Raises ``ValueError`` for a malformed URL, a disallowed scheme or a refused
    address.
    """
    try:
        parsed = urlparse(url)
    except ValueError as exc:
        logger.warning('Malformed webhook URL: %s', exc)
        raise ServiceRejectionError('webhook_url_malformed') from exc

    if parsed.scheme not in _ALLOWED_SCHEMES:
        raise ServiceRejectionError(
            'webhook_url_scheme', schemes='/'.join(_ALLOWED_SCHEMES)
        )

    hostname = parsed.hostname
    if not hostname:
        raise ServiceRejectionError('webhook_url_no_hostname')

    if allow_private:
        # Resolve to pin the IP, without failing on an unresolvable name.
        try:
            addrs = socket.getaddrinfo(
                hostname, parsed.port, socket.AF_UNSPEC, socket.SOCK_STREAM
            )
            return str(addrs[0][4][0]) if addrs else hostname
        except socket.gaierror:
            return hostname

    return pin_public_address(hostname, parsed.port)


def pin_public_address(hostname: str, port: int | None) -> str:
    """The address to connect to for *hostname*, refused unless it is public.

    Raises ``WebhookUrlRejectedError``. The caller connects to the answer and not
    to the name, which could resolve otherwise the second time.
    """
    if hostname.lower() in _LOOPBACK_HOSTNAMES:
        raise WebhookUrlRejectedError(
            'loopback',
            host=hostname,
        )

    if _is_private_ip(hostname):
        raise WebhookUrlRejectedError(
            'private',
            host=hostname,
        )

    # Resolve and pin the IP to prevent DNS rebinding
    try:
        addrs = socket.getaddrinfo(hostname, port, socket.AF_UNSPEC, socket.SOCK_STREAM)
    except socket.gaierror as exc:
        # Unresolved is refused: delivery resolves again
        # (``_webhook_delivery.py``), so NXDOMAIN now and a private address
        # then would be a rebinding window.
        raise WebhookUrlRejectedError(
            'unresolved',
            host=hostname,
        ) from exc

    if not addrs:
        raise WebhookUrlRejectedError(
            'unresolved',
            host=hostname,
        )

    pinned_ip = str(addrs[0][4][0])
    if _is_private_ip(pinned_ip):
        raise WebhookUrlRejectedError(
            'rebinding',
            host=hostname,
            resolved=pinned_ip,
        )
    return pinned_ip
