"""How many pixels a label is: one rule for every label and every printer.

A label W x H mm is drawn as W x H mm at ``LABEL_DPI``, and that one file is the
download, the preview and the print job, so they agree on its size. Nothing is cropped
to content or snapped to a printer's raster: fitting a label to a printer is the print
agent's job.

The agent may ask for the same label at its own raster, ``dpi`` and at most
``max_height_px`` tall, so a 180 dpi head gets QR modules on whole dots instead of a
resampled 300 dpi file. The layout in millimetres stays the same; a label taller than
the head can print is scaled down as a whole, and ``scale`` says by how much.
"""

from __future__ import annotations

from dataclasses import dataclass

__all__ = ['LABEL_DPI', 'Raster', 'raster_for']

#: The resolution a label file is drawn at; a label printer's agent can ask for its own
#: instead (see ``raster_for``).
LABEL_DPI = 300

#: The fewest pixels a side may have, however small the label or raster.
_MIN_PX = 8


@dataclass(frozen=True)
class Raster:
    """A label's size in pixels on one raster."""

    width_px: int
    height_px: int
    #: Pixels per millimetre of label as drawn, any shrink included.
    px_per_mm: float
    #: The drawn label as a share of its real size: 1.0 unless the raster was too short
    #: for it.
    scale: float
    #: The resolution the file states: the raster's own, also for a shrunk label.
    #: Stating ``px_per_mm`` in inches would make a driver stretch it back to full size.
    dpi: float


def raster_for(
    width_mm: float,
    height_mm: float,
    dpi: float = LABEL_DPI,
    max_height_px: int | None = None,
) -> Raster:
    """The pixels a W x H mm label takes at ``dpi``, no taller than allowed."""
    px_per_mm = dpi / 25.4
    scale = 1.0
    natural_height = height_mm * px_per_mm
    if max_height_px is not None and natural_height > max_height_px:
        scale = max_height_px / natural_height
        px_per_mm *= scale
    return Raster(
        width_px=max(_MIN_PX, round(width_mm * px_per_mm)),
        height_px=max(_MIN_PX, round(height_mm * px_per_mm)),
        px_per_mm=px_per_mm,
        scale=scale,
        dpi=dpi,
    )
