"""Removal-strategy ('FIFO' or 'FEFO') resolution.

Order: the caller's ``override`` ('' or None is none), then
``template.removal_strategy``, then 'FIFO'. There is no category or location
fallback yet.
"""

from __future__ import annotations

from typing import Protocol, cast

from app.core.exceptions import ContractViolationError

SUPPORTED_STRATEGIES: tuple[str, ...] = ('FIFO', 'FEFO')
DEFAULT_STRATEGY = 'FIFO'


class _TemplateLike(Protocol):
    removal_strategy: str | None


def resolve_removal_strategy(
    template: _TemplateLike | None,
    override: str | None = None,
) -> str:
    """Pick FIFO/FEFO for a (template, override) pair.

    Raises ``ContractViolationError`` (a caller's mistake, never shown to a
    reader) for a value outside :data:`SUPPORTED_STRATEGIES`.
    """
    candidate = override if override else _read_template_strategy(template)
    if candidate not in SUPPORTED_STRATEGIES:
        raise ContractViolationError(
            f'Unknown removal strategy: {candidate!r}. '
            f'Supported: {", ".join(SUPPORTED_STRATEGIES)}'
        )
    return candidate


def _read_template_strategy(template: _TemplateLike | None) -> str:
    if template is None:
        return DEFAULT_STRATEGY
    value = getattr(template, 'removal_strategy', None)
    if not value:  # None or empty string
        return DEFAULT_STRATEGY
    return cast(str, value)
