"""Single source of truth for document type groupings and predicates.

Other files MUST import from here instead of defining ad-hoc sets.

Canonical types: IN, OUT, INT, INTERNAL_IN, INTERNAL_OUT, CORRECTION, ADJUSTMENT, SCRAP.
Legacy Polish codes: PZ (→IN), WZ (→OUT), MM (→INT), PW (→INTERNAL_IN), RW
(→INTERNAL_OUT); those spellings belong only in the ``PL Magazyn`` labels and ``PL PZ``
layout.
"""

from __future__ import annotations

from app.core.exceptions import ServiceRejectionError

# ---------------------------------------------------------------------------
# Canonical type constants
# ---------------------------------------------------------------------------

IN = 'IN'
OUT = 'OUT'
INT = 'INT'
INTERNAL_IN = 'INTERNAL_IN'
INTERNAL_OUT = 'INTERNAL_OUT'
CORRECTION = 'CORRECTION'
ADJUSTMENT = 'ADJUSTMENT'
SCRAP = 'SCRAP'

ALL_TYPES: set[str] = {
    IN,
    OUT,
    INT,
    INTERNAL_IN,
    INTERNAL_OUT,
    CORRECTION,
    ADJUSTMENT,
    SCRAP,
}

#: The types "Undo" reverses. A mistake in a correction or stock take, which restate a
#: difference, takes another document.
UNDOABLE_TYPES: frozenset[str] = frozenset(
    {IN, INTERNAL_IN, OUT, INTERNAL_OUT, INT, SCRAP}
)

# ---------------------------------------------------------------------------
# Legacy code mapping (Polish warehouse codes → international)
# ---------------------------------------------------------------------------

LEGACY_MAP: dict[str, str] = {
    'PZ': IN,
    'WZ': OUT,
    'MM': INT,
    'PW': INTERNAL_IN,
    'RW': INTERNAL_OUT,
}


def normalize(doc_type: str) -> str:
    """Translate legacy codes to canonical. Uppercases input."""
    return LEGACY_MAP.get(doc_type.upper(), doc_type.upper())


# ---------------------------------------------------------------------------
# Short codes — what a document number writes for its type
# ---------------------------------------------------------------------------

#: The short, country-neutral code ``{TYPE}`` writes in a number, the same in every
#: language, so ``OUT/2026/001`` does not match ``INTERNAL_OUT/2026/001``. Polish
#: paperwork codes live in ``PL Magazyn`` type labels (``{TYPE_LABEL}``).
SHORT_CODES: dict[str, str] = {
    IN: 'IN',
    OUT: 'OUT',
    INT: 'INT',
    INTERNAL_IN: 'IR',
    INTERNAL_OUT: 'II',
    CORRECTION: 'COR',
    ADJUSTMENT: 'ADJ',
    SCRAP: 'SCR',
}


def short_code(doc_type: str) -> str:
    """The short code for *doc_type*.

    Legacy spellings answer with their canonical code. An unknown value is kept:
    purchase orders (``PO``) and production runs (``PR``) number through the same engine
    with codes of their own.
    """
    return SHORT_CODES.get(normalize(doc_type), doc_type)


# ---------------------------------------------------------------------------
# Classification predicates — prefer these over raw set membership
# ---------------------------------------------------------------------------


def is_receipt(t: str) -> bool:
    """Goods coming in: IN, INTERNAL_IN (and legacy PZ, PW)."""
    return t in _RECEIPT


def is_dispatch(t: str) -> bool:
    """Goods going out: OUT, INTERNAL_OUT (and legacy WZ, RW)."""
    return t in _DISPATCH


def is_transfer(t: str) -> bool:
    """Internal transfer between locations: INT (and legacy MM)."""
    return t in _TRANSFER


def is_correction(t: str) -> bool:
    """Post-completion correction document."""
    return t == CORRECTION


def is_adjustment(t: str) -> bool:
    """Stock-take / physical inventory adjustment."""
    return t == ADJUSTMENT


def is_scrap(t: str) -> bool:
    """Scrapped / destroyed items."""
    return t == SCRAP


def is_external_in(t: str) -> bool:
    """Receipt from an external partner. Excludes INTERNAL_IN."""
    return t in {IN, 'PZ'}


def is_internal_in(t: str) -> bool:
    """Internal production receipt (no external partner)."""
    return t == INTERNAL_IN


def is_external_out(t: str) -> bool:
    """Dispatch to an external partner. Excludes INTERNAL_OUT."""
    return t in {OUT, 'WZ'}


def is_internal_out(t: str) -> bool:
    """Internal consumption / issue (no external partner)."""
    return t == INTERNAL_OUT


# ---------------------------------------------------------------------------
# Grouping predicates — used by validators and business rules
# ---------------------------------------------------------------------------


def carries_value(t: str) -> bool:
    """Documents whose lines carry price and VAT: goods coming in or going out, from a
    partner or between the organization's own shelves.

    A transfer, correction or scrap asks for no price, so neither form nor printout
    offers one (frontend ``showsDocumentValue``). A value already stored is kept and
    listed.
    """
    return is_receipt(t) or is_dispatch(t)


def requires_target(t: str) -> bool:
    """Documents that must have a target (receiving) location."""
    return t in _REQUIRES_TARGET


def requires_source(t: str) -> bool:
    """Documents that must have a source (dispatch) location."""
    return t in _REQUIRES_SOURCE


def requires_partner(t: str) -> bool:
    """Documents that require an external partner (supplier/customer)."""
    return t in {IN, OUT}


def requires_stock_row(t: str) -> bool:
    """Documents whose lines must name a stock record, not just a product.

    They take goods off a named shelf and executors move stock by record. Without one a
    scrap would complete with the goods still on the shelf.
    """
    return t in _REQUIRES_STOCK_ROW


def allows_negative_quantity(t: str) -> bool:
    """Types whose lines may carry a quantity of zero or less.

    Only a correction may, its lines being deltas. Elsewhere screen totals ("Plan",
    "received X of Y", pick and receive counters) are plain sums, so a negative row
    makes an incomplete receipt read complete. The rule lives here for any line writer
    to ask.
    """
    return is_correction(t)


def is_backorder_eligible(t: str) -> bool:
    """Types that can spawn a backorder document on shortage."""
    return t in {IN, OUT, INT, INTERNAL_IN}


def is_return_eligible(t: str) -> bool:
    """Types that support return-document creation."""
    return t in {IN, OUT, INT}


def return_type(t: str) -> str:
    """Map original document type to its return document type."""
    return _RETURN_TYPE_MAP[t]


def needs_quant_reservation(t: str) -> bool:
    """Types that reserve stock on confirmation."""
    return t in _NEEDS_QUANT_RESERVATION


# Correction sign: determines direction of stock delta when correcting
# a document of this type. +1 = receipt-like (delta applied as-is),
# -1 = dispatch-like (delta inverted).


def correction_sign(original_type: str) -> int:
    """Return +1 for receipt-like originals, -1 for dispatch-like.

    Raises ValueError for unknown types.
    """
    if original_type in _RECEIPT_LIKE:
        return 1
    if original_type in _DISPATCH_LIKE:
        return -1
    raise ServiceRejectionError('document_correction_type_not_correctable')


# ---------------------------------------------------------------------------
# Internal sets (private) — use predicates above instead
# ---------------------------------------------------------------------------

_RECEIPT = {IN, INTERNAL_IN, 'PZ', 'PW'}
_DISPATCH = {OUT, INTERNAL_OUT, 'WZ', 'RW'}
_TRANSFER = {INT, 'MM'}

# For correction sign (transfers count as receipt-like). A scrap takes goods off like a
# dispatch, so less scrapped puts them back. An adjustment is in neither: a mistake in
# one is a new adjustment.
_RECEIPT_LIKE = {IN, 'PZ', INTERNAL_IN, 'PW', INT, 'MM'}
_DISPATCH_LIKE = {OUT, 'WZ', INTERNAL_OUT, 'RW', SCRAP}

# Location requirements (includes legacy codes)
_REQUIRES_TARGET = {IN, INT, INTERNAL_IN, 'PZ', 'MM', 'PW'}
# A write-off names its source shelf so the person sees what is about to leave; the
# line's stock record must agree with it at confirmation.
_REQUIRES_SOURCE = {OUT, INT, INTERNAL_OUT, SCRAP, 'WZ', 'MM', 'RW'}

# Lines that must name a stock record (see requires_stock_row).
_REQUIRES_STOCK_ROW = {OUT, INTERNAL_OUT, INT, SCRAP, 'WZ', 'MM', 'RW'}

# Stock reservation on confirmation
_NEEDS_QUANT_RESERVATION = {OUT, 'WZ', INTERNAL_OUT, SCRAP, INT, 'MM', 'RW'}

# Return document type mapping
_RETURN_TYPE_MAP: dict[str, str] = {
    IN: OUT,
    OUT: IN,
    INT: INT,
}
