"""Replenishment alerts, the reserve move they propose, and draft orders.

Alerts come from per-location ``ReorderRule`` rows, not from the flat
``ProductTemplate.min_quantity``. Reserve shelves of the same warehouse are
drawn on before anything is bought; they are one pool per product and
warehouse, so a unit is promised once. The move is a warehouse document, so
``warehouse.stock_router`` posts it from the proposal read through
``purchase_orders_api``; nothing here imports warehouse internals.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    ReplenishmentAlertDTO,
    ReplenishmentMoveLineDTO,
    ReplenishmentProposalDTO,
    WorkItemDTO,
)
from app.core.db_utils import acquire_advisory_lock
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.modules.purchase_orders import pricelist_service
from app.modules.purchase_orders._service_crud import create_purchase_order
from app.modules.purchase_orders.models import (
    PartnerPricelist,
    PurchaseOrder,
    ReorderRule,
)
from app.modules.purchase_orders.reorder_service import list_for_org_async
from app.modules.purchase_orders.schemas import (
    PurchaseOrderCreate,
    PurchaseOrderLineCreate,
    ReplenishmentDraftSkipped,
)

logger = get_logger(__name__)

#: The location setting that marks a shelf as reserve: stock on it is drawn
#: from to fill pick faces, never replenished by a proposal of its own.
RESERVE_SETTING = 'is_reserve'

#: How many locations one page of the organisation's tree reads.
_LOCATION_PAGE = 1000


def _is_reserve(location: Any) -> bool:
    """Whether a location's settings mark it as a reserve shelf."""
    settings = getattr(location, 'settings', None) or {}
    return settings.get(RESERVE_SETTING) is True


@dataclass(frozen=True)
class _Layout:
    """The organisation's location tree, as the reserve search reads it."""

    locations: dict[UUID, Any]
    parents: dict[UUID, UUID | None]
    #: Each location's top-level location: what makes two shelves one warehouse.
    roots: dict[UUID, UUID | None]
    reserve_ids: set[UUID]

    def in_same_warehouse(self, first: UUID, second: UUID) -> bool:
        root = self.roots.get(first)
        return root is not None and root == self.roots.get(second)

    def counts_towards(self, place_id: UUID, location_id: UUID | None) -> bool:
        """Whether stock on *location_id* counts as standing at *place_id*.

        The place and every shelf below it count, so goods already in the
        building are not bought again; reserve shelves below do not, as their
        stock is offered as a move.
        """
        if location_id is None:
            return False
        if location_id == place_id:
            return True
        if location_id in self.reserve_ids:
            return False
        current = self.parents.get(location_id)
        seen: set[UUID] = set()
        while current is not None and current not in seen:
            if current == place_id:
                return True
            seen.add(current)
            current = self.parents.get(current)
        return False


async def _layout_async(db: AsyncSession, org_id: UUID) -> _Layout:
    """The whole location tree, with the reserve shelves marked.

    A place that stands at a partner is no reserve, whatever its settings say:
    its goods are held for that partner.
    """
    locations: dict[UUID, Any] = {}
    offset = 0
    while True:
        page = await core_api.locations.list_async(
            db, org_id, limit=_LOCATION_PAGE, offset=offset
        )
        for storage in page:
            locations[storage.id] = storage
        if len(page) < _LOCATION_PAGE:
            break
        offset += _LOCATION_PAGE

    parents = {storage_id: row.parent_id for storage_id, row in locations.items()}
    roots: dict[UUID, UUID | None] = {}
    for storage_id in locations:
        current: UUID | None = storage_id
        seen: set[UUID] = set()
        while current is not None and current not in seen:
            seen.add(current)
            parent = parents.get(current)
            if parent is None:
                break
            current = parent
        roots[storage_id] = current

    return _Layout(
        locations=locations,
        parents=parents,
        roots=roots,
        reserve_ids={
            storage_id for storage_id, row in locations.items() if _is_reserve(row)
        }
        - (await core_api.locations.partner_by_place_async(db, org_id)).keys(),
    )


async def _lots_by_id_async(
    db: AsyncSession, org_id: UUID, template_ids: set[UUID]
) -> dict[UUID, Any]:
    """Every batch of the named products, by id."""
    lots = await core_api.stock.list_lots_async(
        db, org_id, product_template_ids=template_ids
    )
    return {lot.id: lot for lot in lots}


async def _in_flight_inbound_async(
    db: AsyncSession, org_id: UUID, template_ids: set[UUID]
) -> dict[tuple[UUID, UUID], Decimal]:
    """What transfers have promised into each shelf of the named products.

    A transfer reserves at confirmation and moves stock only on completion.
    Documents belong to warehouse, so it is asked through its public API.
    """
    from app.modules.warehouse.warehouse_api import warehouse_api

    return await warehouse_api.in_flight_inbound_map_async(
        db, org_id, product_template_ids=template_ids
    )


def _lot_is_usable(lot_id: UUID | None, lots: dict[UUID, Any], today: date) -> bool:
    """A batch must be active and unexpired to be drawn from; none always is.

    Nothing writes EXPIRED into the status, so the earliest of the dates is
    checked too, as the draw planner does.
    """
    if lot_id is None:
        return True
    lot = lots.get(lot_id)
    if lot is None or lot.status != 'active':
        return False
    dates = [day for day in (lot.use_by_date, lot.expiry_date) if day is not None]
    return not dates or min(dates) >= today


def _free(quant: Any) -> Decimal:
    """What a quant holds after the stock promised to documents."""
    return cast(Decimal, quant.quantity - quant.reserved_quantity)


def _available_at_rule_location(
    rule: ReorderRule,
    quants: list[Any],
    incoming: dict[UUID, Decimal],
    layout: _Layout,
) -> Decimal:
    """Available stock of the rule's place and its sub-places, in stock units.

    *incoming*, promised by transfers per shelf, counts too: it is on its way,
    so not a shortage to buy for. Reserve shelves below the place do not count.
    """
    place_id = rule.storage_location_id
    return sum(
        (
            quantity
            for location_id, quantity in incoming.items()
            if layout.counts_towards(place_id, location_id)
        ),
        Decimal('0'),
    ) + sum(
        (
            _free(quant)
            for quant in quants
            if layout.counts_towards(place_id, quant.location_id)
        ),
        Decimal('0'),
    )


def _threshold(rule: ReorderRule) -> Decimal:
    """The level an alert fires under: the minimum or the safety stock, whichever is higher."""
    return max(Decimal(str(rule.min_quantity)), Decimal(str(rule.safety_stock)))


def _suggested_quantity(rule: ReorderRule, available: Decimal) -> Decimal:
    """What brings the location back to its maximum, never below zero."""
    return max(
        max(Decimal(str(rule.max_quantity)), _threshold(rule)) - available,
        Decimal('0'),
    )


def _reserve_by_location(
    rule: ReorderRule,
    quants: list[Any],
    layout: _Layout,
    lots: dict[UUID, Any],
    today: date,
) -> dict[UUID, Decimal]:
    """Eligible reserve stock of the product, per shelf of the same warehouse.

    A reserve shelf is never refilled from another one. Reservations are taken
    off; a batch inactive, or past its date on the organization's *today*, is
    left out whole.
    """
    if rule.storage_location_id in layout.reserve_ids:
        return {}
    by_location: dict[UUID, Decimal] = {}
    for quant in quants:
        location_id = quant.location_id
        if location_id is None or location_id not in layout.reserve_ids:
            continue
        if location_id == rule.storage_location_id:
            continue
        if not layout.in_same_warehouse(location_id, rule.storage_location_id):
            continue
        if _free(quant) <= 0:
            continue
        if not _lot_is_usable(quant.lot_id, lots, today):
            continue
        by_location[location_id] = by_location.get(location_id, Decimal('0')) + _free(
            quant
        )
    return by_location


def _richest(by_location: dict[UUID, Decimal]) -> UUID | None:
    """The reserve shelf holding the most — the one a proposal draws from.

    Ties are broken by id so two readers of the same stock agree on the shelf.
    """
    if not by_location:
        return None
    return max(by_location.items(), key=lambda row: (row[1], str(row[0])))[0]


@dataclass(frozen=True)
class _Shortage:
    """One alerting rule, before the warehouse's reserve is shared out."""

    rule: ReorderRule
    available: Decimal
    suggested: Decimal
    threshold: Decimal
    by_location: dict[UUID, Decimal]
    #: The top-level location of the rule's shelf; reserve is shared only
    #: inside one warehouse.
    warehouse_root: UUID | None


def _reserve_shares(shortages: list[_Shortage]) -> dict[UUID, Decimal]:
    """Share each warehouse's reserve among the rules that compete for it.

    Rules take turns in the order the caller read them, each taking at most
    what brings it to its maximum, so no unit is promised twice. A rule on a
    reserve shelf has no ``by_location`` and neither claims nor spends any.
    """
    pools: dict[tuple[UUID, UUID | None], Decimal] = {}
    for shortage in shortages:
        if not shortage.by_location:
            continue
        key = (shortage.rule.product_template_id, shortage.warehouse_root)
        pools.setdefault(key, sum(shortage.by_location.values(), Decimal('0')))

    shares: dict[UUID, Decimal] = {}
    for shortage in shortages:
        key = (shortage.rule.product_template_id, shortage.warehouse_root)
        pool = pools.get(key) if shortage.by_location else None
        if pool is None or pool <= 0:
            shares[shortage.rule.id] = Decimal('0')
            continue
        share = min(pool, shortage.suggested)
        shares[shortage.rule.id] = share
        pools[key] = pool - share
    return shares


async def _shortages_async(
    db: AsyncSession,
    org_id: UUID,
    rules: list[ReorderRule],
) -> tuple[list[_Shortage], _Layout, dict[UUID, Any]]:
    """The alerting rules with what each needs, and the tree and lots read."""
    template_ids = {rule.product_template_id for rule in rules}
    quants_by_template: dict[UUID, list[Any]] = {tid: [] for tid in template_ids}
    # No ids means no filter to the read, not no products.
    if template_ids:
        for quant in await core_api.stock.list_quants_async(
            db, org_id, product_template_ids=list(template_ids)
        ):
            quants_by_template[quant.product_template_id].append(quant)
    layout = await _layout_async(db, org_id)
    lots = await _lots_by_id_async(db, org_id, template_ids)
    # An in-flight transfer has not moved its goods, so the shelf still reads
    # short; without its promise the same proposal would carry the stock twice.
    in_flight = await _in_flight_inbound_async(db, org_id, template_ids)
    # Regrouped by product: a rule counts every shelf of its place.
    in_flight_by_template: dict[UUID, dict[UUID, Decimal]] = {}
    for (location_id, template_id), quantity in in_flight.items():
        in_flight_by_template.setdefault(template_id, {})[location_id] = quantity
    # The organization's day, not the server's, decides whether a batch is past
    # its date (TECHNICAL_DECISIONS §19).
    today = await core_api.organizations.today_async(db, org_id)

    shortages: list[_Shortage] = []
    for rule in rules:
        if rule.min_quantity <= 0:
            # A rule at 0 has nothing to fire on. The API refuses to write one;
            # an old row is logged, as on the list it looks like any other.
            logger.warning(
                'Reorder rule %s has no minimum threshold (%s) and cannot '
                'fire — set a minimum above zero.',
                rule.id,
                rule.min_quantity,
            )
            continue

        quants = quants_by_template.get(rule.product_template_id, [])
        total_available = _available_at_rule_location(
            rule,
            quants,
            in_flight_by_template.get(rule.product_template_id, {}),
            layout,
        )
        # The form also promises an alert below the safety stock.
        threshold = _threshold(rule)
        if total_available >= threshold:
            continue
        shortages.append(
            _Shortage(
                rule=rule,
                available=total_available,
                suggested=_suggested_quantity(rule, total_available),
                threshold=threshold,
                by_location=_reserve_by_location(rule, quants, layout, lots, today),
                warehouse_root=layout.roots.get(rule.storage_location_id),
            )
        )
    return shortages, layout, lots


async def _templates_made_here_async(
    db: AsyncSession, org_id: UUID, template_ids: set[UUID]
) -> set[UUID]:
    """Which of *template_ids* the organization makes from a recipe of its own.

    With the production module off nothing is made here and every shortage is a
    purchase.
    """
    if not template_ids or not await core_api.organizations.is_module_enabled_async(
        db, org_id, 'maker'
    ):
        return set()
    from app.modules.maker.maker_api import maker_api

    with_recipe = set(await maker_api.list_template_ids_with_bom_async(db, org_id))
    return template_ids & with_recipe


async def _on_its_way_async(
    db: AsyncSession, org_id: UUID, template_ids: set[UUID], made_here: set[UUID]
) -> tuple[dict[UUID, Decimal], dict[UUID, Decimal]]:
    """What is already on its way of each product, in its stock unit: all of it,
    and the part nobody still has to confirm.

    Bought products come from open orders, drafts included, and only confirmed
    orders make the second figure; made products from unfinished runs, in both.
    *made_here* is non-empty only while production is on.
    """
    from app.modules.purchase_orders.purchase_orders_api import purchase_orders_api

    bought = sorted(template_ids - made_here, key=str)
    on_its_way = await purchase_orders_api.outstanding_ordered_quantities_async(
        db, org_id, bought
    )
    confirmed = await purchase_orders_api.outstanding_ordered_quantities_async(
        db, org_id, bought, confirmed_only=True
    )
    if made_here:
        from app.modules.maker.maker_api import maker_api

        planned = await maker_api.planned_output_quantities_async(
            db, org_id, sorted(made_here, key=str)
        )
        on_its_way.update(planned)
        confirmed.update(planned)
    return on_its_way, confirmed


def _on_its_way_shares(
    shortages: list[_Shortage],
    reserve_shares: dict[UUID, Decimal],
    on_its_way: dict[UUID, Decimal],
) -> dict[UUID, Decimal]:
    """Share what is on its way of each product among the rules short of it.

    An order or a run names no shelf, so it is one pool per product. It covers
    what reserve does not, rules taking turns as for reserve, so a unit already
    coming is counted once.
    """
    pools = dict(on_its_way)
    shares: dict[UUID, Decimal] = {}
    for shortage in shortages:
        template_id = shortage.rule.product_template_id
        need = max(
            shortage.suggested - reserve_shares.get(shortage.rule.id, Decimal('0')),
            Decimal('0'),
        )
        share = min(pools.get(template_id, Decimal('0')), need)
        shares[shortage.rule.id] = share
        pools[template_id] = pools.get(template_id, Decimal('0')) - share
    return shares


async def _compute_alerts_for_rules(
    db: AsyncSession,
    org_id: UUID,
    rules: list[ReorderRule],
) -> list[ReplenishmentAlertDTO]:
    """Alert rows for *rules* whose available stock is below minimum."""
    shortages, _, _ = await _shortages_async(db, org_id, rules)
    shares = _reserve_shares(shortages)
    short_of = {s.rule.product_template_id for s in shortages}
    made_here = await _templates_made_here_async(db, org_id, short_of)
    # What is ordered or planned already is not proposed a second time.
    on_its_way, confirmed = await _on_its_way_async(db, org_id, short_of, made_here)
    coming = _on_its_way_shares(shortages, shares, on_its_way)
    # Shared out in the same turns, so a rule's confirmed part never exceeds its
    # share, and confirmed goods are handed out first.
    firm = _on_its_way_shares(shortages, shares, confirmed)

    def remaining_of(shortage: _Shortage) -> Decimal:
        rule_id = shortage.rule.id
        return max(
            shortage.suggested
            - shares.get(rule_id, Decimal('0'))
            - coming.get(rule_id, Decimal('0')),
            Decimal('0'),
        )

    # A rule's own preferred supplier always wins. Without one it gets the
    # cheapest current offer, chosen for what it will really order, so a volume
    # price counts only if reached.
    wanted = {
        (s.rule.product_template_id, remaining_of(s))
        for s in shortages
        if not s.rule.preferred_partner_id
    }
    offers = (
        await pricelist_service.cheapest_offers_async(
            db,
            org_id,
            wanted,
            active_on=await core_api.organizations.today_async(db, org_id),
        )
        if wanted
        else {}
    )

    alerts: list[ReplenishmentAlertDTO] = []
    for shortage in shortages:
        rule = shortage.rule
        by_location = shortage.by_location
        richest = _richest(by_location)
        # One move draws from one shelf, so the richest one caps it; all the
        # shelves together decide how much still has to be bought.
        share = shares.get(rule.id, Decimal('0'))
        proposed = (
            min(share, by_location[richest]) if richest is not None else Decimal('0')
        )
        remaining = remaining_of(shortage)
        product = rule.product_template
        supplier = rule.preferred_partner
        make_instead = rule.product_template_id in made_here
        proposed_offer = (
            None
            if rule.preferred_partner_id or make_instead
            else offers.get((rule.product_template_id, remaining))
        )
        if proposed_offer is not None:
            supplier = proposed_offer.partner
        alerts.append(
            ReplenishmentAlertDTO(
                reorder_rule_id=rule.id,
                product_template_id=rule.product_template_id,
                product_name=product.name if product else '',
                sku=(product.sku or '') if product else '',
                location_id=rule.storage_location_id,
                available_quantity=float(shortage.available),
                min_quantity=float(Decimal(str(rule.min_quantity))),
                max_quantity=float(rule.max_quantity),
                safety_stock=float(rule.safety_stock),
                shortage=float(shortage.threshold - shortage.available),
                suggested_reorder_quantity=float(shortage.suggested),
                reserve_available_quantity=float(
                    sum(by_location.values(), Decimal('0'))
                ),
                proposed_move_quantity=float(proposed),
                on_its_way_quantity=float(coming.get(rule.id, Decimal('0'))),
                unconfirmed_quantity=float(
                    coming.get(rule.id, Decimal('0')) - firm.get(rule.id, Decimal('0'))
                ),
                remaining_to_buy=float(remaining),
                # A made product is produced, not bought: no supplier, even if
                # the rule names one.
                preferred_partner_id=(
                    supplier.id if supplier and not make_instead else None
                ),
                preferred_partner_name=(
                    supplier.name if supplier and not make_instead else None
                ),
                make_instead=make_instead,
            )
        )

    return alerts


async def get_replenishment_alerts(
    db: AsyncSession,
    org_id: UUID,
) -> list[ReplenishmentAlertDTO]:
    """Alerts for the rules whose place is short, whatever stands elsewhere.

    A place is the rule's location and the shelves below it. It is short below
    ``min_quantity`` or ``safety_stock``, whichever is higher.
    """
    rules = await list_for_org_async(db, org_id)
    if not rules:
        return []
    return await _compute_alerts_for_rules(db, org_id, rules)


async def replenishment_work_items_async(
    db: AsyncSession, org_id: UUID
) -> list[WorkItemDTO]:
    """The reserve moves and production the current alerts call for, as tasks.

    Derived on every read and never stored, so they do not pile up.
    """
    rules = await list_for_org_async(db, org_id)
    if not rules:
        return []
    rule_by_id = {rule.id: rule for rule in rules}
    items: list[WorkItemDTO] = []
    for alert in await _compute_alerts_for_rules(db, org_id, rules):
        rule = rule_by_id[alert.reorder_rule_id]
        target = rule.storage_location
        if alert.make_instead:
            # What is left to fill is made, so the task opens production, not a
            # purchase.
            to_make = Decimal(str(alert.remaining_to_buy or 0))
            if to_make > 0:
                items.append(
                    WorkItemDTO(
                        kind='produce',
                        source_kind='production_proposal',
                        source_id=rule.id,
                        subject=alert.product_name,
                        count=to_make,
                        unit=rule.uom_symbol,
                        place=target.name if target is not None else None,
                        place_id=rule.storage_location_id,
                        next_action='produce',
                        action_href=(
                            f'/maker/production?plan={rule.product_template_id}'
                            f'&quantity={to_make.normalize():f}'
                        ),
                    )
                )
        if alert.proposed_move_quantity <= 0:
            continue
        items.append(
            WorkItemDTO(
                kind='replenish',
                source_kind='replenishment',
                source_id=rule.id,
                subject=alert.product_name,
                count=Decimal(str(alert.proposed_move_quantity)),
                unit=rule.uom_symbol,
                place=target.name if target is not None else None,
                place_id=rule.storage_location_id,
                next_action='replenish',
                action_href=f'/warehouse/todo?replenish={rule.id}',
            )
        )
    items.sort(key=lambda item: (item.subject or '', str(item.source_id)))
    return items


def _line_for_item(
    item: Any,
    rule: ReorderRule,
    lots: dict[UUID, Any],
    source_id: UUID,
    source_name: str,
    quantity: Decimal,
) -> ReplenishmentMoveLineDTO:
    """One record, as the transfer line that carries it to the pick face."""
    lot = lots.get(item.lot_id) if item.lot_id is not None else None
    return ReplenishmentMoveLineDTO(
        item_id=item.id,
        product_template_id=rule.product_template_id,
        product_name=item.template_name or item.name,
        lot_id=item.lot_id,
        lot_name=lot.name if lot is not None else None,
        expiry_date=(lot.expiry_date if lot is not None else None) or item.expiry_date,
        source_location_id=source_id,
        source_location_name=source_name,
        quantity=quantity,
        uom_id=item.uom_id,
        uom_symbol=item.uom_symbol,
    )


async def _lines_from_shelf_async(
    db: AsyncSession,
    org_id: UUID,
    rule: ReorderRule,
    lots: dict[UUID, Any],
    layout: _Layout,
    source_id: UUID,
    quantity: Decimal,
) -> list[ReplenishmentMoveLineDTO]:
    """Carry *quantity* off one reserve shelf, oldest batch first.

    The draw planner picks, so the sheet asks for exactly the stock a take off
    that shelf would: FEFO, oldest date across records and batches together,
    reservations already off, inactive batches left out.
    """
    draws = await core_api.stock.plan_draw_async(
        db,
        org_id,
        rule.product_template_id,
        source_id,
        quantity,
        removal_strategy='FEFO',
        any_owner=True,
        by_record=True,
    )
    if not draws:
        return []
    records = {
        item.id: item
        for item in await core_api.locations.list_items_in_location_async(
            db, org_id, source_id
        )
    }
    source_name = layout.locations[source_id].name
    lines: list[ReplenishmentMoveLineDTO] = []
    for draw in draws:
        item = records.get(draw.record_id) if draw.record_id is not None else None
        if item is None:
            continue
        lines.append(
            _line_for_item(item, rule, lots, source_id, source_name, draw.consumed)
        )
    return lines


async def get_reserve_move_plan_async(
    db: AsyncSession, org_id: UUID, rule: ReorderRule
) -> ReplenishmentProposalDTO:
    """The internal move this rule's alert proposes, from the richest reserve shelf.

    Re-derived from live stock and never stored: once the shortage is gone the
    plan is empty, and posting it is refused. The quantity is only this rule's
    share, as other rules short of the product compete for the same reserve.
    """
    # The product's other rules are read too: they share the reserve.
    pool_rules = await list_for_org_async(
        db, org_id, product_template_id=rule.product_template_id
    )
    shortages, layout, lots = await _shortages_async(db, org_id, pool_rules)
    share = _reserve_shares(shortages).get(rule.id, Decimal('0'))
    shortage = next((row for row in shortages if row.rule.id == rule.id), None)
    source_id = _richest(shortage.by_location) if shortage is not None else None
    quantity = (
        min(share, shortage.by_location[source_id])
        if shortage is not None and source_id is not None
        else Decimal('0')
    )
    lines = (
        await _lines_from_shelf_async(
            db, org_id, rule, lots, layout, source_id, quantity
        )
        if source_id is not None and quantity > 0
        else []
    )
    target = rule.storage_location
    return ReplenishmentProposalDTO(
        reorder_rule_id=rule.id,
        product_template_id=rule.product_template_id,
        product_name=rule.product_name,
        target_location_id=rule.storage_location_id,
        target_location_name=target.name if target is not None else '',
        quantity=sum((line.quantity for line in lines), Decimal('0')),
        unit=rule.uom_symbol,
        lines=lines,
    )


async def _load_rules_by_ids(
    db: AsyncSession, org_id: UUID, rule_ids: list[UUID]
) -> dict[UUID, ReorderRule]:
    """The org's rules among *rule_ids*, keyed by id (others are absent)."""
    rows = await db.scalars(
        select(ReorderRule).where(
            ReorderRule.organization_id == org_id,
            ReorderRule.id.in_(rule_ids),
        )
    )
    return {rule.id: rule for rule in rows.all()}


async def create_draft_pos_from_alerts_async(
    db: AsyncSession,
    org_id: UUID,
    rule_ids: list[UUID],
    user_id: UUID,
) -> tuple[list[PurchaseOrder], list[ReplenishmentDraftSkipped]]:
    """Turn the current alerts of *rule_ids* into draft purchase orders.

    Alerts are re-derived from live stock; a client's figures are not trusted.
    Each supplier gets one DRAFT order per currency of its chosen offers, for
    what reserve and what is on its way do not cover, each line carrying
    ``source_reorder_rule_id`` back to its rule. A rule left out is reported
    with its reason; one with no supplier never makes an empty order.

    Returns ``(created_pos, skipped)``; does NOT commit, the caller does.
    """
    # Held to the commit: a second request then reads these orders as on their
    # way, instead of ordering the same shortage again.
    await acquire_advisory_lock(db, f'replenishment:draft_pos:{org_id}')
    rules_by_id = await _load_rules_by_ids(db, org_id, rule_ids)
    skipped: list[ReplenishmentDraftSkipped] = [
        ReplenishmentDraftSkipped(reorder_rule_id=rule_id, reason='not_found')
        for rule_id in rule_ids
        if rule_id not in rules_by_id
    ]
    # Keep the caller's order so groups and lines are deterministic.
    rules = [rules_by_id[rule_id] for rule_id in rule_ids if rule_id in rules_by_id]

    # Rules outside this batch compete for the same reserve, so every rule of
    # each product is computed; else two batches would count the same shelf and
    # buy nothing for it.
    pool_rules: list[ReorderRule] = []
    for product_id in sorted({rule.product_template_id for rule in rules}, key=str):
        pool_rules.extend(
            await list_for_org_async(db, org_id, product_template_id=product_id)
        )
    alerts = await _compute_alerts_for_rules(db, org_id, pool_rules)
    alert_by_rule = {alert.reorder_rule_id: alert for alert in alerts}

    groups: dict[UUID, list[tuple[ReorderRule, ReplenishmentAlertDTO]]] = {}
    for rule in rules:
        alert = alert_by_rule.get(rule.id)
        if alert is None:
            skipped.append(
                ReplenishmentDraftSkipped(
                    reorder_rule_id=rule.id,
                    product_name=rule.product_name,
                    reason='not_alerting',
                )
            )
            continue
        if alert.make_instead:
            skipped.append(
                ReplenishmentDraftSkipped(
                    reorder_rule_id=rule.id,
                    product_name=rule.product_name,
                    reason='made_here',
                )
            )
            continue
        remainder = alert.remaining_to_buy
        if remainder is not None and remainder <= 0:
            skipped.append(
                ReplenishmentDraftSkipped(
                    reorder_rule_id=rule.id,
                    product_name=rule.product_name,
                    reason=(
                        'already_on_order'
                        if alert.on_its_way_quantity > 0
                        else 'covered_by_reserve'
                    ),
                )
            )
            continue
        # The supplier the alerts view shows: the rule's own, else the price
        # list's.
        partner_id = alert.preferred_partner_id
        if partner_id is None:
            skipped.append(
                ReplenishmentDraftSkipped(
                    reorder_rule_id=rule.id,
                    product_name=rule.product_name,
                    reason='no_supplier',
                )
            )
            continue
        groups.setdefault(partner_id, []).append((rule, alert))

    today = await core_api.organizations.today_async(db, org_id)
    house_currency = await pricelist_service.house_currency_async(db, org_id)
    created: list[PurchaseOrder] = []
    for partner_id, members in groups.items():
        offers = await pricelist_service.list_for_partner_async(
            db, org_id, partner_id, active_on=today
        )
        offers_by_template: dict[UUID, list[PartnerPricelist]] = {}
        for entry in offers:
            offers_by_template.setdefault(entry.product_template_id, []).append(entry)

        # An order carries one currency, so a supplier whose chosen offers are
        # in two gets two orders, the house currency first. Unpriced lines ride
        # on the first.
        by_currency: dict[str | None, list[PurchaseOrderLineCreate]] = {}
        unpriced: list[PurchaseOrderLineCreate] = []
        for rule, alert in members:
            remainder = alert.remaining_to_buy
            quantity = Decimal(
                str(
                    remainder
                    if remainder is not None
                    else alert.suggested_reorder_quantity
                )
            )
            offer = pricelist_service.pick_offer(
                offers_by_template.get(rule.product_template_id, []),
                quantity,
                house_currency,
            )
            unit_price = None
            uom_id = rule.uom_id
            if offer is not None:
                # Kept at four places, as document lines and cost layers are;
                # the totals round to groszy (two places).
                unit_price = offer.unit_price
                uom_id = offer.uom_id or uom_id
            line = PurchaseOrderLineCreate(
                product_template_id=rule.product_template_id,
                name=rule.product_name,
                quantity_ordered=quantity,
                unit_price=unit_price,
                uom_id=uom_id,
                source_reorder_rule_id=rule.id,
            )
            if offer is None:
                unpriced.append(line)
            else:
                by_currency.setdefault(offer.currency, []).append(line)

        orders: list[tuple[str | None, list[PurchaseOrderLineCreate]]] = [
            (currency, by_currency[currency])
            for currency in sorted(by_currency, key=lambda c: (c != house_currency, c))
        ] or [(None, [])]
        orders[0] = (orders[0][0], unpriced + orders[0][1])
        for currency, lines in orders:
            po = await create_purchase_order(
                db,
                org_id,
                PurchaseOrderCreate(
                    partner_id=partner_id, lines=lines, currency=currency
                ),
                user_id,
            )
            created.append(po)

    return created, skipped
