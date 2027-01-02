"""Fixtures a screen-by-screen pass needs before it can reach half its states.

An empty, a one-row and a paginated list are different screens, so the fixture is
several organizations, not seed levels in one. Every account has a known password,
so the command refuses to run outside development and staging.

    python manage.py qa fixture              all five, equipment_wms profile
    python manage.py qa fixture --variant blank --profile equipment_wms
    python manage.py qa fixture --variant many --items 300
    python manage.py qa fixture --profile food_home

    python manage.py qa fixture --variant many --reset --yes

``one``, ``many`` and ``blank`` have every module on and hold one, several and no
records (``blank`` with its locations archived); ``empty`` keeps what its profile
switched on. ``home`` is a household: always the food_home profile and that
profile's modules, with products in packs, a recipe and a meal plan.

``one`` and ``many`` also have a manager who sends approval requests, and ``many``
has ``qa-owner@example.com``, the installation's administrator, with a registration
request to decide.

A second run changes nothing: organizations are looked up by their admin's address,
and volume goes only into an organization holding no records. ``--reset`` deletes
the organization and its accounts first, for another volume and for state the
product cannot undo (a completed stock take, an archived location).
"""

from __future__ import annotations

import asyncio
import sys
from typing import TYPE_CHECKING, Any, cast

import typer
from rich.console import Console

from app import database
from app.cli import guard_disposable_install
from app.core.contracts import UserContextDTO
from app.core.currencies import default_currency_for
from app.core.file_storage.service import FileStorageService
from app.core.module_registry import module_registry
from app.core.module_safety import VIRTUAL_TOGGLEABLE_MODULES
from app.core.public_api import core_api
from app.models.ai_connection import AiConnection
from app.models.item import Item
from app.services.module_lifecycle_service import enable_modules_async
from app.services.storage._defaults import list_ordinary_locations_async

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy import Table
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.models.organization import Organization
    from app.models.user import User

qa_app = typer.Typer(no_args_is_help=True)
console = Console()

#: Enough rows that every paginated list has a second page.
DEFAULT_MANY = 150

#: Must satisfy the API's password policy, or the login screen refuses the account.
DEFAULT_PASSWORD = 'QaFixture123'  # noqa: S105 — a fixture account, refused outside dev

VARIANT_VOLUMES = {'empty': 0, 'blank': 0, 'one': 1, 'many': DEFAULT_MANY, 'home': 0}

#: The installation's administrator, a second admin of the "many" organization:
#: backups and registration requests are shown to nobody else.
OWNER_EMAIL = 'qa-owner@example.com'

#: Who asks the installation for an account.
APPLICANT_EMAIL = 'qa-applicant@example.com'

#: The in-process order reader the "many" fixture binds for the sales screens.
AI_STUB_NAME = 'QA order reader'
AI_STUB_URL = 'stub://qa-order-reader'


def _email(variant: str, suffix: str = '') -> str:
    return f'qa-{variant}{suffix}@example.com'


def _guard_environment() -> None:
    guard_disposable_install('creates accounts with known passwords')


# ---------------------------------------------------------------------------
# Organizations and their people
# ---------------------------------------------------------------------------


async def _ensure_org(db: Any, variant: str, password: str) -> tuple[Any, Any]:
    """The organization for *variant* and its admin, created if absent."""
    from sqlalchemy import select

    from app.models.organization import Organization
    from app.models.user import User
    from app.services.auth_service import get_password_hash

    email = _email(variant)
    user = (await db.scalars(select(User).where(User.email == email))).first()
    if user and user.organization_id:
        org = await db.get(Organization, user.organization_id)
        return org, user

    if not user:
        user = User(
            email=email,
            hashed_password=get_password_hash(password),
            full_name=f'QA {variant.title()} Admin',
            role='admin',
            is_active=True,
        )
        db.add(user)
        await db.flush()

    org = Organization(
        name=f'QA {variant.title()}',
        currency=default_currency_for(language=user.preferred_language),
        created_by=user.id,
    )
    db.add(org)
    await db.flush()
    user.organization_id = org.id
    await db.flush()
    return org, user


async def _ensure_account(
    db: AsyncSession,
    org: Organization,
    email: str,
    full_name: str,
    role: str,
    password: str,
) -> User:
    """A member of *org* holding *role* at *email*, created if absent."""
    from sqlalchemy import select

    from app.models.user import User
    from app.services.auth_service import get_password_hash

    user = (await db.scalars(select(User).where(User.email == email))).first()
    if user:
        user.organization_id = org.id
        user.role = role
        return user

    user = User(
        email=email,
        hashed_password=get_password_hash(password),
        full_name=full_name,
        role=role,
        is_active=True,
        organization_id=org.id,
    )
    db.add(user)
    await db.flush()
    return user


async def _ensure_member(db: Any, org: Any, variant: str, role: str, password: str):
    """The *variant* organization's member holding *role*."""
    return await _ensure_account(
        db,
        org,
        _email(variant, f'-{role}'),
        f'QA {variant.title()} {role.title()}',
        role,
        password,
    )


async def _ensure_owner(db: AsyncSession, org: Organization, password: str) -> None:
    """The installation's administrator, as an admin of *org*."""
    owner = await _ensure_account(db, org, OWNER_EMAIL, 'QA Owner', 'admin', password)
    await core_api.users.promote_superuser_async(db, owner.id)


def _member_roles(variant: str) -> tuple[str, ...]:
    # A manager sends the approval requests the filled organizations' admins decide.
    return (
        ('viewer', 'user', 'manager')
        if VARIANT_VOLUMES[variant]
        else (
            'viewer',
            'user',
        )
    )


async def _apply_profile(db: Any, org: Any, user: Any, profile_id: str) -> None:
    """Seed the profile bundle and switch its modules on, once."""
    from sqlalchemy import select

    from app.core.contracts import UserContextDTO
    from app.models.organization import Organization
    from app.services.onboarding_service import apply_onboarding_profile_async

    # The column, not the attribute: it is deferred, and loading it lazily fails in an
    # async session.
    active = await db.scalar(
        select(Organization.active_profile_id).where(Organization.id == org.id)
    )
    if active == profile_id:
        return

    await apply_onboarding_profile_async(
        db,
        org,
        profile_id,
        user=UserContextDTO(
            id=user.id,
            email=user.email,
            role=user.role,
            organization_id=org.id,
            is_superuser=False,
        ),
    )


# ---------------------------------------------------------------------------
# Volume
# ---------------------------------------------------------------------------


async def _seed_one(db: Any, org: Any, user: Any) -> dict[str, int]:
    """Exactly one of each core record — the state between empty and many."""
    from sqlalchemy import func, select

    from app.models.category import Category
    from app.models.partner import Partner
    from app.models.product_template import ProductTemplate
    from app.models.storage_location import StorageLocation
    from app.schemas.item import ItemCreate
    from app.services.items._create import (
        _default_piece_uom_id_async,
        create_item_async,
    )

    created: dict[str, int] = {}

    async def _count(model) -> int:
        return await db.scalar(
            select(func.count())
            .select_from(model)
            .where(model.organization_id == org.id)
        )

    # Ordinary places only: a record on a module profile's shelf or category is the
    # module's and hidden from the core list, and stock on a held-back place is
    # refused as production output and never offered to dispatch.
    ordinary = await list_ordinary_locations_async(db, org.id)
    location = ordinary[0] if ordinary else None
    if location is None:
        location = StorageLocation(
            organization_id=org.id, name='QA Location', created_by=user.id
        )
        db.add(location)
        await db.flush()
        created['storage_location'] = 1

    category = (
        await db.scalars(
            select(Category).where(
                Category.organization_id == org.id,
                Category.context_tag.is_(None),
            )
        )
    ).first()
    if category is None:
        category = Category(organization_id=org.id, name='QA Category', icon='box')
        db.add(category)
        await db.flush()
        created['category'] = 1

    if await _count(Partner) == 0:
        # A supplier and a customer: without a customer the outbound half of the app
        # cannot be reached.
        db.add(
            Partner(
                organization_id=org.id,
                name='QA Supplier',
                type='SUPPLIER',
                created_by=user.id,
            )
        )
        db.add(
            Partner(
                organization_id=org.id,
                name='QA Customer',
                type='CUSTOMER',
                created_by=user.id,
            )
        )
        created['partner'] = 2

    template = (
        await db.scalars(
            select(ProductTemplate).where(ProductTemplate.organization_id == org.id)
        )
    ).first()
    if template is None:
        # The unit every other door defaults to: the organization's pieces, refused
        # when the catalogue has none.
        template = ProductTemplate(
            organization_id=org.id,
            name='QA Product',
            uom_id=await _default_piece_uom_id_async(db, org.id),
        )
        db.add(template)
        await db.flush()
        created['product_template'] = 1

    from app.models.item import Item

    if await _count(Item) == 0:
        await create_item_async(
            db,
            ItemCreate(
                # The record matches its template by name; another name would mint a
                # second template.
                name=template.name,
                quantity=1,
                location_id=location.id,
                category_id=category.id,
                template_id=template.id,
            ),
            UserContextDTO(
                id=user.id,
                email=user.email,
                role=user.role,
                organization_id=org.id,
                is_superuser=False,
            ),
        )
        created['item'] = 1

    from app.cli._qa_sales_seed import seed_order_and_link

    for key, amount in (await seed_order_and_link(db, org, user, template)).items():
        created[key] = created.get(key, 0) + amount

    return created


async def _enable_qa_modules(
    db: AsyncSession, org: Organization, user: User, names: tuple[str, ...]
) -> None:
    """Switch the named modules (and what they require) on through the lifecycle path."""
    current = list(org.enabled_modules or [])
    ordered: list[str] = []
    seen: set[str] = set()

    def visit(name: str) -> None:
        if name in seen or name in current:
            return
        seen.add(name)
        module = module_registry.get(name)
        if module is None:
            if name in VIRTUAL_TOGGLEABLE_MODULES:
                ordered.append(name)
            return
        for required in getattr(module.metadata, 'requires', ()):
            visit(required)
        ordered.append(name)

    for name in names:
        visit(name)
    if not ordered:
        return
    modules = [module_registry.get(name) for name in ordered]
    context = UserContextDTO(
        id=user.id,
        email=user.email,
        role=user.role,
        organization_id=org.id,
        is_superuser=False,
    )
    await enable_modules_async(
        [module for module in modules if module is not None],
        org.id,
        db=db,
        user=context,
    )
    org.enabled_modules = [*current, *ordered]


async def _seed_ai_stub(db: AsyncSession, org: Organization, user: User) -> bool:
    """Bind an answering, in-process order reader to both sales AI purposes."""
    from sqlalchemy import select

    connection = (
        await db.scalars(
            select(AiConnection).where(
                AiConnection.organization_id == org.id,
                AiConnection.name == AI_STUB_NAME,
            )
        )
    ).first()
    created = False
    if connection is None:
        connection = AiConnection(
            organization_id=org.id,
            name=AI_STUB_NAME,
            provider='custom',
            api_key_enc='',
            api_base_url=AI_STUB_URL,
            model_name='qa-stub',
            capabilities=['text', 'vision'],
        )
        db.add(connection)
        await db.flush()
        created = True
    context = UserContextDTO(
        id=user.id,
        email=user.email,
        role=user.role,
        organization_id=org.id,
        is_superuser=False,
    )
    for purpose_key in ('sales.order_parse', 'sales.order_photo'):
        await core_api.ai_connections.set_binding_async(
            db, org.id, purpose_key, connection.id, context
        )
    return created


def _seed_many(org_id: Any, created_by: Any, items: int) -> dict[str, int]:
    """Volume, through the demo seeder — the path that writes the ledger too.

    Synchronous because the seeder is; a second copy of item creation here would let
    records and ledger drift apart. What gets seeded follows the organization's own
    modules, not the profile it was provisioned with.

    An organization holding records is left as it is: the seeder numbers its assets
    from the same start every time, and run over one the application has booked, it
    repeats serial numbers and opening movements.
    """
    from sqlalchemy import select

    import seed_demo_data as demo  # backend root, not a package
    from app.models.organization import Organization

    db = database.SessionLocal()
    try:
        if db.scalar(select(Item.id).where(Item.organization_id == org_id).limit(1)):
            return {}
        org = db.get(Organization, org_id)
        modules = list(org.enabled_modules or []) if org is not None else []
        for needed in ('sales', 'order_link'):
            if needed not in modules:
                modules.append(needed)
        return demo.seed_organization(
            db, org_id, created_by, items=items, modules=modules
        )
    finally:
        db.close()


async def _seed_screens(
    variant: str, organization_id: UUID, admin_id: UUID
) -> dict[str, int]:
    """What each module screen of *variant* needs on top of the volume.

    ``blank`` has its profile's locations archived, for the warehouse empty states;
    ``home`` gets a household's records.
    """
    from app.cli._qa_screen_seed import seed_variant

    return await seed_variant(variant, organization_id, admin_id)


# ---------------------------------------------------------------------------
# Reset
# ---------------------------------------------------------------------------


#: Tables the wipe skips. ``organizations`` goes last and by hand.
_WIPE_SKIP_TABLES = frozenset({'organizations', 'alembic_version'})


def _import_module_tables() -> None:
    """Put every module's tables into ``Base.metadata``.

    A CLI process has imported no module, and the wipe deletes only tables in the
    metadata. Import each module's ``models``: not every package imports its own.
    """
    import importlib
    from pathlib import Path

    import app.modules as modules_pkg

    root = Path(modules_pkg.__file__).parent
    for module_dir in sorted(root.iterdir()):
        if not module_dir.is_dir() or module_dir.name.startswith('_'):
            continue
        name = f'app.modules.{module_dir.name}.models'
        try:
            importlib.import_module(name)
        except ModuleNotFoundError as exc:
            # A module with no tables of its own; a deeper import failure is raised.
            if exc.name != name:
                raise


async def wipe_organization_async(db: Any, organization_id: Any) -> dict[str, int]:
    """Delete one organization and everything that belongs to it.

    A plain ``DELETE`` fails on an ``ON DELETE SET NULL`` key into ``stock_moves``
    (its CHECK refuses the null) and on ``NO ACTION`` keys from line tables with no
    ``organization_id``. So tables are walked in reverse ``metadata.sorted_tables``
    order, children before parents; line tables go by their parents' ``CASCADE``,
    except those whose ``NO ACTION`` key would block a parent walked first.

    The ``audit_log`` trigger refuses every UPDATE and DELETE; this command alone
    disables it, for this transaction only, and says so. It refuses to run outside
    development and staging.

    Returns the row count removed per table.
    """
    from sqlalchemy import delete, func, select, text

    from app.database import Base
    from app.models.organization import Organization

    org = await db.get(Organization, organization_id)
    if org is None:
        return {}

    _import_module_tables()

    await db.execute(
        # `USER`, not the trigger's name: the test databases (`create_all`) have no
        # triggers, and naming a missing one fails.
        text('ALTER TABLE audit_log DISABLE TRIGGER USER')
    )

    removed: dict[str, int] = {}

    # The organization points at its creator, deleted before it; `user_roles` has no
    # `organization_id`, so the walk skips it and its keys would block users and roles.
    org.created_by = None
    from app.models.role import UserRole
    from app.models.user import User

    members = select(User.id).where(User.organization_id == organization_id)
    assignments = await db.execute(
        delete(UserRole).where(UserRole.user_id.in_(members))
    )
    if assignments.rowcount:
        removed['user_roles'] = assignments.rowcount

    for table in reversed(Base.metadata.sorted_tables):
        if table.name in _WIPE_SKIP_TABLES:
            continue
        column = table.c.get('organization_id')
        if column is None:
            deleted = await _delete_blocking_lines(db, table, organization_id)
            if deleted:
                removed[table.name] = deleted
            continue
        count = await db.scalar(
            select(func.count()).select_from(table).where(column == organization_id)
        )
        if not count:
            continue
        await db.execute(delete(table).where(column == organization_id))
        removed[table.name] = count

    await db.delete(org)
    await db.flush()
    await db.execute(text('ALTER TABLE audit_log ENABLE TRIGGER USER'))
    return removed


async def _delete_blocking_lines(
    db: AsyncSession, table: Table, organization_id: UUID
) -> int:
    """Delete a line table's rows that hold an organization's row by a key that does not cascade.

    A stock count's line names its batch that way, and the batches can be walked
    before the counts whose cascade would take the line.
    """
    from sqlalchemy import CursorResult, delete, select

    deleted = 0
    for key in table.foreign_keys:
        parent = key.column.table
        if key.ondelete in ('CASCADE', 'SET NULL') or 'organization_id' not in parent.c:
            continue
        theirs = select(key.column).where(parent.c.organization_id == organization_id)
        result = await db.execute(delete(table).where(key.parent.in_(theirs)))
        deleted += result.rowcount if isinstance(result, CursorResult) else 0
    return deleted


async def reset_variant_async(db: Any, variant: str) -> dict[str, int]:
    """Return one QA variant to the state it had before it was ever provisioned.

    Wipes the organization of each of the variant's accounts, then the accounts: one
    left pointing at a deleted organization would be adopted by the next run
    (``_ensure_org`` finds the organization through the admin).
    """
    from sqlalchemy import delete, select

    from app.models.user import RegistrationRequest, User

    emails = [_email(variant)] + [
        _email(variant, f'-{role}') for role in ('viewer', 'user', 'manager')
    ]
    removed: dict[str, int] = {}
    if variant == 'many':
        emails.append(OWNER_EMAIL)
        # No organization holds it, and once approved it names the owner.
        asked = await db.execute(
            delete(RegistrationRequest).where(
                RegistrationRequest.email == APPLICANT_EMAIL
            )
        )
        if asked.rowcount:
            removed['registration_requests'] = asked.rowcount
    users = (await db.scalars(select(User).where(User.email.in_(emails)))).all()

    for org_id in {u.organization_id for u in users if u.organization_id}:
        for table, count in (await wipe_organization_async(db, org_id)).items():
            removed[table] = removed.get(table, 0) + count
        # With the rows gone, nothing else names the organization's files.
        storage = FileStorageService()
        for path in await storage.list_files(str(org_id)):
            await storage.delete(path)

    # Accounts whose organization was already gone.
    leftovers = await db.execute(delete(User).where(User.email.in_(emails)))
    if leftovers.rowcount:
        removed['users'] = removed.get('users', 0) + leftovers.rowcount
    await db.flush()
    return removed


# ---------------------------------------------------------------------------
# The command
# ---------------------------------------------------------------------------


async def _reset(variant: str) -> dict[str, int]:
    """Open a session of its own and clear one variant. See ``fixture --reset``."""
    from sqlalchemy.ext.asyncio import async_sessionmaker

    database.init_async_engine()
    factory = cast(
        'async_sessionmaker[AsyncSession]',
        database.AsyncSessionLocal,
    )
    async with factory() as db:
        removed = await reset_variant_async(db, variant)
        await db.commit()
        return removed


async def _provision(variant: str, password: str, profile_id: str) -> dict[str, Any]:
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.core._require_module import invalidate_org_module_caches

    # A module global the initialiser rebinds and types as optional: read it after
    # the call, hence the cast.
    database.init_async_engine()
    factory = cast(
        'async_sessionmaker[AsyncSession]',
        database.AsyncSessionLocal,
    )

    async with factory() as db:
        org, admin = await _ensure_org(db, variant, password)
        home = variant == 'home'
        await _apply_profile(db, org, admin, 'food_home' if home else profile_id)
        for role in _member_roles(variant):
            await _ensure_member(db, org, variant, role, password)
        if variant == 'many':
            await _ensure_owner(db, org, password)
        # ``empty`` and ``home`` keep only what their profiles switched on.
        if variant not in ('empty', 'home'):
            module_registry.discover_modules()
            await _enable_qa_modules(
                db,
                org,
                admin,
                tuple(m.metadata.name for m in module_registry.get_all()),
            )
        counts = await _seed_one(db, org, admin) if variant == 'one' else {}
        if variant == 'many':
            counts['ai_connection'] = 1 if await _seed_ai_stub(db, org, admin) else 0
        await db.commit()
        # No app lifespan in a CLI: clear the module caches over our own connection.
        await invalidate_org_module_caches(org.id, standalone=True)
        return {
            'organization': org.name,
            'organization_id': org.id,
            'admin': admin.email,
            'admin_id': admin.id,
            'seeded': counts,
        }


def _validate_password(password: str) -> None:
    from app.schemas.user import validate_password_policy

    try:
        validate_password_policy(password)
    except ValueError as exc:
        console.print(f'[red]✘ Password rejected: {exc}[/]')
        raise typer.Exit(code=1) from exc


def _wanted_variants(variant: str) -> list[str]:
    wanted = list(VARIANT_VOLUMES) if variant == 'all' else [variant]
    unknown = [v for v in wanted if v not in VARIANT_VOLUMES]
    if unknown:
        console.print(f'[red]✘ Unknown variant(s): {", ".join(unknown)}[/]')
        raise typer.Exit(code=1)
    return wanted


def _provision_variants(
    wanted: list[str], password: str, profile: str, items: int
) -> None:
    """Build every organization in *wanted* and print its accounts."""
    for name in wanted:
        try:
            result = asyncio.run(_provision(name, password, profile))
            if name == 'many':
                result['seeded'] = {
                    **(result['seeded'] or {}),
                    **_seed_many(result['organization_id'], result['admin_id'], items),
                }
            if name != 'empty':
                screens = asyncio.run(
                    _seed_screens(name, result['organization_id'], result['admin_id'])
                )
                result['seeded'] = {**(result['seeded'] or {}), **screens}
        except Exception as exc:  # noqa: BLE001 — a CLI reports, it does not raise at the user
            console.print(f'[red]✘ {name}: {exc}[/]')
            sys.exit(1)

        others = [_email(name, f'-{role}') for role in _member_roles(name)]
        if name == 'many':
            others.append(OWNER_EMAIL)
        console.print(
            f'[green]✔[/] {result["organization"]} — {result["admin"]} '
            f'(+ {", ".join(others)})'
        )
        for key, value in (result['seeded'] or {}).items():
            console.print(f'    {key}: {value}')

    console.print(f'\nPassword for every account above: [bold]{password}[/]')


@qa_app.command()
def fixture(
    variant: str = typer.Option(
        'all',
        help='empty | blank | one | many | home | all — which organization to provision',
    ),
    profile: str = typer.Option(
        'equipment_wms',
        help='Product profile to apply. food_home brings recipes and shopping lists.',
    ),
    items: int = typer.Option(
        DEFAULT_MANY, help='Target item count for the "many" organization'
    ),
    password: str = typer.Option(DEFAULT_PASSWORD, help='Password for every account'),
    reset: bool = typer.Option(
        False,
        '--reset',
        help='Delete the organization and its accounts first, then provision '
        'from scratch. Use it when a pass left state the application itself '
        'cannot remove.',
    ),
    yes: bool = typer.Option(
        False, '--yes', '-y', help='Answer the --reset confirmation with yes.'
    ),
):
    """Provision the organizations a manual QA run needs."""
    _guard_environment()
    _validate_password(password)
    wanted = _wanted_variants(variant)
    # The fixture attaches files, and a command never starts the API that would.
    FileStorageService.initialize_from_settings()

    if reset:
        targets = ', '.join(f'QA {n.title()}' for n in wanted)
        if not yes:
            typer.confirm(
                f'Delete {targets} — every row and every account — and rebuild?',
                abort=True,
            )
        for name in wanted:
            try:
                removed = asyncio.run(_reset(name))
            except Exception as exc:  # noqa: BLE001 — a CLI reports, it does not raise at the user
                console.print(f'[red]✘ reset {name}: {exc}[/]')
                sys.exit(1)
            total = sum(removed.values())
            if total:
                head = ', '.join(
                    f'{table} {count}'
                    for table, count in sorted(removed.items(), key=lambda kv: -kv[1])[
                        :4
                    ]
                )
                console.print(f'[yellow]↺[/] QA {name.title()} wiped — {head}')
            else:
                console.print(f'[dim]↺ QA {name.title()} — nothing to wipe[/]')

    _provision_variants(wanted, password, profile, items)


@qa_app.command()
def reset(
    variant: str = typer.Argument(
        ...,
        help='Which organization to clear: the part between "qa-" and "@" in '
        'its admin address (empty | one | many | home | ...).',
    ),
    yes: bool = typer.Option(
        False, '--yes', '-y', help='Answer the confirmation with yes.'
    ),
):
    """Clear one QA organization without rebuilding it.

    Unlike ``fixture --reset`` it is keyed to the address, so it also reaches
    organizations the fixture does not build (``qa-food@example.com``).
    """
    _guard_environment()
    FileStorageService.initialize_from_settings()

    if not yes:
        typer.confirm(
            f'Delete QA {variant.title()} — every row and every account?',
            abort=True,
        )

    try:
        removed = asyncio.run(_reset(variant))
    except Exception as exc:  # a CLI reports, it does not raise at the user
        console.print(f'[red]✘ reset {variant}: {exc}[/]')
        raise typer.Exit(code=1) from exc

    if not removed:
        console.print(f'[dim]↺ nothing to wipe — no account {_email(variant)}[/]')
        return

    console.print(f'[yellow]↺[/] QA {variant.title()} wiped:')
    for table, count in sorted(removed.items(), key=lambda kv: -kv[1]):
        console.print(f'    {table}: {count}')
