"""The one way a location path is written: ``Main Warehouse › Zone A › Shelf 1``.

Not ``→``, which means goods moved from one place to another. The frontend
uses the same separator (``LOCATION_PATH_SEPARATOR`` in ``utils/helpers``).
"""

from collections.abc import Iterable

LOCATION_PATH_SEPARATOR = ' › '


def join_location_path(names: Iterable[str]) -> str:
    """Names, outermost first, as a path."""
    return LOCATION_PATH_SEPARATOR.join(names)
