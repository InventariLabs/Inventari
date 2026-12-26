"""The Sales and Order link chapters quote the words their screens show.

A reader follows the guide with the app open. Every control the two chapters
print in bold is looked up in the English catalogs of the two modules, so a
rename fails here instead of sending the reader to a word no screen has. Each
job a seller or a customer has to do keeps its section with the controls that
do it, and the chapters a reader meets first point to these two.

Where a control does less than its name suggests, the section says so: what it
leaves out, what still has to be pressed and how far it reaches.

The numbers in the guide are checked too: Contents lists every chapter under
its own number, and a "chapter 10" or a "(16.8)" names a heading that is there.
"""

from __future__ import annotations

import json
import os
import re
from functools import cache
from pathlib import Path

import pytest

from app.modules.order_link._days import DAYS_AHEAD
from app.modules.order_link._visit import RESEND_EVERY, RESEND_WINDOW

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_GUIDE = _REPO_ROOT / 'docs' / 'USER_GUIDE.md'
_FRONTEND = _REPO_ROOT / 'frontend' / 'src'

_CATALOGS = {
    'sales': _FRONTEND / 'modules/sales/i18n/en.json',
    'order_link': _FRONTEND / 'modules/order_link/i18n/en.json',
    'launcher': _FRONTEND / 'modules/launcher/i18n/en.json',
    'purchase_orders': _FRONTEND / 'modules/purchase_orders/i18n/en.json',
    'warehouse': _FRONTEND / 'modules/warehouse/i18n/en.json',
    'partners': _FRONTEND / 'modules/partners/i18n/en.json',
    'common': _FRONTEND / 'i18n/locales/en/common.json',
    'partners': _FRONTEND / 'modules/partners/i18n/en.json',
}

#: Labels the two chapters quote from a screen of another module.
_ELSEWHERE = {
    'Warehouse': ('warehouse', 'launcher.title'),
    'Partners': ('common', 'navigation.partners'),
    'Activate': ('partners', 'actions.activate'),
    'Purchase Orders': ('purchase_orders', 'launcher.title'),
    'AI connections': ('common', 'settings.tabs.ai'),
    'Save': ('common', 'actions.save'),
    'Add customer': ('partners', 'actions.addCustomer'),
}

#: Bold words that open a paragraph of the guide's own prose.
_PROSE_EMPHASIS = frozenset(
    {
        "Where a line's price comes from",
        'From the order',
        'From the warehouse',
        'From a sheet',
        'Order',
        'Repeat an order',
        'Follow it',
        'Change their mind',
        'Download the documents',
    }
)

#: Words the chapters print in italics: a price's source, a document's state,
#: and buttons the screen completes with a quantity or a name (``…``).
_ITALICS = {
    "customer's own price": ('sales', 'lines.source.customer'),
    'price list: …': ('sales', 'lines.source.list_row'),
    'base price': ('sales', 'lines.source.base'),
    'typed by hand': ('sales', 'lines.source.typed'),
    'Reserved, waiting for approval': ('sales', 'documents.waiting_approval'),
    'Find a source for …': ('sales', 'promise.find'),
    'Order … from a supplier': ('sales', 'promise.order'),
    'Only …': ('sales', 'supply.only'),
    '… waits for stock': ('sales', 'supply.backorder'),
}

#: What the reader has to be able to do, and the controls that do it.
_JOBS = {
    '### 16.1 ': ('To do', 'To pay now', 'Standing orders that need you'),
    '### 16.2 ': ('New order', 'Add a product', 'Save as offer', 'Save and confirm'),
    '### 16.3 ': ('Confirm', 'Reserve what is there now'),
    '### 16.4 ': ('Plan a run', 'Promise', 'Withdraw promise'),
    '### 16.5 ': (
        'Hand over the order',
        'Partly shipped',
        'Partly picked up',
        'Picked up',
        'Close the order',
    ),
    '### 16.6 ': ('Record a payment', 'Owed now', 'Balance to return'),
    '### 16.7 ': ('Record a return', 'Reason for the return', 'Record the return'),
    '### 16.8 ': ('New standing order', 'Every', 'Next order on'),
    '### 16.9 ': ('Base prices', "A customer's prices", 'Add a list', 'Add price'),
    '### 16.10 ': ('From a message', 'Read the message', 'Not matched to a product'),
    '### 16.11 ': (
        'Check and confirm',
        'Waits for stock',
        'Remove line',
        'Confirm and reserve',
        'Refuse',
    ),
    '### 16.12 ': ('Sales before tax', 'Margin', 'By product', 'By customer'),
    '### 17.1 ': ('Issue and copy', 'Issue and send', 'Issue a link'),
    '### 17.2 ': ('Send link', 'New link', 'Switch off', 'Issue a new link'),
    '### 17.3 ': (
        'Offer',
        'Wanted day',
        'Send order',
        'Send the changed order',
        'Withdraw order',
        'Yes, withdraw',
    ),
    '### 17.4 ': ('To confirm', 'E-mail to', 'Save'),
    '### 17.5 ': ('Days to prepare', 'Cutoff hour', 'Delivery days', 'Save'),
}

_DELIVERY_DAYS_OFFERED = re.search(
    r'count = (\d+),',
    (_FRONTEND / 'modules/order_link/lib/wanted.ts').read_text(encoding='utf-8'),
)

#: What a reader would get wrong without being told, by section.
_LIMITS = {
    '### 16.2 ': ('add its services and fees again yourself',),
    '### 16.3 ': ('confirmed without a delivery',),
    '### 16.6 ': ('an order you closed or cancelled', 'with goods returned'),
    '### 16.7 ': ('one document for each shipment', 'Open each of them'),
    '### 16.8 ': ('needs a price for this customer first',),
    '### 16.11 ': ('keeps at least one line', 'Where none is there'),
    '### 16.12 ': ("each customer's number of orders, sales and margin in percent",),
    '### 17.3 ': (
        'nothing changes until they press',
        'the link you replaced last',
        f'for {RESEND_WINDOW.days} days after the replacement',
        'can e-mail that customer',
        'once a day',
    ),
    '### 17.5 ': (
        f'at most {_DELIVERY_DAYS_OFFERED[1]} delivery days',
        f'more than {DAYS_AHEAD} days after',
        'takes effect until you press',
    ),
}

_BOLD = re.compile(r'\*\*(.+?)\*\*', re.S)
_ITALIC = re.compile(r'(?<!\*)\*([^*]+)\*(?!\*)')
_IMAGE = re.compile(r'!\[[^\]]*\]\([^)]+\)')
_CHAPTER = re.compile(r'^## (\d+)\. (.+)$', re.M)
_SECTION = re.compile(r'^### (\d+\.\d+) ', re.M)
_CONTENTS = re.compile(r'^(\d+)\. \[(.+?)\]\(#(.+?)\)$', re.M)


@cache
def _guide() -> str:
    return _GUIDE.read_text(encoding='utf-8')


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


def _texts(node: object) -> set[str]:
    if isinstance(node, dict):
        return {text for child in node.values() for text in _texts(child)}
    return {node.rstrip('.')} if isinstance(node, str) else set()


def _elided(text: str) -> str:
    """A screen's template as the guide prints it: ``…`` for what it fills in."""
    return re.sub(r'\{\{\w+\}\}', '…', text)


def _section(start: str, end: str) -> str:
    beginning = _guide().index(start)
    return _guide()[beginning : _guide().index(end, beginning + 1)]


def _chapters() -> str:
    """Both chapters, without the pictures: an alt text is not a label."""
    return _IMAGE.sub('', _section('## 16. Sales', '## 18. Key ideas'))


def _labels(markdown: str) -> set[str]:
    """Every bold label; a menu path (``Sales → Prices``) is its segments."""
    return {
        part.strip().rstrip('.')
        for match in _BOLD.finditer(markdown)
        for part in re.sub(r'\s+', ' ', match.group(1)).split('→')
    } - {''}


def test_every_bold_label_of_the_two_chapters_is_on_a_screen() -> None:
    catalogs = _texts(_catalog('sales')) | _texts(_catalog('order_link'))
    shown = {_elided(text) for text in catalogs}
    unknown = sorted(
        _labels(_chapters()) - shown - set(_ELSEWHERE) - set(_PROSE_EMPHASIS)
    )
    assert not unknown, (
        'chapters 16 and 17 print these in bold and no Sales or Order link '
        f'screen shows them: {unknown}'
    )


def test_the_labels_taken_from_other_screens_are_theirs() -> None:
    wrong = [
        f'{label!r}: {catalog}:{key} says {_value(catalog, key)!r}'
        for label, (catalog, key) in _ELSEWHERE.items()
        if _value(catalog, key) != label
    ]
    assert not wrong, '; '.join(wrong)


def test_the_words_in_italics_are_the_screens() -> None:
    prose = re.sub(r'\s+', ' ', _BOLD.sub('', _chapters()))
    italics = set(_ITALIC.findall(prose))
    shown = {words: _elided(_value(*where)) for words, where in _ITALICS.items()}
    assert shown == {words: words for words in _ITALICS}
    assert italics == set(_ITALICS)


@pytest.mark.parametrize('heading', list(_JOBS))
def test_each_job_has_a_section_that_names_its_controls(heading: str) -> None:
    section = _section(heading, '\n#')
    missing = [label for label in _JOBS[heading] if label not in _labels(section)]
    assert not missing, f'section {heading.strip("# ")} does not name: {missing}'


@pytest.mark.parametrize('heading', list(_LIMITS))
def test_each_section_says_how_far_its_controls_reach(heading: str) -> None:
    section = re.sub(r'\s+', ' ', _section(heading, '\n#').replace('**', ''))
    missing = [words for words in _LIMITS[heading] if words not in section]
    assert not missing, f'section {heading.strip("# ")} does not say: {missing}'


def test_the_page_offers_a_resend_once_a_day() -> None:
    assert RESEND_EVERY.days == 1


def test_the_chapters_a_reader_meets_first_point_to_the_two() -> None:
    start = _section('### 1.3 ', '\n## ')
    assert _value('common', 'commandPalette.newOrder') in _labels(start)
    assert _value('launcher', 'launcher.takeOrder') in _labels(start)
    assert 'chapter 16' in start

    partners = _section('## 13. ', '\n## ')
    assert {
        _value('sales', 'navigation.title'),
        _value('order_link', 'tab.title'),
    } <= _labels(partners)
    assert '(16.8)' in partners and '(17.1)' in partners


def test_contents_lists_every_chapter_under_its_number() -> None:
    listed = [
        (number, title, anchor)
        for number, title, anchor in _CONTENTS.findall(
            _section('## Contents', '\n---\n')
        )
    ]
    chapters = [
        (
            number,
            title,
            re.sub(r'[^\w\- ]', '', f'{number}. {title}'.lower()).replace(' ', '-'),
        )
        for number, title in _CHAPTER.findall(_guide())
    ]
    assert listed == chapters
    assert [int(number) for number, _, _ in chapters] == list(
        range(1, len(chapters) + 1)
    )


def test_every_number_a_reader_is_sent_to_is_a_heading() -> None:
    chapters = {number for number, _ in _CHAPTER.findall(_guide())}
    sections = set(_SECTION.findall(_guide()))
    sent = set(re.findall(r'\bchapter\s+(\d+)\b', _guide()))
    named = set(re.findall(r'(?:\bsection\s+|\()(\d+\.\d+)\b(?!\s*\w)', _guide()))
    assert not sent - chapters, f'no such chapter: {sorted(sent - chapters)}'
    assert not named - sections, f'no such section: {sorted(named - sections)}'
