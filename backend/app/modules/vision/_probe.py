"""The contract probe for ``vision.extract``.

The connection test sends it to learn whether a model can do the job, not whether its
API key is valid. The request is built by the helper production uses and judged by the
same parser.

The reference label is drawn in-process: no binary file in the repository, no question
about where a photograph came from.
"""

from __future__ import annotations

import io
import re
from datetime import date
from functools import lru_cache
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from app.core.public_api.llm import AiContractProbe, LlmRequest, parse_into

from ._text_norm import normalise_text
from .schemas import VisionExtractResult

# Mundane on purpose: the probe tests the shape of the answer, not the difficulty of the
# reading.
_LABEL_LINES = [
    'OAT DRINK',
    'Barista Edition',
    '1 L',
    'Best before: 2027-01-31',
]

#: What the drawn label says, keyed by the field that should carry it.
#:
#: ``brand`` is absent: nothing on the label is recognisable as a manufacturer ("Barista
#: Edition" is a variant name), and a field whose truth the picture does not carry
#: cannot be scored. Brand is scored on real photographs, in the corpus matrix.
_EXPECTED: dict[str, str] = {
    'name': 'OAT DRINK',
    'weight': '1 L',
    'expiry_date': '2027-01-31',
}

_WIDTH = 560
_HEIGHT = 300


@lru_cache(maxsize=1)
def reference_label() -> bytes:
    """A synthetic product label, rendered once per process."""
    image = Image.new('RGB', (_WIDTH, _HEIGHT), (255, 255, 255))
    draw = ImageDraw.Draw(image)
    draw.rectangle([(8, 8), (_WIDTH - 9, _HEIGHT - 9)], outline=(0, 0, 0), width=3)

    title_font = ImageFont.load_default(size=46)
    body_font = ImageFont.load_default(size=30)

    y = 48
    for index, line in enumerate(_LABEL_LINES):
        font = title_font if index == 0 else body_font
        draw.text((40, y), line, fill=(0, 0, 0), font=font)
        y += 62 if index == 0 else 48

    buffer = io.BytesIO()
    image.save(buffer, format='JPEG', quality=92)
    return buffer.getvalue()


def build_probe_request() -> LlmRequest:
    """The production extract request, pointed at the reference label.

    Core renders the shape from the schema, so a field added to the label model is in
    the probe too.
    """
    from app.core.public_api.llm import build_shape_prompt

    from .service import _INSTRUCTIONS

    return LlmRequest(
        prompt=f'{_INSTRUCTIONS}\n\n{build_shape_prompt(VisionExtractResult)}',
        images=[reference_label()],
        json_schema=VisionExtractResult.model_json_schema(),
        temperature=0.2,
        # The same two values as ``extract_from_images``, or the probe tests a different
        # call. With reasoning on or a small budget, a reasoning model spends every
        # token thinking and answers with nothing: qwen3-vl:8b needs 2162 completion
        # tokens for this label.
        max_tokens=8000,
        disable_reasoning=True,
    )


def _same_text(expected: str, read: str) -> bool:
    """Case, spacing and typography are the model's to choose; the words are not."""
    return normalise_text(expected) == normalise_text(read)


def _contains_text(expected: str, read: str) -> bool:
    """A fuller reading is not a misreading, and a fragment is not a reading.

    A model that answers 'OAT DRINK Barista Edition' read the name line 'OAT DRINK' and
    then some. Containment runs one way: the expected name has to appear inside what the
    model read, so 'OAT' alone is a miss.
    """
    return normalise_text(expected) in normalise_text(read)


def _same_date(expected: str, read: str) -> bool:
    """A date is the day it names, however it is spelled.

    The field asks for YYYY-MM-DD, but "31 January 2027" is the same answer, and
    reporting it as a misreading would teach people to discount the reading column.
    """
    wanted = date.fromisoformat(expected)
    text = read.strip()
    for pattern, order in (
        (r'^(\d{4})-(\d{2})-(\d{2})$', 'ymd'),
        (r'^(\d{2})[./](\d{2})[./](\d{4})$', 'dmy'),
    ):
        match = re.match(pattern, text)
        if match:
            parts = [int(group) for group in match.groups()]
            year, month, day = parts if order == 'ymd' else parts[::-1]
            return date(year, month, day) == wanted
    months = {
        name.casefold(): number
        for number, name in enumerate(
            (
                'January',
                'February',
                'March',
                'April',
                'May',
                'June',
                'July',
                'August',
                'September',
                'October',
                'November',
                'December',
            ),
            start=1,
        )
    }
    match = re.match(r'^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$', text)
    if match and match.group(2).casefold() in months:
        return (
            date(
                int(match.group(3)),
                months[match.group(2).casefold()],
                int(match.group(1)),
            )
            == wanted
        )
    return False


def _same_quantity(expected: str, read: str) -> bool:
    """One litre is one litre, written 1 L, 1l, 1.0 L or 1000 ml."""
    units = {'l': 1000.0, 'litre': 1000.0, 'liter': 1000.0, 'ml': 1.0}

    def parse(value: str) -> float | None:
        match = re.match(r'^\s*([\d.,]+)\s*([a-zA-Z]+)\s*$', value.replace(',', '.'))
        if not match:
            return None
        unit = match.group(2).casefold().rstrip('s')
        if unit not in units:
            return None
        return float(match.group(1)) * units[unit]

    left, right = parse(expected), parse(read)
    if left is None or right is None:
        return _same_text(expected, read)
    return abs(left - right) < 0.001


_COMPARE = {
    'name': _contains_text,
    'expiry_date': _same_date,
    'weight': _same_quantity,
}


def read_back(parsed: Any) -> dict[str, Any]:
    """What the model made of the reference label, field by field.

    It does not decide the verdict: a model that answers in the agreed shape has
    satisfied the contract. Whether it also read the picture is a second answer, for the
    person choosing a model.
    """
    fields = {}
    for field, expected in _EXPECTED.items():
        read = getattr(parsed, field, None)
        matches = (
            _COMPARE.get(field, _same_text)(expected, read)
            if isinstance(read, str) and read.strip()
            else False
        )
        fields[field] = {'expected': expected, 'read': read, 'matches': matches}
    return {
        'fields': fields,
        'matched': sum(1 for entry in fields.values() if entry['matches']),
        'of': len(fields),
    }


probe = AiContractProbe(
    build_request=build_probe_request,
    validate=lambda content: parse_into(VisionExtractResult, content),
    read_back=read_back,
)
