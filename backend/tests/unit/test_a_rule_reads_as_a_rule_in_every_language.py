"""A refusal that says "must" in English states a rule in every maintained language.

A translation that drops the obligation ("the new return is later") tells the
reader that the refused value is fine.
"""

import re

import pytest

from app.i18n import ERRORS, MAINTAINED_LANGUAGES

#: The ways each language states a rule: an obligation, a limit or a prohibition.
RULE_WORDS: dict[str, str] = {
    'pl': r'musi|muszą|musisz|trzeba|może|można|wymaga|dozwolone',
    'de': r'muss|müssen|darf|dürfen',
    'fr': r'doit|doivent|devez|faut|peut|peuvent',
    'es': r'debe|deben|debes|hay que|puede|pueden',
    'pt': r'deve|devem|precisa|precisam|tem de|têm de|pode|podem',
}


@pytest.mark.parametrize(
    'language', [language for language in MAINTAINED_LANGUAGES if language != 'en']
)
def test_a_must_message_keeps_its_obligation(language: str) -> None:
    rule = re.compile(rf'\b({RULE_WORDS[language]})\b', re.IGNORECASE)
    musts = [
        key
        for key, text in ERRORS['en'].items()
        if re.search(r'\bmust\b', text, re.IGNORECASE)
    ]
    assert musts
    stated_as_fact = {
        key: ERRORS[language][key]
        for key in musts
        if not rule.search(ERRORS[language][key])
    }
    assert stated_as_fact == {}
