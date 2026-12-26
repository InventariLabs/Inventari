"""Reading a declared shape out of a model's answer.

The caller hands a Pydantic model and gets an instance of it, or an
:class:`LlmContractError` naming what the model got wrong. Domain-neutral.
:func:`parse_into` is the ``validate`` callable
:func:`app.core.llm.json_retry.complete_json` expects.
"""

from __future__ import annotations

import json
from collections.abc import Container
from typing import Any

from pydantic import BaseModel, ValidationError

from app.core.llm.errors import LlmContractError
from app.core.llm.json_parsing import extract_json

__all__ = [
    'build_shape_prompt',
    'describe_validation_error',
    'parse_into',
    'read_json',
    'unwrap_object',
]

# Characters of a model's value quoted in an error message.
_VALUE_PREVIEW = 60


def read_json(content: str) -> Any:
    """:func:`extract_json`, raising ``LlmContractError`` for a non-JSON answer,
    so callers handle one kind of model failure.
    """
    try:
        return extract_json(content)
    except json.JSONDecodeError as err:
        preview = content.strip()[:_VALUE_PREVIEW]
        raise LlmContractError(
            f'LLM did not return JSON. Answer began: {preview!r}'
        ) from err


def unwrap_object(data: Any, known_fields: Container[str] = ()) -> dict[str, Any]:
    """Normalise the wrappers a model puts around a single object.

      {"name": ...}                  -> direct (OK)
      [{"name": ...}]                -> list with first element
      [{"product": {"name": ...}}]   -> nested wrapper
      {"data": [{"name": ...}]}      -> dict with list value
      {"product": {"name": ...}}     -> single-key dict wrapper

    A single-key dict is unwrapped only when its value is an object or a list.
    A key in *known_fields* is never a wrapper: an answer filling only one
    nested field (``{"nutrition": {...}}``) would otherwise be discarded, so
    callers with a schema must pass its fields.
    """
    if isinstance(data, list):
        if len(data) == 0:
            raise LlmContractError('LLM returned an empty list')
        data = data[0]
    elif isinstance(data, dict) and len(data) == 1:
        only_key = next(iter(data))
        only_val = data[only_key]
        if only_key in known_fields:
            pass
        elif isinstance(only_val, list):
            if len(only_val) == 0:
                raise LlmContractError(
                    f'LLM returned empty list under key "{only_key}"'
                )
            data = only_val[0]
        elif isinstance(only_val, dict):
            data = only_val

    if not isinstance(data, dict):
        raise LlmContractError(
            f'LLM response is not a dict after unwrap: {type(data).__name__}'
        )
    return data


def describe_validation_error(err: ValidationError) -> str:
    """Name each field the model got wrong and what it sent instead."""
    parts = []
    for detail in err.errors():
        field = '.'.join(str(p) for p in detail['loc']) or '(root)'
        value = repr(detail.get('input'))
        if len(value) > _VALUE_PREVIEW:
            value = value[:_VALUE_PREVIEW] + '…'
        parts.append(f'{field}={value} ({detail["msg"]})')
    return 'LLM returned values that do not fit the schema: ' + '; '.join(parts)


def parse_into[T: BaseModel](schema: type[T], content: str) -> T:
    """Read *content* as an instance of *schema*, or raise ``LlmContractError``."""
    data = unwrap_object(read_json(content), known_fields=schema.model_fields)
    try:
        return schema(**data)
    except ValidationError as err:
        raise LlmContractError(describe_validation_error(err)) from err


def build_shape_prompt(schema: type[BaseModel]) -> str:
    """Spell out the answer's shape, for providers that ignore ``json_schema``.

    Rendered from ``model_json_schema()``, so a new field cannot be missed.
    """
    properties: dict[str, Any] = schema.model_json_schema().get('properties', {})
    lines = [f'  "{name}": {_render_field(spec)}' for name, spec in properties.items()]
    body = ',\n'.join(lines)
    return (
        'Respond with JSON only — no prose, no markdown fence — using exactly '
        f'these keys. Use null for anything not visible.\n{{\n{body}\n}}'
    )


def _render_field(spec: dict[str, Any]) -> str:
    """One field as "<type>  // <description>", both taken from the schema."""

    rendered = _render_type(spec)
    description = spec.get('description')
    return f'{rendered}  // {description}' if description else rendered


def _render_type(spec: dict[str, Any]) -> str:
    """The JSON type of a field, seeing through Pydantic's optional unions."""
    if 'anyOf' in spec:
        named = [
            _render_type(option)
            for option in spec['anyOf']
            if option.get('type') != 'null'
        ]
        return named[0] if named else 'null'
    declared = spec.get('type')
    if declared == 'array':
        return f'[{_render_type(spec.get("items", {}))}]'
    return str(declared or 'string')
