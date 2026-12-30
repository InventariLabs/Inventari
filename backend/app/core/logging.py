"""
Centralised logging: obtain loggers with ``get_logger(__name__)``, never call
``logging.info(...)`` on the root logger.

stdout and ``LOG_DIR/app.log`` (rotating at 10 MB, 5 backups) share one
format with UTC timestamps. Server loggers are adopted too
(:func:`adopt_server_loggers`); what logs without having imported the app (the
``--reload`` supervisor, the gunicorn arbiter before it loads it) uses
``backend/log_config.yaml``, which builds its formatter from
:func:`build_formatter`.
"""

from __future__ import annotations

import logging
import os
import re
import time
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Final

LOG_FORMAT: Final[str] = (
    '%(asctime)s - %(name)s - %(levelname)s - [%(request_id)s] %(message)s'
)
TIME_FORMAT: Final[str] = '%Y-%m-%dT%H:%M:%S'
_MAX_BYTES: Final[int] = 10 * 1024 * 1024  # 10 MB
_BACKUP_COUNT: Final[int] = 5

_NOISY_LOGGERS: Final[tuple[str, ...]] = (
    'uvicorn.access',
    'sqlalchemy.engine',
    'sqlalchemy.pool',
    'watchfiles',
)

#: Server loggers with their own handlers and ``propagate = False`` (uvicorn's
#: ``dictConfig``, gunicorn's arbiter), so they bypass the root handlers.
_SERVER_LOGGERS: Final[tuple[str, ...]] = (
    'uvicorn',
    'uvicorn.error',
    'uvicorn.access',
    'gunicorn',
    'gunicorn.error',
    'gunicorn.access',
)


class RequestIdFilter(logging.Filter):
    """Set ``record.request_id``, ``'-'`` outside a request."""

    def filter(self, record: logging.LogRecord) -> bool:
        from app.core._request_id import get_request_id

        record.request_id = get_request_id() or '-'
        return True


#: What stands in for a live link key when a request path reaches a log line.
_REDACTED = 'redacted'
#: The segment after ``/attestation/`` is the equipment holder's key, on the
#: current public route and on older paths.
_ATTESTATION_KEY_PATH = re.compile(r"""(/attestation/)[^/?#\s"']+""")


def redact_path_secrets(text: str) -> str:
    """Replace an attestation key in *text* with ``redacted``.

    The key is a path segment, so any line naming the path would leak it.
    """
    return _ATTESTATION_KEY_PATH.sub(rf'\g<1>{_REDACTED}', text)


class RedactSecretsFilter(logging.Filter):
    """Mask link keys in every log record before a handler formats it.

    An access record carries its request line in its arguments, so the message
    is rendered first and rewritten only when a key is present.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        redacted = redact_path_secrets(message)
        if redacted != message:
            record.msg = redacted
            record.args = ()
        return True


class UtcFormatter(logging.Formatter):
    """ISO-8601 timestamps in UTC, with milliseconds and an explicit ``Z``."""

    converter = staticmethod(time.gmtime)

    def formatTime(  # noqa: N802 - stdlib logging spells it this way
        self, record: logging.LogRecord, datefmt: str | None = None
    ) -> str:
        stamp = time.strftime(datefmt or TIME_FORMAT, self.converter(record.created))
        return f'{stamp}.{int(record.msecs):03d}Z'


def build_formatter() -> logging.Formatter:
    """The one formatter every handler and server process uses; a ``()`` factory in
    ``backend/log_config.yaml``.
    """
    return UtcFormatter(LOG_FORMAT)


def adopt_server_loggers() -> None:
    """Route uvicorn/gunicorn records through the root handlers.

    Their own handlers are removed: kept beside propagation, every line prints
    twice.
    """
    for name in _SERVER_LOGGERS:
        server_logger = logging.getLogger(name)
        for handler in list(server_logger.handlers):
            server_logger.removeHandler(handler)
        server_logger.propagate = True


def get_logger(name: str) -> logging.Logger:
    """Return the stdlib logger named after the caller."""
    return logging.getLogger(name)


def configure_logging(level: int | None = None, log_dir: str | None = None) -> None:
    """Idempotent logging configuration: handlers are reset on each call.

    *level* defaults to the ``LOG_LEVEL`` environment variable, then
    ``INFO``; *log_dir* to ``LOG_DIR``, then ``/app/logs``.

    The file handler is skipped when ``TESTING=true`` or the directory cannot
    be created (a read-only checkout).
    """
    if level is None:
        level = _resolve_level()
    if log_dir is None:
        log_dir = os.getenv('LOG_DIR', '/app/logs')

    testing = os.getenv('TESTING', '').lower() == 'true'

    root = logging.getLogger()
    root.setLevel(level)

    for handler in list(root.handlers):
        root.removeHandler(handler)

    console_handler = logging.StreamHandler()
    console_handler.setFormatter(build_formatter())
    console_handler.addFilter(RequestIdFilter())
    console_handler.addFilter(RedactSecretsFilter())
    root.addHandler(console_handler)

    adopt_server_loggers()

    if testing:
        # No log file in tests.
        for logger_name in _NOISY_LOGGERS:
            logging.getLogger(logger_name).setLevel(logging.WARNING)
        return

    log_path = Path(log_dir)
    try:
        log_path.mkdir(parents=True, exist_ok=True)
    except (OSError, PermissionError) as exc:
        # Read-only checkout or sandbox: console only, rather than failing
        # the import.
        logging.getLogger(__name__).warning(
            'Could not create log directory %s (%s) — file logging disabled',
            log_path,
            exc,
        )
        for logger_name in _NOISY_LOGGERS:
            logging.getLogger(logger_name).setLevel(logging.WARNING)
        return

    file_handler = RotatingFileHandler(
        log_path / 'app.log',
        maxBytes=_MAX_BYTES,
        backupCount=_BACKUP_COUNT,
        encoding='utf-8',
    )
    file_handler.setFormatter(build_formatter())
    file_handler.addFilter(RequestIdFilter())
    file_handler.addFilter(RedactSecretsFilter())
    root.addHandler(file_handler)

    for logger_name in _NOISY_LOGGERS:
        logging.getLogger(logger_name).setLevel(logging.WARNING)


def _resolve_level() -> int:
    raw = os.getenv('LOG_LEVEL', 'INFO').upper()
    return getattr(logging, raw, logging.INFO)


__all__ = [
    'RedactSecretsFilter',
    'adopt_server_loggers',
    'build_formatter',
    'configure_logging',
    'get_logger',
    'redact_path_secrets',
]
