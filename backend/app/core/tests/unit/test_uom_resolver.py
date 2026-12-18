"""Unit tests for UOM alias resolution (recipes A2)."""

from unittest.mock import AsyncMock, MagicMock
from uuid import UUID

import pytest

from app.core.uom_resolver import UOM_ALIASES, UomResolverAsync, canonical_unit_symbol

_ORG_ID = UUID('00000000-0000-0000-0000-000000000001')


class TestUomAliases:
    """Alias map sanity — every alias must point at a real system symbol."""

    @pytest.mark.parametrize(
        ('alias', 'canonical'),
        [
            ('kilograms', 'kg'),
            ('KGS', 'kg'),
            ('grams', 'g'),
            ('liters', 'l'),
            ('milliliters', 'ml'),
            ('pieces', 'pcs'),
            ('pc', 'pcs'),
            ('szt', 'pcs'),
            ('opakowanie', 'pack'),
            ('tablespoons', 'tbsp'),
            ('Teaspoon', 'tsp'),
            ('łyżeczka', 'tsp'),
            ('szklanka', 'cup'),
            ('szczypta', 'pinch'),
            ('ząbek', 'clove'),
            ('kostka', 'cube'),
            ('listek', 'sheet'),
        ],
    )
    def test_alias_normalization(self, alias: str, canonical: str) -> None:
        assert UOM_ALIASES.get(alias.lower().strip()) == canonical

    @pytest.mark.parametrize(
        'canonical',
        ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'm', 'cm'],
    )
    def test_canonical_symbols_are_not_aliases(self, canonical: str) -> None:
        # Canonical symbols resolve through the exact lookup, not the alias map.
        assert UOM_ALIASES.get(canonical) is None

    def test_every_alias_maps_to_seeded_symbol(self) -> None:
        # Canonical symbols of the catalogue: the neutral base, the food
        # profile's kitchen and household measures.
        seeded = {
            'g',
            'kg',
            'mg',
            'oz',
            'lb',
            'ml',
            'l',
            'fl oz',
            'cup',
            'tbsp',
            'tsp',
            'pt',
            'qt',
            'gal',
            'pcs',
            'pack',
            'can',
            'bottle',
            'box',
            'bag',
            'm',
            'cm',
            'pinch',
            'clove',
            'cube',
            'sheet',
        }
        for alias, canonical in UOM_ALIASES.items():
            assert canonical in seeded, f'{alias!r} → {canonical!r} not seeded'


class TestCanonicalUnitSymbol:
    """A conversion row's unit folded onto the catalogue's spelling."""

    @pytest.mark.parametrize(
        ('written', 'symbol'),
        [
            ('tablespoon', 'tbsp'),
            ('TABLESPOONS', 'tbsp'),
            ('łyżka', 'tbsp'),
            (' łyżki ', 'tbsp'),
            ('szklanka', 'cup'),
            ('Filiżanka', 'filiżanka'),
            ('pinch', 'pinch'),
            ('szczypta', 'pinch'),
            ('garść', 'garść'),
        ],
    )
    def test_folds_the_spellings_a_row_may_hold(
        self, written: str, symbol: str
    ) -> None:
        assert canonical_unit_symbol(written) == symbol

    def test_a_trailing_dot_is_an_abbreviation(self) -> None:
        assert canonical_unit_symbol('łyżka.') == 'tbsp'


class TestUomResolverAsync:
    """Resolver behavior with a mocked CoreAPI UOM lookup."""

    def _patch_core_api(
        self,
        monkeypatch: pytest.MonkeyPatch,
        return_value: object,
        uoms: list[object] | None = None,
    ) -> AsyncMock:
        import app.core.uom_resolver as mod

        api = AsyncMock(return_value=return_value)
        core_api = MagicMock()
        core_api.uoms.get_by_symbol_async = api
        core_api.uoms.list_for_org_async = AsyncMock(return_value=uoms or [])
        # Through monkeypatch, so it is put back: assigned, the mock stayed
        # for every later test on the worker, and a recipe import there
        # resolved no unit at all.
        monkeypatch.setattr(mod, 'core_api', core_api)
        return api

    @pytest.mark.asyncio
    async def test_resolves_canonical_and_aliased_symbol(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        api = self._patch_core_api(monkeypatch, MagicMock(id='uom-kg'))
        resolver = UomResolverAsync(MagicMock(), _ORG_ID)

        assert await resolver.resolve('kg') == 'uom-kg'
        assert await resolver.resolve('kilograms') == 'uom-kg'
        assert await resolver.resolve('KGS') == 'uom-kg'
        # cache hit — repeated canonical symbol does not re-query
        assert await resolver.resolve('kg') == 'uom-kg'
        # kg (exact), kilograms (alias), KGS (uppercase alias) → 3 lookups
        assert api.await_count == 3

    @pytest.mark.asyncio
    async def test_unknown_symbol_returns_none_and_is_cached(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        api = self._patch_core_api(monkeypatch, None)
        resolver = UomResolverAsync(MagicMock(), _ORG_ID)

        assert await resolver.resolve('furlong') is None
        assert await resolver.resolve('furlong') is None
        assert api.await_count == 1

    @pytest.mark.asyncio
    async def test_resolves_a_units_label_in_any_language(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A sheet is written in its author's language, not the importer's:
        "Packung" and "caja" name the units the app labels that way."""
        pack = MagicMock(id='uom-pack', symbol='pack', organization_id=None)
        box = MagicMock(id='uom-box', symbol='box', organization_id=None)
        self._patch_core_api(monkeypatch, None, uoms=[pack, box])
        resolver = UomResolverAsync(MagicMock(), _ORG_ID)

        assert await resolver.resolve('Packung') == 'uom-pack'
        assert await resolver.resolve('caja') == 'uom-box'

    @pytest.mark.asyncio
    async def test_empty_symbol_returns_none_without_lookup(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        api = self._patch_core_api(monkeypatch, None)
        resolver = UomResolverAsync(MagicMock(), _ORG_ID)

        assert await resolver.resolve(None) is None
        assert await resolver.resolve('') is None
        assert await resolver.resolve('   ') is None
        api.assert_not_called()
