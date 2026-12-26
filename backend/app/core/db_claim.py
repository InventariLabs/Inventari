"""Claim clause for the queue tables of ``_webhook_workers`` and
``email_jobs``."""

from datetime import datetime
from typing import Any

from sqlalchemy import and_, or_
from sqlalchemy.sql.elements import ColumnElement


def due_or_zombie_clause(
    *,
    status_col: Any,
    pending_status: str,
    inflight_status: str,
    due_at_col: Any,
    claimed_col: Any,
    now: datetime,
    zombie_cutoff: Any,
) -> ColumnElement[bool]:
    """``(status=pending AND due_at<=now) OR (status=inflight AND claimed<cutoff)``.

    ``zombie_cutoff`` is a datetime or a per-row SQL expression.
    """
    return or_(
        and_(status_col == pending_status, due_at_col <= now),
        and_(status_col == inflight_status, claimed_col < zombie_cutoff),
    )
