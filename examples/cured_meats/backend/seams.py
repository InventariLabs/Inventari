"""What this module plugs into production, and nothing else.

Four entry points, each through ``maker_api`` (the manifest's
``"requires": ["maker"]`` is what lets a module from outside import it):

- **fields of its own** on a recipe (the base ingredient and the amount of
  curing salt per kilogram) and on a batch (its log), kept in the record's
  ``meta_data`` under this module's name — no table of its own;
- **label rules**: the ingredient list stays by weight and the label says how
  much curing salt the meat took;
- **events**: a batch starting, a portion added and a batch finishing are
  written to the batch's log;
- **a batch sized from one ingredient**: the weight of meat on the scale
  decides the batch, and the other lines follow it (``router.py``).

The module posts no stock and composes no label: production does both.
"""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LabelRulesDTO, LabelStatementDTO
from app.core.module_sdk import ModuleContext
from app.core.public_api import core_api
from app.modules.maker.maker_api import maker_api

MODULE = 'cured_meats'

_EVENTS = ('maker.batch_started', 'maker.portion_added', 'maker.batch_finished')


async def label_rules(
    db: AsyncSession, org_id: UUID, template_id: UUID
) -> LabelRulesDTO | None:
    """The statement a cured meat's label carries; None for any other product."""
    lines = await maker_api.list_bom_lines_async(db, org_id, template_id)
    if not lines:
        return None
    own = await maker_api.get_module_data_async(
        db, org_id, 'recipe', lines[0].recipe_id, MODULE
    )
    salt = own.get('salt_g_per_kg')
    if salt is None:
        return None
    return LabelRulesDTO(
        order='weight',
        statements=[
            LabelStatementDTO(
                en=f'Cured with nitrite curing salt: {salt} g per kg of meat.',
                pl=f'Peklowane solą peklową: {salt} g na kg mięsa.',
                de=f'Mit Nitritpökelsalz gepökelt: {salt} g pro kg Fleisch.',
                fr=f'Salé au sel nitrité : {salt} g par kg de viande.',
                es=f'Curado con sal nitrificada: {salt} g por kg de carne.',
            )
        ],
    )


def entry_for(event: str, payload: Any) -> dict[str, Any]:
    """One line of the batch's log for what production announced."""
    entry: dict[str, Any] = {
        'at': datetime.now(tz=UTC).isoformat(timespec='seconds'),
        'event': event.removeprefix('maker.'),
    }
    if event == 'maker.portion_added':
        entry['qty'] = payload.qty
    if event == 'maker.batch_finished':
        entry['came_out'] = payload.came_out
        entry['loss_percent'] = (payload.loss or {}).get('percent')
    return entry


async def append_to_log(
    db: AsyncSession, org_id: UUID, batch_id: UUID, entry: dict[str, Any]
) -> list[dict[str, Any]] | None:
    """Add *entry* to the batch's log; None when the batch is not a cured one."""
    own = await maker_api.get_module_data_async(db, org_id, 'batch', batch_id, MODULE)
    if not own:
        return None
    log = [*own.get('log', []), entry]
    await maker_api.set_module_data_async(
        db, org_id, 'batch', batch_id, MODULE, {**own, 'log': log}
    )
    return log


def start(context: ModuleContext) -> None:
    """Listen to the batches: every event of a cured batch lands in its log."""

    def listener(event: str) -> Any:
        async def handle(payload: Any) -> None:
            async with context.tenant_session(payload.organization_id) as db:
                logged = await append_to_log(
                    db,
                    UUID(payload.organization_id),
                    UUID(payload.batch_id),
                    entry_for(event, payload),
                )
                if logged is not None:
                    await db.commit()
                    await core_api.events.flush_pending_async(db.raw_session)

        return handle

    for event in _EVENTS:
        context.subscribe(event, listener(event))


def register_seams() -> None:
    """Plug the module into production. Registering again replaces the rules."""
    maker_api.register_label_rules(MODULE, label_rules)
