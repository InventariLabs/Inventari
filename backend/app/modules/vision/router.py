import time
from typing import Any

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Request,
    UploadFile,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import (
    AppException,
    catalogue_refusal,
    catalogue_status_refusal,
    rejection_code,
)
from app.core.file_signature import validate_signature
from app.core.limiter import limiter
from app.core.logging import get_logger
from app.core.modules import require_module
from app.core.public_api.llm import (
    LlmContractError,
    LlmEmptyAnswerError,
    LlmProviderRefusalError,
    LlmPurposeUnboundError,
    LlmTimeoutError,
    LlmTransportError,
    classify_provider_refusal,
)
from app.core.upload_validation import (
    ImageUnreadableError,
    format_size_limit,
    read_capped_upload,
)
from app.i18n import Language
from app.i18n.service import get_current_lang, get_error_message

from .schemas import VisionExtractResponse
from .service import VisionService

# Explicit whitelist — blocks image/jpg, image/svg+xml, image/heic etc.
_ALLOWED_IMAGE_MIME_TYPES = frozenset(
    {'image/jpeg', 'image/png', 'image/webp', 'image/gif'}
)

#: What one photograph may weigh: above any phone camera's output and a quarter of the
#: request ceiling the middleware enforces (pinned by
#: ``test_a_per_file_limit_is_reachable.py``). The service scales every image to
#: 1200x1200 before a model sees it, so a larger file carries nothing more.
_MAX_IMAGE_BYTES = 10 * 1024 * 1024

logger = get_logger(__name__)

router = APIRouter(dependencies=[Depends(require_module('vision'))])


async def _read_images(images: list[UploadFile], lang: Language) -> list[bytes]:
    """Validate and read the uploaded images into memory."""
    upload_start = time.perf_counter()
    image_bytes_list: list[bytes] = []
    for image in images:
        # A whitelist, because startswith('image/') accepts image/svg+xml (script
        # injection), image/jpg (non-standard) and image/heic (unsupported by Pillow).
        if (
            not image.content_type
            or image.content_type not in _ALLOWED_IMAGE_MIME_TYPES
        ):
            raise catalogue_refusal(
                'vision_unsupported_image_type',
                filename=image.filename or '',
                content_type=image.content_type or '',
                accepted=', '.join(sorted(_ALLOWED_IMAGE_MIME_TYPES)),
            )
        # This bounds what lands in memory, per image. Starlette has already spooled the
        # whole multipart body before this handler ran; the wire is bounded by
        # MAX_REQUEST_BODY_SIZE in BodySizeLimitMiddleware.
        try:
            content = await read_capped_upload(
                image, get_current_lang(), _MAX_IMAGE_BYTES
            )
        except ValueError as exc:
            # 413 with the same code as every other image endpoint; the message names
            # this endpoint's own ceiling, not the middleware's.
            raise AppException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                code='FILE_TOO_LARGE',
                message=get_error_message(
                    'image_too_large',
                    get_current_lang(),
                    limit=format_size_limit(_MAX_IMAGE_BYTES),
                ),
            ) from exc
        validate_signature(content, image.content_type)
        image_bytes_list.append(content)

    if not image_bytes_list:
        raise catalogue_refusal('no_valid_images')
    logger.info(
        '[Performance] Reading %d images from request took %.2fs',
        len(image_bytes_list),
        time.perf_counter() - upload_start,
    )
    return image_bytes_list


def _with_connection(
    status_code: int, exc: Exception, key: str, lang: Language
) -> AppException:
    """The refusal naming the connection, or its placeholder-free twin.

    A structural client and the env-var fallback carry no connection name, and a reader
    must never be shown a literal ``{name}``. The code is the key's either way.
    """
    connection_name = getattr(exc, 'connection_name', None)
    model_name = getattr(exc, 'model_name', None)
    if connection_name and model_name:
        message = get_error_message(key, lang, name=connection_name, model=model_name)
    else:
        message = get_error_message(f'{key}_generic', lang)
    return AppException(
        status_code=status_code,
        code=rejection_code(key),
        message=message,
        extra={'lang': lang},
    )


def _reraise_llm_failure(
    exc: Exception, lang: Language, unusable_key: str
) -> AppException:
    """Turn a failed extraction into an answer the photographer can act on."""
    if isinstance(exc, ImageUnreadableError):
        # The model never saw the photograph: not a picture, a broken one, or a canvas
        # too large to decode. Answered as by every other picture upload.
        return catalogue_refusal('image_unreadable', lang=lang)
    if isinstance(exc, LlmPurposeUnboundError):
        # Nobody has picked a connection yet. An administrator fixes that in Settings; a
        # server error would send them to the logs.
        logger.warning('[Vision] %s', exc)
        return catalogue_status_refusal(
            'vision_ai_not_configured', status.HTTP_503_SERVICE_UNAVAILABLE, lang=lang
        )
    if isinstance(exc, LlmProviderRefusalError):
        # The provider refused the key, the budget or the model name: settings a person
        # can fix, so the answer names which.
        key = classify_provider_refusal(exc.status_code) or 'llm_provider_unreachable'
        # ^ provider_refusal builds this type only for codes the classifier names; the
        # fallback is unreachable and keeps the type total.
        logger.warning('[Vision] Provider refused the request (%s): %s', key, exc)
        return _with_connection(status.HTTP_503_SERVICE_UNAVAILABLE, exc, key, lang)
    if isinstance(exc, LlmTransportError):
        # Another photograph would change nothing here, so the answer must not send the
        # reader back to the camera. The two causes have separate messages: an address,
        # a certificate or a service that is down; or a limit
        # (LLM_LOCAL_REQUEST_TIMEOUT_SECONDS) or a model too big for its machine.
        timed_out = isinstance(exc, LlmTimeoutError)
        key = 'llm_provider_timeout' if timed_out else 'llm_provider_unreachable'
        logger.warning(
            '[Vision] %s: %s',
            'The model ran out of time' if timed_out else 'Could not reach the model',
            exc,
        )
        return _with_connection(status.HTTP_503_SERVICE_UNAVAILABLE, exc, key, lang)
    if isinstance(exc, LlmEmptyAnswerError):
        # The photograph is not the problem: the model does not read images at all, or
        # it spent its whole token budget before writing anything.
        logger.warning('[Vision] The model returned no content: %s', exc)
        return _with_connection(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            exc,
            'vision_model_returned_nothing',
            lang,
        )
    if isinstance(exc, LlmContractError):
        # The provider answered, unusably. The parser's own words ("Expecting value:
        # line 1 column 1") mean nothing to whoever took the photo.
        logger.warning('[Vision] Unusable answer from the model: %s', exc)
        return _with_connection(
            status.HTTP_422_UNPROCESSABLE_CONTENT, exc, unusable_key, lang
        )
    # No answer at all: transport, configuration.
    logger.exception('[Vision] Extraction failed before an answer arrived')
    return catalogue_status_refusal(
        'internal_error', status.HTTP_500_INTERNAL_SERVER_ERROR, lang=lang
    )


@router.post(
    '/extract',
    response_model=VisionExtractResponse,
    dependencies=[require_permission('vision:extract')],
)
@limiter.limit('20/minute')
async def extract_from_image(
    request: Request,
    images: list[UploadFile] = File(..., description='Product label photos'),
    context_tag: str | None = Form(
        None,
        description=(
            'What the label was printed for (e.g. "equipment"). Decides which '
            'modules contribute extra fields to the reading.'
        ),
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> VisionExtractResponse:
    """Read a label off one or more photographs of the same item."""
    lang = get_current_lang()
    org_id = require_org(current_user)

    image_bytes_list = await _read_images(images, lang)

    try:
        return await VisionService.extract_from_bytes_list(
            image_bytes_list=image_bytes_list,
            db=db,
            organization_id=org_id,
            user_id=current_user.id,
            context_tag=context_tag,
            # A barcode legible on the photograph goes through the same
            # resolvers a scanned one does.
            user=current_user,
        )
    except (
        LlmPurposeUnboundError,
        LlmContractError,
        OSError,
        RuntimeError,
        ValueError,
    ) as exc:
        raise _reraise_llm_failure(exc, lang, 'vision_label_not_understood') from exc


@router.post(
    '/extract-nutrition',
    response_model=dict[str, Any],
    dependencies=[
        Depends(require_module('nutrition')),
        require_permission('vision:extract'),
    ],
)
@limiter.limit('20/minute')
async def extract_nutrition(
    request: Request,
    file: UploadFile = File(..., description='Photo of nutrition table'),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> dict[str, Any]:
    """Read the nutrition values off a single photograph of a nutrition table.

    The fields of the answer are declared by the nutrition module. Requires the same
    permission as ``/extract``, ``vision:extract``.
    """
    lang = get_current_lang()
    org_id = require_org(current_user)

    image_bytes_list = await _read_images([file], lang)

    try:
        return await VisionService.extract_contributed_fields(
            module='nutrition',
            image_bytes_list=image_bytes_list,
            db=db,
            organization_id=org_id,
            user_id=current_user.id,
            action_type='extract_nutrition',
        )
    except (
        LlmPurposeUnboundError,
        LlmContractError,
        OSError,
        RuntimeError,
        ValueError,
    ) as exc:
        raise _reraise_llm_failure(
            exc, lang, 'vision_nutrition_not_understood'
        ) from exc
