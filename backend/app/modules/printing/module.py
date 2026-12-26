from typing import Any

from app.core.define_module import define_module
from app.core.label_rendering import register_label_renderers
from app.core.module_sdk import register_api_key_scope

from .router import router


def _render_single(label: Any, **kwargs: Any) -> bytes:
    from .services.label_print_service import generate_label_png

    return generate_label_png(label, **kwargs)


def _render_batch(labels: Any, **kwargs: Any) -> bytes:
    from .services.label_print_service import generate_label_batch_png

    return generate_label_batch_png(labels, **kwargs)


# Registered at import: a label request can arrive before any startup hook has run. The
# thunks import lazily, so Pillow and the QR stack load only for the first label
# rendered.
register_label_renderers(single=_render_single, batch=_render_batch)

# A key issued with the ``printing`` scope (a Raspberry Pi next to the printer) reaches
# only the endpoints that guard the agent's permission. Registered at import because
# authentication runs on the very first request.
register_api_key_scope('printing', ('printing:agent',))

module = define_module(router=router)
