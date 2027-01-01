"""The shape of a task on the floor's To do list, whatever it derives from.

The reader's sentence is built from these fields in their language, not stored.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, StringConstraints

WorkItemState = Literal['todo', 'in_progress', 'done']
WorkItemView = Literal['all', 'mine', 'overdue']


class WorkItemSchema(BaseModel):
    """A task, with its one next action and the record that action opens.

    ``state`` is derived from the source: nothing recorded is ``todo``; an open
    session or recorded quantities, ``in_progress``; posted or recorded in the
    last day, ``done`` (listed only when asked for); a cancelled source is no
    task. A custom task is ``done`` when ticked.
    """

    key: str
    #: ``receive``, ``ship``, ``expected_delivery``, ``produce``, ``approve``,
    #: ``backorder``, ``draft``, ``count``, ``putaway`` or ``custom`` — or a
    #: kind a module added.
    kind: str
    state: WorkItemState
    #: The record the task derives from (``document``, ``purchase_order``,
    #: ``production_order``, ``cycle_count``, ``putaway`` (a waiting receipt
    #: line), ``custom`` or a module's); with ``source_id`` it names the task.
    source_kind: str
    source_id: UUID
    due_date: date | None = None
    overdue: bool = False
    assignee_id: UUID | None = None
    assignee_name: str | None = None
    #: A built-in verb (``receive``, ``pick``, ``resume``, ``pack``,
    #: ``complete``, ``receive_delivery``, ``produce``, ``review_approval``,
    #: ``open_draft``, ``continue_draft``, ``count``, ``put_away``) the
    #: screen words and routes itself.
    next_action: str | None = None
    #: A module task's sentence, label and link, where the screen has none.
    sentence: str | None = None
    action_label: str | None = None
    action_href: str | None = None
    #: What the sentence is about: supplier, customer, product to make, count
    #: name or custom title.
    subject: str | None = None
    number: str | None = None
    #: How much of it: order or document lines, or the quantity to make or
    #: put away.
    count: Decimal | None = None
    #: The unit ``count`` is in, where it is a quantity of goods.
    unit: str | None = None
    #: The shelf the goods come from or go to, where one is named.
    place: str | None = None
    #: That shelf's label code, if any; read first on the shared shelf card.
    place_code: str | None = None
    #: That shelf's id, to name it by full path; on a putaway, where goods go.
    place_id: UUID | None = None
    #: Why that shelf: a ``rule``, ``stock`` (the product lies there) or ``zone``
    #: (where the last move into the zone went). Empty when nothing named it.
    place_source: Literal['rule', 'stock', 'zone'] | None = None
    #: The profile asks for a scan of the shelf label first; the put-away action
    #: carries the code.
    shelf_scan_required: bool = False
    #: Set on a document task, so a dispatch can be picked from the list.
    document_type: str | None = None
    document_status: str | None = None
    #: Who holds the document's open picking or receiving session: they have
    #: the task, whether or not it was given to anybody.
    stage_holder_id: UUID | None = None
    stage_holder_name: str | None = None
    #: The number of the document a backorder continues.
    origin_number: str | None = None
    #: On a backorder draft taking goods out: whether stock covers it now, read
    #: at request time. Empty on every other task.
    stock_cover: Literal['full', 'partial', 'none'] | None = None
    #: A document task's finished lines, to show progress.
    lines_done: int | None = None
    #: When a ``done`` task was posted or ticked off; empty when the source
    #: does not say.
    done_at: datetime | None = None


class WorkItemsSection(BaseModel):
    """The tasks and the server's own count of every task there is.

    A capped dashboard section, not a pageable list; see ``DocumentsTodoSection``.
    """

    items: list[WorkItemSchema]
    total: int


class WorkItemMeasures(BaseModel):
    """This week's work on the floor, from the records alone.

    ``dock_to_stock_seconds`` averages first scan to posting over receipts posted
    this week; unscanned ones are left out of ``dock_to_stock_count``.
    ``shipped_same_day`` of ``shipped_total`` dispatches posted this week left
    the day they were raised.
    """

    dock_to_stock_seconds: int | None = None
    dock_to_stock_count: int = 0
    shipped_same_day: int = 0
    shipped_total: int = 0


class WorkItemAssign(BaseModel):
    """Who a task is for; ``null`` leaves it with nobody.

    With ``only_if_unassigned`` the write is a claim: a task somebody else has
    taken is refused, not taken from them.
    """

    assignee_id: UUID | None = None
    only_if_unassigned: bool = False


class WorkItemCustomCreate(BaseModel):
    """A task the boss adds by hand."""

    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]
    assignee_id: UUID | None = None
    due_date: date | None = None


class WorkItemDone(BaseModel):
    """Tick a custom task off, or take the tick back."""

    done: bool


class PutawayDo(BaseModel):
    """The shelf the goods were carried to, suggested or not.

    ``scanned_code`` is the shelf label read. When the profile asks for it, the
    server resolves it, so a screen cannot merely claim a scan.
    """

    location_id: UUID
    scanned_code: str | None = None


class WorkItemAssignees(BaseModel):
    """The members a task can be given to.

    ``user_ids`` is everyone who could do some kind of task. Kinds need different
    permissions (a count ``stock_takes:write``, a run ``maker:write``, a
    replenishment both the warehouse's and the orders'), so ``by_permission``
    names the holders of each, and a picker offers those holding all its row
    needs.
    """

    user_ids: list[UUID]
    by_permission: dict[str, list[UUID]]
