"""The partial-update rule of backend/AGENTS.md §2b, for this module."""

from __future__ import annotations

from pydantic import BaseModel

from app.core.exceptions import catalogue_refusal


def refuse_named_nulls(data: BaseModel, not_clearable: set[str]) -> None:
    """Refuse a named null on a column that cannot be cleared.

    §2b: an omitted key leaves the column alone, a named null clears a nullable
    one, and a named null on a NOT NULL one gets a 400 naming the field, never a
    silent no-op the operator reads as success.
    """
    sent = data.model_fields_set
    attempts = sorted(f for f in not_clearable & sent if getattr(data, f) is None)
    if attempts:
        raise catalogue_refusal('field_cannot_be_cleared', fields=', '.join(attempts))
