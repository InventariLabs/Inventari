"""Reading the page that follows a row, in two index seeks.

In ``moment DESC, id`` order, one condition for "below the seen row" reads the
whole group sharing its instant, and a bulk import writes thousands at one
instant. Two ranges are each a seek on an index ordered by ``(moment, id)``:
the group's tail, then older rows only if the page is not full.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, SQLColumnExpression


async def read_page_after[T](
    read: Callable[
        [Sequence[ColumnElement[bool]], Sequence[Any], int], Awaitable[list[T]]
    ],
    *,
    moment: SQLColumnExpression[datetime],
    row_id: SQLColumnExpression[UUID],
    after: tuple[datetime, UUID],
    limit: int,
) -> list[T]:
    """The *limit* rows below ``after`` in ``moment DESC, id`` order.

    *read* runs the list's statement with the conditions, ``ORDER BY`` terms and
    limit given. *moment* is the sort expression and *row_id* its tiebreak; both
    must be what the index is on.
    """
    seen_at, seen_id = after
    tied = await read([moment == seen_at, row_id > seen_id], [row_id], limit)
    if len(tied) >= limit:
        return tied
    older = await read([moment < seen_at], [moment.desc(), row_id], limit - len(tied))
    return tied + older
