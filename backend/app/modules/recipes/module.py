"""Recipes module — recipe management with ingredient availability checking."""

from typing import Any

from app.core.logging import get_logger
from app.core.module_sdk import register_product_merge
from app.core.modules import BaseModule, ModuleMetadata
from app.core.public_api import core_api
from app.core.public_api.llm import LlmCapability
from app.modules.recipes._probe import probe as text_parse_probe
from app.modules.recipes._substitutes import settle_product_merge_async

log = get_logger(__name__)

# Each purpose gets its own connection slot (``settings.ai.defaults[<key>]``); a
# choice made on the module's single legacy slot serves until re-bound (see
# binding_from_settings). The probe makes a connection test parse ingredient lines
# rather than only list models.
core_api.llm.register_purpose(
    key='recipes.text_parse',
    capability=LlmCapability.TEXT,
    label_key='recipes:ai.purposeLabel',
    description_key='recipes:ai.purposeDesc',
    owner_module='recipes',
    probe=text_parse_probe,
)

# The page reader behind importing a recipe from a URL. Not an LLM: the connection
# only carries the reader's key, and the import fetches the page itself
# (scrapers/jina_llm._fetch_via_jina).
core_api.llm.register_purpose(
    key='recipes.url_fetch',
    capability=LlmCapability.URL_FETCH,
    label_key='recipes:ai.urlFetchPurposeLabel',
    description_key='recipes:ai.urlFetchPurposeDesc',
    owner_module='recipes',
)

# Keep no substitute pair of one product with itself when two products become one.
register_product_merge('recipes', settle_product_merge_async)


def register_event_payloads() -> None:
    """Declare this module's event payload contracts, each with its description."""
    from app.core.contracts.events import (
        RecipeCreatedPayload,
        RecipeMealPlanGeneratedPayload,
        RecipePickingCompletedPayload,
    )

    # No-ops while the core table still lists these classes.
    core_api.events.register_payload(
        'recipe.created', RecipeCreatedPayload, 'event.recipe.created'
    )
    core_api.events.register_payload(
        'recipe.picking_completed',
        RecipePickingCompletedPayload,
        'event.recipe.picking_completed',
    )
    core_api.events.register_payload(
        'recipe.meal_plan_generated',
        RecipeMealPlanGeneratedPayload,
        'event.recipe.meal_plan_generated',
    )


class RecipesModule(BaseModule):
    focus_background_modules = ('shopping_lists',)

    def __init__(self) -> None:
        self._metadata = ModuleMetadata(
            name='recipes',
            version='0.8.0',
            display_name='Recipes',
            description='Recipe management with ingredient availability checking and scan-to-pick mode.',
            icon='chef-hat',
            category='business',
            module_type='official',
            requires=['items'],
            # The module cooks without a shopping list; this tells the store the
            # companion exists. With it off, its public API does nothing.
            optional_requires=['shopping_lists'],
        )

    @property
    def metadata(self) -> ModuleMetadata:
        return self._metadata

    def register_routes(self) -> Any:
        from app.modules.recipes.router import router

        return router

    def register_contributions(self) -> None:
        from typing import cast

        from app.core.contributions import BaseContribution, contribution_registry
        from app.core.template_ranking import register_template_ranker

        from .recipes_api import rank_templates_by_recipe_usage
        from .resolvers import RecipeCoverResolver

        # Core cannot order templates by recipe usage: that count lives in this
        # module's tables, and Core must not import recipes.
        register_template_ranker(rank_templates_by_recipe_usage)

        contribution_registry.register(
            'upload_path_resolvers',
            cast(BaseContribution, RecipeCoverResolver()),
        )

    async def on_startup_async(self, context: Any = None) -> None:
        """Declare event payload contracts, then seed defaults and conversions."""
        register_event_payloads()

        try:
            from app.modules.recipes._defaults_seeding import (
                deduplicate_defaults,
                seed_system_defaults,
            )
            from app.modules.recipes.migration import (
                migrate_all_orgs_recipes_jina_key_async,
            )
            from app.modules.recipes.unit_conversion_service import (
                seed_system_conversions,
            )

            async with context.global_session() as db:
                deduped = await deduplicate_defaults(db)
                if deduped:
                    log.info(
                        'RecipesModule: removed %d duplicate ingredient defaults',
                        deduped,
                    )
                inserted = await seed_system_defaults(db)
                if inserted:
                    log.info(
                        'RecipesModule: seeded %d ingredient nutrition defaults',
                        inserted,
                    )
                conversions = await seed_system_conversions(db)
                if conversions:
                    log.info(
                        'RecipesModule: seeded %d system unit conversions',
                        conversions,
                    )
                # This session is the seeders' own: nothing above commits it.
                await db.commit()
                await migrate_all_orgs_recipes_jina_key_async(db)
        except Exception:  # seeding must not stop startup
            log.exception('RecipesModule: failed to seed ingredient nutrition defaults')

    def get_settings_schema(self) -> dict[str, Any] | None:
        return {
            'type': 'object',
            'properties': {
                # No reader key here: a provider's credential belongs to the AI
                # Connections registry, where the administrator rotates and tests it.
                #
                # On for every profile; a profile overrides it via
                # `ProductProfile.module_config`.
                'enable_cost_calculation': {
                    'type': 'boolean',
                    'default': True,
                    'title': 'Enable cost calculation',
                    'title_key': 'recipes:settings.enableCostCalculation',
                    'description_key': 'recipes:settings.enableCostCalculationDescription',
                    'description': (
                        'Show the per-recipe cost breakdown in the recipe view. '
                        'Turn it off if you do not track what ingredients cost.'
                    ),
                },
                # Audit-trail RW document per completed picking session, for business
                # kitchens that want every run in the document register (subject to
                # approvals and accounting exports).
                'register_production_as_document': {
                    'type': 'boolean',
                    'default': False,
                    # The document register belongs to the warehouse module.
                    'requires_modules': ['warehouse'],
                    'title': 'Register production as internal issue documents',
                    'title_key': 'recipes:settings.registerProductionAsDocument',
                    'description_key': 'recipes:settings.registerProductionAsDocumentDescription',
                    'description': (
                        'Create an audit-trail internal issue '
                        'document for every completed picking session. '
                        'Requires the warehouse module.'
                    ),
                },
            },
            'additionalProperties': False,
        }

    def get_default_settings(self) -> dict[str, Any]:
        return {
            'enable_cost_calculation': True,
            'register_production_as_document': False,
        }
