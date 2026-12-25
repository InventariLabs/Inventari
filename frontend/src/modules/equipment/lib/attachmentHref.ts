import { webLinkOrNull } from "@/lib/utils";

/**
 * Local storage hands out root-relative `/uploads/...` paths, S3 absolute
 * http(s) URLs. Anything else (`javascript:`, `data:`, protocol-relative
 * `//host`) is not rendered as a link.
 *
 * A path is put to the browser's own URL parser, not to a pattern: the
 * parser drops tabs and newlines and reads `\` as `/` before it resolves,
 * so `/<tab>/host` begins with a single slash and still opens another site.
 * Only a path that lands on this origin stays a link.
 */
export function attachmentHrefOrNull(url: string): string | null {
  if (!url.startsWith("/")) return webLinkOrNull(url);
  const here = window.location.origin;
  try {
    return new URL(url, here).origin === here ? url : null;
  } catch {
    return null; // `/<tab>/[` and the like: no host the parser accepts
  }
}
