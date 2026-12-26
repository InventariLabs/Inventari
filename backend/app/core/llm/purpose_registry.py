"""Registry of the named AI purposes modules register at import time.

A process-local dict, not a table: a purpose is a feature contract, not user
data. A conflicting registration of a key raises instead of overwriting.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from app.core.llm.base import LlmRequest
from app.core.llm.enums import LlmCapability

__all__ = [
    'AiContractProbe',
    'AiPurposeSpec',
    'register_ai_purpose',
    'get_purpose',
    'all_purposes',
]


@dataclass(frozen=True)
class AiContractProbe:
    """A self-test for one purpose: a real call, judged the way production is.

    Listing models proves only the credentials, not that the model can answer in
    the agreed shape. The probe therefore reuses the module's own request and
    parser; a simplified stand-in would test something else than what fails.
    """

    build_request: Callable[[], LlmRequest]
    """Build the same kind of request the feature sends in production."""

    validate: Callable[[str], object]
    """The feature's own parser. Raises when the answer is unusable."""

    read_back: Callable[[object], dict[str, Any]] | None = None
    """What the answer says, against what the probe knows to be true.

    ``validate`` answers "is this the agreed shape". That is a different
    question from "did the model read the picture", and a probe that draws
    its own reference material knows the second answer too — it wrote the
    values it is looking at. Without this, a model returning a well-formed
    ``{"name": "Milk"}`` for a carton labelled OAT DRINK passes exactly like
    one that read it, and the difference surfaces on the user's first
    product instead of in Settings.

    Core does not know what any purpose's reference material says, so the
    comparison belongs to the purpose. It returns a plain dict for the test
    payload to carry; the shape is the purpose's own. Optional: a purpose
    with nothing to compare against simply leaves it out.
    """


@dataclass(frozen=True)
class AiPurposeSpec:
    """Description of a single AI purpose.

    Attributes:
        key: globally unique ``"<owner_module>.<feature>"`` (e.g.
            ``"vision.extract"``).
        capability: the :class:`LlmCapability` a connection must declare to be
            bound to this purpose.
        label_key: i18n key for the UI label, e.g. ``"<module>:ai.purposeLabel"``.
        description_key: i18n key for the help text.
        owner_module: the purpose is offered when this module is enabled; keep it
            equal to the module's ``metadata.name`` (the data migration relies on
            it, the registry does not check). Bindings live per key in
            ``Organization.settings.ai.defaults[<key>]``, falling back to the
            legacy module-scoped ``ai_default_connection_id``.
        probe: optional check that a model can serve this purpose.
    """

    key: str
    capability: LlmCapability
    label_key: str
    description_key: str
    owner_module: str
    probe: AiContractProbe | None = None


_PURPOSES: dict[str, AiPurposeSpec] = {}


def register_ai_purpose(spec: AiPurposeSpec) -> None:
    """Register *spec* under ``spec.key``.

    Re-registering an equal spec is a no-op (modules get re-imported under
    pytest). A different spec under the same key raises ``RuntimeError`` naming
    both owners.
    """
    existing = _PURPOSES.get(spec.key)
    if existing is not None:
        # Equal spec: keep the first registration.
        if existing == spec:
            return
        raise RuntimeError(
            f'AI purpose {spec.key!r} already registered by '
            f'{existing.owner_module!r}; cannot also be registered by '
            f'{spec.owner_module!r}.'
        )
    _PURPOSES[spec.key] = spec


def get_purpose(key: str) -> AiPurposeSpec | None:
    """Return the spec registered under *key*, or None."""
    return _PURPOSES.get(key)


def all_purposes() -> list[AiPurposeSpec]:
    """Return a copy of all registered purposes."""

    return list(_PURPOSES.values())
