"""Where a receipt line will land, decided before the goods are booked.

The preview and the executor share ``ReceiptLocationPlanner``, so they cannot
diverge. The plan is computed at read time, never stored: rules may change before
execution.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, replace
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import PutawayCandidateDTO
from app.core.db_utils import in_ids
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from ._receiving_area import receiving_area_for_async
from ._shelf_fill import ShelfFill, shelf_fill
from .home_shelf_service import held_back_locations_async
from .models import (
    Document,
    PutawayCapacity,
    PutawayLocationSetting,
    PutawayRule,
    PutawayRuleLocation,
)
from .putaway_criteria import refused_shelves_async

#: Decision sources in the order settled: serial record (one physical thing),
#: the line's own shelf (the worker's answer to a full rack), rule, document,
#: record. ``record`` is a safety net for a document that lost its target after
#: validation; receipts require one.
SOURCE_SERIAL = 'serial'
SOURCE_LINE = 'line'
SOURCE_RULE = 'rule'
SOURCE_DOCUMENT = 'document'
SOURCE_RECORD = 'record'
#: A two-step warehouse's landing: goods go to the receiving area and the
#: decision becomes the shelf the putaway task suggests.
SOURCE_RECEIVING = 'receiving'

#: Only deliveries from outside use the receiving area; goods made or returned
#: in-house are put away in one step.
_RECEIVED_FROM_SUPPLIERS = frozenset({'IN', 'PZ'})


@dataclass(frozen=True)
class ReceiptLocationDecision:
    """Where one line will land, and who decided it.

    ``rule_*`` are filled whenever a rule matched, even if the line lost to the
    serial number or a named record, so the journal can show both shelves.
    """

    location_id: UUID | None
    source: str
    rule_id: UUID | None = None
    rule_target_location_id: UUID | None = None
    rule_target_name: str | None = None
    rule_match_key: str | None = None
    rule_match_name: str | None = None
    #: Why a matched rule could not take the line (target archived, not a real
    #: shelf), so the preview can say so.
    rule_warning: str | None = None
    #: The rule's shelves are all too full: the plan names the first anyway (the
    #: goods have arrived), with numbers showing by how much.
    over_capacity: bool = False
    #: Stock already headed to the shelf (this product, earlier lines included)
    #: and its limit, in the stock unit. None: no limit, which is not overflow.
    capacity_used: Decimal | None = None
    capacity_max: Decimal | None = None
    #: Whole-shelf fill in percent, only when other limited products share it.
    shelf_fill: int | None = None


@dataclass(frozen=True)
class _Match:
    """A rule that matches a line, with the key that made it match."""

    rule: PutawayRule
    match_key: str
    match_name: str | None


# Specificity tiers, lower is more specific: product > category > context tag >
# storage type, then priority ASC, then newest first.
_TIER_PRODUCT = 0
_TIER_CATEGORY = 1
_TIER_CONTEXT_TAG = 2
_TIER_STORAGE_TYPE = 3


def rank_putaway_matches(
    rules: list[PutawayRule],
    *,
    product_template_id: UUID | None,
    category_id: UUID | None,
    context_tag: str | None,
    storage_type_code: str | None,
    match_names: dict[str, str | None],
) -> _Match | None:
    """The best-matching rule, or None. Pure: ranking only, no I/O.

    A rule with several match keys fires on any of them; the most specific one
    that matches sets its tier. ``match_names`` holds display names for product
    and category; tags and type codes name themselves.
    """
    best: tuple[tuple[int, int, int], _Match] | None = None
    for rule in rules:
        if not rule.is_active:
            continue
        if product_template_id is not None and (
            rule.product_template_id == product_template_id
        ):
            tier = _TIER_PRODUCT
            key = 'product_template'
        elif category_id is not None and rule.category_id == category_id:
            tier = _TIER_CATEGORY
            key = 'category'
        elif context_tag is not None and rule.context_tag == context_tag:
            tier = _TIER_CONTEXT_TAG
            key = 'context_tag'
        elif storage_type_code is not None and (
            rule.storage_type_code == storage_type_code
        ):
            tier = _TIER_STORAGE_TYPE
            key = 'storage_type'
        else:
            continue  # rule doesn't match this line

        # Negated ordinal: the newer rule wins a tie.
        created_ord = -rule.created_at.toordinal() if rule.created_at else 0
        order = (tier, rule.priority, created_ord)
        match = _Match(rule=rule, match_key=key, match_name=match_names.get(key))
        if best is None or order < best[0]:
            best = (order, match)
    return best[1] if best else None


class ReceiptPlanTarget:
    """What the planner reads off a document.

    Small so the one-screen receive form, which has no document yet, shares the
    decision with the booking.
    """

    __slots__ = ('type', 'organization_id', 'target_location_id')

    def __init__(self, organization_id: UUID, target_location_id: UUID | None) -> None:
        # The form builds a supplier receipt, and the type decides one-step or
        # receiving area: the preview must answer as the posting will.
        self.type = 'IN'
        self.organization_id = organization_id
        self.target_location_id = target_location_id


class ReceiptLocationPlanner:
    """The putaway decision for one receipt document.

    Build one per document (``for_document``) or destination (``for_target``), so
    rules and names load once, not per line.
    """

    def __init__(self, db: AsyncSession, doc: Document | ReceiptPlanTarget) -> None:
        self._db = db
        self._doc = doc
        self._rules: list[PutawayRule] = []
        self._active_rules: list[PutawayRule] = []
        self._rule_locations: dict[UUID, list[UUID]] = {}
        self._targets: dict[UUID, Any] = {}
        #: Places goods are not kept in (receiving, quarantine, what is inside
        #: them); a rule naming one steps aside.
        self._held_back: dict[UUID, str] = {}
        self._location_names: dict[UUID, str | None] = {}
        self._doc_type_code: str | None | None = None  # None = not loaded yet
        self._categories: dict[UUID, Any] = {}
        self._template_names: dict[UUID, str | None] = {}
        # Per shelf, lazily: limits per product, single-product flag, standing
        # stock, and what this document's earlier lines sent there, so two
        # lines of one delivery count together.
        self._limits_at: dict[UUID, dict[UUID, Decimal]] = {}
        self._single_product: dict[UUID, bool] = {}
        self._stock_at: dict[UUID, dict[UUID, Decimal]] = {}
        self._planned_at: dict[UUID, dict[UUID, Decimal]] = {}
        #: The first landing when the warehouse receives in two steps, else None.
        self.receiving_location_id: UUID | None = None

    @classmethod
    async def for_target(
        cls,
        db: AsyncSession,
        organization_id: UUID,
        target_location_id: UUID | None,
    ) -> ReceiptLocationPlanner:
        """The planner for a receipt that is still a form (no document yet)."""
        return await cls.for_document(
            db, ReceiptPlanTarget(organization_id, target_location_id)
        )

    @classmethod
    async def for_document(
        cls,
        db: AsyncSession,
        doc: Document | ReceiptPlanTarget,
        *,
        user_id: UUID | None = None,
        like: ReceiptLocationPlanner | None = None,
    ) -> ReceiptLocationPlanner:
        """The planner for ``doc``; pass ``user_id`` when the receipt is posted.

        Posting may create the receiving area (``receiving_area_for_async``); a
        preview only reads it. ``like``, a planner of the same organization in
        the same read, lends its rules and shelves; what this document's lines
        send where starts empty.
        """
        planner = cls(db, doc)
        if doc.type in _RECEIVED_FROM_SUPPLIERS:
            planner.receiving_location_id = await receiving_area_for_async(
                db, doc.organization_id, doc.target_location_id, user_id=user_id
            )
        if like is not None and like._doc.organization_id == doc.organization_id:
            planner._rules = like._rules
            planner._rule_locations = like._rule_locations
            planner._targets = like._targets
            planner._held_back = like._held_back
            planner._location_names = like._location_names
            await planner._load_targets([doc.target_location_id])
            planner._active_rules = like._active_rules
            return planner
        planner._rules = list(
            (
                await db.execute(
                    select(PutawayRule).where(
                        PutawayRule.organization_id == doc.organization_id,
                        PutawayRule.is_active.is_(True),
                    )
                )
            )
            .scalars()
            .all()
        )
        # Each rule's shelves in walking order, then their names and state.
        rows = list(
            (
                await db.execute(
                    select(PutawayRuleLocation)
                    .join(
                        PutawayRule,
                        PutawayRule.id == PutawayRuleLocation.rule_id,
                    )
                    .where(PutawayRule.organization_id == doc.organization_id)
                    .order_by(
                        PutawayRuleLocation.rule_id,
                        PutawayRuleLocation.position,
                    )
                )
            )
            .scalars()
            .all()
        )
        planner._held_back = await held_back_locations_async(db, doc.organization_id)
        for row in rows:
            planner._rule_locations.setdefault(row.rule_id, []).append(row.location_id)
        await planner._load_targets(
            [*(row.location_id for row in rows), doc.target_location_id]
        )
        # A rule with no location able to take goods is out; the decision says
        # why it stepped aside.
        planner._active_rules = [
            rule
            for rule in planner._rules
            if any(
                planner._target_takes_goods(loc)
                for loc in planner._rule_locations.get(rule.id, [])
            )
        ]
        return planner

    def _target_takes_goods(self, location_id: UUID | None) -> bool:
        if location_id is None:
            return False
        target = self._targets.get(location_id)
        if target is None:
            return False
        if (target.settings or {}).get('archived') is True:
            return False
        return target.usage == 'internal' and location_id not in self._held_back

    def _target_warning(self, location_id: UUID | None) -> str | None:
        """Why this shelf cannot take goods, for the reader of the plan."""
        if location_id is None:
            return None
        target = self._targets.get(location_id)
        if target is None:
            return 'archived'
        if (target.settings or {}).get('archived') is True:
            return 'archived'
        if target.usage != 'internal':
            return 'not_internal'
        return self._held_back.get(location_id)

    async def _load_targets(self, location_ids: Iterable[UUID | None]) -> None:
        missing = {loc for loc in location_ids if loc is not None} - (
            self._targets.keys()
        )
        if not missing:
            return
        found = await core_api.locations.get_many_async(
            self._db, self._doc.organization_id, missing
        )
        for location_id in missing:
            location = found.get(location_id)
            self._targets[location_id] = location
            self._location_names[location_id] = location.name if location else None

    async def read_ahead(self, lines: Iterable[tuple[Any, UUID | None]]) -> None:
        """Load at once what ``decide`` needs for many (record, card) lines.

        Only for a plan that posts nothing between lines: shelf stock is read
        once, and a posting would change it.
        """
        asked = list(lines)
        await self._load_template_names({card for _, card in asked if card is not None})
        await self._load_categories(
            {
                named.category_id
                for named, _ in asked
                if named is not None and named.category_id is not None
            }
        )
        shelves: set[UUID] = set()
        for named, card in asked:
            match = await self._best_match(
                named=named, stock_template_id=card, rules=self._active_rules
            )
            if match is not None:
                shelves.update(
                    loc
                    for loc in self._rule_locations.get(match.rule.id, [])
                    if self._target_takes_goods(loc)
                )
        await self._load_shelves(shelves)

    async def decide(
        self,
        *,
        named: Any,
        stock_template_id: UUID | None,
        line_target_id: UUID | None = None,
        quantity_stock: Decimal | None = None,
    ) -> ReceiptLocationDecision:
        """Settle one line: serial record, line target, rule, document, record.

        A serial record is one physical thing and is never split; a shelf named
        on the line outranks a rule. The rule is matched anyway, so any outcome
        can say which rule it set aside. ``quantity_stock`` (stock unit) is
        remembered against the chosen shelf for the document's next lines.
        """
        match = await self._best_match(
            named=named,
            stock_template_id=stock_template_id,
            rules=self._active_rules,
        )
        # No usable rule: a matching one whose target cannot take goods still
        # passes its warning along.
        skipped = None
        if match is None:
            skipped = await self._best_match(
                named=named,
                stock_template_id=stock_template_id,
                rules=self._rules,
            )

        serial = named is not None and bool(named.serial_number)
        by_rule = None
        warning = None
        if match is not None and not serial and line_target_id is None:
            by_rule = await self._decide_by_rule(
                match,
                stock_template_id,
                named.category_id if named is not None else None,
                quantity_stock,
            )
            if by_rule is None:
                # A module's criterion refused every shelf: the rule steps aside.
                match, skipped, warning = None, match, 'refused'

        if serial:
            decision = self._decision(match, named.location_id, SOURCE_SERIAL, skipped)
        elif line_target_id is not None:
            decision = self._decision(match, line_target_id, SOURCE_LINE, skipped)
        elif by_rule is not None:
            decision = by_rule
        elif self._doc.target_location_id is not None:
            decision = self._decision(
                match,
                self._doc.target_location_id,
                SOURCE_DOCUMENT,
                skipped,
                warning=warning,
            )
        else:
            decision = self._decision(
                match,
                named.location_id if named is not None else None,
                SOURCE_RECORD,
                skipped,
                warning=warning,
            )

        if (
            decision.location_id is not None
            and quantity_stock is not None
            and stock_template_id is not None
        ):
            planned = self._planned_at.setdefault(decision.location_id, {})
            planned[stock_template_id] = (
                planned.get(stock_template_id, Decimal('0')) + quantity_stock
            )
        return decision

    async def _decide_by_rule(
        self,
        match: _Match,
        stock_template_id: UUID | None,
        category_id: UUID | None,
        quantity_stock: Decimal | None,
    ) -> ReceiptLocationDecision | None:
        """Settle on the first shelf of the rule's list that the goods fit.

        Shelves a module's criterion refuses (``putaway_criteria``) are removed
        first and are never the fallback; ``None`` when all are refused.

        A shelf fits while its products' shares, this line included, stay within
        100% (``_shelf_fill``); a product with no limit takes no share. A
        single-product shelf holding another product never fits. A line is not
        split. Nothing fits: the first shelf takes the plan, marked over
        capacity, since the goods have already arrived.
        """
        locations = [
            loc
            for loc in self._rule_locations.get(match.rule.id, [])
            if self._target_takes_goods(loc)
        ]
        refused = await refused_shelves_async(
            self._db,
            self._doc.organization_id,
            PutawayCandidateDTO(
                product_template_id=stock_template_id,
                category_id=category_id,
                quantity=quantity_stock,
                location_ids=locations,
            ),
        )
        if refused:
            locations = [loc for loc in locations if loc not in refused]
            if not locations:
                return None
        for location_id in locations:
            if await self._fits(location_id, stock_template_id, quantity_stock):
                return await self._rule_decision(
                    match,
                    location_id,
                    stock_template_id,
                    quantity_stock,
                    over_capacity=False,
                )
        fallback = locations[0] if locations else None
        return await self._rule_decision(
            match, fallback, stock_template_id, quantity_stock, over_capacity=True
        )

    async def _rule_decision(
        self,
        match: _Match,
        location_id: UUID | None,
        stock_template_id: UUID | None,
        quantity_stock: Decimal | None,
        *,
        over_capacity: bool,
    ) -> ReceiptLocationDecision:
        """The rule's decision with the shelf's numbers: this product's pair and,
        when others share it, the whole fill including this line."""
        if location_id is None:
            return self._decision(match, None, SOURCE_RULE, over_capacity=over_capacity)
        quantities = await self._quantities_at(location_id)
        used = (
            quantities.get(stock_template_id, Decimal('0'))
            if stock_template_id is not None
            else Decimal('0')
        )
        limits = await self._limits_of(location_id)
        if stock_template_id is not None and quantity_stock:
            quantities[stock_template_id] = used + quantity_stock
        fill = shelf_fill(quantities, limits)
        shared = any(
            share.share is not None
            and share.quantity > 0
            and share.product_template_id != stock_template_id
            for share in fill.shares
        )
        return self._decision(
            match,
            location_id,
            SOURCE_RULE,
            over_capacity=over_capacity,
            capacity_used=used,
            capacity_max=limits.get(stock_template_id) if stock_template_id else None,
            shelf_fill=fill.percent if shared else None,
        )

    async def _load_shelves(self, location_ids: Iterable[UUID]) -> None:
        """The limits, the single-product promise and the stock of these shelves."""
        missing = set(location_ids) - self._stock_at.keys()
        if not missing:
            return
        org_id = self._doc.organization_id
        limits: dict[UUID, dict[UUID, Decimal]] = {}
        for location_id, pid, cap in (
            await self._db.execute(
                select(
                    PutawayCapacity.location_id,
                    PutawayCapacity.product_template_id,
                    PutawayCapacity.max_quantity,
                ).where(
                    PutawayCapacity.organization_id == org_id,
                    in_ids(PutawayCapacity.location_id, missing),
                )
            )
        ).all():
            if cap:
                limits.setdefault(location_id, {})[pid] = cap
        single = set(
            (
                await self._db.scalars(
                    select(PutawayLocationSetting.location_id).where(
                        PutawayLocationSetting.organization_id == org_id,
                        in_ids(PutawayLocationSetting.location_id, missing),
                        PutawayLocationSetting.single_product.is_(True),
                    )
                )
            ).all()
        )
        stock = await core_api.stock.quantities_by_shelf_async(
            self._db, org_id, storage_location_ids=list(missing)
        )
        for location_id in missing:
            self._limits_at[location_id] = limits.get(location_id, {})
            self._single_product[location_id] = location_id in single
            self._stock_at[location_id] = stock.get(location_id, {})

    async def _limits_of(self, location_id: UUID) -> dict[UUID, Decimal]:
        """The shelf's limit per product; a product missing has no limit."""
        await self._load_shelves([location_id])
        return self._limits_at[location_id]

    async def _takes_single_product(self, location_id: UUID) -> bool:
        await self._load_shelves([location_id])
        return self._single_product[location_id]

    async def _standing_stock(self, location_id: UUID) -> dict[UUID, Decimal]:
        """Each product's quantity on the shelf, in its stock unit."""
        await self._load_shelves([location_id])
        return self._stock_at[location_id]

    async def _quantities_at(self, location_id: UUID) -> dict[UUID, Decimal]:
        """What stands on the shelf plus what this document already sent."""
        quantities = dict(await self._standing_stock(location_id))
        for pid, qty in self._planned_at.get(location_id, {}).items():
            quantities[pid] = quantities.get(pid, Decimal('0')) + qty
        return quantities

    async def _fill_at(self, location_id: UUID) -> ShelfFill:
        return shelf_fill(
            await self._quantities_at(location_id),
            await self._limits_of(location_id),
        )

    async def _fits(
        self,
        location_id: UUID,
        stock_template_id: UUID | None,
        quantity_stock: Decimal | None,
    ) -> bool:
        """Whether the line's quantity fits on this shelf.

        A single-product shelf holding another product is full, limit or not.
        """
        if await self._takes_single_product(location_id) and (
            stock_template_id is not None
            and any(
                pid != stock_template_id
                for pid, qty in (await self._standing_stock(location_id)).items()
                if qty > 0
            )
        ):
            return False
        fill = await self._fill_at(location_id)
        return fill.fits(stock_template_id, quantity_stock or Decimal('0'))

    def _decision(
        self,
        match: _Match | None,
        location_id: UUID | None,
        source: str,
        skipped: _Match | None = None,
        *,
        warning: str | None = None,
        over_capacity: bool = False,
        capacity_used: Decimal | None = None,
        capacity_max: Decimal | None = None,
        shelf_fill: int | None = None,
    ) -> ReceiptLocationDecision:
        """A decision carrying the rule it set aside, if one matched.

        A rule skipped for an unusable target is reported with the reason.
        ``warning`` names a reason the shelves' state does not show (``refused``:
        a module's criterion turned every one down).
        """
        rule_source = match or skipped
        # The head of the rule's list is what a reader compares against.
        rule_targets = (
            self._rule_locations.get(rule_source.rule.id, []) if rule_source else []
        )
        rule_head = rule_targets[0] if rule_targets else None
        return ReceiptLocationDecision(
            location_id=location_id,
            source=source,
            rule_id=rule_source.rule.id if rule_source else None,
            rule_target_location_id=rule_head,
            rule_target_name=self._location_name(rule_head),
            rule_match_key=rule_source.match_key if rule_source else None,
            rule_match_name=rule_source.match_name if rule_source else None,
            rule_warning=warning
            or (self._first_location_warning(skipped.rule) if skipped else None),
            over_capacity=over_capacity,
            capacity_used=capacity_used,
            capacity_max=capacity_max,
            shelf_fill=shelf_fill,
        )

    def _first_location_warning(self, rule: PutawayRule) -> str | None:
        """Why a rule could not take the line: the state of its first shelf."""
        locations = self._rule_locations.get(rule.id, [])
        return self._target_warning(locations[0] if locations else None)

    async def _best_match(
        self,
        *,
        named: Any,
        stock_template_id: UUID | None,
        rules: list[PutawayRule] | None = None,
    ) -> _Match | None:
        """The best matching rule for this line, with match names resolved.

        As in the executor, the context tag comes from the record's category and
        the storage type from the document's target: a ``FREEZER`` rule fires
        when the default destination is a freezer, not when goods stand in one.
        """
        category_id = named.category_id if named is not None else None
        context_tag: str | None = None
        match_names: dict[str, str | None] = {}
        if category_id is not None:
            category = await self._category(category_id)
            if category is not None:
                context_tag = category.context_tag
                match_names['category'] = category.name
        if stock_template_id is not None:
            match_names['product_template'] = await self._template_name(
                stock_template_id
            )

        return rank_putaway_matches(
            rules if rules is not None else self._rules,
            product_template_id=stock_template_id,
            category_id=category_id,
            context_tag=context_tag,
            storage_type_code=await self._doc_target_type_code(),
            match_names=match_names,
        )

    async def _category(self, category_id: UUID) -> Any:
        if category_id not in self._categories:
            self._categories[category_id] = await core_api.categories.get_by_id_async(
                self._db, self._doc.organization_id, category_id
            )
        return self._categories[category_id]

    async def _load_categories(self, category_ids: set[UUID]) -> None:
        if not category_ids:
            return
        # An inactive category still names its goods, as the read of one does.
        known = {
            category.id: category
            for category in await core_api.categories.list_with_filters_async(
                self._db, self._doc.organization_id, include_inactive=True
            )
        }
        for category_id in category_ids:
            self._categories[category_id] = known.get(category_id)

    async def _load_template_names(self, template_ids: set[UUID]) -> None:
        named = await core_api.product_templates.names_and_units_async(
            self._db, self._doc.organization_id, template_ids
        )
        for template_id in template_ids:
            self._template_names[template_id] = named.get(template_id, (None,))[0]

    async def _template_name(self, template_id: UUID) -> str | None:
        if template_id not in self._template_names:
            template = await core_api.product_templates.get_async(
                self._db, self._doc.organization_id, template_id
            )
            self._template_names[template_id] = template.name if template else None
        return self._template_names[template_id]

    async def _doc_target_type_code(self) -> str | None:
        if self._doc_type_code is None:
            code: str | None = None
            if self._doc.target_location_id is not None:
                location = await core_api.locations.get_with_type_async(
                    self._db, self._doc.organization_id, self._doc.target_location_id
                )
                if location is not None and location.location_type is not None:
                    code = location.location_type.type_code
            self._doc_type_code = code
        return self._doc_type_code

    async def location_name(self, location_id: UUID | None) -> str | None:
        """The shelf's name, or None."""
        if location_id is None:
            return None
        if location_id not in self._location_names:
            location = await core_api.locations.get_async(
                self._db, self._doc.organization_id, location_id
            )
            self._location_names[location_id] = location.name if location else None
        return self._location_names[location_id]

    def landing(self, decision: ReceiptLocationDecision) -> UUID | None:
        """Where the goods are booked: the decision, or the receiving area.

        A serial number stays where it stands.
        """
        if self.receiving_location_id is None or decision.source == SOURCE_SERIAL:
            return decision.location_id
        return self.receiving_location_id

    def booked(self, decision: ReceiptLocationDecision) -> ReceiptLocationDecision:
        """The decision as booked: in a two-step warehouse, the receiving area.

        Both the saved document and the form preview answer with it.
        """
        landing = self.landing(decision)
        if landing == decision.location_id:
            return decision
        return replace(decision, location_id=landing, source=SOURCE_RECEIVING)

    def _location_name(self, location_id: UUID | None) -> str | None:
        """The already loaded name."""
        return self._location_names.get(location_id) if location_id else None


async def receipt_line_card_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    product_template_id: UUID | None,
    named: Any,
    barcode: str | None = None,
) -> UUID | None:
    """The card the planner is asked about for one receipt line.

    Must match the executor's choice (the line's card, its record's, the one a
    card-less record adopts, the one a bare barcode names), or a rule answers in
    the booking and not in the preview, draft read or waiting-for-space count.
    Mints nothing: a new card has no rules.
    """
    if product_template_id is not None:
        return product_template_id
    if named is not None:
        if named.template_id is not None:
            return UUID(str(named.template_id))
        adopted = await core_api.product_templates.lookup_by_identity_async(
            db, org_id, name=named.name, brand=named.brand, barcode=named.barcode
        )
        return adopted.id if adopted is not None else None
    if barcode:
        known = await core_api.product_templates.lookup_by_barcode_async(
            db, org_id, barcode
        )
        return known.id if known is not None else None
    return None


def _attach_to_line(line: Any, fields: dict[str, Any]) -> None:
    """Set read-time attributes on the ORM line, never written back."""
    for field, value in fields.items():
        setattr(line, field, value)


async def attach_receipt_plans(db: AsyncSession, doc: Document) -> None:
    """Put the planned shelf on every not-yet-executed receipt line.

    Transient: set on the ORM objects for this read, never written back.
    """
    from . import document_types as dt

    if not dt.is_receipt(doc.type):
        return
    planner = await ReceiptLocationPlanner.for_document(db, doc)
    for line in doc.lines:
        if line.executed_location_id is not None:
            continue
        # ``line.item`` is selectin-loaded: the record the executor would fetch.
        named = line.item
        stock_template_id = await receipt_line_card_async(
            db,
            doc.organization_id,
            product_template_id=line.product_template_id,
            named=named,
            barcode=line.barcode,
        )
        # Capacity is in the stock unit, so convert as the executor does. The
        # plan counts the expected quantity; done is zero before execution.
        try:
            quantity_stock = await core_api.uoms.to_stock_uom_async(
                db,
                doc.organization_id,
                stock_template_id,
                line.expected_quantity,
                line.uom_id,
            )
        except ServiceRejectionError as refusal:
            # An unconvertible unit is the line's to correct: it carries the
            # sentence and has no plan, and the document still reads.
            if refusal.key != 'uom_conversion_unavailable':
                raise
            _attach_to_line(line, {'unit_conversion_error': str(refusal)})
            continue
        decision = planner.booked(
            await planner.decide(
                named=named,
                stock_template_id=stock_template_id,
                line_target_id=line.target_location_id,
                quantity_stock=quantity_stock,
            )
        )
        # Transient attributes on the ORM object, declared by the schema only.
        plan = {
            'planned_location_id': decision.location_id,
            'planned_location_name': await planner.location_name(decision.location_id),
            'planned_source': decision.source,
            'planned_rule_id': decision.rule_id,
            'planned_rule_match_key': decision.rule_match_key,
            'planned_rule_match_name': decision.rule_match_name,
            'planned_rule_warning': decision.rule_warning,
            'planned_over_capacity': decision.over_capacity or None,
            'planned_capacity_used': decision.capacity_used,
            'planned_capacity_max': decision.capacity_max,
            'planned_shelf_fill': decision.shelf_fill,
        }
        _attach_to_line(line, plan)


async def most_stocked_shelf_async(
    db: AsyncSession,
    organization_id: UUID,
    shelves: list[UUID],
    template_id: UUID,
) -> UUID | None:
    """The shelf among *shelves* holding most of the product, if any does.

    Shared by the phone's receiving card and put-away tasks so they agree.
    """
    found = await most_stocked_shelves_async(
        db, organization_id, shelves, [template_id]
    )
    return found.get(template_id)


async def most_stocked_shelves_async(
    db: AsyncSession,
    organization_id: UUID,
    shelves: list[UUID],
    template_ids: list[UUID],
) -> dict[UUID, UUID]:
    """``most_stocked_shelf_async`` for many products in one read.

    A product none of the shelves holds is left out.
    """
    # No ids means no filter to the read, not no products.
    if not template_ids:
        return {}
    quants = await core_api.stock.list_quants_async(
        db,
        organization_id,
        product_template_ids=template_ids,
        storage_location_ids=shelves,
    )
    held: dict[UUID, dict[UUID, Decimal]] = {}
    for quant in quants:
        on_shelves = held.setdefault(quant.product_template_id, {})
        on_shelves[quant.location_id] = on_shelves.get(
            quant.location_id, Decimal('0')
        ) + (quant.quantity or Decimal('0'))
    found: dict[UUID, UUID] = {}
    for template_id, on_shelves in held.items():
        stocked = [(qty, loc) for loc, qty in on_shelves.items() if qty > 0]
        if stocked:
            found[template_id] = max(stocked, key=lambda pair: pair[0])[1]
    return found


async def floor_shelf_offer_async(
    db: AsyncSession,
    organization_id: UUID,
    zone_id: UUID,
    template_id: UUID | None,
) -> tuple[UUID, str] | None:
    """The shelf the phone's card offers when the plan is a whole zone.

    Below the zone: the shelf with most of the product (``stock``), else where
    the last completed receipt put goods (``zone``). ``None`` when the zone has
    no shelves below it, or nothing to offer. The executor never reads it; the
    card books it as the line's shelf.
    """
    from . import document_types as dt
    from .models import Document, DocumentLine, DocumentStatus

    shelves = await core_api.locations.descendant_ids_async(
        db, organization_id, zone_id
    )
    if not shelves:
        return None
    if template_id is not None:
        stocked = await most_stocked_shelf_async(
            db, organization_id, shelves, template_id
        )
        if stocked is not None:
            return stocked, 'stock'
    last = await db.scalar(
        select(DocumentLine.executed_location_id)
        .join(Document, Document.id == DocumentLine.document_id)
        .where(
            Document.organization_id == organization_id,
            Document.type.in_(sorted(dt._RECEIPT)),
            Document.status == DocumentStatus.COMPLETED.value,
            DocumentLine.executed_location_id.in_(shelves),
        )
        .order_by(Document.completed_at.desc().nulls_last())
        .limit(1)
    )
    return (last, 'zone') if last is not None else None
