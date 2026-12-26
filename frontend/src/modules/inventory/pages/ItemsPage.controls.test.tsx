import "@/modules/shopping_lists/module";
import "@/modules/nutrition/module";
import "@/modules/announcements/module";
import { renderRouted as render, screen, waitFor, within } from "@/test/utils";
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { mockPhoneViewport } from "@/test/viewport";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { signInWith, signOut } from "@/test/auth";
import { fakeClock, gate, passTime, turns } from "@/test/time";
import ItemsPage from "./ItemsPage";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

function desktop(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: !matches && query === "(max-width: 1023px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

const now = new Date().toISOString();
const row = (id: string, name: string) => ({
  id,
  name,
  quantity: 3,
  location_id: "1",
  created_at: now,
  updated_at: now,
});

/** The list endpoint, answering a long list and keeping every ask it got. */
function serveLongList(total = 120) {
  const asks: URLSearchParams[] = [];
  server.use(
    http.get("/api/v1/items", ({ request }) => {
      const params = new URL(request.url).searchParams;
      asks.push(params);
      const offset = Number(params.get("offset") ?? 0);
      return HttpResponse.json({
        items: [row(`r-${offset}`, `Row at ${offset}`), row("b", "Beta")],
        total,
      });
    }),
    http.get("/api/v1/items/aggregates", () =>
      HttpResponse.json({ count: total, total_weight: 0, total_value: 0 }),
    ),
    // A workspace that keeps dates, so the expiry chips are offered: the
    // statistics module says so, and only where it is on.
    http.get("/api/v1/modules/my", () =>
      HttpResponse.json(["core", "items", "locations", "categories", "stats"]),
    ),
    http.get("/api/v1/stats/overview", () =>
      HttpResponse.json({ total_items: total, tracks_expiry: true }),
    ),
  );
  return asks;
}

function renderWithHeader(address?: string) {
  function Harness() {
    const [header, setHeader] = useState<PageHeaderData>({});
    return (
      <PageHeaderContext.Provider value={{ data: header, setHeader }}>
        <div data-testid="page-header">{header.actions}</div>
        <ItemsPage />
      </PageHeaderContext.Provider>
    );
  }
  return render(<Harness />, { address });
}

/** The list's own asks — not the one-row probes that only count. */
const last = (asks: URLSearchParams[]) =>
  asks.filter((a) => a.get("limit") !== "1").at(-1)!;

/**
 * The list's own controls each change the question the page asks the API:
 * a sort that never reaches `sort_by`, a page arrow that does not move the
 * offset, an expiry chip that filters nothing. The list on screen would keep
 * answering the old question while the control says otherwise.
 */
describe("ItemsPage — the controls change what the list asks for", () => {
  beforeEach(() => {
    signInWith(["items:read", "items:write", "items:delete"]);
    desktop(true);
    mockNavigate.mockClear();
  });

  afterEach(() => signOut());

  it("orders by the column heading pressed, and turns round on a second press", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    const { search } = renderWithHeader();
    await screen.findAllByText("Beta");
    const heading = () =>
      within(screen.getByRole("columnheader", { name: "Product" })).getByRole(
        "button",
      );

    await user.click(heading());
    await waitFor(() => expect(last(asks).get("sort_by")).toBe("name"));
    expect(last(asks).get("sort_order")).toBe("asc");

    await user.click(heading());
    await waitFor(() => expect(last(asks).get("sort_order")).toBe("desc"));
    expect(search()).toBe("sort_by=name");
  });

  it("asks for the chosen sort", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort" }),
      "expiry_date_asc",
    );

    await waitFor(() => {
      expect(last(asks).get("sort_by")).toBe("expiry_date");
      expect(last(asks).get("sort_order")).toBe("asc");
    });
  });

  it("moves the offset with the page arrows, the typed page and the page size", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");
    const sizes = screen.getByRole("combobox", { name: /rows per page/i });
    const limit = Number((sizes as HTMLSelectElement).value);

    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(last(asks).get("offset")).toBe(String(limit)));

    await user.click(screen.getByRole("button", { name: /previous/i }));
    await waitFor(() => expect(last(asks).get("offset")).toBe("0"));

    const page = screen.getByRole("spinbutton", { name: /page/i });
    await user.clear(page);
    await user.type(page, "2{Enter}");
    await waitFor(() => expect(last(asks).get("offset")).toBe(String(limit)));

    const other = Array.from((sizes as HTMLSelectElement).options)
      .map((o) => o.value)
      .find((v) => v !== String(limit))!;
    await user.selectOptions(sizes, other);
    await waitFor(() => expect(last(asks).get("limit")).toBe(other));
  });

  it("filters by expiry, expired and low stock through the chips", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    await user.click(
      await screen.findByRole("button", { name: /only expiring soon/i }),
    );
    await waitFor(() => expect(last(asks).get("expiring_days")).not.toBeNull());

    await user.click(screen.getByRole("button", { name: /^expired/i }));
    await waitFor(() => expect(last(asks).get("only_expired")).toBe("true"));

    await user.click(screen.getByRole("button", { name: /running low/i }));
    await waitFor(() => expect(last(asks).get("only_low_stock")).toBe("true"));
  });

  it("selects every row and clears the selection from the bar", async () => {
    serveLongList(2);
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    const [selectAll] = screen.getAllByRole("checkbox");
    await user.click(selectAll!);
    const bar = await screen.findByRole("toolbar", { name: /selected/i });
    expect(bar).toHaveTextContent("2");

    await user.click(within(bar).getByRole("button", { name: /clear/i }));
    await waitFor(() =>
      expect(screen.queryByRole("toolbar", { name: /selected/i })).toBeNull(),
    );
  });

  it("forgets the selection when the page, the search or a filter changes", async () => {
    serveLongList(120);
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    const selectSome = async () => {
      const [selectAll] = screen.getAllByRole("checkbox");
      await user.click(selectAll!);
      await screen.findByRole("toolbar", { name: /selected/i });
    };
    const selectionGone = () =>
      waitFor(() =>
        expect(screen.queryByRole("toolbar", { name: /selected/i })).toBeNull(),
      );

    // A page of other rows: the ids selected on the last one are not there.
    await selectSome();
    await user.click(screen.getByRole("button", { name: /next/i }));
    await selectionGone();

    // A search narrows the list to another set of rows.
    await selectSome();
    await user.type(screen.getByTestId("list-search-input"), "Beta");
    await selectionGone();

    // A chip filters the rows the same way.
    await selectSome();
    await user.click(
      await screen.findByRole("button", { name: /running low/i }),
    );
    await selectionGone();
  });
});

/**
 * Below `md` the list is the shared phone one: rows, one sheet, one menu.
 */
describe("ItemsPage — on a phone", () => {
  beforeEach(() => {
    signInWith(["items:read", "items:write", "items:delete", "locations:read"]);
    mockPhoneViewport();
    mockNavigate.mockClear();
  });

  afterEach(() => signOut());

  const header = () => within(screen.getByTestId("page-header"));

  it("puts Add beside a menu holding the list's other actions", async () => {
    serveLongList(2);
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    await user.click(header().getByRole("button", { name: "Add" }));
    expect(mockNavigate).toHaveBeenCalledWith("/inventory/items/add");

    await user.click(header().getByRole("button", { name: "More actions" }));
    const menu = within(await screen.findByRole("dialog"));
    expect(
      menu.getAllByRole("button").map((b) => b.textContent?.trim()),
    ).toEqual(["Import", "Export", "Categories", "Select products"]);
    await user.click(menu.getByRole("button", { name: "Categories" }));
    expect(mockNavigate).toHaveBeenCalledWith("/inventory/categories");
  });

  it("gives a row no button of its own: a tap opens the card, or selects", async () => {
    serveLongList(2);
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    for (const item of screen.getAllByRole("listitem")) {
      expect(within(item).getAllByRole("button")).toHaveLength(1);
    }
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Beta" }));
    const card = await screen.findByRole("dialog", { name: "Beta" });
    expect(mockNavigate).not.toHaveBeenCalled();
    await user.click(within(card).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Beta" })).toHaveFocus();

    await user.click(header().getByRole("button", { name: "More actions" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Select products",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Beta" }));
    expect(screen.getByRole("checkbox", { name: "Select Beta" })).toBeChecked();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await user.click(header().getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("narrows and orders from one sheet, and clears it in one press", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");

    await user.click(
      screen.getByRole("button", { name: "Filters and sorting" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", { name: "Filters and sorting" }),
    );
    expect(sheet.getByRole("tab", { name: "Archived" })).toBeInTheDocument();
    expect(sheet.getByText("Location")).toBeInTheDocument();
    expect(sheet.getByText("Category")).toBeInTheDocument();
    expect(
      sheet.getByRole("switch", { name: "Group by category" }),
    ).not.toBeChecked();
    await user.selectOptions(
      sheet.getByRole("combobox", { name: "Order" }),
      "name_asc",
    );
    await user.click(sheet.getByRole("switch", { name: "Show out of stock" }));
    await user.click(sheet.getByRole("switch", { name: "Only expiring soon" }));
    await waitFor(() => {
      expect(last(asks).get("sort_by")).toBe("name");
      expect(last(asks).get("expiring_days")).not.toBeNull();
    });
    await user.click(sheet.getByRole("button", { name: "Show" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // The button says two filters are on; the order is not one of them.
    const filters = screen.getByRole("button", {
      name: /^Filters and sorting/,
    });
    expect(filters).toHaveTextContent("2");
    expect(screen.getByText("Name A→Z")).toBeInTheDocument();

    await user.click(filters);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => {
      expect(last(asks).get("sort_by")).toBe("created_at");
      expect(last(asks).get("expiring_days")).toBeNull();
    });
    expect(filters).not.toHaveTextContent("2");
  });

  it("does not call the list All when its address arrives with a date filter", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    renderWithHeader("/inventory/items?filter=expiring");
    await screen.findAllByText("Beta");

    const all = screen.getByRole("button", { name: "All" });
    expect(all).toHaveAttribute("aria-pressed", "false");
    await user.click(all);
    await waitFor(() => expect(last(asks).get("expiring_days")).toBeNull());
    expect(all).toHaveAttribute("aria-pressed", "true");
  });

  it("counts the records it leaves out, and says why on a tap", async () => {
    serveLongList(2);
    server.use(
      http.get("*/organizations/my", () =>
        HttpResponse.json({ id: "o1", name: "Org", settings: {} }),
      ),
      http.get("/api/v1/items", ({ request }) => {
        const all =
          new URL(request.url).searchParams.get("exclude_module_contexts") ===
          "false";
        return HttpResponse.json({
          items: [row("a", "Alpha"), row("b", "Beta")],
          total: all ? 5 : 2,
        });
      }),
    );
    const user = userEvent.setup();
    renderWithHeader();

    const count = await screen.findByRole("button", { name: "3 hidden" });
    const why = /3 positions that belong to modules are hidden/;
    expect(screen.queryByText(why)).not.toBeInTheDocument();
    await user.click(count);
    expect(screen.getByText(why)).toBeInTheDocument();
  });

  it("keeps the chips that ask for attention, with All to lift them", async () => {
    const asks = serveLongList();
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText("Beta");
    const all = screen.getByRole("button", { name: "All" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByRole("button", { name: "Group by category" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Running low" }));
    await user.click(await screen.findByRole("button", { name: "Expired" }));
    await waitFor(() => expect(last(asks).get("only_expired")).toBe("true"));
    expect(last(asks).get("only_low_stock")).toBe("true");
    expect(all).toHaveAttribute("aria-pressed", "false");

    await user.click(all);
    await waitFor(() => expect(last(asks).get("only_expired")).toBe("false"));
    expect(last(asks).get("only_low_stock")).toBeNull();
  });
});

describe("ItemsPage — the tablet's card", () => {
  beforeEach(() => {
    signInWith(["items:read", "items:write", "items:delete"]);
    desktop(false);
  });

  afterEach(() => signOut());

  it("asks how much to remove from the product card, sends it, and closes on cancel", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.patch("/api/v1/items/:id/consume", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...row("1", "Test Item"), quantity: 9 });
      }),
    );
    const user = userEvent.setup();
    renderWithHeader();
    await screen.findAllByText(/Test Item/i);

    await user.click(screen.getByRole("link", { name: "Test Item" }));
    const card = await screen.findByRole("dialog", { name: "Test Item" });
    const remove = () => within(card).getByRole("button", { name: "Remove 1" });
    await user.click(remove());
    let dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Remove from stock");
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(body).toBeNull();

    await user.click(remove());
    dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: /^remove( 1)?$/i }),
    );
    await waitFor(() => expect(body).toMatchObject({ quantity: 1 }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("ItemsPage — the product card and the list of locations", () => {
  beforeEach(() => desktop(false));
  afterEach(signOut);

  it.each([
    { keys: [], moves: 0 },
    { keys: ["locations:read"], moves: 1 },
  ])("offers Move $moves time(s) to a writer holding $keys", async (role) => {
    signInWith(["items:read", "items:write", ...role.keys]);
    const user = userEvent.setup();
    renderWithHeader();

    await user.click(
      (await screen.findAllByRole("link", { name: "Test Item" }))[0]!,
    );
    const menu = within(await screen.findByRole("dialog"));
    expect(menu.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(menu.queryAllByRole("button", { name: "Move" })).toHaveLength(
      role.moves,
    );
  });
});

/** The settings lead here with `?import=1`, and the import asks to write only. */
describe("ItemsPage — a role that adds products without reading them", () => {
  beforeEach(() => {
    signInWith(["items:write"]);
    desktop(true);
    const refuse = () => new HttpResponse(null, { status: 403 });
    server.use(
      http.get("/api/v1/items", refuse),
      http.get("/api/v1/items/aggregates", refuse),
    );
  });

  afterEach(signOut);

  it("opens the import over one refusal, without the list's controls", async () => {
    renderWithHeader("/inventory/items?import=1");

    expect(
      await screen.findByText("You do not have access to this"),
    ).toBeInTheDocument();
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    const header = within(screen.getByTestId("page-header"));
    expect(header.queryByText("Export")).not.toBeInTheDocument();
    expect(header.getByText("Import")).toBeInTheDocument();
    // The product form asks for the locations as well, and this role has none.
    expect(header.queryByText("Add product")).not.toBeInTheDocument();
  });

  it("offers adding once the role sees the locations too", async () => {
    signInWith(["items:write", "locations:read"]);
    renderWithHeader("/inventory/items");

    const header = within(await screen.findByTestId("page-header"));
    expect(await header.findByText("Add product")).toBeInTheDocument();
  });
});

/** A list whose matching products are all out of stock. */
function serveSoldOut(products: number) {
  const asks: URLSearchParams[] = [];
  server.use(
    http.get("/api/v1/items", ({ request }) => {
      const params = new URL(request.url).searchParams;
      asks.push(params);
      const shown = params.get("include_empty") === "true";
      return HttpResponse.json({
        items: shown ? [{ ...row("s", "Cheesecake"), quantity: 0 }] : [],
        total: shown ? products : 0,
      });
    }),
    http.get("/api/v1/items/aggregates", () =>
      HttpResponse.json({ count: 0, total_weight: 0, total_value: 0 }),
    ),
    http.get("/api/v1/product-templates/search", () => HttpResponse.json([])),
  );
  return asks;
}

describe.each([
  ["a desktop", () => desktop(true)],
  ["a phone", () => mockPhoneViewport()],
])("ItemsPage — sold-out products on %s", (_screen, viewport) => {
  beforeEach(() => {
    signInWith(["items:read", "items:write"]);
    viewport();
  });

  afterEach(() => signOut());

  it("counts them over an empty list and shows them in one press", async () => {
    const asks = serveSoldOut(2);
    const user = userEvent.setup();
    const { search } = renderWithHeader();

    expect(
      await screen.findByRole("heading", {
        name: "2 products are out of stock",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No products")).not.toBeInTheDocument();

    const empty = within(screen.getByTestId("empty-state"));
    await user.click(empty.getByRole("button", { name: "Show out of stock" }));
    expect(await screen.findAllByText("Cheesecake")).not.toHaveLength(0);
    expect(search()).toBe("filter=used-up");
    expect(last(asks).get("include_empty")).toBe("true");
  });

  it("counts the matches of an empty search, keeping the term", async () => {
    const asks = serveSoldOut(1);
    const user = userEvent.setup();
    const { search } = renderWithHeader("/?search=cheese");

    expect(
      await screen.findByRole("heading", {
        name: "1 product is out of stock",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No product in stock matches “cheese”."),
    ).toBeInTheDocument();
    // The search field has a clearing cross of the same name.
    const empty = within(screen.getByTestId("empty-state"));
    expect(
      empty.getByRole("button", { name: "Clear search" }),
    ).toBeInTheDocument();
    const probe = asks.find((a) => a.get("include_empty") === "true")!;
    expect(probe.get("search")).toBe("cheese");
    expect(probe.get("per_product")).toBe("true");

    await user.click(empty.getByRole("button", { name: "Show out of stock" }));
    expect(await screen.findAllByText("Cheesecake")).not.toHaveLength(0);
    expect(search()).toBe("search=cheese&filter=used-up");
  });

  it("claims nothing about a new search the list has not answered", async () => {
    const list = gate();
    server.use(
      http.get("/api/v1/items", async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const term = params.get("search");
        if (params.get("include_empty") === "true") {
          return HttpResponse.json({
            items: [],
            total: term === "che" ? 1 : 0,
          });
        }
        if (term === "che") await list.promise;
        return HttpResponse.json({ items: [], total: 0 });
      }),
      http.get("/api/v1/product-templates/search", () => HttpResponse.json([])),
    );
    fakeClock();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithHeader("/?search=zz");
    await screen.findByText('No results for "zz"');

    const field = screen.getByPlaceholderText(/Search products/i);
    await user.clear(field);
    await user.type(field, "che");
    // Past the search field's debounce, with the list's answer still held.
    await passTime(1000);
    await turns();
    expect(
      screen.queryByRole("heading", { name: /out of stock/ }),
    ).not.toBeInTheDocument();

    list.open();
    expect(
      await screen.findByRole("heading", { name: "1 product is out of stock" }),
    ).toBeInTheDocument();
  });

  it("still says nothing matches when nothing out of stock does", async () => {
    serveSoldOut(0);
    renderWithHeader("/?search=cheese");

    expect(
      await screen.findByText('No results for "cheese"'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /out of stock/ }),
    ).not.toBeInTheDocument();
  });
});
