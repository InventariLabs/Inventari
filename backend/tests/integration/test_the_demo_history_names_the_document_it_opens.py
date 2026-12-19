"""Every seeded record-history row and journal entry names the document it opens.

The seed numbers its documents by the day they were written before any of them
is executed, so the number a posting writes into the record's history and the
organization journal is the one the document keeps. The history row, the
journal entry and the document a link opens must all say the same number.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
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


def test_journal_entries_name_the_current_number_of_their_document(
    demo_world, db_session: Session
) -> None:
    payload = demo_world('org-120', seeded_organization(items=120))
    org_id: uuid.UUID = ids(payload)[0]
    documents = {
        document.id: document
        for document in db_session.query(Document)
        .filter(Document.organization_id == org_id)
        .all()
    }
    entries = (
        db_session.query(AuditLog).filter(AuditLog.organization_id == org_id).all()
    )

    titled = [
        (entry, documents[entry.target_id])
        for entry in entries
        if entry.target_type == 'document'
        and entry.target_id in documents
        and (entry.snapshot or {}).get('number') is not None
    ]
    assert titled
    assert [
        (entry.snapshot['number'], document.number)
        for entry, document in titled
        if entry.snapshot['number'] != document.number
    ] == []

    coded = [
        (entry.snapshot['code'], documents[entry.target_id])
        for entry in entries
        if entry.target_type == 'document'
        and entry.target_id in documents
        and (entry.snapshot or {}).get('code')
    ]
    assert coded
    assert [
        (code, document.number)
        for code, document in coded
        if not code.startswith(f'{document.number}-')
    ] == []

    linked = [
        (entry, documents[uuid.UUID(entry.meta_data['source_document_id'])])
        for entry in entries
        if (entry.meta_data or {}).get('document_number')
        and (entry.meta_data or {}).get('source_document_id')
        and uuid.UUID(entry.meta_data['source_document_id']) in documents
    ]
    assert linked
    assert [
        (entry.meta_data['document_number'], document.number)
        for entry, document in linked
        if entry.meta_data['document_number'] != document.number
    ] == []

    created: list[tuple[str, str]] = []
    for entry in entries:
        if entry.action != 'CREATE' or entry.target_type != 'item':
            continue
        number = (entry.meta_data or {}).get('document_number')
        if not number:
            continue
        history = (
            db_session.query(ItemHistory)
            .filter(
                ItemHistory.item_id == entry.target_id,
                ItemHistory.action == 'CREATED',
                ItemHistory.source_document_id.is_not(None),
            )
            .first()
        )
        if history is None or history.source_document_id not in documents:
            continue
        created.append((number, documents[history.source_document_id].number))
    assert created
    assert [(named, actual) for named, actual in created if named != actual] == []
