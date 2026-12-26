"""Server-side mirror of ``frontend/src/lib/categoryEmoji.ts``, kept in sync by
``test_keyword_maps_match_frontend``.

Cascade: user-set ``emoji``, keyword in ``name``/``code``, ``context_tag``
default, ``📦``.
"""

from __future__ import annotations

import re
from typing import NamedTuple

# First match wins, so more specific keys go first ('ice cream' before 'cream').
# ``whole_word`` bounds both sides of a keyword, so 'ser' (cheese) does not match
# 'serwer'; otherwise only its start is bounded.


class _EmojiEntry(NamedTuple):
    keywords: tuple[str, ...]
    emoji: str
    whole_word: bool = False


KEYWORD_EMOJI_MAP: list[_EmojiEntry] = [
    # ── Food: meat & protein ─────────────────────────────────
    _EmojiEntry(('beef', 'wołowin'), '🥩'),
    _EmojiEntry(('pork', 'wieprzow'), '🐖'),
    _EmojiEntry(('chicken', 'kurczak'), '🍗'),
    _EmojiEntry(('fish', 'ryb'), '🐟'),
    _EmojiEntry(('seafood', 'shell', 'krewet', 'shrimp'), '🦐'),
    _EmojiEntry(('egg', 'jaj'), '🥚'),
    _EmojiEntry(('meat', 'mięso', 'mieso'), '🍖'),
    # ── Food: prepared (soup before tomato/apple so dish types win) ──
    _EmojiEntry(('soup', 'zupa'), '🍲'),
    _EmojiEntry(('juice', 'sok'), '🧃'),
    _EmojiEntry(('ice cream', 'lody'), '🍨'),
    # ── Food: bakery / pantry ────────────────────────────────
    _EmojiEntry(('bread', 'chleb'), '🍞'),
    _EmojiEntry(('croissant', 'rogalik'), '🥐'),
    _EmojiEntry(('pizza',), '🍕'),
    _EmojiEntry(('pasta', 'makaron'), '🍝'),
    _EmojiEntry(('rice', 'ryż', 'ryz'), '🍚'),
    _EmojiEntry(('sandwich', 'kanapk'), '🥪'),
    _EmojiEntry(('salad', 'sałatk'), '🥗'),
    _EmojiEntry(('cookie', 'ciastk'), '🍪'),
    _EmojiEntry(('cake', 'ciasto'), '🍰'),
    _EmojiEntry(('candy', 'cukierek'), '🍬'),
    _EmojiEntry(('chocolate', 'czekolad'), '🍫'),
    _EmojiEntry(('honey', 'miód', 'miod'), '🍯'),
    _EmojiEntry(('coffee', 'kawa'), '☕'),
    _EmojiEntry(('tea', 'herbat'), '🍵'),
    _EmojiEntry(('wine', 'wino'), '🍷'),
    _EmojiEntry(('beer', 'piwo'), '🍺'),
    _EmojiEntry(('water', 'woda'), '💧'),
    # ── Food: dairy ──────────────────────────────────────────
    _EmojiEntry(('milk', 'mlek'), '🥛'),
    _EmojiEntry(('cheese',), '🧀'),
    _EmojiEntry(('ser',), '🧀', whole_word=True),  # 'serwer' must NOT match
    _EmojiEntry(('butter', 'masł'), '🧈'),
    _EmojiEntry(('yogurt', 'jogurt'), '🥛'),
    # ── Food: produce ────────────────────────────────────────
    _EmojiEntry(('vegetable', 'warzywa'), '🥬'),
    _EmojiEntry(('apple', 'jabł'), '🍎'),
    _EmojiEntry(('fruit', 'owoc'), '🍎'),
    _EmojiEntry(('banana', 'banan'), '🍌'),
    _EmojiEntry(('carrot', 'marchew'), '🥕'),
    _EmojiEntry(('tomato', 'pomidor'), '🍅'),
    _EmojiEntry(('potato', 'ziemniak'), '🥔'),
    _EmojiEntry(('onion', 'cebula'), '🧅'),
    _EmojiEntry(('garlic', 'czosnek'), '🧄'),
    _EmojiEntry(('corn', 'kukurydz'), '🌽'),
    _EmojiEntry(('mushroom', 'pieczark'), '🍄'),
    _EmojiEntry(('avocado', 'awokado'), '🥑'),
    _EmojiEntry(('lemon', 'cytryna'), '🍋'),
    _EmojiEntry(('grape', 'winogron'), '🍇'),
    _EmojiEntry(('cherry', 'wiśnia'), '🍒'),
    _EmojiEntry(('strawberry', 'truskaw'), '🍓'),
    # Umbrella terms: a category is often named 'Dairy' or 'Snacks', not 'Milk'.
    _EmojiEntry(('dairy', 'nabiał', 'nabial'), '🥛'),
    _EmojiEntry(('frozen', 'mrożon', 'mrozon'), '🧊'),
    _EmojiEntry(('deli',), '🥓', whole_word=True),  # avoid 'delivery'
    _EmojiEntry(('wędlin', 'wedlin'), '🥓'),
    _EmojiEntry(('drink', 'beverage', 'napój', 'napoj'), '🥤'),
    _EmojiEntry(('snack', 'przekąsk', 'przekask'), '🍿'),
    _EmojiEntry(('sweet', 'słodycz', 'slodycz'), '🍬'),
    _EmojiEntry(('spice', 'przypraw', 'herb', 'zioł'), '🧂'),
    _EmojiEntry(('sauce', 'sos'), '🥫'),
    _EmojiEntry(('oil', 'olej', 'oliw'), '🫒'),
    _EmojiEntry(('flour', 'mąka', 'maka'), '🌾'),
    _EmojiEntry(('grain', 'kasza', 'cereal', 'płatk', 'platk'), '🌾'),
    _EmojiEntry(('produce', 'warzyw'), '🥬'),
    # ── Equipment / IT (server before 'ser' group handled above) ──
    _EmojiEntry(('server', 'serwer'), '🗄️'),
    _EmojiEntry(('laptop', 'notebook'), '💻'),
    _EmojiEntry(('monitor', 'ekran', 'display'), '📺'),
    _EmojiEntry(('phone', 'smartphone', 'telefon'), '📱'),
    _EmojiEntry(('tablet',), '📱'),
    _EmojiEntry(('keyboard', 'klawiatur'), '⌨️'),
    _EmojiEntry(('mouse', 'mysz'), '🖱️'),
    _EmojiEntry(('printer', 'drukark'), '🖨️'),
    _EmojiEntry(('camera', 'aparat', 'kamer'), '📷'),
    _EmojiEntry(('cable', 'kabel', 'wire', 'przewód'), '🔌'),
    _EmojiEntry(('battery', 'bateria', 'akumulator'), '🔋'),
    _EmojiEntry(('chip', 'cpu', 'procesor'), '🔩'),
    _EmojiEntry(('desktop', 'stacjonarn'), '🖥️'),
    _EmojiEntry(('network', 'router', 'sieciow'), '🔌'),
    _EmojiEntry(('peripheral', 'peryferi'), '🖱️'),
    # The catch-all preset: by its code, so it does not share the laptop the
    # vertical default would give it.
    _EmojiEntry(('other_equipment',), '🧰'),
    # ── Tools ────────────────────────────────────────────────
    _EmojiEntry(('tool', 'narzędz'), '🧰'),
    _EmojiEntry(('hammer', 'młotek'), '🔨'),
    _EmojiEntry(('wrench', 'klucz'), '🔧'),
    _EmojiEntry(('screwdriver', 'śrubokręt'), '🪛'),
    _EmojiEntry(('drill', 'wiertark'), '🪛'),
    _EmojiEntry(('saw', 'piła', 'pila'), '🪚'),
    _EmojiEntry(('knife', 'nóż', 'noz'), '🔪'),
    _EmojiEntry(('scissors', 'nożyce'), '✂️'),
    _EmojiEntry(('ladder', 'drabina'), '🪜'),
    # ── Containers / storage ─────────────────────────────────
    _EmojiEntry(('box',), '📦', whole_word=True),  # avoid 'boxer', 'boxes'
    _EmojiEntry(('pudło', 'pudel'), '📦'),
    _EmojiEntry(('bottle', 'butelk'), '🍼'),
    _EmojiEntry(('jar', 'słoik'), '🫙'),
    _EmojiEntry(('canned', 'canned food', 'puszk'), '🥫'),
    _EmojiEntry(('can',), '🥫', whole_word=True),  # avoid 'canada', 'candle'
    _EmojiEntry(('bag',), '🛍️', whole_word=True),  # avoid 'bagel', 'baggage'
    _EmojiEntry(('torba',), '🛍️'),
    # ── Office / stationery ──────────────────────────────────
    _EmojiEntry(('book', 'książka', 'ksiazka'), '📚'),
    _EmojiEntry(('notes',), '📓'),
    _EmojiEntry(('pen',), '🖊️', whole_word=True),  # avoid 'pencil', 'pending'
    _EmojiEntry(('długopis',), '🖊️'),
    _EmojiEntry(('pencil', 'ołówek'), '✏️'),
    _EmojiEntry(('paper', 'papier'), '📄'),
    _EmojiEntry(('folder', 'teczk'), '📁'),
    _EmojiEntry(('stapler', 'zszywacz'), '📎'),
    # ── Medical / lab ────────────────────────────────────────
    _EmojiEntry(('medicine', 'lekarstw'), '💊'),
    _EmojiEntry(('pill', 'tabletka'), '💊'),
    _EmojiEntry(('bandage', 'bandaż'), '🩹'),
    _EmojiEntry(('thermometer', 'termometr'), '🌡️'),
    _EmojiEntry(('syringe', 'strzykawk'), '💉'),
    # ── Apparel / personal ───────────────────────────────────
    _EmojiEntry(('shirt', 'koszul'), '👕'),
    _EmojiEntry(('shoe',), '👟', whole_word=True),  # avoid 'shoebox'
    _EmojiEntry(('but',), '👟'),  # PL 'but' (shoe) — word-start match
    _EmojiEntry(('glasses', 'okular'), '👓'),
    _EmojiEntry(('hat',), '🧢', whole_word=True),  # avoid 'hatch', 'hatrack'
    _EmojiEntry(('kapelusz', 'czapk'), '🧢'),
    _EmojiEntry(('glove', 'rękawic'), '🧤'),
    # ── Vehicles ─────────────────────────────────────────────
    _EmojiEntry(('car', 'samochód'), '🚗'),
    _EmojiEntry(('bike', 'rower'), '🚲'),
    _EmojiEntry(('truck', 'ciężarów'), '🚚'),
    # ── Garden / outdoor ─────────────────────────────────────
    _EmojiEntry(('plant', 'roślin'), '🪴'),
    _EmojiEntry(('flower', 'kwiat'), '🌷'),
    _EmojiEntry(('tree', 'drzewo'), '🌳'),
    _EmojiEntry(('seed', 'nasion'), '🌱'),
    _EmojiEntry(('fertilizer', 'nawóz'), '🧪'),
]

# Cascade layer 3, by ``Category.context_tag``. New verticals MUST add an entry.
VERTICAL_DEFAULT_EMOJI: dict[str, str] = {
    'equipment': '💻',
    'food': '🥫',
}

LAST_RESORT_EMOJI = '📦'


def resolve_category_emoji(
    *,
    emoji: str | None = None,
    name: str | None = None,
    code: str | None = None,
    context_tag: str | None = None,
) -> str:
    """Resolve a category's display emoji by the 4-layer cascade."""
    result, _layer = resolve_category_emoji_with_layer(
        emoji=emoji, name=name, code=code, context_tag=context_tag
    )
    return result


def resolve_category_emoji_with_layer(
    *,
    emoji: str | None = None,
    name: str | None = None,
    code: str | None = None,
    context_tag: str | None = None,
) -> tuple[str, int]:
    """Like :func:`resolve_category_emoji`, also returning the layer (1-4).

    The backfill CLI persists only layer 2; 3 and 4 stay dynamic, so a later
    ``context_tag`` change still shows.
    """
    # Layer 1: explicit user override.
    if emoji and emoji.strip():
        return emoji, 1

    # Layer 2: keyword on name or code; re.UNICODE makes \b work with diacritics.
    haystack = f'{name or ""} {code or ""}'.lower()
    for entry in KEYWORD_EMOJI_MAP:
        suffix = r'\b' if entry.whole_word else r''
        for kw in entry.keywords:
            if re.search(rf'\b{kw}{suffix}', haystack, flags=re.UNICODE):
                return entry.emoji, 2

    # Layer 3: vertical default.
    if context_tag and context_tag in VERTICAL_DEFAULT_EMOJI:
        return VERTICAL_DEFAULT_EMOJI[context_tag], 3

    # Layer 4: last resort.
    return LAST_RESORT_EMOJI, 4
