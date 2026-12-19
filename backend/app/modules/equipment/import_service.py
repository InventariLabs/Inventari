"""CSV/XLSX import for equipment assets — panda-based parsing + core_api writes."""

import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING, Any, NamedTuple
from uuid import UUID

import pandas as pd
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemCreateDTO, ItemUpdateDTO, UserContextDTO
from app.core.datetimes import DATE_FORMAT
from app.core.exceptions import (
    AppException,
    EntityNotFoundError,
    ServiceRejectionError,
    is_reader_facing_value_error,
    refusal_row,
)
from app.core.file_import import (
    analyze_import_file,
    resolve_category_async,
    resolve_storage_location_async,
)
from app.core.import_sheet import (
    SheetColumns,
    explained_row,
    read_rows,
    row_text,
)
from app.core.interceptors import InterceptorError
from app.core.logging import get_logger
from app.core.module_sdk import PRICE_MAX, refused_rows_file

from ._import_dedup_service import find_item_by_serial_async
from ._serial import serial_of, without_serial
from ._types import ImportAnalysis, ImportOutcome
from .status_machine import validate_transition

if TYPE_CHECKING:
    from app.models.item import Item

logger = get_logger(__name__)

# Header aliases across the module's maintained languages plus
# common English variants. Matching is case-, diacritics- and space-insensitive.
# The frontend catalogs' import.fields labels are the headers the downloaded
# template writes; a test reads each catalog back through this list.
_FIELD_ALIASES: dict[str, list[str]] = {
    'name': [
        'name',
        'asset name',
        'nazwa',
        'nazwa zasobu',
        'bezeichnung',
        'nom',
        'nombre',
        'nome',
        'nome do equipamento',
        'название',
    ],
    'serial_number': [
        'serial number',
        'serial',
        'sn',
        'numer seryjny',
        'nr seryjny',
        'seriennummer',
        'numéro de série',
        'numero de serie',
        'n.º de serie',
        'número de série',
        'n.º de série',
        'серийный номер',
    ],
    'asset_tag': [
        'asset tag',
        'tag',
        # Shelf heads the column with this.
        'asset id',
        'inventory number',
        'numer inwentarzowy',
        'inventarnummer',
        'étiquette',
        "numéro d'inventaire",
        'etiqueta',
        'número de inventario',
        'etiqueta do equipamento',
        'инвентарная метка',
    ],
    # Brand and manufacturer name the same thing about an asset, and the
    # detail screen shows one field. A file may head that column either way.
    'brand': [
        'brand',
        'marka',
        'marke',
        'marque',
        'marca',
        'manufacturer',
        'producent',
        'hersteller',
        'fabricant',
        'fabricante',
        'производитель',
    ],
    'model': ['model', 'modell', 'modèle', 'modelo', 'модель'],
    'location': [
        'storage location',
        'location',
        'lokalizacja',
        'miejsce',
        'standort',
        'lagerort',
        'emplacement',
        'ubicación',
        'ubicacion',
        'local',
        'место хранения',
    ],
    'category': [
        'category',
        'kategoria',
        'kategorie',
        'catégorie',
        'categoría',
        'categoria',
        'категория',
    ],
    'purchase_price': [
        'purchase price',
        'price',
        'cena zakupu',
        'kaufpreis',
        "prix d'achat",
        'precio de compra',
        'preço de compra',
        # Snipe-IT and Shelf head the column with these.
        'cost',
        'purchase cost',
        'value',
        'цена покупки',
    ],
    'purchase_date': [
        'purchase date',
        'data zakupu',
        'kaufdatum',
        "date d'achat",
        'fecha de compra',
        'data de compra',
        'purchased',
        'дата покупки',
    ],
    'warranty_until': [
        'warranty until',
        'warranty expires',
        'warranty ends',
        'warranty',
        'warranty months',
        'gwarancja do',
        'garantie bis',
        "garantie jusqu'à",
        "garantie jusqu'au",
        'garantía hasta',
        'garantia até',
        'гарантия до',
    ],
    # Shelf calls an asset's notes its description.
    'notes': [
        'notes',
        'notatki',
        # "Uwagi" is the Polish template's header; "Notatki" stays for sheets
        # downloaded before the wording changed.
        'uwagi',
        'notizen',
        'remarques',
        'notas',
        'observações',
        'description',
        'примечания',
    ],
    'equipment_status': [
        'status',
        'equipment status',
        'statut',
        'état de l’équipement',
        'estado',
        'estado del equipo',
        'estado do equipamento',
        'gerätestatus',
        'статус',
    ],
}


#: Cyrillic letters whose mark makes another letter, not another spelling of
#: one: "мой" and "мои" are two words. "ё", commonly typed "е", is not one.
_MARKED_LETTERS = frozenset('йїў')


def _normalize_header(value: str) -> str:
    """The key a header or a status cell is matched by: its letters and digits,
    of any script, without case, diacritics, spaces or punctuation."""
    folded = unicodedata.normalize('NFKC', value).casefold()
    return ''.join(
        part
        for char in folded
        for part in (
            char if char in _MARKED_LETTERS else unicodedata.normalize('NFKD', char)
        )
        if part.isalnum()
    )


_FIELD_ALIAS_INDEX: dict[str, str] = {
    _normalize_header(alias): field
    for field, aliases in _FIELD_ALIASES.items()
    for alias in aliases
}

#: Headers the suggestion takes only when no other header names the same
#: field. Snipe-IT writes "Warranty" (months) beside "Warranty Expires" (the
#: date); "Asset ID" and "Description" stand in where a sheet has no asset tag
#: or notes column of its own.
_SECOND_CHOICE_HEADERS = frozenset(
    _normalize_header(header)
    for header in ('warranty', 'warranty months', 'asset id', 'description')
)

#: A warranty cell that counts months: "24", "24 months". Three digits at most,
#: so no date or year-first stamp reads as a duration.
_WARRANTY_MONTHS = re.compile(r'(\d{1,3})(?:\s*months?)?', re.IGNORECASE)


# A status cell as a person writes it: the stored code, or the label the
# list, the detail page and the add form print, in any language the app
# ships (frontend ``equipment`` catalogs, ``status.*``). An exported,
# edited and re-imported sheet carries the label, and every row of it was
# refused while only the upper-case code was understood. The catalogs are
# the source; a test reads each of them back through this list, so a label
# changed there and not here fails before it reaches a sheet. The words after
# the labels are the states Snipe-IT and Shelf export.
_STATUS_WORDS: dict[str, list[str]] = {
    'AVAILABLE': [
        'available',
        'dostępny',
        'verfügbar',
        'disponible',
        'disponível',
        'доступно',
        'ready to deploy',
        'pending',
    ],
    'DEPLOYED': [
        'checked out',
        'in custody',
        'wydany',
        'wydano',
        'ausgeliehen',
        'emprunté',
        'prestado',
        'entregue',
        'выдано',
    ],
    'MAINTENANCE': [
        'maintenance',
        'w serwisie',
        'serwis',
        'wartung',
        'mantenimiento',
        'manutenção',
        'на обслуживании',
        'out for repair',
        'broken',
    ],
    'RETIRED': [
        'retired',
        'wycofany',
        'ausgemustert',
        'retiré',
        'retirado',
        'baixado',
        'выведено из эксплуатации',
        'archived',
        'lost/stolen',
    ],
}

_STATUS_INDEX: dict[str, str] = {
    _normalize_header(word): code
    for code, words in _STATUS_WORDS.items()
    for word in [code, *words]
}


def _sheet_status(row: pd.Series, column: str | None) -> str | None:
    """A status cell as the stored code; an unknown word goes on as written,
    for the status gate to refuse by name.

    A blank cell, or no status column, is ``None``: the sheet says nothing
    about the status, so an update-mode import without the column leaves every
    matched asset where it is. A new asset still arrives Available, seeded by
    the item interceptor.
    """
    text = row_text(row, column)
    if not text:
        return None
    return _STATUS_INDEX.get(_normalize_header(text), text)


def _sheet_date(row: pd.Series, column: str | None, sheet: SheetColumns) -> str | None:
    """A date column as a date, or a refusal naming the cell.

    A date column is stored as a date or refused. Text such as "kiedys w maju"
    would otherwise land in a field the rest of the module reads as a date, and
    the warranty column would print "—", which is also what an asset with no
    warranty prints. A row the importer cannot read is a failed row, not a
    silent one.
    """
    text = row_text(row, column)
    if not text:
        return None
    try:
        return sheet.date(text, column).strftime(DATE_FORMAT)
    except (ValueError, TypeError, OSError) as exc:
        raise ServiceRejectionError(
            'import_date_invalid', column=column, value=text
        ) from exc


def _sheet_warranty(
    row: pd.Series,
    column: str | None,
    sheet: SheetColumns,
    purchase_date: str | None,
) -> str | None:
    """The day the warranty ends: a date, or months counted from the purchase.

    Months with no purchase date have no day to count from, and the row is
    refused saying so.
    """
    text = row_text(row, column)
    months = _WARRANTY_MONTHS.fullmatch(text) if text else None
    if months is None:
        return _sheet_date(row, column, sheet)
    if purchase_date is None:
        raise ServiceRejectionError(
            'import_warranty_months_without_purchase_date', column=column, value=text
        )
    end: date = date.fromisoformat(purchase_date) + pd.DateOffset(months=int(months[1]))
    return end.strftime(DATE_FORMAT)


def _sheet_price(
    row: pd.Series, column: str | None, sheet: SheetColumns
) -> Decimal | None:
    """A price column as a number, or a refusal naming the cell.

    A value that does not parse is refused with its cell named. It must not be
    swallowed, or the row would count as imported with no price and nobody
    would be told which cell was dropped.
    """
    text = row_text(row, column)
    if not text:
        return None
    try:
        price = sheet.number(text, column, money=True)
    except ValueError as exc:
        raise ServiceRejectionError(
            'import_price_invalid', column=column, value=text
        ) from exc
    if not 0 <= price <= PRICE_MAX:
        raise ServiceRejectionError('import_price_invalid', column=column, value=text)
    return price


def _suggested_mapping(headers: list[str]) -> dict[str, str]:
    """Map canonical field names to the first header that matches an alias."""
    suggested: dict[str, str] = {}
    for header in sorted(
        headers, key=lambda h: _normalize_header(h) in _SECOND_CHOICE_HEADERS
    ):
        target = _FIELD_ALIAS_INDEX.get(_normalize_header(header))
        if target and target not in suggested:
            suggested[target] = header
    return suggested


async def analyze_equipment_import(content: bytes, filename: str) -> ImportAnalysis:
    """Headers, preview and row count, as every module's analyze reports them.

    The shared analyze parses the file once — the nrows preview plus a full
    second read for the count was the shape the core grew out of — and the
    suggested mapping rides on top, which is the only equipment-specific
    part of it.
    """
    base = await analyze_import_file(content, filename)
    return {**base, 'suggested_mapping': _suggested_mapping(base['headers'])}


async def execute_equipment_import(
    db: AsyncSession,
    content: bytes,
    filename: str,
    mapping: dict[str, str],
    org_id: UUID,
    user: UserContextDTO,
    default_location_id: str | None = None,
    default_category_id: str | None = None,
    create_missing_locations: bool = True,
    create_missing_categories: bool = True,
) -> ImportOutcome:
    """Import equipment items from a file with column mapping.

    A place or a category the sheet names and the organization has not got is
    founded, unless its switch is off; then the row is refused by that name.
    Each row is its own savepoint, so a refused row founds nothing.
    """
    df = read_rows(content, filename)
    sheet = SheetColumns(df)

    imported = 0
    failed = 0
    skipped = 0
    updated = 0
    errors: list[dict[str, Any]] = []
    skipped_serials: list[str] = []

    duplicate_mode = str(mapping.get('duplicate_mode') or 'create_only')

    founding = _Founding(
        location_founder=user if create_missing_locations else None,
        category_founder=user if create_missing_categories else None,
    )

    for index, row in df.iterrows():
        # The row as the mapping preview numbers it: data rows from 1, the
        # header not counted. One numbering for the whole import screen —
        # the preview the reader picks the mapping on, and the refusals the
        # result screen lists.
        row_num = int(index) + 1
        mark = founding.mark()
        try:
            async with db.begin_nested():
                outcome = await _process_row(
                    db=db,
                    row=row,
                    mapping=mapping,
                    sheet=sheet,
                    org_id=org_id,
                    user=user,
                    default_location_id=default_location_id,
                    default_category_id=default_category_id,
                    duplicate_mode=duplicate_mode,
                    founding=founding,
                )
        except _RowRefusalsError as row_refusals:
            founding.forget_since(mark)
            for refusal in row_refusals.refusals:
                # Every fault of the row, in the words each one asks for: a
                # cell's refusal or the register's own sentence.
                errors.append(explained_row(refusal, mapping, row=row_num))
            failed += 1
            continue
        except (
            ValueError,
            SQLAlchemyError,
            InvalidOperation,
            InterceptorError,
            AppException,
            EntityNotFoundError,
        ) as exc:
            founding.forget_since(mark)
            if isinstance(exc, AppException | EntityNotFoundError):
                # A name an archived place still holds, a limit reached: the
                # sentence the form would answer with.
                errors.append(explained_row(exc, mapping, row=row_num))
            elif isinstance(exc, InterceptorError) or (
                isinstance(exc, ValueError) and is_reader_facing_value_error(exc)
            ):
                # A refusal this codebase wrote, in the request's language.
                errors.append(refusal_row(exc, row=row_num))
            else:
                # A library's text (SQL, a DTO's name, echoed input) is not the
                # reader's to see: the traceback goes to the log, the row gets
                # the generic sentence.
                logger.exception('Import row %d failed', row_num)
                errors.append(
                    refusal_row(ServiceRejectionError('internal_error'), row=row_num)
                )
            failed += 1
            continue

        if outcome == 'failed_missing_location':
            errors.append(
                refusal_row(
                    ServiceRejectionError('import_location_unresolved'), row=row_num
                )
            )
            failed += 1
        elif outcome == 'created':
            imported += 1
        elif outcome == 'updated':
            updated += 1
        elif outcome == 'skipped':
            skipped += 1
            serial = row_text(row, mapping.get('serial_number'))
            if serial:
                skipped_serials.append(serial)

    return {
        'imported': imported,
        'failed': failed,
        'skipped': skipped,
        'updated': updated,
        'errors': errors[:20],
        'refused_file': refused_rows_file(df, errors, filename, sheet),
        'skipped_serials': skipped_serials[:20],
        'created_locations': founding.locations,
        'created_categories': founding.categories,
    }


@dataclass
class _Founding:
    """What the rows share about places and categories: who may found them
    (``None`` when the switch is off), the names already resolved, and what
    the import has founded so far."""

    location_founder: UserContextDTO | None
    category_founder: UserContextDTO | None
    location_cache: dict[str, str] = field(default_factory=dict)
    category_cache: dict[str, str] = field(default_factory=dict)
    locations: list[str] = field(default_factory=list)
    categories: list[str] = field(default_factory=list)

    def mark(self) -> tuple[int, int]:
        return len(self.locations), len(self.categories)

    def forget_since(self, mark: tuple[int, int]) -> None:
        """Drop what a rolled-back row founded. The savepoint takes its
        INSERTs, not these lists; a cached id would fail every later row
        naming the same thing."""
        if self.mark() == mark:
            return
        del self.locations[mark[0] :]
        del self.categories[mark[1] :]
        self.location_cache.clear()
        self.category_cache.clear()


def _parse_id(value: str, error_key: str) -> UUID:
    """``UUID(value)``, with a malformed id refused in our words, not the library's."""
    try:
        return UUID(value)
    except (ValueError, TypeError, AttributeError):
        raise ServiceRejectionError(error_key) from None


class _RowRefusalsError(Exception):
    """Every fault of one row the importer could not read.

    A row can carry more than one bad cell, and stopping at the first one
    sent the reader back with one fault fixed only to meet the next. The
    row still writes nothing; it is refused once per fault, so the result
    screen and the refused-rows file name all of them together. A place
    the resolver refuses arrives here beside the cells, not instead of
    them.
    """

    def __init__(self, refusals: list[Exception]) -> None:
        self.refusals = refusals
        super().__init__('; '.join(str(refusal) for refusal in refusals))


class _RowCells(NamedTuple):
    """The readable cells of one import row, before anything is written.

    The refusals ride along instead of being raised on the spot, because
    the row's place and category are read later: an update or a skip keeps
    both, and only a row that becomes a new asset needs them.
    """

    name: str
    equipment_meta: dict[str, str]
    purchase_price: Decimal | None
    refusals: list[Exception]


def _read_row_cells(
    row: pd.Series, mapping: dict[str, str], sheet: SheetColumns
) -> _RowCells:
    """Read every cell of a row, collecting the ones the importer cannot use.

    All of them are reported in one pass, so one repair trip covers every
    fault in the row.
    """
    refusals: list[Exception] = []

    def read_cell[T](read: Callable[[], T]) -> T | None:
        try:
            return read()
        except ServiceRejectionError as exc:
            refusals.append(exc)
            return None

    name = row_text(row, mapping.get('name')) or ''
    if not name:
        refusals.append(ServiceRejectionError('import_asset_name_missing'))

    equipment_meta: dict[str, str] = {}
    for key in ('serial_number', 'asset_tag', 'model', 'notes'):
        val = row_text(row, mapping.get(key))
        if val:
            equipment_meta[key] = val

    purchase_date = read_cell(
        lambda: _sheet_date(row, mapping.get('purchase_date'), sheet)
    )
    if purchase_date:
        equipment_meta['purchase_date'] = purchase_date
    warranty_until = read_cell(
        lambda: _sheet_warranty(
            row, mapping.get('warranty_until'), sheet, purchase_date
        )
    )
    if warranty_until:
        equipment_meta['warranty_until'] = warranty_until

    status = _sheet_status(row, mapping.get('equipment_status'))
    if status is not None:
        # The gate the other three write paths already ask. An imported asset
        # whose status is not one of the four reaches the list and the detail
        # card as a state badge spelling the raw cell, which is exactly what
        # UNKNOWN_STATUS was written to keep off a screen.
        try:
            validate_transition(None, status)
        except ServiceRejectionError as exc:
            refusals.append(exc)
        else:
            equipment_meta['equipment_status'] = status

    purchase_price = read_cell(
        lambda: _sheet_price(row, mapping.get('purchase_price'), sheet)
    )

    return _RowCells(name, equipment_meta, purchase_price, refusals)


async def _deferred_refusals(
    db: AsyncSession,
    org_id: UUID,
    row: pd.Series,
    mapping: dict[str, str],
    default_location_id: str | None,
    default_category_id: str | None,
    founding: _Founding,
) -> list[Exception]:
    """The faults read after the cells: the row's place and its category.

    The writing path reads both only after the cells have passed, so a row
    refused for its price never had them checked and a repair trip fixed the
    price to meet the place or the category next. Each outcome the writing
    path can meet is named here the same way. A place or a category the
    import is allowed to found is founded here as it would be there; the
    row's savepoint rolls it back.
    """
    refusals: list[Exception] = []
    text = row_text(row, mapping.get('location'))
    try:
        resolved = await resolve_storage_location_async(
            db,
            org_id,
            row,
            mapping,
            default_location_id,
            founding.location_cache,
            founder=founding.location_founder,
            founded=founding.locations,
            context_tag='equipment',
        )
    except (ServiceRejectionError, AppException, EntityNotFoundError) as exc:
        refusals.append(exc)
    else:
        if not resolved:
            refusal = (
                ServiceRejectionError('import_location_not_found', value=text)
                if text
                else ServiceRejectionError('import_location_unresolved')
            )
            refusals.append(refusal)

    try:
        await resolve_category_async(
            db,
            org_id,
            row,
            mapping,
            default_category_id,
            founding.category_cache,
            founder=founding.category_founder,
            founded=founding.categories,
            context_tag='equipment',
        )
    except (ServiceRejectionError, AppException, EntityNotFoundError) as exc:
        refusals.append(exc)
    return refusals


async def _process_row(
    *,
    db: AsyncSession,
    row: pd.Series,
    mapping: dict[str, str],
    sheet: SheetColumns,
    org_id: UUID,
    user: UserContextDTO,
    default_location_id: str | None,
    default_category_id: str | None,
    duplicate_mode: str,
    founding: _Founding,
) -> str:
    """Process one import row; returns the outcome as a string."""
    from app.core.public_api import core_api

    cells = _read_row_cells(row, mapping, sheet)
    name = cells.name
    equipment_meta = cells.equipment_meta
    purchase_price = cells.purchase_price

    # 'manufacturer' was a separate target until the two were merged; a
    # mapping saved before that still means the same column.
    brand = row_text(row, mapping.get('brand') or mapping.get('manufacturer'))

    # Match by serial number within the org before
    # writing. `duplicate` keeps the historical behaviour (blind copy).
    serial_number = equipment_meta.get('serial_number')
    if serial_number and duplicate_mode in ('create_only', 'update'):
        existing_item = await find_item_by_serial_async(db, org_id, serial_number)
        if existing_item is not None:
            if cells.refusals:
                # The row would keep the asset it matches, and an update
                # keeps its place: the cell faults are the whole story.
                raise _RowRefusalsError(cells.refusals)
            if duplicate_mode == 'create_only':
                return 'skipped'
            await _apply_update_async(
                db,
                org_id,
                existing_item,
                name=name.strip(),
                brand=brand,
                equipment_meta=equipment_meta,
                purchase_price=purchase_price,
                user=user,
            )
            return 'updated'

    if cells.refusals:
        # The place and the category are resolved after the cells, so a row
        # refused for a price never had them checked. Name them in the same
        # refusal, or fixing the price meets the next fault on re-import.
        cells.refusals.extend(
            await _deferred_refusals(
                db,
                org_id,
                row,
                mapping,
                default_location_id,
                default_category_id,
                founding,
            )
        )
        raise _RowRefusalsError(cells.refusals)

    # Resolved last, for a row that does become a new asset: a skipped or
    # updated one keeps the place and category it has, and founds none.
    storage_location_id = await resolve_storage_location_async(
        db,
        org_id,
        row,
        mapping,
        default_location_id,
        founding.location_cache,
        founder=founding.location_founder,
        founded=founding.locations,
        context_tag='equipment',
    )
    if not storage_location_id:
        location_text = row_text(row, mapping.get('location'))
        if location_text:
            # Name the cell: "could not resolve" alone left the reader to
            # guess which spelling of which place the sheet carried.
            raise ServiceRejectionError(
                'import_location_not_found', value=location_text
            )
        return 'failed_missing_location'

    category_id = await resolve_category_async(
        db,
        org_id,
        row,
        mapping,
        default_category_id,
        founding.category_cache,
        founder=founding.category_founder,
        founded=founding.categories,
        context_tag='equipment',
    )

    payload = ItemCreateDTO(
        name=name.strip(),
        location_id=_parse_id(storage_location_id, 'import_location_unresolved'),
        category_id=_parse_id(category_id, 'internal_error') if category_id else None,
        brand=brand or None,
        quantity=Decimal(1),
        purchase_price=purchase_price,
        serial_number=serial_number,
        metadata={'equipment': without_serial(equipment_meta)},
    )

    # The default writes the asset's movement and cost layer beside the
    # record, exactly as bulk create and POST /items do: an imported asset
    # without its movement reads as a reconciliation mismatch for the rest
    # of its life.
    await core_api.items.create_async(
        db,
        organization_id=org_id,
        data=payload,
        user=user,
    )
    return 'created'


async def _apply_update_async(
    db: AsyncSession,
    org_id: UUID,
    item: Item,
    *,
    name: str,
    brand: str | None,
    equipment_meta: dict[str, str],
    purchase_price: Decimal | None,
    user: UserContextDTO,
) -> None:
    """update mode: merge imported equipment meta over the existing one."""
    from app.core.public_api import core_api

    existing_meta = dict(item.meta_data or {})
    existing_equipment = dict(existing_meta.get('equipment') or {})
    existing_equipment.update(equipment_meta)
    existing_meta['equipment'] = without_serial(existing_equipment)

    serial_number = equipment_meta.get('serial_number') or serial_of(item)

    await core_api.items.update_async(
        db,
        org_id,
        item.id,
        ItemUpdateDTO(
            name=name,
            brand=brand,
            metadata=existing_meta,
            purchase_price=purchase_price,
            serial_number=serial_number,
        ),
        user,
    )
