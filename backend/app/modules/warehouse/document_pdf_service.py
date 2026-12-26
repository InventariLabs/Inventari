"""PDF generation service for warehouse documents (Jinja2 templates, WeasyPrint
rendering).

Built-in templates: ``standard`` (neutral, optional pricing section) and ``pl_pz``
(Polish PZ with signature blocks and value summary), selected by
``DocumentProfile.print_template``. Value and tax columns need
``value_tracking_enabled``.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from datetime import date, datetime
from decimal import Decimal
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

from app.core.async_utils import run_sync_in_thread
from app.core.logging import get_logger
from app.core.money import amounts_by_rate
from app.core.pdf_base_service import PdfServiceBase
from app.core.print_identity import (
    IssuerContext,
    build_issuer_context,
    print_date_rows,
)
from app.core.print_page_size import apply_page_size, page_size_of
from app.core.public_api import core_api
from app.core.utils import pick_by_lang
from app.i18n import SUPPORTED_LANGUAGES

from ._document_current import current_values
from ._pdf_labels import (  # noqa: F401
    _DEFAULT_TYPE_TITLES_DE,
    _DEFAULT_TYPE_TITLES_EN,
    _DEFAULT_TYPE_TITLES_ES,
    _DEFAULT_TYPE_TITLES_FR,
    _DEFAULT_TYPE_TITLES_PL,
    _DEFAULT_TYPE_TITLES_PT,
    _LABELS_DE,
    _LABELS_EN,
    _LABELS_ES,
    _LABELS_FR,
    _LABELS_PL,
    _LABELS_PT,
    _LINE_STATUS_LABELS_EN,
    _LINE_STATUS_LABELS_PL,
    _get_discrepancy_map,
    _get_line_status_map,
    _get_scrap_reason_map,
    _resolve_doc_title,
)
from ._types import PickListRow, PrintedPackage, UnitTotal
from .document_types import carries_value, is_scrap, normalize
from .models import Document, DocumentLine, DocumentProfile

if TYPE_CHECKING:
    from app.core.contracts import OrganizationDTO

logger = get_logger(__name__)


class _CurrentLineView:
    """A line whose read-time figures stand in for the stored ones."""

    def __init__(
        self, line: DocumentLine, overrides: dict[str, object] | None = None
    ) -> None:
        self._line = line
        self._overrides = overrides or {}

    def __getattr__(self, name: str) -> object:
        if name in self._overrides:
            return self._overrides[name]
        return getattr(self._line, name)


class _CurrentDocumentView:
    """A document whose read-time figures and lines a printout reads."""

    def __init__(
        self,
        document: Document,
        overrides: dict[str, object],
        lines: list[DocumentLine],
    ) -> None:
        self._document = document
        self._overrides = overrides
        self.lines = lines

    def __getattr__(self, name: str) -> object:
        if name in self._overrides:
            return self._overrides[name]
        return getattr(self._document, name)


def _document_for_print(document: Document) -> Document:
    """The document a printout reads: current figures where a read attached them."""
    overrides = current_values(document)
    if not overrides:
        return document
    lines = [
        cast(DocumentLine, _CurrentLineView(line, current_values(line)))
        if current_values(line)
        else line
        for line in document.lines
    ]
    return cast(Document, _CurrentDocumentView(document, overrides, lines))


# Absolute path to the templates directory shipped with this module.
_TEMPLATES_DIR = Path(__file__).parent / 'templates'


def _render_stored_layout(
    template_html: str, context: dict[str, object], built_in: str
) -> str:
    """Render an organization's stored layout, else the built-in file *built_in*.

    A body the sandbox cannot render (a stored syntax error, a run-time error) prints
    through the built-in layout instead of failing the document.
    """
    try:
        return core_api.pdf.render_html(
            template_html, context, templates_dir=_TEMPLATES_DIR
        )
    except Exception:
        logger.warning(
            'A stored layout does not render; printing through %s',
            built_in,
            exc_info=True,
        )
        return core_api.pdf.render_html(
            (_TEMPLATES_DIR / built_in).read_text(encoding='utf-8'),
            context,
            templates_dir=_TEMPLATES_DIR,
        )


# A layout written in one language declares it, ``<html lang="pl">``; ``lang="{{ lang
# }}"`` does not match.
_DECLARED_LANG = re.compile(
    r'<html\b[^>]*?\blang=["\']([a-z]{2})(?:-[a-z]{2})?["\']', re.IGNORECASE
)


class _DocumentPdfService(PdfServiceBase):
    templates_dir = _TEMPLATES_DIR
    labels_en = _LABELS_EN
    labels_pl = _LABELS_PL
    labels_de = _LABELS_DE
    labels_fr = _LABELS_FR
    labels_es = _LABELS_ES
    labels_pt = _LABELS_PT
    module_name = 'warehouse'


_svc = _DocumentPdfService()


def _get_labels(lang: str) -> dict[str, str]:
    return _svc.get_labels(lang)


# What the quantity a type's lines carry out is called.
_DONE_HEADINGS = {
    'IN': 'received',
    'INTERNAL_IN': 'received',
    'OUT': 'issued',
    'INTERNAL_OUT': 'issued',
    'INT': 'moved',
    'SCRAP': 'scrapped',
    'ADJUSTMENT': 'difference',
}


def _labels_for_document(document: Document, lang: str) -> dict[str, str]:
    """The labels a document's printout reads, worded for its type and state.

    Keys are the same for every type, so an organization's copy of a layout follows too.
    A completed document's date is not labelled "Scheduled".
    """
    labels = dict(_get_labels(lang))
    doc_type = normalize(document.type)
    if done := _DONE_HEADINGS.get(doc_type):
        labels['done'] = labels[done]
    # Only goods from or to a partner were ordered; the rest was planned.
    if doc_type not in ('IN', 'OUT'):
        labels['expected'] = labels['planned']
    if doc_type == 'OUT':
        labels['sig_carrier'] = labels['sig_recipient']
    if document.status == 'COMPLETED':
        labels['scheduled'] = labels['document_date']
    return labels


def _own_date_row(
    document: Document, labels: dict[str, str]
) -> tuple[str, date | datetime | None]:
    """The header's first date: the document's own day once it is done.

    A completed document is filed under ``scheduled_date``, so the header shows that,
    not the day it was typed in. Confirmation and completion stamps still follow.
    """
    if document.status == 'COMPLETED' and document.scheduled_date:
        return labels['scheduled'], document.scheduled_date
    return labels['created'], document.created_at


class _PartnerContext:
    """Minimal data-transfer object passed to the template."""

    def __init__(self, partner: Any, lang: str = 'en') -> None:
        self.name = partner.name if partner else None
        self.code = getattr(partner, 'code', None)
        self.tax_id = getattr(partner, 'tax_id', None)
        self.address = core_api.pdf.format_partner_address(
            getattr(partner, 'address', None), lang
        )

    @classmethod
    def from_snapshot(
        cls, snapshot: dict[str, Any], lang: str = 'en'
    ) -> _PartnerContext:
        """Build context from a denormalized partner snapshot (historical data)."""
        obj = cls.__new__(cls)
        obj.name = snapshot.get('name')
        obj.code = snapshot.get('code')
        obj.tax_id = snapshot.get('tax_id')
        obj.address = core_api.pdf.format_partner_address(snapshot.get('address'), lang)
        return obj


def print_lang(template_html: str, lang: str) -> str:
    """The language a layout prints in: the one it declares, else ``lang``.

    A fixed-language layout (PL PZ) includes the shared header, whose title, status and
    dates come from the context, so the context must match. Read from the layout itself,
    so built-ins, copies and the editor preview agree.
    """
    match = _DECLARED_LANG.search(template_html)
    declared = match.group(1).lower() if match else None
    return declared if declared in SUPPORTED_LANGUAGES else lang


def built_in_layout(profile: DocumentProfile | None, country: str | None) -> str:
    """The built-in layout family a profile prints through.

    ``auto``, a profile's starting value, follows the country: Poland gets ``pl_pz``,
    others the standard layout in the print language. A named family is kept.
    """
    name = (profile.print_template if profile else 'auto') or 'auto'
    if name == 'auto':
        return 'pl_pz' if (country or '').upper() == 'PL' else 'standard'
    if name not in ('standard', 'pl_pz'):
        logger.warning('Unknown print_template %r — falling back to "standard"', name)
        return 'standard'
    return name


def _resolve_template_and_lang(
    profile: DocumentProfile | None, lang: str, country: str | None = None
) -> tuple[str, str]:
    """The built-in template family and the language the document prints in.

    Resolve before building issuer and labels, or a Polish layout prints English issuer
    data.
    """
    template_name = built_in_layout(profile, country)
    source = (_TEMPLATES_DIR / f'{template_name}.html').read_text(encoding='utf-8')
    return template_name, print_lang(source, lang)


def _quantity_totals_by_unit(
    lines: Iterable[DocumentLine],
) -> list[UnitTotal]:
    """Quantity totals grouped by the unit the lines are in, in order of first
    appearance.

    A total across units (pieces and kilograms) means nothing.
    """
    groups: dict[str | None, UnitTotal] = {}
    for line in lines:
        symbol = line.uom.symbol if line.uom else None
        group = groups.setdefault(
            symbol,
            {
                'symbol': symbol,
                'expected': Decimal('0'),
                'ordered': Decimal('0'),
                'done': Decimal('0'),
            },
        )
        group['expected'] += line.expected_quantity or Decimal('0')
        # Only a line that names an order line was ordered; the rest adds
        # nothing to the ordered column's total.
        ordered = getattr(line, 'ordered_quantity', None)
        group['ordered'] += ordered if ordered is not None else Decimal('0')
        group['done'] += line.done_quantity or Decimal('0')
    return list(groups.values())


def _issuer_and_places(
    document: Document, issuer: IssuerContext | None, lang: str
) -> tuple[IssuerContext | None, str | None, str | None]:
    """The issuer block and the two place names the printout states.

    Frozen at confirmation (``print_snapshot``) like the partner; a document without one
    prints them live. The logo is never frozen: it comes from *issuer*.
    """
    frozen = document.print_snapshot
    if not frozen:
        return (
            issuer,
            document.source_location.name if document.source_location else None,
            document.target_location.name if document.target_location else None,
        )
    if frozen.get('issuer'):
        frozen_issuer = IssuerContext.from_snapshot(frozen['issuer'], lang)
        frozen_issuer.logo = issuer.logo if issuer else None
        issuer = frozen_issuer
    return issuer, frozen.get('source_location'), frozen.get('target_location')


def _document_variant(doc_type: str) -> str:
    """The name of the parties and signatures partials a document type prints."""
    if doc_type == 'SCRAP':
        return 'scrap'
    if doc_type == 'CORRECTION':
        return 'correction'
    if doc_type == 'ADJUSTMENT':
        return 'adjustment'
    if doc_type in ('INT', 'MM'):
        return 'transfer'
    if doc_type == 'INTERNAL_IN':
        return 'internal_in'
    if doc_type == 'INTERNAL_OUT':
        return 'internal_out'
    if doc_type in ('OUT', 'WZ'):
        return 'external_out'
    return 'external_in'


def build_pdf_context(
    document: Document,
    profile: DocumentProfile | None,
    lang: str = 'en',
    issuer: IssuerContext | None = None,
    packages: list[PrintedPackage] | None = None,
    country: str | None = None,
) -> dict[str, Any]:
    """Build the Jinja2 render context for a document.

    ``country`` is the organization's ISO code; English dates are day-first unless it is
    the US, as on screen. Also feeds the placeholders catalog, so the listed fields
    cannot drift from what renders. The language must already be resolved
    (``_resolve_template_and_lang``).
    """
    # 1. Value columns: price and VAT only for types that carry them (receipts, issues)
    #    and only where the profile tracks value, the screens' ``showsDocumentValue``
    #    rule.
    current = current_values(document)
    correction_refs = cast(list[dict[str, object]], current.get('corrections', []))
    applied_corrections = [str(ref['number']) for ref in correction_refs]
    write_off_refs = cast(list[dict[str, object]], current.get('write_offs', []))
    write_off_numbers = [str(ref['number']) for ref in write_off_refs]
    document = _document_for_print(document)
    value_tracking = bool(profile and profile.value_tracking_enabled)
    show_value_columns = value_tracking and carries_value(document.type)
    show_tax_column = (
        show_value_columns and profile is not None and profile.tax_handling != 'NONE'
    )

    # 2. Build totals for footer.
    total_expected = sum(
        (line.expected_quantity or Decimal('0')) for line in document.lines
    )
    total_done = sum((line.done_quantity or Decimal('0')) for line in document.lines)
    # Per unit, so two units get two totals.
    totals_by_unit = _quantity_totals_by_unit(document.lines)
    # The ordered column's total adds up the lines that name an order.
    total_ordered = sum((group['ordered'] for group in totals_by_unit), Decimal('0'))

    # 3. Partner/location context: the snapshot (historical accuracy) once confirmed,
    #    the live partner for drafts.
    if document.partner_snapshot:
        partner_ctx = _PartnerContext.from_snapshot(document.partner_snapshot, lang)
    elif document.partner:
        partner_ctx = _PartnerContext(document.partner, lang)
    else:
        partner_ctx = None
    issuer, source_location, target_location = _issuer_and_places(
        document, issuer, lang
    )

    # 4. Resolve labels and document title.
    labels = _labels_for_document(document, lang)
    doc_title = _resolve_doc_title(document.type, profile, lang)
    # Subtitle is the default name of the document type, in the document's
    # language — the same table the title falls back to.
    _subtitle_defaults = pick_by_lang(
        lang,
        _DEFAULT_TYPE_TITLES_EN,
        pl=_DEFAULT_TYPE_TITLES_PL,
        de=_DEFAULT_TYPE_TITLES_DE,
        fr=_DEFAULT_TYPE_TITLES_FR,
        es=_DEFAULT_TYPE_TITLES_ES,
        pt=_DEFAULT_TYPE_TITLES_PT,
    )
    doc_subtitle = _subtitle_defaults.get(document.type, '')

    corrected_doc_number = (
        document.corrected_document.number if document.corrected_document else None
    )
    # A backorder stores no note; the original is named from its link, in the reader's
    # language.
    backorder_of_number = (
        document.backorder_of.number if document.backorder_of else None
    )
    # Likewise a return, from the field the read path attaches. ``getattr``: the
    # placeholders catalog builds a context with no database read.
    return_of_number = getattr(document, 'return_of_number', None)
    # Order numbers attached by the read path from the lines' order links. A reference
    # repeating one is not printed twice.
    source_order_number = (
        ', '.join(order['number'] for order in getattr(document, 'source_orders', []))
        or None
    )
    # A count's adjustment carries the count's machine key as its reference;
    # nobody reading the paper can use it, and the count's name is the note.
    is_adjustment = document.type == 'ADJUSTMENT'
    # A correction carries the number of the document it corrects as its
    # reference, and the printout already names that document.
    printed_reference = (
        document.external_reference
        if document.external_reference
        not in (source_order_number, corrected_doc_number)
        and not is_adjustment
        else None
    )

    # 5. Resolve the document variant (drives parties/signatures partials).
    doc_type = document.type
    is_correction = doc_type == 'CORRECTION'
    is_external_in = doc_type in ('IN', 'PZ')
    is_external_out = doc_type in ('OUT', 'WZ')
    is_internal_in = doc_type == 'INTERNAL_IN'
    is_internal_out = doc_type == 'INTERNAL_OUT'
    is_transfer = doc_type in ('INT', 'MM')
    # A write-off prints its reason and what the cost layers it drew were worth, as the
    # document page does.
    scrap_reason = (
        _get_scrap_reason_map(lang).get(document.reason_code, document.reason_code)
        if is_scrap(doc_type) and document.reason_code
        else None
    )
    is_external = is_external_in or is_external_out
    is_internal = is_internal_in or is_internal_out or is_transfer
    # Nothing was done on a cancelled document, whatever a session had counted.
    show_line_status = not is_correction and document.status != 'CANCELLED'
    show_payment = is_external

    doc_variant = _document_variant(doc_type)

    # 6. The shared header: every print family reads these names.
    doc_status_map = core_api.pdf.get_doc_status_map(lang)
    own_date_row = _own_date_row(document, labels)
    # A completed document's scheduled day is the header's first date.
    planned_rows = print_date_rows(
        [(labels['scheduled'], document.scheduled_date)]
        if document.status != 'COMPLETED'
        else [],
        lang,
        country,
    )

    return {
        'document': document,
        'profile': profile,
        'partner': partner_ctx,
        'issuer': issuer or IssuerContext(),
        'print_title': doc_title,
        # The type's default name, shown only when a profile renamed the type.
        'print_subtitle': doc_subtitle if doc_subtitle != doc_title else None,
        'print_number': document.number,
        'print_status': doc_status_map.get(document.status, document.status),
        'print_dates': print_date_rows(
            [
                own_date_row,
                (labels['confirmed'], getattr(document, 'confirmed_at', None)),
                (labels['completed'], getattr(document, 'completed_at', None)),
            ],
            lang,
            country,
        ),
        'planned_date': planned_rows[0]['value'] if planned_rows else None,
        'source_location': source_location,
        'target_location': target_location,
        'show_value_columns': show_value_columns,
        'show_tax_column': show_tax_column,
        'total_expected': total_expected,
        'total_ordered': total_ordered,
        'total_done': total_done,
        'totals_by_unit': totals_by_unit,
        # Goods at a reduced rate and goods at the standard one on one
        # document: the amounts per rate, not only the total.
        'tax_by_rate': amounts_by_rate(
            (line.tax_rate, line.line_value, line.line_tax) for line in document.lines
        )
        if show_tax_column
        else [],
        'labels': labels,
        'doc_title': doc_title,
        'doc_subtitle': doc_subtitle,
        'line_status_map': _get_line_status_map(lang),
        'discrepancy_map': _get_discrepancy_map(lang),
        'doc_status_map': doc_status_map,
        'lang': lang,
        **core_api.pdf.printed_codes(document.number),
        'corrected_doc_number': corrected_doc_number,
        'backorder_of_number': backorder_of_number,
        'return_of_number': return_of_number,
        'source_order_number': source_order_number,
        'applied_corrections': applied_corrections,
        'write_off_numbers': write_off_numbers,
        'printed_reference': printed_reference,
        'doc_type': doc_type,
        'is_correction': is_correction,
        'is_adjustment': is_adjustment,
        'is_external_in': is_external_in,
        'is_external_out': is_external_out,
        'is_internal_in': is_internal_in,
        'is_internal_out': is_internal_out,
        'is_transfer': is_transfer,
        'is_scrap': is_scrap(doc_type),
        'scrap_reason': scrap_reason,
        'is_external': is_external,
        'is_internal': is_internal,
        'show_line_status': show_line_status,
        'show_payment': show_payment,
        'doc_variant': doc_variant,
        # What the packing slip prints (see ``print_packages``); empty on
        # every other printout.
        'packages': packages or [],
    }


def render_document_html(
    document: Document,
    profile: DocumentProfile | None,
    lang: str = 'en',
    issuer: IssuerContext | None = None,
    user_template_html: str | None = None,
    page_size: str = 'a4',
    country: str | None = None,
) -> str:
    """Render ``document`` to the HTML a PDF is made from.

    Args:
        document: Fully loaded ``Document`` (lines eagerly loaded).
        profile: The organisation's ``DocumentProfile``, may be ``None``.
        lang: ISO language code for labels and defaults.
        issuer: Prebuilt issuer context (``build_issuer_context``); ``None`` renders
            the block empty.
        user_template_html: The organization's own template body. When set, it
            replaces the built-in family and prints in the language it declares,
            else ``lang``.
        page_size: 'a4' or 'letter' (``print_page_size``), applied to the rendered
            HTML so older saved bodies follow too.
        country: The organization's ISO country, for an ``auto`` layout
            (``built_in_layout``).

    Returns:
        The printable HTML: one document's page body.
    """
    # 1. Determine which template to use, and the language it prints in —
    #    a layout that declares its language overrides the UI language.
    if user_template_html:
        template_name = '__user__'
        lang = print_lang(user_template_html, lang)
    else:
        template_name, lang = _resolve_template_and_lang(profile, lang, country)
    # The issuer was built before this layout was known to print in ``lang``
    # (a stored layout that fell back to a built-in declaring its own).
    issuer = issuer.in_language(lang) if issuer else None

    # 2-6. Build the Jinja2 context.
    context = build_pdf_context(document, profile, lang, issuer, country=country)

    # 7. Render HTML.
    if user_template_html:
        # The organization's template runs in the sandbox via the public PDF API,
        # includes resolved from this module's templates, output sanitized by the
        # engine. One that does not render falls back to the profile's family.
        try:
            html_content = core_api.pdf.render_html(
                user_template_html, context, templates_dir=_TEMPLATES_DIR
            )
        except Exception:
            logger.warning(
                'The stored layout for document %s does not render; '
                'printing through the built-in family',
                document.id,
                exc_info=True,
            )
            return render_document_html(
                document,
                profile,
                lang,
                issuer,
                user_template_html=None,
                page_size=page_size,
                country=country,
            )
    else:
        html_content = _svc.render_filesystem_template(f'{template_name}.html', context)

    # 8. The paper the organization prints on — stated after the body, so
    #    whatever a template said about page size loses to it.
    html_content = apply_page_size(html_content, page_size)
    logger.debug(
        'Rendered HTML for document %s using template %r', document.id, template_name
    )
    return html_content


def generate_pdf(
    document: Document,
    profile: DocumentProfile | None,
    lang: str = 'en',
    issuer: IssuerContext | None = None,
    user_template_html: str | None = None,
    page_size: str = 'a4',
    country: str | None = None,
) -> bytes:
    """Render ``document`` to PDF bytes (arguments as ``render_document_html``)."""
    return _svc.render_to_pdf(
        render_document_html(
            document, profile, lang, issuer, user_template_html, page_size, country
        )
    )


def print_packages(
    document: Document, packages: Sequence[Any], total: int
) -> list[PrintedPackage]:
    """The packages as the packing slip prints them, each with its barcode.

    The barcode is the package code the package label prints, so slip and label can be
    matched. *total* counts the whole dispatch, so a one-package slip still says "2 of
    3".
    """
    from .packing_service import package_code

    by_id = {line.id: line for line in document.lines}
    printed: list[PrintedPackage] = []
    for package in packages:
        code = package_code(document.number, package.number)
        codes = core_api.pdf.printed_codes(code)
        lines = sorted(
            ((by_id[ln.document_line_id], ln.quantity) for ln in package.lines),
            key=lambda pair: pair[0].line_number,
        )
        printed.append(
            {
                'number': package.number,
                'count': total,
                'code': code,
                'weight_kg': package.weight_kg,
                'code128_img': codes['code128_img'],
                'code128_width_mm': codes['code128_width_mm'],
                'code128_height_mm': codes['code128_height_mm'],
                'lines': [
                    {
                        'line_number': line.line_number,
                        'name': line.name,
                        'sku': (line.product_snapshot or {}).get('sku'),
                        'barcode': line.barcode,
                        'batch_number': line.batch_number,
                        'quantity': quantity,
                        'unit': line.uom.symbol if line.uom else None,
                    }
                    for line, quantity in lines
                ],
            }
        )
    return printed


async def generate_packing_slip_pdf_async(
    document: Document,
    profile: DocumentProfile | None,
    packages: list[PrintedPackage],
    *,
    template_html: str,
    lang: str = 'en',
    organization: OrganizationDTO | None = None,
) -> bytes:
    """Render the packing slip, one sheet per package in *packages*.

    The caller chooses the template (``pick_packing_slip_html``): the organization's
    ``PACKING_SLIP`` default, else the built-in, rendered in the sandbox.
    """
    effective_lang = print_lang(template_html, lang)
    issuer = await build_issuer_context(organization, effective_lang)
    page_size = page_size_of(organization)

    def render() -> bytes:
        context = build_pdf_context(
            document,
            profile,
            effective_lang,
            issuer,
            packages=packages,
            country=getattr(organization, 'country', None),
        )
        html = _render_stored_layout(template_html, context, 'packing_slip.html')
        return _svc.render_to_pdf(apply_page_size(html, page_size))

    return await run_sync_in_thread(render)


def build_pick_list_context(
    documents: Sequence[Document],
    pick_lines: list[PickListRow],
    lang: str,
    issuer: IssuerContext | None,
) -> dict[str, Any]:
    """The render context of a pick list over one or several dispatches.

    Each document shows the Code128 of its number, which the scanner reads, and lines
    come in walk order (``pick_list_service``). The shared header has no code: a list
    has no single number.
    """
    labels = _get_labels(lang)
    return {
        'issuer': issuer or IssuerContext(),
        'print_title': labels['pick_list'],
        'print_subtitle': None,
        'print_number': ', '.join(doc.number for doc in documents),
        'print_status': None,
        'print_dates': [],
        'code128_img': None,
        'labels': labels,
        'lang': lang,
        'documents': [
            {
                'number': doc.number,
                **{
                    key: value
                    for key, value in core_api.pdf.printed_codes(doc.number).items()
                    if key.startswith('code128')
                },
            }
            for doc in documents
        ],
        'pick_lines': pick_lines,
    }


async def generate_pick_list_pdf_async(
    documents: Sequence[Document],
    pick_lines: list[PickListRow],
    *,
    template_html: str,
    lang: str = 'en',
    organization: OrganizationDTO | None = None,
) -> bytes:
    """Render the pick list through *template_html* (see ``pick_pick_list_html``)."""
    effective_lang = print_lang(template_html, lang)
    issuer = await build_issuer_context(organization, effective_lang)
    page_size = page_size_of(organization)

    def render() -> bytes:
        html = _render_stored_layout(
            template_html,
            build_pick_list_context(documents, pick_lines, effective_lang, issuer),
            'pick_list.html',
        )
        return _svc.render_to_pdf(apply_page_size(html, page_size))

    return await run_sync_in_thread(render)


async def generate_pdf_async(
    document: Document,
    profile: DocumentProfile | None,
    lang: str = 'en',
    organization: OrganizationDTO | None = None,
    user_template_html: str | None = None,
) -> bytes:
    """Async wrapper: offloads WeasyPrint PDF rendering to a thread pool.

    ``organization`` supplies the issuer (name, tax ID, address, logo embedded as a data
    URI), built in the layout's language. ``user_template_html`` replaces the built-in
    template family.
    """
    country = getattr(organization, 'country', None)
    if user_template_html:
        effective_lang = print_lang(user_template_html, lang)
    else:
        _, effective_lang = _resolve_template_and_lang(profile, lang, country)
    issuer = await build_issuer_context(organization, effective_lang)
    page_size = page_size_of(organization)
    return await run_sync_in_thread(
        lambda: generate_pdf(
            document,
            profile,
            lang,
            issuer,
            user_template_html=user_template_html,
            page_size=page_size,
            country=country,
        )
    )


async def generate_merged_pdf_async(
    parts: Sequence[tuple[Document, str | None]],
    profile: DocumentProfile | None,
    lang: str = 'en',
    organization: OrganizationDTO | None = None,
) -> bytes:
    """One PDF holding every document in ``parts``, in the order given.

    Each part is a document and the template body for its type
    (``pick_print_template_html``), so types keep their own layout and language. Each
    starts on a fresh page.
    """
    page_size = page_size_of(organization)
    country = getattr(organization, 'country', None)
    htmls: list[str] = []
    for document, user_template_html in parts:
        if user_template_html:
            effective_lang = print_lang(user_template_html, lang)
        else:
            _, effective_lang = _resolve_template_and_lang(profile, lang, country)
        issuer = await build_issuer_context(organization, effective_lang)
        htmls.append(
            await run_sync_in_thread(
                partial(
                    render_document_html,
                    document,
                    profile,
                    lang,
                    issuer,
                    user_template_html,
                    page_size,
                    country,
                )
            )
        )
    return await run_sync_in_thread(lambda: _svc.render_merged_pdf(htmls))
