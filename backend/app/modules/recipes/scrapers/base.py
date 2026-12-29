"""Recipe scraper primitives.

The only scraper is ``jina_llm``. One that fetches the page itself by hostname after
validating the address would open a DNS-rebinding window.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class ScrapedRecipe:
    """Normalised recipe data returned by the scraper pipeline."""

    title: str
    ingredients: list[str] = field(default_factory=list)
    #: The group heading of each ingredient line, in the same order; empty or None
    #: where the page has no groups.
    ingredient_sections: list[str | None] = field(default_factory=list)
    instructions: str | None = None
    servings: int = 1
    image_url: str | None = None
    prep_time_minutes: int | None = None
    # True when an LLM already translated title and instructions, so the translation
    # step after scraping is skipped.
    translated: bool = False
    # BCP-47 code of the source page's language, None when unknown. A page already in
    # the target language is not translated.
    source_language: str | None = None
