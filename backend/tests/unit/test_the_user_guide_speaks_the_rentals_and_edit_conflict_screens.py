"""The guide's 0.14 additions quote the words their screens show.

A reader follows the guide with the app open. The Rentals chapter names the
Kits view and the return form's per-unit choice, the partner chapter names the
tab Rentals adds, and the paragraph on two people editing names the button that
loads the saved copy. Each label is read from the English catalog its screen
uses, so a rename fails here instead of sending the reader to a word no screen
shows. The conflict paragraph says what a person does, in two sentences.
"""

from __future__ import annotations

import json
import os
import re
from functools import cache
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_GUIDE = _REPO_ROOT / 'docs' / 'USER_GUIDE.md'

#: The English catalogs the labels quoted here come from: the Rentals screens,
#: the common button, the product form and the document form.
_CATALOGS = {
    'rentals': _REPO_ROOT / 'frontend/src/modules/rentals/i18n/en.json',
    'common': _REPO_ROOT / 'frontend/src/i18n/locales/en/common.json',
    'items': _REPO_ROOT / 'frontend/src/i18n/locales/en/items.json',
    'warehouse': _REPO_ROOT / 'frontend/src/modules/warehouse/i18n/en.json',
}


@cache
def _catalog(name: str) -> dict:
    return json.loads(_CATALOGS[name].read_text(encoding='utf-8'))


def _value(catalog: str, key: str) -> str:
    node: object = _catalog(catalog)
    for part in key.split('.'):
        assert isinstance(node, dict) and part in node, f'{catalog} has no key {key}'
        node = node[part]
    assert isinstance(node, str), f'{catalog}:{key} is not a string'
    return node


def _section(markdown: str, start: str, end: str) -> str:
    beginning = markdown.index(start)
    return markdown[beginning : markdown.index(end, beginning)]


def _quoted_labels(chapter: str, labels: dict[str, tuple[str, str]]) -> list[str]:
    """The quoted labels that are missing, or whose catalog value differs."""
    wrong: list[str] = []
    for label, (catalog, key) in labels.items():
        value = _value(catalog, key)
        if key.endswith('_other'):
            value = value.replace('{{count}}', '2')
        if f'**{label}**' not in chapter:
            wrong.append(f'{label!r}: not quoted')
        elif value != label:
            wrong.append(f'{label!r}: {catalog}:{key} says {value!r}')
    return wrong


def test_the_rentals_chapter_names_the_kits_view_and_the_return_form() -> None:
    guide = _GUIDE.read_text(encoding='utf-8')
    chapter = _section(guide, '### 9.6 Rentals', '## 10. Warehouse')
    wrong = _quoted_labels(
        chapter,
        {
            'Today': ('rentals', 'tabs.today'),
            'Calendar': ('rentals', 'tabs.calendar'),
            'Bookings': ('rentals', 'tabs.bookings'),
            'Kits': ('rentals', 'tabs.kits'),
            'Service blocks': ('rentals', 'tabs.blocks'),
            'New kit': ('rentals', 'kits.new'),
            'Name': ('rentals', 'kits.name'),
            'Members': ('rentals', 'kits.members'),
            'Unit': ('rentals', 'kits.memberKind.asset'),
            'Model': ('rentals', 'kits.memberKind.model'),
            'Quantity': ('rentals', 'kits.quantity'),
            'Code': ('rentals', 'kits.code'),
            'Stays out — not returned now': ('rentals', 'detail.staysOut'),
            'Return 2 units': ('rentals', 'detail.returnSelected_other'),
        },
    )
    assert not wrong, (
        'the Rentals chapter quotes labels its screens do not show: ' + '; '.join(wrong)
    )


def test_the_partner_chapter_names_the_rentals_tab_it_adds() -> None:
    guide = _GUIDE.read_text(encoding='utf-8')
    chapter = _section(
        guide, '## 13. Partners and approvals', '## 14. Settings and administration'
    )
    wrong = _quoted_labels(
        chapter,
        {
            'Rentals': ('rentals', 'navigation.title'),
            'Rental history': ('rentals', 'history.partnerTitle'),
            'View all bookings': ('rentals', 'history.viewAll'),
        },
    )
    assert not wrong, (
        'the partner chapter quotes labels the Rentals tab does not show: '
        + '; '.join(wrong)
    )


def test_the_conflict_paragraph_says_what_to_do_in_two_sentences() -> None:
    guide = _GUIDE.read_text(encoding='utf-8')
    start = guide.index('**Two people editing.**')
    paragraph = guide[start:].split('\n\n', 1)[0]
    prose = re.sub(r'\s+', ' ', paragraph)
    body = prose.removeprefix('**Two people editing.** ').strip()

    assert len(re.findall(r'[.!?](?=\s|$)', body)) == 2, (
        f'the paragraph says what a person does in two sentences: {prose!r}'
    )
    assert 'Press **Refresh**' in prose
    assert _value('common', 'actions.refresh') == 'Refresh'
    assert 'your changes stay in the fields you edited' in prose
    assert 'what you entered in this form is not saved' in prose
    for catalog, key in (
        ('items', 'messages.changedMeanwhile'),
        ('warehouse', 'errors.changedMeanwhile'),
    ):
        message = _value(catalog, key)
        assert 'while you were editing' in message
        assert 'Refresh' in message
