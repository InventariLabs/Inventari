"""The production chapter quotes the words its screens show.

A reader follows the guide with the app open, so every control the chapter
prints in bold has to be a label the English catalogs really carry. When a
control is renamed, this test fails instead of sending the reader to a word no
screen has.

It also holds the module's vocabulary: the Production screens say recipe and
batch, so the README and the guide do not say BOM, bill of materials or
production run. The screenshots' alt texts are read too: they describe the same
screens, in the same words.
"""

from __future__ import annotations

import json
import os
import re
from functools import cache
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_README = _REPO_ROOT / 'README.md'
_GUIDE = _REPO_ROOT / 'docs' / 'USER_GUIDE.md'

#: The English catalogs a label quoted in the chapter can come from. The maker
#: module carries the Production screens; the rest are named on its screens
#: (the product's card, the nutrition tab, the label sheet).
_CATALOGS = {
    'maker': _REPO_ROOT / 'frontend/src/modules/maker/i18n/en.json',
    'nutrition': _REPO_ROOT / 'frontend/src/modules/nutrition/i18n/en.json',
    'recipes': _REPO_ROOT / 'frontend/src/modules/recipes/i18n/en.json',
    'items': _REPO_ROOT / 'frontend/src/i18n/locales/en/items.json',
    'labels': _REPO_ROOT / 'frontend/src/i18n/locales/en/labels.json',
}

#: Every screen label the production chapter prints in bold, and where it is
#: defined. A menu path is checked segment by segment (``Production → …``).
_LABELS = {
    'Production': ('maker', 'launcher.title'),
    'Recipes': ('maker', 'navigation.catalog'),
    'Batches': ('maker', 'navigation.production'),
    'Plan': ('maker', 'navigation.plan'),
    'Settings': ('maker', 'navigation.settings'),
    'New recipe': ('maker', 'catalog.newRecipe'),
    'New batch': ('maker', 'productionList.newProduction'),
    'Main': ('maker', 'catalog.default'),
    'Produce': ('maker', 'catalog.produce'),
    'Ingredients': ('maker', 'detail.tabs.composition'),
    'Cost': ('maker', 'detail.tabs.cost'),
    'History': ('maker', 'detail.tabs.history'),
    'Label': ('maker', 'detail.tabs.label'),
    'Add ingredient': ('maker', 'composition.addIngredient'),
    'Missing ingredients': ('maker', 'composition.missing.title'),
    'Link to a product': ('maker', 'composition.missing.link'),
    'More': ('maker', 'composition.moreFields'),
    'More settings': ('maker', 'composition.moreSettings'),
    'Yield loss %': ('maker', 'bom.yieldLabel'),
    'Recipes inside recipes': ('maker', 'bom.treeToggle'),
    'Always make fresh': ('maker', 'tree.makeFresh'),
    'Method': ('maker', 'detail.processSteps'),
    'Another amount than in the recipe': ('maker', 'consumptionRule.label'),
    'Allowed': ('maker', 'consumptionRule.allow'),
    'Allowed after a warning': ('maker', 'consumptionRule.warn'),
    'Refused': ('maker', 'consumptionRule.block'),
    'Set price': ('maker', 'composition.setPrice'),
    'Sale price': ('maker', 'detail.cost.referencePrice'),
    'Labour from the process steps': ('maker', 'detail.cost.labourFromSteps'),
    'Hourly rate for own work': ('maker', 'settings.laborHourlyRate'),
    'Labor': ('maker', 'detail.cost.kind.LABOR'),
    'Preview cost': ('maker', 'create.preview'),
    'Enter how much should come out instead': ('maker', 'start.askOutput'),
    'Weigh out': ('maker', 'start.weighOut'),
    'Not in stock': ('maker', 'start.missingTitle'),
    'Add what you have': ('maker', 'shortage.addStock'),
    'Starting': ('maker', 'start.day'),
    'Start making': ('maker', 'start.start'),
    'Plan it': ('maker', 'start.plan'),
    'Already made': ('maker', 'start.alreadyMade'),
    'Save as made': ('maker', 'start.saveMade'),
    'When': ('maker', 'making.when'),
    'Weight now, if you weigh it': ('maker', 'making.weightNow'),
    'Done': ('maker', 'making.done'),
    'Finish': ('maker', 'making.finish'),
    'Stop': ('maker', 'making.stop'),
    'Part already ready? Add it to stock now — the batch stays open': (
        'maker',
        'progress.partFold',
    ),
    'Stock changes, photos and notes': ('maker', 'progress.recordsFold'),
    'By weight': ('maker', 'fromIngredients.method.weight'),
    'By the limiting ingredient': ('maker', 'fromIngredients.method.limiting'),
    'Use the average': ('maker', 'yields.adopt'),
    'Move': ('maker', 'planning.move.button'),
    'Covered': ('maker', 'coverage.covered'),
    'Partly covered': ('maker', 'coverage.partial'),
    'Short': ('maker', 'coverage.short'),
    'Enough for it?': ('maker', 'planning.coverage.title'),
    'Order what is missing': ('maker', 'planning.order.button'),
    'Finish batch': ('maker', 'detail.complete'),
    'Allow overproduction': ('maker', 'settings.allowOverproduction'),
    'Ingredients used': ('maker', 'used.heading'),
    'Close the batch with these quantities': ('maker', 'used.confirm'),
    'Start batch': ('maker', 'progress.start'),
    'In progress': ('maker', 'productionList.status.in_progress'),
    'Output so far': ('maker', 'progress.portions'),
    'Add a ready part': ('maker', 'progress.addPortion'),
    'Steps': ('maker', 'progress.steps'),
    'Cancel batch': ('maker', 'detail.cancel'),
    'Undo finish': ('maker', 'detail.reverse'),
    'Notes': ('maker', 'detail.notes'),
    'Add a note': ('maker', 'notes.add'),
    'Edit notes': ('maker', 'notes.edit'),
    'Batch of the output (optional)': ('maker', 'create.outputLotLabel'),
    'Expiry date': ('maker', 'batches.bestBeforeLabel'),
    'Keeps for': ('maker', 'batches.bestBeforeShortcuts'),
    'Ingredient batches': ('maker', 'batches.heading'),
    'Scan a batch label': ('maker', 'batches.scanLabel'),
    'Print jar labels': ('maker', 'batches.card.printJarLabels'),
    'Production record': ('maker', 'batches.card.record'),
    'How it was made': ('maker', 'finished.made'),
    'Number': ('maker', 'finished.number'),
    'Add a date': ('maker', 'finished.addBestBefore'),
    'Add a photo': ('maker', 'finished.addPhoto'),
    'Change': ('maker', 'finished.change'),
    'Print labels': ('maker', 'finished.printLabels'),
    'Make again': ('maker', 'goodBatch.makeAgain'),
    'Hold': ('maker', 'batches.card.hold'),
    'Release': ('maker', 'batches.card.release'),
    'Print': ('maker', 'record.print'),
    'Photos and files': ('maker', 'attachments.title'),
    'Add a file': ('maker', 'attachments.upload'),
    'On the label': ('maker', 'labelling.card.title'),
    'Allergens': ('recipes', 'allergens.title'),
    'Name in an ingredient list': ('maker', 'labelling.card.labelName'),
    'Allergens not checked yet': ('maker', 'labelling.card.unchecked'),
    'Confirm the suggestion': ('maker', 'labelling.card.confirmSuggestion'),
    'Contains none': ('maker', 'labelling.card.containsNone'),
    'Choose allergens': ('maker', 'labelling.card.choose'),
    'May contain': ('maker', 'labelling.mayContain'),
    'From the main recipe': ('maker', 'labelling.card.fromRecipe'),
    'Ingredients, heaviest first': ('maker', 'labelling.tab.ingredients'),
    'Contains': ('maker', 'labelling.contains'),
    'Nutrition per 100 g': ('maker', 'labelling.tab.nutrition'),
    'Week': ('maker', 'planning.view.week'),
    'Month': ('maker', 'planning.view.month'),
    'What the planned batches need': ('maker', 'planning.needs.title'),
    'Needed': ('maker', 'planning.needs.needed'),
    'In stock': ('maker', 'planning.needs.inStock'),
    'On order': ('maker', 'planning.needs.onOrder'),
    'Missing': ('maker', 'planning.needs.missing'),
    'Plan batches of what is missing': ('maker', 'planning.intermediates.button'),
    'Food & Health Info': ('nutrition', 'title'),
    'Shelf life': ('items', 'shelfLife.title'),
    'Edit product': ('items', 'editItem'),
    'Ingredients and allergens': ('labels', 'composition.label'),
    'How many does it make at a time?': ('maker', 'newRecipe.piecesLabel'),
    'Processing loss': ('maker', 'processingLoss.label'),
    'Make it the main recipe': ('maker', 'detail.setAsDefault'),
    'Shop price': ('maker', 'detail.cost.shopPrice'),
    'How much came out': ('maker', 'detail.completeConfirm.actualQtyLabel'),
    'Output batch': ('maker', 'closing.batch'),
    'Declared on this product': ('maker', 'labelling.card.ownAllergens'),
}

#: Bold spans that are headings of the guide's own prose, not labels a screen
#: shows. They name a subject; they do not send the reader to a control.
_PROSE_EMPHASIS = frozenset(
    {
        'result by month',
        'Price of an ingredient with no stock and no quote',
        'The period',
        'Moving a batch',
        'One draft purchase order per supplier and currency',
        'An ingredient with no supplier',
        'An ingredient you make yourself',
        'The bulk product.',
        'A packing recipe per size.',
    }
)

#: Words the module retired in 0.14. The screens say recipe and batch; the
#: documents that describe them say the same.
_RETIRED = re.compile(
    r'\bBOMs?\b|\bproduction runs?\b|\bbills? of materials?\b|\bcost rollups?\b',
    re.IGNORECASE,
)

_BOLD = re.compile(r'\*\*(.+?)\*\*', re.S)
_IMAGE = re.compile(r'!\[([^\]]*)\]\(([^)]+)\)')


@cache
def _catalog(name: str) -> dict:
    return json.loads(_CATALOGS[name].read_text(encoding='utf-8'))


def _value(catalog: str, key: str) -> str:
    node: object = _catalog(catalog)
    for part in key.split('.'):
        assert isinstance(node, dict) and part in node, f'{catalog} has no key {key}'
        node = node[part]
    assert isinstance(node, str), f'{catalog}:{key} is not a string'
    return node


def _section(markdown: str, start: str, end: str) -> str:
    beginning = markdown.index(start)
    return markdown[beginning : markdown.index(end, beginning)]


def _bold_spans(markdown: str) -> list[str]:
    return [
        re.sub(r'\s+', ' ', match.group(1).replace('*', '')).strip()
        for match in _BOLD.finditer(markdown)
    ]


def _line(text: str, position: int) -> int:
    return text.count('\n', 0, position) + 1


def _without_link_targets(markdown: str) -> str:
    """The prose, with image and link targets blanked.

    A screenshot's file name is not a word a reader reads; the alt text is.
    """
    return re.sub(r'\]\([^)]+\)', ']()', markdown)


def test_every_bold_label_in_the_production_chapter_is_a_screen_label() -> None:
    guide = _GUIDE.read_text(encoding='utf-8')
    chapter = _section(guide, '## 12. Production', '## 13. Partners and approvals')

    unknown: list[str] = []
    mismatched: list[str] = []
    for span in _bold_spans(chapter):
        if span in _PROSE_EMPHASIS:
            continue
        for part in (piece.strip() for piece in span.split('→')):
            if not part or part in _PROSE_EMPHASIS:
                continue
            label = part.rstrip('.')
            if label not in _LABELS:
                unknown.append(span)
                continue
            catalog, key = _LABELS[label]
            value = _value(catalog, key)
            if value.rstrip('.') != label.rstrip('.'):
                mismatched.append(f'{span!r}: {catalog}:{key} says {value!r}')

    assert not unknown, (
        'these bold spans in chapter 12 are not screen labels; add each to '
        f'_LABELS with its catalog and key, or to _PROSE_EMPHASIS: {unknown}'
    )
    assert not mismatched, (
        f'these bold labels in chapter 12 differ from the catalogs: {mismatched}'
    )


def test_the_production_documents_name_recipes_and_batches() -> None:
    sources = {
        'README.md': _README.read_text(encoding='utf-8'),
        'docs/USER_GUIDE.md': _GUIDE.read_text(encoding='utf-8'),
    }
    found = [
        f'{name}:{_line(text, match.start())}: {match.group(0)!r}'
        for name, text in sources.items()
        for match in _RETIRED.finditer(_without_link_targets(text))
    ]
    assert not found, (
        'the Production module says recipe and batch; these words are retired '
        f'in its documents: {found}'
    )


def test_the_product_list_offers_a_recipe_chip() -> None:
    guide = _GUIDE.read_text(encoding='utf-8')
    chapter = _section(guide, '## 3. Products', '## 4. Scanning')
    assert '**Recipe** when Production is on' in chapter
    assert _value('maker', 'bomEntry.columnHeader') == 'Recipe'


def test_the_readme_production_caption_matches_its_screenshot() -> None:
    lines = _README.read_text(encoding='utf-8').splitlines()
    for index, line in enumerate(lines):
        if '](docs/images/production-' not in line:
            continue
        caption = next(part for part in lines[index + 1 :] if part.strip())
        assert not _RETIRED.search(caption), (
            f'the caption of the production screenshot uses a retired word: {caption!r}'
        )
        assert re.search(
            r'\bbatch(?:es)?\b|\brecipe(?:s)?\b', caption, re.IGNORECASE
        ), f'the caption names neither a batch nor a recipe: {caption!r}'


def test_the_production_screenshots_speak_of_batches_and_recipes() -> None:
    sources = {
        'README.md': _README.read_text(encoding='utf-8'),
        'docs/USER_GUIDE.md': _GUIDE.read_text(encoding='utf-8'),
    }
    wrong: list[str] = []
    for name, text in sources.items():
        for match in _IMAGE.finditer(text):
            alt, target = match.group(1), match.group(2)
            if 'production-' not in target.rsplit('/', 1)[-1]:
                continue
            line = _line(text, match.start())
            retired = _RETIRED.search(alt)
            if retired:
                wrong.append(f'{name}:{line}: alt says {retired.group(0)!r}')
            if not re.search(r'\bbatch(?:es)?\b|\brecipe(?:s)?\b', alt, re.IGNORECASE):
                wrong.append(
                    f'{name}:{line}: alt names neither a batch nor a recipe: {alt!r}'
                )
    assert not wrong, (
        'a screenshot of the Production module describes itself in the words '
        f'its screens use: {wrong}'
    )
