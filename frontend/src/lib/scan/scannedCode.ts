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
