"""The seeded week's shopping list is the list of that week's meals.

A plan screen says a meal is missing from the list when the plan asks for more
than the list was made from, and a seeded plan that never records what it was
made from says so for good.
"""

from __future__ import annotations

import pytest
from sqlalchemy.orm import Session, selectinload

from app.modules.recipes._meal_plan_helpers import meals_not_on_the_list
from app.modules.recipes.models.meal_plan import MealPlan, MealPlanEntry
from tests.integration._demo_world import ids, seeded_organization

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


class TestTheSeededMealPlan:
    def test_no_meal_is_missing_from_the_list_it_was_seeded_with(
        self, db_session: Session, demo_world
    ) -> None:
        org_id = ids(demo_world('org-120', seeded_organization(items=120)))[0]

        plan = (
            db_session.query(MealPlan)
            .options(selectinload(MealPlan.entries).selectinload(MealPlanEntry.recipe))
            .filter(MealPlan.organization_id == org_id)
            .one()
        )

        assert plan.entries
        assert plan.shopping_list_id is not None
        assert not meals_not_on_the_list(plan)
