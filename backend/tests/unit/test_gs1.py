from datetime import date

import pytest

from app.core.barcode import is_carton_gtin
from app.core.gs1 import Gs1Code, parse_gs1

GS = '\x1d'
GTIN = '09506000134352'
TODAY = date(2020, 12, 14)
WHOLE = Gs1Code(gtin=GTIN, lot='AB-12/x', expiry=date(2021, 12, 31))


def read(code: str) -> Gs1Code | None:
    return parse_gs1(code, today=TODAY)


@pytest.mark.parametrize(
    'code',
    [
        f'(01){GTIN}(17)211231(10)AB-12/x',
        f'(01){GTIN}(10)AB-12/x(17)211231',
        f'01{GTIN}1721123110AB-12/x',
        f'01{GTIN}10AB-12/x{GS}17211231',
        f']C101{GTIN}10AB-12/x{GS}17211231',
        f']d201{GTIN}17211231{GS}10AB-12/x',
        f']Q301{GTIN}10AB-12/x{GS}17211231',
        f'{GS}01{GTIN}10AB-12/x{GS}17211231',
        f'https://id.example.com/01/{GTIN}/10/AB-12%2Fx?17=211231',
        f'HTTPS://brand.example/some/path/01/{GTIN}/22/A/10/AB-12%2Fx/21/9?17=211231',
    ],
)
def test_both_syntaxes_read_the_same_goods(code: str) -> None:
    assert read(code) == WHOLE


@pytest.mark.parametrize(
    'code',
    [
        f'(01){GTIN}(21)SERIAL9(30)12(17)211231(10)AB-12/x',
        f'01{GTIN}21SERIAL9{GS}3012{GS}3103000250{"17211231"}10AB-12/x',
        f'01{GTIN}17211231240PART{GS}10AB-12/x{GS}21SERIAL9',
    ],
)
def test_an_element_that_is_not_read_keeps_the_others(code: str) -> None:
    assert read(code) == WHOLE


def test_a_gtin_alone_is_a_code() -> None:
    assert read(f'01{GTIN}') == Gs1Code(gtin=GTIN)
    assert read(f'https://example.com/01/{GTIN}') == Gs1Code(gtin=GTIN)


def test_a_leading_zero_gtin14_is_the_stored_gtin13() -> None:
    code = read(f'(01){GTIN}')
    assert code is not None
    assert code.product_code == '9506000134352'


def test_a_packaging_level_gtin14_keeps_its_indicator() -> None:
    code = read('(01)19506000134359')
    assert code is not None
    assert code.product_code == '19506000134359'


def test_a_shorter_gtin_in_a_link_is_padded() -> None:
    code = read('https://example.com/01/9506000134352')
    assert code is not None
    assert code.gtin == GTIN


def test_day_00_is_the_end_of_the_month() -> None:
    code = read(f'(01){GTIN}(15)200200(17)190400')
    assert code is not None
    assert code.best_before == date(2020, 2, 29)
    assert code.expiry == date(2019, 4, 30)


def test_the_expiry_is_the_lot_date_and_the_best_before_without_it() -> None:
    both = read(f'(01){GTIN}(15)200101(17)200601')
    best_before_only = read(f'https://example.com/01/{GTIN}?15=200101')
    assert both is not None and best_before_only is not None
    assert both.lot_date == date(2020, 6, 1)
    assert best_before_only.lot_date == date(2020, 1, 1)


@pytest.mark.parametrize(
    ('yymmdd', 'today', 'expected'),
    [
        # 50 years ahead stays ahead, 51 is the century before.
        ('760101', date(1926, 1, 1), date(1976, 1, 1)),
        ('770101', date(1926, 1, 1), date(1877, 1, 1)),
        # 50 years or more behind is the century after.
        ('460101', date(1896, 1, 1), date(1946, 1, 1)),
    ],
)
def test_the_century_follows_the_general_specifications(
    yymmdd: str, today: date, expected: date
) -> None:
    code = parse_gs1(f'(01){GTIN}(17){yymmdd}', today=today)
    assert code is not None
    assert code.expiry == expected


@pytest.mark.parametrize('yymmdd', ['271301', '270230', '2712', 'ABCDEF'])
def test_a_date_that_is_none_is_left_out(yymmdd: str) -> None:
    assert read(f'(01){GTIN}(17){yymmdd}') == Gs1Code(gtin=GTIN)


def test_a_lot_longer_than_the_element_holds_is_not_guessed() -> None:
    assert read(f'01{GTIN}10ABCDEFGHIJKLMNOPQRSTU') == Gs1Code(
        gtin=GTIN, lot_unclear=True
    )


@pytest.mark.parametrize(
    'code',
    [
        f'01{GTIN}10ABC12317261231',
        f'01{GTIN}10ABC12315261200',
        f']C101{GTIN}10ABC12317261231',
        f'{GS}01{GTIN}10ABC12317261231',
    ],
)
def test_a_lot_running_into_a_date_with_no_separator_is_left_out(code: str) -> None:
    assert read(code) == Gs1Code(gtin=GTIN, lot_unclear=True)


def test_a_date_read_before_an_unclear_lot_is_kept() -> None:
    assert read(f'01{GTIN}1721123110ABC12317261231') == Gs1Code(
        gtin=GTIN, expiry=date(2021, 12, 31), lot_unclear=True
    )


@pytest.mark.parametrize(
    'code',
    [
        # Brackets, an address or a separator say where the lot ends.
        f'(01){GTIN}(10)ABC12317261231',
        f'https://example.com/01/{GTIN}/10/ABC12317261231',
        f'01{GTIN}10ABC12317261231{GS}21SERIAL9',
        f'01{GTIN}21SERIAL9{GS}10ABC12317261231',
        # What the lot ends in is no date element.
        f'01{GTIN}10ABC12317261331',
        f'01{GTIN}10ABC12316261231',
    ],
)
def test_a_lot_that_is_last_still_fills(code: str) -> None:
    goods = read(code)
    assert goods is not None
    assert not goods.lot_unclear
    assert goods.lot is not None and goods.lot.startswith('ABC123')


def test_a_lot_of_exactly_a_date_elements_length_is_a_lot() -> None:
    assert read(f'01{GTIN}1017261231') == Gs1Code(gtin=GTIN, lot='17261231')


@pytest.mark.parametrize(
    ('gtin', 'carton'),
    [('09506000134352', False), ('19506000134359', True), ('99506000134355', True)],
)
def test_an_indicator_digit_names_a_carton(gtin: str, carton: bool) -> None:
    code = read(f'(01){gtin}')
    assert code is not None
    assert code.is_carton is carton
    assert is_carton_gtin(gtin) is carton


@pytest.mark.parametrize(
    'code', [None, '9506000134352', '19506000134350', '1950600013435A', '']
)
def test_what_is_not_a_gtin14_names_no_carton(code: str | None) -> None:
    assert not is_carton_gtin(code)


@pytest.mark.parametrize(
    'code',
    [
        '(01)09506000134353(10)AB',
        '0109506000134353' + '17211231',
        'https://example.com/01/09506000134353/10/AB',
        '(10)AB(17)211231',
        '9506000134352',
        '09506000134352',
        '0195060001343',
        'ABC-123',
        'LOT 2026 A',
        'https://example.com/s/ABC-123',
        'https://example.com/WZ/01/2026',
        'http://[broken/01/09506000134352',
        '',
    ],
)
def test_what_is_not_a_gs1_code_stays_the_text_it_is(code: str) -> None:
    assert read(code) is None
