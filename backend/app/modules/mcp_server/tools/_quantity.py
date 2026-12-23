"""The quantity argument of the write tools: the number meant, or a refusal.

A quantity is stored to three decimals and counted by people. A finer number
would be rounded in silence, and a text such as ``1e3`` or ``1_000`` reads as a
number to a parser where its writer may have meant something else, so neither is
accepted. A JSON number written ``1e3`` is a different case: it is 1000 by the
time the request is parsed, and nothing is left to tell the two apart.
"""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Annotated

from pydantic import AfterValidator, BeforeValidator, WithJsonSchema
from pydantic_core import PydanticCustomError

#: The scale and the ceiling of every quantity column: ``numeric(12, 3)``.
_PLACES = 3
_LARGEST = Decimal('999999999.999')

_PLAIN = re.compile(r'\s*-?[0-9]+(\.[0-9]+)?\s*')
#: A number written the way half of the maintained languages write it.
_DECIMAL_COMMA = re.compile(r'\s*-?[0-9]+,[0-9]+\s*')

NOT_A_NUMBER = 'argument_not_a_number'
DECIMAL_COMMA = 'argument_decimal_comma'
TOO_MANY_DECIMALS = 'argument_too_many_decimals'
TOO_LARGE = 'argument_too_large'

#: The kinds of failure this type raises. Each is also the key of its sentence
#: in the module's catalog.
QUANTITY_REFUSALS = frozenset(
    {NOT_A_NUMBER, DECIMAL_COMMA, TOO_MANY_DECIMALS, TOO_LARGE}
)


def _written_plainly(value: object) -> object:
    if isinstance(value, str):
        if _DECIMAL_COMMA.fullmatch(value):
            raise PydanticCustomError(DECIMAL_COMMA, 'a decimal comma')
        if not _PLAIN.fullmatch(value):
            raise PydanticCustomError(NOT_A_NUMBER, 'not a plain number')
    elif isinstance(value, bool) or not isinstance(value, int | float | Decimal):
        raise PydanticCustomError(NOT_A_NUMBER, 'not a number')
    return value


def _storable(value: Decimal) -> Decimal:
    """*value* when the store keeps it as it is; a negative one is the tool's to refuse."""
    if abs(value) > _LARGEST:
        raise PydanticCustomError(TOO_LARGE, 'above the largest quantity')
    if value != round(value, _PLACES):
        raise PydanticCustomError(TOO_MANY_DECIMALS, 'finer than the store keeps')
    return value


#: Published as a number alone: a client that sends a text is still understood
#: when the text is one plain number, but a number is what it is asked for.
StockQuantity = Annotated[
    Decimal,
    AfterValidator(_storable),
    BeforeValidator(_written_plainly),
    WithJsonSchema({'type': 'number'}),
]
