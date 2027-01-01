"""
Seeds realistic demo data for manual testing and performance verification.

Creates:
    - warehouse hierarchy for food + equipment, one branch four deep (ADR-018)
    - ~120 product templates with barcodes, prices, nutrition info, UoMs
    - ~600 items with categories, expiry dates, purchase prices
    - their stock opened in the register: opening movement, cost layer
    - 10 supplier partners
    - 8 warehouse documents (IN/OUT/INT) with priced lines, the completed
      ones' stock posted through the register, two of the dispatches picked
      in one session, one of them packed and shipped under a tracking number

Target org: organization of admin@example.com (resolved at runtime).
All data uses the "SEED-" prefix in short_codes for easy cleanup.

Usage:
    docker compose exec backend uv run python seed_demo_data.py
    docker compose exec backend uv run python seed_demo_data.py --items 1000
    docker compose exec backend uv run python seed_demo_data.py --clean
"""

import argparse
import hashlib
import itertools
import os
import random
import string
import sys
import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import or_

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.core.barcode import gtin_check_digit
from app.database import SessionLocal
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.user import User
from app.modules.maker.models import (
    BoMLine,
    MakerLabelFacts,
    MakerRecipe,
    ProductionOrder,
)
from app.modules.purchase_orders.models import PurchaseOrder, PurchaseOrderLine
from app.modules.stock_takes.models import (
    StockTakeItem,  # resolve Item.stock_take_items
)
from app.modules.warehouse.country_tax_rules import get_country_rule
from app.modules.warehouse.document_value_service import recompute_document_values
from app.modules.warehouse.models import (
    Document,
    DocumentLine,
    DocumentStatus,
    DocumentType,
)
from app.seed_profiles.equipment_wms import seed_equipment_wms
from app.seed_profiles.food_home import seed_food_home
from app.services.items._module_owner import resolve_module_owner

SEED_PREFIX = 'SEED-'

ADMIN_EMAIL = 'admin@example.com'  # seed targets this user's organization

# UoM symbols; the base seed owns the real UUIDs, resolved at runtime.
UOM_PIECE = 'pcs'
UOM_GRAM = 'g'
UOM_KG = 'kg'
UOM_LITER = 'l'
UOM_ML = 'ml'
UOM_PACK = 'pack'

TODAY = date.today()


def _short_code(db, org_id) -> str:
    """A fresh shelf code: drawn again until the organization has no such location."""
    while True:
        code = SEED_PREFIX + ''.join(
            random.choices(string.ascii_uppercase + string.digits, k=4)
        )
        taken = (
            db.query(StorageLocation.id)
            .filter(
                StorageLocation.organization_id == org_id,
                StorageLocation.short_code == code,
            )
            .first()
        )
        if taken is None:
            return code


def _seeded_barcode(name: str, taken: set[str]) -> str:
    """A barcode for a product the catalogue names none for, the same in every
    sandbox the seed opens.

    A printed label must resolve wherever it is scanned, and each demo visitor
    gets a sandbox built from these rows, so nothing is drawn at random: twelve
    digits come from the name, the thirteenth is the GS1 check digit (EAN-13).
    A name that meets a code in ``taken`` is salted, still deterministically.
    """
    seed = int(hashlib.sha256(name.encode('utf-8')).hexdigest(), 16)
    for salt in itertools.count():
        body = f'{(seed + salt) % 10**12:012d}'
        code = body + gtin_check_digit(body)
        if code not in taken:
            return code


# ---------------------------------------------------------------------------
# The story the demo tells
# ---------------------------------------------------------------------------
# The overview is the first screen a visitor sees: enough expired food to show
# the alerts, few enough to read as an organization somebody keeps. The counts
# are exact, as dates are handed out after the items exist.
DEMO_STORY_EXPIRED = 2
DEMO_STORY_EXPIRING_SOON = 9
#: Products sitting exactly on their reorder threshold (summed shelf quantity
#: equal to ``min_quantity``), so the LOW STOCK tile is not a permanent zero.
DEMO_STORY_LOW_STOCK = 3
#: Named here so the language gate sweeps it like every string a guest reads.
DEMO_STOCK_TAKE_TITLE = 'Dry Goods count'
DEMO_STOCK_TAKE_DESCRIPTION = 'Quarterly count of the dry goods shelves.'
#: The shipped demo dispatch's carrier and tracking number, here for the same
#: language gate.
DEMO_SHIPMENT_CARRIER = 'InPost'
DEMO_SHIPMENT_TRACKING_NUMBER = '620012345678901234567890'


def _org_currency(db, org_id) -> str:
    """The currency this organization keeps its books in.

    Seeded rows must use it: the valuation screens read the organization's
    currency, the rows their own.
    """
    from app.models.organization import Organization

    currency = (
        db.query(Organization.currency).filter(Organization.id == org_id).scalar()
    )
    return currency or 'USD'


def _org_tax_rates(db, org_id) -> tuple[Decimal | None, Decimal | None]:
    """The standard and the reduced rate this organization's country charges.

    A country with no row, or none named, charges nothing, as a real document
    does (``resolve_document_tax_rate``). Food takes the reduced rate; a country
    with none charges its standard rate there too.
    """
    from app.models.organization import Organization

    country = db.query(Organization.country).filter(Organization.id == org_id).scalar()
    rule = get_country_rule(country)
    if rule is None:
        return None, None
    reduced = rule.reduced_tax_rates
    standard = rule.default_tax_rate
    return standard, reduced[0] if reduced else standard


def _apply_expiry_story(
    items_with_mode: list[tuple[Any, str]], *, chilled: list[Any] | None = None
) -> None:
    """Hand out expiry dates so the overview tiles tell the story above.

    Rows are shuffled, so *which* item is expired varies and *how many* does not.

    *chilled* are the rows kept in the fridge, which get the expired and
    expiring-soon dates first: pantry shelves also run in expiry mode, and
    "Salt — expired" would read as a joke.
    """
    from app.services.items.expiry import DEFAULT_EXPIRING_SOON_DAYS

    perishable = [item for item, mode in items_with_mode if mode == 'EXPIRY']
    frozen = [item for item, mode in items_with_mode if mode == 'FREEZING']
    shelf_stable = [
        item for item, mode in items_with_mode if mode not in ('EXPIRY', 'FREEZING')
    ]

    random.shuffle(perishable)
    if chilled:
        # Stable sort: fridge rows first, each group still shuffled.
        chilled_ids = {id(item) for item in chilled}
        perishable.sort(key=lambda item: id(item) not in chilled_ids)
    cut_expired = DEMO_STORY_EXPIRED
    cut_soon = cut_expired + DEMO_STORY_EXPIRING_SOON

    for item in perishable[:cut_expired]:
        # Days, not months: months-rotten food reads as an abandoned instance.
        item.expiry_date = TODAY - timedelta(days=random.randint(1, 4))

    # The counters' window includes both ends, today too: spread over all of it.
    window = DEFAULT_EXPIRING_SOON_DAYS + 1
    for offset, item in enumerate(perishable[cut_expired:cut_soon]):
        item.expiry_date = TODAY + timedelta(days=offset % window)

    for item in perishable[cut_soon:]:
        item.expiry_date = (
            None
            if random.random() < 0.25
            else TODAY + timedelta(days=random.randint(21, 365))
        )

    for item in frozen:
        item.expiry_date = (
            None
            if random.random() < 0.10
            else TODAY + timedelta(days=random.randint(60, 540))
        )

    for item in shelf_stable:
        item.expiry_date = None


def _apply_low_stock_story(items: list[Any], templates: list[tuple[Any, str]]) -> int:
    """Put a few products at their reorder threshold, and only a few.

    LOW STOCK counts a product whose **total shelf quantity** (internal,
    not-deleted rows) is ``<= min_quantity`` (``low_stock_template_ids``), so the
    threshold is set to that sum, not to one row's quantity. Products with the
    fewest rows go first, keeping the story small.

    Returns how many *products* the tile will count, not rows.
    """
    rows_by_template: dict[Any, list[Any]] = {}
    for item in items:
        rows_by_template.setdefault(item.template_id, []).append(item)
    if not rows_by_template:
        return 0

    by_id = {template.id: template for template, _cat_key in templates}
    candidates = sorted(rows_by_template.items(), key=lambda kv: len(kv[1]))[
        : DEMO_STORY_LOW_STOCK * 3
    ]
    random.shuffle(candidates)

    flagged = 0
    for template_id, rows in candidates:
        if flagged >= DEMO_STORY_LOW_STOCK:
            break
        template = by_id.get(template_id)
        if template is None:
            continue
        total = sum(row.quantity for row in rows)
        if total <= 0:
            # The counter requires a positive threshold.
            continue
        template.min_quantity = float(total)
        flagged += 1
    return flagged


# ---------------------------------------------------------------------------
# Food product templates: (name, brand, barcode, cat_key, uom, weight_g, price, nutrition)
#
# Nutrition is per 100 g under the keys the application stores on a card
# (app.services.items.nutrition); the meal plan's daily table counts a recipe
# only when all four values are known.
# ---------------------------------------------------------------------------
FOOD_TEMPLATES = [
    (
        'UHT Milk 3.2%',
        'Meadowlane',
        '2000000000015',
        'dairy',
        UOM_PIECE,
        1000,
        Decimal('4.50'),
        {'calories_kcal': 62, 'protein_g': 3.2, 'fat_g': 3.2, 'carbs_g': 4.8},
    ),
    (
        'Natural Yoghurt 400g',
        'Meadowlane',
        '2000000000022',
        'dairy',
        UOM_PIECE,
        400,
        Decimal('5.20'),
        {'calories_kcal': 67, 'protein_g': 4.0, 'fat_g': 1.5, 'carbs_g': 7.5},
    ),
    (
        'Butter 82%',
        'Meadowlane',
        '2000000000039',
        'dairy',
        UOM_PIECE,
        200,
        Decimal('8.90'),
        {'calories_kcal': 748, 'protein_g': 0.5, 'fat_g': 82.0, 'carbs_g': 0.8},
    ),
    (
        'Gouda Cheese',
        'Meadowlane',
        '2000000000046',
        'cheese',
        UOM_PIECE,
        300,
        Decimal('12.50'),
        {'calories_kcal': 356, 'protein_g': 24.0, 'fat_g': 27.0, 'carbs_g': 1.3},
    ),
    (
        'Sour Cream 18%',
        'Meadowlane',
        '2000000000053',
        'dairy',
        UOM_PIECE,
        300,
        Decimal('4.10'),
        {'calories_kcal': 182, 'protein_g': 2.5, 'fat_g': 18.0, 'carbs_g': 3.4},
    ),
    (
        'Cottage Cheese',
        'Meadowlane',
        '2000000000060',
        'dairy',
        UOM_PIECE,
        200,
        Decimal('3.80'),
        {'calories_kcal': 125, 'protein_g': 9.0, 'fat_g': 7.0, 'carbs_g': 5.0},
    ),
    (
        'Lean Quark',
        'Meadowlane',
        '2000000000077',
        'dairy',
        UOM_PIECE,
        250,
        Decimal('5.50'),
        {'calories_kcal': 85, 'protein_g': 18.0, 'fat_g': 0.5, 'carbs_g': 3.5},
    ),
    (
        'Eggs',
        'Fellbrook Farms',
        '2000000000084',
        'eggs',
        UOM_PIECE,
        60,
        Decimal('0.90'),
        {'calories_kcal': 155, 'protein_g': 13.0, 'fat_g': 11.0, 'carbs_g': 1.1},
    ),
    (
        'Chicken Ham',
        'Fellbrook Farms',
        '2000000000091',
        'deli',
        UOM_KG,
        500,
        Decimal('24.90'),
        {'calories_kcal': 110, 'protein_g': 16.0, 'fat_g': 4.5, 'carbs_g': 1.0},
    ),
    (
        'Pork Frankfurters',
        'Fellbrook Farms',
        '2000000000107',
        'deli',
        UOM_PACK,
        500,
        Decimal('11.50'),
        {'calories_kcal': 253, 'protein_g': 12.0, 'fat_g': 22.0, 'carbs_g': 2.0},
    ),
    (
        'Smoked Sausage',
        'Fellbrook Farms',
        '2000000000114',
        'deli',
        UOM_PIECE,
        400,
        Decimal('9.80'),
        {'calories_kcal': 301, 'protein_g': 12.0, 'fat_g': 27.0, 'carbs_g': 3.0},
    ),
    (
        'Smoked Bacon',
        'Fellbrook Farms',
        '2000000000121',
        'pork',
        UOM_KG,
        500,
        Decimal('19.90'),
        {'calories_kcal': 393, 'protein_g': 12.0, 'fat_g': 38.0, 'carbs_g': 1.0},
    ),
    (
        'Chicken Breast Fillet',
        'Fellbrook Farms',
        '2000000000138',
        'poultry',
        UOM_KG,
        600,
        Decimal('22.50'),
        {'calories_kcal': 110, 'protein_g': 23.0, 'fat_g': 1.2, 'carbs_g': 0.0},
    ),
    (
        'Smoked Salmon',
        'Bluewater',
        '2000000000145',
        'fish',
        UOM_PIECE,
        150,
        Decimal('18.90'),
        {'calories_kcal': 196, 'protein_g': 20.0, 'fat_g': 13.0, 'carbs_g': 0.0},
    ),
    (
        'Mayonnaise',
        'Harvest Row',
        '2000000000152',
        'sauces',
        UOM_PIECE,
        300,
        Decimal('6.50'),
        {'calories_kcal': 714, 'protein_g': 1.0, 'fat_g': 79.0, 'carbs_g': 1.0},
    ),
    (
        'Tomato Ketchup',
        'Harvest Row',
        '2000000000169',
        'sauces',
        UOM_PIECE,
        500,
        Decimal('8.90'),
        {'calories_kcal': 112, 'protein_g': 1.0, 'fat_g': 0.1, 'carbs_g': 26.0},
    ),
    (
        'Orange Juice NFC',
        'Orchard & Oak',
        '2000000000176',
        'drinks',
        UOM_PIECE,
        1000,
        Decimal('7.50'),
        {'calories_kcal': 45, 'protein_g': 0.7, 'fat_g': 0.2, 'carbs_g': 10.0},
    ),
    (
        'Chocolate Milk Drink',
        'Meadowlane',
        '2000000000183',
        'drinks',
        UOM_PIECE,
        500,
        Decimal('4.20'),
        {'calories_kcal': 84, 'protein_g': 3.2, 'fat_g': 1.5, 'carbs_g': 14.0},
    ),
    (
        'Classic Hummus',
        'Green Acre',
        '2000000000190',
        'sauces',
        UOM_PIECE,
        200,
        Decimal('6.80'),
        {'calories_kcal': 215, 'protein_g': 7.0, 'fat_g': 14.0, 'carbs_g': 14.0},
    ),
    (
        'Red Pesto',
        'Harvest Row',
        '2000000000206',
        'sauces',
        UOM_PIECE,
        190,
        Decimal('14.90'),
        {'calories_kcal': 267, 'protein_g': 3.0, 'fat_g': 25.0, 'carbs_g': 5.0},
    ),
    (
        'Carrots',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        100,
        Decimal('0.35'),
        {'calories_kcal': 41, 'protein_g': 0.9, 'fat_g': 0.2, 'carbs_g': 10.0},
    ),
    (
        'Broccoli',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        400,
        Decimal('5.90'),
        {'calories_kcal': 34, 'protein_g': 2.8, 'fat_g': 0.4, 'carbs_g': 7.0},
    ),
    (
        'Cherry Tomatoes',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_KG,
        500,
        Decimal('8.90'),
        {'calories_kcal': 18, 'protein_g': 0.9, 'fat_g': 0.2, 'carbs_g': 3.9},
    ),
    (
        'Cucumber',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        300,
        Decimal('3.20'),
        {'calories_kcal': 16, 'protein_g': 0.7, 'fat_g': 0.1, 'carbs_g': 3.6},
    ),
    (
        'Fuji Apples',
        'Green Acre',
        None,
        'fresh_fruits',
        UOM_KG,
        1000,
        Decimal('6.50'),
        {'calories_kcal': 52, 'protein_g': 0.3, 'fat_g': 0.2, 'carbs_g': 14.0},
    ),
    (
        'Green Grapes',
        'Green Acre',
        None,
        'fresh_fruits',
        UOM_KG,
        500,
        Decimal('9.90'),
        {'calories_kcal': 69, 'protein_g': 0.7, 'fat_g': 0.2, 'carbs_g': 18.0},
    ),
    (
        'Strawberries',
        'Green Acre',
        None,
        'fresh_fruits',
        UOM_KG,
        500,
        Decimal('14.90'),
        {'calories_kcal': 32, 'protein_g': 0.7, 'fat_g': 0.3, 'carbs_g': 7.7},
    ),
    (
        'Bananas',
        'Green Acre',
        None,
        'fresh_fruits',
        UOM_KG,
        1000,
        Decimal('5.90'),
        {'calories_kcal': 89, 'protein_g': 1.1, 'fat_g': 0.3, 'carbs_g': 23.0},
    ),
    (
        'Vanilla Ice Cream',
        'Northwind Frozen',
        '2000000000299',
        'ice_cream',
        UOM_PIECE,
        500,
        Decimal('11.90'),
        {'calories_kcal': 207, 'protein_g': 3.5, 'fat_g': 11.0, 'carbs_g': 24.0},
    ),
    (
        'Frozen Pepperoni Pizza',
        'Northwind Frozen',
        '2000000000305',
        'frozen_pizza',
        UOM_PIECE,
        350,
        Decimal('13.50'),
        {'calories_kcal': 266, 'protein_g': 11.0, 'fat_g': 12.0, 'carbs_g': 28.0},
    ),
    (
        'Potato and Cheese Dumplings',
        'Northwind Frozen',
        '2000000000312',
        'frozen_meals',
        UOM_PACK,
        600,
        Decimal('9.50'),
        {'calories_kcal': 196, 'protein_g': 5.0, 'fat_g': 7.0, 'carbs_g': 28.0},
    ),
    (
        'Fish Fingers',
        'Bluewater',
        '2000000000329',
        'frozen_meals',
        UOM_PACK,
        400,
        Decimal('12.90'),
        {'calories_kcal': 215, 'protein_g': 10.0, 'fat_g': 10.0, 'carbs_g': 22.0},
    ),
    (
        'Frozen Mixed Vegetables',
        'Northwind Frozen',
        '2000000000336',
        'frozen_vegetables',
        UOM_PACK,
        750,
        Decimal('5.90'),
        {'calories_kcal': 35, 'protein_g': 2.0, 'fat_g': 0.5, 'carbs_g': 5.0},
    ),
    (
        'Frozen Green Peas',
        'Northwind Frozen',
        '2000000000343',
        'frozen_vegetables',
        UOM_PACK,
        450,
        Decimal('4.80'),
        {'calories_kcal': 81, 'protein_g': 5.0, 'fat_g': 0.4, 'carbs_g': 14.0},
    ),
    (
        'Frozen Chips',
        'Northwind Frozen',
        '2000000000350',
        'frozen_vegetables',
        UOM_PACK,
        750,
        Decimal('8.90'),
        {'calories_kcal': 152, 'protein_g': 2.5, 'fat_g': 5.0, 'carbs_g': 24.0},
    ),
    (
        'Frozen Blueberries',
        'Northwind Frozen',
        '2000000000367',
        'frozen_fruits',
        UOM_PACK,
        400,
        Decimal('9.50'),
        {'calories_kcal': 57, 'protein_g': 0.7, 'fat_g': 0.3, 'carbs_g': 14.0},
    ),
    (
        'Frozen Sour Cherries',
        'Northwind Frozen',
        '2000000000374',
        'frozen_fruits',
        UOM_PACK,
        500,
        Decimal('7.90'),
        {'calories_kcal': 50, 'protein_g': 1.0, 'fat_g': 0.3, 'carbs_g': 12.0},
    ),
    (
        'Minced Pork',
        'Fellbrook Farms',
        '2000000000381',
        'pork',
        UOM_KG,
        500,
        Decimal('16.90'),
        {'calories_kcal': 242, 'protein_g': 15.0, 'fat_g': 19.0, 'carbs_g': 0.0},
    ),
    (
        'Spaghetti 500g',
        'Harvest Row',
        '2000000000398',
        'pasta',
        UOM_PIECE,
        500,
        Decimal('5.90'),
        {'calories_kcal': 371, 'protein_g': 13.0, 'fat_g': 1.5, 'carbs_g': 75.0},
    ),
    (
        'Penne Pasta',
        'Harvest Row',
        '2000000000404',
        'pasta',
        UOM_PIECE,
        500,
        Decimal('5.90'),
        {'calories_kcal': 371, 'protein_g': 13.0, 'fat_g': 1.5, 'carbs_g': 75.0},
    ),
    (
        'Fusilli Pasta',
        'Harvest Row',
        '2000000000411',
        'pasta',
        UOM_PIECE,
        500,
        Decimal('5.90'),
        {'calories_kcal': 371, 'protein_g': 13.0, 'fat_g': 1.5, 'carbs_g': 75.0},
    ),
    (
        'Jasmine Rice 1kg',
        'Harvest Row',
        '2000000000428',
        'rice_grains',
        UOM_PIECE,
        1000,
        Decimal('9.90'),
        {'calories_kcal': 348, 'protein_g': 7.0, 'fat_g': 0.5, 'carbs_g': 78.0},
    ),
    (
        'Buckwheat Groats',
        'Harvest Row',
        '2000000000435',
        'rice_grains',
        UOM_PIECE,
        500,
        Decimal('5.50'),
        {'calories_kcal': 343, 'protein_g': 12.0, 'fat_g': 3.0, 'carbs_g': 62.0},
    ),
    (
        'Rolled Oats',
        'Harvest Row',
        '2000000000442',
        'dry_products',
        UOM_PIECE,
        500,
        Decimal('4.50'),
        {'calories_kcal': 379, 'protein_g': 13.0, 'fat_g': 7.0, 'carbs_g': 68.0},
    ),
    (
        'Fruit Muesli',
        'Harvest Row',
        '2000000000459',
        'dry_products',
        UOM_PIECE,
        400,
        Decimal('8.90'),
        {'calories_kcal': 398, 'protein_g': 9.0, 'fat_g': 9.0, 'carbs_g': 67.0},
    ),
    (
        'Corn Flakes',
        'Harvest Row',
        '2000000000466',
        'dry_products',
        UOM_PIECE,
        375,
        Decimal('11.90'),
        {'calories_kcal': 361, 'protein_g': 6.0, 'fat_g': 1.0, 'carbs_g': 84.0},
    ),
    (
        'Wheat Flour Type 550',
        'Harvest Row',
        '2000000000473',
        'flours_sugars',
        UOM_PIECE,
        1000,
        Decimal('3.90'),
        {'calories_kcal': 341, 'protein_g': 10.0, 'fat_g': 1.0, 'carbs_g': 72.0},
    ),
    (
        'Sugar 1kg',
        'Harvest Row',
        '2000000000480',
        'flours_sugars',
        UOM_PIECE,
        1000,
        Decimal('4.50'),
        {'calories_kcal': 387, 'protein_g': 0.0, 'fat_g': 0.0, 'carbs_g': 100.0},
    ),
    (
        'Salt',
        'Saltmill',
        '2000000000497',
        'spices_herbs',
        UOM_PIECE,
        1000,
        Decimal('2.50'),
        None,
    ),
    (
        'Black Pepper',
        'Saltmill',
        '2000000000503',
        'spices_herbs',
        UOM_PIECE,
        40,
        Decimal('5.90'),
        None,
    ),
    (
        'Dried Oregano',
        'Saltmill',
        '2000000000510',
        'spices_herbs',
        UOM_PIECE,
        15,
        Decimal('4.50'),
        None,
    ),
    (
        'Dried Basil',
        'Saltmill',
        '2000000000527',
        'spices_herbs',
        UOM_PIECE,
        10,
        Decimal('3.90'),
        None,
    ),
    (
        'Granulated Garlic',
        'Saltmill',
        '2000000000534',
        'spices_herbs',
        UOM_PIECE,
        25,
        Decimal('4.20'),
        None,
    ),
    (
        'Extra Virgin Olive Oil',
        'Harvest Row',
        '2000000000541',
        'oils_vinegars',
        UOM_PIECE,
        750,
        Decimal('24.90'),
        {'calories_kcal': 884, 'protein_g': 0.0, 'fat_g': 100.0, 'carbs_g': 0.0},
    ),
    (
        'Sunflower Oil',
        'Harvest Row',
        '2000000000558',
        'oils_vinegars',
        UOM_PIECE,
        1000,
        Decimal('9.90'),
        {'calories_kcal': 884, 'protein_g': 0.0, 'fat_g': 100.0, 'carbs_g': 0.0},
    ),
    (
        'Tomato Passata',
        'Harvest Row',
        '2000000000565',
        'cans_jars',
        UOM_PIECE,
        700,
        Decimal('7.90'),
        {'calories_kcal': 32, 'protein_g': 1.5, 'fat_g': 0.2, 'carbs_g': 5.5},
    ),
    (
        'Peeled Tomatoes 400g',
        'Harvest Row',
        '2000000000572',
        'cans_jars',
        UOM_PIECE,
        400,
        Decimal('6.50'),
        {'calories_kcal': 26, 'protein_g': 1.2, 'fat_g': 0.2, 'carbs_g': 4.0},
    ),
    (
        'Canned Chickpeas',
        'Harvest Row',
        '2000000000589',
        'canned_goods',
        UOM_PIECE,
        400,
        Decimal('4.90'),
        {'calories_kcal': 164, 'protein_g': 9.0, 'fat_g': 2.6, 'carbs_g': 27.0},
    ),
    (
        'Canned White Beans',
        'Harvest Row',
        '2000000000596',
        'canned_goods',
        UOM_PIECE,
        400,
        Decimal('4.50'),
        {'calories_kcal': 139, 'protein_g': 9.0, 'fat_g': 0.5, 'carbs_g': 25.0},
    ),
    (
        'Canned Sweetcorn',
        'Harvest Row',
        '2000000000602',
        'canned_goods',
        UOM_PIECE,
        340,
        Decimal('3.90'),
        {'calories_kcal': 96, 'protein_g': 3.0, 'fat_g': 1.5, 'carbs_g': 19.0},
    ),
    (
        'Tuna in Oil',
        'Bluewater',
        '2000000000619',
        'canned_goods',
        UOM_PIECE,
        160,
        Decimal('8.50'),
        {'calories_kcal': 198, 'protein_g': 26.0, 'fat_g': 9.0, 'carbs_g': 0.0},
    ),
    (
        'Chicken Stock',
        'Harvest Row',
        '2000000000626',
        'dry_products',
        UOM_PIECE,
        1000,
        Decimal('5.50'),
        None,
    ),
    (
        'Earl Grey Tea',
        'Orchard & Oak',
        '2000000000633',
        'tea_coffee',
        UOM_PIECE,
        50,
        Decimal('8.90'),
        None,
    ),
    (
        'Ground Coffee',
        'Orchard & Oak',
        '2000000000640',
        'tea_coffee',
        UOM_PIECE,
        250,
        Decimal('19.90'),
        None,
    ),
    (
        'Coffee Beans',
        'Orchard & Oak',
        '2000000000657',
        'tea_coffee',
        UOM_PIECE,
        1000,
        Decimal('39.90'),
        None,
    ),
    (
        'Strawberry Jam',
        'Orchard & Oak',
        '2000000000664',
        'sweets',
        UOM_PIECE,
        350,
        Decimal('6.50'),
        {'calories_kcal': 264, 'protein_g': 0.5, 'fat_g': 0.1, 'carbs_g': 65.0},
    ),
    (
        'Peanut Butter',
        'Orchard & Oak',
        '2000000000671',
        'sweets',
        UOM_PIECE,
        250,
        Decimal('12.90'),
        {'calories_kcal': 588, 'protein_g': 25.0, 'fat_g': 50.0, 'carbs_g': 20.0},
    ),
    (
        'Dark Chocolate 85%',
        'Orchard & Oak',
        '2000000000688',
        'sweets',
        UOM_PIECE,
        100,
        Decimal('9.90'),
        {'calories_kcal': 598, 'protein_g': 8.0, 'fat_g': 44.0, 'carbs_g': 39.0},
    ),
    (
        'Salted Potato Crisps',
        'Orchard & Oak',
        '2000000000695',
        'snacks',
        UOM_PIECE,
        165,
        Decimal('7.90'),
        {'calories_kcal': 536, 'protein_g': 4.0, 'fat_g': 35.0, 'carbs_g': 53.0},
    ),
    (
        'Rice Cakes',
        'Harvest Row',
        '2000000000701',
        'snacks',
        UOM_PACK,
        120,
        Decimal('4.50'),
        {'calories_kcal': 387, 'protein_g': 7.0, 'fat_g': 2.0, 'carbs_g': 82.0},
    ),
    (
        'Butter Biscuits',
        'Orchard & Oak',
        '2000000000718',
        'snacks',
        UOM_PACK,
        200,
        Decimal('5.90'),
        {'calories_kcal': 454, 'protein_g': 6.0, 'fat_g': 17.0, 'carbs_g': 71.0},
    ),
    (
        'Soy Sauce',
        'Harvest Row',
        '2000000000725',
        'oils_vinegars',
        UOM_PIECE,
        250,
        Decimal('11.50'),
        {'calories_kcal': 53, 'protein_g': 8.0, 'fat_g': 0.0, 'carbs_g': 5.0},
    ),
    (
        'Tomato Paste',
        'Harvest Row',
        '2000000000732',
        'cans_jars',
        UOM_PIECE,
        170,
        Decimal('3.20'),
        {'calories_kcal': 55, 'protein_g': 3.0, 'fat_g': 0.3, 'carbs_g': 9.0},
    ),
    (
        'Potato Starch',
        'Harvest Row',
        '2000000000749',
        'flours_sugars',
        UOM_PIECE,
        500,
        Decimal('3.20'),
        {'calories_kcal': 341, 'protein_g': 0.5, 'fat_g': 0.0, 'carbs_g': 85.0},
    ),
    (
        'Baking Powder',
        'Harvest Row',
        '2000000000756',
        'dry_products',
        UOM_PIECE,
        50,
        Decimal('2.90'),
        None,
    ),
    (
        'Dry Yeast',
        'Harvest Row',
        '2000000000763',
        'dry_products',
        UOM_PACK,
        14,
        Decimal('3.50'),
        None,
    ),
    (
        'Vanilla Sugar',
        'Harvest Row',
        '2000000000770',
        'flours_sugars',
        UOM_PACK,
        32,
        Decimal('3.20'),
        None,
    ),
    (
        'Ground Cinnamon',
        'Saltmill',
        '2000000000787',
        'spices_herbs',
        UOM_PIECE,
        20,
        Decimal('4.80'),
        None,
    ),
    (
        'Sweet Paprika',
        'Saltmill',
        '2000000000794',
        'spices_herbs',
        UOM_PIECE,
        30,
        Decimal('3.90'),
        None,
    ),
    (
        'Curry Powder',
        'Saltmill',
        '2000000000800',
        'spices_herbs',
        UOM_PIECE,
        25,
        Decimal('4.50'),
        None,
    ),
    (
        'Ground Ginger',
        'Saltmill',
        '2000000000817',
        'spices_herbs',
        UOM_PIECE,
        20,
        Decimal('5.20'),
        None,
    ),
    (
        'Wildflower Honey',
        'Orchard & Oak',
        '2000000000824',
        'sweets',
        UOM_PIECE,
        1000,
        Decimal('19.90'),
        {'calories_kcal': 304, 'protein_g': 0.3, 'fat_g': 0.0, 'carbs_g': 82.0},
    ),
    (
        'Walnuts',
        'Green Acre',
        '2000000000831',
        'snacks',
        UOM_PACK,
        200,
        Decimal('12.90'),
        {'calories_kcal': 654, 'protein_g': 15.0, 'fat_g': 65.0, 'carbs_g': 14.0},
    ),
    (
        'Almonds',
        'Green Acre',
        '2000000000848',
        'snacks',
        UOM_PACK,
        200,
        Decimal('18.90'),
        {'calories_kcal': 579, 'protein_g': 21.0, 'fat_g': 50.0, 'carbs_g': 22.0},
    ),
    (
        'Instant Tomato Soup',
        'Harvest Row',
        '2000000000855',
        'dry_products',
        UOM_PACK,
        85,
        Decimal('2.90'),
        None,
    ),
    (
        'Cocoa Powder',
        'Orchard & Oak',
        '2000000000862',
        'dry_products',
        UOM_PIECE,
        100,
        Decimal('6.90'),
        {'calories_kcal': 348, 'protein_g': 24.0, 'fat_g': 15.0, 'carbs_g': 36.0},
    ),
    (
        'Potatoes',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        150,
        Decimal('0.40'),
        {'calories_kcal': 77, 'protein_g': 2.0, 'fat_g': 0.1, 'carbs_g': 17.0},
    ),
    (
        'Onions',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        150,
        Decimal('0.50'),
        {'calories_kcal': 40, 'protein_g': 1.1, 'fat_g': 0.1, 'carbs_g': 9.3},
    ),
    (
        'Garlic',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        50,
        Decimal('1.20'),
        {'calories_kcal': 149, 'protein_g': 6.4, 'fat_g': 0.5, 'carbs_g': 33.0},
    ),
    (
        'Tomatoes',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        120,
        Decimal('1.10'),
        {'calories_kcal': 18, 'protein_g': 0.9, 'fat_g': 0.2, 'carbs_g': 3.9},
    ),
    (
        'Fresh Bell Peppers',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        160,
        Decimal('1.90'),
        {'calories_kcal': 31, 'protein_g': 1.0, 'fat_g': 0.3, 'carbs_g': 6.0},
    ),
    (
        'Mushrooms',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        20,
        Decimal('0.30'),
        {'calories_kcal': 22, 'protein_g': 3.1, 'fat_g': 0.3, 'carbs_g': 3.3},
    ),
    (
        'Ginger Root',
        'Green Acre',
        None,
        'fresh_vegetables',
        UOM_PIECE,
        100,
        Decimal('2.50'),
        {'calories_kcal': 80, 'protein_g': 1.8, 'fat_g': 0.8, 'carbs_g': 18.0},
    ),
    (
        'Lemons',
        'Green Acre',
        None,
        'fresh_fruits',
        UOM_PIECE,
        100,
        Decimal('1.00'),
        {'calories_kcal': 29, 'protein_g': 1.1, 'fat_g': 0.3, 'carbs_g': 9.3},
    ),
    (
        'Cream 30%',
        'Meadowlane',
        None,
        'dairy',
        UOM_PIECE,
        200,
        Decimal('4.20'),
        {'calories_kcal': 292, 'protein_g': 2.2, 'fat_g': 30.0, 'carbs_g': 3.1},
    ),
    (
        'Rice 1kg',
        'Harvest Row',
        None,
        'rice_grains',
        UOM_PIECE,
        1000,
        Decimal('6.50'),
        {'calories_kcal': 360, 'protein_g': 6.7, 'fat_g': 0.6, 'carbs_g': 79.0},
    ),
    (
        'Vegetable Oil',
        'Harvest Row',
        None,
        'oils_vinegars',
        UOM_PIECE,
        920,
        Decimal('9.50'),
        {'calories_kcal': 884, 'protein_g': 0.0, 'fat_g': 100.0, 'carbs_g': 0.0},
    ),
    (
        'Vinegar',
        'Harvest Row',
        None,
        'oils_vinegars',
        UOM_PIECE,
        500,
        Decimal('3.50'),
        {'calories_kcal': 18, 'protein_g': 0.0, 'fat_g': 0.0, 'carbs_g': 0.0},
    ),
    (
        'Mustard',
        'Harvest Row',
        None,
        'sauces',
        UOM_PIECE,
        200,
        Decimal('3.90'),
        {'calories_kcal': 66, 'protein_g': 4.4, 'fat_g': 4.0, 'carbs_g': 5.8},
    ),
    (
        'Still Water',
        'Bluewater',
        None,
        'drinks',
        UOM_PIECE,
        1500,
        Decimal('1.80'),
        {'calories_kcal': 0, 'protein_g': 0.0, 'fat_g': 0.0, 'carbs_g': 0.0},
    ),
]

#: What the household always has at home, by product name: (stock units on the
#: shelf, millilitres in one unit). The volume, beside the weight above, lets a
#: recipe line in grams, millilitres or spoons meet the stock. Meats beyond the
#: random draw and speciality sauces stay out, so a recipe has something to buy.
PANTRY_STAPLES: dict[str, tuple[int, int]] = {
    # Dairy and eggs
    'UHT Milk 3.2%': (4, 1000),
    'Natural Yoghurt 400g': (2, 390),
    'Butter 82%': (2, 210),
    'Sour Cream 18%': (2, 300),
    'Cream 30%': (2, 200),
    'Gouda Cheese': (1, 280),
    'Eggs': (12, 53),
    # Fresh produce
    'Potatoes': (16, 140),
    'Onions': (8, 170),
    'Carrots': (10, 100),
    'Garlic': (4, 60),
    'Tomatoes': (8, 130),
    'Fresh Bell Peppers': (4, 250),
    'Cucumber': (2, 300),
    'Mushrooms': (25, 40),
    'Ginger Root': (2, 100),
    'Lemons': (4, 100),
    # Dry goods
    'Wheat Flour Type 550': (2, 1600),
    'Potato Starch': (1, 650),
    'Sugar 1kg': (2, 1200),
    'Baking Powder': (2, 55),
    'Rice 1kg': (2, 1200),
    'Jasmine Rice 1kg': (1, 1200),
    'Spaghetti 500g': (2, 750),
    'Penne Pasta': (2, 1200),
    'Rolled Oats': (1, 1300),
    # Spices
    'Salt': (1, 830),
    'Black Pepper': (2, 80),
    'Sweet Paprika': (2, 65),
    'Curry Powder': (2, 50),
    'Ground Cinnamon': (1, 35),
    'Ground Ginger': (1, 40),
    'Granulated Garlic': (1, 40),
    'Dried Oregano': (1, 70),
    'Dried Basil': (1, 65),
    # Oils, sauces and liquids
    'Extra Virgin Olive Oil': (1, 820),
    'Sunflower Oil': (1, 1090),
    'Vegetable Oil': (1, 1000),
    'Vinegar': (1, 500),
    'Soy Sauce': (2, 250),
    'Mustard': (1, 180),
    'Mayonnaise': (1, 320),
    'Tomato Ketchup': (1, 440),
    'Tomato Passata': (3, 690),
    'Peeled Tomatoes 400g': (3, 400),
    'Tomato Paste': (2, 160),
    'Chicken Stock': (2, 1000),
    'Wildflower Honey': (1, 700),
    'Still Water': (6, 1500),
}

EQUIPMENT_TEMPLATES = [
    (
        'Dell Latitude 5540',
        'Dell',
        '2000000010014',
        'laptop',
        UOM_PIECE,
        Decimal('4200.00'),
        {'cpu': 'Intel i5-1345U', 'ram': '16GB', 'storage': '512GB SSD'},
    ),
    (
        'ThinkPad T14s Gen 4',
        'Lenovo',
        '2000000010021',
        'laptop',
        UOM_PIECE,
        Decimal('5800.00'),
        {'cpu': 'AMD Ryzen 7 PRO', 'ram': '32GB', 'storage': '1TB SSD'},
    ),
    (
        'MacBook Pro 14 M3',
        'Apple',
        '2000000010038',
        'laptop',
        UOM_PIECE,
        Decimal('9500.00'),
        {'cpu': 'Apple M3 Pro', 'ram': '18GB', 'storage': '512GB SSD'},
    ),
    (
        'HP EliteBook 840 G10',
        'HP',
        '2000000010045',
        'laptop',
        UOM_PIECE,
        Decimal('4600.00'),
        {'cpu': 'Intel i7-1365U', 'ram': '16GB', 'storage': '512GB SSD'},
    ),
    (
        'Dell OptiPlex 7010',
        'Dell',
        '2000000010052',
        'desktop',
        UOM_PIECE,
        Decimal('3200.00'),
        {'cpu': 'Intel i5-13500', 'ram': '16GB', 'storage': '512GB SSD'},
    ),
    (
        'HP ProDesk 400 G9',
        'HP',
        '2000000010069',
        'desktop',
        UOM_PIECE,
        Decimal('2800.00'),
        {'cpu': 'Intel i5-12500', 'ram': '8GB', 'storage': '256GB SSD'},
    ),
    (
        'Lenovo ThinkCentre M90q',
        'Lenovo',
        '2000000010076',
        'desktop',
        UOM_PIECE,
        Decimal('3600.00'),
        {'cpu': 'Intel i7-13700', 'ram': '16GB', 'storage': '1TB SSD'},
    ),
    (
        'Dell UltraSharp U2723QE',
        'Dell',
        '2000000010083',
        'monitor',
        UOM_PIECE,
        Decimal('2100.00'),
        {'size': '27"', 'resolution': '3840x2160', 'panel': 'IPS'},
    ),
    (
        'LG 27UK850-W',
        'LG',
        '2000000010090',
        'monitor',
        UOM_PIECE,
        Decimal('1600.00'),
        {'size': '27"', 'resolution': '3840x2160', 'panel': 'IPS'},
    ),
    (
        'Samsung Odyssey G5',
        'Samsung',
        '2000000010106',
        'monitor',
        UOM_PIECE,
        Decimal('1400.00'),
        {'size': '32"', 'resolution': '2560x1440', 'panel': 'VA'},
    ),
    (
        'iPhone 15 Pro',
        'Apple',
        '2000000010113',
        'phone',
        UOM_PIECE,
        Decimal('5200.00'),
        {'storage': '256GB', 'color': 'Natural Titanium'},
    ),
    (
        'Samsung Galaxy S24',
        'Samsung',
        '2000000010120',
        'phone',
        UOM_PIECE,
        Decimal('3800.00'),
        {'storage': '128GB', 'color': 'Phantom Black'},
    ),
    (
        'iPad Air M2',
        'Apple',
        '2000000010137',
        'phone',
        UOM_PIECE,
        Decimal('3400.00'),
        {'storage': '128GB', 'color': 'Space Gray'},
    ),
    (
        'Cisco Catalyst 9200L',
        'Cisco',
        '2000000010144',
        'network_device',
        UOM_PIECE,
        Decimal('8500.00'),
        {'ports': '24x 1GbE', 'management': 'DNA Center'},
    ),
    (
        'Ubiquiti UniFi USW-Pro-48',
        'Ubiquiti',
        '2000000010151',
        'network_device',
        UOM_PIECE,
        Decimal('3200.00'),
        {'ports': '48x 1GbE + 4x 10GbE'},
    ),
    (
        'TP-Link TL-SG3428',
        'TP-Link',
        '2000000010168',
        'network_device',
        UOM_PIECE,
        Decimal('950.00'),
        {'ports': '24x 1GbE + 4x SFP'},
    ),
    (
        'Cisco Meraki MR46',
        'Cisco',
        '2000000010175',
        'network_device',
        UOM_PIECE,
        Decimal('2800.00'),
        {'standard': 'Wi-Fi 6', 'speed': 'AX5400'},
    ),
    (
        'Logitech MX Keys S',
        'Logitech',
        '2000000010182',
        'peripheral',
        UOM_PIECE,
        Decimal('450.00'),
        {'type': 'Mechanical', 'layout': 'US'},
    ),
    (
        'Logitech MX Master 3S',
        'Logitech',
        '2000000010199',
        'peripheral',
        UOM_PIECE,
        Decimal('400.00'),
        {'dpi': 8000, 'buttons': 7},
    ),
    (
        'Logitech C920 HD Pro',
        'Logitech',
        '2000000010205',
        'peripheral',
        UOM_PIECE,
        Decimal('350.00'),
        {'resolution': '1080p', 'fps': 30},
    ),
    (
        'Jabra Evolve2 65',
        'Jabra',
        '2000000010212',
        'peripheral',
        UOM_PIECE,
        Decimal('650.00'),
        {'type': 'Headset', 'connection': 'Bluetooth'},
    ),
    (
        'Dell PowerEdge R750',
        'Dell',
        '2000000010229',
        'server',
        UOM_PIECE,
        Decimal('28000.00'),
        {'cpu': 'Intel Xeon Silver 4314', 'ram': '64GB', 'storage': '2x 480GB SSD'},
    ),
    (
        'HPE ProLiant DL380 Gen10',
        'HPE',
        '2000000010236',
        'server',
        UOM_PIECE,
        Decimal('32000.00'),
        {'cpu': 'Intel Xeon Gold 5318Y', 'ram': '128GB', 'storage': '4x 960GB SSD'},
    ),
    (
        'Supermicro SYS-1029U',
        'Supermicro',
        '2000000010243',
        'server',
        UOM_PIECE,
        Decimal('18000.00'),
        {'cpu': 'Intel Xeon Silver 4214', 'ram': '96GB', 'storage': '2x 1TB SSD'},
    ),
    (
        'APC Smart-UPS 3000VA',
        'APC',
        '2000000010250',
        'other_equipment',
        UOM_PIECE,
        Decimal('4200.00'),
        {'capacity': '3000VA/2700W', 'runtime': '~15min at full load'},
    ),
    (
        'Rack 42U Open Frame',
        'Rittal',
        '2000000010267',
        'other_equipment',
        UOM_PIECE,
        Decimal('2800.00'),
        {'size': '42U', 'width': '19 inch'},
    ),
]

# Every party the demo trades with: suppliers, equipment manufacturers, customers.
DEMO_PARTNERS = [
    # Contact details use domains and number ranges reserved for documentation
    # (RFC 2606, Ofcom drama range), so nothing reaches a real mailbox or phone.
    (
        'Eurodata Systems',
        'SUPPLIER',
        'SUP-001',
        'orders@eurodata.example.com',
        '+44 20 7946 0101',
    ),
    (
        'Northgate IT Distribution',
        'SUPPLIER',
        'ITD-002',
        'sales@northgate-it.example.com',
        '+44 20 7946 0102',
    ),
    (
        'TechSupply Europe',
        'SUPPLIER',
        'TSE-003',
        'orders@techsupply.example.net',
        '+44 20 7946 0103',
    ),
    (
        'Freshfield Wholesale',
        'SUPPLIER',
        'FFD-004',
        'orders@freshfield.example.com',
        '+44 20 7946 0104',
    ),
    (
        'Bulkline Cash & Carry',
        'SUPPLIER',
        'MCC-005',
        'b2b@bulkline.example.com',
        '+44 20 7946 0105',
    ),
    (
        'Cornerstore Deliveries',
        'SUPPLIER',
        'ZAB-006',
        'deliveries@cornerstore.example.com',
        '+44 20 7946 0106',
    ),
    # The manufacturers really make the seeded hardware, so naming them is
    # descriptive; suppliers and customers, who trade with us, are invented.
    (
        'Cisco Systems',
        'MANUFACTURER',
        'CSC-007',
        'enterprise@cisco.example.com',
        '+44 20 7946 0107',
    ),
    (
        'Dell Technologies',
        'MANUFACTURER',
        'DLL-008',
        'enterprise@dell.example.com',
        '+44 20 7946 0108',
    ),
    (
        'Hewlett Packard Enterprise',
        'MANUFACTURER',
        'HPE-009',
        'sales@hpe.example.com',
        '+44 20 7946 0109',
    ),
    (
        'Apple',
        'MANUFACTURER',
        'APL-010',
        'business@apple.example.com',
        '+44 20 7946 0110',
    ),
    # Customers: without one a delivery's partner picker is empty and the whole
    # outbound half of the app is unreachable.
    (
        'Harper Catering',
        'CUSTOMER',
        'CUS-011',
        'orders@harpercatering.example.com',
        '+44 20 7946 0111',
    ),
    (
        'Officeworks Services',
        'CUSTOMER',
        'CUS-012',
        'office@officeworks.example.net',
        '+44 20 7946 0112',
    ),
]


# ---------------------------------------------------------------------------
# Hierarchy definition
# ---------------------------------------------------------------------------
#: Where goods stand ready for a customer, whatever zone they are kept in.
DISPATCH_ZONE = 'Dispatch'
DISPATCH_SHELF = 'Dispatch Shelf'

FOOD_HIERARCHY = [
    (
        'Main Warehouse',
        None,
        'STORAGE_ROOM',
        None,
        {
            'Cold Storage': (
                'FRIDGE',
                'EXPIRY',
                'food',
                [
                    ('Fridge A', ['Fridge A - Top Shelf', 'Fridge A - Door']),
                    'Fridge B',
                    'Fridge C',
                    'Walk-in Cooler',
                ],
            ),
            'Freezer Zone': (
                'FREEZER',
                'FREEZING',
                'food',
                [
                    'Freezer 1',
                    'Freezer 2',
                    'Chest Freezer',
                ],
            ),
        },
    ),
    (
        'Pantry Building',
        None,
        'STORAGE_ROOM',
        None,
        {
            'Dry Goods': (
                'PANTRY',
                'EXPIRY',
                'food',
                [
                    'Shelf A - Top',
                    'Shelf A - Middle',
                    'Shelf A - Bottom',
                    'Shelf B - Top',
                    'Shelf B - Middle',
                    'Shelf B - Bottom',
                ],
            ),
            'Beverages': (
                'PANTRY',
                'STOCK',
                'food',
                [
                    'Beverage Rack 1',
                    'Beverage Rack 2',
                ],
            ),
            DISPATCH_ZONE: ('PANTRY', 'STOCK', 'food', [DISPATCH_SHELF]),
        },
    ),
]

EQUIPMENT_HIERARCHY = [
    (
        'Office Building',
        None,
        'STORAGE_ROOM',
        'equipment',
        {
            'Server Room': (
                'SERVER_ROOM',
                'STOCK',
                'equipment',
                [
                    'Server Rack A',
                    'Server Rack B',
                    'UPS Bay',
                    'Patch Panel',
                ],
            ),
            'IT Workshop': (
                'IT_STORAGE',
                'STOCK',
                'equipment',
                [
                    'Workshop Shelf 1',
                    'Workshop Shelf 2',
                    'Spare Parts Bin',
                ],
            ),
            'Workstations': (
                'IT_STORAGE',
                'STOCK',
                'equipment',
                [
                    'Floor 1 - Row A',
                    'Floor 1 - Row B',
                    'Floor 2 - Row A',
                    'Floor 2 - Row B',
                ],
            ),
        },
    ),
]


def _resolve_uom_ids(db):
    """Map UoM symbols to live IDs — the base seed owns the real UUIDs."""
    from app.models.uom import Uom

    symbols = {UOM_PIECE, UOM_GRAM, UOM_KG, UOM_LITER, UOM_ML, UOM_PACK}
    # System units only: a public demo visitor's unit with the same symbol is theirs.
    found = dict(
        db.query(Uom.symbol, Uom.id)
        .filter(Uom.symbol.in_(symbols), Uom.organization_id.is_(None))
        .all()
    )
    missing = symbols - found.keys()
    if missing:
        raise RuntimeError(f'UoMs not found: {sorted(missing)} — run base seed first')
    return found


# Storage types the demo hierarchy needs but no seed profile provides.
DEMO_STORAGE_TYPES = [
    (
        'SERVER_ROOM',
        'Server Room',
        'NONE',
        ['serial_number', 'manufacturer', 'model', 'ip_address', 'equipment_status'],
        'server',
    ),
    (
        'IT_STORAGE',
        'IT Storage / Warehouse',
        'NONE',
        ['serial_number', 'manufacturer', 'model', 'equipment_status'],
        'warehouse',
    ),
]


def _ensure_storage_types(db, org_id):
    """Create demo-only storage types if missing; return {type_code: id}.

    Reads this organization's and global types only: across the instance a shared
    code such as SHELF would resolve to another organization's row.
    """
    from sqlalchemy import or_

    from app.models.storage_type import StorageType

    visible = or_(
        StorageType.organization_id == org_id, StorageType.organization_id.is_(None)
    )
    for code, name, behavior, context_schema, icon in DEMO_STORAGE_TYPES:
        existing = (
            db.query(StorageType.id)
            .filter(StorageType.type_code == code, visible)
            .first()
        )
        if existing:
            continue
        db.add(
            StorageType(
                id=uuid.uuid4(),
                organization_id=org_id,
                name=name,
                type_code=code,
                behavior_mode=behavior,
                context_schema=context_schema,
                field_definitions=[],
                icon=icon,
                is_system=True,
            )
        )
    db.flush()
    # The organization's own type wins over a global one with the same code.
    rows = db.query(StorageType.type_code, StorageType.id, StorageType.organization_id)
    found = {}
    for code, type_id, owner in rows.filter(visible).all():
        if owner is not None or code not in found:
            found[code] = type_id
    return found


class SeedCategoriesMissingError(RuntimeError):
    """The shelf a template was going to be filed on does not exist.

    Raised because an item with no category and no module namespace is a record
    neither list owns.
    """


#: The tag on the equipment module's categories. All others are the food
#: catalogue's, tagged or not: the food profile tags by storage context.
_EQUIPMENT_CATALOGUE_TAG = 'equipment'


def _resolve_category_ids(db, org_id, *, catalogue='food'):
    """Map category codes (lowercased) to live IDs, for one organization.

    Reads the organization's own categories and the global ones; where a code is
    in both, the organization's row wins, as on every write path.

    ``catalogue`` picks one of two that share codes ('other'): the equipment one
    is the tagged side, the food one everything else.
    """
    from app.models.category import Category

    if catalogue == 'equipment':
        catalogue_filter = Category.context_tag == _EQUIPMENT_CATALOGUE_TAG
    else:
        catalogue_filter = or_(
            Category.context_tag.is_(None),
            Category.context_tag != _EQUIPMENT_CATALOGUE_TAG,
        )

    rows = (
        db.query(Category.code, Category.id, Category.organization_id)
        .filter(
            or_(
                Category.organization_id == org_id,
                Category.organization_id.is_(None),
            ),
            Category.code.isnot(None),
            catalogue_filter,
        )
        .all()
    )
    resolved: dict[str, uuid.UUID] = {}
    for code, cat_id, owner_id in rows:
        key = code.lower()
        if key not in resolved or owner_id is not None:
            resolved[key] = cat_id
    return resolved


def _ensure_module_catalogues(org_id):
    """Give the organization the start data the modules declare for it.

    The equipment catalogue (LAPTOP, SERVER, …) is copied per organization by the
    module's ``system_on_enable``, not by a seed profile, and nobody has been
    through onboarding when ``make db-seed-demo`` runs on a fresh install. This
    runs the same executor onboarding does (catalogue, default permissions, the
    module's ``on_enable``).

    No user is passed, so the module's default storage locations are skipped:
    the seed's ``Main Warehouse`` is that room, and a second would duplicate it.
    """
    from app.core.module_registry import module_registry
    from app.services.module_lifecycle_service import enable_modules_async

    module_registry.discover_modules()
    modules = [m for m in (module_registry.get('equipment'),) if m is not None]
    if not modules:
        print('  No equipment module registered — skipping its catalogue.')
        return

    async def _seed(adb):
        await enable_modules_async(modules, str(org_id), db=adb)
        await adb.commit()

    _run_on_own_engine(_seed)
    print(f'  Module catalogues: {", ".join(m.metadata.name for m in modules)}')
    print(
        '  Module default storage locations: not seeded — the seed builds its own '
        'hierarchy (Main Warehouse and its rooms).'
    )


def _require_categories(cat_ids, codes, *, what):
    """Every code the templates use has to name a live category.

    A missing one stops the run: filing under ``None`` would pass unnoticed.
    """
    missing = sorted({code for code in codes if not cat_ids.get(code)})
    if missing:
        raise SeedCategoriesMissingError(
            f'{what}: no category for {", ".join(missing)} in this '
            "organization's catalogue. This run has already applied the seed "
            "profiles and the modules' declared categories, so these codes "
            'are not declared anywhere — check the profile and the module '
            'metadata that are supposed to declare them, not the order of '
            'the setup commands.'
        )


def _create_hierarchy(db, org_id, created_by, hierarchy_def, type_ids):
    # Names belong to their parent: a root named Cold Storage is not the demo's
    # zone beneath Main Warehouse.
    existing = {
        (row[0], row[1]): row[2]
        for row in db.query(
            StorageLocation.name, StorageLocation.parent_id, StorageLocation.id
        )
        .filter(
            StorageLocation.organization_id == org_id,
        )
        .all()
    }
    locations = {}
    for site_name, _, site_type, site_tag, zones in hierarchy_def:
        if (site_name, None) in existing:
            site = db.get(StorageLocation, existing[site_name, None])
        else:
            site = StorageLocation(
                id=uuid.uuid4(),
                organization_id=org_id,
                name=site_name,
                storage_type_id=type_ids.get(site_type),
                usage=LocationUsage.INTERNAL,
                short_code=_short_code(db, org_id),
                context_tag=site_tag,
                created_by=created_by,
            )
            db.add(site)
            db.flush()
        locations[site_name] = site

        for zone_name, (zone_type, behavior, zone_tag, leaf_names) in zones.items():
            if (zone_name, site.id) in existing:
                zone = db.get(StorageLocation, existing[zone_name, site.id])
            else:
                zone = StorageLocation(
                    id=uuid.uuid4(),
                    organization_id=org_id,
                    parent_id=site.id,
                    name=zone_name,
                    storage_type_id=type_ids.get(zone_type),
                    behavior_mode=behavior,
                    usage=LocationUsage.INTERNAL,
                    short_code=_short_code(db, org_id),
                    context_tag=zone_tag,
                    created_by=created_by,
                )
                db.add(zone)
                db.flush()
            locations[f'{site_name}/{zone_name}'] = zone

            for leaf_entry in leaf_names:
                # A leaf may have children of its own: the tree has no floor (ADR-018).
                leaf_name, children = (
                    leaf_entry if isinstance(leaf_entry, tuple) else (leaf_entry, ())
                )
                leaf = _get_or_create(
                    db,
                    existing,
                    org_id=org_id,
                    created_by=created_by,
                    name=leaf_name,
                    parent_id=zone.id,
                    storage_type_id=type_ids.get(zone_type),
                    behavior=behavior,
                    context_tag=zone_tag,
                )
                path = f'{site_name}/{zone_name}/{leaf_name}'
                locations[path] = leaf
                for child_name in children:
                    child = _get_or_create(
                        db,
                        existing,
                        org_id=org_id,
                        created_by=created_by,
                        name=child_name,
                        parent_id=leaf.id,
                        storage_type_id=type_ids.get(zone_type),
                        behavior=behavior,
                        context_tag=zone_tag,
                    )
                    locations[f'{path}/{child_name}'] = child

    return locations


def _get_or_create(
    db,
    existing,
    *,
    org_id,
    created_by,
    name,
    parent_id,
    storage_type_id,
    behavior,
    context_tag,
):
    """Return the location called *name*, creating it under *parent_id* if new."""
    if (name, parent_id) in existing:
        return db.get(StorageLocation, existing[name, parent_id])
    node = StorageLocation(
        id=uuid.uuid4(),
        organization_id=org_id,
        parent_id=parent_id,
        name=name,
        storage_type_id=storage_type_id,
        behavior_mode=behavior,
        usage=LocationUsage.INTERNAL,
        short_code=_short_code(db, org_id),
        context_tag=context_tag,
        created_by=created_by,
    )
    db.add(node)
    db.flush()
    return node


def _create_food_templates(db, org_id, uom_ids):
    existing_barcodes = {
        row[0]
        for row in db.query(ProductTemplate.barcode)
        .filter(
            ProductTemplate.organization_id == org_id,
            ProductTemplate.barcode.isnot(None),
        )
        .all()
    }
    # A drawn code is salted past the one an earlier run gave the same product,
    # so a product without a fixed code is found again by its name.
    by_name = {
        t.name: t
        for t in db.query(ProductTemplate).filter(
            ProductTemplate.organization_id == org_id,
            ProductTemplate.name.in_([row[0] for row in FOOD_TEMPLATES if not row[2]]),
        )
    }
    templates = []
    for name, brand, barcode, cat_key, uom, weight, _price, nutrition in FOOD_TEMPLATES:
        if name in by_name:
            templates.append((by_name[name], cat_key))
            continue
        bc = barcode or _seeded_barcode(name, existing_barcodes)
        if bc in existing_barcodes:
            t = (
                db.query(ProductTemplate)
                .filter(
                    ProductTemplate.organization_id == org_id,
                    ProductTemplate.barcode == bc,
                )
                .first()
            )
            if t:
                templates.append((t, cat_key))
            continue
        # Every code handed out joins the draw, so none lands on a later fixed one.
        existing_barcodes.add(bc)
        t = ProductTemplate(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            brand=brand,
            barcode=bc,
            uom_id=uom_ids.get(uom),
            weight_value=float(weight),
            weight_uom_id=uom_ids.get(UOM_GRAM),
            meta_data={'nutrition': nutrition} if nutrition else None,
        )
        if name in PANTRY_STAPLES:
            t.volume_value = float(PANTRY_STAPLES[name][1])
            t.volume_uom_id = uom_ids.get(UOM_ML)
        db.add(t)
        templates.append((t, cat_key))
    db.flush()
    return templates


def _create_equipment_templates(db, org_id, uom_ids):
    existing_barcodes = {
        row[0]
        for row in db.query(ProductTemplate.barcode)
        .filter(
            ProductTemplate.organization_id == org_id,
            ProductTemplate.barcode.isnot(None),
        )
        .all()
    }
    templates = []
    for name, brand, barcode, cat_key, uom, _price, specs in EQUIPMENT_TEMPLATES:
        bc = barcode or _seeded_barcode(name, existing_barcodes)
        if bc in existing_barcodes:
            t = (
                db.query(ProductTemplate)
                .filter(
                    ProductTemplate.organization_id == org_id,
                    ProductTemplate.barcode == bc,
                )
                .first()
            )
            if t:
                templates.append((t, cat_key))
            continue
        # Every code handed out joins the draw, so none lands on a later fixed one.
        existing_barcodes.add(bc)
        t = ProductTemplate(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            brand=brand,
            barcode=bc,
            uom_id=uom_ids.get(uom),
            meta_data={'equipment': specs} if specs else None,
        )
        db.add(t)
        templates.append((t, cat_key))
    db.flush()
    return templates


def _create_partners(db, org_id, created_by):
    existing_codes = {
        row[0]
        for row in db.query(Partner.code)
        .filter(
            Partner.organization_id == org_id,
            Partner.code.isnot(None),
        )
        .all()
    }
    partners = []
    for name, ptype, code, email, phone in DEMO_PARTNERS:
        if code in existing_codes:
            continue
        p = Partner(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            code=code,
            type=ptype,
            email=email,
            phone=phone,
            created_by=created_by,
        )
        db.add(p)
        partners.append(p)
    db.flush()
    return partners


def _get_food_leaf_locations(locations):
    leaf_locs = []
    for _key, loc in locations.items():
        if loc.parent_id is not None and loc.context_tag == 'food':
            parent = None
            for _k2, l2 in locations.items():
                if l2.id == loc.parent_id:
                    parent = l2
                    break
            if parent and parent.parent_id is not None:
                leaf_locs.append(loc)
    return leaf_locs


def _get_equip_leaf_locations(locations):
    leaf_locs = []
    for _key, loc in locations.items():
        if loc.parent_id is not None and loc.context_tag == 'equipment':
            parent = None
            for _k2, l2 in locations.items():
                if l2.id == loc.parent_id:
                    parent = l2
                    break
            if parent and parent.parent_id is not None:
                leaf_locs.append(loc)
    return leaf_locs


def _uom_rounding_map(db) -> dict:
    """UoM id -> rounding, so seeded quantities honour the precision the API enforces."""
    from app.models.uom import Uom

    return dict(db.query(Uom.id, Uom.rounding).all())


def _anchor_records(db, org_id, records) -> None:
    """Give every group the seeded records stand in its anchor, before they are written.

    A record with a card names its group's anchor by foreign key, and the
    application creates anchors in the lock a write takes first
    (``core_api.stock.lock_async``). The bulk write here makes the same insert
    directly, on an organization nobody else is writing to.
    """
    from sqlalchemy.dialects.postgresql import insert

    from app.models.stock_anchor import StockAnchor

    groups = sorted({(r.template_id, r.storage_location_id) for r in records}, key=str)
    if not groups:
        return
    db.execute(
        insert(StockAnchor)
        .values(
            [
                {
                    'organization_id': org_id,
                    'product_template_id': template_id,
                    'storage_location_id': location_id,
                }
                for template_id, location_id in groups
            ]
        )
        .on_conflict_do_nothing(
            index_elements=[
                'organization_id',
                'product_template_id',
                'storage_location_id',
            ]
        )
    )


def _random_quantity(rounding: float | None) -> Decimal:
    """Random stock quantity valid for the UoM: a unit rounding to 1 or more holds
    whole numbers only, as the API enforces.
    """
    if rounding is not None and rounding >= 1:
        return Decimal(random.randint(1, 10))
    return Decimal(str(round(random.uniform(1, 10), 1)))


#: Which food zone a category is kept in, so the overview does not put chicken on
#: a dry-goods shelf. Categories not listed go to Dry Goods.
FOOD_ZONE_BY_CATEGORY = {
    **dict.fromkeys(
        (
            'dairy',
            'cheese',
            'eggs',
            'deli',
            'pork',
            'poultry',
            'fish',
            'sauces',
            'fresh_vegetables',
            'fresh_fruits',
        ),
        'Cold Storage',
    ),
    **dict.fromkeys(
        (
            'ice_cream',
            'frozen_pizza',
            'frozen_meals',
            'frozen_vegetables',
            'frozen_fruits',
        ),
        'Freezer Zone',
    ),
    'drinks': 'Beverages',
}


def _food_leaves_by_zone(locations, leaf_locs) -> dict[str, list]:
    """Group food leaves under the zone they belong to (Cold Storage, ...).

    A zone is the second level of the hierarchy, however deep the leaf sits.
    """
    by_id = {loc.id: loc for loc in locations.values()}
    zones: dict[str, list] = {}
    for leaf in leaf_locs:
        node = leaf
        while (
            node.parent_id is not None and by_id[node.parent_id].parent_id is not None
        ):
            node = by_id[node.parent_id]
        zones.setdefault(node.name, []).append(leaf)
    return zones


def _stock_the_pantry(db, org_id, templates, locations, cat_ids) -> set[uuid.UUID]:
    """One record of every staple, none near its date, beside the random draw.

    A staple that already has a record is left as it is. Returns the ids of the
    products stocked.
    """
    leaves_by_zone = _food_leaves_by_zone(
        locations, _get_food_leaf_locations(locations)
    )
    held = {
        template_id
        for (template_id,) in db.query(Item.template_id).filter(
            Item.organization_id == org_id
        )
    }
    currency = _org_currency(db, org_id)
    list_prices = {row[0]: row[6] for row in FOOD_TEMPLATES}
    records, chilled = [], []
    for template, cat_key in templates:
        if template.name not in PANTRY_STAPLES or template.id in held:
            continue
        zone = FOOD_ZONE_BY_CATEGORY.get(cat_key, 'Dry Goods')
        shelves = leaves_by_zone[zone]
        shelf = shelves[len(records) % len(shelves)]
        item = Item(
            id=uuid.uuid4(),
            organization_id=org_id,
            storage_location_id=shelf.id,
            category_id=cat_ids[cat_key],
            template_id=template.id,
            name=template.name,
            brand=template.brand,
            uom_id=template.uom_id,
            quantity=Decimal(PANTRY_STAPLES[template.name][0]),
            purchase_price=list_prices[template.name],
            currency=currency,
            expiry_date=(
                TODAY + timedelta(days=30 + len(records))
                if shelf.behavior_mode == 'EXPIRY'
                else None
            ),
            is_deleted=False,
        )
        records.append(item)
        if zone == 'Cold Storage':
            chilled.append(item)
    _date_the_arrivals(records, chilled)
    _anchor_records(db, org_id, records)
    db.add_all(records)
    db.flush()
    return {item.template_id for item in records}


def _create_food_items(
    db, org_id, created_by, templates, locations, target_count, cat_ids, staple_ids
):
    _require_categories(
        cat_ids, {cat_key for _t, cat_key in templates}, what='food items'
    )
    leaf_locs = _get_food_leaf_locations(locations)
    if not leaf_locs:
        return 0

    currency = _org_currency(db, org_id)

    items_created = 0
    roundings = _uom_rounding_map(db)
    # (item, behaviour of its place): expiry dates are handed out once all rows
    # exist, so the counts are exact.
    story_rows: list[tuple[Any, str]] = []
    chilled: list[Any] = []
    leaves_by_zone = _food_leaves_by_zone(locations, leaf_locs)
    list_prices = {row[0]: row[6] for row in FOOD_TEMPLATES}

    for _ in range(target_count):
        template, cat_key = random.choice(templates)
        zone = FOOD_ZONE_BY_CATEGORY.get(cat_key, 'Dry Goods')
        loc = random.choice(leaves_by_zone.get(zone) or leaf_locs)
        cat_id = cat_ids.get(cat_key)

        qty = _random_quantity(roundings.get(template.uom_id))
        variance = random.uniform(0.85, 1.15)
        purchase_price = round(list_prices[template.name] * Decimal(str(variance)), 2)

        item = Item(
            id=uuid.uuid4(),
            organization_id=org_id,
            storage_location_id=loc.id,
            category_id=cat_id,
            template_id=template.id,
            name=template.name,
            brand=template.brand,
            barcode=None,  # template owns the barcode; uq_items_org_barcode_active
            uom_id=template.uom_id,
            quantity=qty,
            purchase_price=purchase_price,
            currency=currency,
            expiry_date=None,  # handed out by _apply_expiry_story below
            is_deleted=False,
        )
        _anchor_records(db, org_id, [item])
        db.add(item)
        story_rows.append((item, loc.behavior_mode))
        if zone == 'Cold Storage':
            chilled.append(item)

        items_created += 1

    _apply_expiry_story(story_rows, chilled=chilled)
    _date_the_arrivals([item for item, _mode in story_rows], chilled)
    low_stock = _apply_low_stock_story(
        [item for item, _mode in story_rows if item.template_id not in staple_ids],
        templates,
    )
    print(
        f'  Story: {DEMO_STORY_EXPIRED} expired, '
        f'{DEMO_STORY_EXPIRING_SOON} expiring soon, {low_stock} below threshold'
    )
    db.flush()
    return items_created


def _date_the_arrivals(items: list[Any], chilled: list[Any]) -> None:
    """Spread the day each record arrived over the last ten weeks, without a random
    draw.

    Chilled food is days old, the pantry weeks; nothing arrived today, and an
    expired record arrived before it expired.
    """
    fresh = {id(item) for item in chilled}
    for index, item in enumerate(items):
        if id(item) in fresh:
            arrived = TODAY - timedelta(days=1 + index % 6)
        else:
            arrived = TODAY - timedelta(days=7 + index * 11 % 64)
        if item.expiry_date is not None:
            arrived = min(arrived, item.expiry_date - timedelta(days=3))
        item.added_date = arrived


def _create_equipment_items(
    db, org_id, created_by, templates, locations, uom_ids, cat_ids
):
    _require_categories(
        cat_ids, {cat_key for _t, cat_key in templates}, what='equipment items'
    )
    leaf_locs = _get_equip_leaf_locations(locations)
    if not leaf_locs:
        return 0

    currency = _org_currency(db, org_id)

    items_created = 0
    # Serials come off a counter: random six digits collide in roughly one run in
    # 250 (``uq_items_org_serial``), half-building a nightly demo rebuild.
    next_serial = 100000
    # Price and purchase date feed the fleet valuation and warranty column. A
    # fixed stride over three years puts a few assets past a three-year warranty
    # or inside the 30-day alert.
    catalogue_price = {row[0]: row[5] for row in EQUIPMENT_TEMPLATES}
    asset_index = 0

    for template, cat_key in templates:
        cat_id = cat_ids.get(cat_key)
        count = random.randint(1, 5)

        for _ in range(count):
            loc = random.choice(leaf_locs)
            serial = f'SN-{next_serial}'
            next_serial += 1

            # The seeder bypasses the service layer, so it fills the module
            # namespace and ``module_name`` itself (AGENTS.md §4,
            # app.services.items._module_owner); without them the core inventory
            # would offer to decrement an asset the equipment list cannot find.
            purchased = TODAY - timedelta(days=45 + (asset_index * 97) % 1100)
            asset_index += 1
            meta_data = {
                'equipment': {
                    'equipment_status': 'AVAILABLE',
                    'purchase_date': purchased.isoformat(),
                    'warranty_until': (purchased + timedelta(days=3 * 365)).isoformat(),
                }
            }

            item = Item(
                id=uuid.uuid4(),
                organization_id=org_id,
                storage_location_id=loc.id,
                category_id=cat_id,
                template_id=template.id,
                name=template.name,
                brand=template.brand,
                barcode=None,  # template owns the barcode; uq_items_org_barcode_active
                # The template's own unit, since the item guard refuses a record
                # contradicting its catalogue row; pieces only when it has none.
                uom_id=template.uom_id or uom_ids.get(UOM_PIECE),
                quantity=Decimal('1'),
                serial_number=serial,
                purchase_price=catalogue_price.get(template.name, Decimal('500.00')),
                currency=currency,
                added_date=purchased,
                # The asset timeline opens on ``created_at``: left at the reset,
                # "Asset created" would follow the seeded check-outs and repairs.
                created_at=datetime.combine(purchased, time(9), tzinfo=UTC),
                meta_data=meta_data,
                module_name=resolve_module_owner(meta_data),
                is_deleted=False,
            )
            _anchor_records(db, org_id, [item])
            db.add(item)

            items_created += 1

    db.flush()
    return items_created


def highest_document_seq(db, org_id, doc_type: str, year: int) -> int:
    """The highest sequence this organization already uses for a type and year.

    The seeder numbers documents itself: ``document_numbering_service`` is async
    and locks for gapless numbering, which demo data does not need. It does need
    free numbers (``uq_document_org_number``).

    Returns 0 when the pattern is free, so callers add their 1-based sequence.
    """
    prefix = f'{doc_type}/{year}/'
    taken = [
        int(number[len(prefix) :])
        for (number,) in db.query(Document.number)
        .filter(
            Document.organization_id == org_id,
            Document.number.like(f'{prefix}%'),
        )
        .all()
        if number[len(prefix) :].isdigit()
    ]
    return max(taken, default=0)


#: The seed marker, on lines' product snapshot, which no screen reads
#: (``external_reference`` is printed on the register and the document).
DOC_SEED_MARKER = f'{SEED_PREFIX}DOC'


def _seeded_document_ids(db, org_id) -> list:
    """Ids of the documents this seeder wrote for the organization.

    Older seeded documents carry the marker in ``external_reference``, which
    ``--clean`` has to find too.
    """
    by_line = (
        db.query(DocumentLine.document_id)
        .join(Document, Document.id == DocumentLine.document_id)
        .filter(
            Document.organization_id == org_id,
            DocumentLine.product_snapshot['seed'].astext == DOC_SEED_MARKER,
        )
    )
    by_reference = db.query(Document.id).filter(
        Document.organization_id == org_id,
        Document.external_reference == DOC_SEED_MARKER,
    )
    return [row[0] for row in by_line.union(by_reference).all()]


def _beside_the_first_shelf(locations, leaves):
    """The shelf beside the first one: a second stand the walk can reach.

    The pick path compares shelf numbers level by level and reads a missing level
    as no number, so a child of the first shelf would be walked before its
    parent; a sibling, also numbered, is not.
    """
    cold = _food_leaves_by_zone(locations, leaves).get('Cold Storage') or leaves
    first = leaves[0]
    return next(
        (loc for loc in cold if loc.id != first.id and loc.parent_id != first.id),
        first,
    )


def _add_the_demo_dispatches(add_doc, food, tax, locations, leaves, customers) -> list:
    """The five dispatches the demo register shows, drawn from two stands.

    The first is finished, two stay confirmed to pick (so Pick N selected can be
    tried), and the pair ``_walk_the_demo_dispatches`` walks is written CONFIRMED
    and finished after the receipts run. Each names a customer, as Duplicate and
    Create Return refuse a delivery without a partner. Returns the walked pair's
    ids.
    """
    customer = itertools.cycle(customers)
    first = leaves[0]
    beside = _beside_the_first_shelf(locations, leaves)
    add_doc(
        DocumentType.OUT,
        1,
        DocumentStatus.COMPLETED,
        4,
        # Food the receipts above land on this shelf, so the finished dispatch
        # has stock behind it whatever the random placement did.
        [(food[0], 12, tax), (food[2], 8, tax)],
        source=first,
        partner=next(customer),
    )
    # Confirmed, not yet picked, drawn from the second delivery's shelf, so a
    # visitor can complete it too.
    add_doc(
        DocumentType.OUT,
        2,
        DocumentStatus.CONFIRMED,
        2,
        [(food[3], 10, tax)],
        source=beside,
        partner=next(customer),
    )
    packed = add_doc(
        DocumentType.OUT,
        3,
        DocumentStatus.CONFIRMED,
        1,
        [(food[1], 6, tax), (food[2], 4, tax)],
        source=first,
        partner=next(customer),
    )
    walked_with_packed = add_doc(
        DocumentType.OUT,
        4,
        DocumentStatus.CONFIRMED,
        1,
        [(food[3], 10, tax), (food[4], 5, tax)],
        source=beside,
        partner=next(customer),
    )
    add_doc(
        DocumentType.OUT,
        5,
        DocumentStatus.CONFIRMED,
        1,
        [(food[3], 8, tax), (food[4], 4, tax)],
        source=beside,
        partner=next(customer),
    )
    return [packed.id, walked_with_packed.id]


#: Clock times (UTC) a seeded document may be written at, so the register does
#: not read as one burst at the hour of seeding.
_WORKDAY_SLOTS = [
    time(8, 10),
    time(9, 35),
    time(10, 50),
    time(11, 20),
    time(12, 5),
    time(13, 15),
    time(14, 5),
    time(14, 40),
]

#: Confirmed within the hour and put away before evening.
_CONFIRMED_AFTER = timedelta(hours=1, minutes=10)
_COMPLETED_AFTER = timedelta(hours=2, minutes=40)


def _written_at(day: datetime, seq: int = 1) -> datetime:
    """The time of ``day`` the seeded document number ``seq`` of its type was written.

    The first slot moves with the date, and one type's documents of one day climb
    in number order (at most five per type).
    """
    first = day.toordinal() % (len(_WORKDAY_SLOTS) - 5)
    return datetime.combine(day.date(), _WORKDAY_SLOTS[first + seq - 1], tzinfo=UTC)


def _create_documents_demo(
    db, org_id, created_by, food_templates, equip_templates, locations
):
    """Demo warehouse documents with priced lines.

    Without unit prices the register, VAT totals and approval queue render empty.
    Documents are written directly, without stock execution: the records' stock is
    opened by ``_open_the_shelves``, and what completed documents moved is posted
    later by ``_execute_the_seeded_documents``.

    Returns ``(how many, the two dispatches still to walk)``, or ``(0, [])`` when
    the organization already carries the seed's documents.
    """
    currency = _org_currency(db, org_id)
    if _seeded_document_ids(db, org_id):
        return 0, []

    partners = (
        db.query(Partner)
        .filter(
            Partner.organization_id == org_id,
            Partner.code.in_([p[2] for p in DEMO_PARTNERS]),
        )
        .all()
    )

    food_price = {t[0]: t[6] for t in FOOD_TEMPLATES}
    equip_price = {t[0]: t[5] for t in EQUIPMENT_TEMPLATES}
    food = [t for t, _cat in food_templates][:8]
    equip = [t for t, _cat in equip_templates][:2]
    # Exact shelves only: a dispatch from a zone is split over the shelves below
    # it in removal order, not over the stands the receipts filled.
    parents = {loc.parent_id for loc in locations.values()}
    leaves = [
        loc for loc in _get_food_leaf_locations(locations) if loc.id not in parents
    ]
    equip_leaves = _get_equip_leaf_locations(locations)
    if len(leaves) < 2 or not food or not equip or not partners:
        return 0, []

    by_code = {p.code: p for p in partners}
    now = datetime.now(UTC)

    highest_seq: dict[tuple[str, int], int] = {}

    def _seq_offset(doc_type, year) -> int:
        series = (doc_type.value, year)
        if series not in highest_seq:
            highest_seq[series] = highest_document_seq(db, org_id, *series)
        return highest_seq[series]

    def transfer_source(qty, target):
        """A seeded food record holding ``qty``, off the target shelf, or None.

        The draft is written around an existing record, since random placement
        decides where stock is; a seed too small gets no transfer rather than one
        Confirm refuses.
        """
        record = (
            db.query(Item)
            .filter(
                Item.organization_id == org_id,
                Item.template_id.in_([t.id for t, _cat in food_templates]),
                Item.is_deleted.is_(False),
                Item.quantity >= qty,
                Item.storage_location_id != target.id,
            )
            .order_by(Item.quantity.desc(), Item.id)
            .first()
        )
        return record

    def add_doc(
        doc_type,
        seq,
        status,
        days_ago,
        lines_spec,
        partner=None,
        source=None,
        target=None,
    ):
        created = _written_at(now - timedelta(days=days_ago), seq)
        year = created.year
        doc = Document(
            id=uuid.uuid4(),
            organization_id=org_id,
            type=doc_type.value,
            number=f'{doc_type.value}/{year}/{_seq_offset(doc_type, year) + seq:03d}',
            status=status.value,
            partner_id=partner.id if partner else None,
            partner_snapshot={'name': partner.name, 'code': partner.code}
            if partner
            else None,
            source_location_id=source.id if source else None,
            target_location_id=target.id if target else None,
            scheduled_date=created.date(),
            currency=currency,
            # What a receipt really carries here: the supplier's own number.
            external_reference=(
                f'Delivery note {7310 + seq}'
                if partner and doc_type == DocumentType.IN
                else None
            ),
            created_by=created_by,
            created_at=created,
        )
        # Written in the morning, confirmed within the hour, put away after lunch.
        if status in (DocumentStatus.CONFIRMED, DocumentStatus.COMPLETED):
            doc.confirmed_by = created_by
            doc.confirmed_at = created + _CONFIRMED_AFTER
        finished = status == DocumentStatus.COMPLETED
        if finished:
            doc.completed_by = created_by
            doc.completed_at = created + _COMPLETED_AFTER
        for n, (template, qty, tax) in enumerate(lines_spec, start=1):
            record = None
            if doc_type == DocumentType.INT:
                record = transfer_source(qty, target)
                template = db.get(ProductTemplate, record.template_id)
                doc.source_location_id = record.storage_location_id
            price = (
                food_price.get(template.name)
                or equip_price.get(template.name)
                or Decimal('9.99')
            )
            doc.lines.append(
                DocumentLine(
                    id=uuid.uuid4(),
                    document_id=doc.id,
                    product_template_id=template.id,
                    item_id=record.id if record is not None else None,
                    name=template.name,
                    brand=template.brand,
                    barcode=template.barcode,
                    quantity=Decimal(qty),
                    expected_quantity=Decimal(qty),
                    # Only a finished document has done anything; otherwise an
                    # open one reads "ready to close" with nothing picked.
                    done_quantity=Decimal(qty if finished else 0),
                    uom_id=template.uom_id,
                    unit_price=price,
                    tax_rate=tax,
                    currency=currency,
                    line_number=n,
                    product_snapshot={
                        'name': template.name,
                        'brand': template.brand,
                        'seed': DOC_SEED_MARKER,
                    },
                )
            )
        recompute_document_values(doc)
        db.add(doc)
        return doc

    equip_tax, food_tax = _org_tax_rates(db, org_id)
    add_doc(
        DocumentType.IN,
        1,
        DocumentStatus.COMPLETED,
        9,
        [(food[0], 48, food_tax), (food[1], 24, food_tax), (food[2], 36, food_tax)],
        partner=by_code.get('FFD-004'),
        target=leaves[0],
    )
    add_doc(
        DocumentType.IN,
        2,
        DocumentStatus.COMPLETED,
        7,
        [(food[3], 60, food_tax), (food[4], 20, food_tax)],
        partner=by_code.get('MCC-005'),
        # Beside the first shelf: one walk, two stands.
        target=_beside_the_first_shelf(locations, leaves),
    )
    add_doc(
        DocumentType.IN,
        3,
        DocumentStatus.COMPLETED,
        2,
        [(equip[0], 5, equip_tax), (equip[1], 3, equip_tax)],
        partner=by_code.get('SUP-001'),
        target=equip_leaves[0] if equip_leaves else leaves[0],
    )
    # Includes the pair one picking session walks together afterwards.
    walked_pair = _add_the_demo_dispatches(
        add_doc,
        food,
        food_tax,
        locations,
        leaves,
        [by_code[code] for code in ('CUS-011', 'CUS-012') if code in by_code],
    )
    transfer = transfer_source(5, leaves[1]) is not None
    if transfer:
        add_doc(
            DocumentType.INT,
            1,
            DocumentStatus.DRAFT,
            1,
            [(food[7], 5, food_tax)],
            source=leaves[0],
            target=leaves[1],
        )
    db.flush()
    return 8 + transfer, walked_pair


async def _name_the_stock_the_dispatch_takes(adb, doc) -> None:
    """Settle every dispatch line onto a record standing where it draws.

    ``requires_stock_row`` refuses a dispatch line naming a product alone, on
    confirmation and execution. The receipts' stock does not exist when the lines
    are written, so this runs after them and picks a record of the line's product
    on the source shelf holding what the line takes.
    """
    from sqlalchemy import select

    for line in doc.lines:
        if line.item_id is not None:
            continue
        record = await adb.scalar(
            select(Item.id)
            .where(
                Item.organization_id == doc.organization_id,
                Item.template_id == line.product_template_id,
                Item.storage_location_id == doc.source_location_id,
                Item.is_deleted.is_(False),
                Item.quantity >= line.quantity,
            )
            .order_by(Item.quantity.desc(), Item.id)
            .limit(1)
        )
        if record is None:
            raise RuntimeError(
                f'{doc.number}: no record of line {line.line_number} on its '
                f'source shelf holds the dispatched quantity'
            )
        line.item_id = record


def _wire_the_equipment_interceptor() -> None:
    """Let a delivery open assets the way a running server does.

    This script never starts the modules, so their interceptors are unwired and a
    receipt would open an equipment record with no equipment namespace, listed as
    an Unknown asset.
    """
    from app.core.interceptors import interceptor_pipeline
    from app.core.module_registry import module_registry

    module_registry.discover_modules()
    if module_registry.get('equipment') is None:
        return
    from app.modules.equipment.interceptors import EquipmentItemInterceptor

    interceptor_pipeline.register_item_interceptor(EquipmentItemInterceptor())


def _execute_the_seeded_documents(org_id, created_by) -> int:
    """Post the stock the finished demo documents say they moved.

    Runs the executor every completion runs, once per completed seeded document,
    so the register agrees with the document. Receipts go first, as the finished
    dispatch draws on what they land. Movements are dated the day the document
    closed. Documents that already moved are left alone.

    Confirmed dispatches get their stock named here too, after the receipts, so a
    visitor can complete them.
    """
    from sqlalchemy import select, update
    from sqlalchemy.orm import selectinload

    from app.core.contracts import ItemAction
    from app.models.item_history import ItemHistory
    from app.models.stock_move import StockMove, StockMoveReferenceType
    from app.models.stock_reservation import StockReservation
    from app.modules.warehouse import document_types as dt
    from app.modules.warehouse._document_workflow_crud import _reserve_quants_for_doc
    from app.modules.warehouse.document_stock_executor import execute_stock_operations
    from app.modules.warehouse.models import Document, DocumentStatus

    already_moved = select(StockMove.reference_id).where(
        StockMove.organization_id == org_id,
        StockMove.reference_type == StockMoveReferenceType.DOCUMENT,
        StockMove.reference_id.is_not(None),
    )
    seeded_lines = (
        select(DocumentLine.document_id)
        .join(Document, Document.id == DocumentLine.document_id)
        .where(
            Document.organization_id == org_id,
            DocumentLine.product_snapshot['seed'].astext == DOC_SEED_MARKER,
        )
    )
    finished = (
        select(Document)
        .options(selectinload(Document.lines))
        .where(
            Document.organization_id == org_id,
            Document.status == DocumentStatus.COMPLETED.value,
            Document.id.in_(seeded_lines),
            Document.id.not_in(already_moved),
        )
        # Receipts before dispatches: the dispatch draws on what they land.
        .order_by(Document.type, Document.number)
    )
    waiting = (
        select(Document)
        .options(selectinload(Document.lines))
        .where(
            Document.organization_id == org_id,
            Document.status == DocumentStatus.CONFIRMED.value,
            Document.id.in_(seeded_lines),
        )
    )

    async def _execute(adb) -> int:
        documents = list((await adb.execute(finished)).scalars().all())
        if documents:
            _wire_the_equipment_interceptor()
        for doc in documents:
            if not dt.is_receipt(doc.type):
                await _name_the_stock_the_dispatch_takes(adb, doc)
            await execute_stock_operations(adb, doc, created_by)
            closed = doc.completed_at
            await adb.execute(
                update(StockMove)
                .where(
                    StockMove.organization_id == org_id,
                    StockMove.reference_type == StockMoveReferenceType.DOCUMENT,
                    StockMove.reference_id == doc.id,
                )
                .values(created_at=closed, completed_at=closed)
            )
            if dt.is_receipt(doc.type):
                # A record the delivery opened is dated by its movement, not the
                # seeding minute, so it does not lead a "newest first" list.
                opened_by_the_document = select(ItemHistory.item_id).where(
                    ItemHistory.organization_id == org_id,
                    ItemHistory.source_document_id == doc.id,
                    ItemHistory.action == ItemAction.CREATED.value,
                )
                await adb.execute(
                    update(Item)
                    .where(
                        Item.organization_id == org_id,
                        Item.id.in_(opened_by_the_document),
                    )
                    .values(added_date=closed.date(), created_at=closed)
                )
                # Delivered equipment is an asset from arrival: the receipt is
                # the purchase and starts the warranty.
                for opened in (
                    await adb.scalars(
                        select(Item).where(
                            Item.organization_id == org_id,
                            Item.id.in_(opened_by_the_document),
                            Item.module_name == 'equipment',
                        )
                    )
                ).all():
                    opened.meta_data = {
                        **opened.meta_data,
                        'equipment': {
                            **opened.meta_data['equipment'],
                            'purchase_date': closed.date().isoformat(),
                            'warranty_until': (
                                closed.date() + timedelta(days=3 * 365)
                            ).isoformat(),
                        },
                    }
        for doc in (await adb.execute(waiting)).scalars().all():
            if dt.requires_stock_row(doc.type):
                await _name_the_stock_the_dispatch_takes(adb, doc)
            if dt.needs_quant_reservation(doc.type) and not await adb.scalar(
                select(StockReservation.id)
                .where(StockReservation.document_id == doc.id)
                .limit(1)
            ):
                # Confirm holds the stock a document will take; without it
                # Available would read On hand.
                await _reserve_quants_for_doc(adb, doc)
        await adb.commit()
        return len(documents)

    return _run_on_own_engine(_execute)


def _walk_the_demo_dispatches(org_id, created_by, packed_id, walked_id) -> dict:
    """Pick the two dispatches in one session, pack and ship one of them.

    These states cannot be written as rows without copying the rules behind them:
    a session plans and orders its lines from the shelves' walk numbers
    (``_number_the_walk``), a package is bounded by what was picked, and a
    completion posts stock and the carrier hand-over in one transaction.

    Runs after ``_execute_the_seeded_documents``, when the lines name their
    records. Returns what the walk did, for the reset's report.
    """
    from sqlalchemy import select, update
    from sqlalchemy.orm import selectinload

    async def _walk(adb) -> dict:
        from app.modules.warehouse._document_workflow_transitions import (
            complete_document,
        )
        from app.modules.warehouse.document_profile_service import (
            get_or_create_profile,
        )
        from app.modules.warehouse.packing_service import (
            create_package_async,
            set_line_async,
        )
        from app.modules.warehouse.schemas import DocumentComplete
        from app.modules.warehouse.shipment_schemas import ShipmentCreate
        from app.modules.warehouse.wms_picking_service import (
            confirm_short_pick_async,
            start_pick_session_over_documents_async,
        )

        # The pick start's approval gate creates the organization's document
        # profile on first use and commits, expiring every loaded document:
        # create it first, while nothing is loaded.
        await get_or_create_profile(adb, org_id)

        docs = list(
            (
                await adb.scalars(
                    select(Document)
                    .where(
                        Document.id.in_([packed_id, walked_id]),
                        Document.organization_id == org_id,
                    )
                    .options(selectinload(Document.lines))
                )
            ).all()
        )
        if len(docs) != 2:
            raise RuntimeError('the dispatches to walk are not both in the register')
        written = {doc.id: doc.created_at for doc in docs}

        session = await start_pick_session_over_documents_async(
            adb, [packed_id, walked_id], org_id, created_by
        )
        # Nothing commits between loading the documents and here, so the plan's
        # objects are still live; the last line closes the session.
        plan = [(line.id, line.expected_quantity) for line in session.lines]
        session_id = session.id
        for line_id, expected in plan:
            await confirm_short_pick_async(adb, session_id, org_id, line_id, expected)

        packed = next(doc for doc in docs if doc.id == packed_id)
        boxes = []
        for line in sorted(packed.lines, key=lambda ln: ln.line_number):
            # One box per line: two boxes of different goods.
            box = await create_package_async(adb, org_id, packed_id, created_by)
            await set_line_async(
                adb, org_id, packed_id, box.id, line.id, line.done_quantity, created_by
            )
            boxes.append(box)
        await adb.commit()

        # The packed one ships under a carrier and tracking number, in the same
        # transaction as the completion; its pair just closes.
        await complete_document(
            adb,
            org_id,
            packed_id,
            created_by,
            execution_data=DocumentComplete(
                shipment=ShipmentCreate(
                    carrier=DEMO_SHIPMENT_CARRIER,
                    tracking_number=DEMO_SHIPMENT_TRACKING_NUMBER,
                )
            ),
        )
        await complete_document(adb, org_id, walked_id, created_by)

        # Completion stamps the seeding minute; date the pair like the others.
        from app.models.stock_move import StockMove, StockMoveReferenceType

        for document_id, created in written.items():
            closed = created + _COMPLETED_AFTER
            await adb.execute(
                update(Document)
                .where(Document.id == document_id)
                .values(completed_at=closed)
            )
            await adb.execute(
                update(StockMove)
                .where(
                    StockMove.organization_id == org_id,
                    StockMove.reference_type == StockMoveReferenceType.DOCUMENT,
                    StockMove.reference_id == document_id,
                )
                .values(created_at=closed, completed_at=closed)
            )
        await adb.commit()
        return {'picked': len(plan), 'packages': len(boxes)}

    return _run_on_own_engine(_walk)


def _number_the_seeded_documents_by_date(db, org_id) -> int:
    """Renumber what the seed wrote so each type's numbers climb with its dates.

    Documents and the purchase order's receipt are numbered by two separate
    steps, so a receipt dated weeks earlier can come second; number them again
    by the day each was written. The year in a number is the year of the
    document's own date, which for a demo seeded in January can be the year
    before. This must run before any seeded document is executed: the
    organization journal is append-only, so a posted number cannot be rewritten.
    Returns how many numbers changed.
    """
    ids = _seeded_document_ids(db, org_id)
    if not ids:
        return 0
    docs = db.query(Document).filter(Document.id.in_(ids)).all()
    was = {doc.id: doc.number for doc in docs}
    # ``uq_document_org_number`` holds even within one statement: park the
    # numbers first, then hand them back.
    for doc in docs:
        doc.number = f'PARKED-{doc.id}'
    db.flush()

    by_series: dict[tuple[str, int], list[Document]] = {}
    for doc in docs:
        series = (doc.type, doc.scheduled_date.year)
        by_series.setdefault(series, []).append(doc)

    changed = 0
    for (doc_type, year), members in by_series.items():
        next_seq = highest_document_seq(db, org_id, doc_type, year) + 1
        for doc in sorted(members, key=lambda d: (d.created_at, was[d.id])):
            doc.number = f'{doc_type}/{year}/{next_seq:03d}'
            changed += doc.number != was[doc.id]
            next_seq += 1
    # A document already executed wrote its old number into the record's history,
    # which links to it by id: update those rows too.
    moved = {doc.id: doc.number for doc in docs if doc.number != was[doc.id]}
    if moved:
        from app.models.item_history import ItemHistory

        rows = (
            db.query(ItemHistory)
            .filter(
                ItemHistory.organization_id == org_id,
                ItemHistory.source_document_id.in_(list(moved)),
            )
            .all()
        )
        for row in rows:
            if row.source_document_id is None or not row.changes:
                continue
            changes = dict(row.changes)
            if 'document_number' in changes:
                changes['document_number'] = moved[row.source_document_id]
                row.changes = changes
    db.flush()
    return changed


def highest_po_seq(db, org_id, year: int) -> int:
    """The highest sequence this organization already uses for an order.

    Same reason as ``highest_document_seq``; (organization, number) is unique.
    """
    prefix = f'PO/{year}/'
    taken = [
        int(number[len(prefix) :])
        for (number,) in db.query(PurchaseOrder.number)
        .filter(
            PurchaseOrder.organization_id == org_id,
            PurchaseOrder.number.like(f'{prefix}%'),
        )
        .all()
        if number[len(prefix) :].isdigit()
    ]
    return max(taken, default=0)


#: The partners equipment is bought from (codes in ``DEMO_PARTNERS``).
EQUIPMENT_SUPPLIERS = ('SUP-001', 'ITD-002', 'TSE-003')


def _create_purchase_orders_demo(db, org_id, created_by, equip_templates, locations=()):
    """Orders in three states: waiting to be sent, sent, half delivered.

    Reorder suggestions, the receiving queue and the approval threshold read from
    orders. Written straight to the tables, as the service is async and locks for
    numbering. The half delivered order gets the receipt behind its received
    count (``_receive_the_part_delivered_line``), posted later by
    ``_execute_the_seeded_documents``.
    """
    marker = f'{SEED_PREFIX}PO'
    currency = _org_currency(db, org_id)
    existing = (
        db.query(PurchaseOrder.id)
        .filter(
            PurchaseOrder.organization_id == org_id,
            PurchaseOrder.notes == marker,
        )
        .first()
    )
    if existing:
        return 0

    # The orders buy equipment, so IT distributors come before food wholesalers.
    suppliers = sorted(
        db.query(Partner)
        .filter(
            Partner.organization_id == org_id,
            Partner.type.in_(['SUPPLIER', 'BOTH']),
        )
        .all(),
        key=lambda partner: (
            partner.code not in EQUIPMENT_SUPPLIERS,
            partner.code or '',
        ),
    )
    products = [t for t, _cat in equip_templates][:3]
    if not suppliers or len(products) < 2:
        return 0

    equip_price = {t[0]: t[5] for t in EQUIPMENT_TEMPLATES}
    standard_tax = _org_tax_rates(db, org_id)[0]
    now = datetime.now(UTC)

    def add_order(status, days_ago, supplier, lines_spec):
        created = now - timedelta(days=days_ago)
        # An order is numbered in the year it is scheduled for, as the service does.
        scheduled = (created + timedelta(days=7)).date()
        seq = highest_po_seq(db, org_id, scheduled.year) + 1
        po = PurchaseOrder(
            id=uuid.uuid4(),
            organization_id=org_id,
            number=f'PO/{scheduled.year}/{seq:03d}',
            status=status,
            partner_id=supplier.id,
            scheduled_date=scheduled,
            notes=marker,
            currency=currency,
            created_by=created_by,
            created_at=created,
        )
        if status in ('CONFIRMED', 'COMPLETED'):
            po.confirmed_by = created_by
            po.confirmed_at = created
        for n, (template, ordered, received) in enumerate(lines_spec, start=1):
            po.lines.append(
                PurchaseOrderLine(
                    id=uuid.uuid4(),
                    purchase_order_id=po.id,
                    product_template_id=template.id,
                    name=template.name,
                    quantity_ordered=Decimal(ordered),
                    quantity_received=Decimal(received),
                    unit_price=equip_price.get(template.name, Decimal('9.99')),
                    uom_id=template.uom_id,
                    tax_rate=standard_tax,
                    line_number=n,
                )
            )
        db.add(po)
        db.flush()
        return po

    add_order('DRAFT', 3, suppliers[0], [(products[0], 4, 0)])
    add_order(
        'CONFIRMED',
        10,
        suppliers[0],
        [(products[0], 6, 0), (products[1], 2, 0)],
    )
    part_delivered = add_order(
        'CONFIRMED',
        20,
        suppliers[min(1, len(suppliers) - 1)],
        [(products[1], 5, 3)],
    )
    db.flush()
    _receive_the_part_delivered_line(
        db, org_id, created_by, part_delivered, _get_equip_leaf_locations(locations)
    )
    db.flush()
    return 3


def _receive_the_part_delivered_line(db, org_id, created_by, po, equip_leaves) -> None:
    """Write the completed receipt behind the half delivered order's count.

    Received quantity is recounted from completed receipts whenever one completes,
    so a count with no receipt would be lost. The receipt lands on the first
    equipment shelf three days after the order, its stock posted with the other
    seeded documents.
    """
    line = po.lines[0]
    received_at = _written_at(po.created_at + timedelta(days=3))
    year = received_at.year
    seq = highest_document_seq(db, org_id, DocumentType.IN.value, year) + 1
    supplier = db.get(Partner, po.partner_id)
    receipt = Document(
        id=uuid.uuid4(),
        organization_id=org_id,
        type=DocumentType.IN.value,
        number=f'IN/{year}/{seq:03d}',
        status=DocumentStatus.COMPLETED.value,
        partner_id=po.partner_id,
        partner_snapshot={'name': supplier.name, 'code': supplier.code},
        target_location_id=equip_leaves[0].id if equip_leaves else None,
        scheduled_date=received_at.date(),
        currency=po.currency,
        # What Create Receipt writes: the order's number in the reference row.
        external_reference=po.number,
        created_by=created_by,
        created_at=received_at,
        confirmed_by=created_by,
        confirmed_at=received_at + _CONFIRMED_AFTER,
        completed_by=created_by,
        completed_at=received_at + _COMPLETED_AFTER,
    )
    receipt.lines.append(
        DocumentLine(
            id=uuid.uuid4(),
            document_id=receipt.id,
            product_template_id=line.product_template_id,
            name=line.name,
            quantity=line.quantity_received,
            expected_quantity=line.quantity_received,
            done_quantity=line.quantity_received,
            uom_id=line.uom_id,
            unit_price=line.unit_price,
            tax_rate=line.tax_rate,
            currency=po.currency,
            line_number=1,
            source_po_line_id=line.id,
            product_snapshot={'name': line.name, 'seed': DOC_SEED_MARKER},
        )
    )
    recompute_document_values(receipt)
    db.add(receipt)


# ---------------------------------------------------------------------------
# Maker demo. At module level so the corpus gate in
# tests/unit/test_the_demo_seed_speaks_english.py can read the names.
# ---------------------------------------------------------------------------
#: (name, brand, sku-seed-token). The cinnamon is the workshop's bulk sack in kg,
#: named apart from the food catalogue's 20 g "Ground Cinnamon" jar, so a recipe
#: line does not resolve to jars.
MAKER_TEMPLATES: list[tuple[str, str, str]] = [
    ('Plum Butter', 'Hollow Lane Orchard', 'PLUMBUTTER'),
    ('Damson Plums', 'Green Acre', 'PLUMS'),
    ('White Sugar', 'Harvest Row', 'SUGAR'),
    ('Cassia Cinnamon', 'Saltmill', 'CINNAMON'),
]

#: In-store EAN-13s, the range of the food catalogue's codes; a ``SEED-`` token
#: would print on the product card as a barcode.
MAKER_BARCODES = {
    'PLUMBUTTER': '2000000009018',
    'PLUMS': '2000000009025',
    'SUGAR': '2000000009032',
    'CINNAMON': '2000000009049',
}

MAKER_SKUS = {
    'PLUMBUTTER': 'PLB-001',
    'PLUMS': 'PLM-001',
    'SUGAR': 'SUG-001',
    'CINNAMON': 'CIN-001',
}

#: (ingredient, quantity, uom symbol, scrap %, note)
MAKER_BOM = [
    ('Damson Plums', Decimal('2.0'), 'kg', Decimal('10'), 'stone fruit'),
    ('White Sugar', Decimal('0.3'), 'kg', Decimal('5'), 'sweetener'),
    ('Cassia Cinnamon', Decimal('0.005'), 'kg', Decimal('0'), 'spice'),
]

#: What the workshop holds before its first run: (ingredient, kg, price per kg,
#: zone, days since it arrived). A recipe is costed from this stock.
MAKER_STOCK = [
    ('Damson Plums', Decimal('150'), Decimal('3.40'), 'Cold Storage', 3),
    ('White Sugar', Decimal('17'), Decimal('1.10'), 'Dry Goods', 20),
    ('Cassia Cinnamon', Decimal('0.5'), Decimal('24.00'), 'Dry Goods', 34),
]

#: The finished run: planned, actually made, and where the jars went.
MAKER_RUN_PLANNED = Decimal('12')
MAKER_RUN_MADE = Decimal('11.4')
MAKER_RUN_NOTES = 'Autumn batch, first of the season.'

#: How plum butter is made: (step, minutes). Timed, so the recipe says how long
#: a batch takes; the labour rate stays at zero, so no cost moves with them.
MAKER_STEPS = [
    ('Wash and stone the plums', 25),
    ('Cook the plums down slowly, stirring', 90),
    ('Stir in the sugar and cinnamon and test the set', 20),
    ('Pour into warm jars and seal', 30),
]

#: The run under way: started two days ago, the first jars filled yesterday.
MAKER_RUN_STARTED_DAYS_AGO = 2
MAKER_RUN_UNDER_WAY_PLANNED = Decimal('10')
MAKER_RUN_UNDER_WAY_NOTES = 'Second batch, slow-cooked over two days.'
MAKER_RUN_UNDER_WAY_FIRST_JARS = Decimal('4')
MAKER_RUN_UNDER_WAY_FIRST_JARS_BATCH = 'DAMSON-A'

#: Planned runs: (days from today, kg, notes). Sugar covers the first three and
#: falls short of the fourth, so the plan has a short run and a needs list.
MAKER_PLANNED_RUNS = [
    (1, Decimal('8'), 'Small batch for the Saturday market.'),
    (2, Decimal('12'), 'Full batch, jars for the farm shop.'),
    (3, Decimal('10'), 'Batch for the Christmas gift boxes.'),
    (5, Decimal('12'), 'Weekend batch, waiting for sugar.'),
]

#: What the product's label says beyond its recipe.
MAKER_LABEL_NAME = 'Damson plum butter'
#: Jars keep for a year and a half; every batch's best-before follows from it.
MAKER_SHELF_LIFE_DAYS = 548

#: Packed in a kitchen that also handles nuts.
MAKER_LABEL_MAY_CONTAIN = ('nuts',)

#: Per 100 g on each ingredient's card: calories, fat, saturated fat,
#: carbohydrate, sugar, protein, salt. The Label tab declares nutrition from it.
MAKER_NUTRITION = {
    'Damson Plums': {
        'calories_kcal': 46,
        'fat_g': 0.3,
        'saturated_fat_g': 0,
        'carbs_g': 11.4,
        'sugar_g': 9.9,
        'protein_g': 0.7,
        'salt_g': 0,
    },
    'White Sugar': {
        'calories_kcal': 400,
        'fat_g': 0,
        'saturated_fat_g': 0,
        'carbs_g': 100,
        'sugar_g': 100,
        'protein_g': 0,
        'salt_g': 0,
    },
    'Cassia Cinnamon': {
        'calories_kcal': 247,
        'fat_g': 1.2,
        'saturated_fat_g': 0.3,
        'carbs_g': 80.6,
        'sugar_g': 2.2,
        'protein_g': 4,
        'salt_g': 0.03,
    },
}


def _seed_line_measure(
    db, child_id: uuid.UUID, qty: Decimal, symbol: str
) -> tuple[uuid.UUID, Decimal, str]:
    """A seeded recipe line's unit, stated.

    A line with no unit counts in its ingredient's, so "0.05 kg" would take 0.05
    of whatever that is. The recipe's unit is kept when it converts to the
    product's; for a product in pieces it is restated through the piece's recorded
    weight (0.05 kg of 20 g jars is 2.5 jars). Otherwise the seed stops.
    """
    from app.models.uom import Uom
    from app.services.uom_service import convert_quantity

    declared = (
        db.query(Uom)
        .filter(Uom.symbol == symbol, Uom.organization_id.is_(None))
        .first()
    )
    template = db.get(ProductTemplate, child_id)
    stock = db.get(Uom, template.uom_id) if template and template.uom_id else None
    if declared is None:
        raise RuntimeError(f'UoM "{symbol}" not found — run base seed first')
    if stock is None or convert_quantity(qty, declared, stock)[1]:
        return declared.id, qty, declared.symbol
    weight_uom = db.get(Uom, template.weight_uom_id) if template.weight_uom_id else None
    if template.weight_value and weight_uom is not None:
        per_piece, ok = convert_quantity(
            Decimal(str(template.weight_value)), weight_uom, declared
        )
        if ok and per_piece > 0:
            return stock.id, (qty / per_piece).normalize(), stock.symbol
    raise RuntimeError(
        f'Seeded line of {qty} {symbol} cannot be stated in {stock.symbol}'
    )


def _create_maker_demo(db, org_id) -> dict[str, uuid.UUID]:
    """Seed a sample Bill of Materials — 'Plum Butter' recipe.

    Creates 4 product templates and 3 BoM lines (Plum Butter from three
    ingredients), skipping what exists. Templates carry
    ``meta_data['maker_demo'] = True`` so ``clean_seed_data`` can target them.

    Returns a dict of template names → ids for downstream seeders.
    """
    from app.models.uom import Uom

    def _uom(symbol: str) -> uuid.UUID:
        row = (
            db.query(Uom)
            .filter(Uom.symbol == symbol, Uom.organization_id.is_(None))
            .first()
        )
        if row is None:
            raise RuntimeError(f'UoM "{symbol}" not found — run base seed first')
        return row.id

    uom_kg = _uom('kg')
    uom_gram = _uom('g')

    demo_templates = MAKER_TEMPLATES

    # Lookup existing by name (idempotent).
    existing_by_name = {
        row[0]: row[1]
        for row in db.query(ProductTemplate.name, ProductTemplate.id)
        .filter(
            ProductTemplate.organization_id == org_id,
            ProductTemplate.name.in_([n for n, _, _ in demo_templates]),
        )
        .all()
    }

    sku_counter = MAKER_SKUS

    ids: dict[str, uuid.UUID] = {}
    for name, brand, _token in demo_templates:
        if name in existing_by_name:
            ids[name] = existing_by_name[name]
            continue

        template = ProductTemplate(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            brand=brand,
            sku=sku_counter[_token],
            barcode=MAKER_BARCODES[_token],
            uom_id=uom_kg,
            weight_value=1000.0,
            weight_uom_id=uom_gram,
            removal_strategy='FIFO',
            meta_data={'maker_demo': True}
            | ({'nutrition': MAKER_NUTRITION[name]} if name in MAKER_NUTRITION else {}),
        )
        db.add(template)
        ids[name] = template.id

    db.flush()

    # BoM lines: Plum Butter <- {Damson Plums, White Sugar, Cassia Cinnamon},
    # each with its unit stated (see _seed_line_measure).
    parent_id = ids['Plum Butter']
    bom_recipe = MAKER_BOM
    # Ensure a default recipe exists for the parent template.
    recipe = (
        db.query(MakerRecipe)
        .filter(
            MakerRecipe.organization_id == org_id,
            MakerRecipe.output_template_id == parent_id,
            MakerRecipe.is_default.is_(True),
        )
        .first()
    )
    if recipe is None:
        recipe = MakerRecipe(
            organization_id=org_id,
            output_template_id=parent_id,
            name='Plum Butter',
            batch_yield_qty=Decimal('1'),
            # Reference price per jar, behind the savings/margin figure.
            reference_price=Decimal('18.00'),
            process_steps=[
                {'text': text, 'minutes': minutes} for text, minutes in MAKER_STEPS
            ],
            is_default=True,
        )
        db.add(recipe)
        db.flush()

    bom_count = 0
    for child_name, qty, unit, yield_loss, note in bom_recipe:
        child_id = ids[child_name]
        existing_line = (
            db.query(BoMLine)
            .filter(
                BoMLine.organization_id == org_id,
                BoMLine.parent_template_id == parent_id,
                BoMLine.child_template_id == child_id,
            )
            .first()
        )
        if existing_line:
            continue
        line_uom_id, line_qty, line_unit = _seed_line_measure(db, child_id, qty, unit)
        line = BoMLine(
            organization_id=org_id,
            recipe_id=recipe.id,
            parent_template_id=parent_id,
            child_template_id=child_id,
            qty_per_batch=line_qty,
            uom_id=line_uom_id,
            unit=line_unit,
            yield_loss_pct=yield_loss,
            notes=note,
        )
        db.add(line)
        bom_count += 1

    parent = db.get(ProductTemplate, parent_id)
    if parent is not None and parent.shelf_life_days is None:
        parent.shelf_life_days = MAKER_SHELF_LIFE_DAYS

    # Label name, "may contain", and per ingredient a checked-for-allergens mark.
    facts = {
        parent_id: (MAKER_LABEL_NAME, None, list(MAKER_LABEL_MAY_CONTAIN)),
        **{ids[name]: (None, [], []) for name in MAKER_NUTRITION},
    }
    for template_id, (label_name, allergens, may_contain) in facts.items():
        if (
            db.query(MakerLabelFacts)
            .filter_by(organization_id=org_id, product_template_id=template_id)
            .first()
        ):
            continue
        db.add(
            MakerLabelFacts(
                organization_id=org_id,
                product_template_id=template_id,
                label_name=label_name,
                allergens=allergens,
                may_contain=may_contain,
            )
        )

    db.flush()
    print(
        f'  Maker demo: 4 templates (4 ingredient/output) + {bom_count} new BoM lines for "Plum Butter"'
    )
    return ids


# ---------------------------------------------------------------------------
# Modules that used to seed nothing
# ---------------------------------------------------------------------------
# Production, stock takes, recipes and the equipment check-out desk each get the
# smallest amount of work that makes their screen legible: on a public demo an
# empty list reads as an unfinished feature.

#: Invented people equipment is issued to; documentation-domain addresses, so a
#: public demo cannot mail a stranger.
DEMO_ASSIGNEES = [
    ('Ava Brennan', 'ava.brennan@example.com'),
    ('Marcus Webb', 'marcus.webb@example.com'),
    ('Priya Raman', 'priya.raman@example.com'),
]


def _create_assignments_demo(db, org_id, created_by) -> int:
    """Check a few assets out to named people, so the equipment overview's "Checked
    Out" and assignment panel are not empty.
    """
    from app.modules.equipment.models import EquipmentAssignment

    already = (
        db.query(EquipmentAssignment)
        .filter(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
        .count()
    )
    if already:
        return 0

    # Only an asset that existed on the issue day: a delivered one is created when
    # its receipt closes and could read "Checked out" before "Asset created".
    oldest_checkout = 14 + (len(DEMO_ASSIGNEES) - 1) * 9
    laptops = (
        db.query(Item)
        .filter(
            Item.organization_id == org_id,
            Item.is_deleted.is_(False),
            Item.name.ilike('%Latitude%') | Item.name.ilike('%ThinkPad%'),
            Item.created_at <= datetime.now(UTC) - timedelta(days=oldest_checkout),
        )
        .order_by(Item.created_at, Item.id)
        .limit(len(DEMO_ASSIGNEES))
        .all()
    )
    if not laptops:
        return 0

    created = 0
    for item, (name, email) in zip(laptops, DEMO_ASSIGNEES, strict=False):
        db.add(
            EquipmentAssignment(
                id=uuid.uuid4(),
                organization_id=org_id,
                item_id=item.id,
                assigned_to_name=name,
                assigned_to_email=email,
                checked_out_at=datetime.now(UTC) - timedelta(days=14 + created * 9),
                expected_return_at=datetime.now(UTC) + timedelta(days=180),
                checked_out_by=created_by,
                checkout_notes='Issued with the standard laptop kit.',
            )
        )
        # As the check-out service does: an assigned asset must not read AVAILABLE.
        meta = dict(item.meta_data or {})
        equipment_ns = dict(meta.get('equipment') or {})
        equipment_ns['equipment_status'] = 'DEPLOYED'
        meta['equipment'] = equipment_ns
        item.meta_data = meta
        created += 1

    db.flush()
    return created


#: (asset name fragment, type, title, description, days ago, open?). An open job
#: puts the asset in MAINTENANCE, as logging one through the module does.
DEMO_MAINTENANCE = [
    (
        'PowerEdge',
        'REPAIR',
        'Replace failed PSU',
        'Redundant power supply 2 reported a fault; unit sent to the vendor.',
        3,
        True,
    ),
    (
        'Smart-UPS',
        'INSPECTION',
        'Battery self-test and runtime check',
        'Runtime at full load 11 min, within spec. Batteries due next year.',
        40,
        False,
    ),
]


#: (name, a word of the asset it is written for, whole category, every N months,
#: days from today to the first due date, usual performer)
DEMO_INSPECTION_PLANS = [
    (
        'Firmware and health check',
        'PowerEdge',
        True,
        6,
        20,
        'Northgate IT Distribution',
    ),
    ('Firmware review', 'Catalyst', True, 6, -5, None),
    ('Electrical safety test', 'OptiPlex', True, 12, 90, 'Northgate IT Distribution'),
    ('Battery replacement', 'Smart-UPS', False, 36, -12, 'Northgate IT Distribution'),
]

#: (the plan, by its asset word, result, days ago, note)
DEMO_INSPECTIONS = [
    ('PowerEdge', 'PASSED', 170, 'Firmware current, no hardware alerts.'),
    ('Catalyst', 'PASSED', 2, 'Updated to the recommended release.'),
    ('OptiPlex', 'FAILED', 2, 'Damaged power cord, insulation exposed.'),
]


#: Who the demo lends to: a school, a foundation and two people outside the system.
DEMO_RENTAL_BORROWERS = [
    ('Riverside Primary School', 'office@riverside-school.example.com'),
    ('Green Garden Foundation', 'hello@greengarden.example.com'),
    ('James Walker', 'james.walker@example.com'),
    ('Northlight Photo Studio', 'studio@northlight.example.com'),
]

#: The accountless borrower who has a partner profile, as a booking made with a
#: name and e-mail does.
DEMO_RENTAL_PROFILE_CODE = 'BRW-001'


def _rental_borrowers(org_id) -> list[tuple[str, str]]:
    """The demo's borrowers with this organization's tag on their address.

    Without it two instances' reminder mails reach the catcher as duplicates. The
    tag comes from the organization id, so a re-seed keeps the addresses.
    """
    token = uuid.UUID(str(org_id)).hex[:8]
    borrowers = []
    for name, address in DEMO_RENTAL_BORROWERS:
        local, _, domain = address.partition('@')
        borrowers.append((name, f'{local}+{token}@{domain}'))
    return borrowers


def _organization_day(db, org_id):
    """The organization's clock and two ways to name a moment inside its day.

    The demo's "today" screen reads the organization's calendar, not the server's.
    """
    org = db.get(Organization, org_id)
    try:
        zone = ZoneInfo((org.timezone if org is not None else None) or 'UTC')
    except (ZoneInfoNotFoundError, ValueError):
        zone = ZoneInfo('UTC')
    local_now = datetime.now(UTC).astimezone(zone)
    midnight = local_now.replace(hour=0, minute=0, second=0, microsecond=0)

    def local_at(day_offset: int, hour: int, minute: int = 0) -> datetime:
        return (midnight + timedelta(days=day_offset)).replace(hour=hour, minute=minute)

    def later_today(hour: int, minute: int = 0) -> datetime:
        """A local moment still ahead today, so the day's lists have an item.

        The demo rebuilds at any hour; once *hour* has passed it takes the next
        half hour, never crossing midnight.
        """
        candidate = local_at(0, hour, minute)
        if candidate <= local_now:
            candidate = (local_now + timedelta(minutes=30)).replace(
                second=0, microsecond=0
            )
        end_of_day = local_at(1, 0) - timedelta(minutes=5)
        return min(candidate, end_of_day).astimezone(UTC)

    return local_at, later_today


def _create_rentals_kit_demo(
    db, org_id, created_by, assets, local_at, profile_id
) -> int:
    """A kit and a borrower without an account, for the set's screen and guide.

    The kit is one line on the booking sheet and one scan at the hand-out;
    its borrower has a name and an e-mail and no account.
    """
    from app.modules.rentals.models import (
        RentalBooking,
        RentalBookingLine,
        RentalBookingUnit,
        RentalKit,
        RentalKitMember,
    )

    model = _rental_model_of(assets[3])
    kit_id = uuid.uuid4()
    kit = RentalKit(
        id=kit_id,
        organization_id=org_id,
        name='Loan kit',
        code=f'KIT-{kit_id.hex[:8].upper()}',
        note='Two units handed out together, with one scan.',
    )
    db.add(kit)
    db.add(
        RentalKitMember(
            id=uuid.uuid4(),
            organization_id=org_id,
            kit_id=kit.id,
            item_id=assets[3].id,
        )
    )
    kit_model = model or _rental_model_of(assets[0])
    if kit_model:
        db.add(
            RentalKitMember(
                id=uuid.uuid4(),
                organization_id=org_id,
                kit_id=kit.id,
                model=kit_model,
                quantity=1,
            )
        )
    db.flush()

    kit_start = local_at(7, 9).astimezone(UTC)
    kit_end = local_at(9, 16).astimezone(UTC)
    kit_name, kit_email = _rental_borrowers(org_id)[2]
    kit_booking = RentalBooking(
        id=uuid.uuid4(),
        organization_id=org_id,
        status='RESERVED',
        borrower_partner_id=profile_id,
        borrower_name=kit_name,
        borrower_email=kit_email,
        starts_at=kit_start,
        ends_at=kit_end,
        note='loan kit, borrower without an account',
        created_by=created_by,
    )
    kit_line = RentalBookingLine(
        id=uuid.uuid4(),
        organization_id=org_id,
        booking_id=kit_booking.id,
        item_id=assets[3].id,
        quantity=1,
        kit_id=kit.id,
        kit_name=kit.name,
    )
    kit_unit = RentalBookingUnit(
        id=uuid.uuid4(),
        organization_id=org_id,
        booking_id=kit_booking.id,
        line_id=kit_line.id,
        item_id=assets[3].id,
    )
    db.add_all([kit_booking, kit_line, kit_unit])
    if kit_model:
        db.add(
            RentalBookingLine(
                id=uuid.uuid4(),
                organization_id=org_id,
                booking_id=kit_booking.id,
                model=kit_model,
                quantity=1,
                kit_id=kit.id,
                kit_name=kit.name,
            )
        )
    db.flush()
    return 1


def _rental_borrower_profile(db, org_id, created_by) -> Partner:
    """The partner profile of the borrower without an account."""
    name, email = _rental_borrowers(org_id)[2]
    profile = (
        db.query(Partner)
        .filter(
            Partner.organization_id == org_id,
            Partner.code == DEMO_RENTAL_PROFILE_CODE,
        )
        .first()
    )
    if profile is None:
        profile = Partner(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            code=DEMO_RENTAL_PROFILE_CODE,
            type='CUSTOMER',
            email=email,
            created_by=created_by,
        )
        db.add(profile)
        db.flush()
    return profile


def _create_rentals_demo(db, org_id, created_by) -> int:
    """Bookings around today, so the calendar shows every state its legend names:
    one late, one out today, one back today, one returned last week, one unit in
    service.
    """
    from app.modules.equipment.models import EquipmentAssignment
    from app.modules.rentals.models import (
        RentalBlock,
        RentalBooking,
        RentalBookingLine,
        RentalBookingUnit,
        RentalBufferRule,
    )

    if db.query(RentalBooking).filter(RentalBooking.organization_id == org_id).count():
        return 0

    now = datetime.now(UTC)
    local_at, later_today = _organization_day(db, org_id)
    # The returned loan starts nine days back, so its asset must be older: a
    # delivered one is created on the day its receipt closed.
    returned_start = local_at(-9, 9).astimezone(UTC)

    held = {
        row[0]
        for row in db.query(EquipmentAssignment.item_id)
        .filter(
            EquipmentAssignment.organization_id == org_id,
            EquipmentAssignment.checked_in_at.is_(None),
        )
        .all()
    }
    assets = [
        item
        for item in db.query(Item)
        .filter(
            Item.organization_id == org_id,
            Item.is_deleted.is_(False),
            Item.created_at <= returned_start,
        )
        .order_by(Item.name)
        .all()
        if item.id not in held
        and (item.meta_data or {}).get('equipment', {}).get('equipment_status')
        == 'AVAILABLE'
    ][:5]
    if len(assets) < 4:
        return 0

    created = 0

    borrowers = _rental_borrowers(org_id)
    profile = _rental_borrower_profile(db, org_id, created_by)

    def booking_for(
        item,
        *,
        status,
        borrower_index,
        starts_at,
        ends_at,
        picked_up_at=None,
        returned_at=None,
        condition=None,
        note=None,
    ):
        name, email = borrowers[borrower_index % len(borrowers)]
        booking = RentalBooking(
            id=uuid.uuid4(),
            organization_id=org_id,
            status=status,
            borrower_partner_id=profile.id if name == profile.name else None,
            borrower_name=name,
            borrower_email=email,
            starts_at=starts_at,
            ends_at=ends_at,
            picked_up_at=picked_up_at,
            returned_at=returned_at,
            note=note,
            created_by=created_by,
        )
        line = RentalBookingLine(
            id=uuid.uuid4(),
            organization_id=org_id,
            booking_id=booking.id,
            item_id=item.id,
            quantity=1,
        )
        unit = RentalBookingUnit(
            id=uuid.uuid4(),
            organization_id=org_id,
            booking_id=booking.id,
            line_id=line.id,
            item_id=item.id,
            condition=condition,
            returned_at=returned_at,
        )
        db.add_all([booking, line, unit])
        db.flush()
        return booking, unit

    # A loan that is late: the "Today" screen opens on it.
    late_booking, late_unit = booking_for(
        assets[0],
        status='PICKED_UP',
        borrower_index=2,
        starts_at=local_at(-3, 10).astimezone(UTC),
        ends_at=local_at(-1, 17).astimezone(UTC),
        picked_up_at=local_at(-3, 10).astimezone(UTC),
        note='late loan',
    )
    late_assignment = EquipmentAssignment(
        id=uuid.uuid4(),
        organization_id=org_id,
        item_id=assets[0].id,
        assigned_to_name=late_booking.borrower_name,
        assigned_to_email=late_booking.borrower_email,
        checked_out_at=late_booking.starts_at,
        expected_return_at=late_booking.ends_at,
        checked_out_by=created_by,
        checkout_notes='Handed out with the booking.',
    )
    db.add(late_assignment)
    # The unit points at the hand-out by plain column, so SQLAlchemy cannot order
    # the insert before the update: flush.
    db.flush()
    late_unit.assignment_id = late_assignment.id
    _set_equipment_status(assets[0], 'DEPLOYED')
    created += 1

    # A pickup for this afternoon, waiting on the desk.
    pickup_at = later_today(15)
    booking_for(
        assets[1],
        status='RESERVED',
        borrower_index=0,
        starts_at=pickup_at,
        ends_at=pickup_at + timedelta(days=3),
        note='pickup today',
    )
    created += 1

    # A return due this afternoon.
    today_booking, today_unit = booking_for(
        assets[2],
        status='PICKED_UP',
        borrower_index=1,
        starts_at=now - timedelta(days=2),
        ends_at=later_today(16),
        picked_up_at=now - timedelta(days=2),
        note='return today',
    )
    today_assignment = EquipmentAssignment(
        id=uuid.uuid4(),
        organization_id=org_id,
        item_id=assets[2].id,
        assigned_to_name=today_booking.borrower_name,
        assigned_to_email=today_booking.borrower_email,
        checked_out_at=today_booking.starts_at,
        expected_return_at=today_booking.ends_at,
        checked_out_by=created_by,
        checkout_notes='Handed out with the booking.',
    )
    db.add(today_assignment)
    db.flush()
    today_unit.assignment_id = today_assignment.id
    _set_equipment_status(assets[2], 'DEPLOYED')
    created += 1

    # One that came back last week, so the calendar has history.
    returned_booking, returned_unit = booking_for(
        assets[3],
        status='RETURNED',
        borrower_index=3,
        starts_at=returned_start,
        ends_at=local_at(-6, 12).astimezone(UTC),
        picked_up_at=returned_start,
        returned_at=local_at(-6, 12).astimezone(UTC),
        condition='GOOD',
        note='returned loan',
    )
    returned_assignment = EquipmentAssignment(
        id=uuid.uuid4(),
        organization_id=org_id,
        item_id=assets[3].id,
        assigned_to_name=returned_booking.borrower_name,
        assigned_to_email=returned_booking.borrower_email,
        checked_out_at=returned_booking.starts_at,
        expected_return_at=returned_booking.ends_at,
        checked_in_at=returned_booking.returned_at,
        checked_out_by=created_by,
        checked_in_by=created_by,
        checkin_condition='GOOD',
        checkout_notes='Handed out with the booking.',
    )
    db.add(returned_assignment)
    db.flush()
    returned_unit.assignment_id = returned_assignment.id
    created += 1

    # A unit in service, and the block that keeps it off the calendar.
    if len(assets) >= 5:
        db.add(
            RentalBlock(
                id=uuid.uuid4(),
                organization_id=org_id,
                item_id=assets[4].id,
                starts_at=local_at(-1, 9).astimezone(UTC),
                ends_at=local_at(4, 17).astimezone(UTC),
                reason='returned damaged — display replaced',
                source='SERVICE',
                booking_id=returned_booking.id,
                created_by=created_by,
            )
        )
        _set_equipment_status(assets[4], 'MAINTENANCE')

    created += _create_rentals_kit_demo(
        db, org_id, created_by, assets, local_at, profile.id
    )

    # A buffer on the first model, so the booking sheet and calendar show the gap.
    model = _rental_model_of(assets[0])
    if (
        model
        and not db.query(RentalBufferRule)
        .filter(
            RentalBufferRule.organization_id == org_id,
            RentalBufferRule.model == model,
        )
        .first()
    ):
        db.add(
            RentalBufferRule(
                id=uuid.uuid4(),
                organization_id=org_id,
                model=model,
                hours_before=2,
                hours_after=4,
            )
        )

    db.flush()
    return created


#: The customers the sales demo sells to: a café, a deli and a shop.
DEMO_SALES_CUSTOMERS = [
    ('Rose Café', 'SLS-001', 'orders@rose-cafe.example.com', 14),
    ('Corner Deli', 'SLS-002', 'orders@corner-deli.example.com', 7),
    ('Village Shop', 'SLS-003', 'shop@village-shop.example.com', None),
]


#: Per product on the dispatch shelf: enough for every order written, so
#: confirming one reserves all its lines.
DEMO_DISPATCH_STOCK = Decimal('40')

#: Days ago that stock arrived: before the first order shipped from it.
DEMO_DISPATCH_STOCK_AGE = 45


def _sales_products_with_stock(db, org_id, dispatch_shelf):
    """Up to four food templates on a shelf with stock, with each record.

    The record on the dispatch shelf stands for its product where there is one.
    """
    child_parents = {
        parent_id
        for (parent_id,) in db.query(StorageLocation.parent_id)
        .filter(
            StorageLocation.organization_id == org_id,
            StorageLocation.parent_id.isnot(None),
        )
        .distinct()
        .all()
    }
    best_item_by_template = {}
    for item in (
        db.query(Item)
        .filter(
            Item.organization_id == org_id,
            Item.is_deleted.is_(False),
            Item.quantity > Decimal('0.001'),
            Item.storage_location_id.isnot(None),
            Item.template_id.isnot(None),
            Item.module_name.is_(None),
        )
        .order_by(
            (Item.storage_location_id == dispatch_shelf.id).desc(),
            Item.quantity.desc(),
            Item.id,
        )
        .all()
    ):
        if item.storage_location_id in child_parents:
            continue
        best_item_by_template.setdefault(item.template_id, item)
    products = []
    for template in (
        db.query(ProductTemplate)
        .filter(
            ProductTemplate.organization_id == org_id,
            ProductTemplate.uom_id.isnot(None),
        )
        .order_by(ProductTemplate.name)
        .all()
    ):
        if template.id in best_item_by_template:
            products.append(template)
            if len(products) == 4:
                break
    stock_items = {
        product.id: best_item_by_template[product.id] for product in products
    }
    return products, stock_items


def _stock_the_dispatch_shelf(db, org_id, dispatch_shelf) -> int:
    """Put the products the sales demo sells on the one shelf orders ship from.

    An order draws from the exact place it ships from, so goods spread over zones
    could not leave on one delivery. Written before ``_open_the_shelves``, which
    opens these records.
    """
    from app.modules.sales.models import SalesOrder

    if db.query(SalesOrder).filter(SalesOrder.organization_id == org_id).count():
        return 0
    products, records = _sales_products_with_stock(db, org_id, dispatch_shelf)
    stocked = []
    for product in products:
        record = records[product.id]
        if record.storage_location_id == dispatch_shelf.id:
            continue
        stocked.append(
            Item(
                id=uuid.uuid4(),
                organization_id=org_id,
                storage_location_id=dispatch_shelf.id,
                category_id=record.category_id,
                template_id=product.id,
                name=product.name,
                brand=product.brand,
                uom_id=product.uom_id,
                quantity=DEMO_DISPATCH_STOCK,
                purchase_price=record.purchase_price,
                currency=record.currency,
                added_date=TODAY - timedelta(days=DEMO_DISPATCH_STOCK_AGE),
                is_deleted=False,
            )
        )
        # A product the low stock story put at its reorder point stays there.
        if product.min_quantity:
            product.min_quantity += float(DEMO_DISPATCH_STOCK)
    _anchor_records(db, org_id, stocked)
    db.add_all(stocked)
    db.flush()
    return len(stocked)


def _record_sales_dispatch(
    db,
    org_id,
    created_by,
    row,
    partner,
    shipped_on,
    *,
    stock_items,
    currency,
    tax_rate,
):
    """A completed WZ with the order's shipped lines, for the report to count."""
    from datetime import timedelta

    from app.modules.sales.models import SalesOrderDocument

    shipped_lines = [
        (line, line.quantity_shipped) for line in row.lines if line.quantity_shipped > 0
    ]
    if not shipped_lines:
        return None, []
    first_item = stock_items[shipped_lines[0][0].product_template_id]
    year = shipped_on.year
    next_seq = highest_document_seq(db, org_id, 'OUT', year) + 1
    created_at = datetime.combine(shipped_on, time(12, 0), tzinfo=UTC)
    document = Document(
        id=uuid.uuid4(),
        organization_id=org_id,
        type=DocumentType.OUT.value,
        number=f'OUT/{year}/{next_seq:03d}',
        status=DocumentStatus.COMPLETED.value,
        partner_id=partner.id,
        partner_snapshot={'name': partner.name, 'code': partner.code},
        source_location_id=first_item.storage_location_id,
        scheduled_date=shipped_on,
        currency=currency,
        created_by=created_by,
        created_at=created_at - _CONFIRMED_AFTER - timedelta(hours=1),
        confirmed_by=created_by,
        confirmed_at=created_at - _CONFIRMED_AFTER,
        completed_by=created_by,
        completed_at=created_at,
    )
    for line_number, (line, shipped) in enumerate(shipped_lines, start=1):
        item = stock_items[line.product_template_id]
        template = db.get(ProductTemplate, line.product_template_id)
        document.lines.append(
            DocumentLine(
                id=uuid.uuid4(),
                document_id=document.id,
                item_id=item.id,
                product_template_id=line.product_template_id,
                name=line.name,
                brand=template.brand if template else None,
                barcode=template.barcode if template else None,
                quantity=shipped,
                expected_quantity=shipped,
                done_quantity=shipped,
                uom_id=line.uom_id,
                unit_price=line.unit_price,
                tax_rate=tax_rate,
                currency=currency,
                line_number=line_number,
                source_location_id=item.storage_location_id,
                product_snapshot={'name': line.name, 'seed': DOC_SEED_MARKER},
                meta_data={
                    'sales': {
                        'order_line_id': str(line.id),
                        'line_number': line.line_number,
                    }
                },
            )
        )
    recompute_document_values(document)
    db.add(document)
    db.flush()
    row.documents.append(SalesOrderDocument(document_id=document.id))
    return document, shipped_lines


def _write_sales_invoice_record(
    db,
    org_id,
    row,
    partner,
    document,
    shipped_lines,
    *,
    products,
    units,
    currency,
    state,
    invoice_number=None,
):
    """The invoice record one completed dispatch makes ready."""
    from app.modules.sales._invoice import Shipment, build_record
    from app.modules.sales.models import SalesInvoiceRecord

    data = build_record(
        row,
        shipped_lines,
        partner=partner,
        codes={product.id: product.sku or product.barcode for product in products},
        units=units,
        currency=currency,
        shipment=Shipment(document.id, document.number, document.completed_at.date()),
    )
    db.add(
        SalesInvoiceRecord(
            organization_id=org_id,
            order_id=row.id,
            data=data.model_dump(mode='json'),
            state=state,
            invoice_number=invoice_number,
        )
    )


def _create_sales_demo(db, org_id, created_by, dispatch_shelf) -> int:
    """Orders around today, so the module's first screen has all its states.

    The café has a late, partly shipped order with an advance paid and a closed
    one; the deli an order from its own link awaiting confirmation; the shop an
    offer. Prices has base prices and one list, partners' tabs have terms and
    orders, and shipments have invoice records (one to invoice, one invoiced).
    Orders ship from the dispatch shelf, so confirming asks for no place.
    """
    from datetime import timedelta

    from app.models.uom import Uom
    from app.modules.sales._state import line_totals
    from app.modules.sales.models import (
        SalesBasePrice,
        SalesCustomerTerms,
        SalesOrder,
        SalesOrderLine,
        SalesPayment,
        SalesPriceList,
        SalesSettings,
    )
    from app.modules.sales.schemas import Asked, AskedOrderLine

    if db.query(SalesOrder).filter(SalesOrder.organization_id == org_id).count():
        return 0
    products, stock_items = _sales_products_with_stock(db, org_id, dispatch_shelf)
    if len(products) < 3:
        return 0
    if (
        not db.query(SalesSettings)
        .filter(SalesSettings.organization_id == org_id)
        .count()
    ):
        db.add(
            SalesSettings(
                organization_id=org_id, dispatch_location_id=dispatch_shelf.id
            )
        )

    today = datetime.now(UTC).date()
    customers: list[Partner] = []
    for name, code, email, _days in DEMO_SALES_CUSTOMERS:
        partner = (
            db.query(Partner)
            .filter(Partner.organization_id == org_id, Partner.code == code)
            .first()
        )
        if partner is None:
            partner = Partner(
                id=uuid.uuid4(),
                organization_id=org_id,
                name=name,
                code=code,
                type='CUSTOMER',
                email=email,
                created_by=created_by,
            )
            db.add(partner)
        customers.append(partner)
    db.flush()

    prices = [Decimal('12.50'), Decimal('8.90'), Decimal('24.00'), Decimal('5.40')]
    for product, price in zip(products, prices, strict=False):
        db.add(
            SalesBasePrice(
                organization_id=org_id, product_template_id=product.id, price=price
            )
        )
    wholesale = SalesPriceList(
        id=uuid.uuid4(),
        organization_id=org_id,
        name='Cafés and delis',
        rule_percent=Decimal('-8'),
    )
    db.add(wholesale)
    db.flush()
    for partner, (_name, _code, _email, days) in zip(
        customers, DEMO_SALES_CUSTOMERS, strict=True
    ):
        db.add(
            SalesCustomerTerms(
                organization_id=org_id,
                partner_id=partner.id,
                price_list_id=wholesale.id if days else None,
                payment_terms_days=days,
            )
        )

    currency = _org_currency(db, org_id)
    units = {product.id: db.get(Uom, product.uom_id).symbol for product in products}
    tax_rate = _org_tax_rates(db, org_id)[0]
    tax_factor = (tax_rate or Decimal('0')) / Decimal('100')
    created = 0

    def order(
        suffix,
        partner,
        status,
        lines,
        *,
        origin='typed',
        promised=None,
        shipped_share=Decimal('0'),
        valid_until=None,
        ended_at=None,
        last_shipped_on=None,
    ):
        nonlocal created
        # An order that has shipped was written by then, not today.
        year = (last_shipped_on or today).year
        row = SalesOrder(
            id=uuid.uuid4(),
            organization_id=org_id,
            number=f'ZK/{year}/D{suffix}',
            status=status,
            origin=origin,
            partner_id=partner.id,
            promised_date=promised,
            valid_until=valid_until,
            currency=None,
            created_by=created_by,
            last_shipped_on=last_shipped_on,
            ended_at=ended_at,
            ended_by='seller' if ended_at else None,
            confirmed_at=datetime.now(UTC)
            if status in ('CONFIRMED', 'CLOSED')
            else None,
        )
        db.add(row)
        for number, (product, quantity) in enumerate(lines, start=1):
            price = prices[products.index(product)]
            net = (price * quantity).quantize(Decimal('0.01'))
            tax = (net * tax_factor).quantize(Decimal('0.01'))
            shipped = (quantity * shipped_share).quantize(Decimal('0.001'))
            if shipped > 0:
                shelf = stock_items[product.id].quantity
                cap = (shelf / 2).quantize(Decimal('0.001'), rounding=ROUND_HALF_UP)
                shipped = min(shipped, cap)
            row.lines.append(
                SalesOrderLine(
                    line_number=number,
                    product_template_id=product.id,
                    name=product.name,
                    is_stock=True,
                    quantity=quantity,
                    uom_id=product.uom_id,
                    list_price=price,
                    price_source='base',
                    discount_percent=Decimal('0'),
                    unit_price=price,
                    tax_rate=tax_rate,
                    line_net=net,
                    line_tax=tax,
                    line_gross=net + tax,
                    quantity_shipped=shipped,
                    quantity_reserved=quantity - shipped
                    if status == 'CONFIRMED'
                    else Decimal('0'),
                )
            )
        db.flush()
        created += 1
        return row

    first, second, third = products[0], products[1], products[2]
    late = order(
        '001',
        customers[0],
        'CONFIRMED',
        [(first, Decimal('20')), (second, Decimal('10'))],
        promised=today - timedelta(days=2),
        shipped_share=Decimal('0.5'),
        last_shipped_on=today - timedelta(days=3),
    )
    db.add(
        SalesPayment(
            organization_id=org_id,
            order_id=late.id,
            paid_on=today - timedelta(days=4),
            amount=Decimal('100.00'),
            method='transfer',
            note='Advance',
            created_by=created_by,
        )
    )
    done_qty = min(
        Decimal('6'),
        (stock_items[third.id].quantity / 2).quantize(
            Decimal('0.001'), rounding=ROUND_HALF_UP
        ),
    )
    done = order(
        '002',
        customers[0],
        'CLOSED',
        [(third, done_qty)],
        promised=today - timedelta(days=42),
        shipped_share=Decimal('1'),
        ended_at=datetime.now(UTC) - timedelta(days=39),
        last_shipped_on=today - timedelta(days=40),
    )
    db.add(
        SalesPayment(
            organization_id=org_id,
            order_id=done.id,
            paid_on=today - timedelta(days=38),
            amount=done.lines[0].line_gross,
            method='cash',
            created_by=created_by,
        )
    )
    late_doc, late_lines = _record_sales_dispatch(
        db,
        org_id,
        created_by,
        late,
        customers[0],
        today - timedelta(days=3),
        stock_items=stock_items,
        currency=currency,
        tax_rate=tax_rate,
    )
    done_doc, done_lines = _record_sales_dispatch(
        db,
        org_id,
        created_by,
        done,
        customers[0],
        today - timedelta(days=40),
        stock_items=stock_items,
        currency=currency,
        tax_rate=tax_rate,
    )
    _number_the_seeded_documents_by_date(db, org_id)
    if late_doc is not None:
        _write_sales_invoice_record(
            db,
            org_id,
            late,
            customers[0],
            late_doc,
            late_lines,
            products=products,
            units=units,
            currency=currency,
            state='ready',
        )
    if done_doc is not None:
        _write_sales_invoice_record(
            db,
            org_id,
            done,
            customers[0],
            done_doc,
            done_lines,
            products=products,
            units=units,
            currency=currency,
            state='invoiced',
            invoice_number=f'FV/{done_doc.scheduled_date.year}/118',
        )
    waiting = order(
        '003',
        customers[1],
        'AWAITING',
        [(first, Decimal('8')), (third, Decimal('2'))],
        origin='link',
        promised=today + timedelta(days=3),
    )
    waiting.asked = Asked(
        wanted_date=waiting.promised_date,
        customer_reference=waiting.customer_reference,
        note=waiting.note,
        total_gross=line_totals(waiting.lines)[2],
        lines=[
            AskedOrderLine(
                line_id=line.id,
                product_template_id=line.product_template_id,
                name=line.name,
                quantity=line.quantity,
                unit=units.get(line.product_template_id),
                price_from_quantity=None,
            )
            for line in waiting.lines
            if line.product_template_id is not None
        ],
    ).model_dump(mode='json')
    order(
        '004',
        customers[2],
        'OFFER',
        [(second, Decimal('30'))],
        valid_until=today + timedelta(days=7),
    )
    db.flush()
    return created


def _create_order_link_demo(db, org_id, created_by) -> int:
    """Links for the deli (with its waiting order) and the shop."""
    import secrets

    from app.core.public_api import core_api
    from app.core.public_links import public_token_hash
    from app.modules.order_link.models import OrderLink, OrderLinkOrder
    from app.modules.sales.models import SalesOrder

    if db.query(OrderLink).filter(OrderLink.organization_id == org_id).count():
        return 0
    created = 0
    for index in (1, 2):
        partner = (
            db.query(Partner)
            .filter(
                Partner.organization_id == org_id,
                Partner.code == DEMO_SALES_CUSTOMERS[index][1],
            )
            .first()
        )
        if partner is None:
            continue
        token = secrets.token_urlsafe(32)
        link = OrderLink(
            id=uuid.uuid4(),
            organization_id=org_id,
            partner_id=partner.id,
            token_sha256=public_token_hash(token),
            token_sealed=core_api.secrets.encrypt_for_module('order_link', token),
            status='ACTIVE',
            created_by=created_by,
        )
        db.add(link)
        db.flush()
        waiting = (
            db.query(SalesOrder)
            .filter(
                SalesOrder.organization_id == org_id,
                SalesOrder.partner_id == partner.id,
                SalesOrder.origin == 'link',
            )
            .first()
        )
        if waiting is not None:
            link.last_opened_at = link.last_used_at = datetime.now(UTC)
            db.add(
                OrderLinkOrder(
                    organization_id=org_id,
                    partner_id=partner.id,
                    link_id=link.id,
                    order_id=waiting.id,
                    number=waiting.number,
                    submit_key=f'demo-{waiting.number}',
                )
            )
        created += 1
    db.flush()
    return created


def _rental_model_of(item) -> str | None:
    template = getattr(item, 'template', None)
    if template is not None and getattr(template, 'name', None):
        return str(template.name)
    meta = (item.meta_data or {}).get('equipment', {})
    model = str(meta.get('model') or '').strip()
    return model or None


def _set_equipment_status(item, status: str) -> None:
    meta = dict(item.meta_data or {})
    equipment_ns = dict(meta.get('equipment') or {})
    equipment_ns['equipment_status'] = status
    meta['equipment'] = equipment_ns
    item.meta_data = meta


def _create_inspection_demo(db, org_id, created_by) -> int:
    """Inspection plans with terms overdue, coming up and far off.

    One desktop failed its safety test and is out of use. Returns the plan count.
    """
    from app.modules.equipment.models import (
        EquipmentInspectionPlan,
        EquipmentMaintenanceLog,
    )

    if (
        db.query(EquipmentInspectionPlan)
        .filter(EquipmentInspectionPlan.organization_id == org_id)
        .count()
    ):
        return 0

    assets = (
        db.query(Item)
        .filter(Item.organization_id == org_id, Item.is_deleted.is_(False))
        .order_by(Item.serial_number)
    )
    currency = _org_currency(db, org_id)
    plans = {}
    for (
        name,
        fragment,
        whole_category,
        months,
        due_in,
        performer,
    ) in DEMO_INSPECTION_PLANS:
        item = assets.filter(Item.name.ilike(f'%{fragment}%')).first()
        if item is None:
            continue
        plan = EquipmentInspectionPlan(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            category_id=item.category_id if whole_category else None,
            item_id=None if whole_category else item.id,
            interval_months=months,
            first_due_date=TODAY + timedelta(days=due_in),
            reminder_days=30,
            usual_performer=performer,
            created_by=created_by,
        )
        db.add(plan)
        plans[fragment] = plan
    db.flush()

    for fragment, result, days_ago, note in DEMO_INSPECTIONS:
        plan = plans.get(fragment)
        if plan is None:
            continue
        # Any covered asset on the shelf that existed that day: holders and ages
        # were drawn at random by earlier steps.
        done_on = TODAY - timedelta(days=days_ago)
        covered = assets.filter(
            Item.category_id == plan.category_id
            if plan.category_id
            else Item.id == plan.item_id
        )
        item = next(
            (
                asset
                for asset in covered.all()
                if (asset.meta_data or {}).get('equipment', {}).get('equipment_status')
                == 'AVAILABLE'
                and asset.created_at.astimezone(UTC).date() <= done_on
            ),
            None,
        )
        if item is None:
            continue
        db.add(
            EquipmentMaintenanceLog(
                id=uuid.uuid4(),
                organization_id=org_id,
                item_id=item.id,
                maintenance_type='INSPECTION',
                title=plan.name,
                description=note,
                cost=Decimal('45.00'),
                currency=currency,
                performed_at=done_on,
                performed_by=plan.usual_performer,
                plan_id=plan.id,
                inspection_result=result,
                created_by=created_by,
            )
        )
        if result == 'FAILED':
            _set_equipment_status(item, 'OUT_OF_USE')

    db.flush()
    return len(plans)


def _create_maintenance_demo(db, org_id, created_by) -> int:
    """One asset in the workshop, one with a service history, so "In Maintenance"
    is not zero.
    """
    from app.modules.equipment.models import EquipmentMaintenanceLog

    if (
        db.query(EquipmentMaintenanceLog)
        .filter(EquipmentMaintenanceLog.organization_id == org_id)
        .count()
    ):
        return 0

    currency = _org_currency(db, org_id)
    created = 0
    for fragment, kind, title, description, days_ago, still_open in DEMO_MAINTENANCE:
        item = (
            db.query(Item)
            .filter(
                Item.organization_id == org_id,
                Item.is_deleted.is_(False),
                Item.name.ilike(f'%{fragment}%'),
            )
            .order_by(Item.serial_number)
            .first()
        )
        if item is None:
            continue
        performed = TODAY - timedelta(days=days_ago)
        db.add(
            EquipmentMaintenanceLog(
                id=uuid.uuid4(),
                organization_id=org_id,
                item_id=item.id,
                maintenance_type=kind,
                title=title,
                description=description,
                cost=None if still_open else Decimal('120.00'),
                currency=currency,
                performed_at=performed,
                performed_by='Northgate IT Distribution',
                next_maintenance_at=None
                if still_open
                else performed + timedelta(days=365),
                created_by=created_by,
            )
        )
        if still_open:
            meta = dict(item.meta_data or {})
            equipment_ns = dict(meta.get('equipment') or {})
            equipment_ns['equipment_status'] = 'MAINTENANCE'
            meta['equipment'] = equipment_ns
            item.meta_data = meta
        created += 1

    db.flush()
    return created


def _create_production_demo(db, org_id, created_by, maker_ids) -> int:
    """The workshop's production runs: one finished, one under way, four planned.

    The finished run is made as the application makes one (draft, then a
    completion that draws the ingredients ``_stock_the_workshop`` put on the
    shelves and prices them off their cost layers). The one under way is partly
    made; the planned ones are drafts with a day each.
    """
    parent_id = maker_ids.get('Plum Butter') if maker_ids else None
    if parent_id is None:
        return 0

    existing = (
        db.query(ProductionOrder)
        .filter(
            ProductionOrder.organization_id == org_id,
            ProductionOrder.output_template_id == parent_id,
        )
        .count()
    )
    if existing:
        return 0

    shelf = _workshop_shelf(db, org_id, 'Dry Goods')
    if shelf is None:
        return 0
    # The completion runs on its own connection and must see these rows.
    db.commit()

    async def _produce(adb) -> int:
        from app.core.contracts import UserContextDTO
        from app.modules.maker import production_service
        from app.modules.maker._schemas_production import (
            ProductionOrderCreate,
            ProductionStepTick,
        )

        user = await adb.get(User, created_by)
        context = UserContextDTO(
            id=user.id,
            email=user.email,
            role=user.role,
            organization_id=org_id,
        )
        order = await production_service.create_order(
            adb,
            org_id,
            ProductionOrderCreate(
                output_template_id=parent_id,
                planned_qty=MAKER_RUN_PLANNED,
                output_location_id=shelf.id,
                notes=MAKER_RUN_NOTES,
            ),
            context,
        )
        await production_service.complete_production(
            adb, org_id, order.id, context, actual_qty=MAKER_RUN_MADE
        )
        await adb.commit()
        count = 1

        # The run under way: ingredients off the shelves, two of four steps done,
        # first jars shelved in their own batch.
        under_way = await production_service.create_order(
            adb,
            org_id,
            ProductionOrderCreate(
                output_template_id=parent_id,
                planned_qty=MAKER_RUN_UNDER_WAY_PLANNED,
                output_location_id=shelf.id,
                notes=MAKER_RUN_UNDER_WAY_NOTES,
                confirm_shortage=True,
            ),
            context,
        )
        started = TODAY - timedelta(days=MAKER_RUN_STARTED_DAYS_AGO)
        await production_service.start_production(
            adb, org_id, under_way.id, context, started_on=started
        )
        for index in (0, 1):
            await production_service.tick_step(
                adb,
                org_id,
                under_way.id,
                index,
                ProductionStepTick(done_on=started),
                context,
            )
        await production_service.record_portion(
            adb,
            org_id,
            under_way.id,
            context,
            qty=MAKER_RUN_UNDER_WAY_FIRST_JARS,
            made_on=TODAY - timedelta(days=1),
            lot_name=MAKER_RUN_UNDER_WAY_FIRST_JARS_BATCH,
        )
        count += 1

        # The days ahead, each a draft with a planned day.
        for days_ahead, kilos, notes in MAKER_PLANNED_RUNS:
            await production_service.create_order(
                adb,
                org_id,
                ProductionOrderCreate(
                    output_template_id=parent_id,
                    planned_qty=kilos,
                    output_location_id=shelf.id,
                    production_date=TODAY + timedelta(days=days_ahead),
                    notes=notes,
                    confirm_shortage=True,
                ),
                context,
            )
            count += 1
        await adb.commit()
        return count

    return _run_on_own_engine(_produce)


def _workshop_shelf(db, org_id, zone: str):
    """The first shelf of a food zone (Cold Storage, Dry Goods, ...)."""
    hierarchy = {
        loc.id: loc
        for loc in db.query(StorageLocation).filter(
            StorageLocation.organization_id == org_id
        )
    }
    leaves = sorted(_get_food_leaf_locations(hierarchy), key=lambda loc: loc.name)
    shelves = _food_leaves_by_zone(hierarchy, leaves).get(zone) or []
    return shelves[0] if shelves else None


def _stock_the_workshop(db, org_id, maker_ids) -> int:
    """Put the recipe's ingredients on the shelves, each at a price.

    Plain records, so ``_open_the_shelves`` gives them a movement and cost layer
    for the run to draw and the recipe to cost. A top-up run adds nothing here.
    """
    currency = _org_currency(db, org_id)
    created = 0
    for name, kilos, price, zone, days_ago in MAKER_STOCK:
        template_id = maker_ids.get(name)
        shelf = _workshop_shelf(db, org_id, zone)
        if template_id is None or shelf is None:
            continue
        if db.query(Item).filter(Item.template_id == template_id).count():
            continue
        template = db.get(ProductTemplate, template_id)
        item = Item(
            id=uuid.uuid4(),
            organization_id=org_id,
            storage_location_id=shelf.id,
            template_id=template_id,
            name=name,
            brand=template.brand,
            uom_id=template.uom_id,
            quantity=kilos,
            purchase_price=price,
            currency=currency,
            added_date=TODAY - timedelta(days=days_ago),
            is_deleted=False,
        )
        _anchor_records(db, org_id, [item])
        db.add(item)
        created += 1
    db.flush()
    return created


def _create_stock_take_demo(db, org_id, created_by) -> int:
    """One closed count that found something: short on two lines, over on one, so
    the discrepancy, reason and tolerance machinery shows.
    """
    from app.modules.stock_takes.models import (
        StockTake,
        StockTakeDiscrepancyCode,
        StockTakeStatus,
    )

    if (
        db.query(StockTake)
        .filter(
            StockTake.organization_id == org_id,
            StockTake.name.like(f'{SEED_PREFIX}%'),
        )
        .count()
    ):
        return 0

    location = (
        db.query(StorageLocation)
        .filter(
            StorageLocation.organization_id == org_id,
            StorageLocation.name == 'Dry Goods',
        )
        .first()
    )
    if location is None:
        return 0

    rows = (
        db.query(Item)
        .filter(
            Item.organization_id == org_id,
            Item.is_deleted.is_(False),
            Item.storage_location_id.in_(
                db.query(StorageLocation.id).filter(
                    StorageLocation.parent_id == location.id
                )
            ),
        )
        .limit(8)
        .all()
    )
    if not rows:
        return 0

    take = StockTake(
        id=uuid.uuid4(),
        organization_id=org_id,
        storage_location_id=location.id,
        user_id=created_by,
        name=f'{SEED_PREFIX}{DEMO_STOCK_TAKE_TITLE}',
        description=DEMO_STOCK_TAKE_DESCRIPTION,
        status=StockTakeStatus.COMPLETED,
        started_at=datetime.now(UTC) - timedelta(days=3, hours=2),
        completed_at=datetime.now(UTC) - timedelta(days=3),
        blind_mode=False,
        require_full_count=True,
        tolerance_percent=Decimal('2.00'),
    )
    db.add(take)
    db.flush()

    #: (index into rows, what the counter found relative to the system)
    differences = {0: Decimal('-1'), 3: Decimal('-2'), 5: Decimal('1')}
    reasons = {
        0: StockTakeDiscrepancyCode.MISCOUNT,
        3: StockTakeDiscrepancyCode.DAMAGE,
        5: StockTakeDiscrepancyCode.WRONG_LOCATION,
    }
    for index, item in enumerate(rows):
        # A shelf cannot be short by more than it holds.
        delta = max(differences.get(index, Decimal('0')), -item.quantity)
        counted = item.quantity + delta
        db.add(
            StockTakeItem(
                id=uuid.uuid4(),
                stock_take_id=take.id,
                item_id=item.id,
                item_name=item.name,
                item_brand=item.brand,
                uom_id=item.uom_id,
                system_quantity=item.quantity,
                counted_quantity=counted,
                is_discrepancy=1 if delta else 0,
                discrepancy_reason_code=reasons.get(index).value if delta else None,
            )
        )

    db.flush()
    return 1


#: The ingredients name products the food catalogue seeds, so the "I can cook"
#: filter has something true to answer with.
DEMO_RECIPES = [
    # (name, description, servings, minutes, tags, ingredients, instructions)
    #
    # An ingredient is (catalogue name, quantity[, unit symbol]). Without a symbol
    # it counts in the template's unit, right only for what is counted whole (a
    # can, a pack, an onion). Weighed or poured things are stated in grams,
    # liquids too (the template records a bottle's weight, not volume): as
    # fractions of a jar they were rounded up to whole units and scaling looked
    # broken. Grams meet the stock through the template's unit weight.
    #
    # Coconut Milk, Parmesan, Feta and Fresh Basil are deliberately not in the
    # catalogue, so four recipes are near misses and "I can cook" means something.
    (
        'Tomato and Chickpea Stew',
        'One pot, thirty minutes, everything from the pantry shelf.',
        4,
        30,
        ['quick', 'vegetarian'],
        [
            ('Canned Chickpeas', Decimal('2')),
            ('Tomato Passata', Decimal('500'), UOM_GRAM),
            ('Extra Virgin Olive Oil', Decimal('25'), UOM_GRAM),
            ('Sweet Paprika', Decimal('3'), UOM_GRAM),
        ],
        '1. Warm the oil and toast the paprika for thirty seconds.\n'
        '2. Add the passata and the drained chickpeas.\n'
        '3. Simmer for twenty minutes, season and serve with bread.',
    ),
    (
        'Spaghetti with Garlic and Oil',
        'The five-ingredient supper worth knowing by heart.',
        2,
        20,
        ['quick', 'pasta'],
        [
            ('Spaghetti 500g', Decimal('200'), UOM_GRAM),
            ('Extra Virgin Olive Oil', Decimal('40'), UOM_GRAM),
            ('Granulated Garlic', Decimal('3'), UOM_GRAM),
            ('Salt', Decimal('10'), UOM_GRAM),
        ],
        '1. Cook the spaghetti in well-salted water.\n'
        '2. Warm the oil gently with the garlic; do not let it brown.\n'
        '3. Toss the drained pasta in the oil with a splash of cooking water.',
    ),
    (
        'Chicken Curry with Jasmine Rice',
        'A weeknight curry from the freezer and the spice drawer.',
        4,
        40,
        ['dinner'],
        [
            ('Chicken Breast Fillet', Decimal('600'), UOM_GRAM),
            ('Jasmine Rice 1kg', Decimal('300'), UOM_GRAM),
            ('Curry Powder', Decimal('10'), UOM_GRAM),
            ('Peeled Tomatoes 400g', Decimal('1')),
            ('Coconut Milk', Decimal('400'), UOM_ML),
        ],
        '1. Brown the diced chicken, then stir in the curry powder.\n'
        '2. Add the tomatoes and coconut milk; simmer for twenty minutes.\n'
        '3. Serve over the rice.',
    ),
    (
        'Penne with Red Pesto',
        'Fifteen minutes, one pan, no chopping board.',
        2,
        15,
        ['quick', 'pasta', 'vegetarian'],
        [
            ('Penne Pasta', Decimal('200'), UOM_GRAM),
            ('Red Pesto', Decimal('90'), UOM_GRAM),
            ('Cherry Tomatoes', Decimal('250'), UOM_GRAM),
            ('Parmesan', Decimal('40'), UOM_GRAM),
        ],
        '1. Cook the penne.\n'
        '2. Halve the tomatoes and warm them in the pesto.\n'
        '3. Toss with the pasta and finish with grated parmesan.',
    ),
    (
        'Overnight Oats with Blueberries',
        'Made the evening before, eaten on the way out.',
        2,
        10,
        ['breakfast', 'vegetarian'],
        [
            ('Rolled Oats', Decimal('100'), UOM_GRAM),
            ('Natural Yoghurt 400g', Decimal('300'), UOM_GRAM),
            ('Frozen Blueberries', Decimal('120'), UOM_GRAM),
            ('Wildflower Honey', Decimal('20'), UOM_GRAM),
        ],
        '1. Stir the oats into the yoghurt with a spoon of honey.\n'
        '2. Fold in the blueberries straight from the freezer.\n'
        '3. Cover and leave in the fridge overnight.',
    ),
    (
        'Banana Bread',
        'What the bananas going brown on the counter are for.',
        8,
        70,
        ['baking'],
        [
            ('Bananas', Decimal('500'), UOM_GRAM),
            ('Wheat Flour Type 550', Decimal('250'), UOM_GRAM),
            ('Sugar 1kg', Decimal('150'), UOM_GRAM),
            ('Eggs', Decimal('3')),
            ('Butter 82%', Decimal('100'), UOM_GRAM),
            ('Baking Powder', Decimal('8'), UOM_GRAM),
            ('Walnuts', Decimal('100'), UOM_GRAM),
        ],
        '1. Mash the bananas and beat in the melted butter, sugar and eggs.\n'
        '2. Fold in the flour, baking powder and chopped walnuts.\n'
        '3. Bake in a lined loaf tin at 175 C for about an hour.',
    ),
    (
        'Shakshuka',
        'Eggs poached in a spiced tomato sauce, straight from the pan.',
        2,
        25,
        ['breakfast', 'vegetarian'],
        [
            ('Eggs', Decimal('4')),
            ('Peeled Tomatoes 400g', Decimal('1')),
            ('Sweet Paprika', Decimal('3'), UOM_GRAM),
            ('Extra Virgin Olive Oil', Decimal('25'), UOM_GRAM),
            ('Onions', Decimal('1')),
            ('Feta', Decimal('100'), UOM_GRAM),
        ],
        '1. Soften the sliced onion in the oil with the paprika.\n'
        '2. Add the tomatoes and simmer until thick.\n'
        '3. Make four wells, crack in the eggs, cover and cook until set.\n'
        '4. Crumble the feta over the top.',
    ),
    (
        'Pancakes with Strawberries',
        'Saturday breakfast, twelve thin pancakes.',
        4,
        30,
        ['breakfast'],
        [
            ('Wheat Flour Type 550', Decimal('250'), UOM_GRAM),
            ('UHT Milk 3.2%', Decimal('500'), UOM_GRAM),
            ('Eggs', Decimal('3')),
            ('Strawberries', Decimal('300'), UOM_GRAM),
            ('Sunflower Oil', Decimal('25'), UOM_GRAM),
        ],
        '1. Whisk the flour, milk and eggs into a thin batter; rest it ten minutes.\n'
        '2. Fry in a lightly oiled pan, a ladle at a time.\n'
        '3. Serve with sliced strawberries.',
    ),
    (
        'Tuna Pasta Salad',
        'A lunchbox that keeps until Wednesday.',
        3,
        20,
        ['quick', 'pasta'],
        [
            ('Fusilli Pasta', Decimal('300'), UOM_GRAM),
            ('Tuna in Oil', Decimal('1')),
            ('Canned Sweetcorn', Decimal('1')),
            ('Mayonnaise', Decimal('75'), UOM_GRAM),
            ('Cucumber', Decimal('1')),
            ('Fresh Basil', Decimal('10'), UOM_GRAM),
        ],
        '1. Cook the fusilli and cool it under running water.\n'
        '2. Mix with the tuna, sweetcorn, diced cucumber and mayonnaise.\n'
        '3. Tear the basil over the top before serving.',
    ),
]


#: What the pantry holds that stands in for a near miss's missing ingredient:
#: (ingredient name, catalogue name).
DEMO_SUBSTITUTES = [
    ('Coconut Milk', 'Cream 30%'),
    ('Parmesan', 'Gouda Cheese'),
    ('Fresh Basil', 'Dried Basil'),
]


def _create_recipes_demo(db, org_id, created_by) -> int:
    """Recipes cooked from the shelf this seed just filled, and a few near misses,
    for the "I can cook" filter.
    """
    from app.modules.recipes._allergens import infer_allergens
    from app.modules.recipes.models.recipe import Recipe, RecipeIngredient

    if (
        db.query(Recipe)
        .filter(Recipe.organization_id == org_id)
        .filter(Recipe.name.in_([name for name, *_rest in DEMO_RECIPES]))
        .count()
    ):
        return 0

    templates = {
        row[0]: (row[1], row[2])
        for row in db.query(
            ProductTemplate.name, ProductTemplate.id, ProductTemplate.uom_id
        )
        .filter(ProductTemplate.organization_id == org_id)
        .all()
    }

    uom_ids = _resolve_uom_ids(db)

    created = 0
    for (
        name,
        description,
        servings,
        minutes,
        tags,
        ingredients,
        instructions,
    ) in DEMO_RECIPES:
        recipe = Recipe(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=name,
            description=description,
            instructions=instructions,
            servings=servings,
            prep_time_minutes=minutes,
            tags=tags,
            created_by=created_by,
        )
        db.add(recipe)
        db.flush()

        for sort_order, (ingredient_name, quantity, *symbol) in enumerate(ingredients):
            template_id, uom_id = templates.get(ingredient_name, (None, None))
            if symbol:
                uom_id = uom_ids[symbol[0]]
            # A line with only a count is in pieces, or the list reads "1 —".
            uom_id = uom_id or uom_ids[UOM_PIECE]
            db.add(
                RecipeIngredient(
                    id=uuid.uuid4(),
                    recipe_id=recipe.id,
                    template_id=template_id,
                    uom_id=uom_id,
                    name=ingredient_name,
                    quantity=quantity,
                    sort_order=sort_order,
                    # Written straight to the table: run the form's inference.
                    allergens=infer_allergens(ingredient_name),
                )
            )
        created += 1

    _name_demo_substitutes(db, org_id, templates)
    db.flush()
    return created


def _name_demo_substitutes(db, org_id, templates) -> None:
    from app.modules.recipes._name_matching import match_key
    from app.modules.recipes.models import RecipeSubstitute

    for ingredient_name, substitute_name in DEMO_SUBSTITUTES:
        if substitute_name not in templates:
            continue
        db.add(
            RecipeSubstitute(
                organization_id=org_id,
                name_key=match_key(ingredient_name),
                substitute_template_id=templates[substitute_name][0],
                substitute_name_key=match_key(substitute_name),
            )
        )


DEMO_MEAL_PLAN_NAME = 'This week'
DEMO_SHOPPING_LIST_NAME = 'Weekly shop'

#: (weekday offset from Monday, slot, recipe name). Breakfast and dinner only, so
#: the plan looks lived by.
DEMO_MEAL_PLAN = [
    (0, 'BREAKFAST', 'Overnight Oats with Blueberries'),
    (0, 'DINNER', 'Tomato and Chickpea Stew'),
    (1, 'DINNER', 'Spaghetti with Garlic and Oil'),
    (2, 'BREAKFAST', 'Overnight Oats with Blueberries'),
    (2, 'DINNER', 'Chicken Curry with Jasmine Rice'),
    (3, 'DINNER', 'Tuna Pasta Salad'),
    (4, 'DINNER', 'Penne with Red Pesto'),
    (5, 'BREAKFAST', 'Pancakes with Strawberries'),
    (5, 'DINNER', 'Shakshuka'),
    (6, 'BREAKFAST', 'Banana Bread'),
]

#: What the plan is short of (ingredients no shelf holds) plus two staples.
#: (name, quantity, note, unit symbol when no product names one). An uncatalogued
#: line takes the recipe's measure.
DEMO_SHOPPING_ITEMS = [
    ('Coconut Milk', Decimal('400'), 'For the curry on Wednesday', UOM_ML),
    ('Parmesan', Decimal('40'), 'For the penne on Friday', UOM_GRAM),
    ('Feta', Decimal('100'), 'Shakshuka on Saturday', UOM_GRAM),
    ('Fresh Basil', Decimal('10'), 'Tuna pasta salad', UOM_GRAM),
    ('UHT Milk 3.2%', Decimal('2'), None),
    ('Bananas', Decimal('1'), None),
]


def _create_meal_plan_demo(db, org_id, created_by, *, with_list=True) -> int:
    """This week's plan, cooked from the seeded recipes, and the shop it needs,
    linked the way the planner links them.
    """
    from app.modules.recipes._meal_plan_helpers import listed_meals_of
    from app.modules.recipes.models.meal_plan import MealPlan, MealPlanEntry
    from app.modules.recipes.models.recipe import Recipe
    from app.modules.shopping_lists.models import ShoppingList, ShoppingListItem

    if (
        db.query(MealPlan)
        .filter(
            MealPlan.organization_id == org_id,
            MealPlan.name == DEMO_MEAL_PLAN_NAME,
        )
        .count()
    ):
        return 0

    recipes = dict(
        db.query(Recipe.name, Recipe.id).filter(Recipe.organization_id == org_id).all()
    )
    if not recipes:
        return 0

    templates = {
        name: (template_id, uom_id)
        for name, template_id, uom_id in db.query(
            ProductTemplate.name, ProductTemplate.id, ProductTemplate.uom_id
        )
        .filter(ProductTemplate.organization_id == org_id)
        .all()
    }

    shopping_list = None
    if with_list:
        shopping_list = ShoppingList(
            id=uuid.uuid4(),
            organization_id=org_id,
            name=DEMO_SHOPPING_LIST_NAME,
            created_by=created_by,
        )
        db.add(shopping_list)
        db.flush()
    uom_ids = _resolve_uom_ids(db) if shopping_list else {}
    for name, quantity, note, *unit_symbol in (
        DEMO_SHOPPING_ITEMS if shopping_list else ()
    ):
        template_id, uom_id = templates.get(name, (None, None))
        # A line with no product states its own unit, so none reads "1 —".
        if unit_symbol:
            uom_id = uom_ids[unit_symbol[0]]
        uom_id = uom_id or uom_ids[UOM_PIECE]
        db.add(
            ShoppingListItem(
                id=uuid.uuid4(),
                shopping_list_id=shopping_list.id,
                template_id=template_id,
                uom_id=uom_id,
                name=name,
                quantity=quantity,
                notes=note,
                source='manual',
            )
        )

    monday = TODAY - timedelta(days=TODAY.weekday())
    plan = MealPlan(
        id=uuid.uuid4(),
        organization_id=org_id,
        name=DEMO_MEAL_PLAN_NAME,
        start_date=monday,
        end_date=monday + timedelta(days=6),
        enabled_slots=['BREAKFAST', 'DINNER'],
        shopping_list_id=shopping_list.id if shopping_list else None,
        created_by=created_by,
    )
    db.add(plan)
    db.flush()
    for offset, slot, recipe_name in DEMO_MEAL_PLAN:
        recipe_id = recipes.get(recipe_name)
        if recipe_id is None:
            continue
        db.add(
            MealPlanEntry(
                id=uuid.uuid4(),
                meal_plan_id=plan.id,
                date=monday + timedelta(days=offset),
                slot=slot,
                recipe_id=recipe_id,
                order=0,
            )
        )
    db.flush()
    if shopping_list:
        # Mark the meals the list was made from, else it seems to miss them.
        for entry in plan.entries:
            db.refresh(entry, ['recipe'])
        plan.listed_meals = listed_meals_of(plan)
        db.flush()
    return 1


def _clean_module_extras(db, org_id) -> None:
    """Remove the records the module seeders above wrote.

    Equipment assignments and maintenance logs cascade with their items, as do
    one asset's inspection plans but not a category's; production orders are
    deleted further down. Whatever stays satisfies the seeders' idempotence
    guards, so the next run would report success and seed nothing for it.
    """
    from app.modules.equipment.models import EquipmentInspectionPlan
    from app.modules.recipes.models.meal_plan import MealPlan
    from app.modules.recipes.models.recipe import Recipe, RecipeIngredient
    from app.modules.shopping_lists.models import ShoppingList
    from app.modules.stock_takes.models import StockTake

    db.query(EquipmentInspectionPlan).filter(
        EquipmentInspectionPlan.organization_id == org_id,
        EquipmentInspectionPlan.name.in_([name for name, *_ in DEMO_INSPECTION_PLANS]),
    ).delete(synchronize_session=False)

    # Entries cascade with the plan, items with the list.
    db.query(MealPlan).filter(
        MealPlan.organization_id == org_id,
        MealPlan.name == DEMO_MEAL_PLAN_NAME,
    ).delete(synchronize_session=False)
    db.query(ShoppingList).filter(
        ShoppingList.organization_id == org_id,
        ShoppingList.name == DEMO_SHOPPING_LIST_NAME,
    ).delete(synchronize_session=False)

    take_ids = [
        row[0]
        for row in db.query(StockTake.id)
        .filter(
            StockTake.organization_id == org_id,
            StockTake.name.like(f'{SEED_PREFIX}%'),
        )
        .all()
    ]
    if take_ids:
        db.query(StockTakeItem).filter(
            StockTakeItem.stock_take_id.in_(take_ids)
        ).delete(synchronize_session=False)
        db.query(StockTake).filter(StockTake.id.in_(take_ids)).delete(
            synchronize_session=False
        )

    # The sales demo writes its own tables and three partner profiles: orders go
    # whole (lines, payments, documents cascade), then prices, list, terms and the
    # dispatch-shelf setting.
    from app.modules.order_link.models import OrderLink
    from app.modules.sales.models import (
        SalesBasePrice,
        SalesCustomerTerms,
        SalesOrder,
        SalesPriceList,
        SalesSettings,
    )

    # Their orders' rows cascade with the links.
    db.query(OrderLink).filter(OrderLink.organization_id == org_id).delete(
        synchronize_session=False
    )
    db.query(SalesOrder).filter(SalesOrder.organization_id == org_id).delete(
        synchronize_session=False
    )
    db.query(SalesCustomerTerms).filter(
        SalesCustomerTerms.organization_id == org_id
    ).delete(synchronize_session=False)
    db.query(SalesPriceList).filter(SalesPriceList.organization_id == org_id).delete(
        synchronize_session=False
    )
    db.query(SalesBasePrice).filter(SalesBasePrice.organization_id == org_id).delete(
        synchronize_session=False
    )
    db.query(SalesSettings).filter(SalesSettings.organization_id == org_id).delete(
        synchronize_session=False
    )

    from app.modules.rentals.models import (
        RentalBlock,
        RentalBooking,
        RentalBufferRule,
        RentalKit,
    )

    # The rentals demo writes only its own tables with no visible seed marker, so
    # this organization's rows go whole; lines and units cascade from the booking.
    db.query(RentalBlock).filter(RentalBlock.organization_id == org_id).delete(
        synchronize_session=False
    )
    db.query(RentalBooking).filter(RentalBooking.organization_id == org_id).delete(
        synchronize_session=False
    )
    db.query(RentalBufferRule).filter(
        RentalBufferRule.organization_id == org_id
    ).delete(synchronize_session=False)
    db.query(RentalKit).filter(RentalKit.organization_id == org_id).delete(
        synchronize_session=False
    )

    recipe_ids = [
        row[0]
        for row in db.query(Recipe.id)
        .filter(
            Recipe.organization_id == org_id,
            Recipe.name.in_([name for name, *_rest in DEMO_RECIPES]),
        )
        .all()
    ]
    if recipe_ids:
        db.query(RecipeIngredient).filter(
            RecipeIngredient.recipe_id.in_(recipe_ids)
        ).delete(synchronize_session=False)
        db.query(Recipe).filter(Recipe.id.in_(recipe_ids)).delete(
            synchronize_session=False
        )


def clean_seed_data(db, org_id):
    prefix_pattern = f'{SEED_PREFIX}%'

    _clean_module_extras(db, org_id)

    doc_ids = _seeded_document_ids(db, org_id)
    if doc_ids:
        db.query(DocumentLine).filter(DocumentLine.document_id.in_(doc_ids)).delete(
            synchronize_session=False
        )
        db.query(Document).filter(Document.id.in_(doc_ids)).delete(
            synchronize_session=False
        )

    # Deleted records too: they still point at the templates removed below, and
    # the guard that sends the reader here counts them.
    items_count = (
        db.query(Item)
        .filter(Item.organization_id == org_id)
        .delete(synchronize_session=False)
    )

    # Production orders go before the template they output
    # (``output_template_id`` foreign key).
    order_count = (
        db.query(ProductionOrder)
        .filter(ProductionOrder.organization_id == org_id)
        .delete(synchronize_session=False)
    )

    pt_count = (
        db.query(ProductTemplate)
        .filter(
            ProductTemplate.organization_id == org_id,
        )
        .delete(synchronize_session=False)
    )

    loc_ids = [
        row[0]
        for row in db.query(StorageLocation.id)
        .filter(
            StorageLocation.organization_id == org_id,
            StorageLocation.short_code.like(prefix_pattern),
        )
        .all()
    ]

    partner_count = (
        db.query(Partner)
        .filter(
            Partner.organization_id == org_id,
            or_(
                Partner.code == DEMO_RENTAL_PROFILE_CODE,
                *[Partner.code == p[2] for p in DEMO_PARTNERS],
            ),
        )
        .delete(synchronize_session=False)
    )

    loc_count = 0
    for loc_id in loc_ids:
        db.query(StorageLocation).filter(StorageLocation.id == loc_id).delete(
            synchronize_session=False
        )
        loc_count += 1

    # BoM lines cascade from the templates, so they need no pass of their own.
    db.commit()
    print(
        f'Cleaned: {len(doc_ids)} documents, {items_count} items, '
        f'{order_count} production orders, '
        f'{pt_count} templates, {loc_count} locations, {partner_count} partners'
    )


#: What a full run seeds, by owning module; a run narrowed to a profile's modules
#: skips the rest.
SEEDED_MODULES = frozenset(
    {
        'maker',
        'partners',
        'equipment',
        'warehouse',
        'purchase_orders',
        'stock_takes',
        'recipes',
        'shopping_lists',
        'rentals',
        'sales',
        'order_link',
    }
)


def _seed_starting_catalogues(db, org_id, enabled, say):
    """Categories, storage types and units this organization files things under.

    Both starter profiles are applied whatever the organization runs on, since
    the templates name both kinds. That is additive and switches no module on.
    """
    say('Ensuring seed profiles (food_home, equipment_wms)...')
    # Both profiles seed rows owned by one tenant, so they take this run's org.
    seed_food_home(db, organization_id=org_id, insert_only=True, commit=False)
    seed_equipment_wms(db, organization_id=org_id, insert_only=True, commit=False)
    db.commit()
    # Not additive (it runs the module's system on-enable hook), so only where
    # the module is already part of the org.
    if 'equipment' in enabled:
        _ensure_module_catalogues(org_id)

    uom_ids = _resolve_uom_ids(db)
    type_ids = _ensure_storage_types(db, org_id)
    # Two catalogues sharing the code 'other': 'equipment'-tagged categories and
    # the food profile's everything else.
    cat_ids = _resolve_category_ids(db, org_id)
    equip_cat_ids = _resolve_category_ids(db, org_id, catalogue='equipment')
    say(
        f'  Types: {len(type_ids)} storage types, categories: '
        f'{len(cat_ids)} general + {len(equip_cat_ids)} equipment'
    )
    return uom_ids, type_ids, cat_ids, equip_cat_ids


def _number_the_walk(db, org_id, locations) -> None:
    """Give every shelf of the organization its place in the walk.

    Picking orders lines by each shelf's sequence path (site, zone, shelf);
    unnumbered shelves would be walked by their random codes. Numbers follow the
    order the seed builds them; places it did not build (a profile's roots) come
    after. Runs again at the end of the seed, as a later step can create places.
    """
    for position, location in enumerate(locations.values(), start=1):
        location.sequence = position
    db.flush()
    highest = (
        db.query(StorageLocation.sequence)
        .filter(
            StorageLocation.organization_id == org_id,
            StorageLocation.sequence.is_not(None),
        )
        .order_by(StorageLocation.sequence.desc())
        .first()
    )
    elsewhere = (
        db.query(StorageLocation)
        .filter(
            StorageLocation.organization_id == org_id,
            StorageLocation.sequence.is_(None),
        )
        .order_by(StorageLocation.name, StorageLocation.id)
        .all()
    )
    for position, location in enumerate(
        elsewhere, start=(highest[0] if highest else 0) + 1
    ):
        location.sequence = position
    db.flush()


def _seed_structure(db, org_id, created_by, uom_ids, type_ids, say):
    """The shelves and the catalogue entries — what every later step names."""
    say('Creating storage hierarchy...')
    locations = {}
    locations.update(
        _create_hierarchy(db, org_id, created_by, FOOD_HIERARCHY, type_ids)
    )
    locations.update(
        _create_hierarchy(db, org_id, created_by, EQUIPMENT_HIERARCHY, type_ids)
    )
    _number_the_walk(db, org_id, locations)
    db.commit()
    say(f'  Created: {len(locations)} locations')

    say('Creating product templates...')
    food_templates = _create_food_templates(db, org_id, uom_ids)
    equip_templates = _create_equipment_templates(db, org_id, uom_ids)
    db.commit()
    say(
        f'  Created: {len(food_templates)} food + '
        f'{len(equip_templates)} equipment templates'
    )
    return locations, food_templates, equip_templates


def _ensure_seedable(db, org_id, *, clean: bool) -> None:
    """Refuse to seed on top of an organization that already carries items.

    A second run would die halfway on a uniqueness constraint, so it is refused
    before anything is written, naming the way out.
    """
    if clean:
        return
    existing = db.query(Item).filter(Item.organization_id == org_id).count()
    if existing:
        # Deleted records show only in the Archived tab: say the count has them.
        archived = (
            db.query(Item)
            .filter(Item.organization_id == org_id, Item.is_deleted.is_(True))
            .count()
        )
        held = f'{existing} item(s)'
        if archived:
            held += f', {archived} of them archived (Products → Archived)'
        print(
            f'ERROR: the organization already holds {held}. '
            'Refusing to seed demo data on top of them. '
            'Use --clean to remove the seed data first.'
        )
        sys.exit(1)


def _seed_module_extras(db, org_id, created_by, enabled, maker_ids, say) -> dict:
    """The records that only make sense once the rest of the seed exists.

    Each reads rows earlier steps wrote, and is skipped when its module is off.
    """
    steps = (
        (
            'equipment',
            'equipment_assignments',
            'equipment assignments',
            lambda: _create_assignments_demo(db, org_id, created_by),
        ),
        (
            'maker',
            'production_runs',
            'completed production run(s)',
            lambda: _create_production_demo(db, org_id, created_by, maker_ids),
        ),
        (
            'stock_takes',
            'stock_takes',
            'closed stock take(s)',
            lambda: _create_stock_take_demo(db, org_id, created_by),
        ),
        (
            'recipes',
            'recipes',
            'recipes',
            lambda: _create_recipes_demo(db, org_id, created_by),
        ),
        (
            'recipes',
            'meal_plans',
            'meal plan(s) with a shopping list',
            lambda: _create_meal_plan_demo(
                db, org_id, created_by, with_list='shopping_lists' in enabled
            ),
        ),
        (
            'equipment',
            'maintenance_logs',
            'maintenance log(s)',
            lambda: _create_maintenance_demo(db, org_id, created_by),
        ),
        (
            'rentals',
            'rental_bookings',
            'rental booking(s)',
            lambda: _create_rentals_demo(db, org_id, created_by),
        ),
        # After the bookings, so an asset taken out of use is one nobody holds.
        (
            'equipment',
            'inspection_plans',
            'inspection plan(s)',
            lambda: _create_inspection_demo(db, org_id, created_by),
        ),
        (
            'order_link',
            'order_links',
            'order link(s)',
            lambda: _create_order_link_demo(db, org_id, created_by),
        ),
    )

    result = {}
    for module, key, label, seed in steps:
        count = 0
        if module in enabled:
            count = seed()
            db.commit()
            say(f'  Created: {count} {label}')
        result[key] = count
    return result


def _run_on_own_engine(work):
    """Run *work(async_session)* to completion on an engine of its own.

    Not ``init_async_engine``, which rebinds the application's session factory
    for everything else in the process.
    """
    import asyncio

    from sqlalchemy.ext.asyncio import (
        AsyncSession,
        async_sessionmaker,
        create_async_engine,
    )
    from sqlalchemy.pool import NullPool

    from app.config import settings
    from app.database import _build_async_url

    async def _run():
        engine = create_async_engine(
            _build_async_url(settings.DATABASE_URL), poolclass=NullPool
        )
        try:
            async with async_sessionmaker(engine, class_=AsyncSession)() as adb:
                return await work(adb)
        finally:
            await engine.dispose()

    return asyncio.run(_run())


def _opened_at(day: date, index: int) -> datetime:
    """A working-hours moment on *day*, so a shelf's history reads like one."""
    return datetime.combine(day, time(hour=7 + index % 10, minute=index * 7 % 60), UTC)


def _open_the_shelves(org_id, created_by) -> int:
    """Put every seeded record's stock in the register, the way the app does.

    Through the core movement call: one ``opening_balance`` movement per record
    and a cost layer at its purchase price (unpriced, so valued at the
    organization's rate, where there is none). Writing quants directly leaves no
    movement or layer, which the reconciliation report names as drift. Records
    already opened are skipped, so a top-up opens only what it added.

    Both are dated the record's ``added_date``, not the minute of seeding.
    """
    from sqlalchemy import select, update

    from app.core.public_api import core_api
    from app.models.stock_move import StockMove, StockMoveReferenceType

    opened_already = select(StockMove.reference_id).where(
        StockMove.organization_id == org_id,
        StockMove.reference_type == StockMoveReferenceType.OPENING_BALANCE,
        StockMove.reference_id.is_not(None),
    )
    unopened = (
        select(
            Item.id,
            Item.template_id,
            Item.storage_location_id,
            Item.quantity,
            Item.purchase_price,
            Item.added_date,
        )
        .where(
            Item.organization_id == org_id,
            Item.is_deleted.is_(False),
            Item.template_id.is_not(None),
            Item.storage_location_id.is_not(None),
            Item.quantity > 0,
            Item.id.not_in(opened_already),
        )
        .order_by(Item.created_at, Item.id)
    )

    async def _open(adb) -> int:
        records = (await adb.execute(unopened)).all()
        for index, record in enumerate(records):
            await core_api.stock.post_movement_async(
                adb,
                org_id,
                record.template_id,
                record.quantity,
                to_location_id=record.storage_location_id,
                reference_type=StockMoveReferenceType.OPENING_BALANCE,
                reference_id=record.id,
                created_by=created_by,
            )
            arrived = record.added_date or TODAY
            moved_at = _opened_at(arrived, index)
            await adb.execute(
                update(StockMove)
                .where(
                    StockMove.organization_id == org_id,
                    StockMove.reference_type == StockMoveReferenceType.OPENING_BALANCE,
                    StockMove.reference_id == record.id,
                )
                .values(created_at=moved_at, completed_at=moved_at)
            )
            if record.purchase_price:
                await core_api.valuation.record_receipt_async(
                    adb,
                    org_id,
                    record.template_id,
                    record.quantity,
                    record.purchase_price,
                    document_date=arrived,
                )
            else:
                await core_api.valuation.record_unpriced_receipt_async(
                    adb, org_id, record.template_id, record.quantity
                )
        await adb.commit()
        return len(records)

    return _run_on_own_engine(_open)


def seed_organization(db, org_id, created_by, *, items, modules=None, report=None):
    """Seed one organization to the demo state, as far as its modules go.

    The whole sequence, shared by this script's ``main`` and the QA fixture's
    ``many`` variant.

    ``modules`` is the set of module ids the organization runs; ``None`` asks for
    everything. Records of a module that is off are not written, as they would be
    invisible. Both starter catalogues are seeded whatever the profile (no module
    is switched on).

    Volume is topped up to *items*, not added to it; with recipes on, the pantry
    staples come on top of the random draw. The refusal to seed over existing
    items is in ``main`` on purpose: this is a re-runnable top-up, and the
    fixture wipes the organization before calling it.
    """
    say = report if report is not None else (lambda _message: None)
    enabled = SEEDED_MODULES if modules is None else set(modules)

    uom_ids, type_ids, cat_ids, equip_cat_ids = _seed_starting_catalogues(
        db, org_id, enabled, say
    )
    locations, food_templates, equip_templates = _seed_structure(
        db, org_id, created_by, uom_ids, type_ids, say
    )

    maker_ids: dict[str, uuid.UUID] = {}
    if 'maker' in enabled:
        say('Creating maker demo recipe...')
        maker_ids = _create_maker_demo(db, org_id)
        db.commit()

    partners = []
    if 'partners' in enabled:
        say('Creating supplier partners...')
        partners = _create_partners(db, org_id, created_by)
        db.commit()
        say(f'  Created: {len(partners)} partners')

    existing = db.query(Item).filter(Item.organization_id == org_id).count()
    missing = max(0, items - existing)
    staple_ids: set[uuid.UUID] = set()
    if 'recipes' in enabled:
        staple_ids = _stock_the_pantry(db, org_id, food_templates, locations, cat_ids)
        db.commit()
        say(f'  Stocked: {len(staple_ids)} staple(s) in the pantry')

    food_items = 0
    if missing:
        say(f'Creating {missing} food items...')
        food_items = _create_food_items(
            db,
            org_id,
            created_by,
            food_templates,
            locations,
            missing,
            cat_ids,
            staple_ids,
        )
        db.commit()
        say(f'  Created: {food_items} food items')

    equip_items = 0
    if 'equipment' in enabled:
        say('Creating equipment items...')
        equip_items = _create_equipment_items(
            db, org_id, created_by, equip_templates, locations, uom_ids, equip_cat_ids
        )
        db.commit()
        say(f'  Created: {equip_items} equipment items')

    workshop_items = 0
    if maker_ids:
        workshop_items = _stock_the_workshop(db, org_id, maker_ids)
        db.commit()
        say(f'  Stocked: {workshop_items} ingredient(s) for the workshop')

    dispatch_shelf = locations[f'Pantry Building/{DISPATCH_ZONE}/{DISPATCH_SHELF}']
    dispatch_items = 0
    if 'sales' in enabled:
        dispatch_items = _stock_the_dispatch_shelf(db, org_id, dispatch_shelf)
        db.commit()
        say(f'  Stocked: {dispatch_items} product(s) on the dispatch shelf')

    opened = _open_the_shelves(org_id, created_by)
    say(f'  Opened: {opened} records on the shelves, movement and cost layer each')

    documents = 0
    to_walk = []
    if 'warehouse' in enabled:
        say('Creating demo documents with priced lines...')
        documents, to_walk = _create_documents_demo(
            db, org_id, created_by, food_templates, equip_templates, locations
        )
        db.commit()
        say(f'  Created: {documents} documents')

    orders = 0
    if 'purchase_orders' in enabled:
        say('Creating demo purchase orders...')
        orders = _create_purchase_orders_demo(
            db, org_id, created_by, equip_templates, locations
        )
        db.commit()
        say(f'  Created: {orders} purchase orders')

    sales_orders = 0
    if 'sales' in enabled:
        sales_orders = _create_sales_demo(db, org_id, created_by, dispatch_shelf)
        db.commit()
        say(f'  Created: {sales_orders} sales order(s)')

    # Number by date before any document is executed, so the history and journal
    # rows name the final number. The sales step numbers documents beside its own
    # dispatch sheets before writing their invoice records.
    if not sales_orders:
        _number_the_seeded_documents_by_date(db, org_id)
    db.commit()

    moved = _execute_the_seeded_documents(org_id, created_by)
    if moved:
        say(f'  Executed: {moved} completed documents, their stock posted')
    if to_walk:
        walked = _walk_the_demo_dispatches(org_id, created_by, *to_walk)
        say(
            f'  Walked: {walked["picked"]} lines picked in one session, '
            f'{walked["packages"]} packages'
        )

    extras = _seed_module_extras(db, org_id, created_by, enabled, maker_ids, say)
    _number_the_walk(db, org_id, locations)
    db.commit()

    added = len(staple_ids) + food_items + equip_items + workshop_items + dispatch_items
    return {
        'storage_locations': len(locations),
        'product_templates': len(food_templates) + len(equip_templates),
        'partners': len(partners),
        'items_added': added,
        'items_total': existing + added,
        'documents': documents,
        'purchase_orders': orders,
        'sales_orders': sales_orders,
        **extras,
    }


def seed_from_cli(*, items: int, admin_email: str = ADMIN_EMAIL, report=print) -> dict:
    """Seed the admin's organization and return the summary, for ``manage.py``.

    ``main`` without argument parsing and ``sys.exit``, for the demo reset, which
    passes its own administrator's email.
    """
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == admin_email).first()
        if not user or not user.organization_id:
            raise RuntimeError(
                f'{admin_email} not found — create the account before seeding.'
            )
        summary = seed_organization(
            db, user.organization_id, user.id, items=items, report=report
        )
        db.commit()
        return summary
    finally:
        db.close()


def main():
    parser = argparse.ArgumentParser(description='Seed demo data for manual testing')
    parser.add_argument(
        '--items',
        type=int,
        default=500,
        help='Number of food items to create (default: 500)',
    )
    parser.add_argument(
        '--clean', action='store_true', help='Remove all seed data before seeding'
    )
    parser.add_argument(
        '--dry-run', action='store_true', help='Show plan without creating data'
    )
    args = parser.parse_args()

    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == ADMIN_EMAIL).first()
        if not user or not user.organization_id:
            print(f'ERROR: {ADMIN_EMAIL} not found. Run: make create-admin first.')
            sys.exit(1)
        org_id = user.organization_id
        created_by = user.id

        # Before anything is written: a refusal, not a crash halfway through.
        _ensure_seedable(db, org_id, clean=args.clean)

        if args.clean:
            print('Cleaning existing seed data...')
            clean_seed_data(db, org_id)

        print('\n=== Demo Data Seed Plan ===')
        print(f'Org: {org_id}')
        print(f'User: {user.email} (created_by)')
        print(f'Food items target: {args.items}')
        print('Storage hierarchy: 2 food sites, 1 equipment site')
        print(
            f'Product templates: ~{len(FOOD_TEMPLATES)} food + {len(EQUIPMENT_TEMPLATES)} equipment'
        )
        print(f'Partners: {len(DEMO_PARTNERS)}')
        print()

        if args.dry_run:
            print('[DRY RUN] No data created.')
            return

        summary = seed_organization(
            db, org_id, created_by, items=args.items, report=print
        )

        print(f'\n{"=" * 40}')
        print('SEED COMPLETE')
        print(f'  Locations:         {summary["storage_locations"]}')
        print(f'  Product templates: {summary["product_templates"]}')
        print(f'  Partners:          {summary["partners"]}')
        print(f'  Items:             {summary["items_total"]}')
        print(f'  Documents:         {summary["documents"]}')
        print(f'  Purchase orders:   {summary["purchase_orders"]}')
        print(f'{"=" * 40}')
        # The account comes from `make dev-up` / `make create-admin`
        # (DEV_ADMIN_PASSWORD); do not repeat the password here.
        print('\nLogin: the credentials `make dev-up` printed (make print-dev-admin)')
        print(
            'Clean: docker compose exec backend uv run python seed_demo_data.py --clean'
        )

    except Exception as e:  # noqa: BLE001 — top-level script handler; prints the traceback
        db.rollback()
        print(f'\nERROR: {e}')
        import traceback

        traceback.print_exc()
        sys.exit(1)
    finally:
        db.close()


if __name__ == '__main__':
    main()
