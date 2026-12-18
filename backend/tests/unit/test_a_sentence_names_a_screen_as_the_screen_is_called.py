"""A sentence that sends the reader to a screen names it as the menu does.

In each language the path is the module's name and the tab's label, and a button
or a field the sentence quotes carries the label it has there. The labels live
in the frontend catalogs, so they are read from the checkout. A community
language answers a server message it has not translated yet in English, which
names the English screen; the check applies to its own translation once it has
one.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from app.i18n._types import COMMUNITY_LANGUAGES
from app.i18n.service import SUPPORTED_LANGUAGES, get_error_message

pytestmark = pytest.mark.unit

SOURCE = Path(os.environ.get('INVENTARI_REPO_ROOT', Path(__file__).parents[3]))
SOURCE = SOURCE / 'frontend' / 'src'


def _label(catalog: str, lang: str, key: str) -> str:
    path = SOURCE / catalog.format(lang=lang)
    node = json.loads(path.read_text(encoding='utf-8'))
    for part in key.split('.'):
        node = node[part]
    return str(node)


def _warehouse(lang: str, key: str) -> str:
    return _label('modules/warehouse/i18n/{lang}.json', lang, key)


def _screen(lang: str, tab: str) -> str:
    module = _label('i18n/locales/{lang}/modules.json', lang, 'modules.warehouse.name')
    return f'{module} → {_warehouse(lang, f"navigation.{tab}")}'


def _server_sentence(key: str, lang: str, **params: str) -> str:
    """The server's message in *lang*, or a skip while a community language
    still answers it in English."""
    sentence = get_error_message(key, lang, **params)
    if lang in COMMUNITY_LANGUAGES and sentence == get_error_message(
        key, 'en', **params
    ):
        pytest.skip(f'{lang} answers {key} in English until it translates it')
    return sentence


@pytest.mark.parametrize('lang', SUPPORTED_LANGUAGES)
@pytest.mark.parametrize(
    'key',
    [
        'document_partner_tax_id_required',
        'document_partner_tax_id_required_supplier',
        'document_partner_tax_id_required_customer',
    ],
)
def test_the_tax_id_refusal_names_the_screen_and_the_switch(lang, key):
    sentence = _server_sentence(key, lang, name='Acme')

    assert _screen(lang, 'configuration') in sentence
    assert _warehouse(lang, 'profile.requirePartnerTaxId') in sentence


@pytest.mark.parametrize('lang', SUPPORTED_LANGUAGES)
def test_the_quarantine_refusal_names_the_screen(lang):
    sentence = _server_sentence('receipt_needs_quarantine_location', lang)

    assert _screen(lang, 'configuration') in sentence


@pytest.mark.parametrize(
    ('module', 'key'),
    [
        ('approvals', 'workflows.gatesDocuments'),
        ('warehouse', 'templates.builtInNote'),
        ('warehouse', 'permissions.manageDesc'),
    ],
)
@pytest.mark.parametrize('lang', SUPPORTED_LANGUAGES)
def test_a_screen_text_that_sends_to_the_configuration_names_it(lang, module, key):
    sentence = _label(f'modules/{module}/i18n/{{lang}}.json', lang, key)

    assert _screen(lang, 'configuration') in sentence


@pytest.mark.parametrize('lang', SUPPORTED_LANGUAGES)
def test_the_renumbering_offer_names_the_screen_and_the_button(lang):
    sentence = _label(
        'modules/launcher/i18n/{lang}.json', lang, 'workspace.renumberOffer'
    )

    assert _screen(lang, 'codesAndLabels') in sentence
    assert _warehouse(lang, 'putaway.locations.codes.renumber') in sentence
