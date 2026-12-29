"""The one picture of a widget, which its public page shows.

``make new-module`` leaves this file out, with ``router_public.py``.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction
from app.core.module_sdk import (
    UploadMessages,
    UploadPolicy,
    cover_leaf,
    get_current_lang,
    get_error_message,
)
from app.core.public_api import core_api

from .models import Widget
from .service import _JOURNAL_TARGET

PICTURE_POLICY = UploadPolicy(
    max_bytes=5 * 1024 * 1024,
    content_types=frozenset({'image/jpeg', 'image/png', 'image/webp'}),
)


def _refusals() -> UploadMessages:
    lang = get_current_lang()
    return UploadMessages(
        type_not_allowed=get_error_message(
            'file_type_not_allowed_list', lang, allowed='jpg, png, webp'
        ),
        too_large=get_error_message('file_too_large_limit', lang, limit='5 MB'),
        signature_mismatch=get_error_message('file_signature_mismatch', lang),
    )


async def save_picture(
    db: AsyncSession,
    organization_id: UUID,
    widget: Widget,
    content: bytes,
    content_type: str,
    *,
    user_id: UUID,
) -> None:
    """Keep *content* as the widget's picture; the policy refuses anything else."""
    accepted = PICTURE_POLICY.check(
        content, declared_type=content_type, messages=_refusals()
    )
    # The row keeps the storage key. The old file stays: deleting it before the
    # commit could leave the row naming nothing.
    widget.picture = await core_api.file_storage.save_for_org_async(
        organization_id,
        'example_widgets',
        f'{widget.id}/{cover_leaf(content, accepted.extension)}',
        content,
        accepted.stored_type,
    )
    await db.flush()
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=_JOURNAL_TARGET,
        target_id=widget.id,
        snapshot={'name': widget.name, 'act': 'picture'},
    )
