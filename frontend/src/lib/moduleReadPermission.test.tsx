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
