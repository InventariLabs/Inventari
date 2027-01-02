"""A product's home shelf, learned from where the goods were put away.

Putting goods elsewhere than suggested offers to make that shelf the home. It is
written as an ordinary product-scoped putaway rule, so there is no second
suggestion source: a module suggests a shelf the same way, by a rule.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import ColumnElement, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import ProductMerge
from app.core.public_api import core_api

from ._receiving_area import list_receiving_modes_async
from .document_profile_service import get_profile
from .models import PutawayHomeSilenced, PutawayRule, PutawayRuleLocation
from .putaway_schemas import HomeShelfOffer

#: Why a shelf cannot be a home, as the offer and the refusal name it.
REFUSED_RECEIVING = 'receiving'
REFUSED_QUARANTINE = 'quarantine'
REFUSED_NOT_STOCK = 'not_stock'

#: Written out in full so the refusal catalogue can read them.
_REFUSAL_KEYS = {
    REFUSED_RECEIVING: 'home_shelf_receiving',
    REFUSED_QUARANTINE: 'home_shelf_quarantine',
    REFUSED_NOT_STOCK: 'home_shelf_not_stock',
}

#: A learned home wins its tier over every other rule naming the product.
_HOME_PRIORITY = 0


async def _under_async(db: AsyncSession, org_id: UUID, root_id: UUID) -> set[UUID]:
    """The location and everything inside it."""
    return {
        root_id,
        *await core_api.locations.descendant_ids_async(db, org_id, root_id),
    }


async def held_back_locations_async(db: AsyncSession, org_id: UUID) -> dict[UUID, str]:
    """The receiving areas and the quarantine location, everything inside them
    included, each with why. A place that is both is quarantine: its goods may not
    be used. One read serves any number of locations.
    """
    held: dict[UUID, str] = {}
    profile = await get_profile(db, org_id)
    if profile is not None and profile.quarantine_location_id is not None:
        for location_id in await _under_async(
            db, org_id, profile.quarantine_location_id
        ):
            held[location_id] = REFUSED_QUARANTINE
    for row in await list_receiving_modes_async(db, org_id):
        if row.receiving_location_id is not None:
            for location_id in await _under_async(
                db, org_id, row.receiving_location_id
            ):
                held.setdefault(location_id, REFUSED_RECEIVING)
    return held


async def home_refusal_async(
    db: AsyncSession, org_id: UUID, location_id: UUID
) -> str | None:
    """Why ``location_id`` cannot be a home shelf, or ``None`` when it can.

    Goods wait in a receiving area and are held back in quarantine; a virtual,
    archived or unknown location takes none. A putaway rule's target is asked the
    same question.
    """
    location = await core_api.locations.get_async(db, org_id, location_id)
    if (
        location is None
        or location.usage != 'internal'
        or (location.settings or {}).get('archived') is True
    ):
        return REFUSED_NOT_STOCK
    return (await held_back_locations_async(db, org_id)).get(location_id)


def _names_only_the_product(template_id: UUID) -> tuple[ColumnElement[bool], ...]:
    return (
        PutawayRule.product_template_id == template_id,
        PutawayRule.category_id.is_(None),
        PutawayRule.context_tag.is_(None),
        PutawayRule.storage_type_code.is_(None),
    )


async def _product_rule_async(
    db: AsyncSession, org_id: UUID, template_id: UUID, *, for_update: bool = False
) -> PutawayRule | None:
    """The product's own rule: one that names the product and nothing else."""
    query = (
        select(PutawayRule)
        .where(
            PutawayRule.organization_id == org_id,
            *_names_only_the_product(template_id),
            PutawayRule.is_active.is_(True),
        )
        .order_by(PutawayRule.priority, PutawayRule.created_at.desc())
        .limit(1)
    )
    if for_update:
        query = query.with_for_update()
    return (await db.execute(query)).scalar_one_or_none()


async def keep_one_home_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Switch off the merged product's own rule where the kept one has a rule.

    Of two such rules of one product the newer would win, whichever product it
    came from.
    """
    if await _product_rule_async(db, merge.organization_id, merge.kept_id) is None:
        return
    await db.execute(
        update(PutawayRule)
        .where(
            PutawayRule.organization_id == merge.organization_id,
            *_names_only_the_product(merge.merged_id),
        )
        .values(is_active=False)
    )


async def is_silenced_async(db: AsyncSession, org_id: UUID, template_id: UUID) -> bool:
    """True when the product's put-away is not asked about a home shelf."""
    return (
        await db.scalar(
            select(PutawayHomeSilenced.id).where(
                PutawayHomeSilenced.organization_id == org_id,
                PutawayHomeSilenced.product_template_id == template_id,
            )
        )
    ) is not None


async def home_shelf_offer_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    template_id: UUID,
    chosen_id: UUID,
    suggested_by_rule: UUID | None,
    forced: bool,
) -> HomeShelfOffer | None:
    """What the put-away says about the shelf the goods went on, if anything.

    Nothing when the worker followed the rule's suggestion, was forced off it
    (full or unusable) or the shelf already heads the product's own rule. Else it
    offers to ``set`` or ``change`` the product's home, or says why the shelf is
    ``refused``.

    ``suggested_by_rule`` is a rule's suggestion only: a shelf offered for lack
    of a rule is no decision to follow, so it does not silence the question.
    """
    if forced or suggested_by_rule == chosen_id:
        return None
    rule = await _product_rule_async(db, org_id, template_id)
    homes = [row.location_id for row in rule.locations] if rule else []
    if homes[:1] == [chosen_id]:
        return None
    template = await core_api.product_templates.get_async(db, org_id, template_id)
    location = await core_api.locations.get_async(db, org_id, chosen_id)
    reason = await home_refusal_async(db, org_id, chosen_id)
    usual = await core_api.locations.get_async(db, org_id, homes[0]) if homes else None
    return HomeShelfOffer(
        kind='refused' if reason else ('change' if homes else 'set'),
        reason=reason,
        product_template_id=template_id,
        product_name=template.name if template else None,
        location_id=chosen_id,
        location_name=location.name if location else None,
        usual_location_id=usual.id if usual else None,
        usual_location_name=usual.name if usual else None,
    )


async def _journal_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    template_id: UUID,
    snapshot: dict[str, str | None],
) -> None:
    """Journal a home-shelf act, with the product as its target."""
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.PRODUCT_TEMPLATE,
        target_id=template_id,
        snapshot=snapshot,
    )


async def set_home_shelf_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    template_id: UUID,
    location_id: UUID,
) -> PutawayRule:
    """Make ``location_id`` the product's home: the head of its own rule.

    The shelves an existing rule had follow, so a full home still overflows to
    them.
    """
    if await core_api.product_templates.get_async(db, org_id, template_id) is None:
        raise ServiceRejectionError('product_template_not_found')
    shelf = await core_api.locations.get_async(db, org_id, location_id)
    if shelf is None:
        raise ServiceRejectionError('storage_not_found')
    reason = await home_refusal_async(db, org_id, location_id)
    if reason is not None:
        raise ServiceRejectionError(_REFUSAL_KEYS[reason])
    rule = await _product_rule_async(db, org_id, template_id, for_update=True)
    if rule is None:
        rule = PutawayRule(
            organization_id=org_id,
            product_template_id=template_id,
            priority=_HOME_PRIORITY,
            is_active=True,
        )
        rule.locations = []
        db.add(rule)
    kept = [row.location_id for row in rule.locations if row.location_id != location_id]
    # keep: the unit of work inserts before it deletes, and the new list keeps
    # shelves of the old one — they would collide on the (rule, location) key
    rule.locations.clear()
    await db.flush()
    rule.locations.extend(
        PutawayRuleLocation(organization_id=org_id, location_id=shelf, position=place)
        for place, shelf in enumerate([location_id, *kept])
    )
    await db.flush()
    await _journal_async(db, org_id, user_id, template_id, {'home_shelf': shelf.name})
    return rule


async def silence_async(
    db: AsyncSession, org_id: UUID, user_id: UUID, template_id: UUID
) -> None:
    """Stop asking about this product's home shelf; asking twice changes nothing."""
    if await core_api.product_templates.get_async(db, org_id, template_id) is None:
        raise ServiceRejectionError('product_template_not_found')
    if not await is_silenced_async(db, org_id, template_id):
        db.add(
            PutawayHomeSilenced(organization_id=org_id, product_template_id=template_id)
        )
        await db.flush()
        await _journal_async(
            db, org_id, user_id, template_id, {'home_shelf_question': 'silenced'}
        )


async def unsilence_async(
    db: AsyncSession, org_id: UUID, user_id: UUID, template_id: UUID
) -> None:
    """Ask about this product's home shelf again."""
    row = await db.scalar(
        select(PutawayHomeSilenced)
        .where(
            PutawayHomeSilenced.organization_id == org_id,
            PutawayHomeSilenced.product_template_id == template_id,
        )
        .with_for_update()
    )
    if row is not None:
        await db.delete(row)
        await db.flush()
        await _journal_async(
            db, org_id, user_id, template_id, {'home_shelf_question': 'asked'}
        )


async def list_silenced_async(
    db: AsyncSession, org_id: UUID
) -> list[tuple[UUID, str | None]]:
    """The products not asked about, by name."""
    rows = (
        (
            await db.execute(
                select(PutawayHomeSilenced)
                .where(PutawayHomeSilenced.organization_id == org_id)
                .order_by(PutawayHomeSilenced.created_at)
            )
        )
        .scalars()
        .all()
    )
    named: list[tuple[UUID, str | None]] = []
    for row in rows:
        template = await core_api.product_templates.get_async(
            db, org_id, row.product_template_id
        )
        named.append((row.product_template_id, template.name if template else None))
    return named
