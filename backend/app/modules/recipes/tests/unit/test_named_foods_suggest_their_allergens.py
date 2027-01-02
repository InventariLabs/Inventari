"""A food named without the allergen's own word still suggests it.

"Feta" holds no "cheese" or "milk", and a recipe line in Polish is often in the
genitive ("szklanka mleka").
"""

from __future__ import annotations

import pytest

from app.modules.recipes._allergens import infer_allergens


@pytest.mark.parametrize(
    'name',
    [
        'Feta',
        'Fety',
        'Halloumi',
        'Brie',
        'Camembert',
        'Bryndza',
        'Bryndzy',
        'Oscypek',
        'Gorgonzola',
        'Emmental',
        'Pecorino',
        'Mozzarelli',
        'Burrata',
        'Paneer',
        'Skyr',
        'Ghee',
        'Beszamel',
        'Mleka',
        'Masła',
        'Maślanki',
        'Lody',
    ],
)
def test_a_dairy_food_suggests_milk(name: str) -> None:
    assert infer_allergens(name) == ['milk']


@pytest.mark.parametrize(
    ('name', 'allergens'),
    [
        ('Croissant', ['gluten', 'milk']),
        ('Bagietka', ['gluten']),
        ('Mąki', ['gluten']),
        ('Kasza manna', ['gluten']),
        ('Gnocchi', ['gluten']),
        ('Soy sauce', ['gluten', 'soy']),
        ('Jajek', ['eggs']),
        ('Żółtko', ['eggs']),
        ('Mintaj', ['fish']),
        ('Worcestershire sauce', ['fish']),
        ('Fistaszki', ['peanuts']),
        ('Miso', ['soy']),
        ('Pesto', ['milk', 'nuts']),
        ('Marcepan', ['nuts']),
        ('Celeriac', ['celery']),
        ('Musztardy', ['mustard']),
        ('Hummus', ['sesame']),
        ('White wine', ['sulphites']),
        ('Vongole', ['molluscs']),
    ],
)
def test_a_common_food_suggests_its_allergens(name: str, allergens: list[str]) -> None:
    assert infer_allergens(name) == allergens


def test_crayfish_suggests_crustaceans() -> None:
    assert 'crustaceans' in infer_allergens('Crayfish')


@pytest.mark.parametrize(
    'name',
    [
        'Shake',
        'Bunch of parsley',
        'Bezalkoholowy napój',
        'Maślaki',
        'Sałata lodowa',
        'Winogrona',
        'Pitahaya',
        'Mleka kokosowego',
    ],
)
def test_a_word_that_only_resembles_a_food_suggests_nothing(name: str) -> None:
    assert infer_allergens(name) == []


def test_edamame_is_soy_and_not_edam() -> None:
    assert infer_allergens('Edamame') == ['soy']


def test_a_peanut_butter_in_the_genitive_carries_no_milk() -> None:
    assert infer_allergens('Masła orzechowego') == ['peanuts']
