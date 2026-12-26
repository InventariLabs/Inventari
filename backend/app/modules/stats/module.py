from app.core.define_module import define_module

from .router import router

# Per-profile features, both off in `food_home`: analytics need months of transaction
# history to say anything, and the total value is read off a cost ledger a home pantry
# does not keep.
_SETTINGS_SCHEMA = {
    'type': 'object',
    'properties': {
        'enable_analytics': {
            'type': 'boolean',
            'default': True,
            'title': 'Enable analytics',
            'title_key': 'stats:settings.enableAnalytics',
            'description_key': 'stats:settings.enableAnalyticsDescription',
            'description': (
                'Show the analytics tab (rotation, spend forecasts, purchase '
                'patterns). Disable for small home inventories where there is '
                'not enough history for these to be meaningful.'
            ),
        },
        'show_inventory_value': {
            'type': 'boolean',
            'default': True,
            'title': 'Show inventory value',
            'title_key': 'stats:settings.showInventoryValue',
            'description_key': 'stats:settings.showInventoryValueDescription',
            'description': (
                'Show aggregated stock values across the app: on the stats '
                'overview, the product screens, and in exports and printouts. '
                'It is a business metric — disable for home inventories that '
                "keep no purchase prices for it to add up. A product's own "
                'purchase price is not affected: it follows the fields its '
                'location tracks, so a location that tracks Price still '
                'offers it.'
            ),
        },
    },
    'additionalProperties': False,
}

module = define_module(
    router=router,
    settings_schema=_SETTINGS_SCHEMA,
    default_settings={'enable_analytics': True, 'show_inventory_value': True},
)
