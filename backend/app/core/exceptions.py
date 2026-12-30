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
from pydantic import BaseModel as PydanticBaseModel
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
        # ``headers`` stays outside the envelope: a 401's ``WWW-Authenticate`` is read
        # by the client's auth layer.
        super().__init__(status_code=status_code, detail=detail, headers=headers)


class NotFoundException(AppException):
    """404 — resource not found.

    Without *lang* the sentence is in the request's language.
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

    ``details`` lands verbatim in the structured ``detail`` payload (e.g.
    ``conflicts`` rows).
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

    ``details`` lands verbatim in the structured ``detail`` payload: a shortage
    dialog reads its rows there.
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

    Not ``LookupError`` itself, the base of ``KeyError`` and ``IndexError``: a
    coding mistake stays a 500.

    Takes a **resource slug**, not a sentence: ``NotFoundException`` derives the
    i18n key and the machine code from it, so a sentence would yield
    ``code='RECIPE 42 NOT FOUND_NOT_FOUND'``. The test in
    ``tests/unit/test_exception_resource_slugs.py`` sees only direct
    ``NotFoundException`` calls, not this path.

    ``detail`` is for logs; it never reaches the HTTP body.
    """

    def __init__(self, resource: str, detail: str | None = None) -> None:
        self.resource = resource
        super().__init__(detail or f'{resource} not found')


class LotExpiryConflictError(AppException):
    """409: a batch is on record with another expiry date than the goods state.

    A batch has one date, and which is right is a person's call, at every door
    that takes goods in. One row per batch, naming both dates. The same call goes
    again with the chosen ``expiry_date`` and the other as
    ``rejected_expiry_date``.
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

    A service raises it with the catalogue key of the sentence; the class sets
    the status (400 here, others in the subclasses). The handler in
    ``app.main`` answers it (:meth:`answer`), so a router neither catches it nor
    picks its status.

    A ``ValueError`` translated eagerly (in the request language when raised
    inside a request), so ``except ValueError`` blocks and ``str(exc)`` readers
    (email builders, background jobs) see the sentence, not the key.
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

        ``sentence_key`` names a catalogue key used only for the words; ``key`` stays
        the released code a client branches on. *plural* is the number the
        sentence's counted noun agrees with ("line 1 names", "lines 1, 4 name").
        """
        key = self.sentence_key or self.key
        if self.plural is None:
            return get_error_message(key, lang, **self.kwargs)
        return get_plural_error_message(key, self.plural, lang, **self.kwargs)

    @property
    def code(self) -> str:
        """The machine code a client branches on: the catalogue key, upper-cased.

        The sentence changes with the request language, the code never does.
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

    A record that is not there is :class:`EntityNotFoundError`.
    """

    status_code = 404


class ConflictRejectionError(ServiceRejectionError):
    """409 — what is already stored stands in the way: a taken name, a last holder."""

    status_code = 409


class CodedRejectionError(ServiceRejectionError):
    """A catalogued refusal that also names the reason by a code of its own.

    Raised as ``Error('<key>', code='<machine code>', **context)``. Clients
    branch on ``code``, not on the upper-cased key; the sentence comes from
    *key* in the request language, with a list in the context joined by commas
    (``context`` keeps it a list).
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

    A client reads e.g. which modules were refused from the body.
    """

    status_code = 409

    @property
    def details(self) -> dict[str, object]:
        return self.context


class LimitReachedError(Exception):
    """A call refused at its gate because a limit is spent; answered as *refusal*.

    Not a ``ValueError``: code around a model call reads one as an unusable answer
    and carries on without the model, hiding a spent budget.
    """

    def __init__(self, refusal: ServiceRejectionError) -> None:
        super().__init__(str(refusal))
        self.refusal = refusal


class ContractViolationError(Exception):
    """A caller broke a Core contract (malformed event name, unnamed secret,
    unreadable settings schema).

    Deliberately **not** a ``ValueError``: the global 400 handler would show the
    reader a sentence written for a developer. It surfaces as a 500 with the
    traceback in the log.
    """


class PeriodClosedError(ValueError):
    """Raised when a stock-mutating operation targets a closed inventory period.

    Answered 409 ``PERIOD_CLOSED`` by the handler in ``app.main``. In Core so a
    module can import it without depending on the warehouse module.
    """


class QuotaExceededError(PermissionError):
    """Raised when an organization stands at a limit it is configured with.

    Its own type so that answering it does not mean answering every
    ``PermissionError``. :func:`map_service_errors` gives it the ``FORBIDDEN``
    envelope with the message, the one shape the limit answers with through
    every door.
    """


class RoleInUseError(ValueError):
    """Raised when a custom role is deleted while somebody still holds it.

    The router maps it to 409; ``holders`` says who stands in the way.
    """

    def __init__(self, role_name: str, *, holders: list[UUID]) -> None:
        super().__init__(
            f'Role "{role_name}" is still held by {len(holders)} member(s)'
        )
        self.role_name = role_name
        self.holders = holders


class StockUnavailableError(ValueError):
    """Raised when a location cannot give up the stock an operation asked for.

    Answered 400 by the ``ValueError`` handler, the message intact. ``code`` is
    the contract a caller branches on; the message is free to be reworded.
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

    A ``ValueError`` subclass defined under ``app.*`` is a deliberate refusal
    meant for the reader. A built-in ``ValueError`` (``uuid.UUID``, ``int``) or a
    library's subclass (pydantic's ``ValidationError``, ``json.JSONDecodeError``)
    speaks to a programmer and may echo input: a generic sentence, and the
    traceback in the log.

    A class defined here opts out with ``reader_facing = False``
    (``LlmContractError`` carries a preview of what the model sent).

    Decided by the defining module, so there is no registry to drift.
    """
    exc_type = type(exc)
    if not getattr(exc_type, 'reader_facing', True):
        return False  # the class says its text is for logs
    return exc_type.__module__.startswith('app.')


def keyed_refusal(exc: ValueError) -> ServiceRejectionError | None:
    """The catalogued refusal *exc* is, or carries; ``None`` when it has none.

    A ``ServiceRejectionError`` from a validator arrives wrapped in pydantic's
    ``ValidationError``; the one in ``ctx['error']`` is answered as itself, as
    the 422 handler does.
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

    For a router answering with a status of its own (``docs/api/ERRORS.md`` says
    where it may); use this, never ``str(exc)``. An error that is not
    reader-facing (:func:`is_reader_facing_value_error`) is raised again, so
    ``app.main`` logs its traceback and answers with the generic sentence.
    """
    if not is_reader_facing_value_error(exc):
        raise exc
    return str(exc)


def refusal_code(exc: ValueError, fallback: str) -> str:
    """The code a router answers with for a refusal it maps to a status of its own.

    The refusal's catalogue key when it has one; *fallback*, the router's code for
    its status, only for a sentence raised without a key: the status may be the
    router's, the reason is the service's.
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

    For a router or a dependency (a service raises ``ServiceRejectionError``);
    same envelope: ``code`` is the key upper-cased, ``message`` its sentence in
    the request language.

    *field* names the request field at fault and fills ``{field}``; *lang*
    overrides the request language (a sign-up answers in the language it chose);
    *plural* is the number a counted noun agrees with (see
    :func:`get_plural_error_message`); other keyword arguments fill the
    placeholders.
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


def refuse_named_nulls(data: PydanticBaseModel, not_clearable: set[str]) -> None:
    """Refuse a named null on a column that cannot be cleared.

    backend/AGENTS.md §2b: an omitted key leaves the column alone, a named null
    clears a nullable one, and a named null on a NOT NULL one gets a 400 naming the
    field, never a silent no-op the operator reads as success.
    """
    sent = data.model_fields_set
    attempts = sorted(f for f in not_clearable & sent if getattr(data, f) is None)
    if attempts:
        raise catalogue_refusal('field_cannot_be_cleared', fields=', '.join(attempts))


#: How Jinja names the block still open when a layout ran out, or met a closing
#: tag its open tags do not expect.
_UNCLOSED_BLOCK_RE = re.compile(
    r"The innermost block that needs to be closed is '(\w+)'"
)
_UNKNOWN_TAG_RE = re.compile(r"unknown tag '(\w+)'")
_UNKNOWN_FILTER_RE = re.compile(r"[Nn]o (?:filter|test) named '([^']+)'")


def template_error_line(exc: BaseException) -> int:
    """The line of the template an error came from.

    A runtime error (a division by zero) carries it only in the traceback frame
    of the compiled template.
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

    The engine complains in English, so each kind the author can act on has its
    own sentence, carrying the names they typed.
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

    ``exc`` is whatever the render raised: a ``TemplateSyntaxError`` or an error
    from the layout's own code.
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

    The key is its ``code``, so a client tells "this key may not create keys"
    from "the module is off" without reading prose. *headers* stays beside the
    envelope (a 401's ``WWW-Authenticate``).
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

    For the ``{..., 'error': <sentence>}`` rows of a batch answering 200: the
    catalogue key, an interceptor's own code, the code of a nested envelope, or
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

    Only for a refusal already judged reader-facing
    (:func:`is_reader_facing_value_error`); ``code`` is left out when there is
    none.
    """
    row: dict[str, Any] = {**where, 'error': str(exc)}
    code = refusal_code_of(exc)
    if code is not None:
        row['code'] = code
    return row


def _map_exception(exc: Exception) -> HTTPException | None:
    """Canonical HTTP counterpart for a service-layer exception.

    ``None`` means *exc* propagates unchanged: it is already an HTTP exception or
    is not a mapped type.
    """
    if isinstance(exc, HTTPException):
        return None  # AppException and friends are already correct
    if isinstance(exc, InterceptorError):
        return AppException(status_code=422, code=exc.error_code, message=exc.message)
    if isinstance(exc, LlmPurposeUnboundError):
        # A configuration gap: no AI connection picked for the feature. The
        # message stays generic because the purpose labels live in the frontend
        # translations, keyed by the code.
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
        # Same envelope as the quota above: one refusal, one shape.
        return ForbiddenException(message=str(exc))
    # Everything else has a handler in app.main (``EntityNotFoundError``,
    # ``PeriodClosedError``, every ``ValueError``).
    return None


def map_service_errors(func: Callable[..., T]) -> Callable[..., T]:  # noqa: UP047
    """Decorator for the exceptions ``app.main`` has no handler for.

    ``ServiceRejectionError`` (and subclasses), ``EntityNotFoundError`` and
    ``PeriodClosedError`` need none (``docs/api/ERRORS.md``). A route carries
    this when a call under it may raise:

    - ``PermissionError`` or ``QuotaExceededError`` → 403 ``FORBIDDEN`` with the
      message. Not a global handler: the operating system raises
      ``PermissionError`` too;
    - ``InterceptorError`` → 422 (a module's veto; a route wanting 409 catches it
      itself);
    - ``LlmPurposeUnboundError`` → 503 ``LLM_PURPOSE_UNBOUND``.

    Everything else passes through. Works on sync and async functions.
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
