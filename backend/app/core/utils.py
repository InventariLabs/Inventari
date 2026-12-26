import re
from datetime import date, datetime
from typing import Any
from urllib.parse import quote

from fastapi.responses import Response
from sqlalchemy.orm.attributes import instance_state


def pick_by_lang[T](
    lang: str,
    en: T,
    pl: T | None = None,
    de: T | None = None,
    fr: T | None = None,
    es: T | None = None,
    pt: T | None = None,
) -> T:
    """Pick the *lang* variant of a value, falling back to English.

    Matches by prefix (``pl``, ``pl-PL``, ``pl_PL``). A missing **or empty**
    variant falls back to *en*, since ``PdfServiceBase`` declares ``labels_pl``
    and friends as ``{}``.
    """
    for prefix, variant in (
        ('pl', pl),
        ('de', de),
        ('fr', fr),
        ('es', es),
        ('pt', pt),
    ):
        if lang.startswith(prefix):
            return variant if variant else en
    return en


def safe_get_loaded_attr(
    obj: Any, attr_name: str, nested_attr: str | None = None
) -> Any:
    """Get attribute without triggering SQLAlchemy lazy-load if not loaded."""
    if obj is None:
        return None
    state = instance_state(obj)
    if attr_name not in state.unloaded:
        val = getattr(obj, attr_name, None)
        if val is not None and nested_attr is not None:
            return safe_get_loaded_attr(val, nested_attr)
        return val
    return None


def isoformat_or_none(value: date | datetime | None) -> str | None:
    """ISO-8601 string for *value*, or ``None`` when it is unset."""
    return value.isoformat() if value is not None else None


def strip_html(text: str | None) -> str | None:
    if not text:
        return text
    clean = re.compile('<.*?>')
    return re.sub(clean, '', text).strip()


def content_disposition(
    display_name: str | None, disposition: str = 'attachment'
) -> str:
    """Build a ``Content-Disposition`` value that survives the name it carries.

    The name is the uploader's: a quote or CR/LF in it could end the parameter or
    the header. RFC 6266/5987: an ASCII ``filename`` with awkward characters
    replaced, plus ``filename*`` in percent-encoded UTF-8.
    """
    if not display_name:
        return disposition

    ascii_fallback = (
        ''.join(
            ch if 32 <= ord(ch) < 127 and ch not in '"\\' else '_'
            for ch in display_name
        ).strip()
        or 'download'
    )
    encoded = quote(display_name, safe='')
    return f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded}'


def build_pdf_response(pdf_bytes: bytes, filename: str) -> Response:
    return Response(
        content=pdf_bytes,
        media_type='application/pdf',
        headers={
            'Content-Disposition': content_disposition(filename),
            'Content-Length': str(len(pdf_bytes)),
        },
    )


def sanitize_filename(number: str, prefix: str = 'document') -> str:
    safe_number = number.replace('/', '-').replace(' ', '_')
    return f'{prefix}_{safe_number}.pdf'
