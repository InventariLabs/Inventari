import { useState } from "react";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShoppingCart } from "lucide-react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import {
  moduleRegistry,
  slotComponent,
  type SlotDataMap,
} from "@/lib/moduleRegistry";
import { signInWith, signOut } from "@/test/auth";
import { buildItem } from "@/test/factories/item";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { withModules } from "@/test/moduleList";
import { watchScrolling } from "@/test/scrolling";
import { gate, settle } from "@/test/time";
import { renderRouted } from "@/test/utils";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";
import InventoryDashboard from "../pages/InventoryDashboard";

// What other modules register into the page, as their manifests do.
moduleRegistry.register({
  name: "probe_errands",
  routes: [],
  slots: [
    {
      slot: "dashboard_activity_aside",
      component: slotComponent(
        ({ data }: { data: SlotDataMap["dashboard_activity_aside"] }) => (
          <p>Errands drawn as {data.layout ?? "a card"}</p>
        ),
      ),
      tab: {
        key: "errands",
        label: "Errands",
        icon: ShoppingCart,
        permission: "probe:read",
      },
    },
  ],
});
moduleRegistry.register({
  name: "probe_untabbed",
  routes: [],
  slots: [
    {
      slot: "dashboard_activity_aside",
      component: slotComponent(() => <p>A card without a tile</p>),
    },
    {
      slot: "dashboard_widgets",
      component: slotComponent(() => <p>A widget</p>),
    },
  ],
});

const place = (id: string, name: string, products: number) => ({
  id,
  name,
  parent_id: null,
  usage: "internal",
  location_type_id: null,
  short_code: null,
  context_tag: null,
  // Two packs of each product: the page counts products, not records.
  items_count: products * 2,
  subtree_items_count: products * 2,
  subtree_products_count: products,
  children: [],
});

const jam = buildItem({
  id: "jam",
  name: "Plum jam",
  quantity: "3",
  location_id: "pantry",
});

interface Home {
  profile?: string;
  items?: object[];
  total?: number;
  counts?: Partial<Record<string, number>>;
  places?: object[];
}

let asked: string[];

/** An organization's answers; every address the page reads is kept in `asked`. */
function serve({
  profile = "food_home",
  items = [jam],
  total = items.length,
  counts = {},
  places = [place("pantry", "Pantry", 9), place("shelf", "Shelf", 0)],
}: Home = {}) {
  server.use(
    http.get("/api/v1/organizations/my", () =>
      HttpResponse.json({
        id: "org",
        name: "Home",
        created_by: "1",
        currency: "PLN",
        active_profile_id: "active",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }),
    ),
    http.get("/api/v1/profiles", () =>
      HttpResponse.json(
        onePage([{ id: "active", seed_profile: profile, name: "Profile" }]),
      ),
    ),
    http.get("/api/v1/items/attention-counts", () =>
      HttpResponse.json({
        expired: 0,
        expiring_soon: 0,
        low_stock: 0,
        records: 0,
        ...counts,
      }),
    ),
    http.get("/api/v1/items/aggregates", () =>
      HttpResponse.json({
        count: total,
        product_count: total,
        total_weight: 0,
        total_value: 0,
      }),
    ),
    http.get("/api/v1/items", () =>
      HttpResponse.json({
        items,
        total,
        offset: 0,
        limit: 10,
        has_more: false,
      }),
    ),
    http.get("/api/v1/locations/tree", () => HttpResponse.json(places)),
    http.get("/api/v1/stock-moves", () => HttpResponse.json(onePage([]))),
  );
}

/** The page with the shell's part of it: the header it hands "Add product" to. */
function Page() {
  const [data, setHeader] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      <header>{data.actions}</header>
      <InventoryDashboard />
    </PageHeaderContext.Provider>
  );
}

const show = (address = "/inventory") => renderRouted(<Page />, { address });

const tile = (name: string) => screen.findByRole("tab", { name });

const readsOf = (path: string) =>
  asked.filter((url) => url.split("?")[0] === `/api/v1${path}`);

const note = ({ request }: { request: Request }) => {
  const url = new URL(request.url);
  asked.push(url.pathname + url.search);
};

beforeEach(() => {
  asked = [];
  server.events.on("request:start", note);
  mockPhoneViewport();
  withModules();
  signInWith([
    "items:read",
    "items:write",
    "locations:read",
    "locations:write",
    "probe:read",
  ]);
});
afterEach(() => {
  // Before signing out, or the page left mounted loses its tiles and asks again.
  cleanup();
  server.events.removeListener("request:start", note);
  signOut();
});

describe("the start page on a phone", () => {
  it("opens on the products added last, in the product list's own rows", async () => {
    serve({ total: 30 });
    show();

    const row = await screen.findByTestId("item-row");
    expect(
      within(row).getByRole("button", { name: "Plum jam" }),
    ).toBeInTheDocument();
    expect(await tile("Products")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("link", { name: "All (30)" })).toHaveAttribute(
      "href",
      "/inventory/items",
    );
    const [url] = readsOf("/items");
    expect(Object.fromEntries(new URL(url, "http://x").searchParams)).toEqual(
      expect.objectContaining({
        sort_by: "created_at",
        sort_order: "desc",
        per_product: "true",
        limit: "10",
      }),
    );
    await settle();
  });

  it("reads only the list whose tile is open", async () => {
    const user = userEvent.setup();
    serve();
    show();
    await screen.findByTestId("item-row");
    await settle();

    expect(readsOf("/items")).toHaveLength(1);
    expect(readsOf("/locations/tree")).toEqual([]);
    expect(readsOf("/stock-moves")).toEqual([]);

    await user.click(await tile("Locations"));
    await screen.findByRole("link", { name: "Pantry" });
    expect(readsOf("/locations/tree")).toHaveLength(1);
    expect(readsOf("/stock-moves")).toEqual([]);
    await settle();
  });

  it("keeps the open tile in the address, and opens it from there", async () => {
    const user = userEvent.setup();
    serve();
    const page = show("/inventory?tab=places");

    expect(await tile("Locations")).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("link", { name: "Pantry" })).toHaveAttribute(
      "href",
      "/inventory/locations/pantry",
    );
    expect(readsOf("/items")).not.toContainEqual(
      expect.stringContaining("sort_by=created_at"),
    );

    await user.click(await tile("Movements"));
    await waitFor(() => expect(page.search()).toBe("tab=moves"));
    await user.click(await tile("Products"));
    await waitFor(() => expect(page.search()).toBe(""));
    await settle();
  });

  it("opens on the products when the address names no tile", async () => {
    serve();
    show("/inventory?tab=errands");

    expect(await tile("Products")).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("item-row")).toBeInTheDocument();
    await settle();
  });

  it("moves between the tiles with the arrow keys", async () => {
    const user = userEvent.setup();
    serve();
    show();

    await user.click(await tile("Products"));
    await user.keyboard("{ArrowRight}");
    expect(await tile("Locations")).toHaveFocus();
    expect(await tile("Locations")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Locations" })).toBeVisible();
    await settle();
  });

  it("names the markers of a place and its products, and says when it is empty", async () => {
    serve();
    const items = (query: string) =>
      query.includes("only_expired")
        ? [
            buildItem({ id: "a", template_id: "t1", location_id: "pantry" }),
            buildItem({ id: "b", template_id: "t1", location_id: "pantry" }),
          ]
        : [];
    server.use(
      http.get("/api/v1/items", ({ request }) =>
        HttpResponse.json(onePage(items(new URL(request.url).search))),
      ),
    );
    show("/inventory?tab=places");

    const pantry = (
      await screen.findByRole("link", { name: "Pantry" })
    ).closest("li") as HTMLElement;
    expect(within(pantry).getByText("9 products")).toBeInTheDocument();
    // Two packs of one product are one product of the nine.
    expect(
      await within(pantry).findByRole("img", { name: "1 expired" }),
    ).toBeInTheDocument();
    const shelf = screen
      .getByRole("link", { name: "Shelf" })
      .closest("li") as HTMLElement;
    expect(within(shelf).getByText("empty")).toBeInTheDocument();
    expect(within(shelf).queryByRole("img")).toBeNull();
    await settle();
  });
});

describe("what other modules put on the page", () => {
  it("draws a registered tile and its module's content under it", async () => {
    const user = userEvent.setup();
    withModules("probe_errands");
    serve();
    const page = show();

    await user.click(await tile("Errands"));
    expect(
      await screen.findByText("Errands drawn as tile"),
    ).toBeInTheDocument();
    expect(page.search()).toBe("tab=errands");
    await settle();
  });

  it("has no tile for a module that is off", async () => {
    serve();
    show();
    await screen.findByTestId("item-row");

    expect(screen.getAllByRole("tab")).toHaveLength(3);
    await settle();
  });

  it("has no tile for a reader without the right to its content", async () => {
    withModules("probe_errands");
    signInWith(["items:read", "locations:read"]);
    serve();
    show();
    await screen.findByTestId("item-row");
    await settle();

    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.queryByText(/Errands/)).toBeNull();
  });

  it("keeps what comes without a tile under the list", async () => {
    withModules("probe_untabbed");
    serve();
    show();

    const row = await screen.findByTestId("item-row");
    for (const text of ["A card without a tile", "A widget"]) {
      const contributed = await screen.findByText(text);
      expect(
        row.compareDocumentPosition(contributed) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    await settle();
  });
});

describe("the states of each list", () => {
  it("says under Products that there are none and offers to add one", async () => {
    serve({ items: [], total: 0 });
    show();

    const panel = await screen.findByRole("tabpanel", { name: "Products" });
    expect(
      await within(panel).findByRole("heading", { name: "No products" }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole("link", { name: "Add product" }),
    ).toHaveAttribute("href", "/inventory/items/add");
    expect(within(panel).queryByRole("link", { name: /^All/ })).toBeNull();
    await settle();
  });

  it("offers to add a place to a home with none", async () => {
    serve({ places: [] });
    show("/inventory?tab=places");

    expect(
      await screen.findByRole("button", { name: "Create location" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("offers to ask again for products that did not arrive, and keeps the tiles", async () => {
    const user = userEvent.setup();
    serve();
    server.use(
      http.get("/api/v1/items", () => new HttpResponse(null, { status: 500 }), {
        once: true,
      }),
    );
    show();

    const panel = await screen.findByRole("tabpanel", { name: "Products" });
    await within(panel).findByText("Could not load the products.");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    await user.click(within(panel).getByRole("button", { name: /try again/i }));
    expect(await screen.findByTestId("item-row")).toBeInTheDocument();
    await settle();
  });

  it("keeps the places when only their markers fail", async () => {
    serve();
    server.use(
      http.get("/api/v1/items", () => new HttpResponse(null, { status: 500 })),
    );
    show("/inventory?tab=places");

    const panel = await screen.findByRole("tabpanel", { name: "Locations" });
    expect(await within(panel).findByRole("alert")).toBeInTheDocument();
    expect(
      within(panel).getByRole("link", { name: "Pantry" }),
    ).toBeInTheDocument();
    await settle();
  });

  it("claims nothing about products before the answer is in", async () => {
    const answer = gate();
    serve();
    server.use(
      http.get("/api/v1/items", async () => {
        await answer.promise;
        return HttpResponse.json(onePage([jam]));
      }),
    );
    show();

    const panel = await screen.findByRole("tabpanel", { name: "Products" });
    expect(panel.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(within(panel).queryByText("No products")).toBeNull();
    answer.open();
    expect(await screen.findByTestId("item-row")).toBeInTheDocument();
    await settle();
  });
});

const company = { profile: "warehouse_logistics" };

/** The query of each read of the page of newest rows. */
const newestReads = () =>
  readsOf("/items")
    .map((url) => new URL(url, "http://x").searchParams)
    .filter((query) => query.get("sort_by") === "created_at");

describe("the same page in a company", () => {
  it("opens on the records added last, one row each", async () => {
    serve({ ...company, total: 30 });
    show();

    expect(await screen.findByTestId("item-row")).toBeInTheDocument();
    expect(await tile("Products")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("link", { name: "All (30)" })).toHaveAttribute(
      "href",
      "/inventory/items",
    );
    expect(screen.queryByRole("heading", { name: "My locations" })).toBeNull();
    const [query] = newestReads();
    expect(query.get("per_product")).toBeNull();
    expect(query.get("limit")).toBe("10");
    await settle();
  });

  it("counts a place in records, as its product list does", async () => {
    serve(company);
    show("/inventory?tab=places");

    const pantry = (
      await screen.findByRole("link", { name: "Pantry" })
    ).closest("li") as HTMLElement;
    expect(within(pantry).getByText("18 positions")).toBeInTheDocument();
    expect(readsOf("/locations/tree")[0]).not.toContain("products=true");
    await settle();
  });
});

describe("what the role may not read has no tile", () => {
  it.each([
    ["locations", ["items:read"], ["Products", "Movements"]],
    ["moves", ["locations:read"], ["Products", "Locations"]],
  ])("%s", async (_, permissions, tiles) => {
    signInWith(permissions);
    serve();
    show("/inventory?tab=places");
    await settle();

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(
      tiles,
    );
  });
});

describe("the pages of the newest products", () => {
  const offsets = () => newestReads().map((query) => query.get("offset"));

  it("turns under the rows, keeps the page in the address and shows its top", async () => {
    const user = userEvent.setup();
    const scrolled = watchScrolling();
    serve({ total: 560 });
    const page = show();

    const panel = await screen.findByRole("tabpanel", { name: "Products" });
    const next = await within(panel).findByRole("button", {
      name: "Next page",
    });
    expect(panel).toHaveTextContent("1–10 of 560");
    expect(scrolled).toEqual([]);

    await user.click(next);
    await waitFor(() => expect(page.search()).toBe("page=2"));
    await waitFor(() => expect(panel).toHaveTextContent("11–20 of 560"));
    expect(offsets()).toEqual(["0", "10"]);
    // The section that begins with the search field and the heading of the list.
    expect(scrolled).toEqual([panel.querySelector("section")]);
    expect(screen.getByRole("link", { name: "All (560)" })).toBeVisible();

    await user.click(
      within(panel).getByRole("button", { name: "Previous page" }),
    );
    await waitFor(() => expect(page.search()).toBe(""));
    await settle();
  });

  it("opens the page the address names", async () => {
    serve({ total: 25 });
    show("/inventory?page=3");

    const panel = await screen.findByRole("tabpanel", { name: "Products" });
    await waitFor(() => expect(panel).toHaveTextContent("21–25 of 25"));
    expect(offsets()).toEqual(["20"]);
    await settle();
  });

  it("draws no bar when everything fits on one page", async () => {
    serve({ total: 10 });
    show();

    await screen.findByTestId("item-row");
    await settle();
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });

  it("gives a page past the end way to the last one", async () => {
    serve({ total: 11 });
    server.use(
      http.get("/api/v1/items", ({ request }) => {
        const offset = Number(new URL(request.url).searchParams.get("offset"));
        return HttpResponse.json({
          items: offset < 11 ? [jam] : [],
          total: 11,
          offset,
          limit: 10,
          has_more: false,
        });
      }),
    );
    const page = show("/inventory?page=7");

    await waitFor(() => expect(page.search()).toBe("page=2"));
    expect(await screen.findByTestId("item-row")).toBeInTheDocument();
    expect(screen.queryByText("No products")).toBeNull();
    await settle();
  });
});

describe("where the page stays the overview", () => {
  it.each(["food_home", "warehouse_logistics"])(
    "has no tiles on a wide screen (%s)",
    async (profile) => {
      mockWideViewport();
      serve({ profile });
      show();

      expect(
        await screen.findByRole("heading", { name: "My locations" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("tab")).toBeNull();
      await settle();
    },
  );
});

describe("what needs attention, over the tiles", () => {
  it("links each count above zero to its list and leaves a zero out", async () => {
    serve({ counts: { expired: 1, low_stock: 4, records: 5 } });
    show();

    expect(
      await screen.findByRole("link", { name: "1 expired" }),
    ).toHaveAttribute("href", "/inventory/items?filter=expired");
    expect(screen.getByRole("link", { name: "4 low" })).toHaveAttribute(
      "href",
      "/inventory/items?filter=low-stock",
    );
    expect(screen.getByRole("link", { name: "All (5)" })).toHaveAttribute(
      "href",
      "/inventory/items?filter=needs-attention",
    );
    expect(screen.queryByRole("link", { name: /expiring/ })).toBeNull();
    await settle();
  });

  it("is one quiet line when nothing does", async () => {
    serve();
    show();

    expect(
      await screen.findByRole("heading", { name: "All under control" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Needs attention")).toBeNull();
    await settle();
  });

  it("does not call a home without products well", async () => {
    serve({ items: [], total: 0 });
    show();

    await within(
      await screen.findByRole("tabpanel", { name: "Products" }),
    ).findByRole("heading", { name: "No products" });
    await settle();
    expect(screen.queryByText("All under control")).toBeNull();
  });
});
