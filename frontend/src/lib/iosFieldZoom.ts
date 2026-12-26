/** An iPad asks for desktop pages and calls itself a Mac; no Mac has a touch screen. */
function isIos({ userAgent, maxTouchPoints }: Navigator): boolean {
  return (
    /iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  );
}

/**
 * Keeps an iPhone from zooming the page when a field under 16px takes the
 * focus, which it does not undo. iOS still lets the reader zoom with two
 * fingers past this limit. Android would forbid it, so nothing changes there.
 */
export function keepIosFromZoomingFields(device: Navigator = navigator): void {
  if (!isIos(device)) return;
  const viewport = document.querySelector<HTMLMetaElement>(
    'meta[name="viewport"]',
  );
  if (viewport && !viewport.content.includes("maximum-scale"))
    viewport.content += ", maximum-scale=1";
}
