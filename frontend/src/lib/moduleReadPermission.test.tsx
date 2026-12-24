import { cleanup, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";

import { AccessRefused } from "@/components/ui/AccessRefused";
import { moduleRegistry, type ModuleRoute } from "./moduleRegistry";
import { shellRoutes } from "./moduleRegistry/shellRoutes";

const loaders = import.meta.glob("../modules/*/module.ts");
const names = Object.keys(loaders).map((path) => path.split("/").at(-2)!);

/**
 * A screen that does not say what it takes to read it is opened for a role the
 * server refuses, and meets it with every control and one refusal per request.
 * A screen that is every role's says so with an empty list.
 */
describe("the read each module screen asks for", () => {
  let routes: ModuleRoute[];

  beforeAll(async () => {
    await Promise.all(Object.values(loaders).map((load) => load()));
    const { shellModules, flatRoutes } = shellRoutes(
      names.map((name) => moduleRegistry.getModule(name)!),
    );
    routes = [...shellModules.flatMap((m) => m.routes), ...flatRoutes];
  });

  it("is declared for every route", () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(routes.filter((r) => !r.readPermission).map((r) => r.path)).toEqual(
      [],
    );
  });

  /**
   * The endpoints behind these screens accept more keys, or another one, than
   * the module's own read: a role holding just that key is served by the
   * server, so the route tree may not turn it away.
   */
  it.each([
    ["/inventory/items", "items:write"],
    ["/inventory/items/add", "items:write"],
    ["/inventory/items/:id", "equipment:read"],
    ["/inventory/items/archived", "equipment:read"],
    ["/inventory/categories", "categories:read"],
    ["/inventory/categories", "equipment:read"],
    ["/inventory/categories", "warehouse:read"],
    ["/equipment/add", "equipment:write"],
    ["/equipment/:id/edit", "equipment:write"],
    ["/equipment/:id", "items:read"],
    ["/equipment/categories", "categories:read"],
    ["/equipment/categories", "warehouse:read"],
    ["/equipment/locations", "locations:read"],
    ["/equipment/locations", "warehouse:read"],
    ["/equipment/locations/archived", "locations:read"],
    ["/equipment/settings", "admin:access"],
    ["/recipes/settings", "admin:access"],
    ["/maker/recipes/new", "maker:manage"],
    ["/sales/import", "sales:write"],
    ["/sales/report", "sales:margin"],
  ])("opens %s to a role holding only %s", (path, permission) => {
    expect(routes.find((r) => r.path === path)?.readPermission).toContain(
      permission,
    );
  });

  it.each([
    ["/equipment/settings", "equipment:read"],
    ["/recipes/settings", "recipes:read"],
    ["/equipment/locations/archived", "equipment:read"],
    ["/inventory/locations", "warehouse:read"],
    // The forms read the module's own lists, which the write alone does not open.
    ["/warehouse/receive", "warehouse:write"],
    ["/warehouse/issue", "warehouse:write"],
    ["/warehouse/move", "warehouse:write"],
  ])("refuses %s to a role the server refuses with %s", (path, permission) => {
    expect(routes.find((r) => r.path === path)?.readPermission).not.toContain(
      permission,
    );
  });

  it("has a name the refusal can tell the reader", () => {
    const named = new Set(routes.flatMap((r) => r.readPermission?.[0] ?? []));

    expect(named.size).toBeGreaterThan(10);
    for (const permission of named) {
      render(<AccessRefused permission={permission} />);
      expect(screen.getByTestId("empty-state")).not.toHaveTextContent(
        permission,
      );
      cleanup();
    }
  });
});
