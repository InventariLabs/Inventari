"""The result of an import says of each row what became of it and why.

A row matched to a product by its barcode goes under that product whatever
name the row gives, so the result names both. The counts add up to the total,
and every row that was not refused is listed once.
"""

import pandas as pd
import pytest

from app.core.contracts import UserContextDTO
from app.schemas.item import ItemImportResponse
from app.services.items._import import import_items

_MAPPING = {
    'name': 'Name',
    'sku': 'SKU',
    'barcode': 'Barcode',
    'quantity': 'Quantity',
    'location': 'Location',
}
_CODE = '5901234123457'


def _row(name: str, location: str = 'Shelf A', **extra: object) -> dict:
    return {
        'Name': name,
        'SKU': '',
        'Barcode': '',
        'Quantity': '1',
        'Location': location,
        **extra,
    }


async def _upload(db, user, rows, mode, mapping=None) -> ItemImportResponse:
    result = await import_items(
        db,
        pd.DataFrame(rows).to_csv(index=False).encode(),
        'stock.csv',
        mapping or _MAPPING,
        UserContextDTO(id=user.id, organization_id=user.organization_id, role='admin'),
        on_label_match=mode,
    )
    await db.commit()
    return ItemImportResponse.model_validate(result)


def _told(result: ItemImportResponse) -> list[tuple]:
    return [
        (r.row, r.name, r.outcome, r.product, r.matched_by, r.added_because)
        for r in result.rows
    ]


def _adds_up(result: ItemImportResponse) -> bool:
    return result.total == (
        result.imported + result.updated + result.skipped + result.failed
    )


@pytest.mark.integration
@pytest.mark.asyncio
class TestAnImportListsWhatBecameOfEachRow:
    @pytest.fixture
    async def stock(self, real_async_db_session, async_test_user):
        """Baking powder under a barcode, and coffee with no code at all."""
        rows = [_row('Baking Powder', Barcode=_CODE), _row('Coffee')]
        await _upload(real_async_db_session, async_test_user, rows, 'add')

    async def test_a_row_joined_by_barcode_names_the_product_it_went_under(
        self, real_async_db_session, async_test_user, stock
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [
                _row('Something else', Barcode=_CODE),
                _row('Coffee'),
                _row('Tea', Quantity='lots'),
                _row('Sugar'),
            ],
            'add',
        )

        assert _told(result) == [
            (1, 'Something else', 'joined', 'Baking Powder', 'barcode', None),
            (2, 'Coffee', 'joined', 'Coffee', 'name', None),
            (4, 'Sugar', 'added', None, None, None),
        ]
        assert [error['row'] for error in result.errors] == [3]
        assert _adds_up(result), result

    async def test_leave_alone_says_which_rows_it_left_and_what_named_them(
        self, real_async_db_session, async_test_user, stock
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [
                _row('Something else', Barcode=_CODE),
                _row('Coffee'),
                _row('Coffee', 'Shelf B'),
                _row('Sugar'),
            ],
            'skip',
        )

        assert _told(result) == [
            (1, 'Something else', 'skipped', 'Baking Powder', 'barcode', None),
            (2, 'Coffee', 'skipped', 'Coffee', 'name', None),
            (3, 'Coffee', 'joined', 'Coffee', 'name', 'new_location'),
            (4, 'Sugar', 'added', None, None, None),
        ]
        assert (result.imported, result.skipped) == (2, 2)
        assert _adds_up(result), result

    async def test_overwrite_names_the_product_as_it_was_before_the_row(
        self, real_async_db_session, async_test_user, stock
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [_row('Baking soda', Barcode=_CODE), _row('Coffee'), _row('Coffee')],
            'overwrite',
        )

        assert _told(result) == [
            (1, 'Baking soda', 'updated', 'Baking Powder', 'barcode', None),
            (2, 'Coffee', 'updated', 'Coffee', 'name', None),
            (3, 'Coffee', 'joined', 'Coffee', 'name', 'records_written'),
        ]
        assert _adds_up(result), result

    async def test_a_new_product_on_two_shelves_is_one_added_row(
        self, real_async_db_session, async_test_user
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [{'Name': 'Rice', 'Shelf A': '2', 'Shelf B': '3'}],
            'add',
            {
                'name': 'Name',
                'stock_at:Shelf A': 'Shelf A',
                'stock_at:Shelf B': 'Shelf B',
            },
        )

        assert _told(result) == [(1, 'Rice', 'added', None, None, None)]
        assert (result.total, result.imported) == (2, 2)

    async def test_a_product_row_without_stock_says_which_product_is_here(
        self, real_async_db_session, async_test_user, stock
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [{'Name': 'Something else', 'Barcode': _CODE}, {'Name': 'Rice'}],
            'add',
            {'name': 'Name', 'barcode': 'Barcode'},
        )

        assert _told(result) == [
            (1, 'Something else', 'skipped', 'Baking Powder', 'barcode', None),
            (2, 'Rice', 'added', None, None, None),
        ]

    @pytest.mark.parametrize(
        ('mode', 'because'), [('add', None), ('skip', 'new_location')]
    )
    async def test_a_second_row_of_a_product_the_sheet_made_was_not_here_before(
        self, real_async_db_session, async_test_user, stock, mode, because
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [
                _row('Oats', 'Shelf A'),
                _row('Oats', 'Shelf B'),
                _row('Coffee', 'Shelf B'),
            ],
            mode,
        )

        assert _told(result) == [
            (1, 'Oats', 'added', None, None, None),
            (2, 'Oats', 'added', None, None, None),
            (3, 'Coffee', 'joined', 'Coffee', 'name', because),
        ]
        # Three records, two under a product that is not the sheet's own.
        assert (result.imported, result.joined_existing) == (3, 2)
        assert result.joined_earlier == 1
        assert _adds_up(result), result

    async def test_a_row_under_a_product_without_stock_the_sheet_added_is_not_a_match(
        self, real_async_db_session, async_test_user
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [
                {'Name': 'Rice', 'Quantity': ''},
                {'Name': 'Rice', 'Quantity': '4'},
            ],
            'add',
            {'name': 'Name', 'quantity': 'Quantity'},
        )

        assert [r.row for r in result.rows if r.outcome == 'joined'] == []
        assert result.joined_earlier == result.joined_existing

    @pytest.mark.parametrize('mode', ['add', 'skip', 'overwrite'])
    async def test_a_row_under_another_name_goes_under_the_product_the_sheet_made(
        self, real_async_db_session, async_test_user, mode
    ):
        result = await _upload(
            real_async_db_session,
            async_test_user,
            [
                _row('Mint', Barcode=_CODE),
                _row('Another mint', 'Shelf B', Barcode=_CODE),
            ],
            mode,
        )

        # Not a product from before the file, yet the record went under Mint
        # and the row says so, and by what.
        assert _told(result) == [
            (1, 'Mint', 'added', None, None, None),
            (2, 'Another mint', 'added', 'Mint', 'barcode', None),
        ]
        assert result.joined_earlier == 1
        assert _adds_up(result), result
