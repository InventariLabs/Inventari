"""Helpers for the signing tests: an unreadable secret and a silent transport.

The unit file and the integration file both need the same two things — a
stored value in one of the shapes whose key is gone, and a way to see what a
delivery would put on the wire (or that nothing was put there). Shared so the
two read the same measurements.
"""

from collections.abc import AsyncIterator, Callable
from typing import Any


def unreadable(value: str) -> str:
    """*value* with a character deep in its ciphertext edited: a rotation, in
    effect.

    The edit stays away from the token's version byte, so the value still has
    the shape of the format it was written in — only the key that would open
    it is gone. That is the measured shape: ``decrypt_value`` cannot tell it
    apart from the empty string a caller never configured.
    """
    position = len(value) - 8
    replacement = 'A' if value[position] != 'A' else 'B'
    return f'{value[:position]}{replacement}{value[position + 1 :]}'


class Answer:
    """What ``client.stream`` hands the delivery path: a status and a body."""

    def __init__(self, status_code: int = 200, body: bytes = b'OK') -> None:
        self.status_code = status_code
        self._body = body

    async def __aenter__(self) -> 'Answer':
        return self

    async def __aexit__(self, *exc: Any) -> bool:
        return False

    async def aiter_raw(self) -> AsyncIterator[bytes]:
        yield self._body


def recording_transport(calls: list[dict[str, Any]]) -> Callable[..., Any]:
    """An ``httpx.AsyncClient`` stand-in that records every request.

    Returns the factory the delivery path calls with client kwargs; whatever
    a delivery would send lands in *calls*, and a refusal leaves it empty.
    """

    class _FakeClient:
        async def __aenter__(self) -> Any:
            return self

        async def __aexit__(self, *exc: Any) -> bool:
            return False

        def stream(self, method: str, url: str, **kwargs: Any) -> Answer:
            calls.append(
                {'method': method, 'url': url, 'headers': kwargs.get('headers')}
            )
            return Answer()

    return lambda **kwargs: _FakeClient()
