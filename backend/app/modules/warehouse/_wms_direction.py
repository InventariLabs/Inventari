"""The words that differ between picking and receiving, in one place.

Both share tables, lifecycle and wire shapes, so ``_wms_session_ops`` and
``_wms_scan_ops`` are written once. A fully resolved line is stored as
``picked`` in both (one column); ``done_word`` is the wire word.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal


@dataclass(frozen=True)
class WmsDirection:
    """One WMS session kind's vocabulary and the policies named after it."""

    #: 'picking' | 'receiving' — the session's direction.
    kind: str
    #: Stored terminal status of a session that holds a short line.
    short_status: Literal['short_pick', 'short_receive']
    #: Prefix of the advisory lock a session start takes on the document.
    lock_prefix: str
    #: Wire name of the counted quantity in a scan response.
    quantity_key: Literal['picked_quantity', 'received_quantity']
    #: Wire word for a fully resolved line; the stored word is 'picked'.
    done_word: str
    #: 'pick' | 'receive' — the verb scan messages use.
    verb: str
    #: Marker new sessions carry, when a direction needs one.
    session_meta: dict[str, Any] | None = None


PICKING = WmsDirection(
    kind='picking',
    short_status='short_pick',
    lock_prefix='pick_session',
    quantity_key='picked_quantity',
    done_word='picked',
    verb='pick',
)

RECEIVING = WmsDirection(
    kind='receiving',
    short_status='short_receive',
    lock_prefix='receive_session',
    quantity_key='received_quantity',
    done_word='received',
    verb='receive',
    session_meta={'direction': 'inbound'},
)
