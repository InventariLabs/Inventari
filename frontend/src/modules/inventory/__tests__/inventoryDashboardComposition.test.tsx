import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { ModulesProvider } from "@/contexts/ModulesContext";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { useAuthStore } from "@/store/authStore";
import { signInWith } from "@/test/auth";
import InventoryDashboard from "../pages/InventoryDashboard";
import { onePage } from "@/test/mocks/page";
import { settle, turns } from "@/test/time";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// The header is the shell's; the page only hands it the actions.
const header = vi.hoisted(() => ({ actions: null as React.ReactNode }));
vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({
    setHeader: (data: { actions?: React.ReactNode }) => {
      header.actions = data.actions ?? null;
    },
  }),
}));
const rights = vi.hoisted(() => ({ write: true }));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => rights.write,
  useCanAddProduct: () => rights.write,
  useCanManage: () => rights.write,
}));

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider
    client={
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      })
    }
  >
    <ModulesProvider>
      <MemoryRouter>{children}</MemoryRouter>
    </ModulesProvider>
  </QueryClientProvider>
);

const tree = [
  {
    id: "fridge",
    name: "Fridge",
    parent_id: null,
    usage: "internal",
    location_type_id: null,
    short_code: null,
    context_tag: null,
    items_count: 24,
    subtree_items_count: 24,
    children: [],
  },
  {
    id: "freezer",
    name: "Basement freezer",
    parent_id: null,
    usage: "internal",
    location_type_id: null,
    short_code: null,
    context_tag: null,
    items_count: 52,
    subtree_items_count: 52,
    children: [],
  },
];

const record = (id: string, name: string, location: string, extra = {}) => ({
  id,
  name,
  quantity: 1,
  location_id: location,
  template_id: `t-${id}`,
  expiry_date: "2026-09-21",
  ...extra,
});

let shoppingListPosts = 0;

function serve({
  modules = ["core", "items", "locations"],
  expired = [] as object[],
  expiring = [] as object[],
  low = [] as object[],
  total = 76,
} = {}) {
  const lowProducts = new Set(
    low.map(
      (item) =>
        (item as { template_id?: string; id: string }).template_id ??
        (item as { id: string }).id,
    ),
  );
  // One row per short product, with what stands on the shelves: the item
  // lists hold records, and a product kept as several cartons is one product
  // here.
  const shortProducts = new Map<
    string,
    {
      template_id: string;
      name: string;
      on_hand: number;
      minimum: number;
      item_id: string;
      uom_symbol: null;
    }
  >();
  for (const item of low) {
    const r = item as ReturnType<typeof record>;
    const existing = shortProducts.get(r.template_id);
    if (existing) existing.on_hand += Number(r.quantity);
    else
      shortProducts.set(r.template_id, {
        template_id: r.template_id,
        name: r.name,
        on_hand: Number(r.quantity),
        minimum: 5,
        item_id: r.id,
        uom_symbol: null,
      });
  }
  server.use(
    http.get("/api/v1/modules/my", () => HttpResponse.json(modules)),
    // The heading's number comes from the one count the statistics screen
    // reads too — the seeded rows are what the card lists, and this is what
    // the endpoint answers for them. A record that is both dated and short
    // is one counted record, as the backend's `OR` counts it.
    http.get("/api/v1/items/attention-counts", () =>
      HttpResponse.json({
        expired: expired.length,
        expiring_soon: expiring.length,
        low_stock: lowProducts.size,
        records: new Set(
          [...expired, ...expiring, ...low].map(
            (item) => (item as { id: string }).id,
          ),
        ).size,
      }),
    ),
    // The short products the card lists come from their own endpoint, one row
    // per product, not from the item records the dated groups use.
    http.get("/api/v1/stats/low-stock", () =>
      HttpResponse.json(onePage([...shortProducts.values()])),
    ),
    http.get("*/locations/tree", () => HttpResponse.json(tree)),
    // The places the records stand in are named by id, never read whole.
    http.get("*/locations", ({ request }) => {
      const ids = new URL(request.url).searchParams.getAll("ids");
      const items = tree.filter((place) => ids.includes(place.id));
      return HttpResponse.json({
        items,
        total: items.length,
        limit: 100,
        offset: 0,
        has_more: false,
      });
    }),
    http.get("*/location-types", () => HttpResponse.json(onePage([]))),
    http.get("*/stock-moves", () =>
      HttpResponse.json({
        items: [],
        total: 0,
        offset: 0,
        limit: 5,
        has_more: false,
      }),
    ),
    http.get("*/shopping-lists", () => HttpResponse.json(onePage([]))),
    http.get("/api/v1/items/aggregates", () =>
      HttpResponse.json({
        count: total,
        product_count: total,
        total_weight: 0,
        total_value: 0,
      }),
    ),
    http.post("*/shopping-lists", () => {
      shoppingListPosts += 1;
      return HttpResponse.json({ id: "new" });
    }),
    http.get("/api/v1/items", ({ request }) => {
      const p = new URL(request.url).searchParams;
      const items = p.get("only_expired")
        ? expired
        : p.get("expiring_days")
          ? expiring
          : p.get("only_low_stock")
            ? low
            : [];
      // The real list reads one page; a screen that asks for a hundred sees a
      // hundred even when more are counted.
      const limit = Number(p.get("limit") ?? items.length);
      return HttpResponse.json({
        items: items.slice(0, limit),
        total: items.length,
        offset: 0,
        limit,
        has_more: items.length > limit,
      });
    }),
  );
}

describe("the inventory overview", () => {
  beforeEach(() => {
    header.actions = null;
    shoppingListPosts = 0;
    // Signed in, so the module list comes from /modules/my; signed out, the
    // provider falls back to the default install's list.
    useAuthStore.setState({ isAuthenticated: true });
    // Probes for what the shopping lists contribute while they are on: the
    // door, the modal behind it and the card beside the journal. What the
    // door shows and when is the shopping lists' business, tested with
    // their slots; what matters here is where the dashboard puts each one,
    // that the door opens the modal, and that nothing is written on the way.
    const shoppingSlots: Record<string, unknown> = {
      dashboard_replenish_action: ({
        data,
      }: {
        data: { onOpen: () => void };
      }) => (
        <button type="button" onClick={data.onOpen}>
          Replenish all
        </button>
      ),
      dashboard_activity_aside: () => <p>Shopping list</p>,
      dashboard_replenish_modal: ({ data }: { data: { isOpen: boolean } }) =>
        data.isOpen ? <div data-testid="replenish-open" /> : null,
    };
    vi.spyOn(moduleRegistry, "getSlotComponents").mockImplementation(
      (name: string, enabledModules: string[]) =>
        enabledModules.includes("shopping_lists") && shoppingSlots[name]
          ? [shoppingSlots[name] as never]
          : [],
    );
  });

  afterEach(() => {
    // Unmount first. Signing out under a mounted tree updates ModulesProvider
    // outside act(), and the re-render then draws the real slots the restored
    // spy no longer stands in for.
    cleanup();
    vi.restoreAllMocks();
    useAuthStore.setState({ isAuthenticated: false });
  });

  it("shows one strip of count chips, each linking to the filtered product list", async () => {
    serve({
      expired: [record("milk", "UHT milk", "fridge")],
      low: [record("peas", "Frozen peas", "freezer", { expiry_date: null })],
    });
    render(<InventoryDashboard />, { wrapper });

    const heading = await screen.findByRole("heading", {
      name: "Needs attention",
    });
    const card = heading.closest('[class*="bg-surface-card"]') as HTMLElement;
    expect(within(card).queryAllByRole("listitem")).toHaveLength(0);
    expect(
      within(card).getByRole("link", { name: "2 in total" }),
    ).toHaveAttribute("href", "/inventory/items?filter=needs-attention");
    expect(
      within(card).getByRole("link", { name: "1 expired" }),
    ).toHaveAttribute("href", "/inventory/items?filter=expired");
    expect(
      within(card).getByRole("link", { name: "0 expiring" }),
    ).toHaveAttribute("href", "/inventory/items?filter=expiring");
    expect(
      within(card).getByRole("link", { name: "1 product low on stock" }),
    ).toHaveAttribute("href", "/inventory/items?filter=low-stock");
    expect(screen.queryByText("All under control")).toBeNull();
    await settle();
  });

  it("folds to one line on a quiet day, still saying what it holds", async () => {
    serve({ total: 76 });
    render(<InventoryDashboard />, { wrapper });

    expect(
      await screen.findByRole("heading", { name: "All under control" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("In all: 76 products in 2 locations"),
    ).toBeInTheDocument();
    await settle();
  });

  it("says there are no products instead of calling an empty stock well", async () => {
    serve({ total: 0 });
    render(<InventoryDashboard />, { wrapper });

    const heading = await screen.findByRole("heading", { name: "No products" });
    const card = heading.closest('[class*="bg-surface-card"]') as HTMLElement;
    expect(card).toHaveTextContent(
      "What needs attention will show here once there are products.",
    );
    expect(card.querySelector(".text-on-success")).toBeNull();
    expect(screen.queryByText("All under control")).toBeNull();
    await settle();
  });

  it("does not call the day quiet before it knows whether there are products", async () => {
    serve({ total: 0 });
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get("/api/v1/items/aggregates", async () => {
        await held;
        return HttpResponse.json({
          count: 0,
          product_count: 0,
          total_weight: 0,
          total_value: 0,
        });
      }),
    );
    render(<InventoryDashboard />, { wrapper });

    // The tiles are marked once every attention read has answered: only the
    // totals are still out.
    expect((await screen.findAllByText("In order")).length).toBe(2);
    expect(screen.queryByText("All under control")).toBeNull();

    answer();
    expect(
      await screen.findByRole("heading", { name: "No products" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("does not call the day quiet before the lists have answered", async () => {
    serve({ total: 76 });
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    server.use(
      http.get("/api/v1/items", async ({ request }) => {
        const p = new URL(request.url).searchParams;
        if (p.get("only_expired")) await held;
        return HttpResponse.json({
          items: [],
          total: 0,
          offset: 0,
          limit: Number(p.get("limit")),
          has_more: false,
        });
      }),
    );
    render(<InventoryDashboard />, { wrapper });

    await turns();
    expect(screen.queryByText("All under control")).toBeNull();

    answer();
    expect(
      await screen.findByRole("heading", { name: "All under control" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("colours the storage tiles from the same records", async () => {
    serve({ expired: [record("milk", "UHT milk", "fridge")] });
    render(<InventoryDashboard />, { wrapper });

    const markers = await screen.findByRole("img", {
      name: "1 expired",
    });
    expect(markers).toBeInTheDocument();
    expect(markers.querySelector('[data-segment="bad"]')).toBeInTheDocument();
    await settle();
  });

  it("counts a record once when it is both expiring and short", async () => {
    // Five records need attention; milk is both expiring and short. The
    // strip's total counts the records once, while the low chip counts short
    // products, which is the unit the endpoint reports for it.
    serve({
      expired: [
        record("yoghurt", "Yoghurt", "fridge"),
        record("cream", "Cream", "fridge"),
      ],
      expiring: [
        record("milk", "Milk", "fridge", { template_id: "t-milk" }),
        record("butter", "Butter", "fridge"),
      ],
      low: [
        record("milk", "Milk", "fridge", {
          template_id: "t-milk",
          expiry_date: null,
        }),
        record("rice", "Rice", "fridge", { expiry_date: null }),
      ],
    });
    render(<InventoryDashboard />, { wrapper });

    await screen.findByRole("heading", { name: "Needs attention" });
    expect(
      screen.getByRole("link", { name: "5 in total" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2 expired" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "2 expiring" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "2 products low on stock" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("counts on a place every record of each reason, one with two reasons too", async () => {
    const salmon = record("salmon", "Smoked salmon", "fridge");
    serve({
      expiring: [salmon],
      low: [salmon, record("ham", "Chicken ham", "fridge")],
    });
    render(<InventoryDashboard />, { wrapper });

    expect(
      await screen.findByRole("img", { name: "1 expiring, 2 low stock" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("leaves out a cause chip whose count is missing", async () => {
    serve({
      expired: [record("milk", "UHT milk", "fridge")],
      expiring: [record("yoghurt", "Yoghurt", "fridge")],
    });
    server.use(
      http.get("/api/v1/items/attention-counts", () =>
        HttpResponse.json({
          expired: 1,
          records: 2,
        }),
      ),
    );
    render(<InventoryDashboard />, { wrapper });

    const heading = await screen.findByRole("heading", {
      name: "Needs attention",
    });
    const card = heading.closest('[class*="bg-surface-card"]') as HTMLElement;
    expect(
      within(card).getByRole("link", { name: "2 in total" }),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole("link", { name: "1 expired" }),
    ).toBeInTheDocument();
    expect(within(card).queryByRole("link", { name: /expiring/i })).toBeNull();
    expect(
      within(card).queryByRole("link", { name: /low on stock/i }),
    ).toBeNull();
    expect(within(card).queryByText(/0 expiring/)).toBeNull();
    await settle();
  });

  it("does not call the places fine while the expiry reads are pending", async () => {
    // The tree answers first; the attention reads behind each place's bar
    // are still on their way. "In order" is a claim about those reads.
    serve({ expired: [record("milk", "UHT milk", "fridge")] });
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get("/api/v1/items", async ({ request }) => {
        const p = new URL(request.url).searchParams;
        if (p.get("only_expired")) await held;
        const items = p.get("only_expired")
          ? [record("milk", "UHT milk", "fridge")]
          : [];
        return HttpResponse.json({
          items,
          total: p.get("limit") === "1" ? 76 : items.length,
          offset: 0,
          limit: Number(p.get("limit")),
          has_more: false,
        });
      }),
    );
    render(<InventoryDashboard />, { wrapper });

    await screen.findByText("Fridge");
    expect(screen.queryByText("In order")).toBeNull();
    expect(document.querySelector('[data-segment="bad"]')).toBeNull();

    release();
    expect(
      await screen.findByRole("img", {
        name: "1 expired",
      }),
    ).toBeInTheDocument();
    expect(document.querySelector('[data-segment="bad"]')).not.toBeNull();
    await settle();
  });

  it("does not call the places fine when an expiry read failed", async () => {
    serve({ expired: [record("milk", "UHT milk", "fridge")] });
    server.use(
      http.get("/api/v1/items", ({ request }) => {
        const p = new URL(request.url).searchParams;
        if (p.get("only_expired")) {
          return HttpResponse.json({ detail: "boom" }, { status: 500 });
        }
        return HttpResponse.json({
          items: [],
          total: 0,
          offset: 0,
          limit: Number(p.get("limit")),
          has_more: false,
        });
      }),
    );
    render(<InventoryDashboard />, { wrapper });

    await screen.findByText("Fridge");
    await screen.findByRole("alert");
    expect(screen.queryByText("In order")).toBeNull();
    expect(document.querySelector('[data-segment="bad"]')).toBeNull();
    await settle();
  });

  it("opens the replenish preview without creating a shopping list", async () => {
    serve({
      modules: ["core", "items", "locations", "shopping_lists"],
      low: [record("peas", "Frozen peas", "freezer")],
    });
    render(<InventoryDashboard />, { wrapper });

    await userEvent.click(
      await screen.findByRole("button", { name: /replenish all/i }),
    );
    expect(screen.getByTestId("replenish-open")).toBeInTheDocument();
    expect(shoppingListPosts).toBe(0);
    await settle();
  });

  it("keeps the replenish button at the right end on a quiet day too", async () => {
    serve({ modules: ["core", "items", "locations", "shopping_lists"] });
    render(<InventoryDashboard />, { wrapper });

    const heading = await screen.findByRole("heading", {
      name: "All under control",
    });
    const card = heading.closest('[class*="bg-surface-card"]') as HTMLElement;
    const button = within(card).getByRole("button", {
      name: /replenish all/i,
    });
    const row = button.closest(".flex-wrap") as HTMLElement;
    expect(row.lastElementChild).toContainElement(button);
    await settle();
  });

  it("gives the journal the full width when shopping lists are off", async () => {
    serve({ low: [record("peas", "Frozen peas", "freezer")] });
    render(<InventoryDashboard />, { wrapper });

    const journal = await screen.findByRole("heading", {
      name: "Recent moves",
    });
    await settle();
    expect(screen.queryByText("Shopping list")).toBeNull();
    // Nothing to put the suggestions into, so nothing offers them.
    expect(screen.queryByRole("button", { name: /replenish all/i })).toBeNull();
    const grid = journal.closest(".grid") as HTMLElement;
    expect(grid.className).not.toMatch(/lg:grid-cols/);
  });

  it("sits the shopping list beside the journal when the module is on", async () => {
    serve({ modules: ["core", "items", "locations", "shopping_lists"] });
    render(<InventoryDashboard />, { wrapper });

    expect(await screen.findByText("Shopping list")).toBeInTheDocument();
    const journal = screen.getByRole("heading", { name: "Recent moves" });
    expect((journal.closest(".grid") as HTMLElement).className).toMatch(
      /lg:grid-cols-\[7fr_5fr\]/,
    );
    await settle();
  });

  it("puts 'Add product' in the module header", async () => {
    serve();
    render(<InventoryDashboard />, { wrapper });
    await screen.findByRole("heading", { name: "All under control" });

    render(<MemoryRouter>{header.actions}</MemoryRouter>);
    expect(
      screen.getByRole("button", { name: "Add product" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("says the overview is view only to an account that cannot write", async () => {
    rights.write = false;
    signInWith(["items:read"]);
    try {
      serve({});
      render(<InventoryDashboard />, { wrapper });

      expect(await screen.findByRole("note")).toHaveTextContent(
        "You can view this, not change it",
      );
    } finally {
      rights.write = true;
    }
  });
});
