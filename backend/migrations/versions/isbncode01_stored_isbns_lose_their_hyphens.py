"""stored ISBNs lose their hyphens

A product code of thirteen digits with a correct check digit, typed with
hyphens, becomes the digits a scanner reads. It stays as stored where the
digits would then name a second product.

Revision ID: isbncode01
Revises: credchg01
Create Date: 2026-12-30
"""

import re
from collections import defaultdict
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = 'isbncode01'
down_revision: str | None = 'credchg01'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _table(name: str, *further: sa.ColumnClause) -> sa.TableClause:
    return sa.table(
        name,
        sa.column('id', sa.Uuid),
        sa.column('organization_id', sa.Uuid),
        sa.column('barcode', sa.String),
        *further,
    )


_TABLES = {
    'card': _table('product_templates'),
    'further': _table('product_barcodes', sa.column('template_id', sa.Uuid)),
    'record': _table(
        'items',
        sa.column('template_id', sa.Uuid),
        sa.column('is_deleted', sa.Boolean),
    ),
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


def _carriers(codes: list[str] | None = None) -> list[sa.Row]:
    """Every row holding one of *codes*, or any hyphenated code, with its product."""
    cards, further, records = _TABLES.values()
    products = {
        'card': (cards.c.id, sa.false()),
        'further': (further.c.template_id, sa.false()),
        'record': (
            sa.func.coalesce(records.c.template_id, records.c.id),
            records.c.is_deleted,
        ),
    }
    queries = []
    for kind, (product, binned) in products.items():
        table = _TABLES[kind]
        barcode = table.c.barcode
        queries.append(
            sa.select(
                sa.literal(kind).label('kind'),
                table.c.id,
                table.c.organization_id.label('org'),
                product.label('product'),
                barcode,
                binned.label('binned'),
            ).where(barcode.like('%-%') if codes is None else barcode.in_(codes))
        )
    return list(op.get_bind().execute(sa.union_all(*queries)))


def upgrade() -> None:
    hyphenated = [(row, code) for row in _carriers() if (code := _digits(row.barcode))]
    if not hyphenated:
        return

    named: defaultdict[str, list[sa.Row]] = defaultdict(list)
    taken: set[tuple[str, object, str]] = set()
    for row in _carriers(sorted({code for _, code in hyphenated})):
        named[row.barcode].append(row)
        if not row.binned:
            taken.add((row.kind, row.org, row.barcode))
    for row, code in hyphenated:
        named[code].append(row)

    # Cards first: a further code equal to its product's main one is left as it is.
    order = list(_TABLES)
    for row, code in sorted(hyphenated, key=lambda pair: order.index(pair[0].kind)):
        # A shared catalogue row, without an organization, meets all of them.
        products = {
            other.product
            for other in named[code]
            if not other.binned and (row.org is None or other.org in (row.org, None))
        }
        if products - {row.product}:
            continue
        if not row.binned and (row.kind, row.org, code) in taken:
            continue
        if row.kind == 'further' and ('card', row.org, code) in taken:
            continue
        table = _TABLES[row.kind]
        op.get_bind().execute(
            sa.update(table).where(table.c.id == row.id).values(barcode=code)
        )
        if not row.binned:
            taken.add((row.kind, row.org, code))


def downgrade() -> None:
    """Keeps the digits: where the hyphens stood is not recorded."""
