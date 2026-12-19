"""The row-cap refusal speaks of the import, not of a file.

One sentence answers every import door: an uploaded file, a pasted sheet and a
Grocy database alike. It cannot call the thing a file, because a reader who
pasted a sheet has no file to split, and it asks for smaller parts rather than
smaller files for the same reason.
"""

import pytest

from app.i18n import MAINTAINED_LANGUAGES
from app.i18n.service import get_error_message

KEY = 'import_too_many_rows'

IMPORT_WORD = {
    'de': 'import',
    'en': 'import',
    'es': 'importación',
    'fr': 'importation',
    'pl': 'import',
    'pt': 'importação',
}
FILE_WORD = {
    'de': 'datei',
    'en': 'file',
    'es': 'archivo',
    'fr': 'fichier',
    'pl': 'plik',
    'pt': 'arquivo',
}


@pytest.mark.parametrize('lang', sorted(IMPORT_WORD))
def test_the_refusal_names_the_import_and_not_a_file(lang: str) -> None:
    text = get_error_message(KEY, lang, count=10001, limit=10000).lower()

    assert IMPORT_WORD[lang] in text
    assert FILE_WORD[lang] not in text


def test_every_maintained_language_states_its_own_words() -> None:
    assert sorted(IMPORT_WORD) == sorted(MAINTAINED_LANGUAGES)
    assert sorted(FILE_WORD) == sorted(MAINTAINED_LANGUAGES)
