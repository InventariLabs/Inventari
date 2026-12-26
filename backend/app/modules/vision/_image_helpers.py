"""Image processing helpers for Vision AI: pure functions, no LLM or DB."""

import io

from PIL import Image, ImageOps

from app.core.upload_validation import decode_image


def compress_image(
    image_bytes: bytes,
    max_size: tuple[int, int] = (1600, 1600),
    quality: int = 85,
) -> bytes:
    """Compress and resize an image, returning JPEG bytes."""
    # Decoded with a bound on its canvas: scaling the photograph down takes
    # all of its pixels first.
    img: Image.Image = decode_image(image_bytes)

    # A phone stores a portrait photograph sideways and says so in EXIF. The JPEG
    # written below carries no EXIF, so the turn is applied here.
    img = ImageOps.exif_transpose(img)

    # JPEG holds only colour or grey: transparency, a palette, CMYK or 16-bit grey would
    # be refused by the save below.
    if img.mode not in ('RGB', 'L'):
        img = img.convert('RGB')

    if img.width > max_size[0] or img.height > max_size[1]:
        img.thumbnail(max_size, Image.Resampling.LANCZOS)

    buffer = io.BytesIO()
    img.save(buffer, format='JPEG', quality=quality, optimize=True)
    return buffer.getvalue()
