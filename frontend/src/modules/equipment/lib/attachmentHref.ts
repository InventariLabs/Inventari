import { webLinkOrNull } from "@/lib/utils";

/**
 * Allows local `/uploads/...` paths and absolute http(s) URLs (S3) only. A path
 * goes through the browser's URL parser, which drops tabs and newlines and
 * reads `\` as `/`, so `/<tab>/host` would open another site; only one landing
 * on this origin is linked.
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
