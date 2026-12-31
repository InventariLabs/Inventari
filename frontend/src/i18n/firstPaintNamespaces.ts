/**
 * The core namespaces fetched before the first render: what a page without an
 * account reads (`categories` for `categoryLabel` of the public SDK). The others
 * follow before the signed-in application is drawn. The build cuts the
 * translation chunks by this list too (vite.config.ts).
 */
export const FIRST_PAINT_NAMESPACES = ["auth", "categories", "common"] as const;
