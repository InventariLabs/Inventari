"""Every seeded record-history row names the document it opens.

The seed renumbers its documents by date after some have already posted stock
and written their number into the record's history. The number on the history
row and the document it links to by id have to agree, or a visitor follows
``OUT/…/001`` to a document now numbered ``OUT/…/002``.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy.orm import Session

from app.models.item_history import ItemHistory
from app.modules.warehouse.models import Document
from tests.integration._demo_world import ids, seeded_organization

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def test_item_history_names_the_current_number_of_its_document(
    demo_world, db_session: Session
) -> None:
    payload = demo_world('org-120', seeded_organization(items=120))
    org_id: uuid.UUID = ids(payload)[0]
    rows = (
        db_session.query(ItemHistory, Document)
        .join(Document, Document.id == ItemHistory.source_document_id)
        .filter(ItemHistory.organization_id == org_id)
        .all()
    )
    assert rows
    named = [
        (history, document)
        for history, document in rows
        if (history.changes or {}).get('document_number') is not None
    ]
    assert named
    mismatches = [
        (history.changes['document_number'], document.number)
        for history, document in named
        if history.changes['document_number'] != document.number
    ]
    assert mismatches == []
