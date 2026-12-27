"""Portuguese calls the production input a fórmula, never a lista de materiais.

A refusal that says "lista de materiais" lands in the same dialog as the maker
screens' own "fórmula" labels and reads as a different object. The kitchen
keeps "receita" and a shopping list keeps "lista".
"""

from app.i18n._errors_pt import ERRORS_PT


def test_the_portuguese_refusals_call_the_production_input_a_formula():
    stale = {
        code: text
        for code, text in ERRORS_PT.items()
        if 'lista de materiais' in (text if isinstance(text, str) else str(text))
    }
    assert stale == {}


def test_a_refusal_about_the_production_input_says_formula():
    assert 'fórmula' in ERRORS_PT['production_no_recipe'].lower()
    assert 'fórmula' in ERRORS_PT['bom_depth_exceeded'].lower()
    assert 'fórmula' in ERRORS_PT['maker_recipe_not_found'].lower()
    assert 'fórmula' in ERRORS_PT['production_recipe_not_found'].lower()
    assert 'fórmula' in ERRORS_PT['product_merge_recipe_has_both'].lower()
