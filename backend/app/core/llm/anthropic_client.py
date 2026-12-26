"""Native Anthropic Messages API client.

It differs from the OpenAI shape: ``x-api-key`` auth, ``max_tokens`` required
(4096 when unset), ``system`` as a top-level param and base64 ``image`` blocks.
"""

from __future__ import annotations

import base64
import json
from typing import Any, cast

import httpx

from app.core.db_retry import mark_external_effect
from app.core.llm._optional_payload import (
    rejected_optional_key,
    remember_rejected_key,
    remembered_rejections,
)
from app.core.llm._outbound import pin_llm_url, route_base_url
from app.core.llm.base import LlmRequest, LlmResponse
from app.core.llm.diagnostics import log_answer
from app.core.llm.errors import provider_refusal, transport_failure
from app.core.llm.timeouts import request_timeout
from app.core.logging import get_logger

logger = get_logger(__name__)

# Anthropic rejects a request without max_tokens.
_DEFAULT_MAX_TOKENS = 4096
_ANTHROPIC_API_VERSION = '2023-06-01'


class AnthropicClient:
    """Anthropic native Messages API adapter."""

    def __init__(
        self,
        connection: Any,  # app.models.ai_connection.AiConnection
        *,
        _transport: httpx.MockTransport | None = None,
    ) -> None:
        self._conn = connection
        self._transport = _transport

    @property
    def connection_name(self) -> str | None:
        # ``getattr``: a log line must not be able to fail the request. A
        # transient connection built from env vars has no name.
        return cast(str | None, getattr(self._conn, 'name', None))

    @property
    def model_name(self) -> str | None:
        return cast(str | None, self._conn.model_name)

    @property
    def connection_provider(self) -> str | None:
        return cast(str | None, getattr(self._conn, 'provider', None))

    async def complete(self, request: LlmRequest) -> LlmResponse:
        # Billed once: a later deadlock must not repeat the call (db_retry).
        mark_external_effect('llm:complete')
        payload = self._build_payload(request)
        # Drop keys this route already refused, before the first attempt.
        for refused_key in remembered_rejections(self._conn):
            payload.pop(refused_key, None)
        base_url = route_base_url(self._conn)
        url = base_url + '/v1/messages'
        target = pin_llm_url(url)

        from app.core.llm.secrets import decrypt_connection_secret

        api_key = decrypt_connection_secret(self._conn.api_key_enc)

        headers = target.with_host_header(
            {
                'Content-Type': 'application/json',
                'x-api-key': api_key or '',
                'anthropic-version': _ANTHROPIC_API_VERSION,
            }
        )

        transport: httpx.AsyncBaseTransport | None = self._transport
        if transport is None:
            transport = httpx.AsyncHTTPTransport()

        # `httpx` transport failures are types no router catches
        # (see `LlmTransportError`).
        try:
            async with httpx.AsyncClient(
                transport=transport,
                timeout=request_timeout(self.connection_provider),
            ) as client:
                response = await client.post(
                    target.url,
                    json=payload,
                    headers=headers,
                    extensions=target.extensions,
                )

                # A model without extended thinking refuses the switch instead
                # of ignoring it: drop it and ask again.
                rejected = rejected_optional_key(response, payload)
                if rejected is not None:
                    remember_rejected_key(self._conn, rejected)
                    logger.warning(
                        'Anthropic rejected %r; retrying without it and '
                        'skipping it for the next hour',
                        rejected,
                    )
                    payload = {
                        key: value for key, value in payload.items() if key != rejected
                    }
                    response = await client.post(
                        target.url,
                        json=payload,
                        headers=headers,
                        extensions=target.extensions,
                    )
        except httpx.HTTPError as exc:
            raise transport_failure(
                exc,
                connection_name=self.connection_name,
                model_name=self.model_name,
            ) from exc

        if response.status_code >= 400:
            raise provider_refusal(
                response.status_code,
                response.text,
                what='Anthropic API',
                connection_name=self.connection_name,
                model_name=self.model_name,
            )

        data = response.json()
        content_blocks = data.get('content', [])
        # Structured output arrives as a forced ``tool_use`` block: serialise its
        # input, so ``content`` looks like the other clients'.
        tool_use_block = next(
            (block for block in content_blocks if block.get('type') == 'tool_use'),
            None,
        )
        if tool_use_block is not None:
            content = json.dumps(tool_use_block.get('input', {}))
        else:
            content = ''.join(
                block.get('text', '')
                for block in content_blocks
                if block.get('type') == 'text'
            )
        usage_raw = data.get('usage', {}) or {}
        # Normalise to the OpenAI-style keys the rest of the codebase uses.
        usage: dict[str, int] = {}
        if 'input_tokens' in usage_raw:
            usage['prompt_tokens'] = usage_raw['input_tokens']
        if 'output_tokens' in usage_raw:
            usage['completion_tokens'] = usage_raw['output_tokens']
        if 'input_tokens' in usage_raw and 'output_tokens' in usage_raw:
            usage['total_tokens'] = (
                usage_raw['input_tokens'] + usage_raw['output_tokens']
            )
        finish_reason = data.get('stop_reason') or None
        log_answer(
            logger,
            content=content,
            raw_content=content,
            finish_reason=finish_reason,
            usage=usage,
            connection_name=self.connection_name,
            model_name=self.model_name,
        )
        return LlmResponse(
            content=content,
            usage=usage,
            raw=data,
            finish_reason=finish_reason,
        )

    async def list_models(self) -> list[str]:
        """GET /v1/models, for the Test-connection endpoint."""
        mark_external_effect('llm:list-models')
        base_url = route_base_url(self._conn)
        url = base_url + '/v1/models'
        target = pin_llm_url(url)

        from app.core.llm.secrets import decrypt_connection_secret

        api_key = decrypt_connection_secret(self._conn.api_key_enc)

        headers = target.with_host_header(
            {
                'x-api-key': api_key or '',
                'anthropic-version': _ANTHROPIC_API_VERSION,
            }
        )

        transport: httpx.AsyncBaseTransport | None = self._transport
        if transport is None:
            transport = httpx.AsyncHTTPTransport()

        try:
            async with httpx.AsyncClient(transport=transport, timeout=30.0) as client:
                response = await client.get(
                    target.url, headers=headers, extensions=target.extensions
                )
        except httpx.HTTPError as exc:
            raise transport_failure(
                exc,
                connection_name=self.connection_name,
                model_name=self.model_name,
            ) from exc

        if response.status_code >= 400:
            raise provider_refusal(
                response.status_code,
                response.text,
                what='Anthropic list_models',
                connection_name=self.connection_name,
                model_name=self.model_name,
            )
        data = response.json()
        return [m.get('id', '') for m in data.get('data', []) if m.get('id')]

    def _build_payload(self, request: LlmRequest) -> dict[str, Any]:
        """Compose the Messages API request body."""
        payload: dict[str, Any] = {
            'model': self._conn.model_name,
            'max_tokens': _DEFAULT_MAX_TOKENS,
            'messages': [self._build_user_message(request)],
        }

        if request.system_prompt:
            payload['system'] = request.system_prompt

        # Per-call overrides win over connection defaults.
        if request.max_tokens is not None:
            payload['max_tokens'] = request.max_tokens
        elif self._conn.max_tokens is not None:
            payload['max_tokens'] = self._conn.max_tokens

        if request.temperature is not None:
            payload['temperature'] = request.temperature
        elif self._conn.temperature is not None:
            payload['temperature'] = self._conn.temperature

        if self._conn.top_p is not None:
            payload['top_p'] = self._conn.top_p

        if request.disable_reasoning:
            payload['thinking'] = {'type': 'disabled'}

        if request.json_schema:
            payload['tools'] = [
                {
                    'name': 'structured_response',
                    'description': 'Return the structured answer',
                    'input_schema': request.json_schema,
                }
            ]
            payload['tool_choice'] = {
                'type': 'tool',
                'name': 'structured_response',
            }

        return payload

    def _build_user_message(self, request: LlmRequest) -> dict[str, Any]:
        """A plain string, or content blocks when there are images."""
        if not request.images:
            return {'role': 'user', 'content': request.prompt}

        blocks: list[dict[str, Any]] = [{'type': 'text', 'text': request.prompt}]
        for image_bytes in request.images:
            b64 = base64.b64encode(image_bytes).decode()
            blocks.append(
                {
                    'type': 'image',
                    'source': {
                        'type': 'base64',
                        'media_type': 'image/png',  # callers pass PNG/JPEG already
                        'data': b64,
                    },
                }
            )
        return {'role': 'user', 'content': blocks}
