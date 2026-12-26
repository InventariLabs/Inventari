"""Schemas of a product's label: its facts, and what its recipe makes of them."""

from __future__ import annotations

from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

#: The 14 allergens of EU Regulation 1169/2011, spelled out so the schema
#: refuses any other. Same keys as ``labelling.ALLERGEN_KEYS``.
AllergenKey = Literal[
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
]


class LabelFactsUpdate(BaseModel):
    """Input for PUT /labelling/products/{template_id}.

    ``allergens: null`` means nobody has checked them; an empty list means the
    product contains none. Leaving everything empty clears the card.
    """

    label_name: str | None = Field(None, max_length=255)
    allergens: list[AllergenKey] | None = Field(None, max_length=14)
    may_contain: list[AllergenKey] = Field(default_factory=list, max_length=14)


class LabelIngredientRef(BaseModel):
    """An ingredient named beside an allergen, a missing figure or a doubt."""

    template_id: UUID
    name: str


class LabelAllergen(BaseModel):
    """One allergen of a made product: the ingredients that bring it, and
    whether the product's own card declares it."""

    allergen: AllergenKey
    sources: list[LabelIngredientRef]
    declared_on_product: bool


class LabelFiling(BaseModel):
    """How one record of a product is filed: its category and its place. Both
    null for a product with no record."""

    category_id: UUID | None = None
    location_id: UUID | None = None


class LabelFactsRead(BaseModel):
    """What a product's card says for its label, and what its recipe adds.

    ``suggested_allergens`` is what the product's name suggests, for a person
    to confirm. ``derived_*`` come from the product's default recipe when it is
    made (``recipe_id``, ``recipe_name``), each with the ingredients that bring
    it. A product may have several recipes, and a batch made by another is
    labelled from that one. ``used_in`` covers every product this one goes
    into, through sub-recipes too; empty when it goes into none.
    """

    product_template_id: UUID
    label_name: str | None
    allergens: list[AllergenKey] | None
    may_contain: list[AllergenKey]
    suggested_allergens: list[AllergenKey]
    recipe_id: UUID | None = None
    recipe_name: str | None = None
    derived_allergens: list[LabelAllergen] = Field(default_factory=list)
    derived_may_contain: list[LabelAllergen] = Field(default_factory=list)
    used_in: list[LabelFiling] = Field(default_factory=list)


class LabelIngredient(BaseModel):
    """One entry of an ingredient list, heaviest first.

    ``weight_g`` is what the parent's batch uses, loss included; null when the
    weight is unknown. ``emphasised``: its card names an allergen.
    ``children``: a made ingredient's own list, printed in brackets.
    """

    template_id: UUID
    name: str
    weight_g: Decimal | None
    emphasised: bool
    children: list[LabelIngredient] = Field(default_factory=list)


class LabelUnchecked(BaseModel):
    """An ingredient nobody has checked for allergens, and what its name suggests.

    ``filed_in`` is how its own records are filed, ``used_in`` how those of
    every product it goes into are: what tells an ingredient of food from a
    screw. Both are empty for an ingredient without a product.
    """

    #: Null for an ingredient the recipe names but has no line for.
    template_id: UUID | None
    name: str
    suggested_allergens: list[AllergenKey]
    filed_in: list[LabelFiling]
    used_in: list[LabelFiling]


class LabelNutrientGap(BaseModel):
    """An ingredient without some of the figures the declaration needs."""

    template_id: UUID
    name: str
    nutrients: list[str]


class LabelNutrition(BaseModel):
    """The nutrition declaration per 100 g of the made product.

    A figure is null when an ingredient lacks it (named in ``missing``) or
    cannot be weighed, or when the batch's weight is not known.
    """

    energy_kj: Decimal | None
    energy_kcal: Decimal | None
    fat: Decimal | None
    saturates: Decimal | None
    carbohydrate: Decimal | None
    sugars: Decimal | None
    protein: Decimal | None
    salt: Decimal | None
    missing: list[LabelNutrientGap]


class RecipeLabelRead(BaseModel):
    """A made product's label, computed from one recipe.

    ``text`` is the list as a label prints it, allergens in capitals.
    ``yield_weight_g`` is the finished batch's weight; null when neither the
    recipe's yield nor the product's card says. ``nutrition`` is null when no
    ingredient carries a figure.
    """

    recipe_id: UUID
    output_template_id: UUID
    ingredients: list[LabelIngredient]
    text: str | None
    allergens: list[LabelAllergen]
    may_contain: list[LabelAllergen]
    unchecked: list[LabelUnchecked]
    unweighed: list[LabelIngredientRef]
    yield_weight_g: Decimal | None
    nutrition: LabelNutrition | None
