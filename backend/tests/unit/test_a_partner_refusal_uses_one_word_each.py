"""A partner is named as the screen names it: a role word or one generic word.

The receive and issue screens call the record a partner, a supplier or a
customer. A Polish refusal that still said "kontrahent" put a fourth name for
the same record beside a field labelled "Partner" or "Dostawca"; the whole
Polish catalog now shares the screens' generic word, and every maintained
language is held to one word where the role is unknown.
"""

from __future__ import annotations

import pytest

from app.i18n import ERRORS
from app.i18n._types import MAINTAINED_LANGUAGES
from app.modules.warehouse._pdf_labels import _LABELS_PL
from app.modules.warehouse._register_csv_words import _HEADERS_PL

pytestmark = pytest.mark.unit

GENERIC_WORD = {
    'en': 'partner',
    'pl': 'partner',
    'de': 'partner',
    'fr': 'partenaire',
    'es': 'socio',
    'pt': 'parceiro',
}

COMPETING_WORD = {
    'en': 'counterpart',
    'pl': 'kontrahent',
    'de': 'geschäftspartner',
    'fr': 'contrepartie',
    'es': 'contraparte',
    'pt': 'contraparte',
}

GENERIC_KEYS = [
    'partner_not_found',
    'partner_name_exists',
    'partner_code_exists',
    'partner_delete_open_purchase_orders',
    'partner_import_name_missing',
    'partner_import_duplicate',
    'partner_import_company_missing',
    'document_type_requires_partner',
    'partner_has_no_email',
    'po_email_invalid_address',
    'po_partner_inactive',
    'po_partner_not_supplier',
    'document_partner_tax_id_required',
    'invalid_partner_type',
    'document_partner_must_be_supplier_or_manufacturer',
    'document_partner_must_be_customer_or_supplier',
    'rental_booking_needs_one_borrower',
]

ROLE_WORDS = {
    'en': {'supplier': 'supplier', 'customer': 'customer'},
    'pl': {'supplier': 'dostawc', 'customer': 'klient'},
    'de': {'supplier': 'lieferant', 'customer': 'kunde'},
    'fr': {'supplier': 'fournisseur', 'customer': 'client'},
    'es': {'supplier': 'proveedor', 'customer': 'cliente'},
    'pt': {'supplier': 'fornecedor', 'customer': 'cliente'},
}

ROLE_KEYS = {
    'supplier': ['po_has_no_partner'],
    'customer': ['sales_tax_id_required'],
}


@pytest.mark.parametrize('lang', MAINTAINED_LANGUAGES)
def test_a_partner_refusal_uses_the_screens_generic_word(lang):
    for key in GENERIC_KEYS:
        text = str(ERRORS[lang][key]).casefold()
        assert COMPETING_WORD[lang] not in text, (lang, key)
        assert GENERIC_WORD[lang] in text, (lang, key)


@pytest.mark.parametrize('lang', MAINTAINED_LANGUAGES)
@pytest.mark.parametrize(('role', 'keys'), ROLE_KEYS.items())
def test_a_role_that_is_known_is_named_in_words(lang, role, keys):
    for key in keys:
        text = str(ERRORS[lang][key]).casefold()
        assert ROLE_WORDS[lang][role] in text, (lang, key)


def test_the_polish_catalog_never_calls_a_partner_a_kontrahent():
    stale = {
        key: text
        for key, text in ERRORS['pl'].items()
        if 'kontrahent' in str(text).casefold()
    }
    assert stale == {}


def test_the_polish_receipt_and_issue_print_the_screens_word():
    # The printed document and the register's file are part of the same flow:
    # their labels named the record a third time while the screen said
    # "Partner"/"Dostawca"/"Klient".
    assert _LABELS_PL['partner'] == 'Partner'
    assert _LABELS_PL['supplier'] == 'Dostawca'
    assert _LABELS_PL['customer'] == 'Klient'
    assert 'Partner' in _HEADERS_PL
    assert 'Kontrahent' not in _HEADERS_PL
