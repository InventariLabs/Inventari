"""Shared test helper for module integration tests.

Fixtures for the org, user, auth, storage type and location chain. A module
with further needs extends them with its own.
"""

import re
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import DeclarativeBase, Mapped, ORMExecuteState, Session

from app.i18n import Language
from app.i18n.service import get_error_message
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_quants_from_records import stock_quants_from_records
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.uom import Uom
from app.models.user import User
from app.services.auth_service import get_password_hash
from app.services.token_service import create_access_token


def seed_org_storage_types(db: Session, organization_id: Any) -> None:
    """Give *organization_id* the neutral and food storage types.

    Storage types have an owner, so an ``Organization`` built by hand needs
    them seeded as org creation does; the suite assumes both sets.
    """
    from app.seed_profiles._food_home_storage_types import seed_food_storage_types
    from app.seed_profiles.base import seed_neutral_storage_types

    seed_neutral_storage_types(db, organization_id=organization_id, commit=False)
    seed_food_storage_types(db, organization_id=organization_id, commit=False)
    db.flush()


def bearer(token: str) -> dict[str, str]:
    """The ``Authorization`` header that carries *token*."""
    return {'Authorization': f'Bearer {token}'}


def auth_headers_for(user: User | uuid.UUID) -> dict[str, str]:
    """Headers that sign a request in as *user*, given as a row or as its id.

    The id form is for an expired row: reading ``user.id`` would load it again.
    """
    user_id = user if isinstance(user, uuid.UUID) else user.id
    return bearer(create_access_token(data={'sub': str(user_id)}))


class ModuleTestHelper:
    def __init__(self, db: Session):
        self.db = db

    def create_org(self, name: str, enabled_modules: list[str]) -> Organization:
        """Create an organization with the neutral storage types it owns.

        Without them it has no SYSTEM type and cannot book consumption.
        """
        from app.seed_profiles.base import seed_neutral_storage_types

        org = Organization(name=name, enabled_modules=enabled_modules)
        self.db.add(org)
        self.db.flush()
        seed_neutral_storage_types(self.db, organization_id=org.id, commit=False)
        self.db.commit()
        self.db.refresh(org)
        return org

    def set_module_settings(
        self, org: Organization, module_name: str, values: dict[str, Any]
    ) -> None:
        """Write a module's organization settings (same namespace as CoreAPI)."""
        settings = dict(org.settings or {})
        namespace = f'module:{module_name}'
        settings[namespace] = {**settings.get(namespace, {}), **values}
        org.settings = settings
        self.db.add(org)
        self.db.commit()
        self.db.refresh(org)

    def create_user(
        self, org: Organization, *, email: str, role: str = 'admin'
    ) -> User:
        user = User(
            email=email,
            hashed_password=get_password_hash('testpassword123'),
            full_name=email.split('@')[0].title(),
            organization_id=org.id,
            role=role,
            is_active=True,
        )
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    @staticmethod
    async def create_user_async(
        db: AsyncSession,
        org: Organization,
        *,
        email: str,
        role: str = 'admin',
    ) -> User:
        """Async variant of ``create_user``, with the same password hashing."""
        user = User(
            email=email,
            hashed_password=get_password_hash('testpassword123'),
            full_name=email.split('@')[0].title(),
            organization_id=org.id,
            role=role,
            is_active=True,
        )
        db.add(user)
        await db.flush()
        await db.refresh(user)
        return user

    def grant_permissions(self, user: User, permissions: list[str]) -> None:
        """Give *user* a role in their own organization carrying *permissions*.

        Guards enforce module permissions (``approvals:approve`` and the like),
        and ``User.role`` does not imply them.
        """
        from app.models.role import Role, UserRole

        role = Role(
            name=f'test_grant_{user.email.split("@")[0]}',
            permissions=permissions,
            is_system=False,
            organization_id=user.organization_id,
        )
        self.db.add(role)
        self.db.flush()
        self.db.add(UserRole(user_id=user.id, role_id=role.id))
        self.db.commit()

    def get_auth_headers(self, user: User) -> dict[str, str]:
        return auth_headers_for(user)

    def create_storage_type(
        self,
        name: str,
        type_code: str,
        behavior_mode: str = 'NONE',
        icon: str | None = None,
        organization_id: Any | None = None,
    ) -> StorageType:
        st = StorageType(
            name=name,
            type_code=type_code,
            behavior_mode=behavior_mode,
            icon=icon,
            organization_id=organization_id,
        )
        self.db.add(st)
        self.db.commit()
        self.db.refresh(st)
        return st

    def create_storage_location(
        self,
        org: Organization,
        storage_type: StorageType,
        user: User,
        *,
        name: str,
        description: str | None = None,
        parent_id: uuid.UUID | None = None,
    ) -> StorageLocation:
        location = StorageLocation(
            name=name,
            parent_id=parent_id,
            organization_id=org.id,
            storage_type_id=storage_type.id,
            created_by=user.id,
            description=description,
        )
        self.db.add(location)
        self.db.commit()
        self.db.refresh(location)
        return location

    def create_partner(
        self,
        org: Organization,
        user: User,
        *,
        name: str,
        type: str = 'SUPPLIER',
        email: str | None = None,
    ) -> Partner:
        partner = Partner(
            name=name,
            type=type,
            organization_id=org.id,
            created_by=user.id,
            email=email,
        )
        self.db.add(partner)
        self.db.commit()
        self.db.refresh(partner)
        return partner

    def create_template(
        self,
        org: Organization,
        *,
        name: str,
        barcode: str | None = None,
        sku: str | None = None,
        uom_id: uuid.UUID | str | None = None,
    ) -> ProductTemplate:
        template = ProductTemplate(
            name=name,
            organization_id=org.id,
            barcode=barcode,
            sku=sku,
            uom_id=uom_id,
        )
        self.db.add(template)
        self.db.commit()
        self.db.refresh(template)
        return template

    def get_uom(self, symbol: str) -> Uom:
        return self.db.scalars(select(Uom).where(Uom.symbol == symbol)).one()


def error_message_pattern(key: str, *, lang: Language = 'en', **params: Any) -> str:
    """The catalogue sentence for *key*, escaped for ``pytest.raises(match=)``.

    Matching the catalogue asserts which rule fired and survives rewording.
    ``params`` fills the placeholders before escaping.
    """
    return re.escape(get_error_message(key, lang, **params))


class _ShelfRowBase(DeclarativeBase):
    """A registry of its own: a view is not a table ``create_all`` may build."""


class ShelfRow(_ShelfRowBase):
    """A group of stock as the records hold it.

    Mapped onto ``stock_quants_from_records``, only the groups that stand on a
    shelf. ``reserved_quantity`` is the group's reservation rows. Read only:
    stock is put on a shelf through the records
    (``tests/integration/_shelf.py``). Every select is read fresh
    (:func:`_read_shelf_rows_fresh`).
    """

    __table__ = (
        select(stock_quants_from_records)
        .where(stock_quants_from_records.c.storage_location_id.is_not(None))
        .subquery('shelf_rows')
    )
    __mapper_args__ = {'primary_key': [__table__.c.id]}

    id: Mapped[uuid.UUID]
    organization_id: Mapped[uuid.UUID]
    product_template_id: Mapped[uuid.UUID]
    storage_location_id: Mapped[uuid.UUID]
    lot_id: Mapped[uuid.UUID | None]
    owner_id: Mapped[uuid.UUID | None]
    quantity: Mapped[Decimal]
    reserved_quantity: Mapped[Decimal]

    @property
    def available_quantity(self) -> Decimal:
        return self.quantity - self.reserved_quantity


@event.listens_for(Session, 'do_orm_execute')
def _read_shelf_rows_fresh(state: ORMExecuteState) -> None:
    """Refresh a kept :class:`ShelfRow`: its numbers are sums over other tables."""
    if state.is_select and any(
        mapper.class_ is ShelfRow for mapper in state.all_mappers
    ):
        state.update_execution_options(populate_existing=True)
