"""The demo instance and the one command that rebuilds it.

A public demo is a database strangers write to, so it is rebuilt from the seed on a
schedule and nothing in it survives. ``demo reset`` runs from a timer that cannot be
asked to confirm, so unlike ``db reset`` it refuses in production *and* on any
instance that has not declared itself a demo.
"""

from __future__ import annotations

import asyncio
import os
import shutil
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

import httpx
import typer
from sqlalchemy.ext.asyncio import AsyncSession

from app.cli import (
    DISPOSABLE_ENVIRONMENTS,
    NotDisposableError,
    bootstrap_db,
    check_disposable_install,
    console,
)
from app.cli._migration_lock import hold_migration_lock
from app.cli._reset_sweep import (
    TERMINATE_OTHER_SESSIONS_PARAMS,
    TERMINATE_OTHER_SESSIONS_SQL,
)
from app.core.currencies import default_currency_for

demo_app = typer.Typer(no_args_is_help=True)

#: Set by an instance to declare itself a demo. Never inferred: a database named
#: ``inventari_demo`` on a laptop is still somebody's laptop.
DEMO_MARKER_ENV = 'INVENTARI_DEMO'

#: The HTTP API of the demo stack's Mailpit; set only on the reset service in
#: ``docker-compose.demo.yml``.
DEMO_INBOX_API_URL_ENV = 'DEMO_INBOX_API_URL'

#: Short on purpose: the mail catcher must not hold up the rebuild.
DEMO_INBOX_TIMEOUT_SECONDS = 10

#: Written to the organization after every rebuild, so the instance knows its age.
LAST_RESET_KEY = 'demo_last_reset_at'

#: The warehouse profile matches what the seed fills.
DEMO_PROFILE_ID = 'equipment_wms'

#: Modules the warehouse profile leaves off: those the seeder also fills (else "Module
#: Not Enabled" over seeded rows), plus API Keys and MCP Server, so a visitor can
#: connect an AI agent with a key issued in their own sandbox (docs/DEMO.md), never
#: with a published one.
DEMO_EXTRA_MODULES = [
    'maker',
    'recipes',
    'shopping_lists',
    'nutrition',
    'api_keys',
    'mcp_server',
    'rentals',
    'sales',
    'order_link',
]

#: Modules that seed no rows: module name -> the AI purpose it needs. Each is enabled
#: only when ``env_fallback_serves`` finds a model for that purpose, so a demo without
#: such a key shows no disabled tab.
DEMO_AI_MODULES = {'vision': 'vision.extract'}


#: ``INVENTARI_ENV`` of the demo-reset service, which runs the production compose with
#: ``DEBUG`` off. Only this command accepts it, not ``db reset`` or the ``qa`` fixtures.
DEMO_ENVIRONMENT = 'demo'


class DemoGuardError(RuntimeError):
    """The instance did not identify itself as a demo."""


def guard_demo_instance() -> None:
    """Refuse unless this instance has declared itself a demo and its data disposable.

    Separate from the command so tests can check the decision without the reset.
    """
    try:
        check_disposable_install(
            'drops the schema and every uploaded file',
            allowed=(*DISPOSABLE_ENVIRONMENTS, DEMO_ENVIRONMENT),
        )
    except NotDisposableError as exc:
        raise DemoGuardError(str(exc)) from exc

    marker = os.getenv(DEMO_MARKER_ENV, '').strip().lower()
    if marker not in ('1', 'true', 'yes'):
        raise DemoGuardError(
            f'demo reset refuses to run: {DEMO_MARKER_ENV} is not set. This '
            f'command drops every row in the database, so it runs only where '
            f'somebody has said in the environment that losing them is the '
            f'point. Set {DEMO_MARKER_ENV}=true on the demo instance, and '
            f'nowhere else.'
        )


def _seed_everything(items: int, admin_email: str, admin_password: str) -> dict:
    """Migrations, system data, the admin account and the demo rows."""
    import seed_demo_data
    from app.seed_data import seed_all

    bootstrap_db()

    console.print('  Applying migrations...')
    from alembic import command
    from alembic.config import Config

    from app.cli.commands_db import _upgrade_all_modules

    command.upgrade(Config('alembic.ini'), 'head')
    _upgrade_all_modules()

    console.print('  Seeding installation-wide data...')
    seed_all(profile='clean_core', organization_id=None)

    console.print(f'  Creating {admin_email}...')
    from app.cli.commands_user import provision_admin

    # The operator's own account, not for visitors. Deliberately not a superuser: no
    # instance-wide powers (block accounts, announce, decide registrations).
    provision_admin(
        email=admin_email,
        password=admin_password,
        name='Demo Administrator',
        instance_superuser=False,
    )

    console.print('  Completing onboarding...')
    asyncio.run(_complete_onboarding(admin_email))

    console.print('  Seeding demo rows...')
    report = seed_demo_data.seed_from_cli(
        items=items, admin_email=admin_email, report=console.print
    )

    # Kept apart from the shared seed, which every stack runs and ``--clean`` removes
    # by its markers: only a public instance needs this.
    console.print('  Dressing the demo for visitors...')
    import seed_demo_showcase

    showcase = seed_demo_showcase.dress_from_cli(
        admin_email=admin_email, report=console.print
    )
    return {**report, **showcase}


@asynccontextmanager
async def _own_async_session() -> AsyncIterator[AsyncSession]:
    """A session on the CLI's async engine, disposed and unbound afterwards.

    A CLI never enters the API lifespan that binds the engine; clearing the handles
    leaves no session factory bound to a closed loop.
    """
    from app import database

    # Read into a local name the type checker can narrow (the factory starts as None).
    database.init_async_engine()
    engine = database.async_engine
    session_factory = database.AsyncSessionLocal
    try:
        if session_factory is None:
            raise RuntimeError('async session factory was not initialised')
        async with session_factory() as db:
            yield db
    finally:
        if engine is not None:
            await engine.dispose()
            if database.async_engine is engine:
                database.async_engine = None
                database.AsyncSessionLocal = None


async def _complete_onboarding(admin_email: str) -> None:
    """Answer the setup wizard, because a visitor must not be asked to.

    Otherwise the demo opens on "Choose your workflow" and the first visitor to answer
    changes what everybody sees until the next rebuild.
    """
    async with _own_async_session() as db:
        await apply_demo_onboarding(db, admin_email)


async def apply_demo_onboarding(db, admin_email: str) -> None:
    """The onboarding itself, against a session somebody else owns.

    Split from the caller so tests can run it: the wrapper builds its own engine from
    ``settings.DATABASE_URL``, which names no real database inside the suite.
    """
    from sqlalchemy import select

    from app.core.contracts import UserContextDTO
    from app.models.organization import Organization
    from app.models.user import User
    from app.services.onboarding_service import apply_onboarding_profile_async

    user = (await db.scalars(select(User).where(User.email == admin_email))).first()
    if user is None or not user.organization_id:
        return
    org = await db.get(Organization, user.organization_id)
    if org is None:
        return

    already = await db.scalar(
        select(Organization.active_profile_id).where(Organization.id == org.id)
    )
    if already == DEMO_PROFILE_ID:
        return

    context = UserContextDTO(
        id=user.id,
        email=user.email,
        role=user.role,
        organization_id=org.id,
        is_superuser=False,
    )
    await apply_onboarding_profile_async(db, org, DEMO_PROFILE_ID, user=context)
    await _enable_extra_modules(db, org, context)
    await allow_the_demo_address_async(db, org.id)
    await db.commit()
    # The CLI never ran the app lifespan, so only a standalone delete reaches
    # the cache the running app reads from.
    from app.core._require_module import invalidate_org_module_caches

    await invalidate_org_module_caches(org.id, standalone=True)


async def _enable_extra_modules(db, org, user) -> None:
    """Switch on the modules the warehouse profile does not offer.

    The wizard refuses a selection outside the profile's list, so these are enabled
    afterwards, through the lifecycle executor onboarding uses. ``DEMO_AI_MODULES``
    join only when the server's own model serves what they need.
    """
    from app.core.llm import registry
    from app.core.module_registry import module_registry
    from app.services.module_lifecycle_service import enable_modules_async

    enabled = set(org.enabled_modules or [])
    served = [
        name
        for name, purpose in DEMO_AI_MODULES.items()
        if registry.env_fallback_serves(purpose)
    ]
    wanted = [name for name in [*DEMO_EXTRA_MODULES, *served] if name not in enabled]
    modules = [m for m in (module_registry.get(name) for name in wanted) if m]
    if not modules:
        return

    await enable_modules_async(modules, org.id, db=db, user=user)
    org.enabled_modules = list(enabled | {m.metadata.name for m in modules})


async def allow_the_demo_address_async(db, organization_id) -> None:
    """Let the MCP endpoint answer on the address the demo is published at.

    The endpoint refuses (421) a ``Host`` that is neither loopback nor in the
    organization's ``allowed_hosts`` (DNS rebinding protection), and nobody can have
    saved the demo's host in a sandbox seeded in advance. So the seed saves the host
    of ``FRONTEND_URL`` (``https://${DOMAIN}`` in the demo compose file), visible in
    the module's settings, and nothing for a local one.
    """
    from urllib.parse import urlsplit

    from app.config import frontend_url_is_deployable, settings
    from app.services.module_settings_service import write_module_settings_async

    if not frontend_url_is_deployable(settings.FRONTEND_URL):
        return
    host = urlsplit(settings.FRONTEND_URL).netloc.lower()
    await write_module_settings_async(
        db, organization_id, 'mcp_server', {'allowed_hosts': [host]}
    )


def empty_demo_inbox(api_url: str) -> None:
    """Delete every message the demo's Mailpit holds.

    The demo sends no real email: Mailpit catches it in a public inbox, where an
    address a stranger typed must not outlive the rebuild.
    """
    response = httpx.delete(
        f'{api_url.rstrip("/")}/api/v1/messages',
        timeout=DEMO_INBOX_TIMEOUT_SECONDS,
    )
    response.raise_for_status()


def _clear_the_demo_inbox() -> None:
    """Empty the public inbox, and never let it stop the rebuild.

    A reset aborted before the drop would leave yesterday's data in place, so any
    failure is only a warning.
    """
    api_url = os.getenv(DEMO_INBOX_API_URL_ENV, '').strip()
    if not api_url:
        return
    try:
        empty_demo_inbox(api_url)
        console.print('  Emptied the demo inbox...')
    except Exception as exc:  # noqa: BLE001 — the demo inbox is a side service; the rebuild goes on
        console.print(
            f'[yellow]![/] Could not empty the demo inbox ({exc}); '
            f'the database rebuild continues.'
        )


def _drop_schema() -> None:
    from sqlalchemy import create_engine, text

    database_url = os.getenv('DATABASE_URL')
    if not database_url:
        raise DemoGuardError('DATABASE_URL is not set.')

    engine = create_engine(database_url)
    with engine.connect() as conn:
        conn.execute(
            text(TERMINATE_OTHER_SESSIONS_SQL), TERMINATE_OTHER_SESSIONS_PARAMS
        )
        conn.execute(text('DROP SCHEMA public CASCADE'))
        conn.execute(text('CREATE SCHEMA public'))
        conn.execute(text('GRANT ALL ON SCHEMA public TO public'))
        conn.commit()


def empty_uploads_directory(root: Path) -> int:
    """Delete everything under ``root`` and keep ``root`` itself; return how many entries went.

    ``root`` stays because it is a mounted volume on the demo stack. Symbolic links
    are unlinked, never followed out of the directory.

    Refuses a root that is not an absolute directory, that leads to the filesystem
    root, or that holds this module: the path comes from a setting, and ``/`` or
    ``/app`` (the host's source tree on a dev stack) must not reach ``rmtree``. The
    path is resolved first, so ``/var/..`` or a link to ``/`` counts as ``/``.
    """
    if (
        not root.is_absolute()
        or (resolved := root.resolve()) == Path(resolved.anchor)
        or Path(__file__).resolve().is_relative_to(resolved)
    ):
        raise DemoGuardError(
            f'refusing to empty {str(root)!r}: not an uploads directory.'
        )
    if not root.is_dir():
        return 0
    removed = 0
    for entry in root.iterdir():
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry)
        else:
            entry.unlink()
        removed += 1
    return removed


async def empty_object_storage() -> int:
    """Delete every object object storage holds; how many went.

    Call after the drop, which orphans the objects, and before the seed, which writes
    objects that must survive.
    """
    from app.core.file_storage.service import FileStorageService

    service = FileStorageService.initialize_from_settings()
    return await service.empty()


def _clear_the_uploads() -> None:
    """Remove the files visitors uploaded, and never let it stop the rebuild.

    Run before the seed, which writes files that must survive. Empties the local
    directory or, with object storage, the whole configured bucket. A failure is only
    a warning.
    """
    from app.config import settings

    try:
        if settings.FILE_STORAGE_BACKEND == 'local':
            removed = empty_uploads_directory(Path(settings.FILE_STORAGE_LOCAL_PATH))
        else:
            removed = asyncio.run(empty_object_storage())
        console.print(f'  Emptied the uploaded files ({removed} entries)...')
    except Exception as exc:  # noqa: BLE001 — a storage failure is reported; the rebuild goes on
        console.print(
            f'[yellow]![/] Could not empty the uploaded files ({exc}); '
            f'the database rebuild continues.'
        )


def _record_reset_time() -> None:
    """Leave the rebuild time where a reader of the instance can find it."""
    from sqlalchemy.orm.attributes import flag_modified

    from app.database import SessionLocal
    from app.models.organization import Organization

    with SessionLocal() as db:
        org = db.query(Organization).first()
        if org is None:
            return
        settings = dict(org.settings or {})
        settings[LAST_RESET_KEY] = datetime.now(UTC).isoformat()
        org.settings = settings
        flag_modified(org, 'settings')
        db.commit()


async def cap_demo_ai_requests_async(db, monthly: int) -> None:
    """Write the demo's monthly AI ceiling into the instance-wide default limits.

    The demo answers AI from one key in the server's environment, and
    ``ai_requests_monthly`` defaults to no limit. The defaults bind every
    organization without limits of its own, and visitors cannot write them. Set by
    every rebuild, because the rebuild drops the schema.
    """
    from app.services.system_settings_service import (
        get_default_org_limits_async,
        set_setting_async,
    )

    limits = dict(await get_default_org_limits_async(db))
    limits['ai_requests_monthly'] = monthly
    await set_setting_async(db, 'default_org_limits', limits)


def _cap_the_ai_requests() -> int:
    from app.config import settings

    monthly = settings.DEMO_AI_REQUESTS_MONTHLY
    asyncio.run(_on_async_db(lambda db: cap_demo_ai_requests_async(db, monthly)))
    return monthly


@demo_app.command()
def reset(
    items: int = typer.Option(500, '--items', help='How many food rows to seed.'),
    admin_email: str = typer.Option(
        'admin@example.com',
        '--email',
        help="The operator's own account; visitors get sandboxes instead.",
    ),
    admin_password: str = typer.Option(
        'DemoPass123', '--password', help='Its password, kept by the operator.'
    ),
):
    """Rebuild the demo instance from scratch. DESTRUCTIVE, and meant to be.

    Drops the schema, empties the uploaded files, re-applies every migration and
    seeds the system data, the administrator and the demo rows. Works on a fresh and
    on a seeded database alike, so a timer can call it.

    Runs under the migration advisory lock (``app.cli._migration_lock``), so a backend
    starting beside it waits instead of migrating into a schema being dropped; the
    sweep that empties the database spares the session holding the lock.
    """
    try:
        guard_demo_instance()
    except DemoGuardError as exc:
        console.print(f'[bold red]ERROR:[/] {exc}')
        raise typer.Exit(code=1) from exc

    started = datetime.now(UTC)
    console.print('[yellow]↺[/] Rebuilding the demo instance...')
    _clear_the_demo_inbox()
    with hold_migration_lock():
        _drop_schema()
        _clear_the_uploads()
        report = _seed_everything(items, admin_email, admin_password)
        report['ai_requests_monthly'] = _cap_the_ai_requests()
        _record_reset_time()

    seconds = (datetime.now(UTC) - started).total_seconds()
    console.print(f'[green]✔[/] Demo rebuilt in {seconds:.0f}s:')
    for key, value in sorted(report.items()):
        console.print(f'    {key}: {value}')
    console.print(f'\nSign in as [bold]{admin_email}[/] / [bold]{admin_password}[/]')


#: The visitors' sandbox administrators. ``example.com`` is reserved for documentation,
#: so no mail to them reaches a real inbox.
SANDBOX_EMAIL_DOMAIN = 'sandbox.example.com'


def open_sandbox_account(db) -> tuple:
    """A new organization and its administrator, for one visitor of the demo.

    The account is an organization admin, never a superuser, and is created inactive
    with a password nobody knows; handing it to a visitor activates it
    (``demo_sandbox_service``). Returns ``(organization_id, user_id, email)``.
    """
    import secrets

    from app.models.organization import Organization
    from app.models.user import User
    from app.seed_profiles.base import seed_neutral_storage_types
    from app.services.auth_service import get_password_hash

    email = f'visitor-{secrets.token_hex(6)}@{SANDBOX_EMAIL_DOMAIN}'
    user = User(
        email=email,
        hashed_password=get_password_hash(secrets.token_urlsafe(32)),
        full_name='Demo Visitor',
        role='admin',
        is_superuser=False,
        is_active=False,
    )
    db.add(user)
    db.flush()
    organization = Organization(
        name='My Organization',
        currency=default_currency_for(language=user.preferred_language),
        created_by=user.id,
    )
    db.add(organization)
    db.flush()
    seed_neutral_storage_types(db, organization_id=organization.id, commit=False)
    user.organization_id = organization.id
    db.commit()
    return organization.id, user.id, email


def sandboxes_to_seed(state, *, target: int, cap: int) -> int:
    """How many sandboxes to seed now: up to ``target`` waiting, none past the cap."""
    claimable = cap - state.claimed
    return max(0, min(target, claimable) - state.ready)


async def _on_async_db(work):
    """Run ``work(db)`` and commit, on the async engine a CLI process lacks."""
    async with _own_async_session() as db:
        result = await work(db)
        await db.commit()
        return result


def _seed_one_sandbox(items: int) -> None:
    """Open, onboard, seed and dress one sandbox, then offer it to the pool."""
    import seed_demo_data
    import seed_demo_showcase
    from app.database import SessionLocal
    from app.services.demo_sandbox_service import add_to_pool_async

    def quiet(_message: str) -> None:
        return None

    with SessionLocal() as db:
        organization_id, user_id, email = open_sandbox_account(db)
    asyncio.run(_complete_onboarding(email))
    seed_demo_data.seed_from_cli(items=items, admin_email=email, report=quiet)
    seed_demo_showcase.dress_from_cli(admin_email=email, report=quiet)
    asyncio.run(
        _on_async_db(lambda db: add_to_pool_async(db, organization_id, user_id))
    )


@demo_app.command('fill-pool')
def fill_pool(
    items: int = typer.Option(
        500, '--items', help='How many food rows each sandbox is seeded with.'
    ),
    size: int | None = typer.Option(
        None,
        '--size',
        help='How many sandboxes to keep ready (default: DEMO_SANDBOX_POOL_SIZE).',
    ),
):
    """Seed visitors' sandboxes until the pool holds enough. Run by the demo-reset loop.

    Seeding takes several seconds, too long to wait for on a click. Seeds none past
    the daily cap, since nobody could claim it before the reset.
    """
    try:
        guard_demo_instance()
    except DemoGuardError as exc:
        console.print(f'[bold red]ERROR:[/] {exc}')
        raise typer.Exit(code=1) from exc

    from app.config import settings
    from app.services.demo_sandbox_service import pool_state_async

    bootstrap_db()
    target = settings.DEMO_SANDBOX_POOL_SIZE if size is None else size
    state = asyncio.run(_on_async_db(pool_state_async))
    missing = sandboxes_to_seed(
        state, target=target, cap=settings.DEMO_SANDBOX_DAILY_CAP
    )
    for number in range(1, missing + 1):
        started = datetime.now(UTC)
        _seed_one_sandbox(items)
        seconds = (datetime.now(UTC) - started).total_seconds()
        console.print(
            f'  Sandbox {number}/{missing} seeded in {seconds:.1f}s '
            f'({state.ready + number} ready)'
        )
