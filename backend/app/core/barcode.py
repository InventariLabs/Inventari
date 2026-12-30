"""Barcode normalization: numeric codes are stored as EAN-13 / GTIN-13."""

import re

# Matches a string that is purely numeric and 8–14 digits long.
_NUMERIC_BARCODE = re.compile(r'^\d{8,14}$')

#: Whitespace between the groups of a printed number (``590 1234 567890``).
_WHITESPACE = re.compile(r'\s+')

#: The same, with the hyphens a book prints between the groups of its ISBN.
_SPACES_AND_HYPHENS = re.compile(r'[\s-]+')

#: Characters a scanned code may carry. The scan registry and the product save
#: share this class, so a saved code scans back.
SCAN_CODE_PATTERN = re.compile(r'^[\w\-.:/?=&%#+@ ]+$')

#: Width of a product's barcode column (``String(50)``).
PRODUCT_CODE_MAX_LENGTH = 50

#: GS1 prefix of the codes Inventari makes. 20–29 is restricted circulation,
#: never a manufacturer's GTIN; 20 is the one no country gives a meaning
#: (shops print weight and price into 21–29).
INTERNAL_EAN_PREFIX = '20'

#: GS1 prefixes a company assigns for itself (02, 04, 20–29): not globally
#: unique, so a shared product database cannot answer for them.
RESTRICTED_CIRCULATION_PREFIXES = ('02', '04') + tuple(
    str(prefix) for prefix in range(20, 30)
)


def is_restricted_circulation(code: str | None) -> bool:
    """Whether *code* is a GS1 restricted-circulation number: a GTIN-13 prefixed
    02, 04 or 20–29, or a GTIN-8 beginning 0 or 2. Such a code must not be looked
    up in a shared product database.

    Read as printed, since the GTIN-13 form hides a GTIN-8's mark behind zeroes;
    a GTIN-14 has an indicator digit in front, shifting the mark one place.
    """
    if code is None:
        return False
    digits = code.strip()
    if not digits.isdigit():
        return False

    if len(digits) == 14:
        digits = digits[1:]

    if len(digits) == 8:
        return digits[0] in '02'
    if len(digits) == 13 and digits.startswith('00000'):
        return digits[5] in '02'

    canonical = normalize_barcode(digits)
    return canonical is not None and canonical[:2] in RESTRICTED_CIRCULATION_PREFIXES


def gtin_check_digit(body: str) -> str:
    """The GS1 mod-10 check digit completing *body* (all digits), for EAN-8, UPC-A,
    EAN-13 and GTIN-14.
    """
    total = sum(
        int(ch) * (3 if i % 2 == 0 else 1) for i, ch in enumerate(reversed(body))
    )
    return str((10 - total % 10) % 10)


def validate_checksum(barcode: str | None) -> bool:
    """Validate the GTIN mod-10 checksum of an 8/12/13/14-digit barcode.

    True for anything else, so internal codes are not rejected.
    """
    if not barcode or not barcode.isdigit() or len(barcode) not in (8, 12, 13, 14):
        return True  # not a GTIN — leave internal/odd-length codes alone
    return gtin_check_digit(barcode[:-1]) == barcode[-1]


def is_carton_gtin(code: str | None) -> bool:
    """Whether *code* is a GTIN-14 naming no single product: indicator 1–8 is a
    pack, 9 a variable-measure item (0 only pads). Never offered as a product's
    barcode.
    """
    if code is None or len(code) != 14 or not (code.isascii() and code.isdigit()):
        return False
    return code[0] != '0' and gtin_check_digit(code[:-1]) == code[-1]


def fold_hyphens(code: str) -> str:
    """A hyphenated ISBN-13 (``978-83-7578-063-5``) as the barcode under it.

    Only thirteen digits with a correct check digit lose their hyphens: any
    other code, ``LOT-2026-A`` among them, comes back as given.
    """
    if '-' not in code:
        return code
    digits = _SPACES_AND_HYPHENS.sub('', code)
    if len(digits) == 13 and digits.isascii() and digits.isdigit():
        if validate_checksum(digits):
            return digits
    return code


def normalize_barcode(barcode: str | None) -> str | None:
    """Normalize a barcode to a canonical format.

    - Strips whitespace
    - Hyphenated ISBN-13 → its digits (:func:`fold_hyphens`)
    - UPC-A (12 digits) → EAN-13 via zero-padding
    - EAN-8 (8 digits) → EAN-13 via zero-padding
    - EAN-13 / GTIN-13 pass through unchanged
    - Non-numeric barcodes pass through unchanged (e.g. internal codes)
    """
    if barcode is None:
        return None

    cleaned = fold_hyphens(barcode.strip())
    if not cleaned:
        return None

    # Only GTIN lengths drop inner spaces; "LOT 2026 A" keeps them.
    compact = _WHITESPACE.sub('', cleaned)
    if compact.isdigit() and len(compact) in (8, 12, 13, 14):
        cleaned = compact

    # Only normalize purely numeric barcodes
    if not _NUMERIC_BARCODE.match(cleaned):
        return cleaned

    # UPC-A (12 digits) → EAN-13: prepend leading zero
    if len(cleaned) == 12:
        return cleaned.zfill(13)

    # Without this an EAN-8 and its EAN-13 form make duplicate items.
    if len(cleaned) == 8:
        return cleaned.zfill(13)

    return cleaned


def normalize_product_code(code: str | None) -> str | None:
    """The code a product would save, or ``None`` when it cannot carry one.

    The scan screen offers an unknown code for adding exactly when this answers,
    so offer and save agree.
    """
    normalized = normalize_barcode(code)
    if normalized is None or len(normalized) > PRODUCT_CODE_MAX_LENGTH:
        return None
    if not SCAN_CODE_PATTERN.match(normalized):
        return None
    return normalized
