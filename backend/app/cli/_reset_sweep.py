"""The one statement a reset runs before it drops the schema.

Shared by ``db reset`` and the demo rebuild. It terminates only sessions of the
current role: the app role is not a superuser (``docker/postgres/app-role.sh``),
so terminating a ``pg_dump`` or ``psql`` of a superuser raises ``permission denied``
and stops the reset before ``DROP SCHEMA``. Only its own role's sessions hold the
schema.

It also spares a backend waiting for the migration advisory lock
(``app.cli._migration_lock``): ending it makes the entrypoint restart and migrate
twice. The caller holds that lock, so the spared session is waiting, not mid-DDL.
"""

from __future__ import annotations

from app.cli._migration_lock import MIGRATION_LOCK_APPLICATION_NAME

#: Every other session of this role in this database, except one waiting for the
#: migration lock.
TERMINATE_OTHER_SESSIONS_SQL = (
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity '
    'WHERE datname = current_database() '
    'AND pid <> pg_backend_pid() '
    'AND usename = current_user '
    'AND application_name IS DISTINCT FROM :migration_app_name'
)

#: Bind value for the statement above: the session name it spares.
TERMINATE_OTHER_SESSIONS_PARAMS = {
    'migration_app_name': MIGRATION_LOCK_APPLICATION_NAME,
}
