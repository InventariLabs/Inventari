"""Base prices, price lists, one customer's prices and the terms a customer has.

A first save has no version to send and is a plain insert, so the second of two first
saves of one key hits the unique key and answers 409. A later save names the version it
read and is refused with 409 when the record has moved on.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    ConflictRejectionError,
    CoreModelBase,
    EntityNotFoundError,
)
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from ._pricing import HUNDRED, PRICE_PLACES, ResolvedPrice, resolve_price
from .models import (
    SalesBasePrice,
    SalesCustomerPrice,
    SalesCustomerTerms,
    SalesPriceList,
    SalesPriceListRow,
)
from .schemas import PriceLine


async def insert_first(
    db: AsyncSession, record: CoreModelBase, conflict_key: str
) -> None:
    """A first save: a plain insert whose unique-key conflict answers 409."""

    try:
        async with db.begin_nested():
            db.add(record)
            await db.flush()
    except IntegrityError as exc:
        raise ConflictRejectionError(conflict_key) from exc


def _bump(
    record: SalesBasePrice | SalesCustomerPrice | SalesCustomerTerms | SalesPriceList,
    version: int | None,
    conflict_key: str,
) -> None:
    if version is None or version != record.version:
        raise ConflictRejectionError(conflict_key)
    record.version += 1


async def save_base_price(
    db: AsyncSession,
    org_id: UUID,
    product_id: UUID,
    price: Decimal,
    version: int | None,
) -> SalesBasePrice:
    if await core_api.product_templates.get_async(db, org_id, product_id) is None:
        raise EntityNotFoundError('product_template')
    row = await db.scalar(
        select(SalesBasePrice)
        .where(
            SalesBasePrice.organization_id == org_id,
            SalesBasePrice.product_template_id == product_id,
        )
        .with_for_update()
    )
    if row is None:
        if version is not None:
            raise EntityNotFoundError('sales_price')
        row = SalesBasePrice(
            organization_id=org_id, product_template_id=product_id, price=price
        )
        await insert_first(db, row, 'sales_price_exists')
        return row
    _bump(row, version, 'sales_price_exists')
    row.price = price
    await db.flush()
    return row


def _refuse_moved_on(
    record: SalesBasePrice | SalesCustomerPrice, version: int | None
) -> None:
    """A removal that names the version it read never takes a newer price away."""
    if version is not None and version != record.version:
        raise ConflictRejectionError('sales_price_exists')


async def remove_base_price(
    db: AsyncSession, org_id: UUID, product_id: UUID, version: int | None = None
) -> None:
    row = await db.scalar(
        select(SalesBasePrice)
        .where(
            SalesBasePrice.organization_id == org_id,
            SalesBasePrice.product_template_id == product_id,
        )
        .with_for_update()
    )
    if row is not None:
        _refuse_moved_on(row, version)
        await db.delete(row)
        await db.flush()


async def save_customer_price(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    product_id: UUID,
    price: Decimal,
    version: int | None,
) -> SalesCustomerPrice:
    if await core_api.partners.get_async(db, org_id, partner_id) is None:
        raise EntityNotFoundError('partner')
    if await core_api.product_templates.get_async(db, org_id, product_id) is None:
        raise EntityNotFoundError('product_template')
    row = await db.scalar(
        select(SalesCustomerPrice)
        .where(
            SalesCustomerPrice.organization_id == org_id,
            SalesCustomerPrice.partner_id == partner_id,
            SalesCustomerPrice.product_template_id == product_id,
        )
        .with_for_update()
    )
    if row is None:
        if version is not None:
            raise EntityNotFoundError('sales_price')
        row = SalesCustomerPrice(
            organization_id=org_id,
            partner_id=partner_id,
            product_template_id=product_id,
            price=price,
        )
        await insert_first(db, row, 'sales_price_exists')
        return row
    _bump(row, version, 'sales_price_exists')
    row.price = price
    await db.flush()
    return row


async def remove_customer_price(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    product_id: UUID,
    version: int | None = None,
) -> None:
    row = await db.scalar(
        select(SalesCustomerPrice)
        .where(
            SalesCustomerPrice.organization_id == org_id,
            SalesCustomerPrice.partner_id == partner_id,
            SalesCustomerPrice.product_template_id == product_id,
        )
        .with_for_update()
    )
    if row is not None:
        _refuse_moved_on(row, version)
        await db.delete(row)
        await db.flush()


async def get_list(db: AsyncSession, org_id: UUID, list_id: UUID) -> SalesPriceList:
    row = await db.scalar(
        select(SalesPriceList)
        .where(SalesPriceList.organization_id == org_id, SalesPriceList.id == list_id)
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise EntityNotFoundError('sales_price_list')
    return row


async def create_list(
    db: AsyncSession,
    org_id: UUID,
    name: str,
    rule: Decimal | None,
    currency: str | None,
) -> SalesPriceList:
    row = SalesPriceList(
        organization_id=org_id,
        name=name.strip(),
        rule_percent=rule,
        currency=currency,
        rows=[],
    )
    await insert_first(db, row, 'sales_price_list_exists')
    return row


async def update_list(
    db: AsyncSession,
    org_id: UUID,
    list_id: UUID,
    sent: Mapping[str, object],
    version: int | None,
) -> SalesPriceList:
    row = await get_list(db, org_id, list_id)
    _bump(row, version, 'sales_price_list_stale')
    for field in ('name', 'rule_percent', 'currency'):
        if field in sent:
            setattr(row, field, sent[field])
    try:
        async with db.begin_nested():
            await db.flush()
    except IntegrityError as exc:
        raise ConflictRejectionError('sales_price_list_exists') from exc
    return row


async def add_row(
    db: AsyncSession,
    org_id: UUID,
    list_id: UUID,
    product_id: UUID,
    min_quantity: Decimal,
    price: Decimal,
) -> SalesPriceListRow:
    await get_list(db, org_id, list_id)
    if await core_api.product_templates.get_async(db, org_id, product_id) is None:
        raise EntityNotFoundError('product_template')
    row = SalesPriceListRow(
        organization_id=org_id,
        price_list_id=list_id,
        product_template_id=product_id,
        min_quantity=min_quantity,
        price=price,
    )
    await insert_first(db, row, 'sales_price_exists')
    return row


async def remove_row(
    db: AsyncSession, org_id: UUID, list_id: UUID, row_id: UUID
) -> SalesPriceListRow:
    """Delete one row and answer what it was, for the journal to name it."""
    row = await db.scalar(
        select(SalesPriceListRow)
        .where(
            SalesPriceListRow.organization_id == org_id,
            SalesPriceListRow.price_list_id == list_id,
            SalesPriceListRow.id == row_id,
        )
        .with_for_update()
    )
    if row is None:
        raise EntityNotFoundError('sales_price')
    await db.delete(row)
    await db.flush()
    return row


async def delete_list(db: AsyncSession, org_id: UUID, list_id: UUID) -> None:
    await db.delete(await get_list(db, org_id, list_id))
    await db.flush()


async def customers_of(db: AsyncSession, org_id: UUID, list_id: UUID) -> list[UUID]:
    rows = await db.scalars(
        select(SalesCustomerTerms.partner_id).where(
            SalesCustomerTerms.organization_id == org_id,
            SalesCustomerTerms.price_list_id == list_id,
        )
    )
    return list(rows.all())


async def get_terms(
    db: AsyncSession, org_id: UUID, partner_id: UUID
) -> SalesCustomerTerms | None:
    return await db.scalar(
        select(SalesCustomerTerms).where(
            SalesCustomerTerms.organization_id == org_id,
            SalesCustomerTerms.partner_id == partner_id,
        )
    )


async def save_terms(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    sent: Mapping[str, object],
    version: int | None,
) -> SalesCustomerTerms:
    """Insert a customer's first terms; a later save names the version it read."""

    if await core_api.partners.get_async(db, org_id, partner_id) is None:
        raise EntityNotFoundError('partner')
    price_list_id = sent.get('price_list_id')
    if isinstance(price_list_id, UUID):
        await get_list(db, org_id, price_list_id)
    row = await db.scalar(
        select(SalesCustomerTerms)
        .where(
            SalesCustomerTerms.organization_id == org_id,
            SalesCustomerTerms.partner_id == partner_id,
        )
        .with_for_update()
    )
    if row is None:
        if version is not None:
            raise EntityNotFoundError('sales_terms')
        row = SalesCustomerTerms(organization_id=org_id, partner_id=partner_id, **sent)
        await insert_first(db, row, 'sales_terms_exist')
        return row
    _bump(row, version, 'sales_terms_exist')
    for field in (
        'price_list_id',
        'payment_terms_days',
        'delivery_address',
        'min_shelf_life_percent',
        'standing_as_offer',
    ):
        if field in sent:
            setattr(row, field, sent[field])
    await db.flush()
    return row


async def price_table(
    db: AsyncSession,
    org_id: UUID,
    *,
    scope: str,
    scope_id: UUID | None,
    q: str | None,
    with_margin: bool,
    offset: int,
    limit: int,
) -> tuple[list[PriceLine], int]:
    """One page of products with the price the chosen scope gives each, and its source.

    ``scope`` is ``base``, ``list`` (``scope_id`` the list) or ``customer`` (the
    partner). Cost and margin appear only for a reader with the margin permission; an
    unknown cost says so instead of showing a margin. Returns the page and how many
    products match; prices are resolved for the page only, since each costs queries.
    """

    total = await core_api.product_templates.count_for_org_async(db, org_id)
    products = (
        await core_api.product_templates.search_ranked_async(
            db, org_id, q, limit=max(total, 1)
        )
        if q
        else await core_api.product_templates.list_for_org_async(
            db, org_id, limit=max(total, 1)
        )
    )
    matched = len(products)
    products = products[offset : offset + limit]
    ids = [p.id for p in products]
    units = await core_api.product_templates.names_and_units_async(db, org_id, ids)
    base_rows = {
        row.product_template_id: row
        for row in await db.scalars(
            select(SalesBasePrice).where(SalesBasePrice.organization_id == org_id)
        )
    }
    bases = {pid: row.price for pid, row in base_rows.items()}
    own_rows = (
        {
            row.product_template_id: row
            for row in await db.scalars(
                select(SalesCustomerPrice).where(
                    SalesCustomerPrice.organization_id == org_id,
                    SalesCustomerPrice.partner_id == scope_id,
                )
            )
        }
        if scope == 'customer' and scope_id
        else {}
    )
    costs = (
        await core_api.valuation.get_rates_batch_async(db, org_id, ids)
        if with_margin
        else {}
    )
    lines: list[PriceLine] = []
    for product in products:
        resolved: ResolvedPrice | None
        if scope == 'base':
            base = bases.get(product.id)
            resolved = ResolvedPrice(base, 'base') if base is not None else None
        else:
            partner_id = scope_id if scope == 'customer' else None
            resolved = await _scoped(
                db, org_id, scope, scope_id, partner_id, product.id
            )
        rate = None
        if resolved is not None:
            probe = SimpleNamespace(product_template_id=product.id, tax_rate=None)
            await warehouse_api.fill_line_tax_rates_async(db, org_id, [probe])
            rate = probe.tax_rate
        line = PriceLine(
            product_template_id=product.id,
            name=product.name,
            unit=units.get(product.id, (product.name, None))[1],
            base_price=bases.get(product.id),
            price=resolved.price if resolved else None,
            source=(resolved.source if resolved else None),
            source_name=(resolved.source_name if resolved else None),
            tax_rate=rate,
            version=(
                base_rows[product.id].version
                if scope == 'base' and product.id in base_rows
                else own_rows[product.id].version
                if product.id in own_rows
                else None
            ),
        )
        if with_margin:
            cost = costs.get(product.id)
            line.cost = cost
            line.no_cost = cost is None
            if cost is not None and resolved is not None and resolved.price > 0:
                line.margin_percent = (
                    (resolved.price - cost) / resolved.price * HUNDRED
                ).quantize(Decimal('0.1'))
        lines.append(line)
    return lines, matched


async def _scoped(
    db: AsyncSession,
    org_id: UUID,
    scope: str,
    scope_id: UUID | None,
    partner_id: UUID | None,
    product_id: UUID,
) -> ResolvedPrice | None:
    if scope == 'customer':
        return await resolve_price(
            db,
            org_id,
            partner_id=partner_id,
            product_template_id=product_id,
            quantity=Decimal('1'),
            currency=None,
        )
    price_list = await get_list(db, org_id, scope_id) if scope_id else None
    if price_list is None:
        return None
    reached = [
        r
        for r in price_list.rows
        if r.product_template_id == product_id and r.min_quantity <= Decimal('1')
    ]
    if reached:
        best = max(reached, key=lambda row: row.min_quantity)
        return ResolvedPrice(best.price, 'list_row', price_list.name)
    base = await db.scalar(
        select(SalesBasePrice.price).where(
            SalesBasePrice.organization_id == org_id,
            SalesBasePrice.product_template_id == product_id,
        )
    )
    if price_list.rule_percent is not None and base is not None:
        return ResolvedPrice(
            (base * (HUNDRED + price_list.rule_percent) / HUNDRED).quantize(
                PRICE_PLACES
            ),
            'list_rule',
            price_list.name,
        )
    return ResolvedPrice(base, 'base') if base is not None else None
