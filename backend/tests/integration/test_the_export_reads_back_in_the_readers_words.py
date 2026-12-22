"""The export speaks the reader's words, and the import reads that file back.

A Polish session downloaded English headers, unit codes and category names,
and a partly used package as a fraction of a piece — a row the import then
refused, beside a second copy of every category typed as the screen shows it.
"""

import io
import uuid
from decimal import Decimal
from typing import Any

import openpyxl
import pandas as pd
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.file_import import resolve_category_async
from app.i18n.service import set_current_lang
from app.models.category import Category
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.services.items._import import import_items
from app.services.items.export_service import export_items_to_xlsx
from tests.integration._shelf import anchor_pending_records

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

#: The columns of a Polish export as the import dialog maps them.
_POLISH_MAPPING = {
    'name': 'Nazwa produktu',
    'quantity': 'Ilość',
    'unit': 'Jednostka',
    'location': 'Miejsce',
    'category': 'Kategoria',
    'barcode': 'Kod kreskowy',
    'serial_number': 'Numer seryjny',
    'label_code': 'Kod etykiety',
    'record_id': 'Identyfikator rekordu',
    'purchase_price': 'Cena zakupu za jednostkę (USD)',
}


@pytest.fixture(autouse=True)
def _polish_session():
    set_current_lang('pl')
    yield
    set_current_lang('en')


def _ctx(user) -> UserContextDTO:
    return UserContextDTO(
        id=user.id, organization_id=user.organization_id, role='admin'
    )


async def _uom(db: AsyncSession, symbol: str) -> Uom:
    uom = await db.scalar(
        select(Uom).where(Uom.symbol == symbol, Uom.organization_id.is_(None))
    )
    assert uom is not None, f'UOM {symbol!r} is not seeded'
    return uom


async def _category(db: AsyncSession, user, name: str, code: str) -> Category:
    category = Category(name=name, code=code, organization_id=user.organization_id)
    db.add(category)
    await db.flush()
    return category


async def _packets(
    db: AsyncSession,
    user,
    shelf,
    *,
    quantity: str,
    weight: str | None = '50',
    category: Category | None = None,
    name: str = 'Baking powder',
) -> Item:
    """*quantity* pieces on a card of *weight* grams a piece."""
    pieces = await _uom(db, 'pcs')
    card = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        name=name,
        uom_id=pieces.id,
        weight_value=Decimal(weight) if weight else None,
        weight_uom_id=(await _uom(db, 'g')).id if weight else None,
    )
    db.add(card)
    await db.flush()
    item = Item(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        storage_location_id=shelf.id,
        name=name,
        template_id=card.id,
        category_id=category.id if category else None,
        uom_id=pieces.id,
        quantity=Decimal(quantity),
        purchase_price=Decimal('2.00'),
        currency='USD',
    )
    db.add(item)
    await db.run_sync(anchor_pending_records)
    await db.commit()
    return item


async def _download(db: AsyncSession, user) -> openpyxl.Workbook:
    response = await db.run_sync(lambda s: export_items_to_xlsx(s, _ctx(user)))
    chunks = [chunk async for chunk in response.body_iterator]
    return openpyxl.load_workbook(io.BytesIO(b''.join(chunks)))


def _rows(workbook: openpyxl.Workbook) -> list[dict[str, Any]]:
    header, *rows = workbook.worksheets[0].iter_rows(values_only=True)
    return [dict(zip(header, row, strict=True)) for row in rows]


async def _upload(
    db: AsyncSession, user, workbook: openpyxl.Workbook, mode: str = 'overwrite'
) -> dict[str, Any]:
    file = io.BytesIO()
    workbook.save(file)
    result = await import_items(
        db,
        file.getvalue(),
        'export.xlsx',
        _POLISH_MAPPING,
        _ctx(user),
        create_missing_locations=False,
        on_label_match=mode,
    )
    await db.commit()
    return result


def _write(workbook: openpyxl.Workbook, column: str, value: object) -> None:
    """Type *value* into *column* of the first data row."""
    sheet = workbook.worksheets[0]
    header = [cell.value for cell in sheet[1]]
    sheet.cell(row=2, column=header.index(column) + 1, value=value)


async def _category_count(db: AsyncSession, user) -> int:
    return await db.scalar(
        select(func.count(Category.id)).where(
            Category.organization_id == user.organization_id
        )
    )


class TestTheExportReadsBackInTheReadersWords:
    async def test_the_file_says_what_the_screen_says(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        category = await _category(
            db, async_test_user, 'Flours & sugars', 'flours_sugars'
        )
        await _packets(
            db,
            async_test_user,
            async_test_storage_location,
            quantity='4.5',
            category=category,
        )

        workbook = await _download(db, async_test_user)

        assert workbook.sheetnames == ['Produkty', 'Przeczytaj']
        (row,) = _rows(workbook)
        assert row['Nazwa produktu'] == 'Baking powder'
        assert (row['Ilość'], row['Jednostka']) == (225, 'g')
        assert row['Wielkość opakowania'] == '50 g'
        assert row['Kategoria'] == 'Mąki i cukry'
        assert row['Cena zakupu za jednostkę (USD)'] == 0.04
        read_me = {
            column: verdict
            for column, verdict, _ in workbook['Przeczytaj'].iter_rows(values_only=True)
        }
        assert read_me['Kolumna'] == 'Przy imporcie'
        assert read_me['Ilość'] == 'czytana'
        assert read_me['Wielkość opakowania'] == 'pomijana'

    async def test_whole_pieces_stay_pieces(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        await _packets(db, async_test_user, async_test_storage_location, quantity='3')

        (row,) = _rows(await _download(db, async_test_user))

        assert (row['Ilość'], row['Jednostka']) == (3, 'szt.')
        assert 'Wielkość opakowania' not in row

    @pytest.mark.parametrize('weight', ['50', None])
    async def test_an_unedited_export_changes_nothing(
        self,
        weight,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        category = await _category(
            db, async_test_user, 'Flours & sugars', 'flours_sugars'
        )
        item = await _packets(
            db,
            async_test_user,
            async_test_storage_location,
            quantity='4.5',
            weight=weight,
            category=category,
        )
        categories = await _category_count(db, async_test_user)

        result = await _upload(
            db, async_test_user, await _download(db, async_test_user)
        )

        assert (result['updated'], result['failed']) == (1, 0), result['errors']
        assert result['created_categories'] == []
        await db.refresh(item)
        assert (item.quantity, item.purchase_price) == (
            Decimal('4.5'),
            Decimal('2'),
        )
        assert item.category_id == category.id
        assert await _category_count(db, async_test_user) == categories

    async def test_an_edited_weight_is_written_in_pieces(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        item = await _packets(
            db, async_test_user, async_test_storage_location, quantity='4.5'
        )
        workbook = await _download(db, async_test_user)
        _write(workbook, 'Ilość', 175)

        result = await _upload(db, async_test_user, workbook)

        assert (result['updated'], result['failed']) == (1, 0), result['errors']
        await db.refresh(item)
        assert (item.quantity, item.purchase_price) == (
            Decimal('3.5'),
            Decimal('2'),
        )
        assert item.uom_id == (await _uom(db, 'pcs')).id

    async def test_an_added_row_keeps_the_products_pieces(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        item = await _packets(
            db, async_test_user, async_test_storage_location, quantity='4.5'
        )

        result = await _upload(
            db, async_test_user, await _download(db, async_test_user), mode='add'
        )

        assert (result['imported'], result['failed']) == (1, 0), result['errors']
        records = (
            await db.scalars(select(Item).where(Item.template_id == item.template_id))
        ).all()
        assert [(r.quantity, r.purchase_price) for r in records] == [
            (Decimal('4.5'), Decimal('2'))
        ] * 2

    async def test_a_fraction_typed_in_pieces_is_still_refused(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        item = await _packets(
            db, async_test_user, async_test_storage_location, quantity='4.5'
        )
        workbook = await _download(db, async_test_user)
        _write(workbook, 'Ilość', 2.5)
        _write(workbook, 'Jednostka', 'szt.')

        result = await _upload(db, async_test_user, workbook)

        assert result['failed'] == 1
        await db.refresh(item)
        assert item.quantity == Decimal('4.5')

    @pytest.mark.parametrize(
        'typed', ['Herbata i kawa', 'Tea & coffee', 'tee & kaffee']
    )
    async def test_a_category_typed_as_a_screen_shows_it_is_the_same_one(
        self,
        typed,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        category = await _category(db, async_test_user, 'Hot drinks', 'tea_coffee')
        item = await _packets(
            db, async_test_user, async_test_storage_location, quantity='3'
        )
        workbook = await _download(db, async_test_user)
        _write(workbook, 'Kategoria', typed)

        result = await _upload(db, async_test_user, workbook)

        assert result['created_categories'] == [], result
        await db.refresh(item)
        assert item.category_id == category.id

    async def test_the_other_importers_read_the_shown_name_too(
        self, real_async_db_session, async_test_user
    ):
        db = real_async_db_session
        category = await _category(db, async_test_user, 'Desktops', 'DESKTOP')

        found = await resolve_category_async(
            db,
            async_test_user.organization_id,
            pd.Series({'Kategoria': 'Komputer stacjonarny'}),
            {'category': 'Kategoria'},
            None,
            {},
        )

        assert found == str(category.id)

    async def test_a_name_two_categories_share_leaves_the_record_where_it_is(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        """An organization that already holds a second category under the
        shown name keeps each record in its own on the way back."""
        db = real_async_db_session
        seeded = await _category(
            db, async_test_user, 'Flours & sugars', 'flours_sugars'
        )
        db.add(
            Category(
                name='Mąki i cukry', organization_id=async_test_user.organization_id
            )
        )
        item = await _packets(
            db,
            async_test_user,
            async_test_storage_location,
            quantity='3',
            category=seeded,
        )

        await _upload(db, async_test_user, await _download(db, async_test_user))

        await db.refresh(item)
        assert item.category_id == seeded.id
