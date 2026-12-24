"""HTTP mapping for this module's service exceptions.

``ApprovalError`` is a ``ValueError``, which the application answers with 400,
but half of these endpoints need a 409, and its subclass
``ApprovalNotFoundError`` must stay a 404.
"""

from __future__ import annotations

from collections.abc import Callable
from functools import wraps
from typing import Any, TypeVar

from app.core.exceptions import (
    AppException,
    ConflictException,
    NotFoundException,
    refusal_code,
)

from .exceptions import (
    ApprovalError,
    ApprovalNotFoundError,
    ApprovalScopeChangedError,
    ApprovalScopeRequiredError,
    ApprovalStageUnsolvableError,
)

T = TypeVar('T')


def map_approval_errors(
    resource: str, *, conflict: bool = False
) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Map approval failures to HTTP: 404 for *resource*, 400 (or 409) otherwise.

    ``conflict=True`` is for endpoints where a broken rule means "the state says
    no", such as a request for something already under approval.
    """

    def decorate(func: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(func)
        async def wrapper(*args: Any, **kwargs: Any) -> Any:
            try:
                return await func(*args, **kwargs)
            except ApprovalNotFoundError as exc:
                raise NotFoundException(resource=resource) from exc
            except ApprovalStageUnsolvableError as exc:
                # Its own code: the form may offer to save the stage anyway.
                raise ConflictException(
                    code='APPROVAL_STAGE_UNSOLVABLE', message=str(exc)
                ) from exc
            except ApprovalScopeChangedError as exc:
                # Its own code: the dialog re-reads the scope and asks again.
                raise ConflictException(
                    code='APPROVAL_SCOPE_CHANGED', message=str(exc)
                ) from exc
            except ApprovalScopeRequiredError as exc:
                raise AppException(
                    status_code=422, code='APPROVAL_SCOPE_REQUIRED', message=str(exc)
                ) from exc
            except ApprovalError as exc:
                if conflict:
                    raise ConflictException(
                        code=refusal_code(exc, 'APPROVAL_ERROR'),
                        message=str(exc),
                    ) from exc
                raise

        return wrapper

    return decorate
