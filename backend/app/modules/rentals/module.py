from app.core.module_sdk import ModuleContext, define_module
from app.core.public_api import core_api
from app.modules.equipment.equipment_api import equipment_api

from ._reminders import CHECK_INTERVAL, run_rental_reminder_check_async
from ._requests import close_and_delete_async
from .events import register_event_payloads
from .router import router
from .router_public import router_public
from .service import record_register_return


async def _run_reminder_pass(context: ModuleContext) -> None:
    """One scheduled pass; the job owns its session and its commit."""
    async with context.global_session() as db:
        await run_rental_reminder_check_async(db)
        await close_and_delete_async(db)
        await db.commit()


def _start_reminder_worker(context: ModuleContext) -> None:
    """Declare the module's events and register its scheduled pass.

    The scheduler is process-wide, so the pass opens its own session and iterates the
    organizations itself.
    """
    register_event_payloads()
    core_api.scheduler.register_task(
        'rental_reminders',
        CHECK_INTERVAL,
        lambda: _run_reminder_pass(context),
        module_name='rentals',
    )


# A unit this module hands out may be taken back on the equipment register.
equipment_api.register_return_listener('rentals', record_register_return)

module = define_module(
    router=router,
    public_router=router_public,
    on_startup_hook=_start_reminder_worker,
)
# Shown alone, Rentals still needs its clients.
module.focus_background_modules = ('partners',)
