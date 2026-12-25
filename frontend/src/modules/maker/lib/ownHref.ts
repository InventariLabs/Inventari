/** Only a path on this app's own origin is a link: `/uploads/...`. */
export function ownHref(url: string): string | null {
  if (!url.startsWith("/")) return null;
  try {
    const here = window.location.origin;
    return new URL(url, here).origin === here ? url : null;
  } catch {
    return null;
  }
}
