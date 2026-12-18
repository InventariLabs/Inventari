"""A refused import row names its reason by code wherever the catalogue has one.

A client tells one refusal from another by ``code``, never by reading the
sentence, so an importer that words a row with ``explained_row`` reports the code of
the same refusal beside it.
"""

import pytest
from pydantic import BaseModel, ValidationError, field_validator

from app.core.exceptions import (
    PeriodClosedError,
    QuotaExceededError,
    ServiceRejectionError,
    catalogue_refusal,
)
from app.core.import_sheet import explained_row

pytestmark = pytest.mark.unit


class _Row(BaseModel):
    name: str
    sku: str

    @field_validator('sku')
    @classmethod
    def _refuse(cls, value: str) -> str:
        if value == 'keyed':
            raise ServiceRejectionError('import_line_name_missing')
        return value


def _invalid(**cells) -> ValidationError:
    with pytest.raises(ValidationError) as caught:
        _Row(**cells)
    return caught.value


@pytest.mark.parametrize(
    ('refusal', 'code'),
    [
        (
            ServiceRejectionError('import_line_name_missing'),
            'IMPORT_LINE_NAME_MISSING',
        ),
        (catalogue_refusal('import_line_name_missing'), 'IMPORT_LINE_NAME_MISSING'),
        (_invalid(name='a', sku='keyed'), 'IMPORT_LINE_NAME_MISSING'),
        (RuntimeError('unforeseen'), 'IMPORT_ROW_FAILED'),
        (ValueError('badly formed hexadecimal UUID string'), 'IMPORT_ROW_FAILED'),
    ],
    ids=['keyed', 'envelope', 'keyed-inside-validation', 'unforeseen', 'builtin'],
)
def test_a_catalogue_refusal_is_reported_with_its_code(refusal, code):
    row = explained_row(refusal, {}, row=3)

    assert (row['row'], row['code']) == (3, code)
    assert row['error']


@pytest.mark.parametrize(
    'refusal',
    [
        PeriodClosedError('a sentence of its own'),
        _invalid(sku='plain'),
        QuotaExceededError('the limit is reached'),
    ],
    ids=['plain', 'validation', 'quota'],
)
def test_a_sentence_without_a_key_is_reported_without_a_code(refusal):
    row = explained_row(refusal, {}, row=3)

    assert 'code' not in row
    assert row['error']
