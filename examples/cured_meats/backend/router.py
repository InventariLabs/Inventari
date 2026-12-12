"""The module's doors: the recipe's settings, a batch sized from the meat, a reading.

Every door is a thin call on ``maker_api``; what the module adds is the trade's
own rule (the nitrite limit) and its own fields.
"""

from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import BatchBaseDTO, BatchInputDTO, UserContextDTO
from app.core.module_sdk import (
    ValidationException,
    get_async_db,
    get_current_user_context,
    get_module_error_message,
    require_module,
    require_org,
    require_read_write,
)
from app.modules.maker.maker_api import maker_api

from .curing import MAX_SALT_G_PER_KG, salt_grams
from .seams import MODULE, append_to_log

router = APIRouter(
    dependencies=[
        Depends(require_module(MODULE)),
        require_read_write('cured_meats:read', 'cured_meats:write'),
    ]
)


class RecipeSettings(BaseModel):
    #: The ingredient the cook weighs, and the batch is sized from.
    base_template_id: UUID
    salt_g_per_kg: Decimal = Field(ge=0, max_digits=6, decimal_places=2)


class MakeBatch(BaseModel):
    output_template_id: UUID
    output_location_id: UUID
    #: Kilograms of the base ingredient on the scale.
    meat_kg: Decimal = Field(gt=0, max_digits=12, decimal_places=4)


class MadeBatch(BaseModel):
    batch_id: UUID
    salt_g: Decimal


class Reading(BaseModel):
    temperature_c: Decimal = Field(max_digits=5, decimal_places=1)
    note: str | None = Field(None, max_length=200)


class Log(BaseModel):
    log: list[dict[str, object]]


@router.put('/recipes/{recipe_id}', response_model=RecipeSettings)
async def set_recipe_settings(
    recipe_id: UUID,
    body: RecipeSettings,
    db: AsyncSession = Depends(get_async_db),
    org_id: UUID = Depends(require_org),
) -> RecipeSettings:
    """Keep the base ingredient and the salt per kilogram on the recipe."""
    if body.salt_g_per_kg > MAX_SALT_G_PER_KG:
        raise ValidationException(
            get_module_error_message(
                MODULE, 'salt_above_limit', limit=MAX_SALT_G_PER_KG
            ),
            field='salt_g_per_kg',
        )
    await maker_api.set_module_data_async(
        db,
        org_id,
        'recipe',
        recipe_id,
        MODULE,
        {
            'base_template_id': str(body.base_template_id),
            'salt_g_per_kg': str(body.salt_g_per_kg),
        },
    )
    await db.commit()
    return body


@router.post('/recipes/{recipe_id}/batches', response_model=MadeBatch, status_code=201)
async def make_batch(
    recipe_id: UUID,
    body: MakeBatch,
    db: AsyncSession = Depends(get_async_db),
    org_id: UUID = Depends(require_org),
    user: UserContextDTO = Depends(get_current_user_context),
) -> MadeBatch:
    """A draft batch sized from the meat on the scale; production checks it.

    The other lines follow the base ingredient. A draft takes nothing off the
    shelves — the shortage is faced when the batch is started — so the
    shortage warning is answered here.
    """
    own = await maker_api.get_module_data_async(db, org_id, 'recipe', recipe_id, MODULE)
    if 'base_template_id' not in own:
        raise ValidationException(
            get_module_error_message(MODULE, 'recipe_not_set_up'),
            field='recipe_id',
        )
    salt = salt_grams(body.meat_kg, Decimal(str(own['salt_g_per_kg'])))
    batch_id = await maker_api.create_batch_async(
        db,
        org_id,
        user,
        BatchInputDTO(
            output_template_id=body.output_template_id,
            recipe_id=recipe_id,
            output_location_id=body.output_location_id,
            base=BatchBaseDTO(
                template_id=UUID(str(own['base_template_id'])), qty=body.meat_kg
            ),
            confirm_shortage=True,
            meta_data={
                MODULE: {'meat_kg': str(body.meat_kg), 'salt_g': str(salt), 'log': []}
            },
        ),
    )
    await db.commit()
    return MadeBatch(batch_id=batch_id, salt_g=salt)


@router.get('/batches/{batch_id}', response_model=Log)
async def get_batch_log(
    batch_id: UUID,
    db: AsyncSession = Depends(get_async_db),
    org_id: UUID = Depends(require_org),
) -> Log:
    """The batch's log as production stores it, events and readings alike."""
    own = await maker_api.get_module_data_async(db, org_id, 'batch', batch_id, MODULE)
    if not own:
        raise ValidationException(
            get_module_error_message(MODULE, 'not_a_cured_batch'), field='batch_id'
        )
    return Log(log=list(own.get('log', [])))


@router.post('/batches/{batch_id}/readings', response_model=Log)
async def add_reading(
    batch_id: UUID,
    body: Reading,
    db: AsyncSession = Depends(get_async_db),
    org_id: UUID = Depends(require_org),
) -> Log:
    """Write a temperature reading in the batch's log."""
    entry: dict[str, object] = {
        'event': 'reading',
        'temperature_c': str(body.temperature_c),
        'note': body.note,
    }
    log = await append_to_log(db, org_id, batch_id, entry)
    if log is None:
        raise ValidationException(
            get_module_error_message(MODULE, 'not_a_cured_batch'), field='batch_id'
        )
    await db.commit()
    return Log(log=log)
