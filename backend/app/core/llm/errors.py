"""Failure types of the Core LLM layer.

They keep apart a provider that was never reached, one that refused the request
and one that answered something unusable: the reader's next step differs, and a
bare ``RuntimeError`` or parser error would surface as an unexplained HTTP 500.
"""

from __future__ import annotations

__all__ = [
    'LlmContractError',
    'LlmEmptyAnswerError',
    'LlmProviderRefusalError',
    'LlmPurposeUnboundError',
    'LlmTimeoutError',
    'LlmTransportError',
    'classify_provider_refusal',
    'provider_refusal',
    'transport_failure',
]


class LlmContractError(ValueError):
    """The provider answered, but not in the shape the caller asked for.

    A ``ValueError``, so call sites that already degrade on it (the recipe
    parsers' regex fallback, translation keeping the original) still do.

    The message quotes the model and is for the log only: routers re-say the
    failure with their own catalogue key, and an escaped one gets the generic
    sentence (``reader_facing = False``).

    ``connection_name`` / ``model_name`` are filled in by the Core facade, may
    stay ``None`` and must never carry secrets (no ``api_key_enc``, no
    ``api_base_url``).
    """

    reader_facing = False

    def __init__(
        self,
        *args: object,
        connection_name: str | None = None,
        model_name: str | None = None,
    ) -> None:
        super().__init__(*args)
        self.connection_name = connection_name
        self.model_name = model_name


class LlmEmptyAnswerError(LlmContractError):
    """The provider answered with nothing in it.

    A type of its own so the retry loop does not ask again: there is no mistake
    to hand back. The usual cause is reasoning that used up ``max_tokens``, which
    ``finish_reason`` tells apart from a model that declined.

    A :class:`LlmContractError`, so routers already handling that keep working;
    one naming the silence checks for this type first.
    """

    def __init__(
        self,
        *args: object,
        connection_name: str | None = None,
        model_name: str | None = None,
        finish_reason: str | None = None,
    ) -> None:
        super().__init__(*args, connection_name=connection_name, model_name=model_name)
        self.finish_reason = finish_reason


class LlmTransportError(RuntimeError):
    """The provider was never reached: connection refused, timeout, bad cert.

    A ``RuntimeError``, so call sites that degrade on it keep degrading. Routers
    that want the distinction catch this first; :mod:`app.main` maps it to 503.
    """

    def __init__(
        self,
        *args: object,
        connection_name: str | None = None,
        model_name: str | None = None,
    ) -> None:
        super().__init__(*args)
        self.connection_name = connection_name
        self.model_name = model_name


class LlmTimeoutError(LlmTransportError):
    """The provider was reached and did not answer in time.

    A subclass, so transport handling still applies; only the message differs,
    so nobody is sent to check an address that was fine
    (see ``app.core.llm.timeouts``).
    """


class LlmProviderRefusalError(RuntimeError):
    """The provider refused the request itself: key, budget or model name.

    Each is a settings change, so it must not arrive as "an internal error".
    Only codes :func:`classify_provider_refusal` names get this type;
    ``status_code`` travels as data, so no one matches on message text.

    A ``RuntimeError``, so call sites that degrade on it keep degrading.
    """

    def __init__(
        self,
        *args: object,
        status_code: int,
        connection_name: str | None = None,
        model_name: str | None = None,
    ) -> None:
        super().__init__(*args)
        self.status_code = status_code
        self.connection_name = connection_name
        self.model_name = model_name


def classify_provider_refusal(status_code: int) -> str | None:
    """The i18n key for a refusal answered by name, or ``None``.

    401: key rejected. 402 and 429: budget or rate limit (the reader's move is
    the same). 404: unknown model name. Anything else has no action for the
    administrator and stays an internal error.
    """
    if status_code == 401:
        return 'llm_provider_key_rejected'
    if status_code in (402, 429):
        return 'llm_provider_limit'
    if status_code == 404:
        return 'llm_provider_model_unknown'
    return None


def provider_refusal(
    status_code: int,
    body: str,
    *,
    what: str,
    connection_name: str | None = None,
    model_name: str | None = None,
) -> RuntimeError:
    """The error for a provider's ``>= 400`` answer:
    :class:`LlmProviderRefusalError` for classified codes, else ``RuntimeError``.
    """
    message = f'{what} returned {status_code}: {body[:500]}'
    if classify_provider_refusal(status_code) is None:
        return RuntimeError(message)
    return LlmProviderRefusalError(
        message,
        status_code=status_code,
        connection_name=connection_name,
        model_name=model_name,
    )


def transport_failure(
    exc: Exception,
    *,
    connection_name: str | None = None,
    model_name: str | None = None,
) -> LlmTransportError:
    """The transport error for an ``httpx`` failure.

    The message names the exception class: ``ConnectTimeout``, ``ConnectError``
    and a certificate failure need different fixes.
    """
    import httpx

    if isinstance(exc, httpx.TimeoutException) and not isinstance(
        exc, httpx.ConnectTimeout
    ):
        return LlmTimeoutError(
            f'The model did not answer within the time allowed '
            f'({type(exc).__name__}): {exc}',
            connection_name=connection_name,
            model_name=model_name,
        )
    return LlmTransportError(
        f'Could not reach the model provider ({type(exc).__name__}): {exc}',
        connection_name=connection_name,
        model_name=model_name,
    )


class LlmPurposeUnboundError(RuntimeError):
    """No AI connection is bound to the purpose the caller asked for.

    A configuration gap, named so a router can answer "set this up in Settings".
    """

    def __init__(self, purpose_key: str) -> None:
        super().__init__(
            f'No AI connection is bound to the "{purpose_key}" purpose for '
            'this organization. Configure one in Settings → AI Connections.'
        )
        self.purpose_key = purpose_key
