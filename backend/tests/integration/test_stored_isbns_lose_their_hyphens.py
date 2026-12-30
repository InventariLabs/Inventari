"""The revision that brings stored ISBNs to the form a scanner reads.

A code loses its hyphens where its digits then name one product, whatever
carries it: the product, its further codes or a record. Where they would name
two, both stay as they are.
"""

from __future__ import annotations

import importlib.util
import uuid
from contextlib import nullcontext
from pathlib import Path

import pytest
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import select

from app.models.item import Item
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate
from tests.integration._shelf import anchor_pending_records

pytestmark = pytest.mark.integration


@pytest.fixture(scope='module')
def revision():
    path = (
        Path(__file__).resolve().parents[2]
        / 'migrations'
        / 'versions'
        / 'isbncode01_stored_isbns_lose_their_hyphens.py'
    )
    spec = importlib.util.spec_from_file_location('isbncode01', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _Catalogue:
    def __init__(self, db, org_id, location_id):
        self.db, self.org_id, self.location_id = db, org_id, location_id

    def product(self, code=None):
        row = ProductTemplate(
            organization_id=self.org_id, name=uuid.uuid4().hex, barcode=code
        )
        return self._add(row)

    def further(self, product, code):
        return self._add(
            ProductBarcode(
                organization_id=self.org_id, template_id=product.id, barcode=code
            )
        )

    def record(self, code, product=None, *, deleted=False):
        return self._add(
            Item(
                organization_id=self.org_id,
                storage_location_id=self.location_id,
                template_id=product.id if product else None,
                name=uuid.uuid4().hex,
                quantity=1,
                barcode=code,
                is_deleted=deleted,
            )
        )

    def _add(self, row):
        self.db.add(row)
        anchor_pending_records(self.db)
        self.db.flush()
        return row

    def upgrade(self, revision) -> None:
        context = MigrationContext.configure(self.db.connection())
        # The test's own transaction stands in for the commit after each row.
        context.autocommit_block = nullcontext
        with Operations.context(context):
            revision.upgrade()

    def code(self, row) -> str | None:
        model = type(row)
        return self.db.scalar(select(model.barcode).where(model.id == row.id))


@pytest.fixture
def catalogue(db_session, test_user, test_storage_location):
    return _Catalogue(db_session, test_user.organization_id, test_storage_location.id)


def test_a_code_naming_one_product_loses_its_hyphens_wherever_it_is(
    revision, catalogue
):
    main = catalogue.product('978-83-7578-063-5')
    further = catalogue.further(catalogue.product(), '978-0-306-40615-7')
    loose = catalogue.record('978-3-16-148410-0')
    binned = catalogue.record('978-1-86197-876-9', deleted=True)

    catalogue.upgrade(revision)
    catalogue.upgrade(revision)  # a replay changes nothing

    assert [catalogue.code(row) for row in (main, further, loose, binned)] == [
        '9788375780635',
        '9780306406157',
        '9783161484100',
        '9781861978769',
    ]


def test_every_page_of_codes_is_read(revision, catalogue, monkeypatch):
    monkeypatch.setattr(revision, '_PAGE', 1)
    codes = ['978-83-7578-063-5', 'LOT-2026-A', '978-0-306-40615-7']
    rows = [catalogue.product(code) for code in codes]

    catalogue.upgrade(revision)

    assert [catalogue.code(row) for row in rows] == [
        '9788375780635',
        'LOT-2026-A',
        '9780306406157',
    ]


def test_two_products_that_would_share_a_code_are_left_alone(revision, catalogue):
    scanned = catalogue.product('9788375780635')
    typed = catalogue.product('978-83-7578-063-5')
    one = catalogue.product('978-0-306-40615-7')
    two = catalogue.further(catalogue.product(), '978-030640615-7')
    carried = catalogue.record('9783161484100', catalogue.product())
    other = catalogue.product('978-3-16-148410-0')

    catalogue.upgrade(revision)

    assert [catalogue.code(row) for row in (scanned, typed)] == [
        '9788375780635',
        '978-83-7578-063-5',
    ]
    assert [catalogue.code(row) for row in (one, two, carried, other)] == [
        '978-0-306-40615-7',
        '978-030640615-7',
        '9783161484100',
        '978-3-16-148410-0',
    ]


def test_one_product_holding_both_forms_breaks_no_unique_code(revision, catalogue):
    product = catalogue.product('9788375780635')
    second_main = catalogue.further(product, '978-83-7578-063-5')
    typed_main = catalogue.product('978-3-16-148410-0')
    scanned_further = catalogue.further(typed_main, '9783161484100')
    kept = catalogue.record('9780306406157', product)
    repeat = catalogue.record('978-0-306-40615-7', product)

    catalogue.upgrade(revision)

    assert catalogue.code(second_main) == '978-83-7578-063-5'
    assert (catalogue.code(typed_main), catalogue.code(scanned_further)) == (
        '978-3-16-148410-0',
        '9783161484100',
    )
    assert (catalogue.code(kept), catalogue.code(repeat)) == (
        '9780306406157',
        '978-0-306-40615-7',
    )


def test_any_other_code_with_hyphens_stays_as_stored(revision, catalogue):
    codes = ['LOT-2026-A', '12-345-678', '978-83-7578-063-4']
    rows = [catalogue.product(code) for code in codes]

    catalogue.upgrade(revision)

    assert [catalogue.code(row) for row in rows] == codes
