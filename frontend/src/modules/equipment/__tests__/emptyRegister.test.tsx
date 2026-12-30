import type { ReactElement, ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { signInWith, signOut } from "@/test/auth";
import { server } from "@/test/mocks/server";
import AssetListPage from "../pages/AssetListPage";

const media = vi.hoisted(() => ({ phone: false }));
vi.mock("@/hooks/useMediaQuery", async (original) => ({
  ...(await original<typeof import("@/hooks/useMediaQuery")>()),
  useMediaQuery: () => media.phone,
}));

const header = vi.hoisted(() => ({ actions: null as unknown }));
vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({
    setHeader: (next: { actions: unknown }) => {
      header.actions = next.actions;
    },
  }),
}));

const asset = (name: string) => ({
  id: name,
  name,
  context_tag: "equipment",
  status: "ACTIVE",
  metadata: { equipment: { equipment_status: "AVAILABLE" } },
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

const pageOf = (names: string[]) => ({
  items: names.map(asset),
  total: names.length,
  offset: 0,
  limit: 50,
  has_more: false,
});

/** Active assets answer a search by name; the archive holds what it is given. */
function given({
  active = [],
  archived = [],
}: {
  active?: string[];
  archived?: string[];
}) {
  server.use(
    http.get("/api/v1/modules/my", () => HttpResponse.json(["equipment"])),
    http.get("/api/v1/equipment/assets", ({ request }) => {
      const search = new URL(request.url).searchParams.get("search") ?? "";
      return HttpResponse.json(
        pageOf(active.filter((name) => name.includes(search))),
      );
    }),
    http.get("/api/v1/items/archived", () =>
      HttpResponse.json(pageOf(archived)),
    ),
  );
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ModulesProvider>
        <MemoryRouter initialEntries={["/equipment/assets"]}>
          {children}
        </MemoryRouter>
      </ModulesProvider>
    </QueryClientProvider>
  );
}

const emptyState = async () =>
  within(await screen.findByTestId("empty-state", {}, { timeout: 5000 }));

function expectNoListTools() {
  expect(screen.queryByTestId("list-search-input")).not.toBeInTheDocument();
  expect(screen.queryByTestId("filter-all")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Filter/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: "Sort assets" }),
  ).not.toBeInTheDocument();
}

describe.each([
  ["a computer", false],
  ["a phone", true],
])("an Assets list with nothing in it, on %s", (_device, phone) => {
  beforeEach(() => {
    media.phone = phone;
    signInWith(["equipment:read", "equipment:write", "items:read"]);
  });
  afterEach(() => {
    media.phone = false;
    signOut();
  });

  it("shows the ordinary empty state and leaves the actions to the header", async () => {
    given({});
    render(<AssetListPage />, { wrapper });

    const empty = await emptyState();
    expect(empty.getByText("No assets yet")).toBeInTheDocument();
    expect(
      empty.getByText(
        "Add the first one by hand, or import a list from a CSV or XLSX file.",
      ),
    ).toBeInTheDocument();
    expect(empty.queryByRole("listitem")).not.toBeInTheDocument();
    expect(empty.queryByRole("button")).not.toBeInTheDocument();
    expect(empty.queryByRole("link")).not.toBeInTheDocument();
    expectNoListTools();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("does not tell a reader to add or import", async () => {
    signInWith(["equipment:read"]);
    given({});
    render(<AssetListPage />, { wrapper });

    const empty = await emptyState();
    expect(
      empty.getByText(
        "They will appear here once someone with editing rights adds them.",
      ),
    ).toBeInTheDocument();
    expect(empty.queryByText(/import/i)).not.toBeInTheDocument();
  });

  it("keeps the way to archived assets, and back", async () => {
    const user = userEvent.setup();
    given({ archived: ["Old laptop"] });
    render(<AssetListPage />, { wrapper });

    await emptyState();
    await user.click(await screen.findByRole("tab", { name: "Archived" }));
    expect((await screen.findAllByText("Old laptop")).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByTestId("list-search-input")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Active" }));
    await emptyState();
    expectNoListTools();
  });

  it("keeps the tools while a search finds nothing, and while it is cleared", async () => {
    const user = userEvent.setup();
    given({ active: ["Drill"] });
    render(<AssetListPage />, { wrapper });
    await screen.findAllByText("Drill", {}, { timeout: 5000 });

    const search = screen.getByTestId("list-search-input");
    await user.type(search, "zzz");
    expect(
      await screen.findByText("No assets match your search"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("filter-all")).toBeInTheDocument();
    expect(screen.queryByTestId("empty-state")).not.toBeInTheDocument();

    // The rows answer the old phrase for a moment after the field is emptied.
    await user.clear(search);
    expect(search).toBeInTheDocument();
    expect(screen.queryByTestId("empty-state")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByText("Drill").length).toBeGreaterThan(0),
    );
    expect(search).toBeInTheDocument();
  });
});

describe("an Assets list not read yet", () => {
  afterEach(signOut);

  it("is not called empty while the module list loads", async () => {
    signInWith(["equipment:read", "equipment:write", "items:read"]);
    given({ active: ["Drill"] });
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/v1/modules/my", async () => {
        await held;
        return HttpResponse.json(["equipment"]);
      }),
    );
    render(<AssetListPage />, { wrapper });
    expect(screen.queryByTestId("empty-state")).not.toBeInTheDocument();

    release();
    expect(
      (await screen.findAllByText("Drill", {}, { timeout: 5000 })).length,
    ).toBeGreaterThan(0);
  });
});

describe("the header of an empty Assets list", () => {
  afterEach(signOut);

  it("carries both ways to begin", async () => {
    signInWith(["equipment:read", "equipment:write", "items:read"]);
    given({});
    render(<AssetListPage />, { wrapper });
    await emptyState();
    render(header.actions as ReactElement, { wrapper });
    expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Add/ })).toHaveAttribute(
      "href",
      "/equipment/add",
    );
  });
});
