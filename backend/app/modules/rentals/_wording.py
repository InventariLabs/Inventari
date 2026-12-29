"""Money and counted time as the printed papers and e-mails word them."""

from __future__ import annotations

from decimal import Decimal

from babel import Locale
from babel.numbers import format_currency, format_decimal

#: One, few and many forms by language; a language without "few" reads "other".
_UNITS: dict[str, dict[str, dict[str, str]]] = {
    'en': {
        'months': {'one': 'month', 'other': 'months'},
        'weeks': {'one': 'week', 'other': 'weeks'},
        'days': {'one': 'day', 'other': 'days'},
        'hours': {'one': 'hour', 'other': 'hours'},
        'further': {'one': 'further', 'other': 'further'},
    },
    'pl': {
        'months': {'one': 'miesiąc', 'few': 'miesiące', 'other': 'miesięcy'},
        'weeks': {'one': 'tydzień', 'few': 'tygodnie', 'other': 'tygodni'},
        'days': {'one': 'doba', 'few': 'doby', 'other': 'dób'},
        'hours': {'one': 'godzina', 'few': 'godziny', 'other': 'godzin'},
        'further': {'one': 'kolejna', 'few': 'kolejne', 'other': 'kolejnych'},
    },
    'de': {
        'months': {'one': 'Monat', 'other': 'Monate'},
        'weeks': {'one': 'Woche', 'other': 'Wochen'},
        'days': {'one': 'Tag', 'other': 'Tage'},
        'hours': {'one': 'Stunde', 'other': 'Stunden'},
        'further': {'one': 'weiterer', 'other': 'weitere'},
    },
    'fr': {
        'months': {'one': 'mois', 'other': 'mois'},
        'weeks': {'one': 'semaine', 'other': 'semaines'},
        'days': {'one': 'jour', 'other': 'jours'},
        'hours': {'one': 'heure', 'other': 'heures'},
        'further': {'one': 'supplémentaire', 'other': 'supplémentaires'},
    },
    'es': {
        'months': {'one': 'mes', 'other': 'meses'},
        'weeks': {'one': 'semana', 'other': 'semanas'},
        'days': {'one': 'día', 'other': 'días'},
        'hours': {'one': 'hora', 'other': 'horas'},
        'further': {'one': 'adicional', 'other': 'adicionales'},
    },
    'pt': {
        'months': {'one': 'mês', 'other': 'meses'},
        'weeks': {'one': 'semana', 'other': 'semanas'},
        'days': {'one': 'dia', 'other': 'dias'},
        'hours': {'one': 'hora', 'other': 'horas'},
        'further': {'one': 'adicional', 'other': 'adicionais'},
    },
}


def _count(lang: str, unit: str, count: int) -> str:
    words = _UNITS.get(lang, _UNITS['en'])
    form = Locale(lang if lang in _UNITS else 'en').plural_form(count)
    return f'{count} {words[unit].get(form, words[unit]["other"])}'


def counted_text(counted: dict, lang: str) -> str:
    """``1 week + 3 days``; ``1 day + 2 further`` where further days cost less."""
    months, weeks, days = (counted.get(name, 0) for name in ('months', 'weeks', 'days'))
    if counted.get('further') and not months and not weeks and days > 1:
        return f'{_count(lang, "days", 1)} + {_count(lang, "further", days - 1)}'
    parts = [
        _count(lang, unit, counted.get(unit, 0))
        for unit in ('months', 'weeks', 'days', 'hours')
        if counted.get(unit)
    ]
    return ' + '.join(parts)


def money_text(amount: Decimal | str, currency: str | None, lang: str) -> str:
    value = Decimal(amount)
    if not currency:
        return format_decimal(value, format='#,##0.00', locale=lang)
    return format_currency(value, currency, locale=lang)
