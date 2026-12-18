/**
 * A page mounted by a route starts again when the path moves to another
 * record. React Router keeps the same element when only a parameter changes,
 * so the page's own state survives a step from one document to the next —
 * including a note that was never saved.
 *
 * A component on several paths is the other case: it is one screen whose
 * paths name its own selection (the location tree, the stats tabs), so it
 * stays mounted and keeps what the reader has open.
 *
 * The shell is stubbed down to its outlet: this is about the route element,
 * not about the navigation frame around it.
 */
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryRouter,
  Link,
  RouterProvider,
  useLocation,
  useParams,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { useAuthStore } from "@/store/authStore";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { tokenStore } from "@/lib/api/client";
import type { FrontendModule } from "@/lib/moduleRegistry";
import { createAppRoutes } from "./App";

vi.mock("@/components/ModuleShell", async () => {
  const { Outlet: RouteOutlet } = await import("react-router-dom");
  return { default: () => <RouteOutlet /> };
});

function RecordPage() {
  const { id } = useParams<{ id: string }>();
  const [note, setNote] = useState("");
  return (
    <div>
      <p>{id}</p>
      <label>
        Note
        <input value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <Link to="/inventory/things/second">Open next record</Link>
    </div>
  );
}

function TabsPage() {
  const { pathname } = useLocation();
  const [filter, setFilter] = useState("");
  return (
    <div>
      <p>{pathname}</p>
      <label>
        Filter
        <input
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
      </label>
      <Link to="/inventory/tabs/second">Open second tab</Link>
    </div>
  );
}

const shellModule: FrontendModule = {
  name: "inventory",
  moduleNav: { basePath: "/inventory", items: [] },
  routes: [
    { path: "/inventory/things/:id", component: RecordPage },
    { path: "/inventory/tabs", component: TabsPage },
    { path: "/inventory/tabs/second", component: TabsPage },
  ],
};

function renderApp(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const router = createMemoryRouter(createAppRoutes([shellModule], [], []), {
    initialEntries: [initialEntry],
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ModulesProvider>
        <RouterProvider router={router} />
      </ModulesProvider>
    </QueryClientProvider>,
  );
}

describe("a route page and its path parameters", () => {
  beforeEach(() => {
    tokenStore.set("test-token");
    useAuthStore.setState({
      user: {
        is_blocked: false,
        is_superuser: false,
        permissions: [],
        is_active: true,
        id: "1",
        full_name: "Test User",
        email: "test@example.com",
        preferred_language: "en",
        role: "user",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      isAuthenticated: true,
      isLoading: false,
      authUnavailable: false,
    });
    server.use(
      http.get("*/api/v1/modules/my", () =>
        HttpResponse.json(["core", "inventory"]),
      ),
    );
  });

  afterEach(() => {
    tokenStore.clear();
  });

  it("starts fresh when only the record in the path changes", async () => {
    renderApp("/inventory/things/first");

    expect(await screen.findByText("first")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Note"), {
      target: { value: "draft note" },
    });
    fireEvent.click(screen.getByRole("link", { name: "Open next record" }));

    expect(await screen.findByText("second")).toBeInTheDocument();
    expect(screen.getByLabelText("Note")).toHaveValue("");
  });

  it("stays mounted when one component serves several paths", async () => {
    renderApp("/inventory/tabs");

    expect(await screen.findByText("/inventory/tabs")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Filter"), {
      target: { value: "pantry" },
    });
    fireEvent.click(screen.getByRole("link", { name: "Open second tab" }));

    expect(
      await screen.findByText("/inventory/tabs/second"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Filter")).toHaveValue("pantry");
  });
});
