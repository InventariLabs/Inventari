import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { addDays, format } from "date-fns";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import StockTakeReportPage from "./StockTakeReportPage";
import { formatDate, formatDateTime } from "@/utils/formatters";
import { mockPhoneViewport } from "@/test/viewport";
import { withLanguage } from "@/test/mocks/i18n";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";

import * as modulesCtx from "@/contexts/ModulesContext";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const mockSetHeader = vi.fn();

const mockReport = {
  stock_take_id: "st-1",
  stock_take_name: "Monthly Check",
  location_name: "Kitchen",
  status: "completed",
  started_at: "2026-08-13T10:00:00Z",
  completed_at: "2026-08-13T10:30:00Z",
  total_items: 4,
  counted_items: 4,
  discrepancies: 2,
  progress_percent: 100,
  perfect_matches: 2,
  overstock: 1,
  understock: 1,
  tolerated_differences: 1,
  not_counted: 0,
  closed_locations: [] as Record<string, unknown>[],
  all_items: [
    {
      id: "sti-1",
      item_name: "Milk",
      system_quantity: 4,
      counted_quantity: 7,
      difference: 3,
      shelf_location: "A-1-01",
      notes: null,
      is_discrepancy: 1,
    },
    {
      id: "sti-2",
      item_name: "Butter",
      system_quantity: 5,
      counted_quantity: 3,
      difference: -2,
      shelf_location: null,
      notes: null,
      is_discrepancy: 1,
    },
    {
      id: "sti-3",
      item_name: "Bread",
      system_quantity: 2,
      counted_quantity: 2,
      difference: 0,
      shelf_location: null,
      notes: null,
      is_discrepancy: 0,
    },
    {
      id: "sti-4",
      item_name: "Eggs",
      system_quantity: 10,
      counted_quantity: 10,
      difference: 0,
      shelf_location: null,
      notes: null,
      is_discrepancy: 0,
    },
    {
      id: "sti-5",
      item_name: "Bananas",
      system_quantity: 2.3,
      counted_quantity: 2.1,
      difference: -0.2,
      shelf_location: null,
      notes: null,
      is_discrepancy: 0,
      uom_symbol: "kg",
    },
  ],
  discrepancy_items: [
    {
      id: "sti-2",
      item_name: "Butter",
      system_quantity: 5,
      counted_quantity: 3,
      difference: -2,
      shelf_location: null,
      notes: null,
      is_discrepancy: 1,
    },
    {
      id: "sti-1",
      item_name: "Milk",
      system_quantity: 4,
      counted_quantity: 7,
      difference: 3,
      shelf_location: "A-1-01",
      notes: null,
      is_discrepancy: 1,
    },
  ],
  tolerated_items: [
    {
      id: "sti-5",
      item_name: "Bananas",
      system_quantity: 2.3,
      counted_quantity: 2.1,
      difference: -0.2,
      shelf_location: null,
      notes: null,
      is_discrepancy: 0,
      uom_symbol: "kg",
    },
  ],
  started_by_name: "QA Many User",
};

let queryClient: QueryClient;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <PageHeaderContext.Provider value={{ data: {}, setHeader: mockSetHeader }}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </PageHeaderContext.Provider>
  );
}

describe("StockTakeReportPage", () => {
  beforeEach(() => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["stock_takes"],
      isModuleEnabled: (name: string) => name === "stock_takes",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mockSetHeader.mockClear();
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json(mockReport),
      ),
    );
  });

  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={["/inventory/stock-takes/st-1/report"]}>
        <Routes>
          <Route
            path="/inventory/stock-takes/:id/report"
            element={
              <Wrapper>
                <StockTakeReportPage />
              </Wrapper>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

  it("gives a phone rows with what was counted over what was expected", async () => {
    mockPhoneViewport();
    renderPage();

    const rows = () =>
      within(screen.getByTestId("report-phone-list")).getAllByRole("listitem");
    await screen.findByTestId("report-phone-list");
    // The widest difference leads.
    expect(rows()[0]).toHaveTextContent("Milk");
    expect(rows()[0]).toHaveTextContent("+3");
    expect(rows()[0]).toHaveTextContent(/7.*expected 4/i);
    expect(rows()[0]).toHaveTextContent("A-1-01");
    expect(rows()).toHaveLength(3);

    const user = userEvent.setup();
    await user.click(screen.getByTestId("filter-all"));
    expect(rows()).toHaveLength(5);
    await user.click(screen.getByTestId("filter-differences"));
    expect(rows()).toHaveLength(3);
  });

  it("keeps a phone line short: one run of words, without the counted place", async () => {
    mockPhoneViewport();
    const [butter, milk] = mockReport.discrepancy_items;
    const expiry = format(addDays(new Date(), 30), "yyyy-MM-dd");
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          discrepancy_items: [
            {
              ...milk,
              expiry_date: expiry,
              discrepancy_reason_code: "DAMAGE",
            },
            { ...butter, shelf_location: mockReport.location_name },
          ],
          tolerated_items: [],
        }),
      ),
    );
    renderPage();

    const list = await screen.findByTestId("report-phone-list");
    // Another place than the one counted stays, in the same run as the rest.
    expect(
      within(list).getByText(
        `expected 4 · A-1-01 · expires ${formatDate(expiry)} · Damaged`,
      ),
    ).toBeInTheDocument();
    // The counted place is named once, over the list.
    expect(within(list).queryByText(/Kitchen/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Count location: Kitchen/)).toBeInTheDocument();
  });

  it("tells a phone line's place from the counted one down", async () => {
    mockPhoneViewport();
    const [butter, milk] = mockReport.discrepancy_items;
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          discrepancy_items: [
            { ...milk, shelf_location: "House › Kitchen › Drawer › Tray" },
            { ...butter, shelf_location: "House › Kitchen" },
          ],
          tolerated_items: [],
        }),
      ),
    );
    renderPage();

    const list = await screen.findByTestId("report-phone-list");
    expect(
      within(list).getByText(/^expected \d+ · Drawer › Tray( ·|$)/),
    ).toBeInTheDocument();
    expect(within(list).queryByText(/Kitchen/)).not.toBeInTheDocument();
  });

  it("puts the times and what the count posted under a phone's rows", async () => {
    mockPhoneViewport();
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          adjustment_document_id: "doc-9",
          adjustment_document_number: "INV/2026/0009",
          closed_locations: [
            {
              location_id: "loc-1",
              path: "Kitchen / Drawer",
              empty: true,
              closed_by_name: "Sam",
              closed_at: "2026-08-13T10:20:00Z",
            },
          ],
        }),
      ),
    );
    renderPage();

    const list = await screen.findByTestId("report-phone-list");
    const follows = (element: HTMLElement) =>
      Boolean(
        list.compareDocumentPosition(element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    expect(follows(screen.getByText(/^Started at:/))).toBe(true);
    expect(follows(screen.getByText(/^Completed at:/))).toBe(true);
    expect(follows(screen.getByText("INV/2026/0009"))).toBe(true);
    expect(follows(screen.getByText("Kitchen / Drawer"))).toBe(true);
    // Where it was counted leads: the rows leave that place out.
    expect(follows(screen.getByText(/^Count location: Kitchen/))).toBe(false);
  });

  it("keeps the CSV in the header's menu on a phone", async () => {
    mockPhoneViewport();
    renderPage();
    await screen.findByTestId("report-phone-list");
    expect(
      screen.queryByRole("button", { name: "Export CSV" }),
    ).not.toBeInTheDocument();

    const header = mockSetHeader.mock.calls.at(-1)?.[0] as {
      actions: ReactNode;
    };
    render(<MemoryRouter>{header.actions}</MemoryRouter>);
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByText("Export CSV")).toBeInTheDocument();
  });

  it("says when the count was made, and where on a phone", async () => {
    renderPage();

    const started = await screen.findByText(/^Started at:/);
    expect(started).toHaveTextContent(formatDateTime(mockReport.started_at));
    expect(screen.getByText(/^Completed at:/)).toHaveTextContent(
      formatDateTime(mockReport.completed_at),
    );
    // The page header carries the place everywhere but on a phone.
    expect(screen.getByText(/^Count location: Kitchen/)).toHaveClass(
      "sm:hidden",
    );
  });

  it("links the stock adjustment the differences posted as", async () => {
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          adjustment_document_id: "doc-9",
          adjustment_document_number: "ADJ/2026/0007",
        }),
      ),
    );
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["stock_takes", "warehouse"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    renderPage();

    const link = await screen.findByRole("link", { name: "ADJ/2026/0007" });
    expect(link).toHaveAttribute("href", "/warehouse/documents/doc-9");
    expect(
      screen.getByText(/The differences were posted as stock adjustment/),
    ).toBeInTheDocument();
  });

  it("says a count that matched everywhere changed nothing", async () => {
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          counted_items: 2,
          perfect_matches: 2,
          overstock: 0,
          understock: 0,
          tolerated_differences: 0,
          discrepancies: 0,
          all_items: mockReport.all_items.filter((row) => !row.difference),
        }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText(
        "Counted, no differences: the stock was already right.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /ADJ/ })).not.toBeInTheDocument();
  });

  it("sets the tolerance badge apart from the difference it is about", async () => {
    renderPage();
    await userEvent.click(
      await screen.findByRole("button", { name: /show all/i }),
    );

    const row = screen.getByText("Bananas").parentElement!.parentElement!;
    expect(row).toHaveTextContent(/Within tolerance -0\.2/);
  });

  it("renders the summary numbers", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Perfect matches")).toBeInTheDocument();
    });
    // Summary cards: 2 matches / 1 within tolerance / 1 overstock /
    // 1 understock / 0 not counted.
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getAllByText("1")).toHaveLength(3);
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.getByText("Within tolerance")).toBeInTheDocument();
    expect(screen.getByText("30 min")).toBeInTheDocument();
  });

  it("writes the understock count with the warning text token, like its neighbours", async () => {
    // text-amber-600 on the white card was ~3.7:1 at this size.
    renderPage();
    const label = await screen.findByText("Understock");
    const value = label.nextElementSibling;
    expect(value).toHaveClass("text-on-warning");
    expect(value?.className).not.toContain("amber-600");
  });

  it("writes the overstock count in the tone of a surplus line, which has a dark value", async () => {
    // text-primary-700 has no dark variant: 2.97:1 on the dark card.
    renderPage();
    const label = await screen.findByText("Overstock");
    const value = label.nextElementSibling;
    expect(value).toHaveClass("text-on-info");
    expect(value?.className).not.toContain("primary-700");
  });

  it("does not colour a surplus as an error beside an amber shortfall", async () => {
    renderPage();
    await screen.findByText("Milk");
    const surplus = screen.getByText(/^\+3\b/);
    const shortfall = screen.getByText(/^-2\b/);
    expect(surplus).toHaveClass("text-on-info");
    expect(surplus.className).not.toContain("danger");
    expect(shortfall).toHaveClass("text-on-warning");
  });

  it("shows discrepancies by default, sorted by absolute difference desc", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Milk")).toBeInTheDocument();
    });
    const bodyText = document.body.textContent ?? "";
    expect(bodyText.indexOf("Milk")).toBeLessThan(bodyText.indexOf("Butter"));
    // A difference the tolerance accepted is not a perfect match and does
    // not vanish: it shows here, named as what it is.
    expect(screen.getByText("Bananas")).toBeInTheDocument();
    expect(
      screen.getAllByText(/Within tolerance/).length,
    ).toBeGreaterThanOrEqual(2);
    // Matching items stay collapsed.
    expect(screen.queryByText("Bread")).not.toBeInTheDocument();
    expect(screen.queryByText("Eggs")).not.toBeInTheDocument();
  });

  it("shows a line's own note beside its discrepancy reason", async () => {
    const [milk, butter] = mockReport.discrepancy_items;
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          discrepancy_items: [
            {
              ...milk,
              notes: "Dented box",
              discrepancy_reason_code: "DAMAGE",
              discrepancy_reason: "Crushed corner",
            },
            butter,
          ],
        }),
      ),
    );
    renderPage();

    expect(await screen.findByText(/Dented box/)).toBeInTheDocument();
    expect(screen.getByText(/Crushed corner/)).toBeInTheDocument();
  });

  it("says whether the second look at a row agreed with the first", async () => {
    // A recount that confirms the first number is the strongest thing a
    // report can say; one that contradicts it is worth knowing before the
    // figure is trusted.
    const [milk, butter] = mockReport.discrepancy_items;
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          discrepancy_items: [
            {
              ...butter,
              counts: [
                { sequence: 1, quantity: 3 },
                { sequence: 2, quantity: 3 },
              ],
            },
            {
              ...milk,
              counts: [
                { sequence: 1, quantity: 5 },
                { sequence: 2, quantity: 7 },
              ],
            },
          ],
        }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText("Counted twice, both times 3"),
    ).toBeVisible();
    expect(screen.getByText("Counted twice: 5, then 7")).toBeVisible();
  });

  it("reveals matching items after toggling show all", async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Milk")).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Show all items" }));
    expect(screen.getByText("Bread")).toBeInTheDocument();
    expect(screen.getByText("Eggs")).toBeInTheDocument();
    // The default view holds differences and uncounted lines, so the way
    // back to it is named for both.
    expect(
      screen.getByRole("button", {
        name: "Show differences and uncounted only",
      }),
    ).toBeInTheDocument();
  });

  it("says who has an asset rather than that nobody counted it", async () => {
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          all_items: [
            ...mockReport.all_items,
            {
              id: "sti-6",
              item_name: "Drill",
              system_quantity: 1,
              counted_quantity: null,
              difference: null,
              shelf_location: null,
              notes: null,
              is_discrepancy: 0,
              away_quantity: "0",
              away: { out_with: "Anna Nowak", picked_quantity: "1" },
            },
          ],
        }),
      ),
    );
    renderPage();

    // Not among the differences: it was not there to be counted.
    expect(await screen.findByText("Butter")).toBeInTheDocument();
    expect(screen.queryByText("Drill")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /show all/i }));
    const row = screen.getByText("Drill").parentElement!.parentElement!;
    expect(row).toHaveTextContent("Out to Anna Nowak");
    expect(row).not.toHaveTextContent("Not counted");
  });

  it("names the line nobody counted instead of claiming a match", async () => {
    // The empty-differences branch read "every item matched" beside a
    // "Not counted 1" card: the only line had never been counted at all.
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          total_items: 1,
          counted_items: 0,
          discrepancies: 0,
          progress_percent: 0,
          perfect_matches: 0,
          overstock: 0,
          understock: 0,
          tolerated_differences: 0,
          not_counted: 1,
          all_items: [
            {
              id: "sti-1",
              item_name: "Milk",
              system_quantity: 4,
              counted_quantity: null,
              difference: null,
              shelf_location: null,
              notes: null,
              is_discrepancy: 0,
            },
          ],
          discrepancy_items: [],
          tolerated_items: [],
        }),
      ),
    );

    renderPage();

    expect(await screen.findByText("Milk")).toBeInTheDocument();
    expect(
      screen.queryByText("No discrepancies — every item matched."),
    ).not.toBeInTheDocument();
    // Named for what it is: the card says "Not counted", the row says it too.
    expect(screen.getAllByText("Not counted").length).toBeGreaterThanOrEqual(2);
  });

  it("lists the locations closed, the empty ones as such, and who closed them", async () => {
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          closed_locations: [
            {
              location_id: "shelf-1",
              path: "Kitchen / Shelf 1",
              empty: false,
              closed_by_name: "Ann Counter",
              closed_at: "2026-08-13T10:20:00Z",
            },
            {
              location_id: "shelf-2",
              path: "Kitchen / Shelf 2",
              empty: true,
              closed_by_name: "Bo Counter",
              closed_at: "2026-08-13T10:25:00Z",
            },
          ],
        }),
      ),
    );
    renderPage();

    const section = (await screen.findByText("Closed locations")).closest(
      "div",
    )!;
    const [counted, empty] = within(section).getAllByRole("listitem");
    expect(counted).toHaveTextContent("Kitchen / Shelf 1");
    expect(counted).toHaveTextContent("Closed");
    expect(counted).toHaveTextContent("Ann Counter");
    expect(empty).toHaveTextContent("Kitchen / Shelf 2");
    expect(empty).toHaveTextContent("Empty");
    expect(empty).toHaveTextContent("Bo Counter");
  });

  it("does not claim a match for a take that holds no lines", async () => {
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          total_items: 0,
          counted_items: 0,
          discrepancies: 0,
          progress_percent: 0,
          perfect_matches: 0,
          overstock: 0,
          understock: 0,
          tolerated_differences: 0,
          not_counted: 0,
          all_items: [],
          discrepancy_items: [],
          tolerated_items: [],
        }),
      ),
    );

    renderPage();

    expect(
      await screen.findByText("No items in this stock take."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No discrepancies — every item matched."),
    ).not.toBeInTheDocument();
  });

  it("still calls a fully counted, matching take a match", async () => {
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          total_items: 2,
          counted_items: 2,
          discrepancies: 0,
          perfect_matches: 2,
          overstock: 0,
          understock: 0,
          tolerated_differences: 0,
          not_counted: 0,
          all_items: [
            {
              id: "sti-1",
              item_name: "Milk",
              system_quantity: 4,
              counted_quantity: 4,
              difference: 0,
              shelf_location: null,
              notes: null,
              is_discrepancy: 0,
            },
            {
              id: "sti-2",
              item_name: "Butter",
              system_quantity: 5,
              counted_quantity: 5,
              difference: 0,
              shelf_location: null,
              notes: null,
              is_discrepancy: 0,
            },
          ],
          discrepancy_items: [],
          tolerated_items: [],
        }),
      ),
    );

    renderPage();

    expect(
      await screen.findByText("No discrepancies — every item matched."),
    ).toBeInTheDocument();
  });

  it("calls a failed request a failure, not a missing stock take", async () => {
    server.use(
      http.get(
        "/api/v1/stock-takes/st-1/report",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );

    renderPage();

    expect(await screen.findByText("An error occurred")).toBeInTheDocument();
    expect(screen.queryByText("Stock take not found")).not.toBeInTheDocument();
  });

  it("keeps a way back when there is no report to show", async () => {
    // The header stays filled when the report is missing, so this screen still
    // offers a title, a back arrow and something to press.
    server.use(
      http.get(
        "/api/v1/stock-takes/st-1/report",
        () => new HttpResponse(null, { status: 404 }),
      ),
    );

    renderPage();

    await waitFor(() =>
      expect(mockSetHeader).toHaveBeenCalledWith(
        expect.objectContaining({ backTo: "/inventory/stock-takes" }),
      ),
    );
  });
});

describe("StockTakeReportPage — quantities carry their unit, the file its proof", () => {
  beforeEach(() => {
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["stock_takes"],
      isModuleEnabled: (name: string) => name === "stock_takes",
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mockSetHeader.mockClear();
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json(mockReport),
      ),
    );
  });

  const renderPage = () =>
    render(
      <MemoryRouter initialEntries={["/inventory/stock-takes/st-1/report"]}>
        <Routes>
          <Route
            path="/inventory/stock-takes/:id/report"
            element={
              <Wrapper>
                <StockTakeReportPage />
              </Wrapper>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

  /**
   * The weighed row's quantities went through the raw-string trimmer, which
   * strips padding but knows no language: "2.3" on a Polish screen.
   */
  it("writes the quantities with the language's decimal mark", async () => {
    await withLanguage("pl", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Bananas")).toBeInTheDocument();
      });

      expect(screen.getByText("2,3 kg")).toBeInTheDocument();
      expect(screen.getByText("2,1 kg")).toBeInTheDocument();
      expect(screen.queryByText("2.3 kg")).not.toBeInTheDocument();
    });
  });

  it("prints the unit the counting card showed next to every quantity", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Bananas")).toBeInTheDocument();
    });
    // The weighed row reads as kilograms, as it did while being typed.
    expect(screen.getByText("2.3 kg")).toBeInTheDocument();
    expect(screen.getByText("2.1 kg")).toBeInTheDocument();
    // The badge glues its label, sign and unit into one string.
    expect(document.body.textContent).toContain("-0.2 kg");
  });

  /**
   * The badge printed the wire's own figure beside quantities that had
   * already been written the reader's way — "2,3 kg · 2,1 kg · -0.2 kg" —
   * the decimal mark being the only thing that disagreed inside one row.
   */
  it("writes the difference the same way as the quantities it belongs to", async () => {
    await withLanguage("pl", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Bananas")).toBeInTheDocument();
      });

      expect(document.body.textContent).toContain("-0,2 kg");
      expect(document.body.textContent).not.toContain("-0.2 kg");
    });
  });

  it("exports a CSV that names the unit, the day, the storage and the person", async () => {
    const user = userEvent.setup();
    // jsdom's Blob cannot be read back, so the CSV is caught where it is
    // built: the parts handed to the Blob constructor are the file.
    let captured = "";
    class BlobSpy extends Blob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        captured += (parts ?? []).map(String).join("");
      }
    }
    const createObjectURL = vi.fn(() => "blob:report");
    vi.stubGlobal("Blob", BlobSpy);
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL,
        revokeObjectURL: vi.fn(),
      }),
    );

    try {
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Bananas")).toBeInTheDocument();
      });
      await user.click(screen.getByRole("button", { name: "Export CSV" }));

      expect(createObjectURL).toHaveBeenCalled();
      const headerLine = captured.split("\n")[0];
      for (const column of [
        "Name",
        "Expected",
        "Counted",
        "Unit",
        "Location",
        "Lot and record",
        "Started at",
        "Completed at",
        "Started by",
      ]) {
        expect(headerLine).toContain(column);
      }
      const bananaRow = captured
        .split("\n")
        .find((line) => line.includes("Bananas"));
      expect(bananaRow).toContain("kg");
      expect(bananaRow).toContain("Kitchen");
      expect(bananaRow).toContain("QA Many User");
      // An English reader gets the spelled month, never 8/13/2026. The first
      // captured line also carries the mocked JSON response, so the file's
      // own rows are the lines after it.
      const csvRow = captured
        .split("\n")
        .slice(1)
        .find((line) => line.includes("Bananas"));
      expect(csvRow).toContain("Aug 13, 2026");
      expect(csvRow).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("writes a Polish file in columns, with the decimal comma", async () => {
    const user = userEvent.setup();
    let captured = "";
    class BlobSpy extends Blob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        if (options?.type?.includes("text/csv")) {
          captured += parts.map(String).join("");
        }
      }
    }
    vi.stubGlobal("Blob", BlobSpy);
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => "blob:report"),
        revokeObjectURL: vi.fn(),
      }),
    );

    try {
      await withLanguage("pl", async () => {
        renderPage();
        await waitFor(() => {
          expect(screen.getByText("Bananas")).toBeInTheDocument();
        });
        await user.click(screen.getByRole("button", { name: /CSV/ }));
      });
      const bananas = captured
        .split("\n")
        .find((line) => line.includes("Bananas"));
      expect(bananas?.split(";").slice(0, 5)).toEqual([
        "Bananas",
        "2,3",
        "2,1",
        "kg",
        "-0,2",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("writes the file's quantities as plain numbers, its unit in the reader's word and the reason note, under two different location headings", async () => {
    const user = userEvent.setup();
    const flour = {
      id: "f",
      item_name: "Flour",
      system_quantity: "1150.000",
      counted_quantity: "1120.000",
      difference: "-30.000",
      uom_symbol: "pcs",
      shelf_location: "Warehouse > Dock",
      discrepancy_reason_code: "OTHER",
      discrepancy_reason: "Two crates went to the fair",
      notes: "Checked twice",
      is_discrepancy: 1,
    };
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          all_items: [flour],
          discrepancy_items: [flour],
          tolerated_items: [],
        }),
      ),
    );
    let captured = "";
    class BlobSpy extends Blob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        captured += (parts ?? []).map(String).join("");
      }
    }
    vi.stubGlobal("Blob", BlobSpy);
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => "blob:report"),
        revokeObjectURL: vi.fn(),
      }),
    );

    try {
      renderPage();
      await user.click(
        await screen.findByRole("button", { name: "Export CSV" }),
      );
      // The first captured line carries the mocked JSON response too, so the
      // heading is read as the part after the last "}".
      const headerLine = captured.split("\n")[0];
      const headers = headerLine
        .slice(headerLine.lastIndexOf("}") + 1)
        .split(",");
      expect(headers).toContain("Location");
      expect(headers).toContain("Count location");
      expect(new Set(headers).size).toBe(headers.length);
      expect(headers).toContain("Reason note");
      const lines = captured.split("\n").slice(1);
      const row = lines.find((line) => line.includes("Flour"))!;
      expect(row).not.toContain("1150.000");
      expect(row).toContain("Flour,1150,1120,pcs.,-30,");
      expect(row).toContain("Two crates went to the fair");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("tells two rows of one product on one shelf apart, on the page and in the file", async () => {
    const user = userEvent.setup();
    const cable = {
      item_name: "USB-C cable",
      item_id: "cab",
      location_id: "dock",
      shelf_location: "Warehouse > Dock",
      notes: null,
      is_discrepancy: 1,
      system_quantity: 3,
      counted_quantity: 2,
      difference: -1,
    };
    const firstExpiry = format(addDays(new Date(), 90), "yyyy-MM-dd");
    const secondExpiry = format(addDays(new Date(), 180), "yyyy-MM-dd");
    const lots = [
      {
        ...cable,
        id: "a",
        expiry_date: firstExpiry,
        record_added_at: "2026-01-05T09:00:00Z",
      },
      {
        ...cable,
        id: "b",
        expiry_date: secondExpiry,
        record_added_at: "2026-01-05T10:00:00Z",
      },
    ];
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          all_items: lots,
          discrepancy_items: lots,
          tolerated_items: [],
        }),
      ),
    );
    let captured = "";
    class BlobSpy extends Blob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        captured += (parts ?? []).map(String).join("");
      }
    }
    vi.stubGlobal("Blob", BlobSpy);
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => "blob:report"),
        revokeObjectURL: vi.fn(),
      }),
    );

    try {
      renderPage();
      const firstMark = `expires ${formatDate(firstExpiry)}`;
      const secondMark = `expires ${formatDate(secondExpiry)}`;
      expect(await screen.findByText(new RegExp(firstMark))).toBeVisible();
      expect(screen.getByText(new RegExp(secondMark))).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Export CSV" }));
      const rows = captured
        .split("\n")
        .slice(1)
        .filter((line) => line.includes("USB-C cable"));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain(firstMark);
      expect(rows[1]).toContain(secondMark);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("numbers two records of one batch the way the counting screen does, on the page and in the file", async () => {
    const user = userEvent.setup();
    const cable = {
      item_name: "USB-C cable",
      item_id: "cab",
      location_id: "dock",
      shelf_location: "Warehouse > Dock",
      lot_name: "L-7",
      notes: null,
      is_discrepancy: 1,
      system_quantity: 3,
      counted_quantity: 2,
      difference: -1,
      expiry_date: format(addDays(new Date(), 90), "yyyy-MM-dd"),
    };
    // Same product, batch, expiry and shelf: the moment each record was
    // added is all that is left to order them by.
    const records = [
      { ...cable, id: "a", record_added_at: "2026-01-05T09:00:00Z" },
      { ...cable, id: "b", record_added_at: "2026-01-06T09:00:00Z" },
    ];
    server.use(
      http.get("/api/v1/stock-takes/st-1/report", () =>
        HttpResponse.json({
          ...mockReport,
          all_items: records,
          discrepancy_items: records,
          tolerated_items: [],
        }),
      ),
    );
    let captured = "";
    class BlobSpy extends Blob {
      constructor(parts: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        captured += (parts ?? []).map(String).join("");
      }
    }
    vi.stubGlobal("Blob", BlobSpy);
    vi.stubGlobal(
      "URL",
      Object.assign(URL, {
        createObjectURL: vi.fn(() => "blob:report"),
        revokeObjectURL: vi.fn(),
      }),
    );

    try {
      renderPage();
      expect(await screen.findByText(/Record 1 of 2/)).toBeVisible();
      expect(screen.getByText(/Record 2 of 2/)).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Export CSV" }));
      const rows = captured
        .split("\n")
        .slice(1)
        .filter((line) => line.includes("USB-C cable"));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain("Record 1 of 2");
      expect(rows[1]).toContain("Record 2 of 2");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
