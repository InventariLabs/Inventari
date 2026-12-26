"""The refusal written for the operator at a terminal, not a user.

Process start, ``manage.py`` and manifest or seed-profile validation raise it
untranslated. A ``ValueError`` subclass, so existing ``except ValueError``
around these checks still works; ``reader_facing = False`` makes the 400
handler answer a generic sentence and log this one if it escapes into a
request. No imports, so ``app.config`` can raise it.
"""

from __future__ import annotations


class OperatorError(ValueError):
    """A refusal written for an operator; never shown to an application user."""

    reader_facing = False
