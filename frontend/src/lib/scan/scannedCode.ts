/** A label's scan address, in the three shapes labels have been printed with:
 *  the short path, the app's own scan page and the `?code=` query. */
const SCAN_ADDRESS =
  /^https?:\/\/(?:\[[^\]/]*\]|[^/?#[\]]+)(?:\/(?:s|labels\/scan)\/([^?#]+)|\/[^?#]*\?(?:[^#]*&)?code=([^&#]+))/i;

/**
 * The code a scan names, out of the address the sticker wrapped it in: a 2D
 * hardware scanner types the whole address into the field. Anything that is not
 * such an address is the code as read. The server reads the same shapes
 * (`app.core.scan_links`).
 */
export function scannedCode(raw: string): string {
  const read = raw.trim();
  const match = SCAN_ADDRESS.exec(read);
  const code = match?.[1] ?? match?.[2];
  if (!code) return read;
  try {
    return decodeURIComponent(code);
  } catch {
    return read;
  }
}

/**
 * A hyphenated ISBN-13 (`978-83-7578-063-5`) as the barcode under it; any other
 * code as given. The server saves it so (`fold_hyphens`,
 * `backend/app/core/barcode.py`); a screen that compares a typed code itself
 * asks here.
 */
export function foldHyphens(code: string): string {
  if (!code.includes("-")) return code;
  const digits = code.replace(/[\s-]+/g, "");
  if (!/^\d{13}$/.test(digits)) return code;
  const sum = [...digits].reduce(
    (total, digit, at) => total + Number(digit) * (at % 2 ? 3 : 1),
    0,
  );
  return sum % 10 === 0 ? digits : code;
}
