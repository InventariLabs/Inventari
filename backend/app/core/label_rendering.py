"""Label-rendering registry, so Core never imports the printing module.

The printing module renders labels and registers its renderers here at
startup. Unlike :mod:`app.core.period_guard`, absence is not a no-op: callers
get :class:`LabelRendererUnavailableError` and map it to a 503.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any

SingleRendererFn = Callable[..., bytes]
BatchRendererFn = Callable[..., bytes]


class LabelRendererUnavailableError(RuntimeError):
    """No renderer registered — the printing module is absent or was rejected."""


_single: SingleRendererFn | None = None
_batch: BatchRendererFn | None = None


def register_label_renderers(
    *,
    single: SingleRendererFn,
    batch: BatchRendererFn,
) -> None:
    """Register the PNG renderers (called by the printing module at startup)."""
    global _single, _batch
    _single = single
    _batch = batch


def clear_label_renderers() -> None:
    """Reset the registry — test isolation only."""
    global _single, _batch
    _single = None
    _batch = None


def render_label_png(label: Any, **kwargs: Any) -> bytes:
    """Render one label to PNG via the registered renderer."""
    if _single is None:
        raise LabelRendererUnavailableError(
            'Label rendering requires the printing module, which is not available.'
        )
    return _single(label, **kwargs)


def render_label_batch_png(labels: Sequence[Any], **kwargs: Any) -> bytes:
    """Render a sheet of labels to PNG via the registered renderer."""
    if _batch is None:
        raise LabelRendererUnavailableError(
            'Label rendering requires the printing module, which is not available.'
        )
    return _batch(labels, **kwargs)
