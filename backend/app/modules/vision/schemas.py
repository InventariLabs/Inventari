"""What a photographed label is asked to yield.

The field descriptions are the prompt: Core renders them into the request
(:func:`app.core.llm.structured_extraction.build_shape_prompt`).

Fields only one vertical cares about, such as nutrition figures, do not belong here; the
module that wants them contributes them through
:mod:`app.modules.vision.field_contributions`. One exception remains: ``category``
offers a closed list of food categories, so an equipment nameplate is asked to choose
among them too. Moving it changes what the model returns for every existing caller.
"""

from typing import Any

from pydantic import BaseModel, Field


class VisionExtractResult(BaseModel):
    """Identity read off a label: what the thing is, not what it contains."""

    name: str | None = Field(
        None, description="product name, precise, in the product's own language"
    )
    # Names no vertical: a nameplate on a machine is read through this same field, and
    # an integration test refuses a prompt that mentions food to a reader of equipment.
    #
    # The word "null" and the three exclusions come from measurement. Told only where to
    # look, models supplied a plausible net weight that was nowhere in the frame; the
    # three things named are what they mistook for one.
    #
    # Longer wording, or a matching rule in the shared instructions, cut fabrication
    # further but made a mid-sized model answer null for text printed across half the
    # pack. When changing this, measure the models that answer too little as well as
    # those that answer too much: ``backend/scripts/vision_model_matrix.py``.
    weight: str | None = Field(
        None,
        description=(
            'net weight or volume of the whole package as printed, with its '
            'unit (e.g. 500g, 1L, 200ml); null when it is not visible. A '
            'per-serving or per-100g figure, a "+50g free" flash and a count '
            'of pieces are not it.'
        ),
    )
    expiry_date: str | None = Field(
        None,
        description=(
            'expiry / best-before date as YYYY-MM-DD; convert from '
            'DD.MM.YYYY or DD/MM/YY when printed that way'
        ),
    )
    production_date: str | None = Field(
        None, description='production or freezing date as YYYY-MM-DD, if printed'
    )
    brand: str | None = Field(None, description='brand or manufacturer name')
    category: str | None = Field(
        None,
        description=(
            'best-fitting category from: dairy, meat, vegetables, fruits, '
            'drinks, frozen, dry, canned, spices, other'
        ),
    )
    barcode: str | None = Field(None, description='barcode digits, if legible')

    weight_value: float | None = Field(
        None, description='numeric net weight or volume, e.g. 500.0'
    )
    weight_uom: str | None = Field(
        None, description='unit for weight_value: g, kg, ml, l, lb, oz, fl oz'
    )
    volume_value: float | None = Field(None, description='numeric volume, if separate')
    volume_uom: str | None = Field(None, description='unit for volume_value')


class VisionExtractResponse(VisionExtractResult):
    """The label reading, plus whatever the enabled modules asked for.

    Every contributed group sits under its module's own key in ``extra``; a module that
    is switched off leaves its key absent.
    """

    extra: dict[str, Any] = Field(
        default_factory=dict,
        description='Contributed field groups, keyed by contributing module.',
    )
    resolved: dict[str, Any] | None = Field(
        None,
        description=(
            'A product template a scan resolver recognised from the barcode '
            'read off the label, or null when nothing recognised it.'
        ),
    )


class VisionReceiptItem(BaseModel):
    name: str
    quantity: float = 1.0
    unit: str | None = 'pcs'
    brand: str | None = None
    category: str | None = None
    price: float | None = None
