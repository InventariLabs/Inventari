from collections.abc import Mapping

from app.i18n._email_content import (
    INVITATION_EMAIL_CONTENT,
    PASSWORD_RESET_EMAIL_CONTENT,
    REGISTRATION_EMAIL_CONTENT,
    InvitationEmailContent,
    PasswordResetEmailContent,
    RegistrationEmailContent,
    get_invitation_email_content,
    get_password_reset_email_content,
    get_registration_email_content,
)
from app.i18n._errors_de import ERRORS_DE
from app.i18n._errors_en_pl import ERRORS_EN_PL
from app.i18n._errors_es import ERRORS_ES
from app.i18n._errors_fr import ERRORS_FR
from app.i18n._errors_pt import ERRORS_PT
from app.i18n._partner_types import PARTNER_TYPE_LABELS
from app.i18n._shopping import SHOPPING_LABELS
from app.i18n._types import (
    MAINTAINED_LANGUAGES,
    SUPPORTED_LANGUAGES,
    ErrorMessages,
    Language,
    ShoppingLabels,
    UnitLabels,
)
from app.i18n._units import UNIT_LABELS

#: Where each maintained language's error catalog lives. ``ERRORS`` is built from
#: ``MAINTAINED_LANGUAGES``, so a language without a row fails at import, naming it,
#: instead of serving raw keys.
_CATALOGS: dict[Language, ErrorMessages] = {
    'en': ERRORS_EN_PL['en'],
    'pl': ERRORS_EN_PL['pl'],
    'de': ERRORS_DE,
    'fr': ERRORS_FR,
    'es': ERRORS_ES,
    'pt': ERRORS_PT,
}

ERRORS: dict[Language, ErrorMessages] = {
    language: _CATALOGS[language] for language in MAINTAINED_LANGUAGES
}

#: The community languages' catalogs, partial: ``app.i18n.service`` answers a missing
#: key in English. Every community language has an entry, empty if need be.
COMMUNITY_ERRORS: dict[Language, Mapping[str, str]] = {'ru': {}}

__all__ = [
    'COMMUNITY_ERRORS',
    'ERRORS',
    'INVITATION_EMAIL_CONTENT',
    'InvitationEmailContent',
    'MAINTAINED_LANGUAGES',
    'Language',
    'PASSWORD_RESET_EMAIL_CONTENT',
    'PasswordResetEmailContent',
    'REGISTRATION_EMAIL_CONTENT',
    'RegistrationEmailContent',
    'PARTNER_TYPE_LABELS',
    'SHOPPING_LABELS',
    'SUPPORTED_LANGUAGES',
    'UNIT_LABELS',
    'ErrorMessages',
    'ShoppingLabels',
    'UnitLabels',
    'get_invitation_email_content',
    'get_password_reset_email_content',
    'get_registration_email_content',
]
