"""Request and response shapes of the print queue."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

JobStatus = Literal['queued', 'printing', 'printed', 'failed']

#: The printing protocol this server speaks. The server refuses an agent whose protocol
#: is outside ``PROTOCOL_MIN_VERSION``–``PROTOCOL_VERSION``. Raise ``PROTOCOL_VERSION``
#: by one when a change would break an agent; leave ``PROTOCOL_MIN_VERSION`` while the
#: older agents in the field still work.
PROTOCOL_VERSION = 1
PROTOCOL_MIN_VERSION = 1

#: Copies of one label a job or a download may ask for.
LABEL_MAX_COPIES = 20
#: Copies of a batch label: a run prints one for every unit it made.
LOT_LABEL_MAX_COPIES = 200


class PrintAgentRegister(BaseModel):
    """What an agent says about its printer when it starts.

    An agent that names no protocol is refused. ``media``, ``width_mm`` and
    ``height_mm``, which older agents send, are ignored.
    """

    name: str = Field(..., min_length=1, max_length=100)
    printer_type: str = Field(..., min_length=1, max_length=50)
    #: The agent's own release, only recorded.
    agent_version: str | None = Field(None, min_length=1, max_length=50)
    #: The printing protocol the agent speaks.
    protocol_version: int | None = Field(None, ge=1)


class PrintAgentResponse(BaseModel):
    model_config = {'from_attributes': True}

    id: UUID
    name: str
    printer_type: str
    last_seen_at: datetime
    #: Asked for work within the last ``ONLINE_SECONDS``.
    online: bool = False
    #: What the agent said about itself at registration, kept as recorded.
    agent_version: str | None = None
    protocol_version: int | None = None
    #: The protocol this server speaks, told to the agent in every answer.
    server_protocol_version: int = PROTOCOL_VERSION


class PrintJobCreate(BaseModel):
    """Labels to print: pool labels by id or short code, storage locations,
    or products' barcode labels.

    ``agent_id`` may be left out while the organization has one printer.
    """

    agent_id: UUID | None = None
    label_ids: list[UUID] = Field(default_factory=list, max_length=200)
    short_codes: list[str] = Field(default_factory=list, max_length=200)
    location_ids: list[UUID] = Field(default_factory=list, max_length=200)
    item_ids: list[UUID] = Field(default_factory=list, max_length=200)
    #: A batch label: the product, the batch code in bars, the day it was made and its
    #: best-before. One batch a job.
    lot_ids: list[UUID] = Field(default_factory=list, max_length=1)
    #: A product label's lot and expiry line, printed when the record has them.
    details: bool = True
    #: A made product's ingredient list and allergens, on its product or batch label,
    #: when it has a formula.
    composition: bool = False
    #: As in the label download: one caption for every label instead of each label's
    #: own, the code alone, and several copies of each label.
    caption: str | None = Field(None, max_length=200)
    qr_only: bool = False
    #: Print the short code small under the QR.
    show_code: bool = False
    #: Up to 20 of each label; a batch label up to 200, one for every unit a run made.
    copies: int = Field(1, ge=1, le=LOT_LABEL_MAX_COPIES)
    #: The size of every label in the job; the bounds are the label export's.
    width_mm: float = Field(50.0, ge=10.0, le=300.0)
    height_mm: float = Field(24.0, ge=5.0, le=300.0)
    #: Storage locations as shelf labels: the code in Code 128 for a 1D
    #: scanner, instead of the QR label.
    bars: bool = False
    #: With ``bars``: a QR beside the bars as well.
    qr: bool = False
    #: Draw bars labels 18 mm high for 24 mm tape, with the width taken from the widest
    #: label's code (two dots a module) and name. ``width_mm`` and ``height_mm`` are
    #: ignored when set.
    auto_width: bool = False


class PrintJobResponse(BaseModel):
    model_config = {'from_attributes': True}

    id: UUID
    agent_id: UUID
    status: JobStatus
    #: How many labels the job prints.
    count: int
    #: The first few codes, to tell jobs apart in a list.
    short_codes: list[str]
    width_mm: float
    height_mm: float
    attempts: int
    error: str | None
    #: The share of its size the agent printed the labels at, when it had to shrink them
    #: to fit; absent when they printed at their size.
    scale: float | None = None
    created_at: datetime
    finished_at: datetime | None


class PrintJobClaim(BaseModel):
    """A job handed to an agent: print it before the lease runs out."""

    id: UUID
    count: int
    #: The labels' size, so the agent can tell how much of it its printer holds.
    width_mm: float
    height_mm: float
    lease_until: datetime
    attempt: int = Field(
        description='Which claim of the job this is; the report carries it back.'
    )


class PrintJobReport(BaseModel):
    agent_id: UUID
    attempt: int = Field(
        ge=1, description='The attempt the claim named; an older claim is refused.'
    )
    printed: bool
    error: str | None = Field(None, max_length=2000)
    #: Up to 1 inclusive: the labels are already on paper, and refusing the report would
    #: print the job again. A scale that reads as 100% is recorded as printed at its
    #: size.
    scale: float | None = Field(
        None,
        gt=0.0,
        le=1.0,
        description=(
            'The share of their size the labels were printed at, when the '
            'printer could not hold them whole; left out when it could.'
        ),
    )


class ProductLabelExport(BaseModel):
    """Products whose barcode labels to draw, and how: the preview and download."""

    item_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    width_mm: float = Field(50.0, ge=10.0, le=300.0)
    height_mm: float = Field(24.0, ge=5.0, le=300.0)
    copies: int = Field(1, ge=1, le=20)
    #: The lot and expiry line, printed when the record has them.
    details: bool = True
    #: A made product's ingredient list and allergens, when it has a formula.
    composition: bool = False
    #: Draw at 18 mm high on 24 mm tape with the width taken from the widest
    #: label's code; ``width_mm`` is ignored when set.
    auto_width: bool = False


class LotLabelExport(BaseModel):
    """Batches whose labels to draw, and how: the preview and download.

    A batch label goes up to ``LOT_LABEL_MAX_COPIES`` copies, one per unit a run made,
    where other labels stop at 20.
    """

    lot_ids: list[UUID] = Field(..., min_length=1, max_length=1)
    width_mm: float = Field(50.0, ge=10.0, le=300.0)
    height_mm: float = Field(24.0, ge=5.0, le=300.0)
    copies: int = Field(1, ge=1, le=LOT_LABEL_MAX_COPIES)
    #: The made product's ingredient list and allergens, when it has a formula.
    composition: bool = False
    #: Draw at 18 mm high on 24 mm tape with the width taken from the widest
    #: label's code; ``width_mm`` is ignored when set.
    auto_width: bool = False


class LocationLabelExport(BaseModel):
    """Locations whose shelf labels to draw, and how: the preview and download."""

    location_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    width_mm: float = Field(50.0, ge=10.0, le=300.0)
    height_mm: float = Field(24.0, ge=5.0, le=300.0)
    copies: int = Field(1, ge=1, le=20)
    #: A QR beside the bars, for a phone camera.
    qr: bool = False
    #: Draw at 18 mm high on 24 mm tape with the width taken from the widest
    #: label's code; ``width_mm`` is ignored when set.
    auto_width: bool = False
