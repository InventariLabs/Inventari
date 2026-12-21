import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/utils";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { stockValueMovementApi } from "@/modules/inventory/api/stockValueMovement";
import { formatDate, todayIso } from "@/utils/formatters";
import StockValueMovementPage from "./StockValueMovementPage";

const mocks = vi.hoisted(() => ({
  asked: [] as Record<string, unknown>[],
  enabled: [] as boolean[],
  showValue: true as boolean | undefined,
  downloadBlob: vi.fn(),
  state: {
    data: undefined as unknown,
    isError: false,
    error: undefined as unknown,
  },
}));

const STATEMENT = {
  date_from: "2026-06-01",
  date_to: "2026-06-30",
  generated_at: "2026-07-01T10:00:00Z",
  complete_from: "2026-05-01T00:00:00Z",
  organization_name: "QA Many",
  currency: "USD",
  value_source: "valuation_layers",
  excluded_currency_receipts: 0,
  excluded_currency_issues: 0,
  excluded_currencies: [],
  opening_value: "20.00",
  receipts: "20.00",
  internal_receipts: "0.00",
  used: "-8.00",
  disposed: "-4.00",
  dispatched: "0.00",
  other_issues: "0.00",
  work_in_progress_change: "0.00",
  other_changes: "0.00",
  closing_value: "28.00",
};

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

vi.mock("@/modules/inventory/hooks/useStockValueMovement", () => ({
  useStockValueMovement: (query: Record<string, unknown>, enabled = true) => {
    mocks.asked.push(query);
    mocks.enabled.push(enabled);
    return {
      data: mocks.state.isError ? undefined : mocks.state.data,
      isLoading: false,
      isError: mocks.state.isError,
      error: mocks.state.error,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/modules/shared/hooks/useShowInventoryValue", () => ({
  useInventoryValueVisibility: () => mocks.showValue,
}));

vi.mock("@/modules/inventory/api/stockValueMovement", () => ({
  stockValueMovementApi: { exportXlsx: vi.fn() },
}));

vi.mock("@/utils/helpers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/helpers")>();
  return { ...actual, downloadBlob: mocks.downloadBlob };
});

function renderPage() {
  return renderWithProviders(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
      <StockValueMovementPage />
    </PageHeaderContext.Provider>,
  );
}

describe("StockValueMovementPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.asked.length = 0;
    mocks.enabled.length = 0;
    mocks.showValue = true;
    mocks.state.data = STATEMENT;
    mocks.state.isError = false;
    mocks.state.error = undefined;
  });

  it("opens without a first day and shows the one the statement came back for", () => {
    renderPage();

    // The server picks the first day it can report, so an organization in
    // its first month is not shown a refusal.
    expect(mocks.asked[0]).toEqual({ date_to: todayIso() });
    expect(screen.getByRole("combobox", { name: "From" })).toHaveTextContent(
      formatDate("2026-06-01"),
    );
  });

  it("asks for the first day it was linked to", () => {
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={["/?from=2026-06-10&to=2026-06-30"]}>
            <StockValueMovementPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(mocks.asked[0]).toEqual({
      date_from: "2026-06-10",
      date_to: "2026-06-30",
    });
  });

  it("leaves the first day to the server for a link that names only the last", () => {
    // The stock-on-a-date screen links here with the day alone.
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={["/?to=2026-06-30"]}>
            <StockValueMovementPage />
          </MemoryRouter>
        </QueryClientProvider>
      </PageHeaderContext.Provider>,
    );

    expect(mocks.asked[0]).toEqual({ date_to: "2026-06-30" });
  });

  it("gives a dispatch its own line once it holds something", () => {
    mocks.state.data = { ...STATEMENT, dispatched: "-12.00" };
    renderPage();

    expect(screen.getByText("Dispatched")).toBeInTheDocument();
  });

  it("says where the switch is and offers no dates or file where the profile hides the value", () => {
    mocks.showValue = false;
    renderPage();

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(/Show inventory value/);
    expect(mocks.enabled.every((enabled) => !enabled)).toBe(true);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /export/i }),
    ).not.toBeInTheDocument();
  });

  it("shows neither a statement nor the refusal while the answer is on its way", () => {
    mocks.showValue = undefined;
    renderPage();

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(mocks.enabled.every((enabled) => !enabled)).toBe(true);
  });

  it("reads the period as opening, movements and closing", () => {
    renderPage();

    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    // header, opening, receipts, used, disposed, closing
    expect(rows).toHaveLength(6);
    expect(within(rows[1]!).getByText(/^Value on /)).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Receipts")).toBeInTheDocument();
    expect(within(rows[3]!).getByText("Used")).toBeInTheDocument();
    expect(within(rows[4]!).getByText("Disposed of")).toBeInTheDocument();
    expect(within(rows[5]!).getByText(/end of the day/)).toBeInTheDocument();
  });

  it("leaves out the lines that hold nothing, and shows the ones that do", () => {
    mocks.state.data = { ...STATEMENT, other_changes: "0.05" };
    renderPage();

    expect(screen.queryByText(/^Production, returns/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Other changes/)).toBeInTheDocument();
  });

  it("names the line of what came in without being bought", () => {
    mocks.state.data = { ...STATEMENT, internal_receipts: "12.00" };
    renderPage();

    expect(
      screen.getByText("Production, returns and corrections"),
    ).toBeInTheDocument();
  });

  it("explains instead of printing zeros where no cost history is kept", () => {
    mocks.state.data = {
      ...STATEMENT,
      value_source: null,
      opening_value: null,
      closing_value: null,
    };
    renderPage();

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText(/No cost history is kept/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
  });

  it("names the money a period is priced in instead of calling it no history", () => {
    // After a currency change every layer is in the former money. There is
    // no statement of value in the new one, but the movements are still
    // named with the currency they are in.
    mocks.state.data = {
      ...STATEMENT,
      currency: "PLN",
      value_source: null,
      opening_value: null,
      closing_value: null,
      excluded_currency_receipts: 1,
      excluded_currency_issues: 2,
      excluded_currencies: ["USD"],
    };
    renderPage();

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /3 movements in this period are priced in USD, not in the organization's currency \(PLN\)/i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No cost history is kept/)).toBeNull();
  });

  it("names the former currency of a quiet period instead of calling it no history", () => {
    // Nothing moved in the period, so no movement was left out; the stock
    // on hand is priced in dollars, and that is why no figure stands.
    mocks.state.data = {
      ...STATEMENT,
      currency: "PLN",
      value_source: null,
      opening_value: null,
      closing_value: null,
      excluded_currency_receipts: 0,
      excluded_currency_issues: 0,
      excluded_currency_products: 5,
      excluded_currencies: ["USD"],
    };
    renderPage();

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /5 products on hand are priced in USD, not in the organization's currency \(PLN\)/i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No cost history is kept/)).toBeNull();
  });

  it("says which movements it left out because of their currency", () => {
    mocks.state.data = {
      ...STATEMENT,
      currency: "PLN",
      excluded_currency_receipts: 1,
      excluded_currency_issues: 1,
      excluded_currencies: ["USD"],
    };
    renderPage();

    // The figures in złoty stand; the USD movements are named beside them,
    // not printed as złoty and balanced under "other changes".
    expect(
      screen.getByText(
        /2 movements left out: priced in USD, not in the organization's currency \(PLN\)/i,
      ),
    ).toBeInTheDocument();
  });

  it("prints a refusal where the table would be", () => {
    mocks.state.isError = true;
    mocks.state.error = {
      isAxiosError: true,
      response: {
        status: 400,
        data: { detail: { code: "X", message: "Nothing before 12 March." } },
      },
    };
    renderPage();

    expect(screen.getByText("Nothing before 12 March.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows no first day it was not asked for while the statement is refused or loading", () => {
    // Nothing picked and nothing answered: the field must not make up the
    // first of the month the server was never asked about.
    mocks.state.data = undefined;
    mocks.state.isError = true;
    mocks.state.error = {
      isAxiosError: true,
      response: {
        status: 400,
        data: { detail: { code: "X", message: "Nothing before 12 March." } },
      },
    };
    renderPage();

    const from = screen.getByRole("combobox", { name: "From" });
    expect(from).not.toHaveTextContent(
      formatDate(`${todayIso().slice(0, 8)}01`),
    );
    expect(from).toHaveTextContent("No date");
  });

  it("exports the period on screen as a spreadsheet named after it", async () => {
    const blob = new Blob(["x"]);
    vi.mocked(stockValueMovementApi.exportXlsx).mockResolvedValue(blob);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "Export" }));

    const today = todayIso();
    await waitFor(() =>
      expect(mocks.downloadBlob).toHaveBeenCalledWith(
        blob,
        `value_movement_2026-06-01_${today}.xlsx`,
      ),
    );
    expect(stockValueMovementApi.exportXlsx).toHaveBeenCalledWith({
      date_to: today,
    });
  });
});
