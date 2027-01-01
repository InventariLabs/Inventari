"""fill recipe lines whose name the allergen inference did not know

Names such as Feta, Brie, Oscypek, croissant or pesto suggested no allergen, so
a recipe saved with them listed none for those lines. The application now knows
them; this revision does the same for the lines saved before.

* Upgrade — fills ``allergens`` from the names below ONLY for rows where it is
  NULL or an empty JSONB array; a row with values of its own is never touched,
  even where the new names would add to it. The recipe form fills such an empty
  line on opening anyway. A replay finds nothing more to write.
* The rows are walked in ``id`` order, a bounded page at a time, each write
  committed on its own: the key, not the predicate, is what ends the walk.
* Downgrade — no-op by design: the filled values cannot be told apart from the
  ones a cook confirmed.

The tables are a frozen copy of the names the inference gains at this revision; a
revision imports no application code. The names it knew before are left out: an
empty line matched none of them.

Revision ID: 024_backfill_more_allergens
Revises: 023_recipe_substitutes
Create Date: 2027-01-01
"""

import json
import re
import unicodedata
import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = '024_backfill_more_allergens'
down_revision: str | None = '023_recipe_substitutes'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BATCH = 1000

_ALLERGEN_KEYS: tuple[str, ...] = (
    'gluten',
    'crustaceans',
    'eggs',
    'fish',
    'peanuts',
    'soy',
    'milk',
    'nuts',
    'celery',
    'mustard',
    'sesame',
    'sulphites',
    'lupin',
    'molluscs',
)

# Matched anywhere in the name.
_PARTS: dict[str, tuple[str, ...]] = {
    'zytn': ('gluten',),
    'buleczk': ('gluten',),
    'bajgiel': ('gluten',),
    'bagel': ('gluten',),
    'baguette': ('gluten',),
    'bagietk': ('gluten',),
    'rogalik': ('gluten',),
    'ciabatt': ('gluten',),
    'tortilla': ('gluten',),
    'panko': ('gluten',),
    'udon': ('gluten',),
    'ramen': ('gluten',),
    'gnocchi': ('gluten',),
    'kopytk': ('gluten',),
    'pierog': ('gluten',),
    'farro': ('gluten',),
    'freekeh': ('gluten',),
    'rigatoni': ('gluten',),
    'farfalle': ('gluten',),
    'linguine': ('gluten',),
    'fettuccine': ('gluten',),
    'fettucine': ('gluten',),
    'macaroni': ('gluten',),
    'vermicelli': ('gluten',),
    'herbatnik': ('gluten',),
    'biscuit': ('gluten',),
    'cracker': ('gluten',),
    'krakers': ('gluten',),
    'peczak': ('gluten',),
    'grysik': ('gluten',),
    'otreby': ('gluten',),
    'ciasto francuskie': ('gluten',),
    'puff pastry': ('gluten',),
    'crouton': ('gluten',),
    'grzank': ('gluten',),
    'biszkopt': ('gluten', 'eggs'),
    'croissant': ('gluten', 'milk'),
    'brioche': ('gluten', 'eggs', 'milk'),
    'soy sauce': ('gluten', 'soy'),
    'sos sojowy': ('gluten', 'soy'),
    'krewetek': ('crustaceans',),
    'crayfish': ('crustaceans',),
    'langoustine': ('crustaceans',),
    'scampi': ('crustaceans',),
    'jajek': ('eggs',),
    'yolk': ('eggs',),
    'zoltk': ('eggs',),
    'zoltek': ('eggs',),
    'meringue': ('eggs',),
    'aioli': ('eggs',),
    'hollandaise': ('eggs',),
    'rybn': ('fish',),
    'mintaj': ('fish',),
    'morszczuk': ('fish',),
    'halibut': ('fish',),
    'sandacz': ('fish',),
    'szczupak': ('fish',),
    'szprot': ('fish',),
    'sprat': ('fish',),
    'haddock': ('fish',),
    'pollock': ('fish',),
    'tilapia': ('fish',),
    'sea bass': ('fish',),
    'seabass': ('fish',),
    'sea bream': ('fish',),
    'dorada': ('fish',),
    'makrel': ('fish',),
    'sardyn': ('fish',),
    'worcester': ('fish',),
    'fistaszk': ('peanuts',),
    'satay': ('peanuts',),
    'bean curd': ('soy',),
    'gochujang': ('soy',),
    'halloumi': ('milk',),
    'halumi': ('milk',),
    'camembert': ('milk',),
    'kamembert': ('milk',),
    'bryndz': ('milk',),
    'bundz': ('milk',),
    'oscyp': ('milk',),
    'gorgonzol': ('milk',),
    'roquefort': ('milk',),
    'rokpol': ('milk',),
    'stilton': ('milk',),
    'emmental': ('milk',),
    'ementaler': ('milk',),
    'gruyere': ('milk',),
    'pecorino': ('milk',),
    'parmigian': ('milk',),
    'grana padano': ('milk',),
    'provolone': ('milk',),
    'manchego': ('milk',),
    'asiago': ('milk',),
    'taleggio': ('milk',),
    'raclette': ('milk',),
    'havarti': ('milk',),
    'jarlsberg': ('milk',),
    'maasdam': ('milk',),
    'mozzarell': ('milk',),
    'ricott': ('milk',),
    'burrata': ('milk',),
    'stracciatella': ('milk',),
    'fromage': ('milk',),
    'paneer': ('milk',),
    'skyr': ('milk',),
    'quark': ('milk',),
    'ghee': ('milk',),
    'creme fraiche': ('milk',),
    'bechamel': ('milk',),
    'beszamel': ('milk',),
    'maslank': ('milk',),
    'serwatk': ('milk',),
    'mleka': ('milk',),
    'mleczko skondens': ('milk',),
    'mleczko zagesz': ('milk',),
    'custard': ('eggs', 'milk'),
    'lemon curd': ('eggs', 'milk'),
    'marzipan': ('nuts',),
    'marcepan': ('nuts',),
    'pralin': ('nuts',),
    'frangipane': ('nuts',),
    'gianduja': ('nuts',),
    'nugat': ('nuts',),
    'nougat': ('nuts',),
    'orzeszki piniowe': ('nuts',),
    'pesto': ('milk', 'nuts'),
    'nutella': ('soy', 'milk', 'nuts'),
    'celeriac': ('celery',),
    'wloszczyzn': ('celery',),
    'musztard': ('mustard',),
    'gorczyc': ('mustard',),
    'dijon': ('mustard',),
    'hummus': ('sesame',),
    'halva': ('sesame',),
    'chalw': ('sesame',),
    'gomasio': ('sesame',),
    'dried apricot': ('sulphites',),
    'suszone morele': ('sulphites',),
    'malzy': ('molluscs',),
    'vongole': ('molluscs',),
    'cuttlefish': ('molluscs',),
    'snail': ('molluscs',),
    'slimak': ('molluscs',),
}

# Matched as whole words only.
_WORDS: dict[str, tuple[str, ...]] = {
    'bun': ('gluten',),
    'buns': ('gluten',),
    'bulki': ('gluten',),
    'bulek': ('gluten',),
    'pita': ('gluten',),
    'orzo': ('gluten',),
    'maki': ('gluten',),
    'manna': ('gluten',),
    'manny': ('gluten',),
    'beer': ('gluten',),
    'piwo': ('gluten',),
    'piwa': ('gluten',),
    'bran': ('gluten',),
    'chalka': ('gluten', 'eggs'),
    'chalki': ('gluten', 'eggs'),
    'jaj': ('eggs',),
    'jajo': ('eggs',),
    'bialko': ('eggs',),
    'bialka': ('eggs',),
    'mayo': ('eggs',),
    'beza': ('eggs',),
    'bezy': ('eggs',),
    'ryby': ('fish',),
    'rybi': ('fish',),
    'karp': ('fish',),
    'karpia': ('fish',),
    'hake': ('fish',),
    'soi': ('soy',),
    'miso': ('soy',),
    'feta': ('milk',),
    'fety': ('milk',),
    'fete': ('milk',),
    'brie': ('milk',),
    'edam': ('milk',),
    'edamski': ('milk',),
    'lazur': ('milk',),
    'lody': ('milk',),
    'masla': ('milk',),
    'wine': ('sulphites',),
    'wino': ('sulphites',),
    'wina': ('sulphites',),
    'clam': ('molluscs',),
    'clams': ('molluscs',),
    'mule': ('molluscs',),
    'matwa': ('molluscs',),
    'matwy': ('molluscs',),
}

# "Mleka kokosowego" and "masła kakaowego" are no dairy.
_PLANT = r'(?:kokosow|sojow|migdalow|owsian|ryzow|orzechow|roslinn)\w*'
_NON_DAIRY_RE = re.compile(
    rf'\b(?:mleka\s+{_PLANT}|{_PLANT}\s+mleka'
    r'|masla (?:orzechowego|kakaowego|shea|migdalowego|sezamowego|kokosowego'
    r'|z orzechow \w+))\b(?!\s+[a-z])'
)


def _infer_allergens(name: str) -> list[str]:
    """Allergens the added names suggest, ordered by ``_ALLERGEN_KEYS``."""
    decomposed = unicodedata.normalize('NFD', name.lower().replace('ł', 'l'))
    plain = ''.join(c for c in decomposed if not unicodedata.combining(c))
    normalized = _NON_DAIRY_RE.sub('', re.sub(r'\s+', ' ', plain).strip())
    found: set[str] = set()
    for part, keys in _PARTS.items():
        if part in normalized:
            found.update(keys)
    for word in re.findall(r'\w+', normalized):
        found.update(_WORDS.get(word, ()))
    return [key for key in _ALLERGEN_KEYS if key in found]


_PAGE = sa.text(
    'SELECT id, name FROM recipe_ingredients '
    "WHERE (allergens IS NULL OR allergens = '[]'::jsonb) AND id > :after "
    'ORDER BY id LIMIT :limit'
)

_FILL = sa.text(
    'UPDATE recipe_ingredients SET allergens = CAST(:allergens AS jsonb) '
    "WHERE id = :id AND (allergens IS NULL OR allergens = '[]'::jsonb)"
)


def upgrade() -> None:
    """Fill empty ``allergens`` from the added names, page by page."""
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        after = uuid.UUID(int=0)
        while True:
            rows = conn.execute(_PAGE, {'after': after, 'limit': _BATCH}).all()
            if not rows:
                break
            fills = [
                {'id': row.id, 'allergens': json.dumps(inferred)}
                for row in rows
                if (inferred := _infer_allergens(row.name or ''))
            ]
            if fills:
                conn.execute(_FILL, fills)
            after = rows[-1].id


def downgrade() -> None:
    """No-op: backfilled values cannot be told apart from confirmed ones."""
