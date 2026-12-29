import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { renderRouted as renderWithProviders } from "@/test/utils";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { mockPhoneViewport } from "@/test/viewport";
import { todayIso } from "@/utils/formatters";
import StockAsOfPage from "./StockAsOfPage";

const REPORT = {
  as_of: "2026-06-30T23:59:59Z",
  generated_at: "2026-08-29T10:00:00Z",
  complete_from: "2026-05-01T00:00:00Z",
  organization_name: "QA Many",
  currency: "USD",
  value_source: "valuation_layers",
  excluded_currency_rows: 0,
  excluded_currency_products: 0,
  excluded_currencies: [],
  total_value: "144.84",
  items: [
    {
      product_template_id: "p1",
      product_name: "Rye flour",
      uom_symbol: "kg",
      quantity: "14.000",
      value: "144.84",
    },
    {
      product_template_id: "p2",
      product_name: "Sugar",
      uom_symbol: "kg",
      quantity: "3.000",
      value: null,
    },
  ],
  total: 2,
  limit: 50,
  offset: 0,
  has_more: false,
  unpriced: 1,
};

let state: {
  data?: unknown;
  isError: boolean;
  error?: unknown;
} = { data: REPORT, isError: false };

// What the page asked for, last.
const asked = vi.hoisted(() => ({ query: {} as Record<string, unknown> }));

vi.mock("@/modules/inventory/hooks/useStockAsOf", () => ({
  useStockAsOf: (query: Record<string, unknown>) => {
    asked.query = query;
    return {
      data: state.data,
      isLoading: false,
      isError: state.isError,
      error: state.error,
    };
  },
}));

// The one switch every stock-value surface reads.
const showInventoryValue = vi.hoisted(() => ({ current: true }));
vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useShowInventoryValue: () => showInventoryValue.current,
}));

// What the place picker offers. Tests that ask about a filtered day load a
// place into it first.
let locations: { id: string; name: string; full_path?: string }[] = [];

vi.mock("@/lib/api/storages", () => ({
  storagesApi: {
    // The places the screen asks for: the ones named by id or matching the
    // search, one page — never the organization's catalogue.
    getPage: (params: { ids?: string[]; q?: string }) => {
      const items = locations.filter(
        (place) =>
          (!params.ids || params.ids.includes(place.id)) &&
          (!params.q ||
            (place.full_path ?? place.name)
              .toLowerCase()
              .includes(params.q.toLowerCase())),
      );
      return Promise.resolve({
        items,
        total: items.length,
        limit: 100,
        offset: 0,
        has_more: false,
      });
    },
  },
}));

function renderPage() {
  return renderWithProviders(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
      <StockAsOfPage />
    </PageHeaderContext.Provider>,
  );
}

describe("StockAsOfPage", () => {
  beforeEach(() => {
    state = { data: REPORT, isError: false };
    locations = [];
    showInventoryValue.current = true;
  });

  it("totals what it could price and says what it could not", () => {
    renderPage();

    const table = screen.getByRole("table");
    expect(within(table).getByText("14 kg")).toBeInTheDocument();
    // A product that never went through a priced path is not worth 0.00.
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
    expect(
      screen.getByText(
        /1 product has no cost history and is left out of the total/,
      ),
    ).toBeInTheDocument();
  });

  it("shows production in progress as its own line, so rows plus it are the total", () => {
    // A started run took 12.00 off the shelves and put nothing back yet. The
    // total includes it, so the table states it beside the rows instead of
    // leaving a difference no line explains.
    state = {
      data: {
        ...REPORT,
        total_value: "156.84",
        work_in_progress_value: "12.00",
      },
      isError: false,
    };
    renderPage();

    const table = screen.getByRole("table");
    expect(
      within(table).getByText("Production in progress"),
    ).toBeInTheDocument();
    expect(within(table).getByText(/12\.00/)).toBeInTheDocument();
    expect(within(table).getByText(/156\.84/)).toBeInTheDocument();
  });

  it("names the former currency instead of calling a priced history absent", () => {
    // The organization switched from USD to PLN in Settings. The layers
    // still hold 144.84 USD; no złoty total can be stated, and the report
    // must not say the products have no cost history.
    state = {
      data: {
        ...REPORT,
        currency: "PLN",
        value_source: null,
        total_value: null,
        unpriced: 0,
        excluded_currency_rows: 2,
        excluded_currency_products: 2,
        excluded_currencies: ["USD"],
        items: REPORT.items.map((row) => ({ ...row, value: null })),
      },
      isError: false,
    };
    renderPage();

    expect(
      screen.getAllByText(
        /priced in USD, not in the organization's currency \(PLN\)/i,
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/no cost history/i)).toBeNull();
    // No total row at all — not even a zero dressed as the stock's value.
    expect(screen.queryByText("Total")).toBeNull();
    expect(screen.queryByText(/0\.00/)).toBeNull();
  });

  it("counts the products it could not price over every page, not this one", () => {
    // A hundred thousand products are read fifty at a time; the note under
    // the table is about the whole report, as the server counts it.
    state = { data: { ...REPORT, total: 120, unpriced: 7 }, isError: false };
    renderPage();

    expect(
      screen.getByText(
        /7 products have no cost history and are left out of the total/,
      ),
    ).toBeInTheDocument();
  });

  it("reads the report a page at a time", () => {
    state = {
      data: { ...REPORT, total: 120, has_more: true },
      isError: false,
    };
    renderPage();

    expect(asked.query).toMatchObject({ limit: 50, offset: 0 });
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(asked.query).toMatchObject({ limit: 50, offset: 50 });
  });

  it("says from when the ledger can answer at all", () => {
    renderPage();

    expect(
      screen.getByText(/The movement ledger starts on/),
    ).toBeInTheDocument();
  });

  it("says where today's value is when it states none for the day", () => {
    // Without cost history the stock list still totals purchase prices, so the
    // note accounts for that figure instead of asking for the prices again.
    state = {
      data: {
        ...REPORT,
        value_source: null,
        total_value: null,
        items: REPORT.items.map((row) => ({ ...row, value: null })),
      },
      isError: false,
    };
    renderPage();

    expect(
      screen.getByText(
        /worked out from the purchase prices on your stock, is shown in the product list and in Statistics/,
      ),
    ).toBeInTheDocument();
  });

  it("says that it counts by the date on each document", () => {
    renderPage();

    expect(
      screen.getByText(
        /including documents entered later with an earlier date/,
      ),
    ).toBeInTheDocument();
  });

  it("prints the refusal where the table would be", () => {
    state = {
      data: undefined,
      isError: true,
      error: {
        isAxiosError: true,
        response: {
          status: 400,
          data: { detail: "The movement ledger starts on 2026-05-01." },
        },
      },
    };

    renderPage();

    // The refusal is the answer, not an error to swallow into a toast.
    expect(
      screen.getByText(/The movement ledger starts on 2026-05-01/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it.each([
    ["STOCK_AS_OF_NO_HISTORY", 1],
    ["STOCK_AS_OF_BEFORE_LEDGER", 0],
  ])("leads from %s to today's stock %i time(s)", (code, buttons) => {
    state = {
      data: undefined,
      isError: true,
      error: {
        isAxiosError: true,
        response: {
          status: 400,
          data: { detail: { code, message: "No history." } },
        },
      },
    };

    renderPage();

    expect(
      screen.queryAllByRole("button", { name: "Show today’s stock levels" }),
    ).toHaveLength(buttons);
  });

  it("offers a retry when the server failed rather than refused", () => {
    state = {
      data: undefined,
      isError: true,
      error: { isAxiosError: true, response: { status: 500, data: {} } },
    };

    renderPage();

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      within(screen.getByRole("alert")).getByRole("button"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/cannot be answered/i)).not.toBeInTheDocument();
  });

  it("opens on the reader's own day, not the UTC one", () => {
    // West of Greenwich an evening is already tomorrow in UTC, and the
    // report opened on the wrong day for anyone closing the books after
    // their own midnight had passed.
    const original = process.env.TZ;
    process.env.TZ = "America/New_York";
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 11, 20, 0)); // 11 Sep, 20:00 local
    try {
      renderPage();
      expect(screen.getByLabelText("As of")).toHaveTextContent("Sep 11, 2026");
    } finally {
      vi.useRealTimers();
      process.env.TZ = original;
    }
  });

  it("says so when the shelves were empty on that day", () => {
    state = {
      data: { ...REPORT, items: [], total_value: null },
      isError: false,
    };

    renderPage();

    expect(screen.getByText("Nothing was on the shelf")).toBeInTheDocument();
  });

  it("says a place filter shows values for the whole stock only", async () => {
    locations = [{ id: "l1", name: "Rack 9" }];
    state = {
      data: {
        ...REPORT,
        value_source: null,
        total_value: null,
        items: REPORT.items.map((row) => ({
          ...row,
          value: null,
        })),
      },
      isError: false,
    };
    renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Location" }));
    fireEvent.click(await screen.findByText("Rack 9"));

    expect(
      await screen.findByText(/Values are shown for the whole stock only/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No cost history is kept/)).toBeNull();
  });

  it("names the storage the empty answer is about", async () => {
    // With a storage picked, "none of the products it records were in
    // stock" answered for the whole organization while the reader was
    // asking about one shelf.
    locations = [{ id: "l1", name: "Rack 9" }];
    state = {
      data: { ...REPORT, items: [], total_value: null },
      isError: false,
    };

    renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Location" }));
    fireEvent.click(await screen.findByText("Rack 9"));

    expect(
      await screen.findByText(/Rack 9 — on this date it held none/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/none of the products it records were in stock/),
    ).toBeNull();
  });
});

/**
 * The report stays — what the shelves held is quantity, not a business
 * metric — but where the profile does not show stock value, the money
 * column, its total and the cost-ledger notes go with it, so the page never
 * answers a home organization with prices it keeps nowhere.
 */
describe("StockAsOfPage — a profile that does not show stock value", () => {
  beforeEach(() => {
    state = { data: REPORT, isError: false };
    locations = [];
    showInventoryValue.current = false;
  });

  it("reports quantities with no value column, total or ledger notes", () => {
    renderPage();

    const table = screen.getByRole("table");
    expect(within(table).getByText("Quantity")).toBeInTheDocument();
    expect(within(table).getByText("Rye flour")).toBeInTheDocument();
    expect(within(table).queryByText("Value")).toBeNull();
    expect(screen.queryByText("Total")).toBeNull();
    expect(screen.queryByText(/144\.84/)).toBeNull();
    expect(screen.queryByText(/cost history/i)).toBeNull();
  });

  it("still says from when the ledger can answer", () => {
    renderPage();

    expect(
      screen.getByText(/The movement ledger starts on/),
    ).toBeInTheDocument();
  });

  it("describes the page without the worth it no longer states", () => {
    const setHeader = vi.fn();
    renderWithProviders(
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <StockAsOfPage />
      </PageHeaderContext.Provider>,
    );

    expect(setHeader).toHaveBeenCalledWith(
      expect.objectContaining({
        subtitle: expect.not.stringContaining("worth"),
      }),
    );
  });
});

it("distinguishes equally named shelves by the way to them", async () => {
  locations = [
    { id: "l1", name: "Aisle 1", full_path: "Warehouse A › Aisle 1" },
    { id: "l2", name: "Aisle 1", full_path: "Warehouse B › Aisle 1" },
  ];
  renderPage();
  fireEvent.click(screen.getByRole("combobox", { name: "Location" }));
  const rows = (await screen.findAllByText("Aisle 1")).map((title) =>
    title.closest("button"),
  );
  expect(rows.map((row) => row?.textContent)).toEqual([
    expect.stringContaining("Warehouse A"),
    expect.stringContaining("Warehouse B"),
  ]);
});

/**
 * The day and the place live in the address, so a refresh keeps the report, and
 * a link copied to a colleague opens the same one.
 */
describe("StockAsOfPage — the address carries the report", () => {
  beforeEach(() => {
    state = { data: REPORT, isError: false };
    locations = [{ id: "l1", name: "Rack 9" }];
    showInventoryValue.current = true;
  });

  /** Where the router stands, written out so a test can read it. */
  function Here() {
    return <p data-testid="here">{useLocation().search}</p>;
  }

  function renderAt(path: string) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[path]}>
            <StockAsOfPage />
            <Here />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );
  }

  it("opens on the day and the storage a copied address names", () => {
    renderAt("/inventory/stock/as-of?date=2026-06-30&location=l1");

    expect(asked.query).toMatchObject({
      as_of: "2026-06-30",
      location_id: "l1",
    });
  });

  it("opens on the product the stock list was narrowed to", () => {
    renderAt("/inventory/stock/as-of?search=flour");

    expect(asked.query).toMatchObject({ search: "flour" });
    expect(
      screen.getByRole("textbox", { name: "Search a product…" }),
    ).toHaveValue("flour");
  });

  it("asks the server for the product the reader types", async () => {
    renderAt("/inventory/stock/as-of");
    expect(asked.query.search).toBeUndefined();

    fireEvent.change(
      screen.getByRole("textbox", { name: "Search a product…" }),
      {
        target: { value: "rye" },
      },
    );

    await waitFor(() => expect(asked.query).toMatchObject({ search: "rye" }));
  });

  it("sends the text the way it words the empty answer: without the spaces around it", () => {
    renderAt("/inventory/stock/as-of?search=%20%20tomat%20");
    expect(asked.query).toMatchObject({ search: "tomat" });
  });

  it("sends no search for a field that holds only spaces", () => {
    renderAt("/inventory/stock/as-of?search=%20%20%20");
    expect(asked.query.search).toBeUndefined();
  });

  it("says the search found nothing, not that the shelf was empty", () => {
    state = { data: { ...REPORT, items: [], total: 0 }, isError: false };
    renderAt("/inventory/stock/as-of?search=zzz");

    expect(
      screen.getByRole("heading", { name: "Nothing matches the search" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/match “zzz” on this date/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing was on the shelf")).toBeNull();
  });

  it("says nothing about an empty shelf on a day the search finds products", () => {
    renderAt("/inventory/stock/as-of?search=rye");

    expect(screen.getByText("Rye flour")).toBeInTheDocument();
    expect(screen.queryByText("Nothing was on the shelf")).toBeNull();
    expect(screen.queryByText("Nothing matches the search")).toBeNull();
  });

  it("writes the storage the reader picks to the address", async () => {
    renderAt("/inventory/stock/as-of");

    fireEvent.click(screen.getByRole("combobox", { name: "Location" }));
    fireEvent.click(await screen.findByText("Rack 9"));

    expect(screen.getByTestId("here")).toHaveTextContent("?location=l1");
    expect(asked.query).toMatchObject({ location_id: "l1" });
  });

  it("writes another day to the address, and leaves today out of it", () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const expected = [
      yesterday.getFullYear(),
      String(yesterday.getMonth() + 1).padStart(2, "0"),
      String(yesterday.getDate()).padStart(2, "0"),
    ].join("-");
    renderAt("/inventory/stock/as-of");
    expect(screen.getByTestId("here")).toHaveTextContent(/^$/);

    fireEvent.click(screen.getByRole("combobox", { name: "As of" }));
    fireEvent.click(screen.getByRole("button", { name: "Yesterday" }));

    expect(screen.getByTestId("here")).toHaveTextContent(`?date=${expected}`);
    expect(asked.query).toMatchObject({ as_of: expected });
  });

  it("sends the bare day whatever zone the browser is in", () => {
    // The organization's calendar cuts the day on the server; an instant
    // built on the reader's clock would cut it at the reader's midnight.
    const original = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    try {
      renderAt("/inventory/stock/as-of?date=2026-06-30");

      expect(asked.query?.as_of).toBe("2026-06-30");
    } finally {
      process.env.TZ = original;
    }
  });

  it("answers for today when the address names no day at all", () => {
    // A hand-typed address must not take the page down: there is no end
    // to a day that does not exist.
    renderAt("/inventory/stock/as-of?date=last-tuesday");

    expect(asked.query).toMatchObject({ as_of: todayIso() });
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
});

describe("StockAsOfPage on a phone", () => {
  /** The page under a header that draws its actions, as the shell does. */
  function Screen() {
    const [data, setHeader] = useState<PageHeaderData>({ title: "" });
    return (
      <PageHeaderContext.Provider value={{ data, setHeader }}>
        <header>{data.actions}</header>
        <StockAsOfPage />
      </PageHeaderContext.Provider>
    );
  }
  const renderPhone = (address = "/inventory/stock/as-of") => {
    mockPhoneViewport();
    return renderWithProviders(<Screen />, { address });
  };

  beforeEach(() => {
    state = { data: REPORT, isError: false };
    locations = [];
    showInventoryValue.current = true;
  });

  it("lists a product a row, with the total under them", () => {
    renderPhone("/inventory/stock/as-of?date=2026-06-30");

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const [flour, sugar] = within(
      screen.getByTestId("stock-as-of-phone-list"),
    ).getAllByRole("listitem");
    expect(flour).toHaveTextContent(/Rye flour14 kg.*144\.84/);
    // No cost history is not worth nothing.
    expect(sugar).toHaveTextContent("Sugar3 kg—");
    expect(screen.getAllByText(/144\.84/)).toHaveLength(2);
    // The day the figures are for stands over them, not only in the sheet.
    expect(screen.getByText(/^Jun 30, 2026 · /)).toBeInTheDocument();
  });

  it("shows no money when the organization keeps values off", () => {
    showInventoryValue.current = false;
    renderPhone();

    expect(screen.getByTestId("stock-as-of-phone-list")).not.toHaveTextContent(
      "—",
    );
    expect(screen.queryByText(/144\.84/)).not.toBeInTheDocument();
  });

  it("keeps the export, the print and the value movement in the header's menu", async () => {
    const user = userEvent.setup();
    renderPhone();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = within(await screen.findByRole("dialog"));
    expect(menu.getByText("Export")).toBeInTheDocument();
    expect(menu.getByText("Print")).toBeInTheDocument();
    expect(menu.getByText("Value movement")).toBeInTheDocument();
  });

  it("goes back to today from the sheet", async () => {
    const user = userEvent.setup();
    renderPhone("/inventory/stock/as-of?date=2026-06-30");

    expect(screen.getByTestId("list-filters")).toHaveTextContent("1");
    await user.click(screen.getByTestId("list-filters"));
    const sheet = within(await screen.findByRole("dialog"));
    await user.click(sheet.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(asked.query.as_of).toBe(todayIso()));
  });
});
