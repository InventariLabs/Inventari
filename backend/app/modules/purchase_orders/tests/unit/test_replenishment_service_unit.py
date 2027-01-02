"""Tests for the replenishment service."""

from __future__ import annotations

import asyncio
from collections.abc import Coroutine
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID, uuid4

import pytest

from app.modules.purchase_orders.replenishment_service import (
    get_replenishment_alerts,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _run(coro: Coroutine[Any, Any, Any]) -> Any:
    return asyncio.run(coro)


@pytest.fixture(autouse=True)
def _no_reserve_shelves() -> Any:
    """These tests pin the alert arithmetic; the reserve search adds none.

    The service reads the location tree, the batches, the transfers already
    on their way and what is on order so an alert can carry its proposal.
    Here there is no tree, no batch and nothing in flight or on order: every
    quantity stands on the rule's
    own shelf, which is where the reserve proposal has nothing to offer
    anyway. No place stands at a partner either.
    """
    with (
        patch(
            'app.core.public_api.core_api.locations.list_async',
            AsyncMock(return_value=[]),
        ),
        patch(
            'app.core.public_api.core_api.locations.partner_by_place_async',
            AsyncMock(return_value={}),
        ),
        patch(
            'app.core.public_api.core_api.stock.list_lots_async',
            AsyncMock(return_value=[]),
        ),
        patch(
            'app.modules.purchase_orders.replenishment_service._in_flight_inbound_async',
            AsyncMock(return_value={}),
        ),
        patch(
            'app.modules.purchase_orders.replenishment_service._on_its_way_async',
            AsyncMock(return_value=({}, {})),
        ),
        # Nor a price list: a rule with no preferred supplier asks it for the
        # cheapest offer, and here nobody quotes anything.
        patch(
            'app.core.public_api.core_api.organizations.today_async',
            AsyncMock(return_value=date(2026, 1, 1)),
        ),
        patch(
            'app.modules.purchase_orders.pricelist_service.cheapest_offers_async',
            AsyncMock(return_value={}),
        ),
    ):
        yield


def _make_rule(
    *,
    product_template_id: UUID | None = None,
    storage_location_id: UUID | None = None,
    min_quantity: Decimal = Decimal('10'),
    max_quantity: Decimal = Decimal('20'),
    safety_stock: Decimal = Decimal('2'),
    product_template: Any | None = None,
    preferred_partner_id: UUID | None = None,
    preferred_partner: Any | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(),
        product_template_id=product_template_id or uuid4(),
        storage_location_id=storage_location_id or uuid4(),
        min_quantity=min_quantity,
        max_quantity=max_quantity,
        safety_stock=safety_stock,
        preferred_partner_id=preferred_partner_id,
        preferred_partner=preferred_partner,
        product_template=(
            product_template
            if product_template is not None
            else SimpleNamespace(name='Test Product', sku='SKU-TEST')
        ),
    )


def _make_quant(
    *,
    quantity: Decimal = Decimal('10'),
    reserved_quantity: Decimal = Decimal('0'),
    storage_location_id: UUID | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        quantity=quantity,
        reserved_quantity=reserved_quantity,
        location_id=storage_location_id,
    )


class _FakeDB:
    """Bare-bones db stub that returns the configured quants."""

    def __init__(self, quants_by_template: dict[UUID, list[Any]]) -> None:
        self._by_template: dict[UUID, list[Any]] = quants_by_template

    async def _list_quants(
        self,
        db: Any,
        org_id: UUID,
        product_template_ids: list[UUID] | None = None,
        **_: Any,
    ) -> list[Any]:
        return [
            SimpleNamespace(**vars(quant), product_template_id=template_id)
            for template_id in product_template_ids or []
            for quant in self._by_template.get(template_id, [])
        ]


@pytest.mark.unit
class TestGetReplenishmentAlertsPerLocation:
    """Unit tests with patched list_for_org_async + list_quants_async."""

    def test_no_alerts_when_no_rules(self) -> None:
        with patch(
            'app.modules.purchase_orders.replenishment_service.list_for_org_async',
            AsyncMock(return_value=[]),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))
        assert alerts == []

    def test_no_alert_when_stock_sufficient(self) -> None:
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl, storage_location_id=loc, min_quantity=Decimal('5')
        )
        quant = _make_quant(
            quantity=Decimal('10'),
            reserved_quantity=Decimal('0'),
            storage_location_id=loc,
        )
        fake = _FakeDB({tpl: [quant]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))
        assert alerts == []

    def test_alert_when_stock_below_minimum(self) -> None:
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl,
            storage_location_id=loc,
            min_quantity=Decimal('10'),
            max_quantity=Decimal('25'),
            safety_stock=Decimal('3'),
        )
        quant = _make_quant(
            quantity=Decimal('5'),
            reserved_quantity=Decimal('0'),
            storage_location_id=loc,
        )
        fake = _FakeDB({tpl: [quant]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert len(alerts) == 1
        a = alerts[0]
        assert a.product_template_id == tpl
        assert a.location_id == loc
        assert a.product_name == 'Test Product'
        assert a.sku == 'SKU-TEST'
        assert a.available_quantity == 5.0
        assert a.min_quantity == 10.0
        assert a.shortage == 5.0
        assert a.suggested_reorder_quantity == 20.0

    def test_alert_when_stock_below_safety_even_above_minimum(self) -> None:
        # The form promises an alert when available stock falls below the
        # safety stock; a quantity sitting between the minimum and the safety
        # is alerted, so the promise holds when the safety stands above the
        # minimum.
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl,
            storage_location_id=loc,
            min_quantity=Decimal('5'),
            max_quantity=Decimal('25'),
            safety_stock=Decimal('8'),
        )
        quant = _make_quant(quantity=Decimal('6'), storage_location_id=loc)
        fake = _FakeDB({tpl: [quant]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert len(alerts) == 1
        a = alerts[0]
        assert a.available_quantity == 6.0
        assert a.shortage == 2.0
        assert a.suggested_reorder_quantity == 19.0

    def test_the_suggestion_never_leaves_stock_below_safety(self) -> None:
        # A max below the safety cannot be the top-up target: the order
        # the alert suggests has to clear the safety first.
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl,
            storage_location_id=loc,
            min_quantity=Decimal('5'),
            max_quantity=Decimal('7'),
            safety_stock=Decimal('8'),
        )
        quant = _make_quant(quantity=Decimal('5'), storage_location_id=loc)
        fake = _FakeDB({tpl: [quant]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert len(alerts) == 1
        assert alerts[0].shortage == 3.0
        assert alerts[0].suggested_reorder_quantity == 3.0

    def test_stock_at_other_location_does_not_count(self) -> None:
        loc_a = uuid4()
        loc_b = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl,
            storage_location_id=loc_b,
            min_quantity=Decimal('5'),
        )
        quant_in_a = _make_quant(
            quantity=Decimal('20'),
            reserved_quantity=Decimal('0'),
            storage_location_id=loc_a,
        )
        fake = _FakeDB({tpl: [quant_in_a]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert len(alerts) == 1
        assert alerts[0].location_id == loc_b
        assert alerts[0].available_quantity == 0.0

    def test_accounts_for_reserved_quantity(self) -> None:
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl, storage_location_id=loc, min_quantity=Decimal('10')
        )
        quant = _make_quant(
            quantity=Decimal('10'),
            reserved_quantity=Decimal('5'),
            storage_location_id=loc,
        )
        fake = _FakeDB({tpl: [quant]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert alerts[0].available_quantity == 5.0
        assert alerts[0].shortage == 5.0

    def test_no_quants_means_zero_available(self) -> None:
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl, storage_location_id=loc, min_quantity=Decimal('5')
        )
        fake = _FakeDB({})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert len(alerts) == 1
        assert alerts[0].available_quantity == 0.0

    def test_multiple_rules_one_alert_per_low_rule(self) -> None:
        loc_a = uuid4()
        loc_b = uuid4()
        tpl_a = uuid4()
        tpl_b = uuid4()
        rule_a = _make_rule(
            product_template_id=tpl_a,
            storage_location_id=loc_a,
            min_quantity=Decimal('5'),
        )
        rule_b = _make_rule(
            product_template_id=tpl_b,
            storage_location_id=loc_b,
            min_quantity=Decimal('10'),
        )
        quant_a = _make_quant(quantity=Decimal('20'), storage_location_id=loc_a)
        quant_b = _make_quant(quantity=Decimal('3'), storage_location_id=loc_b)
        fake = _FakeDB({tpl_a: [quant_a], tpl_b: [quant_b]})
        with (
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule_a, rule_b]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert len(alerts) == 1
        assert alerts[0].product_template_id == tpl_b


class TestARuleWithNoThresholdIsNotSilentlySkipped:
    """A rule at 0 cannot fire, and the engine says so rather than dropping it silently.

    The API refuses to write one, so such a row can only predate that check:
    it sits on the list looking like every other rule and produces nothing. It
    stays skipped — an alert with a threshold of zero is not an alert — but it
    says so where the operator of an installation can find out, which is the
    only channel a row already in the database has.
    """

    def test_the_skip_is_logged_with_the_rule_it_concerns(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        loc = uuid4()
        tpl = uuid4()
        rule = _make_rule(
            product_template_id=tpl,
            storage_location_id=loc,
            min_quantity=Decimal('0'),
        )
        quant = _make_quant(
            quantity=Decimal('0'),
            reserved_quantity=Decimal('0'),
            storage_location_id=loc,
        )
        fake = _FakeDB({tpl: [quant]})
        with (
            caplog.at_level('WARNING'),
            patch(
                'app.modules.purchase_orders.replenishment_service.list_for_org_async',
                AsyncMock(return_value=[rule]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
        ):
            alerts = _run(get_replenishment_alerts(MagicMock(), uuid4()))

        assert alerts == []
        assert str(rule.id) in caplog.text
        assert 'minimum' in caplog.text.lower()


@pytest.mark.unit
class TestTheReserveIsDatedOnTheOrganizationsDay:
    """A reserve batch past its date where the organization is covers nothing.

    The reserve search asked the server's ``date.today()`` whether a batch was
    still good, so an organization a day ahead of the server was offered, as
    cover for its pick face, a batch that had gone off on its own calendar.
    """

    @pytest.mark.parametrize(
        ('days_ahead', 'cover'),
        [(0, {'reserve': Decimal('40')}), (1, {})],
        ids=['the-batch-ends-today-there', 'the-batch-ended-yesterday-there'],
    )
    def test_the_batch_is_judged_on_the_organizations_today(
        self, days_ahead: int, cover: dict[str, Decimal]
    ) -> None:
        from app.modules.purchase_orders.replenishment_service import (
            _shortages_async,
        )

        server_today = date.today()
        warehouse, pick, reserve, tpl = uuid4(), uuid4(), uuid4(), uuid4()
        lot = SimpleNamespace(
            id=uuid4(), status='active', use_by_date=None, expiry_date=server_today
        )
        locations = [
            SimpleNamespace(id=warehouse, parent_id=None, settings=None),
            SimpleNamespace(id=pick, parent_id=warehouse, settings=None),
            SimpleNamespace(
                id=reserve, parent_id=warehouse, settings={'is_reserve': True}
            ),
        ]
        fake = _FakeDB(
            {
                tpl: [
                    _make_quant(quantity=Decimal('3'), storage_location_id=pick),
                    SimpleNamespace(
                        quantity=Decimal('40'),
                        reserved_quantity=Decimal('0'),
                        location_id=reserve,
                        lot_id=lot.id,
                    ),
                ]
            }
        )
        rule: Any = _make_rule(product_template_id=tpl, storage_location_id=pick)
        with (
            patch(
                'app.core.public_api.core_api.locations.list_async',
                AsyncMock(return_value=locations),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_lots_async',
                AsyncMock(return_value=[lot]),
            ),
            patch(
                'app.core.public_api.core_api.stock.list_quants_async',
                fake._list_quants,
            ),
            patch(
                'app.core.public_api.core_api.organizations.today_async',
                AsyncMock(return_value=server_today + timedelta(days=days_ahead)),
            ),
        ):
            shortages, _, _ = _run(_shortages_async(MagicMock(), uuid4(), [rule]))

        names = {reserve: 'reserve'}
        assert [
            {names[place]: qty for place, qty in shortage.by_location.items()}
            for shortage in shortages
        ] == [cover]
