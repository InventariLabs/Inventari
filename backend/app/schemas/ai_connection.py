"""Wire shapes of the AI connections API (``/api/v1/ai-connections``).

``api_key`` is plaintext on create. On update ``MASKED_VALUE`` ("****") keeps the stored
key, so a form can send back a field nobody changed. On read it is always masked, or
empty when unset: the plaintext never leaves the backend.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationInfo,
    field_validator,
)

from app.core.exceptions import ServiceRejectionError
from app.core.llm.enums import LlmCapability, LlmProtocol, LlmProvider, protocol_for
from app.services.crypto_service import MASKED_VALUE


class AiConnectionCreate(BaseModel):
    """Request body for ``POST /ai-connections``."""

    model_config = ConfigDict(extra='forbid')

    name: str = Field(min_length=1, max_length=255)
    provider: LlmProvider
    api_key: str | None = None
    api_base_url: str = ''
    model_name: str = ''

    @field_validator('api_base_url', 'model_name', mode='before')
    @classmethod
    def _empty_means_unset(cls, value: object) -> object:
        """Read a form's null (a blank input) as "left empty".

        A strict ``str`` would answer with a raw 422 that names no field.
        """
        return '' if value is None else value

    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    capabilities: list[LlmCapability] = Field(default_factory=list)

    @field_validator('api_base_url')
    @classmethod
    def _base_url_required_where_the_client_builds_the_url(
        cls, value: str, info: ValidationInfo
    ) -> str:
        """Refuse a blank URL where the client builds its request URL from it.

        An OpenAI-compatible client would look ready and fail its first call with a
        transport error that never names the cause. Providers reached through an SDK
        (anthropic, google) have fixed endpoints and may leave it blank.

        A field validator, so the 422's ``loc`` names ``api_base_url`` and the form
        shows the refusal under that input. A bogus ``provider`` fails its own check and
        is absent from ``info.data``. ``ServiceRejectionError`` translates eagerly, so
        the sentence survives pydantic's wrapper, which the 422 handler strips.
        """
        provider = info.data.get('provider')
        if provider is None:
            return value
        provider_value = getattr(provider, 'value', provider)
        if (
            protocol_for(provider_value) is LlmProtocol.OPENAI_COMPATIBLE
            and not value.strip()
        ):
            raise ServiceRejectionError('llm_base_url_required_for_http_provider')
        return value


class AiConnectionUpdate(BaseModel):
    """Request body for ``PUT /ai-connections/{id}``: a field left out is unchanged.

    ``MASKED_VALUE`` as ``api_key`` also means "do not change".
    """

    model_config = ConfigDict(extra='forbid')

    name: str | None = Field(default=None, min_length=1, max_length=255)
    api_key: str | None = None
    api_base_url: str | None = None
    model_name: str | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    capabilities: list[LlmCapability] | None = None


class CapabilityCheck(BaseModel):
    """What happened the last time this capability was actually asked for."""

    ok: bool
    at: datetime | None = None
    purpose: str | None = None


class AiConnectionSchema(BaseModel):
    """An AI connection as read.

    ``api_key`` is ``MASKED_VALUE``, or empty when unset: ``mask_connection_secret``
    runs before the row reaches this model.
    """

    id: UUID
    name: str
    provider: LlmProvider
    api_key: str  # MASKED_VALUE or \"\"
    api_base_url: str
    model_name: str
    temperature: float | None
    max_tokens: int | None
    top_p: float | None
    capabilities: list[LlmCapability]
    #: What the connection test found, per capability. One missing here was never
    #: tested, which the screens tell apart from one that was tested and failed.
    capability_checks: dict[str, CapabilityCheck] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime


class AiPurposeSchema(BaseModel):
    """A purpose AI serves, and the connection chosen for it.

    ``bound_connection_id`` is the raw choice from settings; ``usable`` is the verdict
    of the rules the client builder applies. ``server_default`` says whether the
    server's default model would serve the purpose with nothing chosen.
    """

    key: str
    capability: LlmCapability
    label_key: str
    description_key: str
    owner_module: str
    bound_connection_id: UUID | None = None
    usable: bool = False
    server_default: bool = False


class SetBindingRequest(BaseModel):
    """Request body for ``PUT /ai-connections/bindings``.

    A null ``connection_id`` clears the binding.
    """

    purpose_key: str = Field(min_length=1)
    connection_id: UUID | None = None


class TestConnectionRequest(BaseModel):
    """Request body for ``POST /ai-connections/test``.

    Either ``connection_id`` (an existing connection, tested with its stored key) or the
    inline fields (a draft, with ``api_key`` in plaintext); the router checks that one
    of the two is present.
    """

    model_config = ConfigDict(extra='forbid')

    connection_id: UUID | None = None
    provider: LlmProvider | None = None
    api_key: str | None = None
    api_base_url: str | None = None
    model_name: str | None = None
    capabilities: list[LlmCapability] = Field(default_factory=list)
    """What the draft claims it can do — decides which contract probe runs.

    Ignored when ``connection_id`` is given; the stored row is authoritative.
    """


__all__ = [
    'AiConnectionCreate',
    'AiConnectionUpdate',
    'AiConnectionSchema',
    'AiPurposeSchema',
    'SetBindingRequest',
    'TestConnectionRequest',
    'MASKED_VALUE',  # re-exported for convenience in router tests
]
