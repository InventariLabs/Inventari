"""Rendering one label to a PNG.

- **A QR survives only whole-number scaling.** The module size is chosen first and the
  code drawn once at it; resampling would put grey along the module edges that a decoder
  has to guess through.
- **The greys of antialiasing are kept.** An office printer lays down grey, and a screen
  at label size has nothing else to smooth the strokes with. Making the label 1-bit for
  a thermal head is the print agent's job.
- **The caption is not sized by the QR.** With no caption the square takes all of the
  height. Beside a caption it starts from a third of the width and grows into the height
  while the caption keeps its size; it also grows to keep its modules readable, and
  never shrinks them below that. The short code sits under the square, and printing it
  does not change the caption's size.
"""

import io
import math
import re
from collections.abc import Callable, Sequence
from functools import lru_cache
from typing import NamedTuple, Protocol

import qrcode
from PIL import Image, ImageDraw, ImageFont

from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.scan_links import scan_url
from app.modules.printing.services.label_geometry import LABEL_DPI, raster_for

logger = get_logger(__name__)

FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

#: The share of a label's width the square starts from beside a caption. A share, not
#: millimetres, so the square grows with the label.
#:
#: It is where the square starts, not where it stops: it grows into the label's height
#: as long as the caption keeps the size it has here (see ``_square_beside_caption``).
QR_WIDTH_SHARE = 1 / 3

#: How small a single QR module may get: at half a millimetre a module, a 300 dpi print
#: is read by an ordinary phone at arm's length. The square grows past its share rather
#: than fall under this, because a long scan URL needs a bigger matrix.
MIN_MODULE_MM = 0.5

#: The most the floor may push the code's dark modules to span beside a caption, the
#: quiet zone not counted. At ``MIN_MODULE_MM`` this holds 36 modules; a matrix that
#: needs more at error-correction M is drawn at L instead (see ``_render_qr``).
#:
#: It bounds growth the floor forces, not the size a label offers: a bare square takes
#: the room it has, at M, since L would halve its error correction for a smaller square
#: nobody asked for.
QR_MAX_MM = 18.0

#: Modules of quiet zone the QR carries on each side.
QR_BORDER = 2

#: Below this a caption is unreadable.
MIN_FONT_PX = 8

#: Distance between baselines, as a multiple of the font size.
LINE_SPACING = 1.25

#: The caption's size, as a fraction of the label's height; the same whether or not the
#: code is printed beside it.
CAPTION_RATIO = 0.15

#: The most lines a caption wraps to before it is drawn smaller instead.
CAPTION_MAX_LINES = 3

#: The short code's size, as a fraction of the label's height: small, but a person can
#: copy it out when a scan fails.
CODE_RATIO = 0.11


class LabelLike(Protocol):
    short_code: str
    description: str | None


class _Frame(NamedTuple):
    """The label's canvas and the white the layout keeps, in pixels."""

    width: int
    height: int
    #: Around the label's edge.
    padding: int
    #: Between the square's quiet zone and the caption.
    gap: int


@lru_cache(maxsize=256)
def _font(size: int) -> ImageFont.FreeTypeFont:
    """The label face at one size, kept because a sheet asks for it per label."""
    return ImageFont.truetype(FONT_BOLD, size)


def generate_label_png(
    label: LabelLike,
    width_mm: float = 50.0,
    height_mm: float = 24.0,
    base_url: str = 'http://localhost:5173',
    qr_only: bool = False,
    qr_url_override: str | None = None,
    show_code: bool = False,
    *,
    dpi: float = LABEL_DPI,
    max_height_px: int | None = None,
    edge_to_edge: bool = False,
) -> bytes:
    """Render one label as a PNG: W x H mm, whatever will print it.

    The file is drawn at ``LABEL_DPI`` and says so in its header, so a driver prints it
    at its size. A print agent may ask for its own raster, ``dpi`` and at most
    ``max_height_px`` tall, and gets the same layout in millimetres, scaled down as a
    whole when the label is taller (see ``label_geometry``).

    ``qr_only`` silences the caption, including the one the API fills in from the
    assigned product, and ``show_code`` prints the short code under the square, for
    typing in when a scan fails. They are independent.

    ``edge_to_edge`` says the printer leaves a white edge of its own above and below the
    label, as a P-touch does. A QR-only label, and a square beside a caption with
    nothing under it, then need no white of their own across the label: see
    ``_bare_square_edge_to_edge`` and ``_square_beside_caption``.
    """
    if width_mm <= 0 or height_mm <= 0:
        # Refused, not clamped: every later number is a fraction of one of these, and
        # Pillow would fail as "height and width must be > 0".
        raise ServiceRejectionError('label_size_invalid')

    raster = raster_for(width_mm, height_mm, dpi, max_height_px)
    target_w, target_h = raster.width_px, raster.height_px
    px_per_mm = raster.px_per_mm

    # scan_url() owns the one scan-link format; extract_scan_code unwraps it.
    qr_url = qr_url_override or scan_url(label.short_code, base_url)
    caption = label.description or None
    shares_the_label = not qr_only and caption is not None

    if edge_to_edge and qr_only and not show_code:
        return _png(_bare_square_edge_to_edge(qr_url, target_w, target_h), raster.dpi)

    img = Image.new('L', (target_w, target_h), color=255)
    draw = ImageDraw.Draw(img)

    padding = max(1, round(target_h * 0.03))
    # ``qr_only`` means "no caption", not "no text at all": both switches on is the code
    # alone, for a label pool nobody has described yet.
    prints_code = show_code
    code_line_h = (
        round(round(CODE_RATIO * target_h) * LINE_SPACING) if prints_code else 0
    )

    qr_room = target_h - 2 * padding - code_line_h
    # With no caption there is nothing to leave room for, and the square takes the room
    # it has.
    preferred = (
        round(width_mm * QR_WIDTH_SHARE * px_per_mm) if shares_the_label else qr_room
    )
    min_module_px = max(1, round(MIN_MODULE_MM * px_per_mm))
    qr_img = _render_qr(
        qr_url,
        min(qr_room, preferred),
        room_px=qr_room,
        ceiling_px=math.floor(QR_MAX_MM * px_per_mm),
        min_module_px=min_module_px,
    )
    gap = max(1, round(target_h * 0.06))
    if shares_the_label and caption:
        qr_img = _square_beside_caption(
            draw,
            qr_url,
            caption,
            qr_img,
            frame=_Frame(target_w, target_h, padding, gap),
            room_px=qr_room,
            min_module_px=min_module_px,
            edge_to_edge=edge_to_edge and not prints_code,
        )
    qr_px, qr_h = qr_img.size

    # QR and short code are one column, centred together. With no caption the column is
    # centred on the label, not left against its left edge.
    column_left = padding if shares_the_label else max(padding, (target_w - qr_px) // 2)
    column_top = (target_h - (qr_h + code_line_h)) // 2
    img.paste(qr_img, (column_left, column_top))
    if prints_code:
        _draw_code_under_qr(
            draw, label.short_code, column_left, column_top + qr_h, qr_px, target_h
        )

    if shares_the_label:
        text_x = column_left + qr_px + gap
        _render_caption(
            draw,
            caption,
            text_x=text_x,
            box_width=target_w - text_x - padding,
            box_height=target_h - 2 * padding,
            canvas_height=target_h,
        )

    return _png(img, raster.dpi)


def _png(img: Image.Image, dpi: float, *, optimize: bool = True) -> bytes:
    """The image as PNG bytes that state their resolution.

    Without it a driver or a viewer guesses the size and prints the label wrong.
    """
    buffer = io.BytesIO()
    img.save(buffer, format='PNG', optimize=optimize, dpi=(dpi, dpi))
    return buffer.getvalue()


def _render_qr(
    url: str, max_px: int, *, room_px: int, ceiling_px: int, min_module_px: int
) -> Image.Image:
    """The QR at a whole number of pixels per module, drawn once.

    Returns a square at most ``max_px`` across, usually a little less: the side is a
    multiple of the module count.

    ``max_px`` is a preference, ``min_module_px`` is not. When a long URL, or a small
    label, would put the modules under it, the square grows instead, up to ``room_px``.

    Error correction is level M, which rebuilds 15% of a damaged code. Only when the
    floor forces the growth, and the grown square would span more than ``ceiling_px`` of
    dark modules or more than ``room_px``, is level L (7%) taken, if it needs fewer
    modules. A long base URL beside a caption gets there: 58 characters need 37 dark
    modules at M, 18.8 mm at the floor, and 33 at L, 16.8 mm. A bare square never does:
    its ``max_px`` is its whole room.
    """

    def outgrows(modules: int) -> bool:
        dark_px = (modules - 2 * QR_BORDER) * min_module_px
        return modules * min_module_px > room_px or dark_px > ceiling_px

    qr = _qr_matrix(url, qrcode.constants.ERROR_CORRECT_M)
    modules = len(qr.get_matrix())
    if max_px // modules < min_module_px and outgrows(modules):
        sparer = _qr_matrix(url, qrcode.constants.ERROR_CORRECT_L)
        if len(sparer.get_matrix()) < modules:
            qr, modules = sparer, len(sparer.get_matrix())
    box = max_px // modules
    if box < min_module_px:
        box = min(min_module_px, room_px // modules)
    qr.box_size = max(1, box)
    grey: Image.Image = qr.make_image(fill_color='black', back_color='white').convert(
        'L'
    )
    return grey


def _bare_square_edge_to_edge(url: str, width_px: int, height_px: int) -> Image.Image:
    """A bare QR as tall as the label, for a printer with white edges of its own.

    On 24 mm tape a P-touch prints 128 dots across and leaves 3 mm white on either side,
    wider than the quiet zone a reader needs. So across the tape the square takes the
    whole height: a 29-module code gets 4 dots a module, 16.4 mm, instead of 3. Along
    the tape the quiet zone stays, and the label grows to hold it when it is shorter
    than the code with its quiet zone.

    Error correction stays at M: L would buy a bigger square by halving how much damage
    the code survives.
    """
    qr = _qr_matrix(url, qrcode.constants.ERROR_CORRECT_M)
    box = max(1, height_px // qr.modules_count)
    qr.box_size = box
    qr.border = 0
    square = qr.make_image(fill_color='black', back_color='white').convert('L')
    side = square.size[0]
    width = max(width_px, side + 2 * QR_BORDER * box)
    img = Image.new('L', (width, height_px), color=255)
    img.paste(square, ((width - side) // 2, (height_px - side) // 2))
    return img


def _square_beside_caption(
    draw: ImageDraw.ImageDraw,
    url: str,
    caption: str,
    third: Image.Image,
    *,
    frame: _Frame,
    room_px: int,
    min_module_px: int,
    edge_to_edge: bool,
) -> Image.Image:
    """The biggest square that leaves the caption the size it has beside a third.

    ``third`` is the square at its share of the label's width. The square grows a whole
    pixel a module at a time, up to the label's height, and keeps the biggest step at
    which the caption is still drawn whole at the size it has beside ``third``. It is
    drawn at M, as a bare square is.

    On a printer with white edges of its own (``edge_to_edge``) the square loses its
    quiet zone across the label and takes the whole height, as a bare one does. The
    quiet zone along the label stays, before the code and between it and the caption.
    """
    caption_room = frame.height - 2 * frame.padding
    max_size = round(CAPTION_RATIO * frame.height)

    def caption_size(square_width: int) -> int | None:
        box_width = frame.width - square_width - frame.gap - 2 * frame.padding
        if box_width <= 0:
            return None
        try:
            return _caption_size(draw, caption, box_width, caption_room, max_size)
        except OSError:
            # No usable font on this machine: there is no caption size to keep, so the
            # square stays at its third and ``_render_caption`` draws what it can.
            return None

    wanted = caption_size(third.size[0])
    if wanted is None:
        return third
    qr = _qr_matrix(url, qrcode.constants.ERROR_CORRECT_M)
    modules = len(qr.get_matrix())
    across = modules - 2 * QR_BORDER if edge_to_edge else modules
    top = (frame.height if edge_to_edge else room_px) // across
    # Where the room cannot hold the floor, the third is under it too, and the biggest
    # step the room holds is the one left to try.
    for box in range(top, min(min_module_px, top) - 1, -1):
        if modules * box <= third.size[0]:
            break
        size = caption_size(modules * box)
        if size is None or size < wanted:
            continue
        qr.box_size = box
        square: Image.Image = qr.make_image(
            fill_color='black', back_color='white'
        ).convert('L')
        if edge_to_edge:
            quiet = QR_BORDER * box
            square = square.crop((0, quiet, square.size[0], square.size[1] - quiet))
        return square
    return third


def _qr_matrix(url: str, error_correction: int) -> qrcode.QRCode:
    """The smallest QR that holds *url* at one error-correction level."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=error_correction,
        box_size=1,
        border=QR_BORDER,
    )
    qr.add_data(url)
    qr.make(fit=True)
    return qr


def _draw_code_under_qr(
    draw: ImageDraw.ImageDraw,
    short_code: str,
    left: int,
    top: int,
    width: int,
    canvas_height: int,
) -> None:
    """The short code centred under the square, shrunk to the square's width."""

    def fits(size: int) -> bool:
        bbox = draw.textbbox((0, 0), short_code, font=_font(size))
        return bbox[2] - bbox[0] <= width

    size = _largest_fitting(fits, round(CODE_RATIO * canvas_height))
    if size is None:
        # A code wider than the square at the smallest size has nowhere to wrap. The cut
        # is marked, because an unmarked one gets typed in as a whole code.
        font = _font(MIN_FONT_PX)
        text = _clipped_to_width(draw, short_code, font, width)
    else:
        font = _font(size)
        text = short_code
    bbox = draw.textbbox((0, 0), text, font=font)
    draw.text((left + (width - (bbox[2] - bbox[0])) // 2, top), text, fill=0, font=font)


#: What a line break may not divide: a run without spaces, or a figure with
#: the short unit after it ("10 W", "1,5 l", "230 V,").
_WORD = re.compile(r'\S*\d\s+(?:[^\W\d_]{1,3}|%|°[CF])(?![^\s),.;:/])\S*|\S+')


def _wrapped_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont,
    max_width: int,
    *,
    split_long_words: bool = False,
) -> list[str]:
    """Break `text` into lines, each no wider than `max_width` if it can be.

    A word longer than the whole box gets a line to itself and overflows it: hyphenating
    a product name would invent a break. ``_overflows`` stops such a size from being
    accepted.

    ``split_long_words`` is for when no size works at all: an unbroken run wider than
    the box is cut into pieces that fit rather than run off the label.
    """
    lines: list[str] = []
    current: list[str] = []
    for word in (' '.join(found.split()) for found in _WORD.findall(text)):
        candidate = ' '.join([*current, word])
        bbox = draw.textbbox((0, 0), candidate, font=font)
        if bbox[2] - bbox[0] <= max_width:
            current.append(word)
            continue
        if current:
            lines.append(' '.join(current))
            current = []
        if split_long_words and _text_width(draw, word, font) > max_width:
            *whole, last = _split_to_width(draw, word, font, max_width)
            lines.extend(whole)
            current = [last]
        else:
            current = [word]
    if current:
        lines.append(' '.join(current))
    return lines


def _text_width(
    draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont
) -> int:
    """How wide `text` comes out, rounded up.

    ``textbbox`` measures in floats: rounding 40.4 down to 40 would pass a line that is
    too wide.
    """
    bbox = draw.textbbox((0, 0), text, font=font)
    return math.ceil(bbox[2] - bbox[0])


def _clipped_to_width(
    draw: ImageDraw.ImageDraw,
    text: str,
    font: ImageFont.FreeTypeFont,
    max_width: int,
) -> str:
    """As much of `text` as fits `max_width`, with an ellipsis for the rest.

    The ellipsis matters: a code cut without one looks like a whole code, and somebody
    types it in when a scan fails.
    """
    ellipsis = '\u2026'
    if _text_width(draw, text, font) <= max_width:
        return text
    kept = ''
    for char in text:
        if _text_width(draw, kept + char + ellipsis, font) > max_width:
            break
        kept += char
    return (kept + ellipsis) if kept else ellipsis


def _split_to_width(
    draw: ImageDraw.ImageDraw,
    word: str,
    font: ImageFont.FreeTypeFont,
    max_width: int,
) -> list[str]:
    """One over-long run cut into pieces, none wider than `max_width`.

    At least one character goes on every piece even when a single glyph is wider than
    the box, so the loop cannot stall.
    """
    pieces: list[str] = []
    current = ''
    for char in word:
        if current and _text_width(draw, current + char, font) > max_width:
            pieces.append(current)
            current = char
        else:
            current += char
    pieces.append(current)
    return pieces


def _overflows(
    draw: ImageDraw.ImageDraw,
    lines: list[str],
    font: ImageFont.FreeTypeFont,
    max_width: int,
) -> bool:
    """True when any line is wider than the box it has to sit in: a caption whose longest
    word does not fit overflows, however few its lines.
    """
    return any(draw.textbbox((0, 0), line, font=font)[2] > max_width for line in lines)


def _largest_fitting(fits: Callable[[int], bool], ceiling: int) -> int | None:
    """The biggest font size for which `fits` holds, by bisection.

    ``None`` when even ``MIN_FONT_PX`` does not fit: the caller must then cut the text,
    not draw it at the floor and off the label.
    """
    low, high = MIN_FONT_PX, max(MIN_FONT_PX, ceiling)
    best: int | None = None
    while low <= high:
        mid = (low + high) // 2
        if fits(mid):
            best, low = mid, mid + 1
        else:
            high = mid - 1
    return best


def _caption_size(
    draw: ImageDraw.ImageDraw,
    text: str,
    max_width: int,
    max_height: int,
    max_size: int,
    max_lines: int = CAPTION_MAX_LINES,
) -> int | None:
    """The largest size at which `text` fits its box whole, or None."""

    def fits(size: int) -> bool:
        font = _font(size)
        lines = _wrapped_lines(draw, text, font, max_width)
        return (
            len(lines) <= max_lines
            and not _overflows(draw, lines, font, max_width)
            and len(lines) * round(size * LINE_SPACING) <= max_height
        )

    return _largest_fitting(fits, min(max_height, max_size))


def _fitted_caption(
    draw: ImageDraw.ImageDraw,
    text: str,
    max_width: int,
    max_height: int,
    max_lines: int,
    max_size: int,
) -> tuple[ImageFont.FreeTypeFont, list[str], int]:
    """The largest size at which `text` fits the space it has been given.

    ``max_height`` bounds the whole block, ``max_size`` a single line. By height alone,
    two words would grow to fill a 24 mm label; by size alone, three lines would run off
    the bottom.
    """
    size = _caption_size(draw, text, max_width, max_height, max_size, max_lines)
    if size is not None:
        font = _font(size)
        return (
            font,
            _wrapped_lines(draw, text, font, max_width)[:max_lines],
            round(size * LINE_SPACING),
        )

    # Nothing fits: the caption has a run with no space (a serial number, a URL) wider
    # than its box even at the smallest size. It is cut into pieces that fit; the line
    # budget still applies, so a run that exhausts it loses its tail.
    font = _font(MIN_FONT_PX)
    return (
        font,
        _wrapped_lines(draw, text, font, max_width, split_long_words=True)[:max_lines],
        round(MIN_FONT_PX * LINE_SPACING),
    )


def _render_caption(
    draw: ImageDraw.ImageDraw,
    caption: str | None,
    *,
    text_x: int,
    box_width: int,
    box_height: int,
    canvas_height: int,
) -> None:
    """Draw the caption beside the QR, at one size whatever else is printed.

    It shrinks only when the text is too long for the room, never because the code is
    printed.
    """
    if not caption or box_width <= 0 or box_height <= 0:
        return

    try:
        font, lines, line_height = _fitted_caption(
            draw,
            caption,
            box_width,
            box_height,
            max_lines=CAPTION_MAX_LINES,
            max_size=round(CAPTION_RATIO * canvas_height),
        )
        start_y = (canvas_height - len(lines) * line_height) // 2
        for index, line in enumerate(lines):
            draw.text((text_x, start_y + index * line_height), line, fill=0, font=font)
    except OSError as exc:
        # No usable font on this machine: a QR with no caption still scans.
        logger.error(f'Font loading failed: {exc}')
        draw.text(
            (text_x, canvas_height // 2),
            caption[:20],
            fill=0,
            font=ImageFont.load_default(),
        )


def generate_label_batch_png(
    labels: Sequence[LabelLike],
    width_mm: float = 50.0,
    height_mm: float = 24.0,
    columns: int = 100,
    base_url: str = 'http://localhost:5173',
    qr_only: bool = False,
    show_code: bool = False,
    *,
    dpi: float = LABEL_DPI,
    max_height_px: int | None = None,
    edge_to_edge: bool = False,
) -> bytes:
    """Several labels in one sheet, with no margin at its edges."""
    if not labels:
        raise ServiceRejectionError('no_labels_available')

    # The grid is measured from the widest tile, so none lands on its neighbour.
    tiles = [
        Image.open(
            io.BytesIO(
                generate_label_png(
                    label,
                    width_mm,
                    height_mm,
                    base_url=base_url,
                    qr_only=qr_only,
                    show_code=show_code,
                    dpi=dpi,
                    max_height_px=max_height_px,
                    edge_to_edge=edge_to_edge,
                )
            )
        )
        for label in labels
    ]

    return sheet_png(
        tiles, columns, raster_for(width_mm, height_mm, dpi, max_height_px).dpi
    )


def sheet_png(tiles: Sequence[Image.Image], columns: int, dpi: float) -> bytes:
    """Rendered labels laid out in a grid, with no margin at the sheet's edges."""
    label_w = max(tile.width for tile in tiles)
    label_h = max(tile.height for tile in tiles)
    gap = 10
    actual_cols = min(len(tiles), columns)
    rows = math.ceil(len(tiles) / actual_cols)

    img_w = actual_cols * label_w + (actual_cols - 1) * gap
    img_h = rows * label_h
    # The sheet is in the tiles' mode, greyscale, so their antialiasing survives.
    batch_img = Image.new(tiles[0].mode, (img_w, img_h), color=255)

    for idx, tile in enumerate(tiles):
        col, row = idx % actual_cols, idx // actual_cols
        batch_img.paste(tile, (col * (label_w + gap), row * label_h))

    # The sheet states the tiles' resolution, so a driver prints each label at its size.
    # Not optimized: on a sheet of a hundred labels the smaller file is not worth the
    # time.
    return _png(batch_img, dpi, optimize=False)
