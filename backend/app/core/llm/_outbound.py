"""SSRF guard for outbound LLM requests.

``AiConnection.api_base_url`` is user-supplied (Test connection accepts it
before saving), and response bodies are echoed in error messages: unchecked,
that allows port scanning and reading from the internal network. This uses
:mod:`app.core.ssrf_guard` with its own opt-out,
``LLM_ALLOW_PRIVATE_NETWORKS``, since a local Ollama is a legitimate setup.

DNS can answer differently between the check and httpx's own lookup, so
:func:`pin_llm_url` sends the request to the vetted address, carrying the
hostname in ``Host`` and TLS SNI.
"""

from __future__ import annotations

from dataclasses import dataclass
from ipaddress import ip_address
from typing import Any
from urllib.parse import urlparse

from app.core.exceptions import ServiceRejectionError
from app.core.llm.enums import LlmProtocol, protocol_for
from app.core.logging import get_logger
from app.core.ssrf_guard import (
    WebhookUrlRejectedError,
    validate_webhook_url,
)

logger = get_logger(__name__)

#: Where an Anthropic connection naming no address is sent.
_ANTHROPIC_BASE_URL = 'https://api.anthropic.com'


def route_base_url(connection: Any) -> str:
    """The address a client sends *connection*'s requests to.

    Trailing slash dropped; Anthropic without an address gets the public API.
    Clients build URLs from this and the refusal memory keys routes on it, so
    one route spelled two ways stays one.
    """
    base_url = getattr(connection, 'api_base_url', '') or ''
    provider = getattr(connection, 'provider', '') or ''
    if not base_url and protocol_for(provider) == LlmProtocol.ANTHROPIC:
        base_url = _ANTHROPIC_BASE_URL
    return base_url.rstrip('/')


def guard_llm_url(url: str) -> str:
    """Reject *url* when it targets a private/loopback address.

    Returns:
        The resolved IP address, or the hostname itself when private
        networks are allowed and the name does not resolve.

    Raises:
        ServiceRejectionError: If the URL is malformed, uses a disallowed
            scheme, or targets a private address while
            ``LLM_ALLOW_PRIVATE_NETWORKS`` is off. It carries a key, not a
            sentence; callers let it propagate and the global ValueError handler
            builds the 400 envelope.

    Every refusal of the shared validator is re-keyed here, because its own
    wording is about webhooks and points at the webhook opt-out flag.
    """
    from app.config import settings as app_settings

    allow_private = getattr(app_settings, 'LLM_ALLOW_PRIVATE_NETWORKS', False)
    try:
        return validate_webhook_url(url, allow_private=allow_private)
    except WebhookUrlRejectedError as exc:
        if exc.reason == 'unresolved':
            raise ServiceRejectionError(
                'llm_base_url_unresolved', host=exc.host
            ) from exc
        key = (
            'llm_base_url_loopback'
            if exc.reason == 'loopback'
            else 'llm_base_url_private'
        )
        raise ServiceRejectionError(key, host=exc.host) from exc
    except ValueError as exc:
        refused = exc.key if isinstance(exc, ServiceRejectionError) else None
        if refused == 'webhook_url_scheme':
            raise ServiceRejectionError('llm_base_url_scheme') from exc
        if refused == 'webhook_url_no_hostname':
            raise ServiceRejectionError('llm_base_url_no_hostname') from exc
        # Any other cause becomes one keyed refusal; the validator's sentence
        # goes to the log for the operator.
        logger.warning('AI connection base URL refused before any request: %s', exc)
        raise ServiceRejectionError('llm_base_url_refused') from exc


@dataclass(frozen=True)
class PinnedTarget:
    """Where to send the request, and which name it is really for.

    ``url`` points at the vetted IP, ``hostname`` is the configured name; one
    without the other breaks either the security or the request.
    """

    url: str
    hostname: str

    @property
    def extensions(self) -> dict[str, str]:
        """httpx extensions that keep TLS SNI on the original hostname."""
        return {'sni_hostname': self.hostname, 'target_hostname': self.hostname}

    def with_host_header(self, headers: dict[str, str]) -> dict[str, str]:
        """Return *headers* plus the ``Host`` the origin server expects."""
        merged = dict(headers)
        merged['Host'] = self.hostname
        return merged


def pin_llm_url(url: str) -> PinnedTarget:
    """Validate *url* and rewrite it to the address the guard resolved.

    Keeps the original URL when the guard returns a hostname: private networks
    allowed and the name does not resolve, so there is nothing to pin.
    """
    pinned = guard_llm_url(url)
    parsed = urlparse(url)
    hostname = parsed.hostname or ''

    try:
        literal = f'[{pinned}]' if ip_address(pinned).version == 6 else pinned
    except ValueError:
        return PinnedTarget(url=url, hostname=hostname)

    port_suffix = f':{parsed.port}' if parsed.port else ''
    target = f'{parsed.scheme}://{literal}{port_suffix}{parsed.path}'
    if parsed.query:
        target += f'?{parsed.query}'
    return PinnedTarget(url=target, hostname=hostname)
