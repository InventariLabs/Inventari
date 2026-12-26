"""Deprecated core_api surface with removal expiry.

The counterpart of ``_event_deprecations`` for core_api: the snapshot floor
(``inventari_min_version``) does not tell a module author that something they
use was removed.

Removed surface that no builder outside the repository used gets no window: a
window protects outside builders. ``tests/unit/test_core_api_deprecations.py``
keeps such names gone and names each replacement; the register itself may be
empty.

A unit test fails once an entry's ``removal_release`` is reached by the
backend version in ``pyproject.toml``, forcing removal or a new date. Another
fails on a ``.. deprecated::`` docstring under ``app/core/public_api`` with no
entry here.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

#: The removal release a fresh entry gets by default: two minor releases ahead,
#: the window CONTRACTS_STABILITY.md §2 promises. Each entry carries its own.
REMOVAL_RELEASE = '0.17.0'


@dataclass(frozen=True)
class CoreApiDeprecation:
    qualifier: str
    replacement: str
    reason: str
    removal_release: str = REMOVAL_RELEASE


DEPRECATED_CORE_API: dict[str, CoreApiDeprecation] = {}


def get_deprecation(qualifier: str) -> CoreApiDeprecation | None:
    return DEPRECATED_CORE_API.get(qualifier)


def deprecated_facade_chains() -> dict[str, CoreApiDeprecation]:
    """Deprecated methods keyed by their facade chain (``file_storage.save``).

    The attribute name comes from the live facade. Its import is deferred so
    tooling that reads the register does not load the whole surface.
    """
    from app.core.public_api import core_api

    chains: dict[str, CoreApiDeprecation] = {}
    for ns_name in vars(core_api):
        namespace = getattr(core_api, ns_name)
        class_name = type(namespace).__name__
        for qualifier, deprecation in DEPRECATED_CORE_API.items():
            qualified_class, _, method = qualifier.rpartition('.')
            if qualified_class == class_name:
                chains[f'{ns_name}.{method}'] = deprecation
    return chains


def _deprecation_message(chain: str, deprecation: CoreApiDeprecation) -> str:
    return (
        f'core_api.{chain} is deprecated (removal in release '
        f'{deprecation.removal_release}): {deprecation.reason}. '
        f'Use {deprecation.replacement} instead.'
    )


def install_runtime_warnings(core_api_instance: object) -> int:
    """Wrap every registered deprecated method so calling it warns.

    The wrapper is set on the instance: the snapshot gate
    (``core_api_snapshot.json``) reads class attributes and must not see it. An
    entry whose method is already gone is skipped. Returns the number of methods
    wrapped.
    """
    import warnings
    from functools import wraps

    wrapped = 0
    for ns_name in vars(core_api_instance):
        namespace = getattr(core_api_instance, ns_name)
        class_name = type(namespace).__name__
        for qualifier, deprecation in DEPRECATED_CORE_API.items():
            qualified_class, _, method = qualifier.rpartition('.')
            if qualified_class != class_name:
                continue
            original = getattr(namespace, method, None)
            if original is None:
                continue

            # Synchronous on purpose: it warns at the call site, not at the await,
            # and hands the coroutine back unchanged.
            @wraps(original)
            def wrapper(
                *args: Any,
                _original: Any = original,
                _chain: str = f'{ns_name}.{method}',
                _dep: CoreApiDeprecation = deprecation,
                **kwargs: Any,
            ) -> Any:
                warnings.warn(
                    _deprecation_message(_chain, _dep),
                    DeprecationWarning,
                    stacklevel=2,
                )
                return _original(*args, **kwargs)

            setattr(namespace, method, wrapper)
            wrapped += 1
    return wrapped
