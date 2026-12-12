/**
 * Screens that fill the window themselves below `lg:` and, from `lg:` up, take
 * the room the shell leaves under its bars and page title.
 *
 * The shell and the module shell both read this list: the first gives the page
 * its height, the second lets the screen grow into it.
 */
export const NOPAD_ROUTE_PREFIXES = ["/inventory/scan", "/scan"] as const;

export const isNopadRoute = (pathname: string) =>
  NOPAD_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
