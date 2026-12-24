from typing import Any, Self

from app.core.exceptions import ServiceRejectionError


class ApprovalError(ServiceRejectionError):
    """A business-rule refusal; the envelope answers with its key as the ``code``."""

    @classmethod
    def translated(cls, key: str, **params: Any) -> Self:
        """Build the error with its message in the reader's language.

        Refusals reach a toast verbatim, here and in the modules that proxy the
        engine, so never raise one with an English literal. Only
        ``ApprovalNotFoundError`` is replaced on the way, by a 404 with a message
        of its own.
        """
        return cls(key, **params)


class ApprovalRequiredError(ApprovalError):
    """Raised when an operation requires approval but it's missing (or is REJECTED)."""


class ApprovalStageUnsolvableError(ApprovalError):
    """Raised when a stage nobody could decide is being saved.

    Its own class, so it gets its own code: the form offers to save the stage
    anyway, and cannot tell this from other conflicts by a translated sentence.
    """


class ApprovalScopeChangedError(ApprovalError):
    """Raised when a workflow is switched on against a scope that has moved.

    The reader agreed to a rule other than the one that would hold. Its own
    class, so it gets its own code and the dialog can read the new scope and ask
    again.
    """


class ApprovalScopeRequiredError(ApprovalError):
    """Raised when a workflow is switched on without the scope the reader saw.

    Nobody may bring a workflow into force under a rule they were not shown.
    Answered 422, naming ``expected_scope``.
    """


class ApprovalNotFoundError(ApprovalError):
    """Raised when a workflow or request does not exist; routers answer 404."""
