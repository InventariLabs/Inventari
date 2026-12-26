"""Translation of built-in pydantic validation errors.

FastAPI's default 422 carries pydantic's English sentences. This maps the error
types a person can act on to catalogue keys; an unmapped type keeps pydantic's
wording rather than being dropped.
"""

import re
from decimal import Decimal
from typing import Any

from app.i18n._types import Language
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_plural_error_message,
    stated_quantity,
)

#: pydantic error type → (catalog key, ctx keys the message interpolates).
_VALIDATION_TEMPLATES: dict[str, tuple[str, tuple[str, ...]]] = {
    'missing': ('validation_missing', ()),
    'string_too_long': ('validation_string_too_long', ('max_length',)),
    'string_too_short': ('validation_string_too_short', ('min_length',)),
    'string_pattern_mismatch': ('validation_pattern', ()),
    'greater_than_equal': ('validation_greater_than_equal', ('ge',)),
    'greater_than': ('validation_greater_than', ('gt',)),
    'less_than_equal': ('validation_less_than_equal', ('le',)),
    'less_than': ('validation_less_than', ('lt',)),
    'enum': ('validation_enum', ('expected',)),
    'literal_error': ('validation_enum', ('expected',)),
    'int_parsing': ('validation_int', ()),
    'int_from_float': ('validation_int', ()),
    'float_parsing': ('validation_number', ()),
    'decimal_parsing': ('validation_number', ()),
    'finite_number': ('validation_number', ()),
    'decimal_whole_digits': ('validation_decimal_whole_digits', ('whole_digits',)),
    'decimal_max_digits': ('validation_decimal_max_digits', ('max_digits',)),
    'decimal_max_places': ('validation_decimal_max_places', ('decimal_places',)),
    'bool_parsing': ('validation_boolean', ()),
    'uuid_parsing': ('validation_identifier', ()),
    'date_parsing': ('validation_date', ()),
    'date_from_datetime_parsing': ('validation_date', ()),
    'datetime_parsing': ('validation_date', ()),
    'datetime_from_date_parsing': ('validation_date', ()),
    'url_type': ('validation_url', ()),
    'url_parsing': ('validation_url', ()),
    'url_syntax_violation': ('validation_url', ()),
    'url_too_long': ('validation_string_too_long', ('max_length',)),
    'url_scheme': ('validation_url_scheme', ('expected_schemes',)),
}

#: pydantic wraps a validator's own ValueError as "Value error, <message>".
_VALUE_ERROR_PREFIX = 'Value error, '

#: email-validator's refusal arrives as a ``value_error`` reading "value is not a
#: valid email address: <English reason>". Each fragment names a family of reasons;
#: an unmatched one gets the general sentence.
_EMAIL_ERROR_PREFIX = 'value is not a valid email address'
_EMAIL_REASONS: tuple[tuple[str, str], ...] = (
    ('special-use or reserved', 'validation_email_reserved'),
    ('must have an @-sign', 'validation_email_at_sign'),
    ('something before the @-sign', 'validation_email_at_sign'),
    ('something after the @-sign', 'validation_email_at_sign'),
    ('should have a period', 'validation_email_domain_dot'),
    ('invalid characters', 'validation_email_characters'),
)

#: Types whose sentence counts a noun; the count is their one ctx parameter and the
#: catalogue carries plural forms.
_COUNTED_ERROR_TYPES = frozenset(
    {'string_too_long', 'string_too_short', 'url_too_long', 'decimal_max_places'}
)

#: Numeric bound parameters, written with the reader's decimal mark.
_BOUND_PARAM_NAMES = frozenset({'ge', 'gt', 'le', 'lt'})


def _email_error_key(msg: str) -> str:
    """The catalog key for the reason email-validator gave inside ``msg``."""
    reason = msg.removeprefix(_EMAIL_ERROR_PREFIX)
    for fragment, key in _EMAIL_REASONS:
        if fragment in reason:
            return key
    return 'validation_email'


def translate_validation_error(
    error: dict[str, Any], lang: Language | None = None
) -> str:
    """One pydantic error dict in, a message in the session's language out.

    Our validators' ``ValueError`` messages are already written for a person and
    only lose the "Value error, " prefix.
    """
    if lang is None:
        lang = get_current_lang()

    kind = str(error.get('type', ''))
    if kind == 'value_error':
        msg = str(error.get('msg', ''))
        if msg.startswith(_EMAIL_ERROR_PREFIX):
            return get_error_message(_email_error_key(msg), lang)
        return (
            msg.removeprefix(_VALUE_ERROR_PREFIX)
            if msg.startswith(_VALUE_ERROR_PREFIX)
            else msg
        )

    template = _VALIDATION_TEMPLATES.get(kind)
    if template is None:
        return str(error.get('msg', 'invalid input'))

    key, param_names = template
    ctx = error.get('ctx') or {}
    kwargs = {name: ctx[name] for name in param_names if name in ctx}
    if kind == 'url_scheme':
        # pydantic writes the list in English ("'http' or 'https'").
        schemes = re.findall(r"'([^']+)'", str(kwargs.pop('expected_schemes', '')))
        return get_error_message(key, lang, schemes='/'.join(schemes))
    for name in param_names:
        bound = kwargs.get(name)
        if name in _BOUND_PARAM_NAMES and isinstance(bound, (int, float, Decimal)):
            kwargs[name] = stated_quantity(Decimal(str(bound)), lang)
    if kind in _COUNTED_ERROR_TYPES and param_names and param_names[0] in kwargs:
        return get_plural_error_message(
            key, int(kwargs[param_names[0]]), lang, **kwargs
        )
    return get_error_message(key, lang, **kwargs)
