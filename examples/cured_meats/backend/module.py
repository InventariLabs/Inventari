"""Cured meats — the worked example of building a trade add-on on production.

Metadata (name, version, display name, icon) is read from ``manifest.json``.
Everything this package imports from the platform comes from
``app.core.module_sdk``, ``app.core.contracts``, ``app.core.public_api`` and
``app.modules.maker.maker_api``; the install-time safety scan refuses any
other ``app.`` path.
"""

from app.core.module_sdk import define_module

from .router import router
from .seams import register_seams, start

register_seams()

module = define_module(router=router, on_startup_hook=start)
