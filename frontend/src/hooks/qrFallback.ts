import jsQR from "jsqr";

/**
 * The second QR reader. A module of its own, imported when the camera starts, to
 * keep the library off the startup path.
 */
export function decodeQrFallback(image: ImageData): string | null {
  return (
    jsQR(image.data, image.width, image.height, {
      inversionAttempts: "dontInvert",
    })?.data ?? null
  );
}
