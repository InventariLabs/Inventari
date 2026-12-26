"""Standard pagination schemas for Inventari API responses."""

from collections.abc import Callable
from typing import Any, Generic, Self, TypeVar

from pydantic import BaseModel

T = TypeVar('T')


class PaginatedResponse(BaseModel, Generic[T]):  # noqa: UP046
    """Offset-based paginated response envelope."""

    items: list[T]
    total: int
    limit: int
    offset: int
    has_more: bool
    #: True when the list stopped counting at ``total``: it holds more rows
    #: than that, and a screen says "more than" ``total``. A list that can grow
    #: with the organization counts only so far (``db_utils.LIST_COUNT_CAP``).
    total_capped: bool = False

    @classmethod
    def from_slice(
        cls,
        items: list[T],
        offset: int,
        limit: int,
        total: int,
        *,
        count_cap: int | None = None,
    ) -> Self:
        """Build a page from an already-fetched slice.

        ``count_cap`` is the cap the count was taken under
        (``db_utils.paginate_async``): a total past its window is reported as the
        window, with ``total_capped`` set.
        """
        capped = False
        if count_cap:
            from app.core.db_utils import count_window

            window = count_window(offset, limit, count_cap)
            capped = total > window
            total = min(total, window)
        return cls(
            items=items,
            total=total,
            offset=offset,
            limit=limit,
            has_more=capped or offset + limit < total,
            total_capped=capped,
        )

    @classmethod
    def from_full_list(cls, items: list[T], offset: int, limit: int) -> Self:
        """Build a page from a list the caller already holds in memory.

        Only for a list that stays small: a settings table, a picker, a catalogue of at
        most a few thousand rows. A list that can grow pages in the database
        (``db_utils.paginate_async`` for offset, a keyset read for a feed). See
        ``docs/subsystems/PAGINATION.md``.
        """
        return cls.from_slice(items[offset : offset + limit], offset, limit, len(items))


class KeysetPaginatedResponse[T](PaginatedResponse[T]):
    """A page of a list that is paged by the last row seen, with its count.

    ``PaginatedResponse`` plus the cursor for the page that follows. The cursor carries
    the first page's count and the number of rows served so far, so a deep page can say
    "101-200 of 5,000" without counting again.
    """

    next_cursor: str | None = None

    @classmethod
    def from_keyset(
        cls,
        items: list[T],
        offset: int,
        limit: int,
        total: int,
        next_cursor: str | None,
        *,
        total_capped: bool = False,
    ) -> Self:
        """Build a page of a keyset-paginated list.

        ``offset`` is how many rows came before this page. ``total`` and
        ``total_capped`` are the first page's count. All three ride in the cursor.
        """
        return cls(
            items=items,
            total=total,
            offset=offset,
            limit=limit,
            has_more=next_cursor is not None,
            next_cursor=next_cursor,
            total_capped=total_capped,
        )


class CursorPaginatedResponse(BaseModel, Generic[T]):  # noqa: UP046
    """Cursor-based paginated response for large datasets.

    For lists with high-frequency inserts (item history, webhook logs). The cursor is an
    ``id`` or ``created_at``, base64-encoded.
    """

    items: list[T]
    next_cursor: str | None
    has_more: bool

    @classmethod
    def from_cursor_page(
        cls,
        items: list[T],
        limit: int,
        encode_cursor: Callable[[T], str],
        transform: Callable[[T], Any] | None = None,
    ) -> 'CursorPaginatedResponse[Any]':
        """Build a page from a fetch of ``limit + 1`` rows.

        The extra row only says that more follow. ``transform`` maps each row to its
        response schema.
        """
        has_more = len(items) > limit
        page = items[:limit]
        next_cursor = encode_cursor(page[-1]) if has_more and page else None
        payload = [transform(item) for item in page] if transform else page
        return cls(items=payload, next_cursor=next_cursor, has_more=has_more)
