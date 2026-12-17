"""The stock-on-a-date report as a printed sheet.

The screen answers the question; this is what goes into a binder, so it
carries the three facts a filed printout has to carry — the date it is
about, the date it was made, and whose warehouse it is. It draws the header
every other printout draws, which is why that header now stands without a
barcode: a report identifies a date, not a record.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

from app.core.async_utils import run_sync_in_thread
from app.core.contracts import StockAsOfReportDTO
from app.core.datetimes import format_date_for
from app.core.pdf_base_service import PdfServiceBase
from app.core.print_identity import PRINT_TEMPLATES_DIR, build_issuer_context
from app.core.print_page_size import apply_page_size, page_size_of


class StockReportPdfService(PdfServiceBase):
    """The core's own print family: reports, not documents."""

    templates_dir = PRINT_TEMPLATES_DIR
    module_name = 'core'

    labels_en = {
        'search': 'Narrowed to',
        'location': 'Location',
        'title': 'Stock on hand',
        'product': 'Product',
        'quantity': 'Quantity',
        'value': 'Value',
        'total': 'Total',
        'as_of': 'As of',
        'generated': 'Printed',
        'complete_from': 'The movement ledger starts on',
        'no_value_source': 'no cost history, so no value is stated',
        'whole_stock_only': 'values are shown for the whole stock only',
        'former_currency': 'Cost history kept in another currency',
        'excluded': 'Rows left out for a foreign currency',
        'unpriced': 'Products with no cost history, left out of the total',
        'nothing': 'Nothing was on the shelf on this date.',
        'nothing_searched': 'No product matches the search on this date.',
        'work_in_progress': 'Production in progress',
    }
    labels_pl = {
        'search': 'Zawężone do',
        'location': 'Miejsce',
        'title': 'Stan magazynowy',
        'product': 'Produkt',
        'quantity': 'Ilość',
        'value': 'Wartość',
        'total': 'Razem',
        'as_of': 'Stan na',
        'generated': 'Wydruk',
        'complete_from': 'Rejestr ruchów zaczyna się',
        'no_value_source': 'brak historii kosztów, więc bez wartości',
        'whole_stock_only': 'wartości są podawane tylko dla całego magazynu',
        'former_currency': 'Historia kosztów w innej walucie',
        'excluded': 'Wiersze pominięte z powodu obcej waluty',
        'unpriced': 'Produkty bez historii kosztów, poza sumą',
        'nothing': 'Na ten dzień nic nie stało na półce.',
        'nothing_searched': 'Żaden produkt nie pasuje do wyszukiwania w tym dniu.',
        'work_in_progress': 'Produkcja w toku',
    }
    labels_de = {
        'search': 'Eingegrenzt auf',
        'location': 'Lagerort',
        'title': 'Lagerbestand',
        'product': 'Produkt',
        'quantity': 'Menge',
        'value': 'Wert',
        'total': 'Summe',
        'as_of': 'Stand',
        'generated': 'Gedruckt',
        'complete_from': 'Das Bewegungsjournal beginnt am',
        'no_value_source': 'keine Kostenhistorie, daher ohne Wert',
        'whole_stock_only': 'Werte werden nur für den gesamten Bestand angezeigt',
        'former_currency': 'Kostenhistorie in einer anderen Währung',
        'excluded': 'Wegen Fremdwährung ausgelassene Zeilen',
        'unpriced': 'Produkte ohne Kostenhistorie, nicht in der Summe',
        'nothing': 'An diesem Tag lag nichts im Lager.',
        'nothing_searched': 'An diesem Tag passt kein Produkt zur Suche.',
        'work_in_progress': 'Laufende Produktion',
    }
    labels_fr = {
        'search': 'Limité à',
        'location': 'Emplacement',
        'title': 'État du stock',
        'product': 'Produit',
        'quantity': 'Quantité',
        'value': 'Valeur',
        'total': 'Total',
        'as_of': 'Au',
        'generated': 'Imprimé le',
        'complete_from': 'Le journal des mouvements commence le',
        'no_value_source': "pas d'historique des coûts, donc sans valeur",
        'whole_stock_only': "les valeurs ne sont indiquées que pour l'ensemble du stock",
        'former_currency': 'Historique des coûts dans une autre devise',
        'excluded': 'Lignes écartées pour cause de devise étrangère',
        'unpriced': 'Produits sans historique des coûts, hors du total',
        'nothing': "Rien n'était en stock à cette date.",
        'nothing_searched': 'Aucun produit ne correspond à la recherche à cette date.',
        'work_in_progress': 'Production en cours',
    }
    labels_es = {
        'search': 'Limitado a',
        'location': 'Ubicación',
        'title': 'Existencias',
        'product': 'Producto',
        'quantity': 'Cantidad',
        'value': 'Valor',
        'total': 'Total',
        'as_of': 'A fecha de',
        'generated': 'Impreso',
        'complete_from': 'El libro de movimientos empieza el',
        'no_value_source': 'sin historial de costes, por eso sin valor',
        'whole_stock_only': 'los valores se muestran solo para todo el almacén',
        'former_currency': 'Historial de costes en otra moneda',
        'excluded': 'Filas excluidas por moneda extranjera',
        'unpriced': 'Productos sin historial de costes, fuera del total',
        'nothing': 'En esa fecha no había nada en las estanterías.',
        'nothing_searched': 'Ningún producto coincide con la búsqueda en esta fecha.',
        'work_in_progress': 'Producción en curso',
    }


_svc = StockReportPdfService()


async def generate_stock_as_of_pdf(
    report: StockAsOfReportDTO,
    organization: Any,
    lang: str = 'en',
    *,
    show_value: bool = True,
    search: str | None = None,
    location: str | None = None,
) -> bytes:
    """Render one report. No barcode: the sheet identifies a date.

    A sheet narrowed by a search or to one place says so beside its dates:
    it is filed and read months later, and its rows must not read as the
    whole warehouse. *location* is the place as the way to it, so two
    shelves of one name stay two shelves on paper.
    """
    labels = _svc.get_labels(lang)
    issuer = await build_issuer_context(organization, lang)
    country = getattr(organization, 'country', None)

    context: dict[str, Any] = {
        'issuer': issuer,
        'labels': labels,
        'print_title': labels['title'],
        # The number a reader would quote is the date the report is about.
        'print_number': format_date_for(lang, report.as_of, country=country),
        # Both rows stay even on the same day: "as of today" and "printed
        # today" are different statements (print_date_rows would merge them).
        'print_dates': [
            {
                'label': labels['as_of'],
                'value': format_date_for(lang, report.as_of, country=country),
            },
            {
                'label': labels['generated'],
                'value': format_date_for(lang, report.generated_at, country=country),
            },
            *([{'label': labels['location'], 'value': location}] if location else []),
            *([{'label': labels['search'], 'value': search}] if search else []),
        ],
        'rows': report.items,
        # A search that finds nothing says nothing about the shelf, which may
        # have held plenty that day.
        'nothing': labels['nothing_searched'] if search else labels['nothing'],
        # A file is the screen in the reader's hands: what the organization's
        # profile withholds there, this sheet must not state here.
        'show_value': show_value,
        'total_value': report.total_value,
        # What a started production run still holds has no row of its own, so
        # the sheet states it as a line above the total — otherwise the rows
        # do not add up to the figure below them.
        'work_in_progress_value': report.work_in_progress_value,
        'currency': report.currency,
        'complete_from': report.complete_from,
        # The ledger's boundary is read beside the report's dates, so it is
        # spelled the way the report's language spells a date — the template
        # used the Polish-shaped filter whatever language the report was for.
        'complete_from_text': format_date_for(
            lang, report.complete_from, country=country
        ),
        'value_source': report.value_source,
        'location_filter': location is not None,
        'excluded_currency_rows': report.excluded_currency_rows,
        # A report whose only priced receipts are in another currency states
        # why there is no total, and names that money, instead of calling a
        # cost history nobody kept absent.
        'excluded_currencies': ', '.join(report.excluded_currencies),
        # A printed report is filed and read months later, so the caveat
        # matters more here than on the screen, not less. The service counts
        # the rows whose history is absent apart from the ones whose history
        # is in another currency; counting every valueless row here named
        # those products twice and contradicted the screen.
        'unpriced_rows': report.unpriced if report.value_source is not None else 0,
    }
    html = _svc.render_filesystem_template('stock_as_of.html', context)
    # The paper the organization prints on — stated after the body, so
    # whatever a template said about page size loses to it.
    page = apply_page_size(html, page_size_of(organization))
    # WeasyPrint is synchronous and CPU-bound: on the event loop a big sheet
    # holds every other request on this worker for the whole render.
    return await run_sync_in_thread(lambda: _svc.render_to_pdf(page))


def rows_to_export_frame(report: StockAsOfReportDTO, *, show_value: bool = True) -> Any:
    """The report as a table a spreadsheet can open.

    *show_value* follows the organization's switch, so the spreadsheet does
    not state the worth the profile hides on the screen it was exported from.
    """
    import pandas as pd

    columns = ['Product', 'Quantity', 'Unit']
    if show_value:
        columns.append('Value')
    if not report.items:
        return pd.DataFrame(columns=columns)
    records = []
    for row in report.items:
        record: dict[str, Any] = {
            'Product': row.product_name,
            'Quantity': float(row.quantity),
            'Unit': row.uom_symbol,
        }
        if show_value:
            record['Value'] = float(row.value) if row.value is not None else None
        records.append(record)
    if show_value and report.total_value is not None:
        # The screen states what a production run under way holds as a line
        # above its total; a spreadsheet whose rows stopped at the shelves
        # would not add up either, so both lines are written here too.
        work_in_progress = report.work_in_progress_value or Decimal('0')
        if work_in_progress > 0:
            records.append(
                {
                    'Product': 'Production in progress',
                    'Quantity': None,
                    'Unit': None,
                    'Value': float(work_in_progress),
                }
            )
        records.append(
            {
                'Product': 'Total',
                'Quantity': None,
                'Unit': None,
                'Value': float(report.total_value),
            }
        )
    return pd.DataFrame(records, columns=columns)
