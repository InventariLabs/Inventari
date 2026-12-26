"""What a ``core_api`` method does to the data, stated beside the method.

The CoreAPI reference (``docs/subsystems/CORE_API.md``) labels every method READ or
WRITE from these marks. A public method that declares none stops the generator.

WRITE means the call can change what the database or the file store holds, or sends
something out of the process: a mail, an event, a notification pushed to a browser.
Everything else is READ, including a read that takes row locks, a render, a computation
and a hook registered at import.

The decorators only leave the mark; they change nothing at runtime.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal

type Access = Literal['READ', 'WRITE']

#: The attribute the mark is kept under, read by the reference generator.
ACCESS_ATTRIBUTE = '__core_api_access__'


def reads[F: Callable[..., Any]](func: F) -> F:
    """Declare that the method leaves the data as it found it."""
    setattr(func, ACCESS_ATTRIBUTE, 'READ')
    return func


def writes[F: Callable[..., Any]](func: F) -> F:
    """Declare that the method can change stored data or send something out."""
    setattr(func, ACCESS_ATTRIBUTE, 'WRITE')
    return func


def declared_access(func: Callable[..., Any]) -> Access | None:
    """The label declared on *func*, or ``None`` when it declares none."""
    access = getattr(func, ACCESS_ATTRIBUTE, None)
    return access if access in ('READ', 'WRITE') else None
