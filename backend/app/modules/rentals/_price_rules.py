"""The price list: one rule per model or category."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, CategoryDTO
from app.core.db_utils import acquire_advisory_lock
from app.core.module_sdk import ServiceRejectionError
from app.core.public_api import core_api

from ._charges import currency_of
from ._journal import moved_sides
from ._pricing import RULE_FIELDS
from .models import RentalPriceRule
from .schemas_charges import PriceListSchema, PriceRuleIn, PriceRuleSchema


async def _categories(db: AsyncSession, org_id: UUID) -> dict[UUID, CategoryDTO]:
    return {
        category.id: category
        for category in await core_api.categories.list_async(db, org_id)
    }


def _schema(
    rule: RentalPriceRule, categories: dict[UUID, CategoryDTO]
) -> PriceRuleSchema:
    category = categories.get(rule.category_id) if rule.category_id else None
    return PriceRuleSchema(
        id=rule.id,
        model=rule.model,
        category_id=rule.category_id,
        category_code=category.code if category is not None else None,
        category_name=category.name if category is not None else None,
        **{name: getattr(rule, name) for name in RULE_FIELDS},
    )


def _shape(rule: RentalPriceRule) -> dict[str, object]:
    return {
        name: None if (value := getattr(rule, name)) is None else f'{value:.2f}'
        for name in RULE_FIELDS
    }


async def _journal(
    db: AsyncSession,
    rule: RentalPriceRule,
    action: AuditAction,
    user_id: UUID,
    fields: dict[str, object],
    categories: dict[UUID, CategoryDTO],
) -> None:
    category = categories.get(rule.category_id) if rule.category_id else None
    await core_api.audit_log.log_action_async(
        db,
        organization_id=rule.organization_id,
        user_id=user_id,
        action=action,
        target_type=AuditTargetType.RENTAL_PRICE_RULE,
        target_id=rule.id,
        snapshot={
            'name': rule.model or (category.name if category else None),
            **fields,
        },
    )


async def list_price_rules(db: AsyncSession, org_id: UUID) -> PriceListSchema:
    rules = (
        await db.scalars(
            select(RentalPriceRule).where(RentalPriceRule.organization_id == org_id)
        )
    ).all()
    categories = await _categories(db, org_id)
    schemas = [_schema(rule, categories) for rule in rules]
    schemas.sort(key=lambda rule: (rule.model or rule.category_name or '').casefold())
    return PriceListSchema(currency=await currency_of(db, org_id), rules=schemas)


async def set_price_rule(
    db: AsyncSession, org_id: UUID, data: PriceRuleIn, user_id: UUID
) -> PriceRuleSchema:
    """Add the rule, or replace the one the model or category already has."""
    categories = await _categories(db, org_id)
    if data.category_id is not None and data.category_id not in categories:
        raise ServiceRejectionError('category_not_found')
    await acquire_advisory_lock(db, f'rentals:price:{org_id}')
    target = (
        RentalPriceRule.model == data.model
        if data.model is not None
        else RentalPriceRule.category_id == data.category_id
    )
    rule = (
        await db.scalars(
            select(RentalPriceRule).where(
                RentalPriceRule.organization_id == org_id, target
            )
        )
    ).first()
    created = rule is None
    if rule is None:
        rule = RentalPriceRule(
            organization_id=org_id, model=data.model, category_id=data.category_id
        )
    before = _shape(rule)
    for name in RULE_FIELDS:
        setattr(rule, name, getattr(data, name))
    if created:
        db.add(rule)
    await db.flush()
    fields = _shape(rule) if created else moved_sides(before, _shape(rule))
    if fields is not None:
        action = AuditAction.CREATE if created else AuditAction.UPDATE
        await _journal(db, rule, action, user_id, fields, categories)
    return _schema(rule, categories)


async def delete_price_rule(
    db: AsyncSession, org_id: UUID, rule_id: UUID, user_id: UUID
) -> None:
    rule = (
        await db.scalars(
            select(RentalPriceRule).where(
                RentalPriceRule.id == rule_id,
                RentalPriceRule.organization_id == org_id,
            )
        )
    ).first()
    if rule is None:
        raise ServiceRejectionError('rental_price_rule_not_found')
    categories = await _categories(db, org_id)
    await db.delete(rule)
    await db.flush()
    await _journal(db, rule, AuditAction.HARD_DELETE, user_id, _shape(rule), categories)
