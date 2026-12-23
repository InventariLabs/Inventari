import json
from collections.abc import Callable, Iterable, Iterator, Sequence
from datetime import datetime
from decimal import Decimal
from typing import Any, NamedTuple
from uuid import UUID
from zoneinfo import ZoneInfo

import pandas as pd
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, func, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, aliased, joinedload

from app.core import db_facade
from app.core.async_utils import run_sync_in_thread
from app.core.contracts import UserContextDTO
from app.core.location_path import join_location_path
from app.core.open_package import OPENED_KEY, USE_BY_KEY
from app.core.xlsx_export import rows_to_xlsx_response, write_rows_xlsx
from app.i18n._types import Language
from app.i18n.service import (
    get_current_lang,
    get_unit_label,
    set_current_lang,
    stated_quantity,
)
from app.i18n.workbook import category_label, workbook_words
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import PIECE_CATEGORY, Uom, UomCategory
from app.services.analytics._common import zone_named
from app.services.items._consumed_place import EMPTIED_FROM
from app.services.items.weight import (
    CONTINUOUS_UOM_CATEGORIES,
    PartialPackage,
    partial_package,
)

#: What a tracked field names on the product, where the two vocabularies do
#: not say a field in the same words. A location's tracked-field toggles call
#: the product's description "Notes" and its purchase price "Price" — the keys
#: they store in ``context_schema`` — while the sheet names its columns after
#: the product's own fields. Product code and Shelf / position already carry
#: the product's key. Both spellings are taken for the same field; matching
#: the tracked keys straight against the columns dropped the Description
#: column from every sheet of an organization whose locations track Notes.
_TRACKED_FIELD_ALIASES = {'notes': 'description', 'price': 'purchase_price'}


def _org_currency_and_zone(
    db: Session, organization_id: UUID | None
) -> tuple[str, ZoneInfo]:
    org = db.scalars(
        select(Organization).where(Organization.id == organization_id)
    ).first()
    if not org:
        return 'USD', ZoneInfo('UTC')
    return org.currency or 'USD', zone_named(org.timezone, org.id)


#: How many records one read of the export fetches.
_PAGE_SIZE = 2_000

#: Postgres plans a query read through a cursor for the first tenth of its
#: rows unless told otherwise, and under a filter that sums stock per product
#: ("running low") that plan takes several times as long to read them all.
#: Local to the transaction.
_PLAN_FOR_EVERY_ROW = select(func.set_config('cursor_tuple_fraction', '1', True))


def _matching(
    query: Any,
    organization_id: UUID | None,
    user_storage_ids: list[UUID] | None,
    filters: dict[str, Any],
) -> Any:
    """*query* narrowed to the records the list shows for the same filters."""
    from app.services.items._query_get import _apply_item_filters

    return _apply_item_filters(
        query,
        organization_id=organization_id,
        user_storage_ids=user_storage_ids,
        **filters,
    )


async def count_rows_async(
    db: AsyncSession,
    organization_id: UUID | None,
    user_storage_ids: list[UUID] | None,
    filters: dict[str, Any],
) -> int:
    """How many records the sheet for these filters holds, one row each."""
    query = _matching(
        select(func.count(Item.id))
        .select_from(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id),
        organization_id,
        user_storage_ids,
        filters,
    )
    return await db.scalar(query) or 0


def _nothing() -> None:
    """The default listener of a read that nobody follows."""


def _iter_items(
    db: Session,
    organization_id: UUID | None,
    user_storage_ids: list[UUID] | None,
    filters: dict[str, Any],
    on_record: Callable[[], None] = _nothing,
) -> Iterator[Item]:
    """The rows the list would show for the same filters, all pages at once.

    Same builder as ``GET /items`` — the sheet a reader downloads from under
    "Showing 1–50 of 102" holds those 102 rows, not the whole organization.
    The records are read a page at a time, keyed on the id, and handed on
    one by one: the export does not hold every record with its category,
    template, shelf and unit in one list, which at 100 000 products would grow
    the worker until the container killed it.
    """
    query = _matching(
        select(Item)
        .join(StorageLocation)
        .options(
            joinedload(Item.category),
            joinedload(Item.template).joinedload(ProductTemplate.weight_uom),
            joinedload(Item.template).joinedload(ProductTemplate.volume_uom),
            joinedload(Item.uom).joinedload(Uom.category),
            joinedload(Item.storage_location).joinedload(StorageLocation.storage_type),
        ),
        organization_id,
        user_storage_ids,
        filters,
    )
    last_id: UUID | None = None
    while True:
        page_query = query.order_by(Item.id).limit(_PAGE_SIZE)
        if last_id is not None:
            page_query = page_query.where(Item.id > last_id)
        page = db.scalars(page_query).unique().all()
        for item in page:
            on_record()
            yield item
        if len(page) < _PAGE_SIZE:
            return
        last_id = page[-1].id


def _active_field_keys(
    db: Session, organization_id: UUID | None, categories: Iterable[Category]
) -> tuple[set[str], bool, dict[str, str]]:
    """Which tracking fields this export shows, and the header for each.

       Keys come from the organisation's storage schemas and from the categories
    of the exported items (: equipment locations carry empty schemas, so
       location-only gating hid Price/description/weight from every equipment
       export).

       One label per field key for the WHOLE sheet: a header taken from the row's
       own category split the same field across two columns ("Status" for
       categorised assets, "Equipment Status" for the rest), which broke
       re-importing the sheet (audit 2026-08-16). Categories are visited in a
       stable order so the chosen label does not depend on row order.
    """
    # Only the two JSONB schema columns are needed — avoid loading
    # full StorageLocation rows (including nested relations).
    schema_rows = db.execute(
        select(
            StorageLocation.context_schema,
            StorageLocation.field_definitions,
        ).where(StorageLocation.organization_id == organization_id)
    ).all()

    active_keys: set[str] = set()
    # The same rule the form reads a schema by: an empty context_schema is
    # "no restriction", not "no fields". A location without one allows every
    # field, so a key any exported item carries travels — a home with expiry
    # dates on the list get a sheet with the column, so the round trip through
    # that sheet keeps them.
    unrestricted = False
    for context_schema, field_definitions in schema_rows:
        if context_schema:
            active_keys.update(
                _TRACKED_FIELD_ALIASES.get(key, key) for key in context_schema
            )
        else:
            unrestricted = True
        if field_definitions:
            for f in field_definitions:
                if isinstance(f, dict) and f.get('key'):
                    active_keys.add(f['key'])

    field_labels: dict[str, str] = {}
    for category in sorted(categories, key=lambda c: c.name):
        if category.field_definitions:
            for f in category.field_definitions:
                if isinstance(f, dict) and f.get('key'):
                    active_keys.add(f['key'])
                    if f.get('label'):
                        field_labels.setdefault(f['key'], f['label'])

    return active_keys, unrestricted, field_labels


def _location_paths(db: Session, organization_id: UUID | None) -> dict[UUID, str]:
    """Every location of the organization by its full path, root first.

    The arrow is the one the import reads a path by, so a sheet's Location
    column names one place unambiguously — two locations called "Server Room"
    are told apart by what they sit in — and still reads back.
    """
    rows = db.execute(
        select(
            StorageLocation.id, StorageLocation.name, StorageLocation.parent_id
        ).where(StorageLocation.organization_id == organization_id)
    ).all()
    by_id = {row.id: row for row in rows}
    paths: dict[UUID, str] = {}
    for location_id in by_id:
        names: list[str] = []
        seen: set[UUID] = set()
        current: UUID | None = location_id
        while current is not None and current in by_id and current not in seen:
            seen.add(current)
            names.append(by_id[current].name)
            current = by_id[current].parent_id
        paths[location_id] = join_location_path(reversed(names))
    return paths


def _code_of(item: Item) -> str | None:
    """The code the list shows: the record's own, else the product card's."""
    return item.barcode or (item.template.barcode if item.template else None)


def _cell_value(item: Item, key: str) -> object:
    """Read one tracking field off the item, wherever it actually lives."""
    if key == 'sku':
        return item.template.sku if item.template else None
    if key == 'freeze_date':
        return (item.meta_data or {}).get('food', {}).get('freeze_date')
    if key == 'weight':
        # Computed from the template's unit weight; the item carries none
        # of its own (ADR-015).
        return item.total_weight
    return getattr(item, key, None)


def _format_cell(value: object) -> object:
    if value is None:
        return None
    if hasattr(value, 'isoformat'):
        return value.isoformat()
    return float(value) if isinstance(value, (int, float, Decimal)) else value


#: The columns the mark of an opened package is written in: the field of the
#: mark, and the workbook's word for its column.
_OPENED_COLUMNS = {'at': 'opened', USE_BY_KEY: 'useByAfterOpening'}


def _meta_entries(
    meta_data: dict[str, Any] | None,
) -> Iterator[tuple[str, str, object]]:
    """The columns ``meta_data`` spreads into: ``(kind, key, value)`` each."""
    for k, v in (meta_data or {}).items():
        if k == OPENED_KEY and isinstance(v, dict) and v.keys() & _OPENED_COLUMNS:
            for field in _OPENED_COLUMNS:
                if v.get(field):
                    yield 'opened', field, v[field]
        elif k == 'nutrition' and isinstance(v, dict):
            for nutry_k, nutry_v in v.items():
                yield 'nutrition', nutry_k, nutry_v
        elif k == 'equipment' and isinstance(v, dict):
            for eq_k, eq_v in v.items():
                yield 'equipment', eq_k, eq_v
        # The shelf a used-up record left is an internal id the application
        # keeps to bring it back, not something a reader wrote.
        elif k not in ['off_enriched', 'nutrition_source', 'food', EMPTIED_FROM]:
            yield 'custom', k, v


def _meta_header(
    kind: str, key: str, field_labels: dict[str, str], headers: dict[str, str]
) -> str:
    """The header of a ``meta_data`` column.

    Equipment meta columns use the declared field labels (the same source
    the import analyzer suggests) instead of raw database keys, so a sheet
    can be re-imported without mapping.
    """
    if kind == 'opened':
        return headers[_OPENED_COLUMNS[key]]
    if kind == 'nutrition':
        return f'Nutri: {key}'
    if kind == 'equipment':
        return field_labels.get(key) or key.replace('_', ' ').title()
    return f'{headers["custom"]}: {field_labels.get(key) or key}'


def _meta_cell(value: object) -> object:
    """What a ``meta_data`` column holds: a cell takes one value, so a mapping
    or a list (an import stamp) is written as its JSON text."""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return value


def _opening_day(value: object, zone: ZoneInfo) -> object:
    """The day a package was opened, on the organization's clock.

    The mark holds a moment, or a bare day where it was imported as one; a
    value that is neither is written as it stands.
    """
    if not isinstance(value, str) or 'T' not in value:
        return _meta_cell(value)
    try:
        return datetime.fromisoformat(value).astimezone(zone).date().isoformat()
    except ValueError:
        return value


#: What the list and the product page show about a product, so the sheet
#: carries it whenever any exported row has a value — whatever the locations
#: track. A location that tracks no notes still has products with a
#: description on screen, and a copy of the catalogue that loses it is not one.
_ALWAYS_WHEN_CARRIED = frozenset({'sku', 'min_quantity', 'description'})

#: The columns every sheet has, first, as keys of the workbook's words.
_SYSTEM_COLS = (
    'name',
    'quantity',
    'unit',
    'location',
    'category',
    'barcode',
    'serialNumber',
    'labelCode',
    'recordId',
)

#: The columns the import wizard maps back onto a product. Everything else in
#: the sheet is written for the reader and does not come back — the second
#: sheet of the workbook says which is which.
_READ_BACK_ON_IMPORT = (
    'name',
    'quantity',
    'unit',
    'location',
    'category',
    'barcode',
    'serialNumber',
    'brand',
    'expiryDate',
    'freezeDate',
    'sku',
    'stockAlert',
    'description',
    'purchasePrice',
)

#: The columns whose note says more than that: the verdict on import and the
#: note. The two codes are read only when the reader asks for it, in the
#: import wizard's update mode, where they say which record a row is about.
_OWN_NOTES = {
    'labelCode': ('readInUpdate', 'labelCodeNote'),
    'recordId': ('readInUpdate', 'recordIdNote'),
    'currency': ('notRead', 'currencyNote'),
    'packageSize': ('notRead', 'packageSizeNote'),
}


def _read_me(
    columns: list[str], headers: dict[str, str], words: dict[str, str]
) -> pd.DataFrame:
    """Which columns of the sheet come back on import, and which do not."""
    keys = {header: key for key, header in headers.items()}
    rows = []
    for column in columns:
        key = keys.get(column)
        if key in _OWN_NOTES:
            verdict, note = (words[word] for word in _OWN_NOTES[key])
        elif key in _READ_BACK_ON_IMPORT:
            verdict = words['read']
            note = words['goesInto'].format(column=column)
        else:
            verdict, note = words['notRead'], words['ignoredNote']
        rows.append([column, verdict, note])
    rows.append(['', '', words['overwriteNote']])
    return pd.DataFrame(
        rows, columns=[words['column'], words['onImport'], words['note']]
    )


class _Scan(NamedTuple):
    """What the exported records say about the sheet's shape.

    The columns of the sheet depend on every record — a column exists when any
    record carries a value for it — so the shape is known before the first row
    is written.
    """

    categories: Sequence[Category]
    has_purchase_price: bool
    include_currency: bool
    #: Per tracking field: whether any record carries a value for it.
    carries_value: dict[str, bool]
    #: The ``meta_data`` columns, ``(kind, key)``, as the records introduce them.
    meta_specs: dict[tuple[str, str], None]


def _scan_records(
    db: Session,
    organization_id: UUID | None,
    user_storage_ids: list[UUID] | None,
    filters: dict[str, Any],
) -> _Scan:
    """Ask the database for the shape of the sheet, without loading the records.

    Loading each record with its category, product card, shelf and unit is
    most of the time an export takes, so it is done once, for the rows. Here a
    record is its category, its ``meta_data`` (for the keys) and one answer
    per flag; each flag asks in SQL what :func:`_cell_value` answers for one
    record, and has to agree with it. All of it comes from one statement,
    because a filter can cost seconds to evaluate.
    """
    # Aliases: a filter's own subquery over these tables must not correlate
    # with the joins made here.
    product = aliased(ProductTemplate)
    unit = aliased(Uom)
    unit_category = aliased(UomCategory)
    # A price stored as NaN reads as no price (``FiniteNumeric``).
    priced = func.nullif(Item.purchase_price, literal_column("'NaN'::numeric")).is_not(
        None
    )
    carried_by = {
        'sku': product.sku.is_not(None),
        'min_quantity': product.min_quantity != 0,
        'expiry_date': Item.expiry_date.is_not(None),
        'freeze_date': Item.meta_data['food']['freeze_date'].astext.is_not(None),
        'brand': Item.brand.is_not(None),
        'weight': or_(
            unit_category.name.in_(CONTINUOUS_UOM_CATEGORIES),
            product.weight_value != 0,
        ),
        'description': Item.description.is_not(None),
        'shelf_location': Item.shelf_location.is_not(None),
        # ``partial_package``, asked in SQL.
        'package_size': and_(
            unit_category.name == PIECE_CATEGORY,
            Item.quantity > 0,
            Item.quantity != func.floor(Item.quantity),
            or_(
                and_(product.weight_value > 0, product.weight_uom_id.is_not(None)),
                and_(product.volume_value > 0, product.volume_uom_id.is_not(None)),
            ),
        ),
    }
    query = _matching(
        select(
            Item.category_id,
            Item.meta_data,
            priced,
            Item.currency.is_not(None),
            *carried_by.values(),
        )
        .select_from(Item)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id),
        organization_id,
        user_storage_ids,
        filters,
    )
    db.execute(_PLAN_FOR_EVERY_ROW)
    records = db.execute(
        query.outerjoin(product, Item.template_id == product.id)
        .outerjoin(unit, Item.uom_id == unit.id)
        .outerjoin(unit_category, unit.category_id == unit_category.id)
        .order_by(Item.id)
        .execution_options(yield_per=_PAGE_SIZE)
    )

    category_ids: set[UUID | None] = set()
    # The price, the currency and each of ``carried_by``: has any record it?
    found = [False] * (2 + len(carried_by))
    meta_specs: dict[tuple[str, str], None] = {}
    for category_id, meta_data, *answers in records:
        category_ids.add(category_id)
        # A comparison with an empty field answers NULL.
        found = [
            seen or bool(answer) for seen, answer in zip(found, answers, strict=True)
        ]
        for kind, key, _ in _meta_entries(meta_data):
            meta_specs.setdefault((kind, key))
    has_price, has_currency, *carried = found

    categories = db.scalars(
        select(Category).where(Category.id.in_(category_ids)).order_by(Category.id)
    ).all()

    return _Scan(
        categories=categories,
        has_purchase_price=has_price,
        include_currency=has_price or has_currency,
        carries_value=dict(zip(carried_by, carried, strict=True)),
        meta_specs=meta_specs,
    )


def _columns(
    headers: dict[str, str],
    scan: _Scan,
    exported_keys: dict[str, str],
    enrichment: dict[UUID, dict[str, object]] | None,
    field_labels: dict[str, str],
) -> list[str]:
    """The columns, in the order a row's dict would first have named them: the
    system ones first, then the rest as the rows introduce them."""
    columns = [headers[key] for key in _SYSTEM_COLS]
    if scan.carries_value['package_size']:
        columns.insert(columns.index(headers['unit']) + 1, headers['packageSize'])
    for column in (
        headers['brand'],
        *(
            name
            for key, label in exported_keys.items()
            # The weight column holds litres for a drink, so its unit
            # stands beside it.
            for name in (
                (label, headers['weightUnit']) if key == 'weight' else (label,)
            )
        ),
        *([headers['currency']] if scan.include_currency else []),
        *dict.fromkeys(c for cells in (enrichment or {}).values() for c in cells),
        *(
            _meta_header(kind, key, field_labels, headers)
            for kind, key in scan.meta_specs
        ),
    ):
        if column not in columns:
            columns.append(column)
    return columns


def _package_cells(
    item: Item, pack: PartialPackage, headers: dict[str, str], lang: Language
) -> dict[str, object]:
    """What a partly used package adds to its row: what a full one holds, and
    the price of the unit its quantity is written in."""
    unit = get_unit_label(pack.measure.symbol, lang)
    cells: dict[str, object] = {
        headers['packageSize']: f'{stated_quantity(pack.size, lang)} {unit}'
    }
    if item.purchase_price is not None:
        cells[headers['purchasePrice']] = float(
            pack.price_per_measure(item.purchase_price)
        )
    return cells


class _Sheet(NamedTuple):
    """The columns, the rows and the notes of one export, ready to be written."""

    columns: list[str]
    rows: Iterator[list[object]]
    readme: pd.DataFrame
    #: The names of the data sheet and of the notes beside it.
    name: str
    readme_name: str


def _stock_cells(
    item: Item, pack: PartialPackage | None, lang: Language
) -> tuple[float, str | None]:
    """The record's quantity and unit as the screen shows them."""
    if pack is not None:
        return float(pack.amount), get_unit_label(pack.measure.symbol, lang)
    quantity = float(item.quantity) if item.quantity else 0
    return quantity, get_unit_label(item.uom.symbol, lang) if item.uom else None


def _sheet(
    db: Session,
    current_user: UserContextDTO,
    filters: dict[str, Any] | None = None,
    enrichment: dict[UUID, dict[str, object]] | None = None,
    user_storage_ids: list[UUID] | None = None,
    on_record: Callable[[], None] = _nothing,
) -> _Sheet:
    """The sheet of the items, dynamically including active tracking fields.

    ``filters`` are the list's own (``_apply_item_filters`` keywords), so the
    sheet covers exactly the rows the list shows. ``enrichment`` carries rows
    contributed by feature modules through :mod:`app.core.export_enrichers`
    (e.g. equipment's "Assigned To") — Core renders them without knowing the
    module. ``on_record`` hears every record as its row is read.

    The rows are read when they are written, on *db*, so the sheet is written
    before the session closes.
    """
    org_currency, zone = _org_currency_and_zone(db, current_user.organization_id)
    filters = filters or {}
    lang = get_current_lang()
    words = workbook_words(lang)
    headers = dict(words['columns'])
    # The same name the form and the import mapper use: it is a rate, not the
    # invoice total for the quantity in the row beside it.
    headers['purchasePrice'] = f'{headers["purchasePrice"]} ({org_currency})'

    key_map = {
        'sku': 'sku',
        'min_quantity': 'stockAlert',
        'expiry_date': 'expiryDate',
        'freeze_date': 'freezeDate',
        'brand': 'brand',
        'weight': 'weight',
        'purchase_price': 'purchasePrice',
        'description': 'description',
        'shelf_location': 'shelfLocation',
    }

    scan = _scan_records(db, current_user.organization_id, user_storage_ids, filters)
    active_keys, unrestricted, field_labels = _active_field_keys(
        db, current_user.organization_id, scan.categories
    )

    def _exported(key: str) -> bool:
        if key == 'purchase_price':
            return scan.has_purchase_price
        if key in active_keys:
            return True
        return scan.carries_value[key] and (unrestricted or key in _ALWAYS_WHEN_CARRIED)

    exported_keys = {
        key: headers[word] for key, word in key_map.items() if _exported(key)
    }
    location_paths = _location_paths(db, current_user.organization_id)

    columns = _columns(headers, scan, exported_keys, enrichment, field_labels)

    def _rows() -> Iterator[list[object]]:
        for item in _iter_items(
            db, current_user.organization_id, user_storage_ids, filters, on_record
        ):
            pack = partial_package(
                item.quantity,
                item.uom.category.name if item.uom else None,
                item.template,
            )
            quantity, unit = _stock_cells(item, pack, lang)
            category = item.category
            row: dict[str, Any] = {
                headers['name']: item.name,
                headers['brand']: item.brand,
                headers['quantity']: quantity,
                headers['unit']: unit,
                headers['location']: location_paths.get(item.storage_location_id)
                or (item.storage_location.name if item.storage_location else 'Unknown'),
                headers['category']: category_label(category.code, category.name, lang)
                if category
                else None,
                headers['barcode']: _code_of(item),
                headers['serialNumber']: item.serial_number,
                headers['labelCode']: item.label_code,
                headers['recordId']: str(item.id),
            }

            for key, label in exported_keys.items():
                row[label] = _format_cell(_cell_value(item, key))
            if 'weight' in exported_keys:
                row[headers['weightUnit']] = (
                    get_unit_label(item.total_weight_unit, lang)
                    if item.total_weight_unit
                    else None
                )

            if pack is not None:
                row.update(_package_cells(item, pack, headers, lang))

            if scan.include_currency:
                row[headers['currency']] = item.currency or org_currency

            if enrichment:
                for column, value in (enrichment.get(item.id) or {}).items():
                    row[column] = value

            for kind, key, value in _meta_entries(item.meta_data):
                header = _meta_header(kind, key, field_labels, headers)
                row[header] = (
                    _opening_day(value, zone)
                    if (kind, key) == ('opened', 'at')
                    else _meta_cell(value)
                )
            yield [row.get(column) for column in columns]

    return _Sheet(
        columns,
        _rows(),
        _read_me(columns, headers, words['readMe']),
        words['sheets']['data'],
        words['sheets']['readMe'],
    )


#: The start of the name of a downloaded export; the date follows.
FILENAME_STEM = 'inventari_export'


def export_items_to_xlsx(
    db: Session,
    current_user: UserContextDTO,
    filters: dict[str, Any] | None = None,
    enrichment: dict[UUID, dict[str, object]] | None = None,
    user_storage_ids: list[UUID] | None = None,
) -> StreamingResponse:
    """The sheet of the items (:func:`_sheet`) as a downloadable workbook.

    The workbook is written row by row to a temporary file and streamed back
    from it, so the memory it takes does not depend on how many records the
    sheet holds; a sheet that fills (a million rows) continues on the next
    one (:func:`app.core.xlsx_export.rows_to_xlsx_response`).
    """
    sheet = _sheet(db, current_user, filters, enrichment, user_storage_ids)
    return rows_to_xlsx_response(
        sheet.columns,
        sheet.rows,
        sheet_name=sheet.name,
        filename_stem=FILENAME_STEM,
        readme=sheet.readme,
        readme_sheet=sheet.readme_name,
    )


def _in_own_session[T](work: Callable[[Session], T]) -> T:
    """*work* on a database session of its own, closed when it returns."""
    with db_facade.SessionLocal() as db:
        return work(db)


async def export_items_async(
    current_user: UserContextDTO,
    filters: dict[str, Any],
    enrichment: dict[UUID, dict[str, object]],
    user_storage_ids: list[UUID] | None,
) -> StreamingResponse:
    """:func:`export_items_to_xlsx`, written on a thread on a session of its own.

    Writing a sheet is Python from the first row to the last, a millisecond
    a record; on the event loop it held every other request of the worker
    for as long. On a thread the loop goes on answering them.
    """
    return await run_sync_in_thread(
        lambda: _in_own_session(
            lambda db: export_items_to_xlsx(
                db, current_user, filters, enrichment, user_storage_ids
            )
        )
    )


def write_workbook_file(
    current_user: UserContextDTO,
    filters: dict[str, Any],
    enrichment: dict[UUID, dict[str, object]],
    user_storage_ids: list[UUID] | None,
    database_url: str,
    path: str,
    steps: Any,
    *,
    lang: Language = 'en',
) -> None:
    """Write the workbook of an export job to *path*: the body of a process of its own.

    Not a thread of the worker: writing the sheet is Python from the first
    record to the last, and on a thread it still took the interpreter from
    the event loop for most of that time, so the worker's other requests
    answered several times slower until the sheet was done. A process runs
    on its own interpreter, which has no request to read *lang*, the language
    of the sheet's words, from. It loads the models the way a command does
    (every module's tables, so the mappers resolve), reads on an engine of
    its own at *database_url*, and adds one to *steps* (a shared integer)
    for every record it reads for a row.
    """
    import shutil

    from sqlalchemy import create_engine
    from sqlalchemy.pool import NullPool

    from app.core.module_registry import module_registry

    set_current_lang(lang)
    module_registry.discover_modules()
    engine = create_engine(database_url, poolclass=NullPool)

    def _step() -> None:
        steps.value += 1

    try:
        with Session(engine) as db:
            sheet = _sheet(
                db, current_user, filters, enrichment, user_storage_ids, _step
            )
            with (
                write_rows_xlsx(
                    sheet.columns,
                    sheet.rows,
                    sheet_name=sheet.name,
                    readme=sheet.readme,
                    readme_sheet=sheet.readme_name,
                ) as written,
                open(path, 'wb') as out,
            ):
                shutil.copyfileobj(written, out)
    finally:
        engine.dispose()
