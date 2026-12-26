"""What a label's short code looks like, said once for both sides.

A short code is a prefix, a hyphen and a body: ``STM-2BWO``, ``B12-6UPR``.
The character class is shared, so the scanner recognises whatever the creation
schema accepts. The length limits differ on purpose: the creation limit is
short so the code fits the sticker, the recognition limit is wider so a row in
``label_pool`` made under an older cap still scans.

The hyphen keeps a label code apart from a plain barcode, which is digits
only (``BarcodeScanProvider``).
"""

import re

#: Prefix characters. The generator uppercases, so stored codes hold only the
#: upper half.
LABEL_PREFIX_CHARS = 'A-Za-z0-9'

#: Longest prefix this app will generate a code for.
LABEL_PREFIX_MAX_LENGTH = 5

#: Longest prefix the scanner will recognise — at least the above.
LABEL_CODE_PREFIX_MAX_LENGTH = 12

#: Longest body the scanner will recognise. The generator draws four.
LABEL_CODE_BODY_MAX_LENGTH = 12

#: Pydantic-side constraint on a prefix a caller may ask for.
LABEL_PREFIX_PATTERN = rf'^[{LABEL_PREFIX_CHARS}]+$'

#: Recognises a stored ``short_code``, for the provider chain and the legacy
#: scan service.
LABEL_CODE_PATTERN = re.compile(
    rf'^[A-Z0-9]{{1,{LABEL_CODE_PREFIX_MAX_LENGTH}}}'
    rf'-[A-Z0-9]{{1,{LABEL_CODE_BODY_MAX_LENGTH}}}$'
)

assert LABEL_CODE_PREFIX_MAX_LENGTH >= LABEL_PREFIX_MAX_LENGTH, (
    'the scanner must recognise every prefix the generator can produce'
)
