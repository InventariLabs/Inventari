"""What the log says when a model's answer is not usable.

``finish_reason``, ``usage`` and the raw length, taken before reasoning blocks
are stripped, tell apart an exhausted budget, a refusal and an answer in prose.

An answer can carry whatever was printed on the document the model read, so its
text is logged only at ``debug``; the three numbers are always logged.
"""

from __future__ import annotations

import logging
from typing import Any

__all__ = ['TRUNCATED_REASONS', 'log_answer']

#: "The budget ran out": ``length`` (OpenAI-style), ``max_tokens`` (Anthropic),
#: ``MAX_TOKENS`` (Google).
TRUNCATED_REASONS = frozenset({'length', 'max_tokens', 'MAX_TOKENS'})

#: How many characters of the raw answer a debug line carries.
_RAW_PREVIEW = 4000


def log_answer(
    logger: logging.Logger,
    *,
    content: str,
    raw_content: Any,
    finish_reason: str | None,
    usage: dict[str, int],
    connection_name: str | None = None,
    model_name: str | None = None,
) -> None:
    """Log the raw answer at debug, and warn when it is empty or cut off.

    Args:
        content: What the caller will see, after reasoning blocks are cut.
        raw_content: What the provider sent.
        finish_reason: The provider's own word for why it stopped.
    """
    raw_text = raw_content if isinstance(raw_content, str) else ''
    truncated = finish_reason in TRUNCATED_REASONS
    empty = not content.strip()

    if logger.isEnabledFor(logging.DEBUG):
        logger.debug(
            'LLM answer from %s/%s: finish_reason=%r usage=%s raw=%r',
            connection_name,
            model_name,
            finish_reason,
            usage,
            raw_text[:_RAW_PREVIEW],
        )

    if not (empty or truncated):
        return

    logger.warning(
        'LLM answer %s from %s/%s: finish_reason=%r usage=%s raw_length=%d',
        'is empty' if empty else 'was cut off',
        connection_name,
        model_name,
        finish_reason,
        usage,
        len(raw_text),
    )
