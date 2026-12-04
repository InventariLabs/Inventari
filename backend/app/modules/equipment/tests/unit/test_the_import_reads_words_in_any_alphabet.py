"""The import matches status words and headers written in any alphabet.

A cell or a header is matched by a key that ignores case, spaces, punctuation
and diacritics. The key keeps the letters of every script, so two words stay
two words whether they are written in Latin, Cyrillic or Greek.
"""

from __future__ import annotations

import unicodedata

import pandas as pd
import pytest

from app.modules.equipment.import_service import _normalize_header, _sheet_status

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ('cell', 'code'),
    [
        ('Доступно', 'AVAILABLE'),
        ('Выдано', 'DEPLOYED'),
        ('На обслуживании', 'MAINTENANCE'),
        ('Выведено из эксплуатации', 'RETIRED'),
        ('  НА  ОБСЛУЖИВАНИИ ', 'MAINTENANCE'),
        # Some systems save "й" as "и" followed by a combining breve.
        (unicodedata.normalize('NFD', 'На обслуживании'), 'MAINTENANCE'),
    ],
)
def test_a_russian_status_imports_as_its_code(cell: str, code: str) -> None:
    assert _sheet_status(pd.Series({'status': cell}), 'status') == code


def test_an_unknown_russian_status_goes_on_as_written() -> None:
    row = pd.Series({'status': 'Неизвестно'})

    assert _sheet_status(row, 'status') == 'Неизвестно'


@pytest.mark.parametrize(
    ('written', 'key'),
    [
        ('Серийный номер', 'серийныйномер'),
        ('СТАТУС:', 'статус'),
        # "ё" is commonly typed "е": one word, one key.
        ('Учётный № 2', 'учетныйno2'),
        ('Κατάσταση', 'κατασταση'),
        ('ΚΑΤΑΣΤΑΣΗ', 'κατασταση'),
        ('Стан обладнання (їдальня)', 'станобладнанняїдальня'),
    ],
)
def test_a_key_keeps_the_letters_of_its_script(written: str, key: str) -> None:
    assert _normalize_header(written) == unicodedata.normalize('NFC', key)


@pytest.mark.parametrize(
    ('one', 'other'),
    [('Выдано', 'Доступно'), ('мой', 'мои'), ('їх', 'іх')],
)
def test_two_different_words_never_share_a_key(one: str, other: str) -> None:
    assert _normalize_header(one) != _normalize_header(other)


@pytest.mark.parametrize(
    ('written', 'key'),
    [
        ('Serial Number', 'serialnumber'),
        ('N.º de série', 'nodeserie'),
        ('État de l’équipement', 'etatdelequipement'),
        ('Gerätestatus', 'geratestatus'),
        ('Purchase price (USD)', 'purchasepriceusd'),
        ('lost/stolen', 'loststolen'),
        (' — ', ''),
    ],
)
def test_a_latin_key_ignores_case_marks_and_punctuation(written: str, key: str) -> None:
    assert _normalize_header(written) == key
