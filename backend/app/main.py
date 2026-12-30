"""FastAPI application factory: exception handlers, middleware and router wiring (core +
dynamic modules).

Startup/shutdown lives in :mod:`app._lifespan`, the custom ASGI middlewares in
:mod:`app._middleware`.
"""

from typing import Any

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from sqlalchemy.exc import DBAPIError, IntegrityError

from app._lifespan import lifespan
from app._middleware import (
    ApiKeyBearerDeprecationMiddleware,
    BodySizeLimitMiddleware,
    LanguageMiddleware,
    PerformanceMiddleware,
    RequestIDMiddleware,
)
from app.api.about import router as about_router
from app.api.admin import router as admin_router
from app.api.ai_connections import router as ai_connections_router
from app.api.announcements import router as announcements_router
from app.api.attachments import router as attachments_router
from app.api.audit_log import router as audit_log_router
from app.api.auth import router as auth_router
from app.api.categories import router as categories_router
from app.api.data_export import router as data_export_router
from app.api.demo import router as demo_router
from app.api.invitations_public import (
    router_public as invitation_public_router,
)
from app.api.item_pagination import router as item_pagination_router
from app.api.items import router as items_router
from app.api.labels import router as labels_router
from app.api.modules import router as modules_router
from app.api.notifications import router as notifications_router
from app.api.onboarding import router as onboarding_router
from app.api.organizations import router as organizations_router
from app.api.partners import router as partners_router
from app.api.profiles import router as profiles_router
from app.api.public_pictures import router_public as picture_public_router
from app.api.roles import router as roles_router
from app.api.stock_as_of import router as stock_as_of_router
from app.api.stock_lots import router as stock_lots_router
from app.api.stock_moves import router as stock_moves_router
from app.api.stock_quants import router as stock_quants_router
from app.api.storage_types import router as storage_types_router
from app.api.storages import router as storages_router
from app.api.uoms import router as uoms_router
from app.api.uploads import router as uploads_router
from app.api.users import router as users_router
from app.api.websocket import router as websocket_router
from app.config import settings
from app.core.audit_actor import audit_actor_scope
from app.core.db_retry import (
    UNIQUE_VIOLATION,
    TransactionRetryMiddleware,
    sqlstate_of,
)
from app.core.exceptions import (
    EntityNotFoundError,
    LimitReachedError,
    NotFoundException,
    PeriodClosedError,
    ServiceRejectionError,
    is_reader_facing_value_error,
    keyed_refusal,
)
from app.core.file_storage.service import FileStorageService
from app.core.label_rendering import LabelRendererUnavailableError
from app.core.limiter import limiter, rate_limit_exceeded_handler
from app.core.limiter_middleware import RouterAwareSlowAPIMiddleware
from app.core.llm.errors import (
    LlmProviderRefusalError,
    LlmTransportError,
    classify_provider_refusal,
)

# Configure logging
from app.core.logging import (
    configure_logging,
    get_logger,
    redact_path_secrets,
)
from app.core.module_identity import (
    ModuleIdentityMiddleware,
    module_name_from_api_path,
    module_scope,
)
from app.core.module_registry import ModuleRegistry, module_registry
from app.core.module_safety import core_api_url_names
from app.core.scan_providers import (
    BarcodeScanProvider,
    LabelPoolScanProvider,
    StorageScanProvider,
)
from app.core.scan_registry import scan_registry
from app.core.security_headers import SecurityHeadersMiddleware
from app.core.version import get_platform_version
from app.core.worker_recycle import CountRequests

configure_logging()

logger = get_logger('app')

# Initialize File Storage Service
try:
    FileStorageService.initialize_from_settings()
    logger.info('✅ File Storage Service initialized')
except (OSError, ValueError) as e:
    logger.error(f'❌ Failed to initialize File Storage Service: {e}')
    if not settings.DEBUG:
        raise


app = FastAPI(
    title='Inventari API',
    description='Home Inventory Management API',
    version=get_platform_version(),
    # Dev-only: the full interactive schema on a public deployment is an unnecessary
    # information surface.
    docs_url='/docs' if settings.DEBUG else None,
    redoc_url='/redoc' if settings.DEBUG else None,
    openapi_url='/openapi.json' if settings.DEBUG else None,
    lifespan=lifespan,
    # The journal's actor (who a write belongs to when the credential was an API key) is
    # request-scoped state: set here it starts empty for every request, so none is
    # credited with another's key.
    dependencies=[Depends(audit_actor_scope)],
)

# Rate Limiter
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)  # type: ignore[arg-type]


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    from sqlalchemy.orm.exc import StaleDataError

    from app.core.edit_version import EDIT_CONFLICT
    from app.i18n.service import get_error_message, get_language_from_accept_header

    # Read from the request: this handler runs in the outermost middleware, where the
    # language ``LanguageMiddleware`` set is not visible and every reader would get
    # English.
    lang = get_language_from_accept_header(request.headers.get('accept-language', ''))
    if isinstance(exc, StaleDataError):
        # A write over a versioned row somebody wrote after it was read
        # (``app.core.edit_version``), which the retry middleware could not replay: the
        # attempt had an outside effect, or ran out of attempts. A conflict between two
        # people, not a fault, so the reader is told to reload.
        logger.warning(
            'Stale write on %s %s: %s',
            request.method,
            redact_path_secrets(request.url.path),
            exc,
        )
        return JSONResponse(
            status_code=409,
            content={
                'detail': {
                    'code': EDIT_CONFLICT,
                    'message': get_error_message('edit_conflict', lang),
                }
            },
        )
    if sqlstate_of(exc) == UNIQUE_VIOLATION:
        # A taken key the replay could not turn into an answer of the service's
        # own (``app.core.db_retry``). Nothing was written, and the reader can
        # act on that; the traceback says which key, for a missing check.
        logger.error(
            'Unique key taken on %s %s: %s',
            request.method,
            redact_path_secrets(request.url.path),
            exc,
            exc_info=exc,
        )
        return JSONResponse(
            status_code=409,
            content={
                'detail': {
                    'code': 'ALREADY_SAVED',
                    'message': get_error_message('already_saved', lang),
                    'lang': lang,
                }
            },
        )
    logger.exception(
        f'Unhandled exception on {request.method} '
        f'{redact_path_secrets(request.url.path)}: {exc}'
    )
    # A 500 answers in the envelope of every refusal, with the catalogue's generic
    # sentence: an exception's own text names tables, columns and library internals, and
    # belongs in the log above. The id is what the operator greps the log for.
    request_id = getattr(request.state, 'request_id', None)
    return JSONResponse(
        status_code=500,
        content={
            'detail': {
                'code': 'INTERNAL_ERROR',
                'message': get_error_message('internal_error', lang),
            }
        },
        headers={'X-Request-ID': request_id} if request_id else None,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Answer a 422 in the language the request arrived in.

    Same payload shape as FastAPI's default; only the sentences change. The translated
    catalogue covers the constraint types a person can act on; any other keeps
    pydantic's wording.

    A validator that refuses with ``ServiceRejectionError('<key>')`` arrives in
    ``ctx['error']``: its sentence is resolved here and the entry names the ``lang`` and
    the ``code``. Any other entry makes no language claim.
    """
    from app.i18n._validation import translate_validation_error
    from app.i18n.service import get_current_lang

    lang = get_current_lang()
    detail = []
    for error in exc.errors():
        refusal = (error.get('ctx') or {}).get('error')
        keyed = refusal if isinstance(refusal, ServiceRejectionError) else None
        # Pydantic's `ctx` can carry live objects, which JSONResponse refuses.
        error = jsonable_encoder(error)
        if keyed is not None:
            error['msg'] = keyed.sentence(lang)
            error['code'] = keyed.code
            error['lang'] = lang
        else:
            error['msg'] = translate_validation_error(error)
        detail.append(error)
    return JSONResponse(status_code=422, content={'detail': detail})


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError):
    """Answer a service's refusal (``docs/api/ERRORS.md``).

    A ``ServiceRejectionError`` is answered as its class says: the status, the
    upper-cased catalogue key as ``code`` (``STORAGE_TYPE_IN_USE``) and the sentence in
    the request language, also when it was raised inside a validator and arrives wrapped
    in pydantic's ``ValidationError`` (``keyed_refusal``). ``PeriodClosedError`` is a
    409 ``PERIOD_CLOSED``. Every other ``ValueError`` is a 400 ``VALIDATION_ERROR``.

    The text of a subclass defined under ``app.*`` reaches the reader as-is. A built-in
    ``ValueError`` or a library's subclass (pydantic's text names DTOs and echoes
    ``input_value``) is a defect: the reader gets the translated generic sentence and
    the details go to the log.

    ``lang`` is a claim about the message text, so it is only made for text translated
    here. Everything is logged with its traceback except keyed rejections, which are
    expected and would bury the real defects.

    ``AppException`` subclasses inherit from ``HTTPException``, not ``ValueError``, and
    keep their own status codes.
    """
    from app.i18n.service import get_current_lang, get_error_message

    lang = get_current_lang()
    status_code = 400
    headers = None
    keyed = keyed_refusal(exc)
    if keyed is not None:
        answer = keyed.answer()
        status_code, headers = answer.status_code, answer.headers
        detail: Any = answer.detail
    elif is_reader_facing_value_error(exc):
        logger.warning(
            'ValueError refused %s %s: %s',
            request.method,
            redact_path_secrets(request.url.path),
            exc,
            exc_info=exc,
        )
        detail = {
            'code': 'VALIDATION_ERROR',
            'message': str(exc) or 'invalid input',
        }
        if isinstance(exc, PeriodClosedError):
            status_code, detail['code'] = 409, 'PERIOD_CLOSED'
    else:
        logger.error(
            'Unhandled %s on %s %s answered with the generic message',
            type(exc).__name__,
            request.method,
            redact_path_secrets(request.url.path),
            exc_info=exc,
        )
        detail = {
            'code': 'VALIDATION_ERROR',
            'message': get_error_message('invalid_input', lang),
            'lang': lang,
        }
    # A refusal's data can hold dates and ids.
    return JSONResponse(
        status_code=status_code,
        content={'detail': jsonable_encoder(detail)},
        headers=headers,
    )


@app.exception_handler(LimitReachedError)
async def limit_reached_handler(request: Request, exc: LimitReachedError):
    """A spent limit, answered as the refusal it carries (429)."""
    return await value_error_handler(request, exc.refusal)


@app.exception_handler(EntityNotFoundError)
async def entity_not_found_handler(request: Request, exc: EntityNotFoundError):
    """A record a service did not find: 404, ``<RESOURCE>_NOT_FOUND``."""
    answer = NotFoundException(exc.resource)
    return JSONResponse(status_code=404, content={'detail': answer.detail})


#: What each stock guard is guarding, in words a caller can act on.
_STOCK_GUARD_MESSAGES = {
    'ck_items_quantity_nonneg': 'stock_would_go_negative',
    'ck_svl_remaining_not_negative': 'stock_would_go_negative',
    # Never more promised than stocked, per (product, shelf, batch, owner) grain,
    # checked at commit (the core baseline migration).
    'ck_stock_holds_within_stock': 'stock_reserved_over_quantity',
}


@app.exception_handler(IntegrityError)
async def integrity_error_handler(request: Request, exc: IntegrityError):
    """Answer a stock guard that fires with a named 409 instead of a bare 500.

    The CHECK constraints on the stock tables are the last line between a bug and a
    shelf holding less than nothing. Handled here because a violation can come from any
    write path.

    A taken unique key is raised on, for the retry around the request. Otherwise only
    the guards the dictionary names: any other violation is a bug and stays a 500.
    """
    if sqlstate_of(exc) == UNIQUE_VIOLATION:
        raise exc
    from app.i18n.service import get_current_lang, get_error_message

    detail = str(getattr(exc, 'orig', exc))
    key = next(
        (message for name, message in _STOCK_GUARD_MESSAGES.items() if name in detail),
        None,
    )
    if key is None:
        logger.exception('Unhandled integrity error: %s', exc)
        return JSONResponse(
            status_code=500,
            content={
                'detail': {
                    'code': 'INTERNAL_ERROR',
                    'message': get_error_message('internal_error', get_current_lang()),
                }
            },
        )
    lang = get_current_lang()
    logger.warning('[Stock] guard %s refused a write: %s', key, detail)
    return JSONResponse(
        status_code=409,
        content={
            'detail': {
                'code': 'STOCK_STATE_IMPOSSIBLE',
                'message': get_error_message(key, lang),
                'lang': lang,
            }
        },
    )


#: PostgreSQL's ``character_not_in_repertoire``: text with U+0000 in it, which
#: no text column and no text parameter can hold.
_NULL_CHARACTER_IN_TEXT = '22021'

#: PostgreSQL's ``untranslatable_character``: the same character inside JSON.
_NULL_CHARACTER_IN_JSON = '22P05'

#: PostgreSQL's ``string_data_right_truncation``: text longer than its column.
_TEXT_LONGER_THAN_ITS_COLUMN = '22001'

#: ``data_exception``, the code asyncpg gives an argument it cannot encode.
_DATA_EXCEPTION = '22000'

#: PostgreSQL's ``numeric_value_out_of_range``: a number past its column.
_NUMBER_PAST_ITS_COLUMN = '22003'

#: The refusal each of these database errors is answered with.
_UNSTORABLE = {
    _NULL_CHARACTER_IN_TEXT: 'text_has_a_null_character',
    _NULL_CHARACTER_IN_JSON: 'text_has_a_null_character',
    _TEXT_LONGER_THAN_ITS_COLUMN: 'text_too_long_to_store',
    _NUMBER_PAST_ITS_COLUMN: 'value_out_of_range',
}


def _driver_could_not_encode(exc: DBAPIError) -> bool:
    """Whether the driver refused a query argument as out of its type's range.

    An integer past 64 bits, or a date whose UTC reading falls outside the calendar,
    never reaches PostgreSQL: asyncpg raises its ``DataError`` from the
    ``OverflowError`` or ``ValueError``. A ``TypeError`` there is a defect and is not
    matched.
    """
    refused = getattr(exc.orig, '__cause__', None)
    return sqlstate_of(exc) == _DATA_EXCEPTION and isinstance(
        getattr(refused, '__cause__', None), OverflowError | ValueError
    )


@app.exception_handler(DBAPIError)
async def unstorable_value_handler(request: Request, exc: DBAPIError):
    """Refuse a value the database cannot hold with a 400, instead of a 500.

    Any request field can carry one (a list's ``?search=%00`` or an ``?offset=``
    past 64 bits is enough). Handled here because every path that sends a value meets
    at the database; a schema that states its limit still refuses first and names the
    field.

    Every other database error is raised on unchanged: the retry around the request
    still sees a deadlock, and the outermost handler answers a defect with the generic
    500.
    """
    key = _UNSTORABLE.get(sqlstate_of(exc) or '')
    if key is None and _driver_could_not_encode(exc):
        key = 'value_out_of_range'
    if key is None:
        raise exc
    from app.i18n.service import get_current_lang, get_error_message

    lang = get_current_lang()
    logger.warning(
        'Unstorable value refused (%s) on %s %s',
        key,
        request.method,
        redact_path_secrets(request.url.path),
    )
    return JSONResponse(
        status_code=400,
        content={
            'detail': {
                'code': key.upper(),
                'message': get_error_message(key, lang),
                'lang': lang,
            }
        },
    )


@app.exception_handler(LlmTransportError)
async def llm_transport_error_handler(request: Request, exc: LlmTransportError):
    """Map an unreachable model provider to 503, for every caller of a model.

    ``httpx`` reports "never got through" with exception types no router thinks to
    catch. Routers that can say something more specific catch it first, as vision does
    to point at the connection by name.
    """
    from app.core.llm.errors import LlmTimeoutError
    from app.i18n.service import get_current_lang, get_error_message

    # A model that ran out of time was reached: its owner needs a longer limit
    # (LLM_LOCAL_REQUEST_TIMEOUT_SECONDS) or a smaller model, not another address.
    timed_out = isinstance(exc, LlmTimeoutError)
    key = 'llm_provider_timeout' if timed_out else 'llm_provider_unreachable'
    logger.warning(
        '%s on %s %s: %s',
        'Model provider timed out' if timed_out else 'Model provider unreachable',
        request.method,
        redact_path_secrets(request.url.path),
        exc,
    )
    lang = get_current_lang()
    if exc.connection_name and exc.model_name:
        message = get_error_message(
            key,
            lang,
            name=exc.connection_name,
            model=exc.model_name,
        )
    else:
        message = get_error_message(f'{key}_generic', lang)
    return JSONResponse(
        status_code=503,
        content={
            'detail': {
                'code': 'LLM_PROVIDER_TIMEOUT'
                if timed_out
                else 'LLM_PROVIDER_UNREACHABLE',
                'message': message,
            }
        },
    )


@app.exception_handler(LlmProviderRefusalError)
async def llm_provider_refusal_handler(request: Request, exc: LlmProviderRefusalError):
    """Map a provider's refusal of the request itself to a named 503.

    A key the provider will not accept, a spent plan or balance, a model name it does
    not know: each is a setting an administrator can fix. The sentence is the one the
    vision router uses; the code names the exact kind, so a client can react without
    reading prose.
    """
    from app.i18n.service import get_current_lang, get_error_message

    key = classify_provider_refusal(exc.status_code) or 'llm_provider_unreachable'
    # ^ provider_refusal builds this type only for codes the classifier names, so the
    # fallback is unreachable.
    logger.warning(
        'Model provider refused %s %s (%s): %s',
        request.method,
        redact_path_secrets(request.url.path),
        key,
        exc,
    )
    lang = get_current_lang()
    if exc.connection_name and exc.model_name:
        message = get_error_message(
            key,
            lang,
            name=exc.connection_name,
            model=exc.model_name,
        )
    else:
        message = get_error_message(f'{key}_generic', lang)
    code = {
        'llm_provider_key_rejected': 'LLM_PROVIDER_KEY_REJECTED',
        'llm_provider_limit': 'LLM_PROVIDER_LIMIT',
        'llm_provider_model_unknown': 'LLM_PROVIDER_MODEL_UNKNOWN',
    }.get(key, 'LLM_PROVIDER_UNREACHABLE')
    return JSONResponse(
        status_code=503,
        content={'detail': {'code': code, 'message': message}},
    )


@app.exception_handler(LabelRendererUnavailableError)
async def label_renderer_unavailable_handler(
    request: Request, exc: LabelRendererUnavailableError
):
    """Map a missing label renderer to 503 (``app.core.label_rendering``).

    Rendering lives in the ``printing`` module and reaches Core through a registry; with
    nothing registered the capability is absent, which is not a fault of the request.
    """
    logger.warning(
        f'Label rendering unavailable on {request.method} '
        f'{redact_path_secrets(request.url.path)}: {exc}'
    )
    return JSONResponse(
        status_code=503,
        content={
            'detail': {
                'code': 'LABEL_RENDERER_UNAVAILABLE',
                'message': str(exc),
            }
        },
    )


# --- API Versioning (v1) ---
# Built before module discovery, which reads the surface the core occupies: every first
# path segment mounted here is a name a dropped module directory may not take
# (``core_api_url_names``).
api_v1_router = APIRouter(prefix='/api/v1')

# Mounted before discovery too, so its first segment is reserved: a module named after
# the socket would otherwise bind the core's route to itself through
# ``ModuleIdentityMiddleware``.
api_v1_router.include_router(websocket_router)

api_v1_router.include_router(auth_router, prefix='/auth', tags=['Authentication'])
api_v1_router.include_router(modules_router, prefix='/modules', tags=['Modules'])
api_v1_router.include_router(
    storage_types_router, prefix='/location-types', tags=['Location Types']
)
api_v1_router.include_router(storages_router, prefix='/locations', tags=['Locations'])
api_v1_router.include_router(uoms_router, prefix='/uoms', tags=['Units of Measure'])
api_v1_router.include_router(users_router, prefix='/users', tags=['Users'])
api_v1_router.include_router(
    ai_connections_router,
    prefix='/ai-connections',
    tags=['AI Connections'],
)
api_v1_router.include_router(audit_log_router, tags=['Audit Log'])
api_v1_router.include_router(stock_moves_router, tags=['Stock Ledger'])
api_v1_router.include_router(stock_lots_router, tags=['Stock Ledger'])
api_v1_router.include_router(stock_as_of_router, tags=['Stock Ledger'])
api_v1_router.include_router(stock_quants_router, tags=['Stock Ledger'])
api_v1_router.include_router(roles_router, tags=['Roles & Permissions'])
api_v1_router.include_router(item_pagination_router, prefix='/items', tags=['Items'])
api_v1_router.include_router(items_router, prefix='/items', tags=['Items'])
api_v1_router.include_router(
    categories_router, prefix='/categories', tags=['Categories']
)
api_v1_router.include_router(
    organizations_router, prefix='/organizations', tags=['Organizations']
)
api_v1_router.include_router(
    data_export_router,
    prefix='/organizations/data-export',
    tags=['Organizations'],
)
api_v1_router.include_router(labels_router, prefix='/labels', tags=['Labels'])
api_v1_router.include_router(admin_router, prefix='/admin', tags=['Admin'])
api_v1_router.include_router(about_router, prefix='/about', tags=['About'])
api_v1_router.include_router(
    announcements_router, prefix='/announcements', tags=['Announcements']
)
api_v1_router.include_router(
    notifications_router, prefix='/notifications', tags=['Notifications']
)
api_v1_router.include_router(attachments_router, prefix='', tags=['Attachments'])
api_v1_router.include_router(partners_router, prefix='/partners', tags=['Partners'])
api_v1_router.include_router(profiles_router, prefix='/profiles', tags=['Profiles'])
api_v1_router.include_router(
    onboarding_router, prefix='/onboarding', tags=['Onboarding']
)
api_v1_router.include_router(demo_router, prefix='/demo', tags=['Demo'])

# Discover modules in TESTING too: SQLAlchemy needs their imports to resolve string
# relationships across modules; the heavier lifecycle is gated in the lifespan. A
# module's login-free routes mount beside the core's under ``/public/``, so the names
# the core answers to there are reserved as well.
_core_public_names = frozenset(
    name
    for route in [*invitation_public_router.routes, *picture_public_router.routes]
    if (name := module_name_from_api_path(getattr(route, 'path', '')))
)
module_registry.discover_modules(
    extra_reserved_names=core_api_url_names(api_v1_router) | _core_public_names
)

# Register core scan providers with explicit priorities
scan_registry.register(StorageScanProvider(), priority=10)
scan_registry.register(LabelPoolScanProvider(), priority=20)
scan_registry.register(BarcodeScanProvider(), priority=100)  # Fallback


def _register_module_contributions(registry: ModuleRegistry) -> None:
    """Let every module add its contributions.

    A module that raises here is degraded, not fatal: the rest of the app
    still starts, and the store names this step to an administrator.
    """
    for module in registry.get_all():
        try:
            with module_scope(module.metadata.name):
                module.register_contributions()
        except Exception as exc:  # one broken module must not crash app startup
            logger.error(
                f'[Startup] Failed to register contributions for '
                f'{module.metadata.name}: {exc}',
                exc_info=True,
            )
            registry.mark_degraded(module.metadata.name, 'contributions')


# Register dynamic contributions from modules (e.g. OFFScanProvider with priority 50)
_register_module_contributions(module_registry)

# Middleware: the first one added sits innermost. The body-size gate goes in first so
# that its refusal flows out through every layer that decorates a response (CORS,
# security headers, the performance log). Nothing between it and the handlers reads the
# body.
app.add_middleware(BodySizeLimitMiddleware)

# Tells the worker's memory watch when a request is in flight, so a worker that has
# grown is replaced between requests, never under one.
app.add_middleware(CountRequests)

# Replay for requests the database aborted (SQLSTATE 40001/40P01). Outside the body-size
# gate: its own byte cap is far below that one, so an upload is never buffered for a
# retry. Inside the decorators: a replay re-enters only the app, so one request keeps
# one request id, one rate-limit count and one performance record.
app.add_middleware(TransactionRetryMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        settings.FRONTEND_URL,
        'http://localhost:5173',
        'http://localhost:3000',
    ]
    if settings.DEBUG
    else [settings.FRONTEND_URL],
    allow_credentials=True,
    allow_methods=['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allow_headers=[
        'Content-Type',
        'Authorization',
        'X-API-Key',
        'Accept-Language',
        'If-Match',
    ],
    # The version an edit names in If-Match (``app.core.edit_version``).
    expose_headers=['ETag'],
)

# A cookie that can fail any API call: development only, and never with DEBUG off.
if settings.QA_FAULT_INJECTION and settings.DEBUG:
    from app.core.qa_fault_injection import FaultInjectionMiddleware

    app.add_middleware(FaultInjectionMiddleware)
    logger.warning('QA fault injection is ON: a qa_fail cookie will fail API requests.')

app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(PerformanceMiddleware)
app.add_middleware(LanguageMiddleware)
app.add_middleware(RequestIDMiddleware)
# Binds the module a request is routed to (app.core.module_identity) before routing, so
# every dependency and endpoint of its router shares it. Inert for core routes.
app.add_middleware(ModuleIdentityMiddleware)
app.add_middleware(RouterAwareSlowAPIMiddleware)
# Outside the limiter, the outermost layer that answers without reaching a route: a 429
# to a Bearer key has to carry the deprecation header too.
app.add_middleware(ApiKeyBearerDeprecationMiddleware)

# Uploads are served ONLY through this router, which verifies organization ownership per
# file (app/api/uploads.py). Never mount StaticFiles on /uploads: it would serve every
# org's files to anyone who guesses a path.
app.include_router(uploads_router)


def _register_module_routes(registry: ModuleRegistry, router: APIRouter) -> None:
    """Mount every module's routes under its own prefix.

    A module whose routes raise is degraded, not fatal: the others still
    answer, and the store names this step to an administrator.
    """
    for module in registry.get_all():
        logger.info(
            f'[Startup] Registering routes for module: {module.metadata.name}...'
        )
        try:
            m_router = module.register_routes()
            prefix = f'/{module.metadata.name.replace("_", "-")}'
            router.include_router(
                m_router, prefix=prefix, tags=[module.metadata.display_name]
            )
            logger.info(f'[Startup] Routes registered for: {module.metadata.name}')
        except Exception as exc:  # one module's routes must not stop the others
            logger.error(
                f'[Startup] Failed to register routes for {module.metadata.name}: {exc}',
                exc_info=True,
            )
            registry.mark_degraded(module.metadata.name, 'routes')


_register_module_routes(module_registry, api_v1_router)

app.include_router(api_v1_router)


def _register_module_public_routes(registry: ModuleRegistry, target: FastAPI) -> None:
    """Mount every module's login-free router under ``/public/<module>/``.

    Outside ``/api/v1``: nothing signed in stands in front of these routes. A
    module whose router cannot be mounted is degraded like any other.
    """
    for module in registry.get_all():
        name = module.metadata.name
        try:
            public = module.register_public_routes()
            if public is not None:
                target.include_router(
                    public,
                    prefix=f'/public/{name.replace("_", "-")}',
                    tags=[module.metadata.display_name],
                )
        except Exception as exc:  # one module's routes must not stop the others
            logger.error(
                f'[Startup] Failed to register public routes for {name}: {exc}',
                exc_info=True,
            )
            registry.mark_degraded(name, 'routes')


_register_module_public_routes(module_registry, app)

# Public (unauthenticated) invitation check — registered outside /api/v1/
app.include_router(invitation_public_router)
app.include_router(picture_public_router)


# Compatibility / Root endpoints
@app.get('/api/')
async def api_root():
    return {
        'message': 'Inventari API',
        'current_version': 'v1',
        'versions': ['v1'],
        'docs': '/docs',
    }


@app.get('/')
@limiter.exempt
async def health_check_root():
    return {'status': 'healthy', 'version': get_platform_version()}


@app.get('/health')
@limiter.exempt
async def health_check():
    return {'status': 'healthy', 'version': get_platform_version()}


@app.get('/health/ready')
@limiter.exempt
async def readiness_check():
    """Readiness probe: verifies DB and Redis connectivity.

    Returns 503 when a dependency is unreachable so orchestrators
    (docker-compose healthcheck, k8s readinessProbe) stop routing traffic.
    """
    import app.database as database
    from app.core._event_bus import event_bus

    checks: dict[str, str] = {}

    if database.async_engine is not None:
        try:
            from sqlalchemy import text

            async with database.async_engine.connect() as conn:
                await conn.execute(text('SELECT 1'))
            checks['database'] = 'ok'
        except Exception as exc:  # noqa: BLE001 — readiness reports a failed check, it does not raise
            logger.warning('[Readiness] DB check failed: %s', exc)
            checks['database'] = 'error'
    else:
        checks['database'] = 'not_initialized'

    redis_client = event_bus._redis
    if redis_client is not None:
        try:
            await redis_client.ping()
            checks['redis'] = 'ok'
        except Exception as exc:  # noqa: BLE001 — readiness reports a failed check, it does not raise
            logger.warning('[Readiness] Redis check failed: %s', exc)
            checks['redis'] = 'error'
    else:
        checks['redis'] = 'not_connected'

    all_ok = all(status == 'ok' for status in checks.values())
    return JSONResponse(
        status_code=200 if all_ok else 503,
        content={'status': 'ready' if all_ok else 'not_ready', 'checks': checks},
    )
