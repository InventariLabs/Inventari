/**
 * Every module's static paths, settings sections (`/settings/<path>`) included,
 * read without importing the module.
 *
 * The registry only holds the modules an organization has switched on, so it
 * cannot tell `NotFoundPage` which switched-off module owns a path. Paths only,
 * no components or API layer: nothing a signed-out reader or a switched-off
 * module should pull in.
 *
 * `modulePaths.test.ts` registers every module and compares, so a route added
 * or moved without this table fails there. A module that owns no path is absent
 * on purpose.
 */
export interface ModulePaths {
  basePath: string | null;
  paths: readonly string[];
}

export const MODULE_PATHS: Readonly<Record<string, ModulePaths>> = {
  approvals: {
    basePath: "/approvals",
    paths: [
      "/approvals",
      "/approvals/workflows",
      "/approvals/settings",
      "/settings/modules/approvals",
    ],
  },
  warehouse: {
    basePath: "/warehouse",
    paths: [
      "/warehouse",
      "/warehouse/all",
      "/warehouse/todo",
      "/warehouse/requests",
      "/warehouse/board",
      "/warehouse/approvals",
      "/warehouse/history",
      "/warehouse/register",
      "/warehouse/scan",
      "/warehouse/receive",
      "/warehouse/issue",
      "/warehouse/move",
      "/warehouse/templates",
      "/warehouse/putaway-rules",
      "/warehouse/location-settings",
      "/warehouse/occupancy",
      "/warehouse/occupancy/:locationId",
      "/warehouse/settings",
      "/warehouse/profile",
      "/warehouse/periods",
      "/warehouse/cost-variances",
      "/warehouse/documents/:id",
    ],
  },
  equipment: {
    basePath: "/equipment",
    paths: [
      "/equipment",
      "/equipment/add",
      "/equipment/assets",
      "/equipment/my",
      "/equipment/inspections",
      "/equipment/categories",
      "/equipment/templates",
      "/equipment/locations",
      "/equipment/locations/archived",
      "/equipment/campaigns",
      "/equipment/campaigns/:id",
      "/equipment/settings",
      "/equipment/:id",
      "/equipment/:id/edit",
    ],
  },
  example_widgets: { basePath: "/widgets", paths: ["/widgets"] },
  inventory: {
    basePath: "/inventory",
    paths: [
      "/inventory",
      "/inventory/items",
      "/inventory/items/archived",
      "/inventory/items/add",
      "/inventory/items/:id",
      "/inventory/stock",
      "/inventory/lots",
      "/inventory/stock/as-of",
      "/inventory/stock/value-movement",
      "/inventory/lots/:id",
      "/inventory/moves",
      "/inventory/labels",
      "/inventory/categories",
      "/inventory/scan",
    ],
  },
  launcher: { basePath: null, paths: ["/"] },
  mcp_server: {
    basePath: "/mcp-server",
    paths: ["/mcp-server", "/settings/modules/mcp_server"],
  },
  maker: {
    basePath: "/maker",
    paths: [
      "/maker",
      "/maker/recipes/new",
      "/maker/recipes/:recipeId",
      "/maker/production",
      "/maker/production/plan",
      "/maker/production/new",
      "/maker/production/:orderId",
      "/maker/production/:orderId/record",
      "/maker/settings",
      "/maker/recipes",
      "/maker/bom",
      "/settings/modules/maker",
    ],
  },
  partners: { basePath: "/partners", paths: ["/partners", "/partners/:id"] },
  // Modules whose only screen is a settings section own its address, so when
  // switched off it answers "this module is off" with the way to the store, not
  // a plain 404.
  api_keys: { basePath: null, paths: ["/settings/api-keys"] },
  webhooks: { basePath: null, paths: ["/settings/webhooks"] },
  stats: {
    basePath: null,
    paths: [
      "/inventory/stats",
      "/inventory/stats/analytics",
      "/inventory/stats/waste",
      "/inventory/stats/reconciliation",
      "/settings/modules/stats",
    ],
  },
  // Rendered in the inventory shell (`ModuleRoute.shell`), owned here.
  stock_takes: {
    basePath: "/stock-takes",
    paths: [
      "/inventory/stock-takes",
      "/inventory/stock-takes/count",
      "/inventory/stock-takes/:id/counting",
      "/inventory/stock-takes/:id/report",
    ],
  },
  printing: { basePath: null, paths: ["/labels/scan/:code"] },
  purchase_orders: {
    basePath: "/purchase-orders",
    paths: [
      "/purchase-orders",
      "/purchase-orders/templates",
      "/purchase-orders/settings",
      "/purchase-orders/pricelist",
      "/purchase-orders/reorder-rules",
      "/purchase-orders/:id",
      "/purchase-orders/:id/linked-receipts",
    ],
  },
  order_link: {
    basePath: "/order-link",
    paths: ["/order-link", "/order-link/settings", "/order-link/guide"],
  },
  recipes: {
    basePath: "/recipes",
    paths: [
      "/recipes",
      "/recipes/settings",
      "/recipes/ingredient-data",
      "/recipes/unlinked-ingredients",
      "/recipes/new",
      "/recipes/:id",
      "/recipes/:id/edit",
      "/recipes/meal-planner",
      "/recipes/meal-planner/:id",
    ],
  },
  rentals: {
    basePath: "/rentals",
    paths: [
      "/rentals",
      "/rentals/requests",
      "/rentals/customer-page",
      "/rentals/calendar",
      "/rentals/bookings",
      "/rentals/bookings/new",
      "/rentals/bookings/:id",
      "/rentals/bookings/:id/pickup",
      "/rentals/kits",
      "/rentals/blocks",
      "/rentals/settings",
      "/rentals/guide",
    ],
  },
  sales: {
    basePath: "/sales",
    paths: [
      "/sales",
      "/sales/orders",
      "/sales/orders/new",
      "/sales/orders/:id",
      "/sales/prices",
      "/sales/report",
      "/sales/import",
      "/sales/guide",
    ],
  },
  shopping_lists: {
    basePath: "/shopping-lists",
    paths: ["/shopping-lists", "/shopping-lists/:id"],
  },
  // Rendered in the inventory shell (`ModuleRoute.shell`), owned here.
  spaces: {
    basePath: null,
    paths: [
      "/inventory/locations",
      "/inventory/locations/zone/:zoneId",
      "/inventory/locations/archived",
      "/inventory/locations/:id",
    ],
  },
};
