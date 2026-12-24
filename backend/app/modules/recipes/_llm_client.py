"""The single entry point for the recipes module's LLM text calls.

Adds the monthly budget gate and the usage logging, both best-effort, so a call site
only writes its prompt and parses the response.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.core.public_api import core_api
from app.core.public_api.llm import (
    TRUNCATED_REASONS,
    LlmPurposeUnboundError,
    LlmRequest,
)

from ._types import UsageContext

logger = get_logger(__name__)


_RECIPES_PURPOSE = 'recipes.text_parse'


def build_text_request(
    prompt: str, *, json_schema: dict[str, object] | None = None
) -> LlmRequest:
    """The request every recipes text call sends, prompt aside.

    The connection test's probe (:mod:`._probe`) builds its request here too, so it
    tests the call the import makes.
    """
    # Set per call, because the connection form does not offer these fields and the
    # provider's default temperature of 1.0 lets the model alter ingredient names and
    # quantities. Recipe text is ambiguous ("szklanka" is 200 or 250 ml), hence a
    # little above vision. A recipe of 30+ ingredients takes 3-4k tokens of JSON.
    # Reasoning tokens count towards completion_tokens, so a reasoning model could
    # spend all of max_tokens on them and return empty content.
    return LlmRequest(
        prompt=prompt,
        temperature=0.4,
        max_tokens=8000,
        disable_reasoning=True,
        json_schema=json_schema,
    )


async def call_llm_async(
    db: AsyncSession,
    org_id: UUID,
    prompt: str,
    usage_ctx: UsageContext | None = None,
    *,
    action_type: str = 'recipe_import',
    json_schema: dict[str, object] | None = None,
) -> str:
    """Send *prompt* to the organization's ``recipes.text_parse`` client.

    Returns the raw text; stripping JSON or markdown fences is the caller's job. A
    provider that cannot honour ``json_schema`` degrades to the prompt alone.

    Raises:
        HTTPException: 429 when the organization has spent its monthly AI budget. An
        outage of the counter does not block the call.
        LlmPurposeUnboundError: no client is bound for the purpose; routers answer
        "set it up in Settings".
        RuntimeError: the provider returned an error.
    """
    await core_api.ai_usage.enforce_limit_async(db, org_id, action_type)

    client = await core_api.llm.get_client_for_purpose_async(
        db, org_id, _RECIPES_PURPOSE
    )
    if client is None:
        # Typed, with the purpose key as data, so the answer can say "configure it"
        # without echoing the raw key back at the reader.
        raise LlmPurposeUnboundError(_RECIPES_PURPOSE)

    request = build_text_request(prompt, json_schema=json_schema)
    response = await client.complete(request)

    # The client logs what went wrong with the answer (``app.core.llm.diagnostics``);
    # only this module knows what happens next.
    if not response.content.strip() or response.finish_reason in TRUNCATED_REASONS:
        logger.warning(
            'Recipe parsing falls back to the basic parser: the model answered with %s',
            'nothing' if not response.content.strip() else 'a truncated answer',
        )

    await core_api.ai_usage.log_llm_usage_async(
        db=db,
        user_id=usage_ctx.get('user_id') if usage_ctx else None,
        organization_id=org_id,
        response=response,
        action_type=action_type,
        client=client,
    )
    return response.content
