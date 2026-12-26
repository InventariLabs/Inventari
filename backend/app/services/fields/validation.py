"""Type-specific validation of field values; no database access.

``money`` is ``{amount: number, currency: str}``; ``multi-select`` is a list of
the field's options.
"""

from __future__ import annotations

import re as _re
from typing import Any

from app.core.exceptions import ServiceRejectionError
from app.schemas.category import CategoryFieldDefinition


class FieldValueError(ServiceRejectionError):
    """A field value breaks its type's contract.

    A catalogued refusal (400); ``field_key`` names the field.
    """

    def __init__(
        self,
        key: str,
        /,
        *,
        field: CategoryFieldDefinition,
        value: Any = None,
        options: list[str] | None = None,
    ) -> None:
        self.field_key = field.key
        # For a caller that words the refusal itself (the import).
        self.value = value
        self.options = options
        params: dict[str, Any] = {'field': field.label or field.key}
        if options is not None:
            params.update(value=value, options=', '.join(options))
        super().__init__(key, **params)


# ISO 4217 shape only, not the code list.
_ISO_4217_RE = _re.compile(r'^[A-Z]{3}$')


def validate_field_value(field: CategoryFieldDefinition, value: Any) -> None:
    """Raise :class:`FieldValueError` if *value* breaks *field*'s contract."""
    if value is None:
        if field.required:
            raise FieldValueError('custom_field_required', field=field)
        return  # None + optional is the "not set" sentinel — always valid.

    if field.type == 'multi-select':
        _validate_multi_select(field, value)
    elif field.type == 'money':
        _validate_money(field, value)
    elif field.type == 'select':
        _validate_select(field, value)
    # 'text', 'number', 'date', 'boolean', 'textarea', 'file' pass through;
    # pydantic / DB layer handles their primitive validation.


# ── Per-type validators ────────────────────────────────────────────────


def _validate_multi_select(field: CategoryFieldDefinition, value: Any) -> None:
    if not isinstance(value, list):
        raise FieldValueError('field_multi_select_shape', field=field)
    allowed = set(field.options or [])
    for element in value:
        if not isinstance(element, str):
            raise FieldValueError('field_multi_select_shape', field=field)
        if element not in allowed:
            raise FieldValueError(
                'field_option_not_allowed',
                field=field,
                value=element,
                options=sorted(allowed),
            )


def _validate_money(field: CategoryFieldDefinition, value: Any) -> None:
    if not isinstance(value, dict) or set(value) != {'amount', 'currency'}:
        raise FieldValueError('field_money_shape', field=field)
    amount = value['amount']
    if not isinstance(amount, (int, float)) or isinstance(amount, bool):
        raise FieldValueError('field_money_amount', field=field)
    currency = value['currency']
    if not isinstance(currency, str) or not _ISO_4217_RE.match(currency):
        raise FieldValueError('field_money_currency', field=field)


def _validate_select(field: CategoryFieldDefinition, value: Any) -> None:
    if not isinstance(value, str):
        raise FieldValueError('field_select_shape', field=field)
    if value not in (field.options or []):
        raise FieldValueError(
            'field_option_not_allowed',
            field=field,
            value=value,
            options=list(field.options or []),
        )


# ── Whole-meta_data orchestration ──────────────────────────────────────


#: Keys of fields the product itself owns: a definition under one only restyles it
#: (label, visibility) and is not a custom field to fill.
_OWN_FIELD_KEYS = frozenset(
    {
        'name',
        'quantity',
        'unit',
        'brand',
        'description',
        'category_id',
        'expiry_date',
        'freeze_date',
        'shelf_location',
        'weight',
        'purchase_price',
        'barcode',
        'serial_number',
        'location_id',
    }
)


def _is_filled(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, dict)):
        return bool(value)
    return True


def refuse_missing_required_fields(
    metadata: Any,
    field_definitions: list[dict[str, Any]] | None,
) -> None:
    """Refuse a new record that leaves a required custom field empty.

    The rule for the doors without a form (import, API). Hidden fields,
    ``is_system`` ones (filled by the declaring module) and the product's own
    keys are exempt.
    """
    values = metadata if isinstance(metadata, dict) else {}
    for definition in field_definitions or []:
        if not isinstance(definition, dict) or not definition.get('required'):
            continue
        key = definition.get('key')
        if (
            not key
            or key in _OWN_FIELD_KEYS
            or definition.get('is_system')
            or definition.get('visible', True) is False
        ):
            continue
        if not _is_filled(values.get(key)):
            raise ServiceRejectionError(
                'custom_field_required', field=definition.get('label') or key
            )


def validate_item_metadata_fields(
    metadata: Any,
    field_definitions: list[dict[str, Any]] | None,
) -> None:
    """Validate ``metadata`` (raw ``Item.meta_data``) against the category's field
    definitions.

    Advisory schema: undeclared keys are left alone and a missing key is valid
    (requiredness is checked elsewhere); a declared value of the wrong shape raises
    :class:`FieldValueError`. Empty ``metadata`` is a no-op.
    """
    if not metadata or not field_definitions:
        return
    if not isinstance(metadata, dict):
        return  # malformed shape is not this helper's concern

    # Lenient construction (``type`` defaults to 'text'), so legacy definitions
    # without a type pass through.
    by_key: dict[str, CategoryFieldDefinition] = {}
    for fd in field_definitions:
        if isinstance(fd, dict):
            key = fd.get('key')
            if key:
                by_key[key] = CategoryFieldDefinition.model_validate(fd)

    for key, value in metadata.items():
        field = by_key.get(key)
        if field is None:
            continue  # undeclared key — advisory, leave untouched
        validate_field_value(field, value)
