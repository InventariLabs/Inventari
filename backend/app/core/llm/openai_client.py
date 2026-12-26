"""Client for every provider that is neither Anthropic nor Google
(``protocol_for`` in ``enums.py`` decides).

``response_format`` is sent to OpenRouter only; other endpoints, local ones
among them, reject it as unknown.

Raises ``RuntimeError`` on provider HTTP errors. Never silently falls back to
another model or to empty content.
"""

from __future__ import annotations

import base64
import re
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
from app.core.llm.enums import LlmProvider
from app.core.llm.errors import provider_refusal, transport_failure
from app.core.llm.timeouts import request_timeout
from app.core.logging import get_logger

logger = get_logger(__name__)

# The only providers ``response_format`` is sent to; others answer 400 to it.
_REQUIRES_JSON_FORMAT = {LlmProvider.OPENROUTER.value}

# Some reasoning models (MiniMax-M3, DeepSeek-R1, QwQ) put chain-of-thought in
# <think>…</think> inside ``content``; strip it so JSON parsers see the answer.
_THINK_BLOCK = re.compile(r'<think>.*?</think>', re.DOTALL)
_UNCLOSED_THINK = re.compile(r'<think>.*$', re.DOTALL)


def _strip_reasoning(content: Any) -> str:
    """Remove ``<think>…</think>`` wrappers from model ``content``.

    Non-string content (some providers send ``null``) gives ``''``, as does an
    answer cut off inside an unclosed ``<think>``.
    """
    if not isinstance(content, str):
        return ''
    cleaned = _THINK_BLOCK.sub('', content)
    cleaned = _UNCLOSED_THINK.sub('', cleaned)
    return cleaned.strip()


class OpenAiCompatibleClient:
    """OpenAI-compatible client for one :class:`AiConnection`.

    ``_transport`` lets tests inject :class:`httpx.MockTransport`.
    """

    def __init__(
        self,
        connection: Any,  # app.models.ai_connection.AiConnection — avoid hard import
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
    def connection_provider(self) -> str | None:
        # ``getattr``: the usage ledger must not fail the request it bills.
        return cast(str | None, getattr(self._conn, 'provider', None))

    @property
    def model_name(self) -> str | None:
        return cast(str | None, self._conn.model_name)

    async def complete(self, request: LlmRequest) -> LlmResponse:
        # Billed once: a later deadlock must not repeat the call (db_retry).
        mark_external_effect('llm:complete')
        payload = self._build_payload(request)
        # Drop keys this route already refused, before the first attempt.
        for refused_key in remembered_rejections(self._conn):
            payload.pop(refused_key, None)
        url = route_base_url(self._conn) + '/chat/completions'
        target = pin_llm_url(url)

        # Legacy plaintext keys pass through unchanged.
        from app.core.llm.secrets import decrypt_connection_secret

        api_key = decrypt_connection_secret(self._conn.api_key_enc)
        headers = target.with_host_header(
            {
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {api_key}' if api_key else '',
            }
        )

        transport: httpx.AsyncBaseTransport | None = self._transport
        if transport is None:
            transport = httpx.AsyncHTTPTransport()

        # `httpx` transport failures inherit from nothing a router catches, so
        # an unreachable endpoint would be a bare 500 (see `LlmTransportError`).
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

                # A provider may answer 400 to an optional key it does not know:
                # drop the key it named and ask again.
                rejected = rejected_optional_key(response, payload)
                if rejected is not None:
                    remember_rejected_key(self._conn, rejected)
                    logger.warning(
                        'Provider %s rejected %r; retrying without it and '
                        'skipping it for the next hour',
                        self._conn.provider,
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
                what='OpenAI-compatible provider',
                connection_name=self.connection_name,
                model_name=self.model_name,
            )

        data = response.json()
        choice = (data.get('choices') or [{}])[0]
        raw_content = choice.get('message', {}).get('content', '')
        content = _strip_reasoning(raw_content)
        usage = data.get('usage', {}) or {}
        finish_reason = choice.get('finish_reason') or None
        log_answer(
            logger,
            content=content,
            raw_content=raw_content,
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

    def _build_payload(self, request: LlmRequest) -> dict[str, Any]:
        """Compose the chat/completions request body.

        ``model`` always comes from the connection row. Per-call
        ``temperature``/``max_tokens`` win over the row's; ``top_p`` is the
        row's. ``response_format`` only for providers that honour it.
        """
        messages: list[dict[str, Any]] = []
        if request.system_prompt:
            messages.append({'role': 'system', 'content': request.system_prompt})

        if request.images:
            # Multimodal: content is a list of parts.
            parts: list[dict[str, Any]] = [{'type': 'text', 'text': request.prompt}]
            for image_bytes in request.images:
                b64 = base64.b64encode(image_bytes).decode()
                # Always labelled PNG, without sniffing; callers pass PNG/JPEG.
                mime = 'image/png'
                parts.append(
                    {
                        'type': 'image_url',
                        'image_url': {
                            'url': f'data:{mime};base64,{b64}',
                        },
                    }
                )
            messages.append({'role': 'user', 'content': parts})
        else:
            messages.append({'role': 'user', 'content': request.prompt})

        payload: dict[str, Any] = {
            'model': self._conn.model_name,
            'messages': messages,
        }

        if request.temperature is not None:
            payload['temperature'] = request.temperature
        elif self._conn.temperature is not None:
            payload['temperature'] = self._conn.temperature

        if request.max_tokens is not None:
            payload['max_tokens'] = request.max_tokens
        elif self._conn.max_tokens is not None:
            payload['max_tokens'] = self._conn.max_tokens

        if self._conn.top_p is not None:
            payload['top_p'] = self._conn.top_p

        if request.json_schema and self._conn.provider in _REQUIRES_JSON_FORMAT:
            payload['response_format'] = {
                'type': 'json_schema',
                'json_schema': {
                    'name': 'extract',
                    'strict': True,
                    'schema': request.json_schema,
                },
            }

        if request.disable_reasoning:
            # No universal off-switch: OpenRouter honours ``reasoning``,
            # MiniMax/Anthropic-style endpoints ``thinking``; others ignore it
            # or never reason.
            if self._conn.provider == LlmProvider.OPENROUTER.value:
                payload['reasoning'] = {'enabled': False}
            else:
                payload['thinking'] = {'type': 'disabled'}

        return payload

    async def list_models(self) -> list[str]:
        """GET /models, for the Test-connection endpoint.

        Accepts ``{data: [{id}]}`` and the ``{models: [{id|name}]}`` some local
        servers (LM Studio, llama.cpp) return.
        """
        mark_external_effect('llm:list-models')
        url = route_base_url(self._conn) + '/models'
        target = pin_llm_url(url)

        from app.core.llm.secrets import decrypt_connection_secret

        api_key = decrypt_connection_secret(self._conn.api_key_enc)
        headers: dict[str, str] = {}
        if api_key:
            headers['Authorization'] = f'Bearer {api_key}'
        headers = target.with_host_header(headers)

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
                what='OpenAI-compatible list_models',
                connection_name=self.connection_name,
                model_name=self.model_name,
            )
        data = response.json()
        items = data.get('data') or data.get('models') or []
        return [
            m.get('id') or m.get('name') or ''
            for m in items
            if m.get('id') or m.get('name')
        ]
