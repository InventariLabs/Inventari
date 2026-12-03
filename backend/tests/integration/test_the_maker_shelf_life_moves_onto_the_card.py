"""The maker revision that moves each shelf life onto its product card.

A made product's shelf life was the maker module's own row per organization
and product; it is now the card's sealed days. The revision copies each row
onto its card: an organization's own card takes its row, a shared catalogue
card takes the number only when every organization named the same one, and a
card that already carries a number keeps it. These tests run the revision's
``upgrade`` against a scratch ``maker_shelf_lives`` (a temporary table that
shadows the real one for the session) beside real cards.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import ModuleType
from uuid import UUID, uuid4

import pytest
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.module_migrations import module_migrations_dir
from app.models.organization import Organization
from app.models.product_template import ProductTemplate

pytestmark = pytest.mark.integration


@pytest.fixture(scope='module')
def revision() -> ModuleType:
    path = (
        module_migrations_dir('maker') / 'versions' / '026_shelf_life_onto_the_card.py'
    )
    spec = importlib.util.spec_from_file_location('maker_026', Path(path))
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _card(db: Session, org: Organization | None, days: int | None = None) -> UUID:
    card = ProductTemplate(
        organization_id=org.id if org else None,
        name=f'Card {uuid4().hex[:6]}',
        shelf_life_days=days,
    )
    db.add(card)
    db.flush()
    return card.id


def test_each_row_lands_on_its_card_and_a_shared_card_only_when_all_agree(
    revision: ModuleType, db_session: Session
) -> None:
    db = db_session
    north, south = (
        Organization(name=f'{name} {uuid4().hex[:6]}', enabled_modules=['core'])
        for name in ('North', 'South')
    )
    db.add_all([north, south])
    db.flush()
    own = _card(db, north)
    already = _card(db, north, days=10)
    agreed = _card(db, None)
    disputed = _card(db, None)
    untouched = _card(db, south)
    conn = db.connection()
    conn.execute(
        text(
            'CREATE TEMP TABLE maker_shelf_lives '
            '(organization_id uuid, product_template_id uuid, shelf_life_days int)'
        )
    )
    for org, card, days in (
        (north, own, 30),
        (north, already, 99),
        (north, agreed, 7),
        (south, agreed, 7),
        (north, disputed, 5),
        (south, disputed, 6),
    ):
        conn.execute(
            text('INSERT INTO maker_shelf_lives VALUES (:o, :t, :d)'),
            {'o': org.id, 't': card, 'd': days},
        )

    with Operations.context(MigrationContext.configure(conn)):
        revision.upgrade()

    days_of = dict(
        conn.execute(
            text(
                'SELECT id, shelf_life_days FROM product_templates WHERE id = ANY(:i)'
            ),
            {'i': [own, already, agreed, disputed, untouched]},
        ).all()
    )
    assert days_of == {
        own: 30,
        already: 10,
        agreed: 7,
        disputed: None,
        untouched: None,
    }
