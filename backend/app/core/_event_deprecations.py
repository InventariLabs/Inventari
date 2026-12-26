"""Deprecated event aliases with removal expiry.

Administrators subscribe through ``webhook_endpoints.event_types``, so an
alias gets a dated window only when a database outside disposable dev/demo
data can hold a subscription to it; otherwise it needs no window or
migration. ``warn_if_deprecated`` logs a registered one once per process.

A unit test fails once an entry's ``removal_release`` is reached by the
backend version in ``pyproject.toml``, forcing removal or a new date.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.core.logging import get_logger

logger = get_logger(__name__)

#: The removal release a fresh entry gets by default: two minor releases ahead,
#: the window CONTRACTS_STABILITY.md §2 promises. Each entry carries its own.
REMOVAL_RELEASE = '0.17.0'


@dataclass(frozen=True)
class EventDeprecation:
    event: str
    replacement: str
    reason: str
    removal_release: str = REMOVAL_RELEASE


DEPRECATED_EVENTS: dict[str, EventDeprecation] = {}

_warned_once: set[str] = set()


def get_deprecation(event_name: str) -> EventDeprecation | None:
    return DEPRECATED_EVENTS.get(event_name)


def warn_if_deprecated(event_name: str) -> None:
    """Log a one-per-process warning when a deprecated event is emitted."""
    deprecation = DEPRECATED_EVENTS.get(event_name)
    if deprecation is None or event_name in _warned_once:
        return
    _warned_once.add(event_name)
    logger.warning(
        '[EventBus] deprecated event %r emitted — use %s instead (%s); '
        'alias removed in release %s',
        deprecation.event,
        deprecation.replacement,
        deprecation.reason,
        deprecation.removal_release,
    )
