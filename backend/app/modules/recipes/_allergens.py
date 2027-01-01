"""EU Regulation 1169/2011 allergens: keys, inference, validation.

The list of 14 is closed by law, and the keys are stable identifiers in the model,
API, UI and exports.
"""

from __future__ import annotations

import re
import unicodedata

ALLERGEN_KEYS: tuple[str, ...] = (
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

ALLERGEN_SET: frozenset[str] = frozenset(ALLERGEN_KEYS)

# Substring match on the normalized (lowercase, no diacritics) name, Polish and
# English.
_ALLERGEN_NAME_MAP: dict[str, set[str]] = {
    # gluten: wheat, rye, barley, oats and their derivatives
    'maka': {'gluten'},
    'flour': {'gluten'},
    'pszen': {'gluten'},
    'wheat': {'gluten'},
    'orkisz': {'gluten'},
    'spelt': {'gluten'},
    'makaron': {'gluten'},
    'pasta': {'gluten'},
    'spaghetti': {'gluten'},
    'penne': {'gluten'},
    'fusilli': {'gluten'},
    'tagliatelle': {'gluten'},
    'lasagne': {'gluten'},
    'noodle': {'gluten'},
    'chleb': {'gluten'},
    'bread': {'gluten'},
    'bulka': {'gluten'},
    'roll': {'gluten'},
    'kaszka manna': {'gluten'},
    'semolina': {'gluten'},
    'jeczmien': {'gluten'},
    'barley': {'gluten'},
    'zyto': {'gluten'},
    'rye': {'gluten'},
    'owies': {'gluten'},
    'owsian': {'gluten'},
    'oats': {'gluten'},
    'kuskus': {'gluten'},
    'couscous': {'gluten'},
    'bulgur': {'gluten'},
    'seitan': {'gluten'},
    'zytn': {'gluten'},
    'buleczk': {'gluten'},
    'bajgiel': {'gluten'},
    'bagel': {'gluten'},
    'baguette': {'gluten'},
    'bagietk': {'gluten'},
    'rogalik': {'gluten'},
    'ciabatt': {'gluten'},
    'tortilla': {'gluten'},
    'panko': {'gluten'},
    'udon': {'gluten'},
    'ramen': {'gluten'},
    'gnocchi': {'gluten'},
    'kopytk': {'gluten'},
    'pierog': {'gluten'},
    'farro': {'gluten'},
    'freekeh': {'gluten'},
    'rigatoni': {'gluten'},
    'farfalle': {'gluten'},
    'linguine': {'gluten'},
    'fettuccine': {'gluten'},
    'fettucine': {'gluten'},
    'macaroni': {'gluten'},
    'vermicelli': {'gluten'},
    'herbatnik': {'gluten'},
    'biscuit': {'gluten'},
    'cracker': {'gluten'},
    'krakers': {'gluten'},
    'peczak': {'gluten'},
    'grysik': {'gluten'},
    'otreby': {'gluten'},
    'ciasto francuskie': {'gluten'},
    'puff pastry': {'gluten'},
    'crouton': {'gluten'},
    'grzank': {'gluten'},
    'biszkopt': {'gluten', 'eggs'},
    'croissant': {'gluten', 'milk'},
    'brioche': {'gluten', 'eggs', 'milk'},
    'soy sauce': {'gluten', 'soy'},
    'sos sojowy': {'gluten', 'soy'},
    # crustaceans
    'krewetk': {'crustaceans'},
    'shrimp': {'crustaceans'},
    'prawn': {'crustaceans'},
    'krab': {'crustaceans'},
    'crab': {'crustaceans'},
    'homar': {'crustaceans'},
    'lobster': {'crustaceans'},
    'raki': {'crustaceans'},
    'langusta': {'crustaceans'},
    'skorupiaki': {'crustaceans'},
    'krewetek': {'crustaceans'},
    'crayfish': {'crustaceans'},
    'langoustine': {'crustaceans'},
    'scampi': {'crustaceans'},
    # eggs
    'jajk': {'eggs'},
    'egg': {'eggs'},
    'jaja': {'eggs'},
    'majonez': {'eggs'},
    'mayonnaise': {'eggs'},
    'jajek': {'eggs'},
    'yolk': {'eggs'},
    'zoltk': {'eggs'},
    'zoltek': {'eggs'},
    'meringue': {'eggs'},
    'aioli': {'eggs'},
    'hollandaise': {'eggs'},
    # fish
    'ryba': {'fish'},
    'fish': {'fish'},
    'losos': {'fish'},
    'salmon': {'fish'},
    'dorsz': {'fish'},
    'cod': {'fish'},
    'tunczyk': {'fish'},
    'tuna': {'fish'},
    'sledz': {'fish'},
    'herring': {'fish'},
    'makrela': {'fish'},
    'mackerel': {'fish'},
    'sardynk': {'fish'},
    'sardine': {'fish'},
    'pstrag': {'fish'},
    'trout': {'fish'},
    'anchois': {'fish'},
    'anchov': {'fish'},
    'kawior': {'fish'},
    'caviar': {'fish'},
    'rybn': {'fish'},
    'mintaj': {'fish'},
    'morszczuk': {'fish'},
    'halibut': {'fish'},
    'sandacz': {'fish'},
    'szczupak': {'fish'},
    'szprot': {'fish'},
    'sprat': {'fish'},
    'haddock': {'fish'},
    'pollock': {'fish'},
    'tilapia': {'fish'},
    'sea bass': {'fish'},
    'seabass': {'fish'},
    'sea bream': {'fish'},
    'dorada': {'fish'},
    'makrel': {'fish'},
    'sardyn': {'fish'},
    'worcester': {'fish'},
    # peanuts
    'orzeszki ziemne': {'peanuts'},
    'peanut': {'peanuts'},
    'arachid': {'peanuts'},
    'maslo orzechowe': {'peanuts'},
    'fistaszk': {'peanuts'},
    'satay': {'peanuts'},
    # soy
    'soj': {'soy'},
    'soy': {'soy'},
    'tofu': {'soy'},
    'edamame': {'soy'},
    'tempeh': {'soy'},
    'tamari': {'soy'},
    'bean curd': {'soy'},
    'gochujang': {'soy'},
    # milk
    'mleko': {'milk'},
    'mleczn': {'milk'},
    'milk': {'milk'},
    'smietan': {'milk'},
    'cream': {'milk'},
    'jogurt': {'milk'},
    'yogurt': {'milk'},
    'yoghurt': {'milk'},
    'twarog': {'milk'},
    'cottage': {'milk'},
    'ser': {'milk'},
    'cheese': {'milk'},
    'maslo': {'milk'},
    'butter': {'milk'},
    'kefir': {'milk'},
    'maslanka': {'milk'},
    'buttermilk': {'milk'},
    'mascarpone': {'milk'},
    'ricotta': {'milk'},
    'parmezan': {'milk'},
    'parmesan': {'milk'},
    'mozzarella': {'milk'},
    'gouda': {'milk'},
    'cheddar': {'milk'},
    'whey': {'milk'},
    'serwatka': {'milk'},
    'laktoza': {'milk'},
    'lactose': {'milk'},
    'halloumi': {'milk'},
    'halumi': {'milk'},
    'camembert': {'milk'},
    'kamembert': {'milk'},
    'bryndz': {'milk'},
    'bundz': {'milk'},
    'oscyp': {'milk'},
    'gorgonzol': {'milk'},
    'roquefort': {'milk'},
    'rokpol': {'milk'},
    'stilton': {'milk'},
    'emmental': {'milk'},
    'ementaler': {'milk'},
    'gruyere': {'milk'},
    'pecorino': {'milk'},
    'parmigian': {'milk'},
    'grana padano': {'milk'},
    'provolone': {'milk'},
    'manchego': {'milk'},
    'asiago': {'milk'},
    'taleggio': {'milk'},
    'raclette': {'milk'},
    'havarti': {'milk'},
    'jarlsberg': {'milk'},
    'maasdam': {'milk'},
    'mozzarell': {'milk'},
    'ricott': {'milk'},
    'burrata': {'milk'},
    'stracciatella': {'milk'},
    'fromage': {'milk'},
    'paneer': {'milk'},
    'skyr': {'milk'},
    'quark': {'milk'},
    'ghee': {'milk'},
    'creme fraiche': {'milk'},
    'bechamel': {'milk'},
    'beszamel': {'milk'},
    'maslank': {'milk'},
    'serwatk': {'milk'},
    'mleka': {'milk'},
    'mleczko skondens': {'milk'},
    'mleczko zagesz': {'milk'},
    'custard': {'milk', 'eggs'},
    'lemon curd': {'milk', 'eggs'},
    # nuts (tree nuts) — careful: bare 'nut' matches coconut/donut
    'orzech': {'nuts'},
    'walnut': {'nuts'},
    'orzech wloski': {'nuts'},
    'migdal': {'nuts'},
    'almond': {'nuts'},
    'nerkowc': {'nuts'},
    'cashew': {'nuts'},
    'pistac': {'nuts'},
    'pistachio': {'nuts'},
    'pecan': {'nuts'},
    'laskow': {'nuts'},
    'hazelnut': {'nuts'},
    'brazylijski': {'nuts'},
    'brazil nut': {'nuts'},
    'makadamia': {'nuts'},
    'macadamia': {'nuts'},
    'marzipan': {'nuts'},
    'marcepan': {'nuts'},
    'pralin': {'nuts'},
    'frangipane': {'nuts'},
    'gianduja': {'nuts'},
    'nugat': {'nuts'},
    'nougat': {'nuts'},
    'orzeszki piniowe': {'nuts'},
    'pesto': {'nuts', 'milk'},
    'nutella': {'nuts', 'milk', 'soy'},
    # celery
    'seler': {'celery'},
    'celery': {'celery'},
    'celeriac': {'celery'},
    'wloszczyzn': {'celery'},
    # mustard
    'musztarda': {'mustard'},
    'mustard': {'mustard'},
    'gorczyca': {'mustard'},
    'musztard': {'mustard'},
    'gorczyc': {'mustard'},
    'dijon': {'mustard'},
    # sesame
    'sezam': {'sesame'},
    'sesame': {'sesame'},
    'tahini': {'sesame'},
    'tahina': {'sesame'},
    'hummus': {'sesame'},
    'halva': {'sesame'},
    'chalw': {'sesame'},
    'gomasio': {'sesame'},
    # sulphites
    'siarczyn': {'sulphites'},
    'sulphite': {'sulphites'},
    'sulfite': {'sulphites'},
    'siarka': {'sulphites'},
    'dried apricot': {'sulphites'},
    'suszone morele': {'sulphites'},
    # lupin
    'lubin': {'lupin'},
    'lupin': {'lupin'},
    # molluscs
    'malze': {'molluscs'},
    'mussel': {'molluscs'},
    'ostryg': {'molluscs'},
    'oyster': {'molluscs'},
    'miezaki': {'molluscs'},
    'mollusc': {'molluscs'},
    'kalmar': {'molluscs'},
    'squid': {'molluscs'},
    'osmiornic': {'molluscs'},
    'octopus': {'molluscs'},
    'przegrzebk': {'molluscs'},
    'scallop': {'molluscs'},
    'conch': {'molluscs'},
    'malzy': {'molluscs'},
    'vongole': {'molluscs'},
    'cuttlefish': {'molluscs'},
    'snail': {'molluscs'},
    'slimak': {'molluscs'},
}

# Names too short or too ambiguous for a substring match ("edam" sits in
# edamame, "hake" in shake, "beza" in bezalkoholowy): matched as whole words, so
# each form is listed.
_ALLERGEN_WORD_MAP: dict[str, set[str]] = {
    'bun': {'gluten'},
    'buns': {'gluten'},
    'bulki': {'gluten'},
    'bulek': {'gluten'},
    'pita': {'gluten'},
    'orzo': {'gluten'},
    'maki': {'gluten'},
    'manna': {'gluten'},
    'manny': {'gluten'},
    'beer': {'gluten'},
    'piwo': {'gluten'},
    'piwa': {'gluten'},
    'bran': {'gluten'},
    'chalka': {'gluten', 'eggs'},
    'chalki': {'gluten', 'eggs'},
    'jaj': {'eggs'},
    'jajo': {'eggs'},
    'bialko': {'eggs'},
    'bialka': {'eggs'},
    'mayo': {'eggs'},
    'beza': {'eggs'},
    'bezy': {'eggs'},
    'ryby': {'fish'},
    'rybi': {'fish'},
    'karp': {'fish'},
    'karpia': {'fish'},
    'hake': {'fish'},
    'soi': {'soy'},
    'miso': {'soy'},
    'feta': {'milk'},
    'fety': {'milk'},
    'fete': {'milk'},
    'brie': {'milk'},
    'edam': {'milk'},
    'edamski': {'milk'},
    'lazur': {'milk'},
    'lody': {'milk'},
    'masla': {'milk'},
    'wine': {'sulphites'},
    'wino': {'sulphites'},
    'wina': {'sulphites'},
    'clam': {'molluscs'},
    'clams': {'molluscs'},
    'mule': {'molluscs'},
    'matwa': {'molluscs'},
    'matwy': {'molluscs'},
}

# Longest-first so multi-word keywords win over single-word ones.
_SORTED_KEYWORDS: list[str] = sorted(_ALLERGEN_NAME_MAP, key=len, reverse=True)

_WS_RE = re.compile(r'\s+')
_WORD_RE = re.compile(r'\w+')

# "Coconut milk" is no dairy: the plant word stays (almond milk still reads as nuts),
# the milk or cream word goes. Only an unambiguous phrase is rewritten: "cream" only
# after a plant whose cream is a plant product (hazelnut or rice cream may be dairy),
# and nothing when a further noun follows ("almond milk chocolate"). A missed milk is
# the unsafe error, a false one the safe error.
_PLANT_MILK_EN_RE = re.compile(
    r'\b(?:(coconut|almond|soy|soya|oats?|rice|cashew|hazelnut|hemp|pea|plant'
    r'|walnut|pistachio|macadamia|peanut)[ -]milk'
    r'|(coconut|soy|soya|oats?|cashew|plant)[ -]cream'
    r'|cream of (coconut))\b(?!\s+[a-z])'
)
# Butter that is no dairy: the nut or fat it is made of stays, the dairy word goes.
# "Masło orzechowe" becomes the peanut keyword.
_NON_DAIRY_BUTTER_EN_RE = re.compile(
    r'\b(peanut|almond|cashew|hazelnut|walnut|pistachio|macadamia|sesame|coconut'
    r'|sunflower|apple|cocoa|cacao|shea|nut)(?:[ -]seed)?[ -]butter\b(?!\s+[a-z])'
)
_NON_DAIRY_BUTTER_PL_RE = re.compile(
    r'\bmasl[oa] (orzechow(?:e|ego)|kakaow(?:e|ego)|shea|migdalow(?:e|ego)'
    r'|sezamow(?:e|ego)|kokosow(?:e|ego)|z orzechow \w+|z orzeszki ziemne)\b(?!\s+[a-z])'
)
# Both Polish spellings of a peanut become one keyword; "orzechy ziemne" would
# otherwise read "orzech" as a tree nut. The adjective is matched by its endings,
# because "ziemn\w*" would also take "ziemniak" (potato) and drop the tree nuts of
# "orzechy ziemniaki".
_PL_PEANUT_RE = re.compile(r'\b(?:orzech|orzesz)\w* ziemn(?:e|a|y|ego|ej|ych|ym|ymi)\b')
# "Groundnut" and "ground nuts" are British English for peanuts.
_GROUNDNUT_RE = re.compile(r'\bground[ -]?nuts?\b')
# Bare "nut"/"nuts" as a word: as a substring it sits in coconut, donut, nutmeg and
# peanuts.
_NUT_WORD_RE = re.compile(r'\bnuts?\b')
_PL_MILK_PLANT = (
    r'(kokosow\w*|sojow\w*|migdalow\w*|owsian\w*|ryzow\w*|orzechow\w*|roslinn\w*)'
)
_PL_CREAM_PLANT = r'(kokosow\w*|sojow\w*|owsian\w*|roslinn\w*)'
_PLANT_MILK_PL_RE = re.compile(
    rf'\b(?:mlek[oa]\s+{_PL_MILK_PLANT}|{_PL_MILK_PLANT}\s+mlek[oa]'
    rf'|smietan[ak]a?\s+{_PL_CREAM_PLANT}|{_PL_CREAM_PLANT}\s+smietan[ak]a?)\b(?!\s+[a-z])'
)


def normalize_name(name: str) -> str:
    """Lowercase, strip diacritics and collapse whitespace."""
    decomposed = unicodedata.normalize('NFD', name.lower().replace('ł', 'l'))
    no_diacritics = ''.join(c for c in decomposed if not unicodedata.combining(c))
    return _WS_RE.sub(' ', no_diacritics).strip()


def _without_plant_milk(normalized: str) -> str:
    """Drop the dairy word from a plant milk or a nut butter, keeping its plant."""

    def plant(m: re.Match[str]) -> str:
        word = next(g for g in m.groups() if g)
        return 'oats' if word.startswith('oat') else word

    def butter_pl(m: re.Match[str]) -> str:
        return 'orzeszki ziemne' if m.group(1).startswith('orzech') else m.group(1)

    normalized = _NON_DAIRY_BUTTER_EN_RE.sub(lambda m: m.group(1), normalized)
    normalized = _NON_DAIRY_BUTTER_PL_RE.sub(butter_pl, normalized)
    return _PLANT_MILK_PL_RE.sub(plant, _PLANT_MILK_EN_RE.sub(plant, normalized))


def infer_allergens(name: str) -> list[str]:
    """Infer EU allergens for an ingredient from its name (PL/EN), ordered by
    :data:`ALLERGEN_KEYS`.
    """
    normalized = normalize_name(name)
    if not normalized:
        return []
    normalized = _GROUNDNUT_RE.sub('peanut', normalized)
    normalized = _without_plant_milk(_PL_PEANUT_RE.sub('orzeszki ziemne', normalized))
    found: set[str] = {'nuts'} if _NUT_WORD_RE.search(normalized) else set()
    for keyword in _SORTED_KEYWORDS:
        if keyword in normalized:
            found |= _ALLERGEN_NAME_MAP[keyword]
    for word in _WORD_RE.findall(normalized):
        found |= _ALLERGEN_WORD_MAP.get(word, set())
    return [key for key in ALLERGEN_KEYS if key in found]
