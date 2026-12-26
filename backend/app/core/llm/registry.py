"""Resolve a purpose key to a working LLM client: the entry point for feature
code.

``get_client_for_purpose`` returns ``None`` when nothing usable is bound, so the
caller reports a clear UI error.

The binding lives in organization settings, not on the ``AiConnection`` row,
and each purpose binds on its own. Core hardcodes no feature: the feature module
declares the purpose, and ``spec.owner_module`` locates the legacy binding.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import llm_env_capabilities, settings
from app.core.llm.base import LlmClient
from app.core.llm.factory import get_client as factory_get_client
from app.core.llm.purpose_registry import get_purpose
from app.core.logging import get_logger

logger = get_logger(__name__)


async def get_connection_for_purpose(
    db: AsyncSession,
    org_id: UUID,
    purpose_key: str,
) -> Any | None:
    """The bound connection **row**, for a consumer that reads a credential
    instead of completing a request (``url_fetch``).

    Uses the same choice and verdict as ``get_client_for_purpose``. The env
    fallback does not apply: it carries an LLM key, not a reader key.
    """
    spec = get_purpose(purpose_key)
    if spec is None:
        return None

    settings_dict = await _get_org_settings_decrypted(db, org_id)
    bound = binding_from_settings(settings_dict, purpose_key, spec.owner_module)
    if bound is None:
        return None

    return await connection_serves_async(db, org_id, bound, purpose_key)


async def get_client_for_purpose(
    db: AsyncSession,
    org_id: UUID,
    purpose_key: str,
) -> LlmClient | None:
    """Return the :class:`LlmClient` bound to *purpose_key* for *org_id*.

    Returns ``None`` when:
      - the purpose is not registered
      - no binding in settings and no env-var fallback
      - the bound row does not exist or belongs to another org
      - the connection lacks the purpose's required capability
      - its recorded test for the capability failed

    The caller surfaces a clear UI error, never a silent default model. The
    purposes list answers from the same choice, verdict and env rule.
    """
    spec = get_purpose(purpose_key)
    if spec is None:
        return None

    settings_dict = await _get_org_settings_decrypted(db, org_id)
    bound = binding_from_settings(settings_dict, purpose_key, spec.owner_module)
    if bound is None:
        # Nothing named in settings at all: the legacy env-var fallback
        # Env fallback only when settings name nothing: a binding the verdict
        # refuses is the org's decision and does not fall back.
        return _legacy_env_fallback(spec)

    conn = await connection_serves_async(db, org_id, bound, purpose_key)
    if conn is None:
        return None
    return factory_get_client(conn)


def binding_from_settings(
    settings_dict: dict[str, Any] | None,
    purpose_key: str,
    owner_module: str,
) -> UUID | None:
    """The connection UUID the organization's settings name for *purpose_key*,
    or ``None``.

    The org's choice, deliberately apart from
    :func:`connection_serves_async`'s verdict: the binding select renders it and
    the deletion guard protects it, so a refused choice must not vanish.

    ``settings.ai.defaults[<key>]``, one slot per purpose, falling back to the
    legacy ``settings.modules.<owner_module>.ai_default_connection_id``. The
    first write through the bindings endpoint carries the legacy slot across
    (:meth:`app.core.public_api.ai_connections.CoreAIConnectionsAPI.set_binding_async`),
    so a later detach cannot be answered by it.
    """
    if not settings_dict:
        return None

    # Core-owned slot.
    ai_defaults = (settings_dict.get('ai') or {}).get('defaults') or {}
    raw = ai_defaults.get(purpose_key)
    if not raw:
        # Legacy module-owned slot.
        modules = settings_dict.get('modules') or {}
        raw = (modules.get(owner_module) or {}).get('ai_default_connection_id')
    if not raw:
        return None

    try:
        return UUID(str(raw))
    except (TypeError, ValueError):
        return None


async def connection_serves_async(
    db: AsyncSession,
    org_id: UUID,
    conn_id: UUID,
    purpose_key: str,
) -> Any | None:
    """The verdict on a named connection: the row if this purpose can run on it,
    else ``None``.

    The row must belong to the organization, carry the purpose's capability and
    have no failed test for it. A never-tested connection passes: refusing those
    would switch AI off for everyone who has not pressed Test.
    """
    spec = get_purpose(purpose_key)
    if spec is None:
        return None

    conn = await _get_connection(db, conn_id)
    if conn is None or conn.organization_id != org_id:
        # Cross-tenant or stale: refuse silently, so UUIDs of other orgs cannot
        # be enumerated.
        return None

    if spec.capability.value not in (conn.capabilities or []):
        return None

    # A failed test for this capability outweighs the checkbox.
    check = (conn.capability_checks or {}).get(spec.capability.value)
    if isinstance(check, dict) and check.get('ok') is False:
        logger.info(
            'Connection %s is not offered for %s: its %s test failed',
            conn.id,
            purpose_key,
            spec.capability.value,
        )
        return None

    return conn


def env_fallback_serves(purpose_key: str) -> bool:
    """Would the env-var fallback hand out a client for this purpose?

    The rule :func:`get_client_for_purpose` applies when no binding is named,
    so the purposes list says ``usable`` for the same organizations.
    """
    spec = get_purpose(purpose_key)
    return (
        spec is not None
        and bool(settings.LLM_API_KEY)
        and spec.capability.value in _env_capabilities()
    )


async def _get_connection(
    db: AsyncSession,
    conn_id: UUID,
) -> Any:
    """Seam the unit tests patch instead of ``db.get``."""
    return await db.get(_ai_connection_model(), conn_id)


async def _get_org_settings_decrypted(
    db: AsyncSession,
    org_id: UUID,
) -> dict[str, Any] | None:
    """The organization's settings, already decrypted by the public API."""
    from app.core.public_api import core_api

    return await core_api.organizations.get_settings_async(db, org_id)


def _env_capabilities() -> frozenset[str]:
    return llm_env_capabilities(settings.LLM_PROVIDER, settings.LLM_CAPABILITIES)


def _legacy_env_fallback(spec: Any) -> LlmClient | None:
    """A transient client built from ``LLM_PROVIDER`` and ``LLM_API_KEY``.

    Returns ``None``, never raises, when the key is unset (installs without AI
    must not break other features) or ``LLM_CAPABILITIES`` lacks the purpose's
    capability.
    """
    api_key = settings.LLM_API_KEY
    if not api_key:
        return None

    capabilities = _env_capabilities()
    if spec.capability.value not in capabilities:
        logger.warning(
            'The environment model is not declared for %s, which %s needs: '
            'add it to LLM_CAPABILITIES if the model can do it',
            spec.capability.value,
            spec.key,
        )
        return None

    # Lazy: loads the SQLAlchemy model only when this path runs.
    from app.models.ai_connection import AiConnection

    transient = AiConnection(
        provider=settings.LLM_PROVIDER,
        api_key_enc=api_key,
        api_base_url=settings.LLM_API_BASE_URL or '',
        model_name=settings.LLM_MODEL or '',
        capabilities=sorted(capabilities),
    )
    return factory_get_client(transient)


def _ai_connection_model() -> Any:
    """Late import: keeps this module importable without SQLAlchemy metadata
    (circular import during test collection)."""
    from app.models.ai_connection import AiConnection

    return AiConnection
