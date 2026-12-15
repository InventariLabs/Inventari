from app.core.module_sdk import define_module

from .router import router
from .router_public import router_link, router_public

# Included here rather than in ``router.py``, so that the file a new module
# copies without its login-free half is this one alone.
router.include_router(router_link)

module = define_module(router=router, public_router=router_public)
