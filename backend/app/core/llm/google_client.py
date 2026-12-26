"""Google Gemini client on the native SDK (``google.genai``).

- A ``genai.Client`` is built per call from the connection's decrypted key.
- OpenRouter-style ``google/<model>`` names lose the prefix the SDK rejects.
- Images go as ``PIL.Image.Image`` objects, not base64 data URIs.
- ``disable_reasoning`` is a zero ``thinking_config`` budget. Flash honours it;
  Pro ignores it (its floor is 128), so ``max_tokens`` there still needs
  reasoning headroom.
- A completion waits ``request_timeout``, a model listing 30 s; left alone the
  SDK waits without end.
- The SDK gets ``httpx`` clients, sync and async, so an outage raises
  ``LlmTransportError``/``LlmTimeoutError`` (the documented 503) like the other
  clients: 3.x defaults to ``httpx2``, which the classifier does not read, and
  ``httpx`` is not among the SDK's dependencies.
- ``_GOOGLE_API_VERSION`` is named on every client.

The SDK is imported inside the call paths, so a deployment without
``google-genai`` can still load this module.
"""

from __future__ import annotations

import asyncio
import io
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING, Any

import httpx

from app.core.db_retry import mark_external_effect
from app.core.llm.base import LlmClient, LlmRequest, LlmResponse
from app.core.llm.diagnostics import log_answer
from app.core.llm.errors import (
    classify_provider_refusal,
    provider_refusal,
    transport_failure,
)
from app.core.llm.timeouts import request_timeout
from app.core.logging import get_logger

if TYPE_CHECKING:
    from app.models.ai_connection import AiConnection

logger = get_logger(__name__)

#: Same 30 s as the other clients' listings.
_LIST_MODELS_TIMEOUT_SECONDS = 30.0

#: The SDK defaults to ``v1``, but the ``-latest`` aliases and experimental
#: models in the seeded pricing table exist only on ``v1beta``. Moving to ``v1``
#: needs its own model-list measurement.
_GOOGLE_API_VERSION = 'v1beta'


def _http_options(
    seconds: float,
    *,
    sync_client: httpx.Client,
    async_client: httpx.AsyncClient,
) -> Any:
    """The SDK's ``http_options`` for a call that may take *seconds*.

    The SDK counts in milliseconds. Both HTTP clients are ours (module
    docstring). Returns ``Any`` because the SDK's ``HttpOptionsDict`` omits the
    two client keys ``HttpOptions`` accepts.
    """
    return {
        'timeout': int(seconds * 1000),
        'api_version': _GOOGLE_API_VERSION,
        'httpx_client': sync_client,
        'httpx_async_client': async_client,
    }


@asynccontextmanager
async def _sdk_client(
    api_key: str,
    seconds: float,
    transport: httpx.MockTransport | None,
) -> AsyncIterator[Any]:
    """One ``genai.Client`` over ``httpx``, closed when the call ends.

    The SDK does not close a client it did not create, so this does.
    """
    from google import genai

    sync_http = httpx.Client(transport=transport or httpx.HTTPTransport())
    async_http = httpx.AsyncClient(transport=transport or httpx.AsyncHTTPTransport())
    try:
        yield genai.Client(
            api_key=api_key,
            http_options=_http_options(
                seconds,
                sync_client=sync_http,
                async_client=async_http,
            ),
        )
    finally:
        sync_http.close()
        await async_http.aclose()


def _finish_reason_of(response: Any) -> str | None:
    """The first candidate's finish reason, as the provider's word.

    Read defensively: a response without candidates is one this must explain.
    """
    candidates = getattr(response, 'candidates', None) or []
    if not candidates:
        return None
    reason = getattr(candidates[0], 'finish_reason', None)
    if reason is None:
        return None
    return str(getattr(reason, 'name', reason))


class GoogleClient(LlmClient):
    """Google Gemini LLM client backed by the native SDK."""

    def __init__(
        self,
        connection: AiConnection,
        *,
        _transport: httpx.MockTransport | None = None,
    ) -> None:
        self._conn = connection
        self._transport = _transport

    @property
    def connection_name(self) -> str | None:
        return self._conn.name

    @property
    def model_name(self) -> str | None:
        return self._conn.model_name

    @property
    def connection_provider(self) -> str | None:
        return getattr(self._conn, 'provider', None)

    async def complete(self, request: LlmRequest) -> LlmResponse:
        # Billed once: a later deadlock must not repeat the call (db_retry).
        mark_external_effect('llm:complete')
        # Lazy import — see module docstring.
        from google.genai import types
        from PIL import Image as PILImage

        from app.core.llm.secrets import decrypt_connection_secret

        api_key = decrypt_connection_secret(self._conn.api_key_enc)
        if not api_key:
            raise RuntimeError(
                'Google connection has no api_key_enc set; cannot call SDK'
            )

        # The native SDK rejects the OpenRouter-style 'google/' prefix.
        clean_model = self._conn.model_name.replace('google/', '', 1)

        # The SDK infers roles from the order of the parts.
        parts: list[Any] = []
        images: list[Any] = []
        if request.system_prompt:
            parts.append(request.system_prompt)
        parts.append(request.prompt)
        try:
            if request.images:
                for image_bytes in request.images:
                    img = PILImage.open(io.BytesIO(image_bytes))
                    images.append(img)
                    parts.append(img)

            gen_config = self._build_gen_config(request, types)

            # A client per call, so a replaced key takes effect.
            async with _sdk_client(
                api_key,
                request_timeout(self.connection_provider),
                self._transport,
            ) as client:
                response = await self._generate_content(
                    client, clean_model, parts, gen_config
                )
        finally:
            # The SDK reads an image's bytes during the call: close it only
            # after, so a long-lived process does not hold decoded pictures.
            for img in images:
                img.close()

        usage_metadata = getattr(response, 'usage_metadata', None)
        usage: dict[str, int] = {}
        if usage_metadata is not None:
            pt = getattr(usage_metadata, 'prompt_token_count', None)
            ct = getattr(usage_metadata, 'candidates_token_count', None)
            tt = getattr(usage_metadata, 'total_token_count', None)
            if pt is not None:
                usage['prompt_tokens'] = pt
            if ct is not None:
                usage['completion_tokens'] = ct
            if tt is not None:
                usage['total_tokens'] = tt

        # The enum's name is the provider's word (``MAX_TOKENS``, ``SAFETY``).
        finish_reason = _finish_reason_of(response)
        content = getattr(response, 'text', '') or ''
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
            raw=response,
            finish_reason=finish_reason,
        )

    def _build_gen_config(self, request: LlmRequest, types: Any) -> dict[str, Any]:
        """Per-call values win over the connection row's;
        ``response_mime_type`` only when ``json_schema`` is set."""
        gen_config: dict[str, Any] = {}
        if request.temperature is not None:
            gen_config['temperature'] = request.temperature
        elif self._conn.temperature is not None:
            gen_config['temperature'] = self._conn.temperature

        if request.max_tokens is not None:
            gen_config['max_output_tokens'] = request.max_tokens
        elif self._conn.max_tokens is not None:
            gen_config['max_output_tokens'] = self._conn.max_tokens

        if self._conn.top_p is not None:
            gen_config['top_p'] = self._conn.top_p

        if request.json_schema:
            gen_config['response_mime_type'] = 'application/json'
            gen_config['response_schema'] = request.json_schema

        if request.disable_reasoning:
            # Zero budget: the token budget goes to content, not thoughts.
            gen_config['thinking_config'] = types.ThinkingConfig(thinking_budget=0)

        return gen_config

    async def _generate_content(
        self,
        client: Any,
        model_name: str,
        parts: list[Any],
        gen_config: dict[str, Any],
    ) -> Any:
        """Call the SDK, degrading ``response_schema`` on schema rejection.

        Gemini accepts only an OpenAPI subset of JSON Schema. The retry keeps
        ``response_mime_type`` and relies on the caller's parser and retry.
        """
        try:
            return await client.aio.models.generate_content(
                model=model_name,
                contents=parts,
                config=gen_config,
            )
        except (TypeError, ValueError) as exc:
            if 'response_schema' not in gen_config:
                raise
            logger.warning(
                'Gemini rejected response_schema (%s); retrying with '
                'response_mime_type only',
                exc,
            )
            gen_config.pop('response_schema', None)
            try:
                return await client.aio.models.generate_content(
                    model=model_name,
                    contents=parts,
                    config=gen_config,
                )
            except (
                Exception
            ) as retry_exc:  # a named failure is translated, else re-raised
                named = self._named_failure(retry_exc, 'Gemini API')
                if named is not None:
                    raise named from retry_exc
                raise
        except Exception as exc:  # a named failure is translated, else re-raised
            named = self._named_failure(exc, 'Gemini API')
            if named is not None:
                raise named from exc
            raise

    def _named_failure(self, exc: Exception, what: str) -> RuntimeError | None:
        """The failure the other clients raise for *exc*, or ``None``.

        Transport failures first: raised as the SDK leaves them they become a
        500 (or, as an ``OSError``, "unreadable photograph" in the vision
        route) instead of the 503 of an outage.
        """
        if isinstance(exc, httpx.TransportError):
            return transport_failure(
                exc, connection_name=self.connection_name, model_name=self.model_name
            )
        return self._refusal(exc, what)

    def _refusal(self, exc: Exception, what: str) -> RuntimeError | None:
        """Translate an SDK refusal with a classified HTTP code into the named
        failure; otherwise ``None``, so the caller re-raises the original.
        """
        code = getattr(exc, 'code', None)
        if isinstance(code, int) and classify_provider_refusal(code) is not None:
            return provider_refusal(
                code,
                str(exc),
                what=what,
                connection_name=self.connection_name,
                model_name=self.model_name,
            )
        return None

    async def list_models(self) -> list[str]:
        """Gemini model names, without the SDK's ``models/`` prefix."""
        mark_external_effect('llm:list-models')

        from app.core.llm.secrets import decrypt_connection_secret

        api_key = decrypt_connection_secret(self._conn.api_key_enc)
        if not api_key:
            raise RuntimeError('Google connection has no api_key_enc set')

        models: list[str] = []
        async with _sdk_client(
            api_key,
            _LIST_MODELS_TIMEOUT_SECONDS,
            self._transport,
        ) as client:
            # ``list()`` is synchronous: a thread keeps the event loop free.
            try:
                listed = await asyncio.to_thread(lambda: list(client.models.list()))
            except Exception as exc:  # a named failure is translated, else re-raised
                named = self._named_failure(exc, 'Gemini list_models')
                if named is not None:
                    raise named from exc
                raise
        for m in listed:
            name = getattr(m, 'name', '') or ''
            if name.startswith('models/'):
                name = name[len('models/') :]
            if name:
                models.append(name)
        return models
