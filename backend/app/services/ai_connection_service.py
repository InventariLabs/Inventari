"""Model access for the AI Connections pool, behind
:mod:`app.core.public_api.ai_connections` (AGENTS.md §3).

Writes flush; the caller commits.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Final

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ServiceRejectionError
from app.core.llm._outbound import guard_llm_url
from app.core.llm.enums import LlmCapability
from app.core.llm.secrets import (
    encrypt_connection_secret,
    mask_connection_secret,
)
from app.core.logging import get_logger
from app.schemas.ai_connection import (
    AiConnectionSchema,
)

if TYPE_CHECKING:
    from app.core.llm.purpose_registry import AiPurposeSpec
    from app.models.ai_connection import AiConnection

logger = get_logger(__name__)


class _Unset:
    """A key the request did not send, as distinct from ``None``, which clears
    (AGENTS.md §2b)."""

    __slots__ = ()

    def __repr__(self) -> str:
        return 'UNSET'


UNSET: Final = _Unset()


class AiConnectionService:
    """All model access for the AI Connections pool."""

    # ----- read ---------------------------------------------------------------

    async def list_for_org(
        self, db: AsyncSession, org_id: uuid.UUID
    ) -> list[AiConnectionSchema]:
        from app.models.ai_connection import AiConnection

        result = await db.scalars(
            select(AiConnection)
            .where(AiConnection.organization_id == org_id)
            .order_by(AiConnection.created_at)
        )
        return [_to_schema(c) for c in result.all()]

    async def get_for_org(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        conn_id: uuid.UUID,
    ) -> AiConnectionSchema | None:
        conn = await self._get_raw(db, conn_id)
        if conn is None or conn.organization_id != org_id:
            return None
        return _to_schema(conn)

    async def get_raw_for_org(
        self, db: AsyncSession, org_id: uuid.UUID, conn_id: uuid.UUID
    ) -> AiConnection | None:
        """The ORM row scoped to *org_id*, or None when missing or another
        organization's; for the test endpoint, which needs the stored cipher."""
        conn = await self._get_raw(db, conn_id)
        if conn is None or conn.organization_id != org_id:
            return None
        return conn

    def build_transient(
        self,
        *,
        org_id: uuid.UUID,
        provider: str,
        api_key_plaintext: str,
        api_base_url: str,
        model_name: str,
    ) -> AiConnection:
        """An unsaved AiConnection for the pre-save test; never added to the session.

        It carries the organization because the refusal memory keys a draft by
        organization and route; without it drafts would share a key across
        organizations.
        """
        from app.models.ai_connection import AiConnection

        return AiConnection(
            organization_id=org_id,
            provider=provider,
            api_key_enc=encrypt_connection_secret(api_key_plaintext),
            api_base_url=api_base_url,
            model_name=model_name,
        )

    async def test_connection(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        *,
        connection_id: uuid.UUID | None = None,
        provider: str | None = None,
        api_key: str | None = None,
        api_base_url: str | None = None,
        model_name: str | None = None,
        capabilities: list[str] | None = None,
    ) -> dict[str, Any]:
        """Check a connection in two stages and say which one failed.

        ``list_models()`` proves credentials and reachability; then one real,
        billed request through the contract probe of a claimed capability is
        judged by the feature's own parser. A reader connection is tested by
        reading a page instead.

        ``connection_id`` tests a stored row (tenant-guarded), ``provider`` an
        unsaved draft; the router validates that one is given. Provider errors
        raise for the router to answer 400. The organization's AI limit is
        checked first, so an exhausted one raises ``LimitReachedError`` (429)
        before the provider is reached.
        """
        from app.services.ai_usage_service import enforce_ai_limit_async

        # Same counter and period as every other AI call.
        await enforce_ai_limit_async(db, org_id, 'connection_test')

        from app.core.llm.factory import get_client

        if connection_id is not None:
            conn = await self.get_raw_for_org(db, org_id, connection_id)
            if conn is None:
                return {'ok': False, 'models': [], 'error': 'not_found'}
            declared = [str(c) for c in (conn.capabilities or [])]
        else:
            assert provider is not None  # router narrows
            conn = self.build_transient(
                org_id=org_id,
                provider=provider,
                api_key_plaintext=api_key or '',
                api_base_url=api_base_url or '',
                model_name=model_name or '',
            )
            declared = [str(c) for c in (capabilities or [])]

        from app.core.llm.enums import protocol_for

        if protocol_for(str(conn.provider)) is None:
            # A reader credential is not an LLM endpoint. Its test reads one page
            # with the key, the call an import makes.
            return await self._probe_reader_connection(
                conn, persist=connection_id is not None
            )

        client = get_client(conn)
        # Stage one: an error means the credentials do not work.
        models = await client.list_models()

        contract = await self._probe_contract(db, org_id, client, declared)
        if not contract['checked']:
            verdict = 'unchecked'
        elif contract['ok']:
            verdict = 'ok'
        else:
            verdict = 'contract_failed'

        # The verdict is stored on the row: a failed vision check keeps the
        # connection from reading photographs. A draft has no row.
        if connection_id is not None and contract['checked']:
            self._record_capability_check(conn, contract)
        # ``ok`` means the provider answered; ``verdict`` is the richer answer.
        return {
            'ok': True,
            'verdict': verdict,
            'models': models,
            'contract': contract,
        }

    async def _probe_reader_connection(
        self, conn: AiConnection, *, persist: bool
    ) -> dict[str, Any]:
        """Test a reader connection by reading one page with its key.

        Without a key it is the free tier: nothing to test, and no request spent
        from a rate limit the installation shares. A refused key is a credentials
        failure and records no capability check.
        """
        import httpx

        from app.core.llm.secrets import decrypt_connection_secret

        if not conn.api_key_enc:
            return {
                'ok': True,
                'verdict': 'unchecked',
                'models': [],
                'contract': {
                    'checked': False,
                    'ok': False,
                    'purpose': 'recipes.url_fetch',
                    'reason': 'no_key_free_tier',
                    'schema_enforced': False,
                },
            }

        key = decrypt_connection_secret(conn.api_key_enc)
        try:
            async with httpx.AsyncClient(timeout=15.0) as http:
                response = await http.get(
                    'https://r.jina.ai/https://example.com',
                    headers={'Authorization': f'Bearer {key}'},
                )
        except httpx.HTTPError as exc:
            raise RuntimeError(
                f'the reader service could not be reached: {exc}'
            ) from exc

        if response.status_code != 200:
            raise RuntimeError(
                'the reader refused this key '
                f'(HTTP {response.status_code}) — re-enter it in the '
                'connection form'
            )
        contract = {
            'checked': True,
            'ok': bool(response.text.strip()),
            'purpose': 'recipes.url_fetch',
            'detail': f'{len(response.text)} characters read',
            'schema_enforced': False,
        }
        if persist:
            self._record_capability_check(conn, contract)
        return {
            'ok': True,
            'verdict': 'ok' if contract['ok'] else 'contract_failed',
            'models': [],
            'contract': contract,
        }

    @staticmethod
    def _record_capability_check(conn: AiConnection, contract: dict[str, Any]) -> None:
        """Store the probe's verdict on the connection, keyed by capability (the
        purpose used is kept in the entry)."""
        from app.core.llm.purpose_registry import get_purpose

        spec = get_purpose(str(contract.get('purpose') or ''))
        if spec is None:
            return
        checks = dict(conn.capability_checks or {})
        checks[spec.capability.value] = {
            'ok': bool(contract['ok']),
            'at': datetime.now(UTC).isoformat(),
            'purpose': spec.key,
        }
        conn.capability_checks = checks

    async def _probe_contract(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        client: object,
        declared_capabilities: list[str],
    ) -> dict[str, Any]:
        """Stage two: ask the model to do the job once and judge the answer.

        Billed like any other call, so the test cannot be looped for free.
        """
        from app.core.llm.json_retry import complete_json
        from app.services.ai_usage_service import log_llm_usage_async

        spec = _probe_for(declared_capabilities)
        if spec is None or spec.probe is None:
            return {
                'checked': False,
                'ok': False,
                'purpose': None,
                'reason': 'no_probe_for_capabilities',
                'schema_enforced': False,
            }

        request = spec.probe.build_request()
        # Without a schema the answer rides on the parser and one retry; the
        # caller reports that.
        schema_enforced = request.json_schema is not None
        attempts = 0
        last_answer = ''

        async def record(response: object) -> None:
            nonlocal attempts, last_answer
            attempts += 1
            last_answer = getattr(response, 'content', '')
            await log_llm_usage_async(
                db=db,
                user_id=None,
                organization_id=str(org_id),
                response=response,
                action_type='connection_test',
                client=client,
            )

        try:
            parsed, _response = await complete_json(
                client,  # type: ignore[arg-type]
                request,
                validate=spec.probe.validate,
                on_response=record,
            )
        except (ValueError, TypeError) as err:
            logger.info(
                'Connection test: %s answered outside the contract (%s)',
                spec.key,
                err,
            )
            return {
                'checked': True,
                'ok': False,
                'purpose': spec.key,
                'attempts': attempts,
                'schema_enforced': schema_enforced,
                'answer_preview': _preview(last_answer),
                'error': str(err),
            }

        result = {
            'checked': True,
            'ok': True,
            'purpose': spec.key,
            'attempts': attempts,
            'schema_enforced': schema_enforced,
        }
        # The reading is returned beside the verdict, which stays "well-formed":
        # a correct date in another spelling would fail an equality test.
        if spec.probe.read_back is not None:
            try:
                result['reading'] = spec.probe.read_back(parsed)
            except Exception:  # a report must never fail a pass
                logger.warning(
                    'Connection test: %s could not describe its reading',
                    spec.key,
                    exc_info=True,
                )
        return result

    # ----- write --------------------------------------------------------------

    async def create(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        *,
        name: str,
        provider: str,
        api_key: str | None,
        api_base_url: str,
        model_name: str,
        temperature: float | None,
        max_tokens: int | None,
        top_p: float | None,
        capabilities: list[LlmCapability],
    ) -> AiConnectionSchema:
        from app.models.ai_connection import AiConnection

        _guard_base_url(api_base_url)

        conn = AiConnection(
            organization_id=org_id,
            name=name,
            provider=provider,
            api_key_enc=(encrypt_connection_secret(api_key) if api_key else ''),
            api_base_url=api_base_url,
            model_name=model_name,
            temperature=temperature,
            max_tokens=max_tokens,
            top_p=top_p,
            capabilities=[c.value for c in capabilities],
        )
        db.add(conn)
        await db.flush()
        await db.refresh(conn)
        return _to_schema(conn)

    async def update(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        conn_id: uuid.UUID,
        *,
        new_api_key: str | None | _Unset,
        masked_marker: bool,
        name: str | None | _Unset = UNSET,
        api_base_url: str | None | _Unset = UNSET,
        model_name: str | None | _Unset = UNSET,
        temperature: float | None | _Unset = UNSET,
        max_tokens: int | None | _Unset = UNSET,
        top_p: float | None | _Unset = UNSET,
        capabilities: list[LlmCapability] | None | _Unset = UNSET,
    ) -> AiConnectionSchema | None:
        """PATCH semantics: a field the payload carried is written, one it did not
        is left alone (AGENTS.md §2b).

        A named null stores ``''`` in the NOT NULL ``api_base_url`` and
        ``model_name``; for ``name`` and the API key it is refused
        (``field_cannot_be_cleared``). ``masked_marker=True`` means the body
        carried ``MASKED_VALUE``: the stored cipher stays.
        """
        from app.services.crypto_service import MASKED_VALUE

        conn = await self._get_raw(db, conn_id)
        if conn is None or conn.organization_id != org_id:
            return None

        if not isinstance(name, _Unset):
            if name is None:
                raise ServiceRejectionError('field_cannot_be_cleared', fields='name')
            conn.name = name
        if not isinstance(new_api_key, _Unset):
            if new_api_key is None:
                raise ServiceRejectionError('field_cannot_be_cleared', fields='api_key')
            if not masked_marker and new_api_key != MASKED_VALUE:
                conn.api_key_enc = encrypt_connection_secret(new_api_key)
        if not isinstance(api_base_url, _Unset):
            base = api_base_url or ''
            _guard_base_url(base)
            _require_base_url_for_openai_compatible(conn.provider, base)
            conn.api_base_url = base
        if not isinstance(model_name, _Unset):
            conn.model_name = model_name or ''
        if not isinstance(temperature, _Unset):
            conn.temperature = temperature
        if not isinstance(max_tokens, _Unset):
            conn.max_tokens = max_tokens
        if not isinstance(top_p, _Unset):
            conn.top_p = top_p
        if not isinstance(capabilities, _Unset):
            conn.capabilities = [c.value for c in capabilities or []]

        await db.flush()
        await db.refresh(conn)
        return _to_schema(conn)

    async def delete(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        conn_id: uuid.UUID,
    ) -> bool:
        """Delete by id; False when missing or another organization's.

        No 'still bound' check: the Public API does that and raises
        :class:`ConnectionStillBoundError` (409).
        """
        conn = await self._get_raw(db, conn_id)
        if conn is None or conn.organization_id != org_id:
            return False
        await db.delete(conn)
        await db.flush()
        return True

    async def is_bound_to_any_purpose(
        self,
        db: AsyncSession,
        org_id: uuid.UUID,
        conn_id: uuid.UUID,
    ) -> bool:
        """Whether any registered purpose or module default points to *conn_id*;
        the delete guard."""
        from app.core.llm.purpose_registry import all_purposes
        from app.services._org_reads import get_by_id_async
        from app.services.crypto_service import decrypt_settings

        conn_id_str = str(conn_id)
        organization = await get_by_id_async(db, org_id)
        settings = decrypt_settings(organization.settings or {}) if organization else {}

        # Registered purpose keys
        registered_keys = {p.key for p in all_purposes()}

        ai_defaults = (settings.get('ai') or {}).get('defaults') or {}
        for spec_key, raw in ai_defaults.items():
            if spec_key not in registered_keys:
                continue
            if str(raw) == conn_id_str:
                return True

        modules = settings.get('modules') or {}
        for _module_name, module_settings in modules.items():
            if not isinstance(module_settings, dict):
                continue
            raw = module_settings.get('ai_default_connection_id')
            if raw and str(raw) == conn_id_str:
                return True

        return False

    # ----- internal seam ------------------------------------------------------

    async def _get_raw(
        self, db: AsyncSession, conn_id: uuid.UUID
    ) -> AiConnection | None:
        """``db.get``; a seam that unit tests patch."""
        from app.models.ai_connection import AiConnection

        return await db.get(AiConnection, conn_id)


# ----------------------------------------------------------------------
# Validation
# ----------------------------------------------------------------------


# How much of an off-contract answer is shown in the UI.
_ANSWER_PREVIEW = 400


def _preview(answer: str) -> str:
    stripped = answer.strip()
    if len(stripped) <= _ANSWER_PREVIEW:
        return stripped
    return stripped[:_ANSWER_PREVIEW] + '…'


def _probe_for(declared_capabilities: list[str]) -> AiPurposeSpec | None:
    """The most demanding purpose the claimed capabilities can serve: vision before
    text, since a weak model fails there first."""
    from app.core.llm.purpose_registry import all_purposes

    have = set(declared_capabilities)
    for capability in (LlmCapability.VISION, LlmCapability.TEXT):
        if capability.value not in have:
            continue
        for spec in all_purposes():
            if spec.capability is capability and spec.probe is not None:
                return spec
    return None


def _require_base_url_for_openai_compatible(provider: str, api_base_url: str) -> None:
    """The update-side twin of the create schema's rule, judged by the stored
    provider (not part of the payload)."""
    from app.core.exceptions import ServiceRejectionError
    from app.core.llm.enums import LlmProtocol, protocol_for

    if (
        protocol_for(provider) is LlmProtocol.OPENAI_COMPATIBLE
        and not api_base_url.strip()
    ):
        raise ServiceRejectionError('llm_base_url_required_for_http_provider')


def _guard_base_url(api_base_url: str | None) -> None:
    """Refuse to persist a base URL pointing at the internal network: a stored one
    would fire on every later use, background jobs included.

    Empty is legitimate (Anthropic and Google have fixed endpoints).
    """
    if not api_base_url:
        return
    guard_llm_url(api_base_url)


# ----------------------------------------------------------------------
# Adapter
# ----------------------------------------------------------------------


def _to_schema(conn: AiConnection) -> AiConnectionSchema:
    """The response schema, with the secret masked."""
    masked = mask_connection_secret(conn.api_key_enc)
    return AiConnectionSchema(
        id=conn.id,
        name=conn.name,
        provider=conn.provider,
        api_key=masked,
        api_base_url=conn.api_base_url,
        model_name=conn.model_name,
        temperature=conn.temperature,
        max_tokens=conn.max_tokens,
        top_p=conn.top_p,
        capabilities=[LlmCapability(c) for c in (conn.capabilities or [])],
        capability_checks=dict(conn.capability_checks or {}),
        created_at=conn.created_at,
        updated_at=conn.updated_at,
    )


__all__ = ['AiConnectionService']
