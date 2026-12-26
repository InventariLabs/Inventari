"""Idempotent DDL for module baseline migrations.

**A frozen, additive-only API.** This is the one piece of application code a
revision may import, and a fresh installation replays every revision from the
first: renaming, removing or changing a public name breaks installs. Add helpers
freely; never alter an existing one. Anything else a revision needs (a model's
columns, a seed list) it freezes in its own file.
``test_migrations_import_no_application_code`` keeps the public names and refuses
any other ``app`` import.

A module's ``001_initial`` may meet tables that already exist: the archived core
``baseline_001`` created them on older instances, and ``db upgrade-modules``
stamps the revision only when it sees every table. The guarded calls fill in what
is missing instead of failing with ``relation already exists`` on every restart.

Only ``001_initial`` migrations should use them: in a later revision, skipping
would hide a failed upgrade that ``db doctor`` should report. The exception is
``convert_naive_timestamps_to_utc``, meant for later revisions: it checks each
column's type and always acts on one that is wrong.
"""

from __future__ import annotations

import base64
import hashlib
import logging
from collections.abc import Mapping, Sequence
from functools import lru_cache
from typing import Any

import sqlalchemy as sa
from alembic import op
from cryptography.fernet import Fernet

logger = logging.getLogger(__name__)

#: The scheme settings secrets had when the archived ``aiconn02`` was cut, frozen
#: here: ``enc:`` + Fernet, keyed by PBKDF2-HMAC-SHA256 over ``ENCRYPTION_KEY``
#: (``SECRET_KEY`` when unset) and ``FERNET_SALT``.
_CIPHERTEXT_PREFIX = 'enc:'
_SECRET_KDF_ITERATIONS = 600_000


def relation_exists(name: str) -> bool:
    """True if a table, index or other relation of this name exists in ``public``."""
    bind = op.get_bind()
    return bool(
        bind.execute(
            sa.text('SELECT to_regclass(:name)'), {'name': f'public.{name}'}
        ).scalar()
    )


def create_table_if_absent(table_name: str, *columns: Any, **kwargs: Any) -> None:
    """``op.create_table``, skipped when the table is already there."""
    if relation_exists(table_name):
        return
    op.create_table(table_name, *columns, **kwargs)


def create_index_if_absent(index_name: str, *args: Any, **kwargs: Any) -> None:
    """``op.create_index``, skipped when the index is already there.

    Guarded apart from its table: one from a partial backup or an older core
    migration can lack the index.
    """
    if relation_exists(index_name):
        return
    op.create_index(index_name, *args, **kwargs)


def convert_naive_timestamps_to_utc(
    columns: Mapping[str, Sequence[str]],
) -> list[tuple[str, str]]:
    """Make each listed ``timestamp without time zone`` column ``timestamptz``.

    ``columns`` maps a table to the columns its model declares
    ``DateTime(timezone=True)``. Missing or already aware ones are left alone.
    Stored values are read as UTC, which the application wrote, by an explicit
    ``AT TIME ZONE 'UTC'``: a plain cast would shift every instant by the
    session's offset.

    One ``ALTER TABLE`` per table, so each is rewritten once. Returns the
    converted ``(table, column)`` pairs.

    Offline (``--sql``) the script gets one ``DO`` block per column that checks
    the type on the server when it runs, and the return value is empty.
    """
    if op.get_context().as_sql:
        for table, table_columns in columns.items():
            for column in table_columns:
                op.execute(_GUARDED_CONVERSION.bindparams(table=table, column=column))
        return []

    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            'SELECT table_name, column_name FROM information_schema.columns '
            'WHERE table_schema = current_schema() '
            "AND data_type = 'timestamp without time zone' "
            'AND table_name = ANY(:tables)'
        ),
        {'tables': list(columns)},
    ).fetchall()
    naive: dict[str, list[str]] = {}
    for table, column in rows:
        if column in columns[table]:
            naive.setdefault(table, []).append(column)

    converted: list[tuple[str, str]] = []
    for table in sorted(naive):
        clauses = ', '.join(
            f'ALTER COLUMN "{column}" TYPE timestamptz'
            f' USING "{column}" AT TIME ZONE \'UTC\''
            for column in sorted(naive[table])
        )
        op.execute(f'ALTER TABLE "{table}" {clauses}')
        converted.extend((table, column) for column in sorted(naive[table]))
    if converted:
        logger.info(
            'Converted %d naive timestamp column(s) to timestamptz: %s',
            len(converted),
            ', '.join(f'{table}.{column}' for table, column in converted),
        )
    return converted


#: The conversion of one column as a ``DO`` block, a no-op unless the server
#: reports it naive. The names are bound values that reach the ``ALTER`` through
#: ``format('%I')``, so the statement text is constant.
_GUARDED_CONVERSION = sa.text(
    'DO $$ BEGIN '
    'IF EXISTS (SELECT 1 FROM information_schema.columns '
    'WHERE table_schema = current_schema() '
    'AND table_name = :table AND column_name = :column '
    "AND data_type = 'timestamp without time zone') THEN "
    "EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz "
    "USING %I AT TIME ZONE ''UTC''', :table, :column, :column); "
    'END IF; END $$'
)


@lru_cache(maxsize=1)
def _secret_fernet() -> Fernet:
    # Imported here: ``app.config`` validates the environment on import, which a
    # revision that encrypts nothing should not trigger.
    from app.config import settings

    material = settings.ENCRYPTION_KEY or settings.SECRET_KEY
    key = hashlib.pbkdf2_hmac(
        'sha256',
        material.encode(),
        settings.FERNET_SALT.encode('utf-8'),
        _SECRET_KDF_ITERATIONS,
    )
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt_secret(value: str) -> str:
    """Encrypt a plain-text settings secret as ``enc:<ciphertext>``.

    The scheme ``decrypt_value`` reads, frozen so a revision need not import the
    crypto service. Empty and already-encrypted values are returned unchanged,
    so a replay is harmless.
    """
    if not value or value.startswith(_CIPHERTEXT_PREFIX):
        return value
    return _CIPHERTEXT_PREFIX + _secret_fernet().encrypt(value.encode()).decode()
