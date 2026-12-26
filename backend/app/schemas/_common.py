from typing import Any

from pydantic import BaseModel

from app.schemas.auth import EmailDeliveryCoverage
from app.schemas.sign_in_provider import SignInOption

#: A request field and the column it is written to, where the two names
#: differ: a client meets a location, the tables keep their storage spelling.
_COLUMN_FOR_FIELD = {
    'location_id': 'storage_location_id',
    'location_type_id': 'storage_type_id',
}


def keyed_by_column(data: dict[str, Any]) -> dict[str, Any]:
    """*data*, a request's ``model_dump``, keyed by the columns it writes.

    Interceptors, the audit line and the history read column names, so a request is
    translated once, where it is dumped.
    """
    return {_COLUMN_FOR_FIELD.get(key, key): value for key, value in data.items()}


#: What a preview cell may hold once pandas has read it.
SheetPreviewValue = str | int | float | None


class RefusedRowsFile(BaseModel):
    """The rows an import refused, as a file to correct and upload alone."""

    filename: str
    content_base64: str


class SheetAnalysisResponse(BaseModel):
    """What the mapping step is told about an uploaded sheet.

    The preview shows a shifted header row or a wrong delimiter before any row is
    written.
    """

    headers: list[str]
    #: The first rows with a date-shaped column written as the day the import
    #: will store it, in words. Shown for a column mapped to a date field.
    preview_rows: list[dict[str, SheetPreviewValue]]
    #: The same rows as the file writes them, for a column mapped to a text field: a
    #: batch or serial number that reads like a date keeps its characters.
    preview_rows_as_written: list[dict[str, SheetPreviewValue]]
    total_rows: int
    #: Per header, how many rows of the whole sheet carry a non-empty value: a warning
    #: about the data must speak about the file, not the few preview rows.
    filled_counts: dict[str, int]
    #: Per header, the preview rows (by position, from 0) whose cell is text and not a
    #: number, which a number field would refuse.
    preview_not_numbers: dict[str, list[int]]


class MessageResponse(BaseModel):
    message: str


class InitStatusResponse(BaseModel):
    is_initialized: bool
    #: True on the public demo, where the organization's email settings are refused and
    #: every message is caught in the demo inbox. Screens read this, not whether
    #: ``demo_inbox_url`` is set: the two are configured independently.
    is_demo: bool = False
    #: Whether this installation can send mail at all; without it the request-access
    #: page promises no e-mail.
    email_delivery_configured: bool = False
    #: Whether that mail reaches every organization or only some. The approval link goes
    #: out through the approving administrator's server, which an anonymous visitor
    #: cannot know.
    email_delivery_coverage: EmailDeliveryCoverage = EmailDeliveryCoverage.NONE
    #: Set only on a public demo: the URL of the Mailpit inbox that catches every
    #: message, linked from the sign-in screen.
    demo_inbox_url: str | None = None
    #: Who runs this installation and how to reach them (an email address or a URL), for
    #: the public privacy page. ``None`` when not configured.
    operator_name: str | None = None
    operator_contact: str | None = None
    #: How many days this installation keeps its server logs, stated on the privacy
    #: page. It repeats the operator's journald retention (DEPLOYMENT.md, "Keeping the
    #: server's logs"); the application does not enforce it.
    log_retention_days: int = 30
    #: The outside provider people may sign in with, when one is turned on.
    sign_in_provider: SignInOption | None = None
    #: False when people sign in only through that provider.
    passwords_enabled: bool = True


class BulkUpdateResponse(BaseModel):
    updated: int


class ImageUploadResponse(BaseModel):
    image_url: str


class LogoUploadResponse(BaseModel):
    """The stored org-scoped path of the uploaded logo.

    The browser reads it at ``/uploads/{logo_url}``, the PDF service from storage.
    """

    logo_url: str


class LabelUnassignResponse(BaseModel):
    message: str


class ModuleToggleResponse(BaseModel):
    success: bool
    enabled_modules: list[str]


class ModuleEnablePreview(BaseModel):
    """What switching a module on would put into motion."""

    resumes: int


class ModuleSettingsResponse(BaseModel):
    settings: dict[str, Any]
    settings_schema: dict[str, Any] | None = None


class ModuleSettingsUpdateResponse(BaseModel):
    status: str


class SkuSchemaResponse(BaseModel):
    sku_schema: dict[str, Any]


class RegistrationRequestResponse(BaseModel):
    message: str


class RegistrationApproveResponse(BaseModel):
    message: str
    registration_token: str
    registration_link: str
    email_sent: bool


class LogoutResponse(BaseModel):
    message: str


class TestEmailResponse(BaseModel):
    message: str


class AttachmentDeleteResponse(BaseModel):
    message: str
