"""`qa fixture` — approvals, selling, purchasing, settings and the home.

Each test runs the fixture the way the command does and reads back what the
screens list.
"""

from __future__ import annotations

import asyncio

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.cli import commands_qa
from app.models.item import Item
from app.models.organization import Organization, OrganizationInvitation
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.user import RegistrationRequest, User
from app.modules.api_keys.models import ApiKey
from app.modules.approvals.models import ApprovalRequest, ApprovalWorkflow
from app.modules.purchase_orders.models import (
    PartnerPricelist,
    POSettings,
    PurchaseOrder,
    ReorderRule,
)
from app.modules.recipes.models.meal_plan import MealPlan, MealPlanEntry
from app.modules.recipes.models.recipe import Recipe
from app.modules.sales.models import (
    SalesOrder,
    SalesPriceList,
    SalesPromise,
    SalesStandingOrder,
)
from tests.integration._demo_world import _forget_the_app_pool_connections

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


class _Org:
    def __init__(self, db: Session, variant: str) -> None:
        self.db = db
        self.admin = db.scalars(
            select(User).where(User.email == commands_qa._email(variant))
        ).one()
        self.org = db.get(Organization, self.admin.organization_id)

    def count(self, model, *where) -> int:
        return self.db.scalar(
            select(func.count())
            .select_from(model)
            .where(model.organization_id == self.org.id, *where)
        )


@pytest.fixture
def provisioned(db_session: Session):
    def provision(variant: str) -> _Org:
        commands_qa._provision_variants(
            [variant], commands_qa.DEFAULT_PASSWORD, 'equipment_wms', 20
        )
        db_session.expire_all()
        return _Org(db_session, variant)

    yield provision
    _forget_the_app_pool_connections()


def _listed(org: _Org) -> dict[str, int]:
    """How many of each thing the screens of *org* list."""
    waiting = ApprovalRequest.status == 'PENDING'
    return {
        'flows_on': org.count(ApprovalWorkflow, ApprovalWorkflow.is_active.is_(True)),
        'flows_off': org.count(ApprovalWorkflow, ApprovalWorkflow.is_active.is_(False)),
        'waiting_for_the_admin': org.count(
            ApprovalRequest, waiting, ApprovalRequest.created_by != org.admin.id
        ),
        'sent_by_the_admin': org.count(
            ApprovalRequest, waiting, ApprovalRequest.created_by == org.admin.id
        ),
        'price_lists': org.count(SalesPriceList),
        'sales_orders': org.count(SalesOrder),
        'promises': org.count(SalesPromise),
        'standing_orders': org.count(SalesStandingOrder),
        'reorder_rules': org.count(ReorderRule),
        'assistants': org.count(User, User.is_assistant.is_(True)),
        'api_keys': org.count(ApiKey),
        'invitations': org.count(
            OrganizationInvitation, OrganizationInvitation.is_used.is_(False)
        ),
    }


def _suppliers_with_one_price(org: _Org) -> int:
    single = (
        select(PartnerPricelist.partner_id)
        .where(PartnerPricelist.organization_id == org.org.id)
        .group_by(PartnerPricelist.partner_id)
        .having(func.count() == 1)
        .subquery()
    )
    return org.db.scalar(select(func.count()).select_from(single))


def _orders_wait_for_approval(org: _Org) -> bool:
    return org.db.scalars(
        select(POSettings.approval_required).where(
            POSettings.organization_id == org.org.id
        )
    ).one()


def _owner(org: _Org) -> User | None:
    return org.db.scalars(
        select(User).where(User.email == commands_qa.OWNER_EMAIL)
    ).first()


def _requests_for_an_account(db: Session) -> int:
    return db.scalar(
        select(func.count())
        .select_from(RegistrationRequest)
        .where(RegistrationRequest.email == commands_qa.APPLICANT_EMAIL)
    )


def test_the_one_row_organization_has_one_of_each(provisioned):
    org = provisioned('one')

    assert _listed(org) == {
        # The purchase-order flow and the warehouse document flow.
        'flows_on': 2,
        'flows_off': 1,
        # The member's receipt and the manager's draft order.
        'waiting_for_the_admin': 2,
        # One draft order to send, and it waits for the administrator.
        'sent_by_the_admin': 0,
        'price_lists': 1,
        # The order from the customer's link.
        'sales_orders': 1,
        'promises': 0,
        'standing_orders': 1,
        'reorder_rules': 1,
        'assistants': 1,
        'api_keys': 1,
        'invitations': 1,
    }
    assert org.count(PurchaseOrder) == 1
    assert _orders_wait_for_approval(org)


def test_the_large_organization_has_several_and_a_short_promised_order(provisioned):
    org = provisioned('many')

    listed = _listed(org)
    assert listed['flows_on'] == 2
    assert listed['flows_off'] == 1
    # Three member receipts and three manager orders.
    assert listed['waiting_for_the_admin'] == 6
    assert listed['sent_by_the_admin'] == 1
    assert listed['price_lists'] >= 2
    assert listed['standing_orders'] == 3
    assert listed['reorder_rules'] >= 2
    assert listed['assistants'] == 3
    # The assistants' keys and one of the administrator's own.
    assert listed['api_keys'] == 4
    assert listed['invitations'] == 3
    assert _suppliers_with_one_price(org) == 1
    assert _orders_wait_for_approval(org)

    short = org.db.scalars(
        select(SalesOrder).where(
            SalesOrder.organization_id == org.org.id,
            SalesOrder.customer_reference == 'QA-SHORT',
        )
    ).one()
    assert short.status == 'CONFIRMED'
    assert short.promised_date is not None
    (line,) = short.lines
    (promise,) = short.promises
    # Part of what the shelf cannot give is promised; the rest is still short.
    assert 0 < promise.quantity < line.quantity

    owner = _owner(org)
    assert owner.is_superuser
    assert (owner.organization_id, owner.role) == (org.org.id, 'admin')
    assert _requests_for_an_account(org.db) == 1


def test_the_home_has_products_in_packs_a_recipe_and_a_meal_plan(provisioned):
    org = provisioned('home')

    assert org.org.active_profile_id == 'food_home'
    assert 'sales' not in org.org.enabled_modules
    packs = org.db.scalars(
        select(func.count())
        .select_from(Item)
        .where(Item.organization_id == org.org.id)
        .group_by(Item.template_id)
    ).all()
    assert len(packs) >= 3
    assert max(packs) > 1
    assert org.count(Recipe) == 1
    assert org.count(MealPlan) == 1
    assert (
        org.db.scalar(
            select(func.count())
            .select_from(MealPlanEntry)
            .join(MealPlan, MealPlan.id == MealPlanEntry.meal_plan_id)
            .where(MealPlan.organization_id == org.org.id)
        )
        > 0
    )


@pytest.mark.parametrize('variant', ['blank', 'empty'])
def test_the_organizations_without_records_get_none_of_these(provisioned, variant):
    org = provisioned(variant)

    assert _listed(org) == dict.fromkeys(_listed(org), 0)
    assert org.count(Item) == 0
    assert org.count(Recipe) == 0


@pytest.mark.parametrize('variant', ['one', 'many', 'home'])
def test_a_second_run_writes_none_of_these_again(provisioned, variant):
    def tally(org: _Org) -> dict[str, int]:
        models = (
            Item,
            ProductTemplate,
            StockMove,
            PurchaseOrder,
            PartnerPricelist,
            Recipe,
            MealPlan,
        )
        return {
            **_listed(org),
            **{model.__name__: org.count(model) for model in models},
            'requests_for_an_account': _requests_for_an_account(org.db),
        }

    first = tally(provisioned(variant))
    assert tally(provisioned(variant)) == first


def test_a_reset_takes_the_owner_and_the_request_with_the_organization(
    provisioned, db_session: Session
):
    org = provisioned('many')
    organization_id = org.org.id
    db_session.commit()

    asyncio.run(commands_qa._reset('many'))

    db_session.expire_all()
    assert db_session.get(Organization, organization_id) is None
    assert _owner(org) is None
    assert _requests_for_an_account(db_session) == 0
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(User)
            .where(User.email.like('qa-many%@example.com'))
        )
        == 0
    )
