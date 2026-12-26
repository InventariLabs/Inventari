"""Tolerant JSON extraction for LLM responses, shared so one answer parses the
same everywhere. Core and stdlib-only, so anything can import it.

Tries, in order of how much each assumes:

1. the text as it came,
2. control characters left raw inside string literals escaped,
3. each balanced ``{...}`` / ``[...]`` block on its own,
4. a block cut off mid-response, closed.

Domain concerns (envelopes, decimals, UUIDs) stay with the caller. Returns what
the model sent, or raises ``json.JSONDecodeError``.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

__all__ = [
    'extract_json',
    'extract_json_object',
    'repair_json_strings',
    'strip_markdown_fence',
]

_FENCED_BLOCK = re.compile(r'```[ \t]*(?:json)?[ \t]*\r?\n?(.*?)```', re.DOTALL | re.I)
_LEADING_FENCE = re.compile(r'^\s*```[ \t]*(?:json)?[ \t]*\r?\n?', re.I)
_TRAILING_FENCE = re.compile(r'\s*```\s*$')

_OPENERS = {'{': '}', '[': ']'}
_CLOSERS = frozenset(_OPENERS.values())


def strip_markdown_fence(text: str) -> str:
    """Return the payload of the first markdown code fence, or ``text`` itself.

    The fence may sit in prose; an unterminated one (truncated response) loses
    only its opener.
    """
    match = _FENCED_BLOCK.search(text)
    if match:
        return match.group(1).strip()
    return _TRAILING_FENCE.sub('', _LEADING_FENCE.sub('', text).strip())


def repair_json_strings(s: str) -> str:
    """Escape control characters a model left raw inside string literals.

    Text outside string literals is untouched.
    """
    result: list[str] = []
    in_string = False
    escape_next = False
    for ch in s:
        if escape_next:
            result.append(ch)
            escape_next = False
        elif ch == '\\' and in_string:
            result.append(ch)
            escape_next = True
        elif ch == '"':
            in_string = not in_string
            result.append(ch)
        elif in_string and ch == '\n':
            result.append('\\n')
        elif in_string and ch == '\r':
            result.append('\\r')
        elif in_string and ch == '\t':
            result.append('\\t')
        else:
            result.append(ch)
    return ''.join(result)


def extract_json(text: str) -> Any:
    """Pull the JSON value (object, list or scalar) out of a model response.

    Raises ``json.JSONDecodeError`` when nothing parses.
    """
    unfenced = strip_markdown_fence(text)
    tried: set[str] = set()
    for fragment in _fragments(unfenced, text):
        for candidate in _repairs(fragment):
            if candidate in tried:
                continue
            tried.add(candidate)
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                continue
    raise json.JSONDecodeError('No JSON value found in the model response', text, 0)


def extract_json_object(text: str) -> dict[str, Any]:
    """:func:`extract_json`, but raises ``TypeError`` for a list or scalar, which
    is a different failure from "no JSON at all".
    """
    value = extract_json(text)
    if not isinstance(value, dict):
        raise TypeError(f'Expected a JSON object, got {type(value).__name__}')
    return value


# --- internals ---------------------------------------------------------------


@dataclass(frozen=True)
class _Structure:
    """What one string-aware walk over a fragment found."""

    open_stack: str
    """Brackets still open at the end of the fragment, outermost first."""

    ends_in_string: bool
    """The fragment stops inside an unterminated string literal."""

    first_block_end: int | None
    """Index just past the first balanced block, or ``None`` if it never closed."""

    last_comma: int
    """Index of the last comma outside a string literal, or ``-1``."""


def _scan(text: str, start: int = 0) -> _Structure:
    """Walk ``text`` from ``start``, tracking string literals and escapes, so a
    brace inside a string never counts.
    """
    stack: list[str] = []
    in_string = False
    escape_next = False
    first_block_end: int | None = None
    last_comma = -1

    for i in range(start, len(text)):
        ch = text[i]
        if escape_next:
            escape_next = False
        elif ch == '\\' and in_string:
            escape_next = True
        elif ch == '"':
            in_string = not in_string
        elif in_string:
            continue
        elif ch in _OPENERS:
            stack.append(ch)
        elif ch in _CLOSERS:
            if stack and _OPENERS[stack[-1]] == ch:
                stack.pop()
                if not stack and first_block_end is None:
                    first_block_end = i + 1
        elif ch == ',':
            last_comma = i

    return _Structure(''.join(stack), in_string, first_block_end, last_comma)


def _json_blocks(text: str) -> Iterator[str]:
    """Yield each top-level ``{...}`` / ``[...]`` block, in order.

    Not only the first: a pseudo-JSON aside may precede the payload. A block cut
    off at the end is yielded unclosed, for :func:`_repairs`.
    """
    pos = 0
    while pos < len(text):
        starts = [i for i in (text.find('{', pos), text.find('[', pos)) if i != -1]
        if not starts:
            return
        start = min(starts)
        end = _scan(text, start).first_block_end
        if end is None:
            yield text[start:]
            return
        yield text[start:end]
        pos = end


def _fragments(unfenced: str, original: str) -> Iterator[str]:
    """The substrings worth trying, widest first."""
    yield unfenced
    yield from _json_blocks(unfenced)
    if original != unfenced:
        yield original
        yield from _json_blocks(original)


def _repairs(fragment: str) -> Iterator[str]:
    """The fragment itself, then progressively more assertive repairs."""
    yield fragment

    repaired = repair_json_strings(fragment)
    if repaired != fragment:
        yield repaired

    # A response cut short by the token budget: close what is open, losing as
    # little as possible first.
    body = repaired.rstrip()
    structure = _scan(body)

    as_is = _complete(body, structure)
    if as_is is not None:
        yield as_is

    if structure.last_comma != -1:
        head = body[: structure.last_comma]
        without_partial = _complete(head, _scan(head))
        if without_partial is not None:
            yield without_partial

    if structure.ends_in_string:
        quoted = body + '"'
        salvaged = _complete(quoted, _scan(quoted))
        if salvaged is not None:
            yield salvaged


def _complete(prefix: str, structure: _Structure) -> str | None:
    """Close the brackets a truncated fragment still has open.

    ``None`` when balanced, or when it ends inside a string: the caller tries
    that case with the closing quote added.
    """

    if structure.ends_in_string or not structure.open_stack:
        return None
    return prefix + ''.join(_OPENERS[b] for b in reversed(structure.open_stack))
