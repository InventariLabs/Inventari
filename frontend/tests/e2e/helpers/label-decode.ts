import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect } from "./measured-expect";

/** The decoder the app's own camera screens use, run on a downloaded label. */
const DECODER = fileURLToPath(
  new URL(
    "../../../node_modules/html5-qrcode/html5-qrcode.min.js",
    import.meta.url,
  ),
);

/** The second reader the camera screens pair with it when it misses a QR. */
const SECOND_DECODER = fileURLToPath(
  new URL("../../../node_modules/jsqr/dist/jsQR.js", import.meta.url),
);

/**
 * What a reader finds in a label image: the Code 128 bars (what a USB 1D
 * scanner reads) or the QR (what a phone camera reads). Decoded in the page
 * with the libraries the camera screens ship, from the very bytes the
 * download gave, so the file is checked and not only the request that asked
 * for it.
 */
export async function decodeLabel(
  page: Page,
  png: Buffer,
  kind: "bars" | "qr",
  /** The part of the width to read, left to right: a scanner is aimed at one symbol. */
  aim: [number, number] = [0, 1],
): Promise<string | null> {
  if (!(await page.evaluate(() => "Html5Qrcode" in window))) {
    await page.addScriptTag({ path: DECODER });
  }
  if (kind === "qr" && !(await page.evaluate(() => "jsQR" in window))) {
    await page.addScriptTag({ path: SECOND_DECODER });
  }
  return page.evaluate(
    async ({ base64, kind, aim }) => {
      const lib = window as unknown as {
        Html5Qrcode: new (
          id: string,
          config: object,
        ) => {
          scanFile(file: File, show: boolean): Promise<string>;
          clear(): void;
        };
        Html5QrcodeSupportedFormats: Record<string, number>;
        jsQR: (
          data: Uint8ClampedArray,
          width: number,
          height: number,
          options: { inversionAttempts: string },
        ) => { data: string } | null;
      };
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      // The sheet is drawn at 12 px to the millimetre; with a QR beside them
      // the bars are about two pixels a module, which the decoder wants
      // larger. Enlarging by whole pixels (no smoothing) adds nothing the
      // file does not hold.
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const left = Math.round(bitmap.width * aim[0]);
      const width = Math.round(bitmap.width * aim[1]) - left;
      const crop = (scale: number) => {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const context = canvas.getContext("2d")!;
        context.imageSmoothingEnabled = false;
        context.drawImage(
          bitmap,
          left,
          0,
          width,
          bitmap.height,
          0,
          0,
          canvas.width,
          canvas.height,
        );
        return canvas;
      };

      const read = async (canvas: HTMLCanvasElement) => {
        const enlarged = await new Promise<Blob>((resolve) =>
          canvas.toBlob((blob) => resolve(blob!), "image/png"),
        );
        const file = new File([enlarged], "label.png", { type: "image/png" });
        const host = document.createElement("div");
        host.id = "label-decoder";
        document.body.appendChild(host);
        const reader = new lib.Html5Qrcode("label-decoder", {
          formatsToSupport: [
            kind === "bars"
              ? lib.Html5QrcodeSupportedFormats.CODE_128
              : lib.Html5QrcodeSupportedFormats.QR_CODE,
          ],
          useBarCodeDetectorIfSupported: false,
          verbose: false,
        });
        try {
          return await reader.scanFile(file, false);
        } catch {
          return null;
        } finally {
          reader.clear();
          host.remove();
        }
      };

      // The bundled zxing locator rejects some valid QR matrices at one module
      // size while reading them at another: a shelf label's QR is 6-12 px a
      // module before scaling, and the 3-4 px its locator prefers is a
      // half or a third of that. The bars decode at the enlargement the file
      // was drawn at, so they are read once.
      const scales = kind === "qr" ? [2, 0.5, 1 / 3] : [2];
      for (const scale of scales) {
        const text = await read(crop(scale));
        if (text) return text;
      }
      if (kind !== "qr") return null;
      // A matrix the locator rejects at every size is what the camera screens
      // hand to jsQR (see `src/hooks/qrFallback.ts`); the same second reader
      // closes the gap here instead of reporting a good label as unreadable.
      const canvas = crop(2);
      const picture = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height);
      return (
        lib.jsQR(picture.data, picture.width, picture.height, {
          inversionAttempts: "dontInvert",
        })?.data ?? null
      );
    },
    { base64: png.toString("base64"), kind, aim },
  );
}

/**
 * Presses a label sheet's "Send to printer" and, when the button asks which
 * printer, picks `printer`. Specs announce printers of their own in the one
 * organization they share, so how many it knows depends on what ran before:
 * with one the button sends at once, with several it lists them.
 */
export async function sendToPrinter(
  page: Page,
  sheet: Locator,
  printer: string,
) {
  await sheet.getByRole("button", { name: "Send to printer" }).click();
  const chooser = page.getByRole("dialog", { name: "Choose a printer" });
  // The toast of a job already queued, online ("Sent to") or not.
  const queued = page.getByText(new RegExp(`^(Sent to|Queued for) ${printer}`));
  await expect(chooser.or(queued).first()).toBeVisible();
  if (await chooser.isVisible()) {
    await chooser.getByRole("button", { name: printer }).click();
  }
}

export async function download(page: Page, button: () => Promise<void>) {
  const pending = page.waitForEvent("download");
  await button();
  const file = await pending;
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) {
    chunks.push(chunk as Buffer);
  }
  return { name: file.suggestedFilename(), bytes: Buffer.concat(chunks) };
}
