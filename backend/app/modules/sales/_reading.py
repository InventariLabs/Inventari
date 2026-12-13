"""Reading a customer's message, or a photograph of a list, with the AI connection.

One request shape and one parser for both: the model says who is ordering and what,
in the words of the message. Which product each name means is decided afterwards
(``_draft``), so the model is never shown the catalogue.

The connection test's probes send this same request and judge the answer with this
same parser.
"""

from __future__ import annotations

import io
from datetime import date
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from typing import Any
from uuid import UUID

from PIL import Image, ImageDraw, ImageFont, ImageOps
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import ServiceRejectionError
from app.core.public_api import core_api
from app.core.public_api.llm import (
    AiContractProbe,
    LlmContractError,
    LlmPurposeUnboundError,
    LlmRequest,
    LlmResponse,
    complete_json,
    read_json,
    unwrap_object,
)
from app.core.upload_validation import ImageUnreadableError, decode_image

TEXT_PURPOSE = 'sales.order_parse'
PHOTO_PURPOSE = 'sales.order_photo'

#: The bucket these calls are counted in against the organization's AI allowance.
_ACTION = 'sales_order_draft'

#: A phone photograph is scaled into this box before a model sees it.
_PHOTO_BOUND = (1600, 1600)

_QUANTUM = Decimal('0.001')
_MAX_QUANTITY = Decimal('999999999')

_INSTRUCTIONS = """\
A business received an order from one of its customers. Read {source} and report
what is being ordered, so a person can enter it into the order book.

Rules:
- Report only what is there. Never invent a line, a customer or a date.
- One entry in "lines" per thing ordered. Greetings, signatures, prices and
  earlier quoted messages are not lines.
- "written": the line as it appears, unchanged.
- "product": the name of the goods alone, in the language of the message and in
  its dictionary form, with no quantity, unit or packaging word.
- "quantity": the number ordered. Leave the key out when none is given.
- "customer_name" and "customer_email": who is ordering (the sender, never the
  recipient). "customer_reference": their own order number.
- "promised_date": the day they want the goods, as YYYY-MM-DD. Today is {today}.
- "note": anything else the seller has to know, such as delivery hours.
- Use an empty string for anything that is not there.

Respond with JSON only, in this shape:
{{"customer_name": "", "customer_email": "", "customer_reference": "",
"promised_date": "", "note": "",
"lines": [{{"written": "", "product": "", "quantity": 1}}]}}"""

# Flat and without unions, so that every provider's structured output accepts it.
_SCHEMA: dict[str, Any] = {
    'type': 'object',
    'properties': {
        'customer_name': {'type': 'string'},
        'customer_email': {'type': 'string'},
        'customer_reference': {'type': 'string'},
        'promised_date': {'type': 'string'},
        'note': {'type': 'string'},
        'lines': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'written': {'type': 'string'},
                    'product': {'type': 'string'},
                    'quantity': {'type': 'number'},
                },
                'required': ['written', 'product'],
            },
        },
    },
    'required': ['lines'],
}


class LineReading(BaseModel):
    """A line as the model read it."""

    written: str
    product: str
    quantity: Decimal | None = None


class OrderReading(BaseModel):
    """What a message orders, before any of it is matched to the books."""

    customer_name: str | None = None
    customer_email: str | None = None
    customer_reference: str | None = None
    promised_date: date | None = None
    note: str | None = None
    lines: list[LineReading] = Field(default_factory=list)


def _text(value: object) -> str | None:
    text = str(value).strip() if isinstance(value, str | int) else ''
    return text or None


def _quantity(value: object) -> Decimal | None:
    """A quantity an order line can hold, or None for the person to type."""
    try:
        number = Decimal(str(value).strip().replace(',', '.')).quantize(_QUANTUM)
    except InvalidOperation:
        return None
    return number if 0 < number <= _MAX_QUANTITY else None


def _day(value: object) -> date | None:
    try:
        return date.fromisoformat(str(value).strip())
    except ValueError:
        return None


def parse_reading(content: str) -> OrderReading:
    """The answer as an order, or ``LlmContractError``.

    A date or a quantity the model garbled is left empty for the person to fill;
    an answer with no list of lines at all is not an answer.
    """
    data = unwrap_object(read_json(content), known_fields=OrderReading.model_fields)
    if not isinstance(data.get('lines'), list):
        raise LlmContractError('The answer has no "lines" array')
    lines = []
    for entry in data['lines']:
        if not isinstance(entry, dict):
            continue
        written = _text(entry.get('written'))
        product = _text(entry.get('product'))
        if written is None and product is None:
            continue
        lines.append(
            {
                'written': written or product,
                'product': product or written,
                'quantity': _quantity(entry.get('quantity')),
            }
        )
    try:
        return OrderReading.model_validate(
            {
                'customer_name': _text(data.get('customer_name')),
                'customer_email': _text(data.get('customer_email')),
                'customer_reference': _text(data.get('customer_reference')),
                'promised_date': _day(data.get('promised_date')),
                'note': _text(data.get('note')),
                'lines': lines,
            }
        )
    except ValidationError as err:
        raise LlmContractError(str(err)) from err


def build_request(
    today: date, *, message: str | None = None, photo: bytes | None = None
) -> LlmRequest:
    """The request for a pasted *message* or a *photo* of a list."""
    source = 'the message below' if photo is None else 'the list in the photograph'
    prompt = _INSTRUCTIONS.format(source=source, today=f'{today:%A}, {today}')
    if message is not None:
        prompt = f'{prompt}\n\nMessage:\n<<<\n{message}\n>>>'
    return LlmRequest(
        prompt=prompt,
        images=[photo] if photo is not None else [],
        json_schema=_SCHEMA,
        temperature=0.2,
        max_tokens=8000,
        # Reasoning counts towards the answer's budget and can use all of it.
        disable_reasoning=True,
    )


def scale_photo(content: bytes) -> bytes:
    """The photograph turned upright and scaled for a model, as JPEG."""
    try:
        picture = ImageOps.exif_transpose(decode_image(content))
    except ImageUnreadableError as exc:
        raise ServiceRejectionError('image_unreadable') from exc
    if picture.mode not in ('RGB', 'L'):
        picture = picture.convert('RGB')
    picture.thumbnail(_PHOTO_BOUND, Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    picture.save(buffer, format='JPEG', quality=85)
    return buffer.getvalue()


async def read_order(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    *,
    message: str | None = None,
    photo: bytes | None = None,
) -> OrderReading:
    """Ask the connection bound for this kind of input what is being ordered.

    Raises:
        LlmPurposeUnboundError: no connection is bound to the purpose.
        ServiceRejectionError: the answer was unusable, or names nothing ordered.
    """
    purpose = TEXT_PURPOSE if photo is None else PHOTO_PURPOSE
    await core_api.ai_usage.enforce_limit_async(db, org_id, _ACTION)
    client = await core_api.llm.get_client_for_purpose_async(db, org_id, purpose)
    if client is None:
        raise LlmPurposeUnboundError(purpose)

    async def log(response: LlmResponse) -> None:
        await core_api.ai_usage.log_llm_usage_async(
            db=db,
            user_id=user_id,
            organization_id=org_id,
            response=response,
            action_type=_ACTION,
            client=client,
        )

    today = await core_api.organizations.today_async(db, org_id)
    try:
        reading, _ = await complete_json(
            client,
            build_request(today, message=message, photo=photo),
            validate=parse_reading,
            on_response=log,
        )
    except LlmContractError as exc:
        raise ServiceRejectionError('sales_message_not_understood') from exc
    if not reading.lines:
        raise ServiceRejectionError('sales_message_no_lines')
    return reading


_PROBE_DAY = date(2027, 1, 4)
_PROBE_LINES = ['Hello, for Friday please:', '12 x raspberry syrup', '3 honey']


@lru_cache(maxsize=1)
def reference_list() -> bytes:
    """A short order list, drawn here so the repository carries no photograph."""
    image = Image.new('RGB', (560, 260), (255, 255, 255))
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=34)
    for index, line in enumerate(_PROBE_LINES):
        draw.text((40, 40 + index * 60), line, fill=(0, 0, 0), font=font)
    buffer = io.BytesIO()
    image.save(buffer, format='JPEG', quality=92)
    return buffer.getvalue()


def _validate_probe(content: str) -> OrderReading:
    reading = parse_reading(content)
    if not reading.lines:
        raise ValueError('NO_LINES')
    return reading


text_probe = AiContractProbe(
    build_request=lambda: build_request(_PROBE_DAY, message='\n'.join(_PROBE_LINES)),
    validate=_validate_probe,
)

photo_probe = AiContractProbe(
    build_request=lambda: build_request(_PROBE_DAY, photo=reference_list()),
    validate=_validate_probe,
)
