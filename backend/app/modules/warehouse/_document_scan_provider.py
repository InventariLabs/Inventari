"""Scan provider for the document numbers printed (Code128 and QR) on warehouse
documents.

``can_handle`` is always True: ``DocumentProfile.numbering_format`` is configurable and
can produce codes that look like product barcodes. Only the ``(organization_id,
number)`` lookup decides; a miss returns None and the code goes on to the next provider.
"""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LabelScanDTO, UserContextDTO
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.core.scan_registry import ScanProvider

from .models import Document, DocumentStatus
from .pre_post_checks import works_as_confirmed_async

logger = get_logger(__name__)

# A CONFIRMED document of these types is floor work, with the printout in hand, so its
# scan opens the receiving/picking session, not a preview.
_EXECUTABLE_TYPES = frozenset({'IN', 'INTERNAL_IN', 'OUT', 'INT', 'INTERNAL_OUT'})


class DocumentScanProvider(ScanProvider):
    """Resolves document numbers (printed on the PDF) to their documents."""

    async def can_handle(self, code: str) -> bool:
        return True

    async def handle(
        self, code: str, user: UserContextDTO, db: AsyncSession
    ) -> LabelScanDTO | None:
        if not user.organization_id:
            return None

        # Registered at startup for every organization: with the module off the code
        # must fall through (None), not break the chain.
        module_enabled = await core_api.organizations.is_module_enabled_async(
            db, user.organization_id, 'warehouse'
        )
        if not module_enabled:
            return None

        # A number typed by hand arrives in any case. A code with no letters (most
        # product barcodes) keeps the indexed lookup.
        matches = Document.number == code
        if code.lower() != code.upper():
            matches = func.lower(Document.number) == code.lower()
        document = (
            await db.scalars(
                select(Document)
                .where(Document.organization_id == user.organization_id, matches)
                .order_by((Document.number == code).desc())
                .limit(1)
            )
        ).first()
        if not document:
            return None

        # DRAFT continues into the edit form, a CONFIRMED floor document into execution,
        # anything else opens as a preview. A document parked for a module since
        # switched off is worked as CONFIRMED.
        if document.status == DocumentStatus.DRAFT.value:
            mode = 'continue'
        elif document.type in _EXECUTABLE_TYPES and await works_as_confirmed_async(
            db, user.organization_id, document
        ):
            mode = 'execute'
        else:
            mode = 'preview'
        return LabelScanDTO(
            status='document',
            label_code=document.number,
            message_key='scan:result.document',
            message_params={'number': document.number},
            action='open_document',
            document={
                'id': str(document.id),
                'number': document.number,
                'status': document.status,
                'type': document.type,
            },
            document_mode=mode,
        )
