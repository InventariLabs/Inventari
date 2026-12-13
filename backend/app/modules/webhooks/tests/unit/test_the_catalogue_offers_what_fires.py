"""The webhook catalogue offers only events something emits.

``item.transferred``, ``item.deactivated`` and ``item.status_changed`` stand in
``SystemEvent`` and the payload registry as part of the core contract, and
nothing in the codebase emits them. The catalogue offered all three, with
descriptions, so an administrator could subscribe an endpoint that would never
receive a delivery and read as healthy forever.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.i18n import MAINTAINED_LANGUAGES, Language
from app.modules.webhooks.schemas import (
    NEVER_EMITTED,
    WebhookEndpointCreate,
    valid_event_types,
)

pytestmark = pytest.mark.unit

#: For each maintained language, the phrase that says stock was taken in part
#: or in full, and the phrase that says the payload carries what is left.
_TAKEN_AND_LEFT: dict[Language, tuple[str, str]] = {
    'en': ('part or all', 'what is left'),
    'pl': ('częściowo lub całkowicie', 'pozostał'),
    'de': ('teilweise oder ganz', 'verbleibende'),
    'fr': ('en partie ou en totalité', 'restant'),
    'es': ('en parte o del todo', 'queda'),
    'pt': ('em parte ou no total', 'resta'),
}


@pytest.mark.parametrize('name', sorted(NEVER_EMITTED))
def test_a_name_nothing_emits_is_not_offered(name: str) -> None:
    assert name not in valid_event_types()


@pytest.mark.parametrize('name', sorted(NEVER_EMITTED))
def test_a_new_subscription_to_it_is_refused(name: str) -> None:
    with pytest.raises(ValidationError):
        WebhookEndpointCreate(
            name='Never fires',
            url='https://example.com/hook',
            event_types=[name],
        )


def test_the_neighbours_that_do_fire_stay() -> None:
    offered = valid_event_types()
    assert {'item.moved', 'item.used', 'item.disposed', 'item.updated'} <= offered


def test_use_and_disposition_say_stock_was_taken_and_what_is_left() -> None:
    """Both events fire on a partial reduction, so neither may read as "empty".

    The payload carries the quantity taken; the item's own quantity is what
    remains. An automation subscribed to "used up" acted after every spoonful.
    """
    from app.modules.webhooks.router import _describe

    for event_type in ('item.used', 'item.disposed'):
        description = _describe(event_type).lower()
        assert 'part or all' in description
        assert 'left' in description
        assert 'used up' not in description


def test_every_maintained_language_words_the_two_events() -> None:
    """The catalogue is read in the request's language, and all six are maintained.

    A key present in every language file passes the parity gates even when a
    translation still says the old "used up"; this compares the sentences
    themselves.
    """
    assert set(_TAKEN_AND_LEFT) == set(MAINTAINED_LANGUAGES)


@pytest.mark.parametrize('language', sorted(_TAKEN_AND_LEFT))
def test_the_catalogue_says_stock_was_taken_and_what_is_left(
    language: Language,
) -> None:
    from app.i18n.service import get_current_lang, set_current_lang
    from app.modules.webhooks.router import _describe

    taken, left = _TAKEN_AND_LEFT[language]
    previous = get_current_lang()
    try:
        set_current_lang(language)
        for event_type in ('item.used', 'item.disposed'):
            description = _describe(event_type).lower()
            assert taken in description, (language, event_type)
            assert left in description, (language, event_type)
    finally:
        set_current_lang(previous)


def test_nothing_in_the_codebase_emits_them() -> None:
    """The list is a fact about the code, so a new emitter has to retire it.

    Every emission names its event through ``SystemEvent`` or the wire string;
    a module that starts emitting one of these takes it off the list here.
    """
    import pathlib
    import re

    app_dir = pathlib.Path(__file__).resolve().parents[4]
    members = {'ITEM_TRANSFERRED', 'ITEM_DEACTIVATED', 'ITEM_STATUS_CHANGED'}
    pattern = re.compile(
        r'emit\w*\([^)]*?(?:SystemEvent\.(?:'
        + '|'.join(members)
        + r')|[\'"](?:'
        + '|'.join(re.escape(n) for n in NEVER_EMITTED)
        + r')[\'"])',
        re.DOTALL,
    )
    emitters = [
        str(path.relative_to(app_dir))
        for path in app_dir.rglob('*.py')
        if '/tests/' not in str(path) and pattern.search(path.read_text('utf-8'))
    ]
    assert emitters == []
