import jsQR from "jsqr";

/**
 * The text of a QR in the frame, decoded by the second reader.
 *
 * Its own module so the decoder travels with the camera, not with every
 * screen that can open one: `useScanCamera` imports this file when the
 * camera starts, and the library stays out of the startup path.
 */
export function decodeQrFallback(image: ImageData): string | null {
  return (
    jsQR(image.data, image.width, image.height, {
      inversionAttempts: "dontInvert",
    })?.data ?? null
  );
}
