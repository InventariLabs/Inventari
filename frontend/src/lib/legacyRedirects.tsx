import {
  Navigate,
  useLocation,
  useParams,
  type Params,
} from "react-router-dom";

/**
 * An address the app answers by forwarding, kept so a bookmark, a printed label
 * or a mail link still lands. `from` is a route path relative to the parent it
 * is mounted under. `to` is the new address; a function receives the route's
 * params (`:id`, and `*` for a splat). `keepSearch` carries the query string
 * and hash across, for an address that is a filter or a deep link.
 */
export interface LegacyRedirect {
  from: string;
  to: string | ((params: Params) => string);
  keepSearch?: boolean;
}

/** Top-level addresses from before the inventory tree and settings moved. */
export const LEGACY_REDIRECTS: LegacyRedirect[] = [
  // Webhooks have one screen, in settings: a flat route has no
  // PageHeaderContext above it, and the header carries "Add webhook".
  { from: "webhooks", to: "/settings/webhooks" },
  // Inventory paths.
  { from: "items", to: "/inventory/items", keepSearch: true },
  { from: "items/add", to: "/inventory/items/add" },
  {
    from: "items/:id",
    to: ({ id }) =>
      id ? `/inventory/items/${encodeURIComponent(id)}` : "/inventory/items",
  },
  { from: "categories", to: "/inventory/categories" },
  { from: "scan", to: "/inventory/scan", keepSearch: true },
  // The address a printed QR opens (see backend scan_links): one letter,
  // because every byte of it makes the printed code denser. A catch-all rather
  // than `:code`, so a document number keeps its slashes (`/s/IN/2026/0001`).
  {
    from: "s/*",
    to: (params) => {
      const code = params["*"] ?? "";
      return code
        ? `/inventory/scan?code=${encodeURIComponent(code)}`
        : "/inventory/scan";
    },
  },
  { from: "storages", to: "/inventory/locations" },
  { from: "storages/:id", to: ({ id }) => `/inventory/locations/${id ?? ""}` },
  { from: "labels", to: "/inventory/labels" },
  { from: "stats", to: "/inventory/stats" },
  { from: "stats/inventory", to: "/inventory/stats" },
  { from: "stats/analytics", to: "/inventory/stats/analytics" },
  { from: "stock-takes", to: "/inventory/stock-takes" },
  {
    from: "stock-takes/:id/counting",
    to: ({ id }) => `/inventory/stock-takes/${id ?? ""}/counting`,
  },
];

/** Settings addresses that were renamed or folded into another screen. */
export const LEGACY_SETTINGS_REDIRECTS: LegacyRedirect[] = [
  // One screen holds the module set and the single-module toggles.
  { from: "workspace", to: "/settings/my-modules" },
  { from: "focus", to: "/settings/my-modules" },
  { from: "modules", to: "/apps" },
  { from: "developer", to: "/settings/ai" },
];

/** Forwards to a legacy address's replacement, replacing the history entry. */
export function LegacyRedirectTo({
  to,
  keepSearch,
}: Pick<LegacyRedirect, "to" | "keepSearch">) {
  const params = useParams();
  const { search, hash } = useLocation();
  const target = typeof to === "function" ? to(params) : to;
  return (
    <Navigate to={keepSearch ? `${target}${search}${hash}` : target} replace />
  );
}
