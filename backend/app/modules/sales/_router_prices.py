"""Prices, price lists, customer terms and the module's settings, plus the lookups the order sheet uses."""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UserContextDTO
from app.core.module_sdk import (
    PaginatedResponse,
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from . import _prices, _queries
from ._journal import journal
from ._pricing import customer_currency, resolve_price
from ._settings import get_settings, save_settings
from ._standing import standing_problems
from .models import SalesCustomerTerms, SalesOrder, SalesPriceList
from .schemas import (
    BasePriceIn,
    CustomerPriceIn,
    OrderLineInput,
    PartnerSalesOut,
    PriceLine,
    PriceListIn,
    PriceListOut,
    PriceRowIn,
    PriceRowOut,
    SalesProductHit,
    SettingsIn,
    SettingsOut,
    StartOut,
    TermsIn,
    TermsOut,
)

manage = require_permission('sales:manage')


async def _product_name(
    db: AsyncSession, org_id: UUID, product_id: UUID | None
) -> str | None:
    """The product's name, written into the entry so no bare id reaches the reader."""
    if product_id is None:
        return None
    names = await core_api.product_templates.names_and_units_async(
        db, org_id, [product_id]
    )
    return names.get(product_id, ('', None))[0] or None


async def _partner_name(
    db: AsyncSession, org_id: UUID, partner_id: UUID | None
) -> str | None:
    if partner_id is None:
        return None
    partner = await core_api.partners.get_async(db, org_id, partner_id)
    return partner.name if partner else None


async def _location_name(
    db: AsyncSession, org_id: UUID, location_id: UUID | None
) -> str | None:
    if location_id is None:
        return None
    location = await core_api.locations.get_async(db, org_id, location_id)
    return location.name if location else None


async def _terms_out(
    db: AsyncSession,
    org_id: UUID,
    partner_id: UUID,
    row: SalesCustomerTerms,
) -> TermsOut:
    return TermsOut.model_validate(row).model_copy(
        update={'currency': await customer_currency(db, org_id, partner_id)}
    )


async def _terms_snapshot(
    db: AsyncSession, org_id: UUID, row: SalesCustomerTerms | None
) -> dict[str, object]:
    """A customer's terms as one side of the journal's before/after pair.

    The price list is written with its name beside its id, so the reader sees
    the list the customer is on and not eight characters of a UUID.
    """
    if row is None:
        return {}
    state: dict[str, object] = {
        'price_list_id': row.price_list_id,
        'payment_terms_days': row.payment_terms_days,
        'delivery_address': row.delivery_address,
        'min_shelf_life_percent': row.min_shelf_life_percent,
        'standing_as_offer': row.standing_as_offer,
    }
    if row.price_list_id is not None:
        price_list = await _prices.get_list(db, org_id, row.price_list_id)
        state['price_list_name'] = price_list.name
    return state


def _changes(
    before: dict[str, object], after: dict[str, object]
) -> dict[str, dict[str, object]] | None:
    """The keys two readings of one record disagree on, as both sides.

    Both readings come from the same kind of row in the same transaction, so
    the stored value is compared with itself rather than with a payload. No
    key moved answers None: the journal records changes, not keystrokes.
    """
    moved = [
        key
        for key in sorted(set(before) | set(after))
        if before.get(key) != after.get(key)
    ]
    if not moved:
        return None
    return {
        'before': {key: before.get(key) for key in moved},
        'after': {key: after.get(key) for key in moved},
    }


async def _list_out(
    db: AsyncSession, org_id: UUID, row: SalesPriceList, customers: list[UUID]
) -> PriceListOut:
    product_ids = list({r.product_template_id for r in row.rows})
    names = (
        await core_api.product_templates.names_and_units_async(db, org_id, product_ids)
        if product_ids
        else {}
    )
    partners = await core_api.queries.get_partner_display_names_async(
        db, org_id, customers
    )
    return PriceListOut(
        id=row.id,
        name=row.name,
        rule_percent=row.rule_percent,
        currency=row.currency,
        version=row.version,
        rows=[
            PriceRowOut(
                id=r.id,
                product_template_id=r.product_template_id,
                product_name=names.get(r.product_template_id, ('', None))[0],
                unit=names.get(r.product_template_id, ('', None))[1],
                min_quantity=r.min_quantity,
                price=r.price,
            )
            for r in row.rows
        ],
        customer_ids=customers,
        customer_names=sorted(partners.values(), key=str.casefold),
    )


def register_price_routes(router: APIRouter) -> None:
    @router.get('/start', response_model=StartOut)
    async def start(
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> StartOut:
        out = await _queries.start(db, org_id)
        out.standing_problems = await standing_problems(db, org_id)
        return out

    @router.get('/prices', response_model=PaginatedResponse[PriceLine])
    async def prices(
        scope: str = Query('base', pattern='^(base|list|customer)$'),
        scope_id: UUID | None = None,
        q: str | None = Query(None, max_length=100),
        limit: int = Query(100, ge=1, le=500),
        offset: int = Query(0, ge=0),
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PaginatedResponse[PriceLine]:
        lines, total = await _prices.price_table(
            db,
            org_id,
            scope=scope,
            scope_id=scope_id,
            q=q,
            with_margin=current_user.has_permission('sales:margin'),
            offset=offset,
            limit=limit,
        )
        return PaginatedResponse[PriceLine].from_slice(
            lines, offset=offset, limit=limit, total=total
        )

    @router.put(
        '/prices/base/{product_id}', response_model=BasePriceIn, dependencies=[manage]
    )
    async def set_base_price(
        product_id: UUID,
        data: BasePriceIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> BasePriceIn:
        row = await _prices.save_base_price(
            db, org_id, product_id, data.price, data.version
        )
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_PRICE,
            product_id,
            name=await _product_name(db, org_id, product_id),
            scope='base',
            price=row.price,
        )
        return BasePriceIn(price=row.price, version=row.version)

    @router.delete('/prices/base/{product_id}', status_code=204, dependencies=[manage])
    async def delete_base_price(
        product_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        name = await _product_name(db, org_id, product_id)
        await _prices.remove_base_price(db, org_id, product_id)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.HARD_DELETE,
            AuditTargetType.SALES_PRICE,
            product_id,
            name=name,
            scope='base',
        )

    @router.put(
        '/prices/customers/{partner_id}/{product_id}',
        response_model=CustomerPriceIn,
        dependencies=[manage],
    )
    async def set_customer_price(
        partner_id: UUID,
        product_id: UUID,
        data: CustomerPriceIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> CustomerPriceIn:
        row = await _prices.save_customer_price(
            db, org_id, partner_id, product_id, data.price, data.version
        )
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_PRICE,
            product_id,
            name=await _product_name(db, org_id, product_id),
            scope='customer',
            partner_id=partner_id,
            partner_name=await _partner_name(db, org_id, partner_id),
            price=row.price,
        )
        return CustomerPriceIn(price=row.price, version=row.version)

    @router.delete(
        '/prices/customers/{partner_id}/{product_id}',
        status_code=204,
        dependencies=[manage],
    )
    async def delete_customer_price(
        partner_id: UUID,
        product_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        name = await _product_name(db, org_id, product_id)
        partner_name = await _partner_name(db, org_id, partner_id)
        await _prices.remove_customer_price(db, org_id, partner_id, product_id)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.HARD_DELETE,
            AuditTargetType.SALES_PRICE,
            product_id,
            name=name,
            scope='customer',
            partner_id=partner_id,
            partner_name=partner_name,
        )

    _price_list_routes(router)
    _customer_and_settings_routes(router)


def _price_list_routes(router: APIRouter) -> None:
    @router.get('/price-lists', response_model=PaginatedResponse[PriceListOut])
    async def list_price_lists(
        limit: int = Query(100, ge=1, le=200),
        offset: int = Query(0, ge=0),
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PaginatedResponse[PriceListOut]:
        rows = list(
            (
                await db.scalars(
                    select(SalesPriceList)
                    .where(SalesPriceList.organization_id == org_id)
                    .order_by(SalesPriceList.name)
                )
            ).all()
        )
        outs = [
            await _list_out(db, org_id, r, await _prices.customers_of(db, org_id, r.id))
            for r in rows
        ]
        return PaginatedResponse[PriceListOut].from_full_list(
            outs, offset=offset, limit=limit
        )

    @router.post(
        '/price-lists',
        response_model=PriceListOut,
        status_code=201,
        dependencies=[manage],
    )
    async def create_price_list(
        data: PriceListIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PriceListOut:
        row = await _prices.create_list(
            db, org_id, data.name, data.rule_percent, data.currency
        )
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.CREATE,
            AuditTargetType.SALES_PRICE_LIST,
            row.id,
            name=row.name,
        )
        return await _list_out(db, org_id, row, [])

    @router.patch(
        '/price-lists/{list_id}', response_model=PriceListOut, dependencies=[manage]
    )
    async def update_price_list(
        list_id: UUID,
        data: PriceListIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PriceListOut:
        sent = {k: getattr(data, k) for k in data.model_fields_set if k != 'version'}
        row = await _prices.update_list(db, org_id, list_id, sent, data.version)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_PRICE_LIST,
            list_id,
            name=row.name,
            fields=','.join(sorted(sent)),
        )
        return await _list_out(
            db, org_id, row, await _prices.customers_of(db, org_id, list_id)
        )

    @router.delete('/price-lists/{list_id}', status_code=204, dependencies=[manage])
    async def delete_price_list(
        list_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        name = (await _prices.get_list(db, org_id, list_id)).name
        await _prices.delete_list(db, org_id, list_id)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.HARD_DELETE,
            AuditTargetType.SALES_PRICE_LIST,
            list_id,
            name=name,
        )

    @router.post(
        '/price-lists/{list_id}/rows',
        response_model=PriceRowOut,
        status_code=201,
        dependencies=[manage],
    )
    async def add_price_row(
        list_id: UUID,
        data: PriceRowIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PriceRowOut:
        row = await _prices.add_row(
            db, org_id, list_id, data.product_template_id, data.min_quantity, data.price
        )
        names = await core_api.product_templates.names_and_units_async(
            db, org_id, [row.product_template_id]
        )
        name, unit = names.get(row.product_template_id, ('', None))
        price_list = await _prices.get_list(db, org_id, list_id)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_PRICE_LIST,
            list_id,
            name=price_list.name,
            act='add_row',
            product_template_id=row.product_template_id,
            product_template_name=name or None,
            min_quantity=row.min_quantity,
            price=row.price,
        )
        return PriceRowOut(
            id=row.id,
            product_template_id=row.product_template_id,
            product_name=name,
            unit=unit,
            min_quantity=row.min_quantity,
            price=row.price,
        )

    @router.delete(
        '/price-lists/{list_id}/rows/{row_id}', status_code=204, dependencies=[manage]
    )
    async def delete_price_row(
        list_id: UUID,
        row_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> None:
        removed = await _prices.remove_row(db, org_id, list_id, row_id)
        name = await _product_name(db, org_id, removed.product_template_id)
        price_list = await _prices.get_list(db, org_id, list_id)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_PRICE_LIST,
            list_id,
            name=price_list.name,
            act='remove_row',
            row_id=row_id,
            product_template_id=removed.product_template_id,
            product_template_name=name,
            min_quantity=removed.min_quantity,
            price=removed.price,
        )


def _customer_and_settings_routes(router: APIRouter) -> None:
    @router.get('/partners/{partner_id}/terms', response_model=TermsOut | None)
    async def get_terms(
        partner_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> TermsOut | None:
        row = await _prices.get_terms(db, org_id, partner_id)
        if row is None:
            return None
        return await _terms_out(db, org_id, partner_id, row)

    @router.put('/partners/{partner_id}/terms', response_model=TermsOut)
    async def save_terms(
        partner_id: UUID,
        data: TermsIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> TermsOut:
        sent = {k: getattr(data, k) for k in data.model_fields_set if k != 'version'}
        previous = await _prices.get_terms(db, org_id, partner_id)
        before = await _terms_snapshot(db, org_id, previous)
        row = await _prices.save_terms(db, org_id, partner_id, sent, data.version)
        partner = await core_api.partners.get_async(db, org_id, partner_id)
        moved = _changes(before, await _terms_snapshot(db, org_id, row))
        if moved is not None:
            await journal(
                db,
                org_id,
                current_user.id,
                AuditAction.UPDATE,
                AuditTargetType.SALES_TERMS,
                partner_id,
                name=partner.name if partner else None,
                **moved,
            )
        return await _terms_out(db, org_id, partner_id, row)

    @router.get('/partners/{partner_id}/sales', response_model=PartnerSalesOut)
    async def partner_sales(
        partner_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PartnerSalesOut:
        orders, month_sales, owed, last = await _queries.partner_sales(
            db, org_id, partner_id
        )
        terms = await _prices.get_terms(db, org_id, partner_id)
        return PartnerSalesOut(
            terms=(
                await _terms_out(db, org_id, partner_id, terms)
                if terms is not None
                else None
            ),
            orders=orders,
            month_sales=month_sales,
            owed_now=owed,
            last_order_id=last,
        )

    @router.get('/partners/{partner_id}/as-last-time')
    async def as_last_time(
        partner_id: UUID,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> dict[str, list[OrderLineInput]]:
        """The lines of the customer's last order, to be priced again today."""

        last = await db.scalar(
            select(SalesOrder)
            .where(
                SalesOrder.organization_id == org_id,
                SalesOrder.partner_id == partner_id,
                SalesOrder.status.in_(['CONFIRMED', 'CLOSED']),
            )
            .order_by(SalesOrder.created_at.desc())
            .limit(1)
        )
        lines = []
        for line in last.lines if last else []:
            if line.product_template_id is None:
                continue
            lines.append(
                OrderLineInput(
                    product_template_id=line.product_template_id,
                    name=line.name,
                    quantity=line.quantity,
                    discount_percent=line.discount_percent,
                    uom_id=line.uom_id,
                )
            )
        return {'lines': lines}

    @router.get('/products/search', response_model=PaginatedResponse[SalesProductHit])
    async def search_products(
        q: str = Query(min_length=1, max_length=100),
        partner_id: UUID | None = None,
        quantity: Decimal = Query(Decimal('1'), gt=0),
        currency: str | None = Query(None, min_length=3, max_length=3),
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> PaginatedResponse[SalesProductHit]:
        """A code, a name or a scan, with the price this customer would be given."""

        found = await core_api.product_templates.search_ranked_async(
            db, org_id, q, limit=10
        )
        units = await core_api.product_templates.names_and_units_async(
            db, org_id, [product.id for product in found]
        )
        hits = []
        for product in found:
            price = await resolve_price(
                db,
                org_id,
                partner_id=partner_id,
                product_template_id=product.id,
                quantity=quantity,
                currency=currency,
            )
            probe = SimpleNamespace(product_template_id=product.id, tax_rate=None)
            await warehouse_api.fill_line_tax_rates_async(db, org_id, [probe])
            hits.append(
                SalesProductHit(
                    id=product.id,
                    name=product.name,
                    sku=product.sku,
                    barcode=product.barcode,
                    uom_id=product.uom_id,
                    unit=units.get(product.id, ('', None))[1],
                    price=price.price if price else None,
                    price_source=price.source if price else None,
                    tax_rate=probe.tax_rate,
                )
            )
        return PaginatedResponse[SalesProductHit].from_full_list(
            hits, offset=0, limit=10
        )

    @router.get('/settings', response_model=SettingsOut)
    async def read_settings(
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> SettingsOut:
        return await get_settings(db, org_id)

    @router.put('/settings', response_model=SettingsOut, dependencies=[manage])
    async def write_settings(
        data: SettingsIn,
        current_user: UserContextDTO = Depends(get_current_user_context),
        db: AsyncSession = Depends(get_async_db, scope='function'),
        org_id: UUID = Depends(require_org),
    ) -> SettingsOut:
        saved = await save_settings(db, org_id, data)
        await journal(
            db,
            org_id,
            current_user.id,
            AuditAction.UPDATE,
            AuditTargetType.SALES_SETTINGS,
            org_id,
            dispatch_location_id=saved.dispatch_location_id,
            dispatch_location_name=await _location_name(
                db, org_id, saved.dispatch_location_id
            ),
        )
        return saved
