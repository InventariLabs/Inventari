"""Demand other modules tell production about before any order says so.

A standing order, say, asks for the same goods every week: production plans ahead for
the coming days although no order stands for them yet. A module registers what it knows
here, and the planning screen lists it beside the planned runs.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import date
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DemandDTO
from app.core.public_api import core_api

from . import bom_service

#: The demand a module expects from one day to another, both included.
DemandProvider = Callable[[AsyncSession, UUID, date, date], Awaitable[list[DemandDTO]]]

_providers: dict[str, DemandProvider] = {}


def register_demand_provider(module: str, provider: DemandProvider) -> None:
    """Register what *module* expects to be asked for; registering again replaces it.

    It is asked only while its module is enabled for the organization.
    """
    _providers[module] = provider


async def demand_async(
    db: AsyncSession, organization_id: UUID, date_from: date, date_to: date
) -> list[DemandDTO]:
    """Everything expected between the two days, soonest first."""

    found: list[DemandDTO] = []
    for module in sorted(_providers):
        if await core_api.organizations.is_module_enabled_async(
            db, organization_id, module
        ):
            found += await _providers[module](db, organization_id, date_from, date_to)
    return sorted(found, key=lambda demand: demand.day)


async def made_demand_async(
    db: AsyncSession, organization_id: UUID, date_from: date, date_to: date
) -> list[tuple[DemandDTO, str, str | None]]:
    """The expected demand for products with a recipe, each with its name and unit.

    Bought goods are purchasing's concern and are left out.
    """

    made = {
        template_id
        for template_id, _count in await bom_service.list_parents(db, organization_id)
    }
    wanted = [
        demand
        for demand in await demand_async(db, organization_id, date_from, date_to)
        if demand.product_template_id in made
    ]
    products = await core_api.product_templates.get_many_async(
        db, organization_id, list({demand.product_template_id for demand in wanted})
    )
    uoms = {
        uom.id: uom.symbol
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    return [
        (
            demand,
            products[demand.product_template_id].name,
            uoms.get(uom_id)
            if (uom_id := products[demand.product_template_id].uom_id)
            else None,
        )
        for demand in wanted
        if demand.product_template_id in products
    ]
