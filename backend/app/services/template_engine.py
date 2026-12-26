"""Shared Jinja2 sandboxed template engine for user-authored document templates."""

from __future__ import annotations

import re
import secrets
from html import escape as html_escape
from pathlib import Path
from typing import Any

import nh3
from jinja2 import BaseLoader, ChainableUndefined, sandbox

from app.core.exceptions import (
    ServiceRejectionError,
    template_error_line,
    template_problem,
)
from app.core.logging import get_logger
from app.services.pdf_utils import register_pdf_filters

logger = get_logger(__name__)

_ALLOWED_TAGS = {
    'a',
    'abbr',
    'address',
    'article',
    'aside',
    'b',
    'bdi',
    'bdo',
    'blockquote',
    'br',
    'caption',
    'cite',
    'code',
    'col',
    'colgroup',
    'dd',
    'del',
    'details',
    'dfn',
    'div',
    'dl',
    'dt',
    'em',
    'figcaption',
    'figure',
    'footer',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'header',
    'hgroup',
    'hr',
    'i',
    'img',
    'ins',
    'kbd',
    'li',
    'main',
    'mark',
    'nav',
    'ol',
    'p',
    'pre',
    'q',
    'rp',
    'rt',
    'ruby',
    's',
    'samp',
    'section',
    'small',
    'span',
    'strong',
    'sub',
    'summary',
    'sup',
    'table',
    'tbody',
    'td',
    'tfoot',
    'th',
    'thead',
    'time',
    'tr',
    'u',
    'ul',
    'var',
    'wbr',
    # The built-in layouts style the printout with <style>. Its CSS passes through,
    # as in the style attribute; WeasyPrint's data-only fetcher keeps it inside.
    'style',
}

_ALLOWED_ATTRIBUTES = {
    '*': {'class', 'id', 'style', 'title', 'lang', 'dir'},
    'a': {'href', 'target'},
    'img': {'src', 'alt', 'width', 'height', 'loading'},
    'td': {'colspan', 'rowspan'},
    'th': {'colspan', 'rowspan', 'scope'},
    'ol': {'start', 'type'},
    'time': {'datetime'},
    'col': {'span'},
    'colgroup': {'span'},
    'del': {'cite', 'datetime'},
    'ins': {'cite', 'datetime'},
    'blockquote': {'cite'},
    'q': {'cite'},
}


#: A document-shaped template keeps its shell: a fragment sanitizer would strip
#: ``<!DOCTYPE>``, ``<html>``, ``<head>`` and ``<body>`` and drop the browser into
#: quirks mode. The document pass cleans head and body as fragments and re-wraps
#: them with allowlisted attributes only (no ``<body onload>``).
_DOCUMENT_HEAD_TAGS = {'meta', 'title'}

_DOCUMENT_HEAD_ATTRIBUTES = {
    'meta': {'charset', 'http-equiv', 'content', 'name'},
}

_HTML_OPEN_ATTRIBUTES = {'lang', 'dir'}

_LEADING_DOCTYPE_RE = re.compile(r'\s*(<!DOCTYPE[^>]*>)', re.IGNORECASE)
_HTML_OPEN_RE = re.compile(r'<html\b([^>]*)>', re.IGNORECASE)
_HEAD_SPAN_RE = re.compile(r'<head\b[^>]*>(.*?)</head\s*>', re.IGNORECASE | re.DOTALL)
_BODY_SPAN_RE = re.compile(r'<body\b([^>]*)>(.*)</body\s*>', re.IGNORECASE | re.DOTALL)
_CLOSE_HTML_RE = re.compile(r'\s*</html\s*>')
_ATTRIBUTE_RE = re.compile(
    r'([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')'
)


#: ``data:`` is allowed only as an image in ``<img src>`` (printed codes, the
#: logo), which never executes; a link could open a ``data:text/html`` document.
_DATA_IMAGE_RE = re.compile(
    r'data:image/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]*'
)

#: Only these hold URLs; elsewhere "Data:" is text (Polish for date). nh3 checks
#: the scheme of ``href`` and ``src`` but not of ``cite``.
_URL_ATTRIBUTES = {'href', 'src', 'cite'}

#: URL parsers drop these from inside a scheme (``da\nta:`` is ``data:``).
_URL_NOISE_RE = re.compile(r'[\x00-\x20]')

_URL_SCHEMES = set(nh3.ALLOWED_URL_SCHEMES) | {'data'}


def _only_data_images_in_img_src(tag: str, attribute: str, value: str) -> str | None:
    """Keep ``data:`` only on an image's ``src``."""
    if attribute not in _URL_ATTRIBUTES:
        return value
    if _URL_NOISE_RE.sub('', value).lower().startswith('data:') and not (
        tag == 'img' and attribute == 'src' and _DATA_IMAGE_RE.fullmatch(value)
    ):
        return None
    return value


def _nh3_clean(
    html: str,
    *,
    tags: set[str],
    attributes: dict[str, set[str]],
) -> str:
    """One cleaning pass with the shared policy options."""
    return nh3.clean(
        html,
        tags=tags,
        attributes=attributes,
        url_schemes=_URL_SCHEMES,
        attribute_filter=_only_data_images_in_img_src,
        # 'style' deliberately NOT here — it is an allowed tag (see
        # _ALLOWED_TAGS); ammonia panics when a tag is in both lists.
        clean_content_tags={'script', 'noscript'},
        link_rel='noopener noreferrer',
    )


def _reopen_tag(tag: str, raw_attributes: str, allowed: set[str]) -> str:
    """Re-emit a wrapper tag with only the attributes it may carry."""
    kept: list[str] = []
    for match in _ATTRIBUTE_RE.finditer(raw_attributes):
        name = match.group(1).lower()
        value = match.group(2) if match.group(2) is not None else match.group(3)
        if name in allowed:
            kept.append(f'{name}="{html_escape(value, quote=True)}"')
    joined = f' {" ".join(kept)}' if kept else ''
    return f'<{tag}{joined}>'


def _sanitize_document(html: str, doctype: str | None) -> str:
    """Clean a full document and hand back a full document.

    The head is cleaned too (plus ``meta``/``title``): the protocol endpoint
    serves this as a page of its own. Markup between or after the shell's parts is
    dropped or cleaned, since browsers fold it back in.
    """
    body = _BODY_SPAN_RE.search(html)
    if not body:
        cleaned = _nh3_clean(html, tags=_ALLOWED_TAGS, attributes=_ALLOWED_ATTRIBUTES)
        return f'{doctype}\n{cleaned}' if doctype else cleaned

    before_body = html[: body.start()]
    head = _HEAD_SPAN_RE.search(before_body)
    html_open = _HTML_OPEN_RE.search(before_body)

    head_attributes = dict(_ALLOWED_ATTRIBUTES)
    head_attributes.update(_DOCUMENT_HEAD_ATTRIBUTES)

    parts: list[str] = []
    if doctype:
        parts.append(doctype)
    if html_open:
        parts.append(_reopen_tag('html', html_open.group(1), _HTML_OPEN_ATTRIBUTES))
    if head:
        parts.append('<head>')
        parts.append(
            _nh3_clean(
                head.group(1),
                tags=_ALLOWED_TAGS | _DOCUMENT_HEAD_TAGS,
                attributes=head_attributes,
            )
        )
        parts.append('</head>')
    parts.append(_reopen_tag('body', body.group(1), _ALLOWED_ATTRIBUTES['*']))
    parts.append(
        _nh3_clean(body.group(2), tags=_ALLOWED_TAGS, attributes=_ALLOWED_ATTRIBUTES)
    )
    parts.append('</body>')

    remainder = html[body.end() :]
    close_html = _CLOSE_HTML_RE.match(remainder)
    if close_html:
        parts.append('</html>')
        extra = remainder[close_html.end() :]
    else:
        extra = remainder
    if extra.strip():
        cleaned_extra = _nh3_clean(
            extra, tags=_ALLOWED_TAGS, attributes=_ALLOWED_ATTRIBUTES
        )
        if cleaned_extra.strip():
            parts.append(cleaned_extra)

    return '\n'.join(part for part in parts if part)


def sanitize_html(body_html: str) -> str:
    """Strip dangerous tags and attributes from user-authored HTML with nh3.

    Jinja spans are protected and restored verbatim, or nh3 would escape ``>``
    inside them; the sandboxed engine is their boundary. This also keeps
    ``{% include %}`` for ``inline_includes``, which runs after cleaning.

    Document-shaped input (``<!DOCTYPE>`` or ``<body>``) returns a document.
    """
    protected, spans = _stash_jinja_spans(body_html)
    doctype = _LEADING_DOCTYPE_RE.match(protected)
    if doctype or _BODY_SPAN_RE.search(protected):
        cleaned = _sanitize_document(
            protected[doctype.end() :] if doctype else protected,
            doctype.group(1) if doctype else None,
        )
    else:
        cleaned = _nh3_clean(
            protected, tags=_ALLOWED_TAGS, attributes=_ALLOWED_ATTRIBUTES
        )
    for token, original in spans:
        cleaned = cleaned.replace(token, original)
    return cleaned


#: A Jinja construct that must survive sanitization byte-for-byte.
_JINJA_SPAN_RE = re.compile(r'\{%(?:.*?)%\}|{{(?:.*?)}}|{#(?:.*?)#}', re.DOTALL)


def _stash_jinja_spans(body_html: str) -> tuple[str, list[tuple[str, str]]]:
    """Replace Jinja spans with per-call salted tokens so nh3 leaves them alone.

    Tokens inside content nh3 removes (``<script>``) are never restored.
    """
    salt = secrets.token_hex(4)
    spans: list[tuple[str, str]] = []

    def _stash(match: re.Match[str]) -> str:
        token = f'__JINJA{salt}{len(spans)}__'
        spans.append((token, match.group(0)))
        return token

    return _JINJA_SPAN_RE.sub(_stash, body_html), spans


def _absorb(self: Any, *_args: Any, **_kwargs: Any) -> Any:
    return self


def _never_less(self: Any, _other: Any) -> bool:
    return False


# A value the check run was not given: attributes, calls, arithmetic and
# comparisons on it give a missing value instead of failing, so the whole layout
# is checked. Built with ``type`` because Jinja types its operators as raising.
_MissingValue = type(
    '_MissingValue',
    (ChainableUndefined,),
    {
        '__slots__': (),
        **dict.fromkeys(
            (
                '__add__',
                '__radd__',
                '__sub__',
                '__rsub__',
                '__mul__',
                '__rmul__',
                '__truediv__',
                '__rtruediv__',
                '__floordiv__',
                '__rfloordiv__',
                '__mod__',
                '__rmod__',
                '__pow__',
                '__rpow__',
                '__pos__',
                '__neg__',
                '__abs__',
                '__round__',
                '__call__',
            ),
            _absorb,
        ),
        **dict.fromkeys(('__lt__', '__le__', '__gt__', '__ge__'), _never_less),
        '__int__': lambda self: 0,
        '__float__': lambda self: 0.0,
    },
)


def _print_none_as_empty(value: Any) -> Any:
    return '' if value is None else value


class TemplateEngine:
    """Shared Jinja2 sandboxed template engine for user-authored document templates."""

    def __init__(self, templates_dir: Path | None = None) -> None:
        # Includes resolve from the family's directory, then the shared partials.
        from app.core.pdf_base_service import print_template_loader

        # The core partials resolve even without a family directory.
        loader: BaseLoader = print_template_loader(templates_dir)
        self._env = sandbox.SandboxedEnvironment(
            loader=loader,
            autoescape=True,
            # An empty value prints nothing, not "None".
            finalize=_print_none_as_empty,
        )
        register_pdf_filters(self._env)

    def inline_includes(self, body_html: str, partials: dict[str, str]) -> str:
        """Resolve all {% include 'path' %} → inline HTML. Called at save time."""
        result = body_html
        include_pattern = re.compile(
            r"\{%\s*include\s+['\"]([^'\"]+)['\"]\s*%\}",
            re.IGNORECASE,
        )
        max_iterations = 10
        for _ in range(max_iterations):
            match = include_pattern.search(result)
            if not match:
                break
            path = match.group(1).strip()
            partial_html = partials.get(path)
            if partial_html is None:
                logger.warning('Template include not found in partials: %s', path)
                result = result[: match.start()] + result[match.end() :]
            else:
                result = result[: match.start()] + partial_html + result[match.end() :]
        return result

    def check_renders(
        self, body_html: str, context: dict[str, Any] | None = None
    ) -> None:
        """Refuse a body that cannot be compiled or rendered, naming its line.

        Run on every save, as a print would render it, on the module's example
        ``context``; missing values do not fail, so every line runs. What fails is
        the layout's own: syntax, an unknown filter, a missing partial,
        ``{{ 'a' + 1 }}``.
        """
        try:
            checking = self._env.overlay(undefined=_MissingValue)
            checking.from_string(body_html).render(**(context or {}))
        except Exception as exc:
            raise ServiceRejectionError(
                'template_not_saved_syntax',
                line=template_error_line(exc),
                problem=template_problem(exc),
            ) from exc

    def render(self, body_html: str | None, context: dict[str, Any]) -> str:
        """Render with sandboxed Jinja2, then sanitize; empty for a None body.

        The *output* is sanitized, not the source: cleaning the source moves Jinja
        out of table context. ``{% include %}`` resolves from the filesystem when
        a templates_dir was given; otherwise the body must have none.
        """
        if not body_html:
            return ''
        template = self._env.from_string(body_html)
        rendered = template.render(**context)
        return sanitize_html(rendered)
