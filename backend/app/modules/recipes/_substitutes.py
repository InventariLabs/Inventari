"""Substitute products: what stands in for an ingredient, and the one a cook chose.

A substitute is a pair somebody named: the goods a recipe line asks for and a
product that stands in for them. The pair holds in both directions and for every
recipe of the organization, and it is not chained: nothing is proposed that nobody
named. A chosen substitute makes one line count as that product, until the recipe
is cooked or the choice is undone; the recipe itself is not rewritten.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import and_, delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.module_sdk import ProductMerge
from app.core.public_api import core_api

from ._name_matching import match_key
from .models import RecipeIngredient, RecipeSubstitute, RecipeSubstituteChoice

if TYPE_CHECKING:
    from app.core.contracts import ProductTemplateDTO


@dataclass
class Substitutes:
    """The organization's named pairs and the choices standing on some lines."""

    pairs: list[RecipeSubstitute] = field(default_factory=list)
    #: The chosen product by ingredient id.
    choices: dict[UUID, UUID] = field(default_factory=dict)

    def known_for(self, line: RecipeIngredient) -> list[UUID]:
        """The products somebody named as standing in for this line's goods."""
        return list(dict.fromkeys(product for product, _ in self._naming(line)))

    def pairs_naming(
        self, line: RecipeIngredient, product: UUID
    ) -> list[RecipeSubstitute]:
        """Every pair that makes *product* a substitute on this line."""
        return [pair for named, pair in self._naming(line) if named == product]

    def _naming(
        self, line: RecipeIngredient
    ) -> Iterator[tuple[UUID, RecipeSubstitute]]:
        """The pairs that answer to the line's goods, each with what it names."""
        key = match_key(line.name)
        for pair in self.pairs:
            if _same_goods(line.template_id, key, pair.template_id, pair.name_key):
                named = pair.substitute_template_id
            elif pair.template_id is not None and _same_goods(
                line.template_id,
                key,
                pair.substitute_template_id,
                pair.substitute_name_key,
            ):
                named = pair.template_id
            else:
                continue
            if named != line.template_id:
                yield named, pair

    def chosen_for(self, line: RecipeIngredient) -> UUID | None:
        """The product this line is to be cooked with, or None.

        A choice counts only while its pair still answers to the line, so a line
        rewritten to ask for something else drops it.
        """
        # A planned product is read like a line but is none, and has no id.
        line_id: UUID | None = getattr(line, 'id', None)
        chosen = self.choices.get(line_id) if line_id else None
        if chosen is None or chosen not in self.known_for(line):
            return None
        return chosen

    def products(self, lines: list[RecipeIngredient]) -> set[UUID]:
        """Every product any of *lines* could be cooked with instead."""
        if not self.pairs:
            return set()
        return {product for line in lines for product in self.known_for(line)}


def _same_goods(
    line_product: UUID | None, line_key: str, product: UUID | None, name_key: str
) -> bool:
    if product is not None and line_product == product:
        return True
    return bool(line_key) and line_key == name_key


async def load_substitutes(
    db: AsyncSession, org_id: UUID, lines: list[RecipeIngredient]
) -> Substitutes:
    pairs = list(
        await db.scalars(
            select(RecipeSubstitute)
            .where(RecipeSubstitute.organization_id == org_id)
            .order_by(RecipeSubstitute.created_at, RecipeSubstitute.id)
        )
    )
    if not pairs:
        return Substitutes()
    ids = [line_id for line in lines if (line_id := getattr(line, 'id', None))]
    choices = await db.execute(
        select(
            RecipeSubstituteChoice.ingredient_id, RecipeSubstituteChoice.template_id
        ).where(
            RecipeSubstituteChoice.organization_id == org_id,
            RecipeSubstituteChoice.ingredient_id.in_(ids),
        )
    )
    return Substitutes(pairs=pairs, choices=dict(choices.tuples().all()))


async def _product(
    db: AsyncSession, org_id: UUID, template_id: UUID
) -> ProductTemplateDTO:
    product = await core_api.product_templates.get_async(db, org_id, template_id)
    if product is None:
        raise NotFoundException('template')
    return product


async def name_substitute(
    db: AsyncSession, org_id: UUID, line: RecipeIngredient, template_id: UUID
) -> None:
    """Remember that the product stands in for what *line* asks for."""
    product = await _product(db, org_id, template_id)
    key = match_key(line.name)
    substitute_key = match_key(product.name)
    if template_id == line.template_id or (key and key == substitute_key):
        raise ServiceRejectionError('substitute_same_product')
    known = await load_substitutes(db, org_id, [line])
    if template_id in known.known_for(line):
        return
    db.add(
        RecipeSubstitute(
            organization_id=org_id,
            name_key=key,
            template_id=line.template_id,
            substitute_template_id=template_id,
            substitute_name_key=substitute_key,
        )
    )
    await db.flush()


async def remove_substitute(
    db: AsyncSession, org_id: UUID, line: RecipeIngredient, template_id: UUID
) -> None:
    """Forget that the product stands in for what *line* asks for."""
    known = await load_substitutes(db, org_id, [line])
    pairs = known.pairs_naming(line, template_id)
    if not pairs:
        raise NotFoundException('template')
    for pair in pairs:
        await db.delete(pair)
    await db.flush()
    await _drop_unnamed_choices(db, org_id)


async def _drop_unnamed_choices(db: AsyncSession, org_id: UUID) -> None:
    """A choice left without its pair would return once the pair is named again."""
    lines = list(
        await db.scalars(
            select(RecipeIngredient)
            .join(
                RecipeSubstituteChoice,
                RecipeSubstituteChoice.ingredient_id == RecipeIngredient.id,
            )
            .where(RecipeSubstituteChoice.organization_id == org_id)
        )
    )
    left = await load_substitutes(db, org_id, lines)
    await drop_choices(
        db, org_id, [line.id for line in lines if left.chosen_for(line) is None]
    )


async def choose_substitute(
    db: AsyncSession, org_id: UUID, line: RecipeIngredient, template_id: UUID
) -> None:
    """Cook *line* with a named substitute, until it is cooked or undone."""
    known = await load_substitutes(db, org_id, [line])
    if template_id not in known.known_for(line):
        raise NotFoundException('template')
    choice = await db.get(RecipeSubstituteChoice, line.id)
    if choice is None:
        db.add(
            RecipeSubstituteChoice(
                ingredient_id=line.id,
                organization_id=org_id,
                template_id=template_id,
            )
        )
    else:
        choice.template_id = template_id
    await db.flush()


async def drop_choices(
    db: AsyncSession, org_id: UUID, ingredient_ids: list[UUID]
) -> None:
    await db.execute(
        delete(RecipeSubstituteChoice).where(
            RecipeSubstituteChoice.organization_id == org_id,
            RecipeSubstituteChoice.ingredient_id.in_(ingredient_ids),
        )
    )


async def drop_recipe_choices(db: AsyncSession, org_id: UUID, recipe_id: UUID) -> None:
    """A cooked recipe asks again for what it says."""
    await db.execute(
        delete(RecipeSubstituteChoice).where(
            RecipeSubstituteChoice.organization_id == org_id,
            RecipeSubstituteChoice.ingredient_id.in_(
                select(RecipeIngredient.id).where(
                    RecipeIngredient.recipe_id == recipe_id
                )
            ),
        )
    )


async def settle_product_merge_async(db: AsyncSession, merge: ProductMerge) -> None:
    """Drop the pairs that would name one product on both sides after *merge*.

    A pair of a bare name and one of the two goes too when the name is the kept
    product's. Core moves every other pair and choice to the kept product, and
    where both stand in for one name it keeps the kept product's pair.
    """
    kept = await _product(db, merge.organization_id, merge.kept_id)
    both = (merge.kept_id, merge.merged_id)
    await db.execute(
        delete(RecipeSubstitute).where(
            RecipeSubstitute.organization_id == merge.organization_id,
            RecipeSubstitute.substitute_template_id.in_(both),
            or_(
                RecipeSubstitute.template_id.in_(both),
                and_(
                    RecipeSubstitute.template_id.is_(None),
                    RecipeSubstitute.name_key == match_key(kept.name),
                ),
            ),
        )
    )
