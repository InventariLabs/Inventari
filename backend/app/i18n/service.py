"""Translated error messages and language detection."""

import functools
import json
import os
from contextvars import ContextVar
from decimal import Decimal
from pathlib import Path
from typing import Annotated

from babel import Locale
from babel.numbers import get_decimal_symbol
from fastapi import Header

from app.core.logging import get_logger
from app.i18n import (
    COMMUNITY_ERRORS,
    ERRORS,
    PARTNER_TYPE_LABELS,
    SHOPPING_LABELS,
    SUPPORTED_LANGUAGES,
    UNIT_LABELS,
    Language,
)

logger = get_logger(__name__)


def _fill(msg: str, params: dict) -> str:
    """*msg* with *params* in it, or as written when they do not fit.

    A value that ends in a full stop — the Polish piece is "szt." — brings the
    sentence's own with it, so "one {unit}." does not read "one szt..".
    """
    for name, value in params.items():
        if str(value).endswith('.'):
            msg = msg.replace('{' + name + '}.', '{' + name + '}')
    try:
        return msg.format(**params)
    except (KeyError, ValueError):
        return msg


# {module_name: {lang: {key: value}}}
_MODULE_TRANSLATIONS: dict[str, dict[str, dict[str, str]]] = {}


def load_module_translations(module_name: str, i18n_path: Path) -> None:
    """Load translation files from a module's i18n directory."""
    if not i18n_path.exists() or not i18n_path.is_dir():
        return

    _MODULE_TRANSLATIONS[module_name] = {}
    for lang in SUPPORTED_LANGUAGES:
        lang_file = i18n_path / f'{lang}.json'
        if lang_file.exists():
            try:
                with open(lang_file, encoding='utf-8') as f:
                    _MODULE_TRANSLATIONS[module_name][lang] = json.load(f)
            except (OSError, json.JSONDecodeError) as e:
                logger.warning(
                    f'Error loading translations for module {module_name}, lang {lang}: {e}'
                )


def get_module_error_message(
    module_name: str, key: str, lang: Language | None = None, **kwargs
) -> str:
    """Get translated error message from a specific module."""
    if lang is None:
        lang = get_current_lang()

    msg = find_module_message(module_name, key, lang)
    if msg is not None:
        return _fill(msg, kwargs) if kwargs else msg

    return get_error_message(key, lang, **kwargs)


def find_module_message(
    module_name: str, key: str, lang: Language | None = None
) -> str | None:
    """A module's own sentence for *key* in *lang*, or ``None`` when it has none."""
    if lang is None:
        lang = get_current_lang()

    module_data = _MODULE_TRANSLATIONS.get(module_name, {})
    # A module must ship English, so it covers a missing language or key.
    lang_data = module_data.get(lang, {})
    if key not in lang_data:
        lang_data = module_data.get('en', {})
    return lang_data.get(key)


@functools.cache
def get_default_language() -> Language:
    """Get default language from environment or return 'en'."""
    lang = os.getenv('DEFAULT_LANGUAGE', 'en')
    if lang in SUPPORTED_LANGUAGES:
        return lang  # type: ignore
    return 'en'


def get_language_from_accept_header(accept_language: str | None = None) -> Language:
    """The SUPPORTED_LANGUAGES code an Accept-Language header asks for, else the default."""
    if not accept_language:
        return get_default_language()

    languages = []
    for part in accept_language.split(','):
        part = part.strip()
        if ';' in part:
            lang, q = part.split(';', 1)
            lang = lang.strip()
            if lang.startswith('-'):
                continue  # Skip region-specific without base lang
            if q.strip().startswith('q='):
                try:
                    quality = float(q.strip()[2:])
                    languages.append((lang, quality))
                except ValueError:
                    languages.append((lang, 1.0))
            else:
                languages.append((lang, 1.0))
        else:
            if part.startswith('-'):
                continue  # Skip region-specific without base lang
            languages.append((part.strip(), 1.0))

    if not languages:
        return get_default_language()

    languages.sort(key=lambda x: x[1], reverse=True)

    for lang, _ in languages:
        lang_code = lang.split('-')[0].lower()
        if lang_code in SUPPORTED_LANGUAGES:
            return lang_code  # type: ignore

    return get_default_language()


def _messages_for(lang: Language) -> dict[str, str]:
    """The catalogue *lang* answers from, key by key.

    A community language holds only some keys; the rest are English.
    """
    if lang in ERRORS:
        return {k: str(v) for k, v in ERRORS[lang].items()}
    messages = {k: str(v) for k, v in ERRORS['en'].items()}
    messages.update(COMMUNITY_ERRORS.get(lang, {}))
    return messages


def get_error_message(key: str, lang: Language | None = None, **kwargs) -> str:
    """Get translated error message by key, or the key if it is not found.

    ``lang=None`` means the default language, not the request's. *kwargs* are
    interpolated.
    """
    if lang is None:
        lang = get_default_language()

    messages = _messages_for(lang)
    if key not in messages:
        # The reader sees the bare key; this warning is the only record of the
        # missing catalogue row.
        logger.warning('Error message key missing from the catalogue: %s', key)
    msg = messages.get(key, key)
    return _fill(msg, kwargs) if kwargs else msg


@functools.lru_cache(maxsize=32)
def _plural_category(lang: Language, count: int) -> str:
    """The CLDR plural category *count* falls in for *lang*: 'one', 'few', …"""
    return Locale.parse(lang).plural_form(count)


def get_plural_error_message(
    key: str, count: int, /, lang: Language | None = None, **kwargs
) -> str:
    """Get a translated error message whose counted noun agrees with *count*.

    ``<key>_<category>`` rows hold CLDR plural forms (``_one``, ``_few``); the base
    key covers any category without one. *count* only picks the row: the sentence
    interpolates *kwargs*, and *key* and *count* are positional-only, so it may
    have its own ``{count}``.
    """
    if lang is None:
        lang = get_default_language()

    plural_key = f'{key}_{_plural_category(lang, count)}'
    resolved = plural_key if plural_key in _messages_for(lang) else key
    return get_error_message(resolved, lang, **kwargs)


async def get_lang_from_header(
    accept_language: Annotated[str | None, Header(alias='Accept-Language')] = None,
) -> Language:
    """Dependency to extract language from Accept-Language header."""
    return get_language_from_accept_header(accept_language)


_current_lang: ContextVar[Language | None] = ContextVar('current_lang', default=None)


def set_current_lang(lang: Language) -> None:
    _current_lang.set(lang)


def get_current_lang() -> Language:
    """The language set for this context, else the default."""
    return _current_lang.get() or get_default_language()


#: Languages that write the decimal mark as a comma, read from CLDR so a new
#: language needs no hand list.
_COMMA_DECIMAL_LANGUAGES = frozenset(
    language for language in SUPPORTED_LANGUAGES if get_decimal_symbol(language) == ','
)


def writes_decimal_comma(lang: str) -> bool:
    """Whether *lang* (``pl`` or a regional ``pl-PL``) writes ``2,5`` rather than ``2.5``."""
    return lang.split('-')[0].split('_')[0] in _COMMA_DECIMAL_LANGUAGES


def stated_quantity(quantity: Decimal, lang: Language | None = None) -> str:
    """The quantity as a refusal states it, matching the screen's numbers.

    Trailing zeros are dropped (``2.000`` is "2"), a whole number is never in
    scientific notation (``1E+1``), and the decimal mark follows the language.
    Interpolate this into sentences, never the raw ``Decimal``.
    """
    if lang is None:
        lang = get_current_lang()
    stated = format(quantity.normalize(), 'f')
    if lang in _COMMA_DECIMAL_LANGUAGES:
        stated = stated.replace('.', ',')
    return stated


def get_unit_label(symbol: str, lang: Language | None = None) -> str:
    """The unit's label in *lang* — a piece is "szt." in a Polish session.

    Mirrors the frontend's ``units.*`` (:mod:`app.i18n._units`); an unknown symbol,
    such as an organization's own unit, is returned unchanged.
    """
    if lang is None:
        lang = get_current_lang()

    labels: dict[str, str] = {
        k: str(v) for k, v in UNIT_LABELS.get(lang, UNIT_LABELS['en']).items()
    }
    return labels.get(symbol, symbol)


def get_partner_type_label(partner_type: str, lang: Language | None = None) -> str:
    """The partner type in *lang* — ``SUPPLIER`` is "Dostawca" in a Polish session.

    An unknown value is returned unchanged.
    """
    if lang is None:
        lang = get_current_lang()
    labels = PARTNER_TYPE_LABELS.get(lang, PARTNER_TYPE_LABELS['en'])
    return labels.get(partner_type, partner_type)


def get_shopping_label(key: str, lang: Language | None = None) -> str:
    """Get translated shopping label by key, or the key if it is not found.

    ``lang=None`` means the current context language.
    """
    if lang is None:
        lang = get_current_lang()

    labels: dict[str, str] = {
        k: str(v) for k, v in SHOPPING_LABELS.get(lang, SHOPPING_LABELS['en']).items()
    }
    return labels.get(key, key)
