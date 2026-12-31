"""The icon names a module manifest may use.

``DynamicIcon`` holds a closed list of Lucide icons; any other name is drawn
as a generic package, so ``module validate`` and ``module install`` warn with
this list. It mirrors ``ICON_MAP`` in
``frontend/src/components/ui/DynamicIcon.tsx``;
``DynamicIcon.manifestIcons.test.ts`` fails when they drift.
"""

MANIFEST_ICONS = frozenset(
    {
        'Apple',
        'Archive',
        'Baby',
        'Backpack',
        'BarChart3',
        'Beef',
        'Beer',
        'BookOpen',
        'Box',
        'Building',
        'Building2',
        'CakeSlice',
        'CalendarClock',
        'Camera',
        'Candy',
        'Carrot',
        'CheckCheck',
        'Cheese',
        'ChefHat',
        'Cherry',
        'ClipboardCheck',
        'Coffee',
        'Cookie',
        'CookingPot',
        'CupSoda',
        'Container',
        'Cpu',
        'Cross',
        'Croissant',
        'Dog',
        'Drumstick',
        'Egg',
        'FileCheck',
        'Fish',
        'FlaskConical',
        'GlassWater',
        'Grape',
        'Hammer',
        'Home',
        'IceCream',
        'Key',
        'KeyRound',
        'Landmark',
        'Laptop',
        'Leaf',
        'LeafyGreen',
        'Link',
        'Lock',
        'Milk',
        'Monitor',
        'MonitorSmartphone',
        'Mouse',
        'Package',
        'Pill',
        'Pint',
        'Pizza',
        'Printer',
        'Receipt',
        'Refrigerator',
        'Sandwich',
        'Server',
        'Settings',
        'Shapes',
        'Shell',
        'ShoppingBag',
        'ShoppingBasket',
        'ShoppingCart',
        'Smartphone',
        'Snowflake',
        'SoapDispenserDroplet',
        'Soup',
        'Stethoscope',
        'Store',
        'Thermometer',
        'Truck',
        'Users',
        'Utensils',
        'Warehouse',
        'Webhook',
        'Wheat',
        'Wifi',
        'Wine',
        'Wrench',
        'Zap',
        'Factory',
        'Move',
    }
)


def _pascal(name: str) -> str:
    """The frontend's lookup: ``shopping-cart`` and ``shopping_cart`` → ``ShoppingCart``."""
    return ''.join(
        segment[:1].upper() + segment[1:].lower()
        for segment in name.replace('_', '-').split('-')
    )


def is_drawable_icon(name: str) -> bool:
    """True when the frontend draws ``name`` rather than its fallback icon."""
    return name in MANIFEST_ICONS or _pascal(name) in MANIFEST_ICONS
