"""What a storage location's label says.

Shared by the label endpoint and the print queue (which freezes the text when a
label is sent to a printer), so both print the same.
"""

from typing import Any, cast


def label_shows_description(storage: Any) -> bool:
    """The location's own "show description on label" setting; on by default."""
    return bool((storage.settings or {}).get('label_show_description', True))


def storage_label_caption(storage: Any, show_description: bool) -> str | None:
    """Text printed under the QR code on a storage label.

    The description, or the name where a record has none.
    """
    if not show_description:
        return None
    return cast(str | None, storage.description or storage.name)
