"""Schemas for the screen that links ingredients to products across all recipes."""

from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.pagination import PaginatedResponse


class UnlinkedIngredient(BaseModel):
    """One unlinked ingredient, with enough context to recognise it."""

    id: UUID
    recipe_id: UUID
    recipe_name: str
    name: str
    #: The name the matcher reads: the group name when the parser stored one, else the
    #: display name, as in the import.
    match_name: str
    quantity: Decimal
    uom_symbol: str | None = None


class UnlinkedIngredientsResponse(PaginatedResponse[UnlinkedIngredient]):
    #: Every ingredient, linked or not: tells "everything is linked" apart from "there
    #: are no ingredients".
    ingredient_total: int = 0


class IngredientMatchProposal(BaseModel):
    ingredient_id: UUID
    template_id: UUID
    template_name: str


class IngredientMatchProposalsResponse(BaseModel):
    #: Only the rows a product was proposed for.
    proposals: list[IngredientMatchProposal]
    #: How many unlinked ingredients the matcher looked at.
    considered: int


class IngredientTemplateLink(BaseModel):
    ingredient_id: UUID
    template_id: UUID


class BulkLinkIngredientsRequest(BaseModel):
    links: list[IngredientTemplateLink] = Field(min_length=1, max_length=500)


class BulkLinkIngredientsResponse(BaseModel):
    linked: int
    #: Recipes the write touched, so a caller can refresh just those.
    recipe_ids: list[UUID]
