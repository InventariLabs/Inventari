"""stored ISBNs lose their hyphens

A product code of thirteen digits with a correct check digit, typed with
hyphens, becomes the digits a scanner reads. It stays as stored where the
digits would then name a second product.

The codes are read in pages and each row is written on its own, by its id, so no
table is held up. What decides is read before the first write and a written row
gives the same answer, so an interrupted run is finished by running it again.

Revision ID: isbncode01
Revises: credchg01
Create Date: 2026-12-30
"""

import re
import uuid
from collections import defaultdict
from collections.abc import Iterator, Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'isbncode01'
down_revision: str | None = 'credchg01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


_PAGE = 5000
_FIRST_ID = uuid.UUID(int=0)

#: A product's own codes: its main one, then its further ones.
_PRODUCT_CODES = ('product_templates', 'product_barcodes')

#: What holds a product code: the product it names, and whether it is deleted.
#: Main codes come first, so one is converted before a further code like it.
_HOLDERS = {
    'product_templates': 'id AS product, false AS binned',
    'product_barcodes': 'template_id AS product, false AS binned',
    'items': 'COALESCE(template_id, id) AS product, is_deleted AS binned',
}


def _digits(code: str) -> str | None:
    """The thirteen digits of a hyphenated ISBN, or ``None`` for any other code."""
    if '-' not in code:
        return None
    digits = re.sub(r'[\s-]+', '', code)
    if not re.fullmatch(r'[0-9]{13}', digits):
        return None
    total = sum(int(digit) * (3 if i % 2 else 1) for i, digit in enumerate(digits))
    return digits if total % 10 == 0 else None


def _hyphenated(conn: sa.Connection) -> Iterator[tuple[str, sa.Row, str]]:
    """Every hyphenated ISBN with the table it is in and its digits."""
    for table, naming in _HOLDERS.items():
        page = sa.text(
            f'SELECT id, organization_id AS org, barcode, {naming} FROM {table} '
            "WHERE id > :last AND barcode LIKE '%-%' ORDER BY id LIMIT :page"
        )
        last = _FIRST_ID
        while rows := conn.execute(page, {'last': last, 'page': _PAGE}).all():
            for row in rows:
                if digits := _digits(row.barcode):
                    yield table, row, digits
            last = rows[-1].id


def _carrying(conn: sa.Connection, codes: list[str]) -> Iterator[tuple[str, sa.Row]]:
    """Every row holding one of *codes*, with the table it is in."""
    for table, naming in _HOLDERS.items():
        carriers = sa.text(
            f'SELECT id, organization_id AS org, barcode, {naming} FROM {table} '
            'WHERE barcode = ANY(CAST(:codes AS text[]))'
        )
        for row in conn.execute(carriers, {'codes': codes}):
            yield table, row


def _changes(conn: sa.Connection) -> dict[str, list[dict[str, object]]]:
    """Per table, the rows to write and the digits each gets."""
    hyphenated = list(_hyphenated(conn))
    named: defaultdict[str, list[sa.Row]] = defaultdict(list)
    taken: set[tuple[str, object, str]] = set()
    for table, row in _carrying(conn, sorted({code for _, _, code in hyphenated})):
        named[row.barcode].append(row)
        if not row.binned:
            taken.add((table, row.org, row.barcode))
    for _, row, code in hyphenated:
        named[code].append(row)

    changes: dict[str, list[dict[str, object]]] = {table: [] for table in _HOLDERS}
    for table, row, code in hyphenated:
        # A shared catalogue row, without an organization, meets all of them.
        products = {
            other.product
            for other in named[code]
            if not other.binned and (row.org is None or other.org in (row.org, None))
        }
        if products - {row.product}:
            continue
        # A product's further codes never repeat its main one, nor the reverse.
        peers = (table,) if table == 'items' else _PRODUCT_CODES
        if not row.binned and any((peer, row.org, code) in taken for peer in peers):
            continue
        changes[table].append({'id': row.id, 'code': code})
        if not row.binned:
            taken.add((table, row.org, code))
    return changes


def upgrade() -> None:
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        changes = _changes(conn)
        for table, _naming in _HOLDERS.items():
            if changes[table]:
                conn.execute(
                    sa.text(f'UPDATE {table} SET barcode = :code WHERE id = :id'),
                    changes[table],
                )


def downgrade() -> None:
    """Keeps the digits: where the hyphens stood is not recorded."""
