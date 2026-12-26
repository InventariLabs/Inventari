"""Whose the unshipped rest of a document line is: a module's, or a backorder's.

A document completed short leaves a backorder draft (on eligible types), except
for a line a module's own order stands behind: the order still owes the rest, and
a backorder would ask for the same goods twice. The module registers a claim at
import time (purchase orders claims lines naming ``source_po_line_id``).

A claim holds even while the module is off for the organization, since the order
keeps what it is owed. It reads only the line it is shown, never the database.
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

    Registering again replaces the module's claim.
    """
    _CLAIMS[module] = claims


def remainder_owner(line: DocumentLine) -> str | None:
    """The module whose order owes the rest of *line*, or ``None``.

    A claim's error propagates: a backorder made on a guess would ask for goods
    the order is already waiting for.
    """
    shown = line_to_post(line)
    for module, claims in dict(_CLAIMS).items():
        if claims(shown):
            return module
    return None
