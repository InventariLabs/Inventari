"""Built-in validation errors speak the language the request arrived in.

A Polish session that filled a field too long read pydantic's own English
sentence back — "String should have at most 255 characters" — because the
translated-error infrastructure only served the service layer's own
ValueErrors, and FastAPI's default 422 handler let the constraint checks
bypass it. The constraint types a person can act on now answer in the
session's language; anything the catalog does not carry keeps pydantic's
wording rather than a message nobody wrote.
"""

from __future__ import annotations

from decimal import Decimal

import pytest
from fastapi import status

pytestmark = pytest.mark.integration


def _register(client, lang: str | None = None, **overrides):
    payload = {
        'email': 'validation-probe@example.com',
        'password': 'Sup3rSecret',
        'full_name': 'Validation Probe',
    }
    payload.update(overrides)
    headers = {'Accept-Language': lang} if lang else {}
    return client.post('/api/v1/auth/register', json=payload, headers=headers)


def _detail_messages(response) -> list[str]:
    return [error['msg'] for error in response.json()['detail']]


def test_a_too_long_password_answers_in_polish(client):
    response = _register(client, lang='pl-PL,pl;q=0.9', password='x' * 200)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    messages = _detail_messages(response)
    assert 'Może mieć najwyżej 128 znaków' in messages
    # The payload shape is unchanged — only the sentences are translated.
    error = response.json()['detail'][0]
    assert error['type'] == 'string_too_long'
    assert error['loc'][-1] == 'password'


def test_the_same_request_answers_in_english_by_default(client):
    response = _register(client, password='x' * 200)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert 'Should have at most 128 characters' in _detail_messages(response)


def test_a_too_short_password_answers_in_polish(client):
    response = _register(client, lang='pl', password='abc')

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert 'Musi mieć co najmniej 8 znaków' in _detail_messages(response)


@pytest.mark.parametrize(
    ('min_length', 'noun'),
    [(1, 'znak'), (2, 'znaki'), (4, 'znaki'), (5, 'znaków'), (22, 'znaki')],
)
def test_a_short_string_limit_agrees_with_its_number_in_polish(min_length, noun):
    """The counted noun follows the number: 1 znak, 2 znaki, 5 znaków.

    The catalogue held one form ("znaków"), right for 5+ and wrong for every
    smaller limit — "Musi mieć co najmniej 1 znaków" reached the screen.
    """
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'string_too_short',
            'msg': 'String should have at least ... characters',
            'ctx': {'min_length': min_length},
        },
        lang='pl',
    )
    assert message == f'Musi mieć co najmniej {min_length} {noun}'


def test_a_long_string_limit_agrees_with_its_number_in_polish():
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'string_too_long',
            'msg': 'String should have at most ... characters',
            'ctx': {'max_length': 1},
        },
        lang='pl',
    )
    assert message == 'Może mieć najwyżej 1 znak'


def test_an_english_limit_of_one_uses_the_singular_noun():
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'string_too_short',
            'msg': 'String should have at least ... characters',
            'ctx': {'min_length': 1},
        },
        lang='en',
    )
    assert message == 'Should have at least 1 character'


@pytest.mark.parametrize(
    ('lang', 'places', 'expected'),
    [
        ('en', 1, 'Must have no more than 1 decimal place'),
        ('en', 2, 'Must have no more than 2 decimal places'),
        ('pl', 1, 'Może mieć co najwyżej 1 miejsce po przecinku'),
        ('pl', 2, 'Może mieć co najwyżej 2 miejsca po przecinku'),
        ('pl', 4, 'Może mieć co najwyżej 4 miejsca po przecinku'),
        ('pl', 6, 'Może mieć co najwyżej 6 miejsc po przecinku'),
        ('de', 1, 'Darf höchstens 1 Nachkommastelle haben'),
        ('de', 2, 'Darf höchstens 2 Nachkommastellen haben'),
        ('fr', 1, 'Doit comporter au plus 1 décimale'),
        ('fr', 2, 'Doit comporter au plus 2 décimales'),
        ('es', 1, 'Debe tener como máximo 1 decimal'),
        ('es', 2, 'Debe tener como máximo 2 decimales'),
        ('pt', 1, 'Deve ter no máximo 1 casa decimal'),
        ('pt', 2, 'Deve ter no máximo 2 casas decimais'),
    ],
)
def test_a_decimal_places_limit_agrees_with_its_number(
    lang: str, places: int, expected: str
) -> None:
    """The counted noun follows the limit: 1 miejsce, 2 miejsca, 6 miejsc."""
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'decimal_max_places',
            'msg': 'Decimal input should have no more than ... decimal places',
            'ctx': {'decimal_places': places},
        },
        lang=lang,
    )

    assert message == expected


@pytest.mark.parametrize(
    ('kind', 'param_name'),
    [
        ('greater_than_equal', 'ge'),
        ('greater_than', 'gt'),
        ('less_than_equal', 'le'),
        ('less_than', 'lt'),
    ],
)
@pytest.mark.parametrize(
    ('lang', 'bound', 'foreign_mark'),
    [
        ('pl', '999999999,999', '.'),
        ('de', '999999999,999', '.'),
        ('en', '999999999.999', ','),
    ],
)
def test_a_decimal_constraint_bound_follows_the_readers_decimal_mark(
    kind: str, param_name: str, lang: str, bound: str, foreign_mark: str
) -> None:
    """Every le/ge/gt/lt bound is a number the reader compares against.

    The catalogue filled its parameter with pydantic's own ``Decimal``, so a
    Polish reader was told "mniejsze lub równe 999999999.999" — a dot the
    screen never writes — while the same list's keyed refusal said
    999999999,999. One mark per sentence: the reader's.
    """
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': kind,
            'msg': f'{kind} bound',
            'ctx': {param_name: Decimal('999999999.999')},
        },
        lang=lang,
    )

    assert bound in message
    assert f'999999999{foreign_mark}999' not in message


def test_a_whole_number_constraint_bound_keeps_its_scale() -> None:
    """The mark is the only thing that changes: 128 stays 128, not 128,0."""
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'greater_than_equal',
            'msg': 'greater_than_equal bound',
            'ctx': {'ge': 128},
        },
        lang='pl',
    )

    assert message == 'Musi być większe lub równe 128'


def test_a_decimal_ceiling_reaches_the_client_in_the_readers_mark(
    client, auth_headers, test_stock_take
) -> None:
    """The wire path, not only the function: a stock-take count past the column."""
    rows = client.get(
        f'/api/v1/stock-takes/{test_stock_take.id}/items', headers=auth_headers
    ).json()['items']

    response = client.patch(
        f'/api/v1/stock-takes/{test_stock_take.id}/items/{rows[0]["id"]}/count',
        headers={**auth_headers, 'Accept-Language': 'pl'},
        json={'counted_quantity': 10000000},
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert (
        response.json()['detail'][0]['msg'] == 'Musi być mniejsze lub równe 9999999,999'
    )


def test_an_unknown_language_choice_answers_in_polish(client):
    response = _register(client, lang='pl', preferred_language='klingon')

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    messages = _detail_messages(response)
    # The enum's `ctx.expected` names the choices pydantic actually saw.
    assert any(msg.startswith('Dozwolone wartości:') for msg in messages)


def test_a_missing_field_answers_in_polish(client):
    response = client.post(
        '/api/v1/auth/register',
        json={'password': 'Sup3rSecret', 'full_name': 'No Email'},
        headers={'Accept-Language': 'pl'},
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert 'To pole jest wymagane' in _detail_messages(response)


def test_an_error_type_outside_the_catalog_keeps_pydantics_wording(client):
    """The catalog is honest about what it does not carry.

    A type no template names falls through to pydantic's own sentence —
    untranslated, but precise — instead of a dropped or invented message.
    """
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {'type': 'frobnicator_misaligned', 'msg': 'Frobnicator says no'},
        lang='pl',
    )
    assert message == 'Frobnicator says no'


def test_our_own_validator_messages_lose_the_pydantic_wrapper(client):
    response = _register(
        client,
        lang='pl',
        email='not-an-email-at-all',
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    messages = _detail_messages(response)
    assert 'Nieprawidłowy format e-mail' in messages
    assert not any(msg.startswith('Value error, ') for msg in messages)


def test_a_reserved_domain_email_answers_in_polish(client):
    """email-validator's own English sentence never reaches a Polish reader."""
    response = client.post(
        '/api/v1/auth/password-reset/request',
        json={'email': 'jan@foo.invalid'},
        headers={'Accept-Language': 'pl'},
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    messages = _detail_messages(response)
    assert 'Ta domena jest zarezerwowana i nie przyjmuje poczty' in messages
    assert not any('email address' in msg for msg in messages)


@pytest.mark.parametrize(
    ('lang', 'sentence'),
    [
        ('en', 'This e-mail domain is reserved and cannot receive mail'),
        ('pl', 'Ta domena jest zarezerwowana i nie przyjmuje poczty'),
        ('de', 'Diese E-Mail-Domain ist reserviert und kann keine Post empfangen'),
        (
            'fr',
            'Ce domaine e-mail est réservé et ne peut pas recevoir de courrier',
        ),
        ('es', 'Este dominio de correo está reservado y no puede recibir mensajes'),
    ],
)
def test_a_reserved_domain_email_is_named_in_every_maintained_language(
    lang: str, sentence: str
) -> None:
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'value_error',
            'msg': 'value is not a valid email address: The part after the '
            '@-sign is a special-use or reserved name that cannot be used '
            'with email.',
            'ctx': {'reason': 'reserved'},
        },
        lang=lang,
    )

    assert message == sentence


@pytest.mark.parametrize(
    ('email', 'expected'),
    [
        ('jan', 'Adres e-mail potrzebuje znaku @ z czymś przed i po nim'),
        ('x@y', 'Część po znaku @ wymaga kropki, jak w imie@example.com'),
        ('a b@x.com', 'Adres e-mail zawiera niedozwolone znaki'),
        ('jan@x..com', 'To nie jest poprawny adres e-mail'),
    ],
)
def test_each_email_refusal_keeps_its_reason_in_polish(email: str, expected: str):
    """The reasons email-validator gives map to catalogue sentences; one it
    does not name answers with the general Polish sentence, not English."""
    from pydantic import BaseModel, EmailStr, ValidationError

    from app.i18n._validation import translate_validation_error

    class Probe(BaseModel):
        address: EmailStr

    with pytest.raises(ValidationError) as refused:
        Probe(address=email)

    assert translate_validation_error(refused.value.errors()[0], lang='pl') == expected


@pytest.mark.parametrize(
    ('lang', 'expected'),
    [
        ('en', 'Must have no more than 8 digits before the decimal point'),
        ('pl', 'Może mieć co najwyżej 8 cyfr przed przecinkiem'),
        ('de', 'Darf höchstens 8 Stellen vor dem Komma haben'),
    ],
)
def test_a_quantity_with_too_many_digits_is_refused_in_the_sessions_language(
    lang, expected
):
    """pydantic's 'Decimal input should have no more than 8 digits ...' is
    translated, not handed to the reader as written."""
    from app.i18n._validation import translate_validation_error

    message = translate_validation_error(
        {
            'type': 'decimal_whole_digits',
            'msg': 'Decimal input should have no more than 8 digits before the '
            'decimal point',
            'ctx': {'whole_digits': 8},
        },
        lang,
    )

    assert message == expected
