from app.core.module_sdk import define_module

from .router import router
from .router_public import router_link, router_public

# Included here, not in ``router.py``: a new module is a copy of that file, and starts
# without the login-free half.
router.include_router(router_link)

module = define_module(router=router, public_router=router_public)
