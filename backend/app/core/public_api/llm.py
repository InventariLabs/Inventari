"""Module-safe access to the LLM client registry.

Modules must NOT import ``app.core.llm.*`` directly; the request types and JSON helpers
they need are re-exported here. Read a model's answer with ``extract_json``, not
``json.loads``: it copes with a fenced or truncated response.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.llm.base import LlmClient, LlmRequest, LlmResponse
from app.core.llm.diagnostics import TRUNCATED_REASONS
from app.core.llm.enums import LlmCapability
from app.core.llm.errors import (
    LlmContractError,
    LlmEmptyAnswerError,
    LlmProviderRefusalError,
    LlmPurposeUnboundError,
    LlmTimeoutError,
    LlmTransportError,
    classify_provider_refusal,
)
from app.core.llm.json_parsing import (
    extract_json,
    extract_json_object,
    repair_json_strings,
    strip_markdown_fence,
)
from app.core.llm.json_retry import complete_json, default_retry_prompt
from app.core.llm.purpose_registry import AiContractProbe
from app.core.llm.structured_extraction import (
    build_shape_prompt,
    describe_validation_error,
    parse_into,
    read_json,
    unwrap_object,
)
from app.core.public_api._access import reads, writes

__all__ = [
    'TRUNCATED_REASONS',
    'AiContractProbe',
    'CoreLlmAPI',
    'LlmCapability',
    'LlmContractError',
    'LlmClient',
    'LlmEmptyAnswerError',
    'LlmProviderRefusalError',
    'LlmPurposeUnboundError',
    'LlmTimeoutError',
    'LlmTransportError',
    'classify_provider_refusal',
    'LlmRequest',
    'LlmResponse',
    'build_shape_prompt',
    'complete_json',
    'default_retry_prompt',
    'describe_validation_error',
    'extract_json',
    'extract_json_object',
    'parse_into',
    'read_json',
    'repair_json_strings',
    'strip_markdown_fence',
    'unwrap_object',
]


class CoreLlmAPI:
    """Public Core API for LLM purposes and client resolution."""

    @reads
    def register_purpose(
        self,
        key: str,
        capability: LlmCapability,
        label_key: str,
        description_key: str,
        owner_module: str,
        probe: AiContractProbe | None = None,
    ) -> None:
        """Register an AI purpose (idempotent; conflict raises ValueError).

        ``key`` is by convention ``<module>.<purpose>`` (e.g. ``recipes.text_parse``);
        its binding lives in ``settings.ai.defaults[<key>]``. ``owner_module`` is the
        module the settings screen shows it under, and the one whose legacy slot
        (``settings.modules.<owner_module>.ai_default_connection_id``) is read as a
        fallback.

        Pass a ``probe`` to let the connection test check that a model can serve this
        purpose; without one the test reports only that the credentials work.
        """
        from app.core.llm.purpose_registry import AiPurposeSpec, register_ai_purpose

        register_ai_purpose(
            AiPurposeSpec(
                key=key,
                capability=capability,
                label_key=label_key,
                description_key=description_key,
                owner_module=owner_module,
                probe=probe,
            )
        )

    @reads
    async def get_client_for_purpose_async(
        self, db: AsyncSession, organization_id: UUID, purpose_key: str
    ) -> LlmClient | None:
        """Resolve the LLM client bound to *purpose_key* for the organization.

        Tenant guard and capability check included. ``None`` when no connection serves
        the purpose; the caller decides the fallback.
        """
        from app.core.llm.registry import get_client_for_purpose

        return await get_client_for_purpose(db, organization_id, purpose_key)

    @reads
    async def connection_for_purpose_async(
        self, db: AsyncSession, organization_id: UUID, purpose_key: str
    ) -> Any | None:
        """Resolve the bound connection **row** for *purpose_key*.

        For a purpose whose consumer reads a credential instead of completing a request:
        the row carries the encrypted key. ``None`` when nothing serves; the caller
        decides the fallback.
        """
        from app.core.llm.registry import get_connection_for_purpose

        return await get_connection_for_purpose(db, organization_id, purpose_key)

    @writes
    async def extract_from_images_async[T: BaseModel](
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        purpose_key: str,
        schema: type[T],
        instructions: str,
        images: Sequence[bytes],
        action_type: str,
        user_id: UUID | str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 8000,
        disable_reasoning: bool = True,
    ) -> T:
        """Read *schema* out of *images*, and account for what it cost.

        The Core half of image recognition: quota, connection, prompt shape, one retry
        when the answer does not fit, one usage row per attempt. The domain half — what
        to look for on the picture — is the caller's, and arrives entirely as
        *instructions* and *schema*.

        Args:
            purpose_key: The registered AI purpose whose bound connection
                serves this call (e.g. ``vision.extract``).
            schema: The shape asked for. Field descriptions travel into the
                prompt, so that is where the domain vocabulary belongs.
            instructions: What the picture is and what matters on it.
            action_type: The quota bucket this call is billed to.
            disable_reasoning: Ask the provider to skip the chain of thought,
                which can spend the whole budget before the answer (see
                *max_tokens* below). Turn it off for a reading that needs
                judgement rather than transcription.

        Raises:
            LlmPurposeUnboundError: nothing is bound to *purpose_key*.
            LlmEmptyAnswerError: the model answered with nothing, once.
            LlmContractError: the model answered, unusably, twice.
            LlmTransportError: the provider was never reached, or —
                as ``LlmTimeoutError`` — did not answer in the time it is
                allowed.
        """
        from app.core.public_api import core_api

        await _check_ai_quota(db, organization_id, action_type)

        client = await self.get_client_for_purpose_async(
            db, organization_id, purpose_key
        )
        if client is None:
            raise LlmPurposeUnboundError(purpose_key)

        request = LlmRequest(
            prompt=f'{instructions}\n\n{build_shape_prompt(schema)}',
            images=list(images),
            json_schema=schema.model_json_schema(),
            # Low temperature: faithful reading of what is printed.
            temperature=temperature,
            # Sized for images and a schema several modules contribute to. A budget too
            # small for a reasoning model is spent before the answer begins — its chain
            # of thought is billed as completion — and what arrives is the empty string.
            max_tokens=max_tokens,
            disable_reasoning=disable_reasoning,
        )

        async def log(response: LlmResponse) -> None:
            await core_api.ai_usage.log_llm_usage_async(
                db=db,
                user_id=user_id,
                organization_id=organization_id,
                response=response,
                action_type=action_type,
                client=client,
            )

        try:
            result, _ = await complete_json(
                client,
                request,
                validate=lambda content: parse_into(schema, content),
                on_response=log,
            )
        except LlmContractError as exc:
            # Name the connection and model that answered, so a router can say which AI
            # connection to look at in Settings. The client may carry no names (the
            # env-var fallback).
            if exc.connection_name is None and client.connection_name:
                exc.connection_name = client.connection_name
            if exc.model_name is None and client.model_name:
                exc.model_name = client.model_name
            raise
        return result


async def _check_ai_quota(
    db: AsyncSession, organization_id: UUID, action_type: str
) -> None:
    """Best-effort quota gate: over limit blocks, a counter outage does not."""
    from app.core.public_api import core_api

    await core_api.ai_usage.enforce_limit_async(db, organization_id, action_type)
