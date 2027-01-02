"""Per-module service configuration resolved from the organization's settings.

Provider credentials live in the AI Connections registry, the Jina Reader key
included, so each can be seen, rotated and tested in one place.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.i18n.service import get_current_lang, get_error_message


async def resolve_jina_api_key_async(
    db: AsyncSession, organization_id: UUID | None
) -> str | None:
    """The reader key bound to ``recipes.url_fetch``, or ``None``.

    ``None`` means the reader's free tier: no connection is bound, or the bound
    one has no key. There is deliberately no env-var fallback.

    :raises PermissionError: the stored key cannot be decrypted (the encryption
        key or salt has rotated). Not swallowed: the import would go through
        the free tier and the operator would never learn the key is unreadable.
        The import endpoints turn it into a 403 with ``@map_service_errors``.
    """
    from app.core.llm.secrets import decrypt_connection_secret
    from app.core.public_api import core_api

    if organization_id is None:
        return None
    conn: Any = await core_api.llm.connection_for_purpose_async(
        db, organization_id, 'recipes.url_fetch'
    )
    if conn is None or not conn.api_key_enc:
        return None
    try:
        return decrypt_connection_secret(conn.api_key_enc) or None
    except RuntimeError as exc:
        raise PermissionError(
            get_error_message('reader_key_unreadable', get_current_lang())
        ) from exc
