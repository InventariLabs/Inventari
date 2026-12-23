"""Standardized application exceptions for consistent HTTP error responses.

Usage in route handlers:
    raise NotFoundException('item', lang)
    raise ForbiddenException()
    raise UnprocessableException('...', '...', details={...})
"""

import asyncio
import re
from collections.abc import Callable
from functools import wraps
from typing import Any, TypeVar
from uuid import UUID

from fastapi import HTTPException
from jinja2.exceptions import TemplateNotFound, TemplateSyntaxError
from pydantic import ValidationError as PydanticValidationError

from app.core.interceptors import InterceptorError
from app.core.llm.errors import LlmPurposeUnboundError
from app.i18n import Language
from app.i18n.service import (
    get_current_lang,
    get_error_message,
    get_plural_error_message,
)

T = TypeVar('T')


class AppException(HTTPException):
    """Base application exception that produces a structured error detail."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        field: str | None = None,
        extra: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        detail = {'code': code, 'message': message}
        if field is not None:
            detail['field'] = field
        if extra:
            detail.update(extra)
        # ``headers`` stays a protocol concern, apart from the envelope: a
        # 401's ``WWW-Authenticate`` is read by the client's auth layer, not
        # by whatever renders the code and the sentence.
        super().__init__(status_code=status_code, detail=detail, headers=headers)


class NotFoundException(AppException):
    """404 — resource not found.

    Without *lang* the sentence is in the request's language. A call site that
    does not pass the language would otherwise answer a Polish reader in English.
    """

    def __init__(self, resource: str, lang: Language | None = None) -> None:
        i18n_key = f'{resource}_not_found'
        message = get_error_message(i18n_key, lang or get_current_lang())
        super().__init__(
            status_code=404,
            code=f'{resource.upper()}_NOT_FOUND',
            message=message,
        )


class ForbiddenException(AppException):
    """403 — access denied / missing organization."""

    def __init__(self, message: str = 'Forbidden', lang: Language = 'en') -> None:
        if message == 'Forbidden':
            message = get_error_message('forbidden', lang)
        super().__init__(status_code=403, code='FORBIDDEN', message=message)


class ConflictException(AppException):
    """409 — duplicate or conflicting resource.

    ``details`` lands verbatim in the structured ``detail`` payload, so
    callers can attach machine-readable context (e.g. ``conflicts`` rows)
    next to the human-readable message.
    """

    def __init__(
        self,
        code: str,
        message: str,
        *,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=409, code=code, message=message, extra=details)


class UnprocessableException(AppException):
    """422 — the request is well formed, and what it asks for cannot be done.

    ``details`` lands verbatim in the structured ``detail`` payload, like
    ``ConflictException``'s: a shortage dialog reads its rows there.
    """

    def __init__(
        self,
        code: str,
        message: str,
        *,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(status_code=422, code=code, message=message, extra=details)


class EntityNotFoundError(LookupError):
    """Service-layer 'not found'. Answered 404 by the handler in ``app.main``.

    Not ``LookupError`` itself, which is also the base of ``KeyError`` and
    ``IndexError``: a coding mistake stays the 500 it deserves.

    Carries a **resource slug**, not a sentence. The handler builds a
    ``NotFoundException`` from it, and that class derives both the i18n key
    (``f'{resource}_not_found'``) and the machine code
    (``resource.upper() + '_NOT_FOUND'``) from the value — so a sentence here
    would produce ``code='RECIPE 42 NOT FOUND_NOT_FOUND'`` and echo the raw
    key back as the message. ``tests/unit/test_exception_resource_slugs.py``
    guards the direct ``NotFoundException`` call sites; this docstring is the
    guard for the indirect path.

    ``detail`` is for logs; it never reaches the HTTP body.
    """

    def __init__(self, resource: str, detail: str | None = None) -> None:
        self.resource = resource
        super().__init__(detail or f'{resource} not found')


class LotExpiryConflictError(AppException):
    """409: a batch is on record with another expiry date than the goods state.

    A batch has one date, so which one is right is a question for a person,
    and every door that takes goods in asks it with this refusal. One row per
    batch, naming both dates. The same call goes again with the chosen
    ``expiry_date`` and the other as ``rejected_expiry_date``.
    """

    def __init__(self, rows: list[dict[str, object]]) -> None:
        lang = get_current_lang()
        super().__init__(
            status_code=409,
            code='LOT_EXPIRY_CONFLICT',
            message=' '.join(
                get_error_message(
                    'document_lot_expiry_conflict',
                    lang,
                    lot=row['lot_name'],
                    product=row['product'],
                    known=row['known_expiry_date'],
                    stated=row['expiry_date'],
                )
                for row in rows
            ),
            extra={'lines': rows},
        )


class ValidationException(AppException):
    """400 — invalid business input.

    ``code`` stays ``VALIDATION_ERROR`` unless the refusal names a catalogue
    key (see :func:`rejection_code`).
    """

    def __init__(
        self,
        message: str,
        field: str | None = None,
        extra: dict[str, Any] | None = None,
        code: str = 'VALIDATION_ERROR',
    ) -> None:
        super().__init__(
            status_code=400,
            code=code,
            message=message,
            field=field,
            extra=extra,
        )


def rejection_code(key: str) -> str:
    """The envelope ``code`` of the refusal catalogued under *key*."""
    return key.upper()


class ServiceRejectionError(ValueError):
    """A business-rule refusal whose text reaches a user.

    What a service raises when it refuses: the catalogue key of the sentence,
    and — through the class — the status the refusal is answered with (400
    here; the subclasses below state the others). The handler in ``app.main``
    turns it into the response (:meth:`answer`), so a router neither catches
    it nor decides its status.

    The key is the proof of provenance: the sentence is translated into the
    request language and the envelope's ``lang`` is true.

    Subclasses ``ValueError`` and translates eagerly (with the request
    language when raised inside one), so ``except ValueError`` blocks and
    ``str(exc)`` readers — email builders, background jobs — keep seeing
    the translated sentence, not the key.
    """

    status_code: int = 400
    #: Response headers, beside the envelope.
    headers: dict[str, str] | None = None
    #: The request field at fault, when the envelope names one.
    field: str | None = None
    #: The language to answer in, where it is not the request's.
    lang: Language | None = None

    def __init__(
        self,
        key: str,
        /,
        *,
        sentence_key: str | None = None,
        plural: int | None = None,
        **kwargs: Any,
    ) -> None:
        self.key = key
        self.sentence_key = sentence_key
        self.plural = plural
        self.kwargs = kwargs
        super().__init__(self.sentence(get_current_lang()))

    def sentence(self, lang: Language) -> str:
        """The refusal's sentence in *lang*, for every layer that translates it again.

        ``sentence_key`` names a catalogue key used only for the words, while
        ``key`` stays the released code a client branches on. *plural* is the
        number the sentence's counted noun agrees with ("line 1 names", "lines
        1, 4 name"). The handlers translate a refusal again in the request
        language from the key; a refusal that needed the plural lookup could not
        travel as one, so it was raised as a plain ``ValueError`` and answered
        ``VALIDATION_ERROR`` instead of its key.
        """
        key = self.sentence_key or self.key
        if self.plural is None:
            return get_error_message(key, lang, **self.kwargs)
        return get_plural_error_message(key, self.plural, lang, **self.kwargs)

    @property
    def code(self) -> str:
        """The machine code a client branches on: the catalogue key, upper-cased.

        Same spelling as every other code of the envelope (``ITEM_NOT_FOUND``);
        the sentence changes with the request language, the code never does.
        """
        return rejection_code(self.key)

    @property
    def details(self) -> dict[str, object]:
        """The data the envelope carries beside the code and the sentence."""
        return {}

    def answer(self) -> AppException:
        """The response this refusal is: status, code, sentence and its data."""
        lang = self.lang or get_current_lang()
        return AppException(
            status_code=self.status_code,
            code=self.code,
            message=self.sentence(lang),
            field=self.field,
            extra={**self.details, 'lang': lang},
            headers=self.headers,
        )


class FieldRejectionError(ServiceRejectionError):
    """A 400 about one request field, which the envelope names in ``field``.

    The name fills a ``{field}`` in the sentence too.
    """

    def __init__(
        self,
        key: str,
        /,
        *,
        field: str,
        sentence_key: str | None = None,
        plural: int | None = None,
        **kwargs: object,
    ) -> None:
        super().__init__(
            key,
            field=field,
            sentence_key=sentence_key,
            plural=plural,
            **kwargs,
        )
        self.field = field


class UnauthenticatedRejectionError(ServiceRejectionError):
    """401 — the request carries no credential that is accepted."""

    status_code = 401
    headers = {'WWW-Authenticate': 'Bearer'}


class ForbiddenRejectionError(ServiceRejectionError):
    """403 — the caller is known and may not do this."""

    status_code = 403


class NotFoundRejectionError(ServiceRejectionError):
    """404 with a reason of its own — an item that exists but is archived.

    A record that is simply not there is :class:`EntityNotFoundError`.
    """

    status_code = 404


class ConflictRejectionError(ServiceRejectionError):
    """409 — what is already stored stands in the way: a taken name, a last holder."""

    status_code = 409


class CodedRejectionError(ServiceRejectionError):
    """A catalogued refusal that also names the reason by a code of its own.

    Raised as ``Error('<key>', code='<machine code>', **context)``: ``code``
    is the machine code a client branches on, which is not the upper-cased
    catalogue key, ``context`` the rest, and the sentence comes from the
    catalogue *key* in the request language — a list in the context is joined
    with commas for the sentence and stays a list here.
    """

    @property
    def code(self) -> str:
        return str(self.kwargs['code'])

    @property
    def context(self) -> dict[str, Any]:
        return {name: v for name, v in self.kwargs.items() if name != 'code'}

    def sentence(self, lang: Language) -> str:
        return get_error_message(
            self.sentence_key or self.key,
            lang,
            **{
                name: ', '.join(map(str, value))
                if isinstance(value, list | tuple)
                else value
                for name, value in self.kwargs.items()
            },
        )


class CodedConflictError(CodedRejectionError):
    """A :class:`CodedRejectionError` answered 409, with its context as data.

    A client that shows which modules were refused reads them from the body,
    not out of the sentence.
    """

    status_code = 409

    @property
    def details(self) -> dict[str, object]:
        return self.context


class LimitReachedError(Exception):
    """A call refused at its gate because a limit is spent; answered as *refusal*.

    Not a ``ValueError``: the code around a model call reads a ``ValueError``
    as an answer it could not use and carries on without the model, which
    would hide a spent budget from the person who hit it.
    """

    def __init__(self, refusal: ServiceRejectionError) -> None:
        super().__init__(str(refusal))
        self.refusal = refusal


class ContractViolationError(Exception):
    """A caller broke a Core contract; no reader is told anything.

    A module that emits a malformed event name, asks for a secret without
    naming it, or declares a settings schema the validator cannot read made
    a programming mistake. It is deliberately **not** a ``ValueError``: the
    global 400 handler shows a reader the text of every ``ValueError`` this
    codebase wrote, and these sentences are written for the developer who
    must fix the call. They surface as a 500 with the traceback in the log,
    which is what a defect in a caller deserves.
    """


class PeriodClosedError(ValueError):
    """Raised when a stock-mutating operation targets a closed inventory period.

    A ``ValueError`` marker (not an ``AppException``) so service-layer code
    can raise it freely; the handler in ``app.main`` answers it 409
    ``PERIOD_CLOSED``. Defined in Core so every module can import it without
    a cross-module dependency on the warehouse module.
    """


class QuotaExceededError(PermissionError):
    """Raised when an organization stands at a limit it is configured with.

    A ``PermissionError`` because that is what it is to the reader — a
    refusal, 403 — but a type of its own, so that answering it does not mean
    answering every ``PermissionError`` that happens to travel the same call
    chain. :func:`map_service_errors` gives it the structured envelope
    (``FORBIDDEN`` with the message), the one shape the limit answers with
    through every door.
    """


class RoleInUseError(ValueError):
    """Raised when a custom role is deleted while somebody still holds it.

    A plain ``ValueError`` marker, like ``PeriodClosedError``: the service may
    raise it freely and the router maps it to 409. It carries the holder ids so
    the caller can say who stands in the way instead of only that somebody
    does.
    """

    def __init__(self, role_name: str, *, holders: list[UUID]) -> None:
        super().__init__(
            f'Role "{role_name}" is still held by {len(holders)} member(s)'
        )
        self.role_name = role_name
        self.holders = holders


class StockUnavailableError(ValueError):
    """Raised when a location cannot give up the stock an operation asked for.

    A plain ``ValueError`` marker, like ``PeriodClosedError`` and
    ``RoleInUseError``: the service raises it freely and the application's
    ``ValueError`` handler answers it with a 400, the message intact.

    It carries a **code** because the reason can have a second reader. The
    item service once decided whether to hydrate a quant for a legacy item
    by asking whether the refusal was "there is nothing here" rather than
    "there is not enough" — and it asked by testing
    ``'No stock found' in str(exc)``. That made an English sentence
    load-bearing: translating it, or rewording it to name the product instead
    of its UUID, would have switched the healing path off in silence. The code
    is the contract; the message is free to be a sentence a person can read.
    """

    #: Nothing of this product stands at this location at all.
    NO_STOCK = 'NO_STOCK'
    #: Some stands there, but every batch of it is quarantined, on hold or past its date.
    ALL_HELD = 'ALL_HELD'
    #: Some is available, but less than was asked for.
    NOT_ENOUGH = 'NOT_ENOUGH'

    def __init__(
        self,
        code: str,
        message: str,
        *,
        product_template_id: UUID | None = None,
        storage_location_id: UUID | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.product_template_id = product_template_id
        self.storage_location_id = storage_location_id


def is_reader_facing_value_error(exc: ValueError) -> bool:
    """Did this codebase write the sentence ``str(exc)`` speaks?

    Every ``ValueError`` subclass defined under ``app.*`` is a deliberate
    refusal — ``ServiceRejectionError``, ``StockUnavailableError``, ... —
    whose text a reader is meant to see. A built-in ``ValueError`` is not:
    ``uuid.UUID``, ``int`` and ``Decimal`` raise that very class, and its text
    is Python's. A library's subclass (pydantic's ``ValidationError``,
    ``json.JSONDecodeError``) was written for a programmer too: its text names
    DTOs and echoes input values. Both earn a generic sentence plus a
    traceback in the log, never their own words on the screen.

    A class defined here can still say its text is for operators — a
    ``reader_facing = False`` attribute (``LlmContractError``: it carries a
    preview of what the model sent) — and is answered like a library's.

    Provenance is decided by where the class was defined, not by the
    inheritance shape: the module a class was born in is the one fact
    that separates "a sentence we wrote" from "a sentence a library
    wrote", and it needs no registry that can drift.
    """
    exc_type = type(exc)
    if not getattr(exc_type, 'reader_facing', True):
        return False  # the class says its text is for logs
    return exc_type.__module__.startswith('app.')


def keyed_refusal(exc: ValueError) -> ServiceRejectionError | None:
    """The catalogued refusal *exc* is, or carries; ``None`` when it has none.

    A validator that refuses with ``ServiceRejectionError`` while a service
    builds a schema from the request reaches the caller wrapped in pydantic's
    ``ValidationError``, which is a library's ``ValueError``. The wrapper is
    pydantic's; the refusal inside it, in ``ctx['error']``, is a sentence we
    wrote under a key, and is answered like one — the 422 handler reads the
    same place.
    """
    if isinstance(exc, ServiceRejectionError):
        return exc
    if isinstance(exc, PydanticValidationError):
        for error in exc.errors():
            refusal = (error.get('ctx') or {}).get('error')
            if isinstance(refusal, ServiceRejectionError):
                return refusal
    return None


def refusal_text(exc: ValueError) -> str:
    """The sentence a router may hand on from a ``ValueError`` it caught.

    A router that answers a refusal with a status of its own — see
    ``docs/api/ERRORS.md`` for where one may — speaks the refusal's text. It
    never speaks ``str(exc)``, because a
    router-local catch that did would decide provenance by not deciding it:
    pydantic's ``ValidationError``, raised when a service builds a DTO from
    the request, reached a Polish reader as the DTO's name, the echoed input
    and a link to pydantic's docs, in English.

    The rule is the global handler's (:func:`is_reader_facing_value_error`).
    A sentence this codebase wrote is returned; a library's error is raised
    again, so it reaches the handler in ``app.main``, which logs its
    traceback and answers with the translated generic sentence.
    """
    if not is_reader_facing_value_error(exc):
        raise exc
    return str(exc)


def refusal_code(exc: ValueError, fallback: str) -> str:
    """The code a router answers with for a refusal it maps to a status of its own.

    The refusal's catalogue key when it has one; *fallback* — the router's
    code for the status it chose — only for a sentence raised without a key.
    A router that wrote its own code for every refusal of a call answered a
    taken partner code with ``PARTNER_CONFLICT`` and an open period's reopen
    with ``PERIOD_CLOSED``: the status may be the router's, the reason is
    the service's.
    """
    return exc.code if isinstance(exc, ServiceRejectionError) else fallback


def catalogue_refusal(
    key: str,
    /,
    *,
    field: str | None = None,
    lang: Language | None = None,
    plural: int | None = None,
    **kwargs: Any,
) -> ValidationException:
    """The 400 for the refusal catalogued under *key*, raised where it is decided.

    For a router or a dependency; a service raises ``ServiceRejectionError``.
    Both answer the same envelope: ``code`` is the key, upper-cased, and
    ``message`` its sentence in the request language.

    *field* names the request field the refusal is about, and fills a
    ``{field}`` in the sentence too — the same name in both places; *lang*
    overrides the request language (a sign-up answers in the language it
    chose); *plural* is the number a counted noun in the sentence agrees with
    (see :func:`get_plural_error_message`); the other keyword arguments fill
    the sentence's placeholders.
    """
    lang = lang or get_current_lang()
    if field is not None:
        kwargs.setdefault('field', field)
    if plural is not None:
        return ValidationException(
            get_plural_error_message(key, plural, lang, **kwargs),
            field=field,
            extra={'lang': lang},
            code=rejection_code(key),
        )
    return ValidationException(
        get_error_message(key, lang, **kwargs),
        field=field,
        extra={'lang': lang},
        code=rejection_code(key),
    )


#: How Jinja names the block it was still inside when a layout ran out of
#: template, or met a closing tag its open tags do not expect.
_UNCLOSED_BLOCK_RE = re.compile(
    r"The innermost block that needs to be closed is '(\w+)'"
)
_UNKNOWN_TAG_RE = re.compile(r"unknown tag '(\w+)'")
_UNKNOWN_FILTER_RE = re.compile(r"[Nn]o (?:filter|test) named '([^']+)'")


def template_error_line(exc: BaseException) -> int:
    """The line of the template an error came from.

    Jinja names it on its own errors; an error raised while the template runs
    (a division by zero) carries it only in the traceback frame of the
    compiled template.
    """
    lineno = getattr(exc, 'lineno', None)
    if isinstance(lineno, int):
        return lineno
    line = 1
    tb = exc.__traceback__
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == '<template>':
            line = tb.tb_lineno
        tb = tb.tb_next
    return line


def template_problem(exc: BaseException) -> str:
    """What is wrong with a layout, in the reader's language.

    The engine words its complaints in English, so each kind a layout's author
    can act on has a sentence of its own; the names the author typed (a block,
    a tag, a filter, a file) are carried into it.
    """
    detail = getattr(exc, 'message', None) or str(exc)
    lang = get_current_lang()
    if match := _UNCLOSED_BLOCK_RE.search(detail):
        return get_error_message('template_problem_unclosed', lang, block=match[1])
    if match := _UNKNOWN_TAG_RE.search(detail):
        return get_error_message('template_problem_unknown_tag', lang, tag=match[1])
    if match := _UNKNOWN_FILTER_RE.search(detail):
        return get_error_message('template_problem_unknown_filter', lang, name=match[1])
    if isinstance(exc, TemplateNotFound):
        return get_error_message('template_problem_missing_file', lang, name=exc.name)
    if isinstance(exc, TemplateSyntaxError):
        return get_error_message('template_problem_syntax', lang)
    if isinstance(exc, ZeroDivisionError):
        return get_error_message('template_problem_division', lang)
    if isinstance(exc, TypeError):
        return get_error_message('template_problem_value', lang)
    return get_error_message('template_problem_other', lang)


def template_render_refusal(exc: BaseException) -> ServiceRejectionError:
    """The refusal for a draft layout the template engine could not render.

    ``exc`` is whatever the render raised: Jinja's ``TemplateSyntaxError``
    for a layout that does not parse, or an error from the layout's own code
    while it ran.
    """
    return ServiceRejectionError(
        'template_import_not_renderable',
        line=template_error_line(exc),
        problem=template_problem(exc),
    )


def catalogue_status_refusal(
    key: str,
    status_code: int,
    /,
    *,
    lang: Language | None = None,
    headers: dict[str, str] | None = None,
    **kwargs: Any,
) -> AppException:
    """:func:`catalogue_refusal` for a refusal answered at a status of its own.

    A 401, 403 or 404 whose sentence is in the catalogue is raised with the key
    as its ``code``, as for the 400s, so a client tells "this key may not create
    keys" from "the module is off" by the code and never by reading prose.
    *headers* stays beside the envelope — a 401's ``WWW-Authenticate``.
    """
    lang = lang or get_current_lang()
    return AppException(
        status_code=status_code,
        code=rejection_code(key),
        message=get_error_message(key, lang, **kwargs),
        extra={'lang': lang},
        headers=headers,
    )


def refusal_code_of(exc: BaseException) -> str | None:
    """The code a refusal carries, for a result that reports it outside an envelope.

    A batch answers 200 with one ``{..., 'error': <sentence>}`` row per item it
    refused, and the row carried only the sentence: a client could not tell a
    checked-out asset from a missing one without reading prose. This is the
    ``code`` beside it — the catalogue key of a keyed refusal, an
    interceptor's own code, the code of an envelope a nested call raised — or
    ``None`` for a sentence raised without one.
    """
    if isinstance(exc, ServiceRejectionError):
        return exc.code
    if isinstance(exc, LimitReachedError):
        return exc.refusal.code
    if isinstance(exc, EntityNotFoundError):
        return rejection_code(f'{exc.resource}_not_found')
    if isinstance(exc, InterceptorError):
        return exc.error_code
    if isinstance(exc, HTTPException) and isinstance(exc.detail, dict):
        code = exc.detail.get('code')
        return code if isinstance(code, str) else None
    return None


def refusal_row(exc: Exception, **where: Any) -> dict[str, Any]:
    """One refused row of a batch result: *where* it is, its sentence and its code.

    For a refusal the caller has already judged the reader's to see (see
    :func:`is_reader_facing_value_error`); ``code`` is left out for a sentence
    raised without one.
    """
    row: dict[str, Any] = {**where, 'error': str(exc)}
    code = refusal_code_of(exc)
    if code is not None:
        row['code'] = code
    return row


def _map_exception(exc: Exception) -> HTTPException | None:
    """Canonical HTTP counterpart for a service-layer exception.

    Returns ``None`` when *exc* must propagate unchanged — either because it is
    already an HTTP exception, or because it is not one of the mapped
    service-layer types (a stray ``TypeError`` stays a 500).

    Order matters: ``PeriodClosedError`` subclasses ``ValueError`` and must be
    matched first, or a closed period would surface as 400 instead of 409.

    Shared by both wrappers below, so the ``except`` ladder exists once: two
    copies would push each decorator past the C901 complexity guard.
    """
    if isinstance(exc, HTTPException):
        return None  # AppException and friends are already correct
    if isinstance(exc, InterceptorError):
        return AppException(status_code=422, code=exc.error_code, message=exc.message)
    if isinstance(exc, LlmPurposeUnboundError):
        # A configuration gap, not a broken request: nobody has picked an AI
        # connection for the feature yet. The code lets a frontend name the
        # purpose from its own registry; the message stays generic because the
        # registry's human labels live in the frontend translations.
        return AppException(
            status_code=503,
            code='LLM_PURPOSE_UNBOUND',
            message=get_error_message('llm_purpose_unbound', get_current_lang()),
        )
    if isinstance(exc, QuotaExceededError):
        return ForbiddenException(message=str(exc))
    if isinstance(exc, PermissionError):
        if not getattr(type(exc), 'reader_facing', True):
            return None  # the class says its text is for logs
        # One refusal, one shape: every other 4xx answer carries a code, and
        # the quota — a ``PermissionError`` of its own — already answers in
        # this envelope through the same branch above. A bare string here
        # would give the same refusal two shapes depending on which layer
        # mapped it.
        return ForbiddenException(message=str(exc))
    # Everything else a service raises has a handler of its own in app.main
    # (``EntityNotFoundError``, ``PeriodClosedError``, every ``ValueError``),
    # so it travels there unchanged.
    return None


def map_service_errors(func: Callable[..., T]) -> Callable[..., T]:  # noqa: UP047
    """Decorator for the exceptions ``app.main`` has no handler for.

    A service's refusal needs no decorator: ``ServiceRejectionError`` and its
    subclasses, ``EntityNotFoundError`` and ``PeriodClosedError`` are answered
    by the handlers in ``app.main`` on every route (``docs/api/ERRORS.md``).
    A route carries this one when a call under it may raise:

    - ``PermissionError`` or ``QuotaExceededError`` → 403 (``FORBIDDEN``
      envelope with the message). Not a global handler, because the operating
      system raises ``PermissionError`` too;
    - ``InterceptorError`` → 422 (a module's veto; some routes answer it 409
      and catch it themselves);
    - ``LlmPurposeUnboundError`` → 503 (``LLM_PURPOSE_UNBOUND`` — a feature
      whose AI connection was never picked; a configuration gap, not a fault).

    Everything else passes through untouched. Works on both sync and async
    functions (detected via ``asyncio.iscoroutinefunction``).
    """

    @wraps(func)
    async def async_wrapper(*args: Any, **kwargs: Any) -> T:
        try:
            return await func(*args, **kwargs)  # type: ignore[misc,no-any-return]
        except Exception as exc:  # mapped to an app error or re-raised unchanged
            mapped = _map_exception(exc)
            if mapped is None:
                raise
            raise mapped from exc

    @wraps(func)
    def sync_wrapper(*args: Any, **kwargs: Any) -> T:
        try:
            return func(*args, **kwargs)
        except Exception as exc:  # mapped to an app error or re-raised unchanged
            mapped = _map_exception(exc)
            if mapped is None:
                raise
            raise mapped from exc

    if asyncio.iscoroutinefunction(func):
        return async_wrapper  # type: ignore[return-value]
    return sync_wrapper
