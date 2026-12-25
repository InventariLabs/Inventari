import { logger } from "@/utils/logger";
import { ReadableError } from "@/lib/errors";
import i18n from "@/i18n/config";
// The library's own script, served from this origin. Its web worker loads the
// library with importScripts, by default from a CDN that the page's script-src
// refuses, and the shrink then runs on the page's own thread. The worker is a
// blob:, so it needs an absolute address and the build's relative one is
// resolved against the page.
import shrinkLibraryPath from "browser-image-compression/dist/browser-image-compression.js?url";

const shrinkLibraryUrl = () =>
  new URL(shrinkLibraryPath, window.location.href).href;

export async function compressImage(
  file: File,

  maxWidth = 1024,

  quality = 0.8,
): Promise<File> {
  const options = {
    maxSizeMB: 0.8,

    maxWidthOrHeight: maxWidth,

    useWebWorker: true,

    libURL: shrinkLibraryUrl(),

    initialQuality: quality,

    fileType: "image/jpeg",
  };

  try {
    const { default: imageCompression } =
      await import("browser-image-compression");
    const compressedFile = await imageCompression(file, options);

    return compressedFile;
  } catch (error) {
    logger.error("Compression failed, using original:", error);

    return file;
  }
}

const SHRINKABLE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const UPLOADABLE_TYPES = [...SHRINKABLE_TYPES, "image/gif"];

/** Longest side of a stored photo, in pixels: sharp on a detail screen. */
const UPLOAD_IMAGE_MAX_SIDE = 1600;

/**
 * The one gate every picture upload passes before its size is checked: a
 * format the server cannot store is refused, and a JPEG, PNG or WebP is shrunk
 * in the browser, keeping its orientation and its type (so a logo stays
 * transparent).
 *
 * `imageOnly` is for endpoints that take pictures and nothing else. An
 * attachment endpoint takes documents too, so there only a file that claims to
 * be a picture is held to the picture rules.
 */
export async function prepareImageUpload(
  file: File,
  { imageOnly = true }: { imageOnly?: boolean } = {},
): Promise<File> {
  const isPicture = file.type.startsWith("image/");
  if (!isPicture && !imageOnly) return file;
  if (!UPLOADABLE_TYPES.includes(file.type)) {
    // Shown by the caller that catches it, through extractApiError.
    throw new ReadableError(i18n.t("common:errors.imageFormatUnsupported"));
  }
  if (!SHRINKABLE_TYPES.includes(file.type)) return file;
  try {
    // Loaded on first use: this module sits on the startup path through the
    // API clients.
    const { default: imageCompression } =
      await import("browser-image-compression");
    const shrunk = await imageCompression(file, {
      maxSizeMB: 1,
      maxWidthOrHeight: UPLOAD_IMAGE_MAX_SIDE,
      useWebWorker: true,
      libURL: shrinkLibraryUrl(),
    });
    // The library can hand back a Blob, which a multipart upload names "blob":
    // the server's extension check and the stored name need the picture's own.
    return shrunk.size < file.size
      ? new File([shrunk], file.name, { type: shrunk.type || file.type })
      : file;
  } catch (error) {
    logger.error("Shrinking failed, using original:", error);
    return file;
  }
}
