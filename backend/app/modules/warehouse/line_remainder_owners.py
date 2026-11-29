"""Whose the unshipped rest of a document line is: a module's, or a backorder's.

A document completed short leaves a backorder draft for what did not move,
on the types that take one (``document_types.is_backorder_eligible``). A line
a module's own order stands behind is the exception: the order still owes
the rest and waits for it itself, and a backorder beside it would ask for the
same goods twice. The module says which lines are its own by registering a
claim here at its import time, like a pre-post check; the purchase orders
module claims every line that names an order line (``source_po_line_id``).

The claim holds whether or not the module is switched on for the
organization: the order keeps what it is owed in its own records, and
switching the module back on finds it there. A claim reads the line it is
shown and nothing else; it must not touch the database.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

from app.core.contracts import DocumentLineToPostDTO

from .pre_post_checks import line_to_post

if TYPE_CHECKING:
    from .models import DocumentLine

#: ``(line) -> whether the rest of this line is the module's``.
LineClaim = Callable[[DocumentLineToPostDTO], bool]

_CLAIMS: dict[str, LineClaim] = {}


def register_line_remainder_owner(module: str, claims: LineClaim) -> None:
    """Claim the unshipped rest of the lines *claims* answers True for.

    Registering twice for the same module replaces the earlier claim, which
    keeps module reloads (and tests) from accumulating stale entries.
    """
    _CLAIMS[module] = claims


def remainder_owner(line: DocumentLine) -> str | None:
    """The module whose order owes the rest of *line*, or ``None``.

    An error in a claim propagates: a claim that cannot answer has not said
    the line is nobody's, and a backorder made on that guess would ask for
    goods the order is already waiting for.
    """
    shown = line_to_post(line)
    for module, claims in dict(_CLAIMS).items():
        if claims(shown):
            return module
    return None
