import re
from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.exceptions import ServiceRejectionError
from app.i18n import Language

_PASSWORD_DESCRIPTION = (
    'Password must be at least 8 characters with uppercase, lowercase, and digit'
)

#: bcrypt hashes at most 72 bytes of a password, and since bcrypt 5 raises on more.
#: Bytes, not characters: 37 letters with Polish diacritics are already past it.
PASSWORD_MAX_BYTES = 72

#: A person's name as a request gives it, bounded by the columns that keep it
#: (``varchar(255)``), so that a longer one is a 422 naming the field.
PersonName = Annotated[str, Field(max_length=255)]


def validate_password_byte_ceiling(value: str) -> str:
    """Refuse a password bcrypt cannot hash, in the reader's language.

    Outside a request (the CLI, through ``validate_password_policy``)
    ``get_current_lang`` falls back to the default language.
    """
    if len(value.encode('utf-8')) > PASSWORD_MAX_BYTES:
        raise ServiceRejectionError('password_too_long', max_bytes=PASSWORD_MAX_BYTES)
    return value


def validate_password_policy(value: str) -> str:
    """Apply the account password policy outside a Pydantic model.

    The CLI creates accounts without `UserCreate`, and one the API would reject is a
    login that does not work.
    """
    if len(value) < 8:
        raise ServiceRejectionError('password_too_short')
    return _validate_password_complexity(validate_password_byte_ceiling(value))


def _validate_password_complexity(value: str) -> str:
    if not re.search(r'[a-z]', value):
        raise ServiceRejectionError('password_needs_lowercase')
    if not re.search(r'[A-Z]', value):
        raise ServiceRejectionError('password_needs_uppercase')
    if not re.search(r'\d', value):
        raise ServiceRejectionError('password_needs_digit')
    return value


def _validate_email_loose(value: str) -> str:
    """Check only the basic shape of an email, so intranet domains pass.

    ``EmailStr`` rejects special-use TLDs such as ``.local``, which on-prem
    installations sign in with; in a response model that is a 500 on GET /auth/me.
    """
    if not isinstance(value, str) or value.count('@') != 1:
        raise ServiceRejectionError('invalid_email')
    local, _, domain = value.partition('@')
    # 255 is what the address columns hold.
    if not local.strip() or not domain.strip() or len(value.strip()) > 255:
        raise ServiceRejectionError('invalid_email')
    return value.strip()


class UserBase(BaseModel):
    email: str
    full_name: PersonName | None = None
    preferred_language: Language = 'en'

    @field_validator('email')
    @classmethod
    def _email_loose(cls, v: str) -> str:
        return _validate_email_loose(v)


class UserCreate(UserBase):
    password: str = Field(
        min_length=8,
        max_length=128,
        description=_PASSWORD_DESCRIPTION,
    )
    invite_code: str | None = None
    # None when the caller said nothing, so the endpoint can tell that from a chosen
    # English and follow the browser's language.
    preferred_language: Language | None = None  # type: ignore[assignment]

    @field_validator('password')
    @classmethod
    def password_complexity(cls, v: str) -> str:
        return validate_password_byte_ceiling(_validate_password_complexity(v))

    model_config = ConfigDict(
        json_schema_extra={
            'example': {
                'email': 'user@example.com',
                'password': 'SecurePass123',
                'full_name': 'John Doe',
                'preferred_language': 'en',
            }
        }
    )


class UserUpdate(BaseModel):
    full_name: PersonName | None = None
    password: str | None = Field(
        default=None,
        min_length=8,
        max_length=128,
        description=_PASSWORD_DESCRIPTION,
    )
    #: Required whenever ``password`` is set — a hijacked session must
    #: not be enough to take the account over.
    current_password: str | None = None
    preferred_language: Language | None = None

    @field_validator('password')
    @classmethod
    def password_complexity(cls, v: str | None) -> str | None:
        if v is None:
            return v
        return validate_password_byte_ceiling(_validate_password_complexity(v))


class User(UserBase):
    id: UUID
    role: str | None = 'user'
    is_active: bool
    is_superuser: bool | None = False
    is_blocked: bool = False
    blocked_at: datetime | None = None
    blocking_reason: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    organization_name: str | None = None
    #: An AI agent's or an automation's account. Its ``email`` is a
    #: placeholder nothing is delivered to; do not show it. A factory, so the
    #: published schema has no default and a client may leave the field out.
    is_assistant: bool = Field(default_factory=bool)
    #: None: nobody has chosen one yet, and the client keeps the browser's.
    preferred_language: Language | None = None  # type: ignore[assignment]
    # The caller's computed permissions, filled by GET /auth/me only: other endpoints
    # leave it empty rather than pay for the role join on every user row.
    permissions: list[str] = []
    #: False for an account that has only ever signed in through an outside provider.
    has_password: bool | None = None
    model_config = ConfigDict(from_attributes=True)


class UserInDB(User):
    hashed_password: str


class Token(BaseModel):
    """Login/refresh response.

    The refresh token is only in the HttpOnly ``refresh_token`` cookie, out of reach of
    page scripts.
    """

    access_token: str
    token_type: str = 'bearer'


class TokenData(BaseModel):
    user_id: UUID | None = None


class RegistrationRequestBase(BaseModel):
    email: str
    full_name: PersonName | None = None
    preferred_language: Language = 'en'

    @field_validator('email')
    @classmethod
    def _email_loose(cls, v: str) -> str:
        return _validate_email_loose(v)


class RegistrationRequestCreate(RegistrationRequestBase):
    pass


class RegistrationRequest(RegistrationRequestBase):
    id: UUID
    created_at: datetime
    accepted_at: datetime | None = None
    rejected_at: datetime | None = None
    is_rejected: bool
    approved_by_id: UUID | None = None
    model_config = ConfigDict(from_attributes=True)


class RegistrationComplete(BaseModel):
    token: str
    password: str = Field(
        min_length=8,
        max_length=128,
        description=_PASSWORD_DESCRIPTION,
    )
    full_name: PersonName | None = None
    # None = "the form did not say": register_complete then uses the language captured
    # on the registration request, which an 'en' default would overwrite.
    preferred_language: Language | None = None

    @field_validator('password')
    @classmethod
    def password_complexity(cls, v: str) -> str:
        return validate_password_byte_ceiling(_validate_password_complexity(v))
