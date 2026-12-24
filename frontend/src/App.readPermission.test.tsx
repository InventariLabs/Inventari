/**
 * A module's screens open to a role that may read them. A module says which
 * permission that is with `readPermission`, and the route tree answers a role
 * without it in the page's place, before the page asks the server anything.
 */
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { FileText } from "lucide-react";

import { server } from "@/test/mocks/server";
import { useAuthStore } from "@/store/authStore";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { tokenStore } from "@/lib/api/client";
import { moduleRegistry, type FrontendModule } from "@/lib/moduleRegistry";
import { shellRoutes } from "@/lib/moduleRegistry/shellRoutes";
import { createAppRoutes } from "./App";

const Page = () => <button type="button">Act on the page</button>;
const mounted = () => screen.findByRole("button", { name: "Act on the page" });

/** The shape of a module from outside: it only declares, nothing knows it. */
const outside: FrontendModule = {
  name: "outside",
  readPermission: ["rentals:read", "warehouse:read"],
  moduleNav: {
    basePath: "/outside",
    items: [
      { path: "/outside", icon: FileText, labelKey: "common:actions.export" },
      {
        path: "/outside/margin",
        icon: FileText,
        labelKey: "common:actions.import",
        permission: "sales:margin",
      },
    ],
  },
  routes: [
    { path: "/outside", component: Page },
    { path: "/outside/:id/count", component: Page },
    {
      path: "/outside/margin",
      component: Page,
      readPermission: ["sales:margin"],
    },
    { path: "/outside/help", component: Page, readPermission: [] },
  ],
};

const guest: FrontendModule = {
  name: "guest",
  readPermission: ["locations:read"],
  routes: [
    { path: "/outside/places", component: Page, shell: "outside" },
    { path: "/guest", component: Page },
  ],
};

moduleRegistry.register(outside);
moduleRegistry.register(guest);

function openAs(permissions: string[] | undefined, path: string) {
  tokenStore.set("test-token");
  useAuthStore.setState({
    user: {
      is_blocked: false,
      is_superuser: false,
      permissions,
      is_active: true,
      id: "1",
      full_name: "Test User",
      email: "test@example.com",
      preferred_language: "en",
      role: "user",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as ReturnType<typeof useAuthStore.getState>["user"],
    isAuthenticated: true,
    isLoading: false,
    authUnavailable: false,
  });
  const { shellModules, flatRoutes } = shellRoutes([outside, guest]);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ModulesProvider>
        <RouterProvider
          router={createMemoryRouter(
            createAppRoutes(shellModules, flatRoutes, []),
            { initialEntries: [path] },
          )}
        />
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

/** The refusal is the whole answer: one sentence, and nothing of the page. */
async function expectRefusal(permissionName: string) {
  const refusal = await screen.findByTestId("empty-state");
  expect(refusal).toHaveTextContent("You do not have access to this");
  expect(refusal).toHaveTextContent(`“${permissionName}”`);
  expect(within(refusal).queryByRole("button")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Act on the page" }),
  ).not.toBeInTheDocument();
}

describe("a module's read permission", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/v1/modules/my", () =>
        HttpResponse.json(["core", "outside", "guest"]),
      ),
    );
  });
  afterEach(() => tokenStore.clear());

  it("answers a role without it in the page's place, naming it", async () => {
    openAs([], "/outside");

    await expectRefusal("View rentals");
  });

  it("titles a refused nested screen with the section it belongs to", async () => {
    openAs([], "/outside/42/count");

    await expectRefusal("View rentals");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Export" }),
    ).toBeInTheDocument();
  });

  it("titles a refused screen whose tab the role is not shown", async () => {
    openAs(["rentals:read"], "/outside/margin");

    await expectRefusal("See cost and margin");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Import" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["any one of the keys", ["warehouse:read"], "/outside"],
    ["a screen that opens to every role", [], "/outside/help"],
    [
      "a screen of another module in the shell",
      ["locations:read"],
      "/outside/places",
    ],
    ["a permission list that has not arrived", undefined, "/outside"],
  ])("opens with %s", async (_case, permissions, path) => {
    openAs(permissions, path);

    expect(await mounted()).toBeInTheDocument();
  });

  it("asks for the declaring module's read in another module's shell", async () => {
    openAs(["rentals:read"], "/outside/places");

    await expectRefusal("View locations");
  });

  it("holds for a module without a shell of its own", async () => {
    openAs([], "/guest");

    await expectRefusal("View locations");
  });
});
