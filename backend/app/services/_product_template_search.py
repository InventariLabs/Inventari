"""ProductTemplate searches (ranked, fuzzy, batch-fuzzy) and ``get_with_uom``, the
helpers for LLM and import pipelines, called by the recipes module."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from anyascii import anyascii
from sqlalchemy import case, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.barcode import fold_hyphens
from app.core.contracts import ProductTemplateCandidateDTO
from app.core.db_utils import escape_ilike, typed_fragment_pattern
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from app.services.product_barcodes import names_product

_MIN_FALLBACK_WORD_LENGTH = 3
"""Below this a word is a preposition or a unit abbreviation; requiring it
only ever removes real matches."""

_FALLBACK_STEM_LENGTH = 4
"""Words are compared by their opening characters so an inflected ending
does not break the match — "puszki" still finds "puszce". Short enough to
survive most endings, long enough not to collapse unrelated words."""


async def search_ranked_async(
    db: AsyncSession,
    org_id: UUID,
    query: str,
    limit: int = 10,
) -> list[ProductTemplate]:
    """Search by barcode, SKU or name.

    Ranked: exact barcode (main or further), exact SKU, exact name, part of the
    SKU, part of the name. An exact match is never cut off by ``limit`` behind
    partial ones, so a caller can tell that the catalogue has it.

    A fragment shorter than ``db_utils.SUBSTRING_MIN_LENGTH`` matches the start of
    the SKU and name; a longer one matches anywhere in them.
    """
    q = query.strip()
    if not q:
        return []

    pattern = typed_fragment_pattern(q)
    named = names_product(org_id, q)
    if (saved := fold_hyphens(q)) != q:
        # A hyphenated ISBN names the product saved under its digits too.
        named = or_(named, names_product(org_id, saved))
    rank = case(
        (named, 0),
        (ProductTemplate.sku.ilike(escape_ilike(q)), 1),
        (ProductTemplate.name.ilike(escape_ilike(q)), 2),
        (ProductTemplate.sku.ilike(pattern), 3),
        else_=4,
    )

    result = await db.scalars(
        select(ProductTemplate)
        .where(
            ProductTemplate.organization_id == org_id,
            or_(
                named,
                ProductTemplate.sku.ilike(pattern),
                ProductTemplate.name.ilike(pattern),
            ),
        )
        .order_by(rank, ProductTemplate.name)
        .limit(limit)
    )
    return list(result.all())


async def search_fuzzy_async(
    db: AsyncSession,
    org_id: UUID,
    query: str,
    limit: int = 10,
) -> list[ProductTemplate]:
    """Name-only search over the organization's and global templates, ordered by name.

    A product named exactly as typed comes first, so ``limit`` cannot cut it off
    behind longer names that contain it.

    A phrase matching nothing as one substring is retried word by word: every word
    of at least ``_MIN_FALLBACK_WORD_LENGTH`` characters must appear, compared by
    its opening characters ("Ciecierzyca z puszki" finds "Ciecierzyca w puszce").
    Kept language-neutral: grammar belongs to the module that owns the domain.
    """
    q = query.strip()
    if not q:
        return []

    visible = or_(
        ProductTemplate.organization_id == org_id,
        ProductTemplate.organization_id.is_(None),
    )

    async def _matching(*conditions: Any) -> list[ProductTemplate]:
        result = await db.scalars(
            select(ProductTemplate)
            .where(*conditions, visible)
            .order_by(
                ProductTemplate.name.ilike(escape_ilike(q)).desc(),
                ProductTemplate.name,
            )
            .limit(limit)
        )
        return list(result.all())

    found = await _matching(ProductTemplate.name.ilike(f'%{escape_ilike(q)}%'))
    if found:
        return found

    words = [word for word in q.split() if len(word) >= _MIN_FALLBACK_WORD_LENGTH]
    if not words:
        return []
    return await _matching(*[_word_condition(word) for word in words])


def _word_condition(word: str) -> Any:
    """Match one word by its opening characters, either spelling of them."""
    stem = word[:_FALLBACK_STEM_LENGTH]
    spellings = {stem.lower(), anyascii(stem).lower()}
    return or_(*[ProductTemplate.name.ilike(f'%{escape_ilike(s)}%') for s in spellings])


def _build_accent_variants() -> dict[str, str]:
    """Each plain Latin letter, with the accented letters that fold to it.

    ``ilike`` is not accent-insensitive and ``unaccent`` is not in every
    deployment. Only single-letter folds are listed; the raw spelling covers the
    rest.
    """
    variants: dict[str, set[str]] = {}
    for code_point in range(0xC0, 0x250):
        letter = chr(code_point).lower()
        plain = anyascii(letter)
        if len(letter) == 1 and letter != plain and len(plain) == 1 and plain.isalpha():
            # Both cases are listed: a database in the "C" locale folds the
            # case of ASCII letters only.
            variants.setdefault(plain, set()).update({letter, letter.upper()})
    return {plain: ''.join(sorted(letters)) for plain, letters in variants.items()}


_ACCENT_VARIANTS = _build_accent_variants()


def _accent_tolerant_regex(folded: str) -> str | None:
    """A regex matching *folded* in a name that kept its accents.

    ``None`` when no letter of *folded* has an accented spelling: the raw
    pattern already finds it.
    """
    parts = []
    tolerant = False
    for char in folded:
        letters = _ACCENT_VARIANTS.get(char)
        if letters:
            tolerant = True
            parts.append(f'[{char}{letters}]')
        else:
            parts.append(char if char.isalnum() else f'\\{char}')
    return ''.join(parts) if tolerant else None


def _names_containing(fragments: list[str]) -> Any:
    """``name`` contains one of *fragments*, as spelled or folded.

    The raw patterns cover every script and folds like "ß" → "ss"; the regex lets
    "ryz" find "Ryż". All fragments go into ONE regex: PostgreSQL caches 32
    compiled regexes per session, and more would recompile on every row. Unlike
    the raw patterns it is off the trigram index, so an accented spelling means a
    catalogue scan.
    """
    conditions = [
        ProductTemplate.name.ilike(f'%{escape_ilike(fragment)}%')
        for fragment in fragments
    ]
    folded = {anyascii(fragment).lower() for fragment in fragments}
    regexes = sorted(
        {regex for fragment in folded if (regex := _accent_tolerant_regex(fragment))}
    )
    if regexes:
        conditions.append(ProductTemplate.name.op('~*')('|'.join(regexes)))
    return or_(*conditions)


async def search_fuzzy_many_async(
    db: AsyncSession,
    org_id: UUID,
    queries: list[str],
) -> dict[str, list[ProductTemplateCandidateDTO]]:
    """Batch name search: each fragment → own or global templates containing it.

    One query for all fragments. These are *candidates*: which one is the
    ingredient takes the caller's domain knowledge (AGENTS.md, Core Neutrality),
    so names travel back with the ids.

    Matching ignores diacritics ("Maslo" answers "Masło" and back), but a name
    letter folding to several ("Weißbrot") is found only by a fragment spelled
    with it, not by "weissbrot".

    The result is keyed by the lowered, stripped fragment; no candidate → ``[]``.
    """
    cleaned = [q.strip().lower() for q in queries if q and q.strip()]
    if not cleaned:
        return {}

    # Narrow tolerantly in SQL; the exact diacritic verdict is settled below.
    result = await db.execute(
        select(ProductTemplate.id, ProductTemplate.name).where(
            _names_containing(cleaned),
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            ),
        )
    )
    rows = result.all()

    folded_queries = [(q, anyascii(q).lower()) for q in cleaned]
    matched: dict[str, list[ProductTemplateCandidateDTO]] = {q: [] for q in cleaned}
    for template_id, template_name in rows:
        if template_name is None:
            continue
        folded_name = anyascii(template_name).lower()
        for query, folded_query in folded_queries:
            if folded_query in folded_name:
                matched[query].append(
                    ProductTemplateCandidateDTO(id=template_id, name=template_name)
                )

    return matched


async def get_with_uom_async(
    db: AsyncSession,
    org_id: UUID,
    template_id: UUID,
) -> ProductTemplate | None:
    """Return a template with ``weight_uom`` eagerly loaded.

    Tier 2 CoreAPI extension for recipes nutrition/cost reads that need
    the weight UOM symbol without an additional query.
    """
    result = await db.scalars(
        select(ProductTemplate)
        .options(selectinload(ProductTemplate.weight_uom))
        .where(
            ProductTemplate.id == template_id,
            or_(
                ProductTemplate.organization_id == org_id,
                ProductTemplate.organization_id.is_(None),
            ),
        )
    )
    template = result.first()
    if template is None:
        return None
    if template.weight_uom_id is not None and template.weight_uom is None:
        weight_uom = await db.get(Uom, template.weight_uom_id)
        template.weight_uom = weight_uom
    return template
