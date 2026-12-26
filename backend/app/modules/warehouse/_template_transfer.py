"""Export and import of a document template as one file.

The file is untrusted: the import checks every field it references against the
render context, renders it on the example document and saves it through the
ordinary create path, so only the sandboxed engine and the render-time sanitizer
ever execute it.
"""

from __future__ import annotations

import json
import re
from typing import Any

from jinja2 import nodes
from jinja2.exceptions import TemplateSyntaxError
from jinja2.sandbox import SandboxedEnvironment

from app.core.exceptions import (
    ValidationException,
    catalogue_refusal,
    template_render_refusal,
)
from app.core.public_api import core_api
from app.core.template_schemas import BODY_MAX_LENGTH, DocumentTemplateSchema

#: A file of another kind is refused even if its field names match.
EXPORT_KIND = 'inventari.document-template'
EXPORT_VERSION = 1

#: The columns the names land in — the same ceilings the table enforces.
_NAME_MAX = 255
_TYPE_MAX = 50


def _refuse(key: str, **kwargs: Any) -> ValidationException:
    return catalogue_refusal(key, **kwargs)


def build_export_file(template: DocumentTemplateSchema) -> tuple[str, bytes]:
    """``(filename, bytes)`` with everything the import needs.

    No ids, timestamps or organization: the file must land as if typed there.
    """
    payload = {
        'kind': EXPORT_KIND,
        'version': EXPORT_VERSION,
        'name': template.name,
        'document_type': template.document_type,
        'is_default': template.is_default,
        'body_html': template.body_html,
    }
    raw = json.dumps(payload, ensure_ascii=False, indent=2).encode('utf-8')
    return _export_filename(template.name), raw


def _export_filename(name: str) -> str:
    slug = re.sub(r'[^A-Za-z0-9._-]+', '_', name).strip('._') or 'template'
    return f'{slug}.json'


def parse_export_file(raw: bytes) -> dict[str, Any]:
    """Read one exported file and refuse anything that is not one.

    Unknown extra fields are ignored; the version decides forward compatibility.
    """
    try:
        data = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise _refuse('template_import_not_json') from exc
    if not isinstance(data, dict) or data.get('kind') != EXPORT_KIND:
        raise _refuse('template_import_wrong_kind')
    version = data.get('version')
    if not isinstance(version, int) or isinstance(version, bool):
        raise _refuse('template_import_invalid_field', field='version')
    if version != EXPORT_VERSION:
        raise _refuse(
            'template_import_wrong_version',
            version=version,
            supported=EXPORT_VERSION,
        )
    return {
        'name': _required_text(data, 'name', _NAME_MAX),
        # The editor's own ceiling, so an import makes nothing it cannot save.
        'body_html': _required_text(data, 'body_html', BODY_MAX_LENGTH),
        'document_type': _optional_text(data, 'document_type', _TYPE_MAX, 'DEFAULT'),
        'is_default': _optional_bool(data, 'is_default', False),
    }


def _required_text(data: dict[str, Any], key: str, max_len: int | None) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise _refuse('template_import_invalid_field', field=key)
    if max_len is not None and len(value) > max_len:
        raise _refuse('template_import_invalid_field', field=key)
    return value


def _optional_text(data: dict[str, Any], key: str, max_len: int, default: str) -> str:
    value = data.get(key)
    if value is None:
        return default
    if not isinstance(value, str) or not value.strip() or len(value) > max_len:
        raise _refuse('template_import_invalid_field', field=key)
    return value


def _optional_bool(data: dict[str, Any], key: str, default: bool) -> bool:
    value = data.get(key)
    if value is None:
        return default
    if not isinstance(value, bool):
        raise _refuse('template_import_invalid_field', field=key)
    return value


def validate_body(body_html: str) -> None:
    """Parse, check every referenced field, render.

    Checked against the real render context, internal keys included: the shipped
    layouts, and exported copies, use keys the catalog hides from authors. A
    missing reference would print nothing, so it is refused by name.
    """
    env = SandboxedEnvironment()
    try:
        ast = env.parse(body_html)
    except TemplateSyntaxError as exc:
        raise template_render_refusal(exc) from exc

    context = _example_context()
    stored, loaded = _names(ast)
    unknown = sorted(loaded - stored - context.keys() - _TEMPLATE_PROVIDED)
    if unknown:
        raise _refuse(
            'template_import_unknown_placeholders',
            placeholders=', '.join(unknown),
        )

    unknown_attrs = _unknown_attribute_paths(ast, context)
    if unknown_attrs:
        raise _refuse(
            'template_import_unknown_placeholders',
            placeholders=', '.join(unknown_attrs),
        )

    try:
        # The preview's render and example document; includes resolve no further
        # than the module's own directory.
        core_api.pdf.render_html(body_html, context, templates_dir=_templates_dir())
    except Exception as exc:  # an untrusted file's every failure is a refusal
        raise template_render_refusal(exc) from exc


#: Names Jinja provides itself: ``loop`` and the environment's globals.
_TEMPLATE_PROVIDED = frozenset({'loop', *SandboxedEnvironment().globals})


def _names(ast: nodes.Template) -> tuple[set[str], set[str]]:
    """Every name the template assigns, and every one it reads.

    Not ``meta.find_undeclared_variables``: it calls a name set inside a
    ``{% for %}`` undeclared, which the shipped layouts do for column totals.
    A macro's name is assigned too, but the Macro node holds it as a string, so
    a Name walk alone would refuse it.
    """
    stored: set[str] = set()
    loaded: set[str] = set()
    for node in ast.find_all(nodes.Name):
        # 'param' is a macro argument: assigned by the call, not from context.
        if node.ctx in ('store', 'param'):
            stored.add(node.name)
        else:
            loaded.add(node.name)
    for macro in ast.find_all(nodes.Macro):
        stored.add(macro.name)
    return stored, loaded


#: A chain the example context cannot produce: left to the render, not refused.
_UNRESOLVED = object()


def _unknown_attribute_paths(ast: nodes.Template, context: dict[str, Any]) -> list[str]:
    """Dotted references the example context cannot resolve.

    ``{{ partner.nonexistent_field }}`` would render empty, so it is named by its
    dotted path, loop variables included (bound from what they iterate). A chain
    the example cannot carry (a guarded optional that is ``None`` here, a name
    the template assigns, ``loop``) is left to the render.
    """
    values = _bind_loops(ast, context)
    unknown: list[str] = []
    for node in ast.find_all(nodes.Getattr):
        chain = _chain(node)
        if chain is None:
            continue
        root, attrs = chain
        if root not in values:
            continue
        dotted = root
        value: Any = values[root]
        for attr in attrs:
            if value is None:
                break  # a guarded optional — the render decides
            if not _has_attribute(value, attr):
                unknown.append(f'{dotted}.{attr}')
                break
            value = _read_attribute(value, attr)
            dotted = f'{dotted}.{attr}'
    return unknown


def _bind_loops(ast: nodes.Template, context: dict[str, Any]) -> dict[str, Any]:
    """The example context plus each loop variable bound to an example element."""
    values = dict(context)
    for node in ast.find_all(nodes.For):
        source = _static_value(node.iter, values)
        if source is _UNRESOLVED:
            continue
        first = _first_element(source)
        if first is _UNRESOLVED:
            continue
        names = _target_names(node.target)
        if len(names) == 1:
            values[names[0]] = first
        elif isinstance(first, (list, tuple)) and len(first) == len(names):
            # ``{% for k, v in …items() %}`` — the example element unpacks.
            values.update(zip(names, first, strict=True))
        else:
            # Present but unverifiable: the chains are left to the render.
            values.update(dict.fromkeys(names))
    return values


def _static_value(node: nodes.Node, values: dict[str, Any]) -> Any:
    """The value of a plain dotted chain, else ``_UNRESOLVED``."""
    if isinstance(node, nodes.Name):
        return values.get(node.name, _UNRESOLVED)
    if isinstance(node, nodes.Getattr):
        chain = _chain(node)
        if chain is None:
            return _UNRESOLVED
        root, attrs = chain
        if root not in values:
            return _UNRESOLVED
        value: Any = values[root]
        for attr in attrs:
            if value is None or not _has_attribute(value, attr):
                return _UNRESOLVED
            value = _read_attribute(value, attr)
        return value
    return _UNRESOLVED


def _chain(node: nodes.Getattr) -> tuple[str, list[str]] | None:
    """The dotted path as ``(root, attrs)``; ``None`` unless it hangs on a name."""
    attrs = [node.attr]
    current: nodes.Node = node.node
    while isinstance(current, nodes.Getattr):
        attrs.append(current.attr)
        current = current.node
    if not isinstance(current, nodes.Name) or current.ctx != 'load':
        return None
    attrs.reverse()
    return current.name, attrs


def _target_names(target: nodes.Node) -> list[str]:
    """The names a ``{% for %}`` target binds — one, or the tuple form."""
    if isinstance(target, nodes.Name):
        return [target.name]
    if isinstance(target, (nodes.Tuple, nodes.List)):
        names: list[str] = []
        for item in target.items:
            names.extend(_target_names(item))
        return names
    return []


def _first_element(source: Any) -> Any:
    """The element a loop's first pass would see, or ``_UNRESOLVED``."""
    if isinstance(source, (list, tuple, str)):
        return source[0] if source else _UNRESOLVED
    if isinstance(source, dict):
        return next(iter(source), _UNRESOLVED)
    return _UNRESOLVED


def _has_attribute(value: Any, attr: str) -> bool:
    """Whether Jinja's lookup finds anything: attribute, then subscript."""
    try:
        getattr(value, attr)
        return True
    except AttributeError:
        pass
    except Exception:  # noqa: BLE001 — a property that raises is not a readable field
        return False
    try:
        value[attr]
        return True
    except Exception:  # noqa: BLE001 — any lookup failure means the field is not there
        return False


def _read_attribute(value: Any, attr: str) -> Any:
    try:
        return getattr(value, attr)
    except AttributeError:
        return value[attr]


def _templates_dir() -> Any:
    from pathlib import Path

    return Path(__file__).resolve().parent / 'templates'


def _example_context() -> dict[str, Any]:
    # Imported here: the router, where the example lives, imports this module.
    from .documents_templates_router import _example_context as build_example

    return build_example()
