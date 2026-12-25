import { useCallback, useState, type ReactNode } from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { labelsApi } from "@/lib/api/labels";
import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import StockTakeCountingPage from "./StockTakeCountingPage";

vi.mock("@/lib/api/labels", () => ({ labelsApi: { scan: vi.fn() } }));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

/** The books say 10, the shelf 7, and a confirmed document holds 3. */
const held = {
  id: "sti-1",
  item_id: "widget",
  item_name: "Widget",
  system_quantity: 10,
  counted_quantity: 7 as number | null,
  uom_symbol: "pcs",
  uom_rounding: "1",
  location_id: "shelf-1",
  shelf_location: "A-1",
  is_discrepancy: 1,
  away_quantity: "0",
  away: {
    held_quantity: "0",
    ask_quantity: "3",
    ask_for: ["WZ/2026/014"],
  },
};

/** A drill somebody has: one in the books, nothing to find on the shelf. */
const lent = {
  id: "sti-2",
  item_id: "drill",
  item_name: "Drill",
  system_quantity: 1,
  counted_quantity: null as number | null,
  location_id: "shelf-1",
  shelf_location: "A-1",
  is_discrepancy: 0,
  away_quantity: "0",
  away: { out_with: "Anna Nowak", picked_quantity: "1" },
};

let lines: Record<string, unknown>[] = [];
let patches: Record<string, unknown>[] = [];
let completions = 0;
let closes: string[] = [];
/** The answers sent with a close, `undefined` for one sent without. */
let closeAnswers: unknown[] = [];

beforeEach(() => {
  signInWith(["stock_takes:write"]);
  lines = [held, lent];
  patches = [];
  completions = 0;
  closes = [];
  closeAnswers = [];
  server.use(
    http.get("/api/v1/stock-takes/1", () =>
      HttpResponse.json({
        id: "1",
        name: "Shelf count",
        location_id: "rack",
        location_name: "Rack A",
        status: "in_progress",
        require_full_count: true,
        items_count: lines.length,
        items: lines,
        closed_locations: [],
        counted_locations: [{ id: "shelf-1", path: "Rack A / Shelf 1" }],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    ),
    http.get("/api/v1/locations/rack/items", () =>
      HttpResponse.json(onePage([])),
    ),
    http.patch(
      "/api/v1/stock-takes/1/items/:lineId/count",
      async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        if (body.held_counted === false) {
          lines = [
            {
              ...held,
              is_discrepancy: 0,
              away_quantity: "3",
              away: {
                held_quantity: "3",
                held_for: ["WZ/2026/014"],
                held_counted: false,
                held_added: "3",
                ask_quantity: "0",
              },
            },
            lent,
          ];
        }
        return HttpResponse.json({});
      },
    ),
    http.post("/api/v1/stock-takes/1/locations/:locationId/close", () => {
      closes.push("shelf-1");
      return HttpResponse.json({
        location_id: "shelf-1",
        path: "Rack A / Shelf 1",
        empty: false,
        counted_as_zero: 0,
      });
    }),
    http.post("/api/v1/stock-takes/1/complete", () => {
      completions += 1;
      return HttpResponse.json({ stock_take_id: "1" });
    }),
  );
});

const renderPage = async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const HeaderHost = () => {
    const [actions, setActions] = useState<ReactNode>(null);
    const setHeader = useCallback(
      (header: { actions?: ReactNode }) => setActions(header.actions),
      [],
    );
    return (
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        <div>{actions}</div>
        <StockTakeCountingPage />
      </PageHeaderContext.Provider>
    );
  };
  render(
    <MemoryRouter initialEntries={["/stock-takes/1"]}>
      <Routes>
        <Route
          path="/stock-takes/:id"
          element={
            <QueryClientProvider client={queryClient}>
              <HeaderHost />
            </QueryClientProvider>
          }
        />
        <Route
          path="/inventory/stock-takes/:id/report"
          element={<p>The report</p>}
        />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("textbox", { name: "Counted quantity of Widget" });
};

const question = () =>
  screen.queryByRole("group", {
    name: "Goods reserved for a document: Widget",
  });

describe("goods rightly away from the shelf", () => {
  it("asks about held goods once, and takes the answer with the count", async () => {
    await renderPage();
    expect(question()).toHaveTextContent(
      "3 pcs. reserved for WZ/2026/014. Did you count them?",
    );

    await userEvent.click(
      screen.getByRole("button", { name: "No, not counted: Widget" }),
    );

    await waitFor(() =>
      expect(patches).toEqual([
        expect.objectContaining({
          counted_quantity: 7,
          held_counted: false,
        }),
      ]),
    );
    expect(
      await screen.findByText(
        "3 pcs. reserved for WZ/2026/014, added to your count",
      ),
    ).toBeInTheDocument();
    expect(question()).not.toBeInTheDocument();

    // The answer can be taken back.
    await userEvent.click(
      screen.getByRole("button", { name: "Change answer: Widget" }),
    );
    await waitFor(() =>
      expect(patches[1]).toMatchObject({ held_counted: true }),
    );
  });

  it("shows who has an asset and does not count it as a missing piece", async () => {
    await renderPage();

    expect(screen.getByText("Out to Anna Nowak")).toBeInTheDocument();
    expect(screen.getByText("1 / 1 items")).toBeInTheDocument();
  });

  /** Stand at the shelf and press "Close location": the question it asks. */
  const pressClose = async () => {
    vi.mocked(labelsApi.scan).mockResolvedValueOnce({
      status: "storage_context",
      label_code: "LOC-shelf-1",
      action: "set_storage_context",
      location: { id: "shelf-1", name: "Shelf 1", icon: "📦" },
    });
    const input = screen.getByTestId("stock-take-counting-input");
    fireEvent.change(input, { target: { value: "LOC-shelf-1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const bar = await screen.findByTestId("stock-take-shelf");

    await userEvent.click(
      within(bar).getByRole("button", { name: "Close location" }),
    );
    return screen.findByRole("alertdialog");
  };

  /** Two rows nobody counted, one of them reserved: the server closes the
   * shelf only with an answer. */
  const closeAsksFirst = () => {
    lines = [{ ...held, counted_quantity: null, away: null }, lent];
    server.use(
      http.post(
        "/api/v1/stock-takes/1/locations/:locationId/close",
        async ({ request }) => {
          const body = await request.text();
          const answer = body
            ? (JSON.parse(body) as { held_counted?: boolean }).held_counted
            : undefined;
          closeAnswers.push(answer);
          if (answer === undefined) {
            return HttpResponse.json(
              {
                detail: {
                  code: "STOCK_TAKE_HELD_UNANSWERED",
                  message: "One row here falls short of the books",
                  held_items: [
                    {
                      item_id: "widget",
                      item_name: "Widget",
                      held_quantity: "3.000",
                      held_for: ["WZ/2026/014"],
                    },
                  ],
                },
              },
              { status: 409 },
            );
          }
          lines = [{ ...held, counted_quantity: 0, away: null }, lent];
          return HttpResponse.json({
            location_id: "shelf-1",
            path: "Rack A / Shelf 1",
            empty: true,
            counted_as_zero: 1,
          });
        },
      ),
    );
  };

  const closeUntilAsked = async () => {
    const dialog = await pressClose();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close location" }),
    );
    return screen.findByRole("alertdialog", {
      name: "Where are the reserved goods?",
    });
  };

  it.each([
    { choice: /^Set aside/, heldCounted: false },
    { choice: /^Not set aside/, heldCounted: true },
  ])(
    "asks where reserved goods are before a shelf is closed ($heldCounted)",
    async ({ choice, heldCounted }) => {
      closeAsksFirst();
      await renderPage();

      const dialog = await closeUntilAsked();
      expect(dialog).toHaveTextContent("Widget: 3 pcs. for WZ/2026/014");
      expect(screen.getByLabelText("Counted quantity of Widget")).toHaveValue(
        "",
      );
      const close = within(dialog).getByRole("button", {
        name: "Close location",
      });
      expect(close).toBeDisabled();

      await userEvent.click(
        within(dialog).getByRole("radio", { name: choice }),
      );
      await userEvent.click(close);

      await waitFor(() =>
        expect(closeAnswers).toEqual([undefined, heldCounted]),
      );
      await waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(screen.getByLabelText("Counted quantity of Widget")).toHaveValue(
          "0",
        ),
      );
    },
  );

  it("keeps the question open with the reason when the answered close fails", async () => {
    closeAsksFirst();
    await renderPage();

    const dialog = await closeUntilAsked();
    server.use(
      http.post("/api/v1/stock-takes/1/locations/:locationId/close", () =>
        HttpResponse.json(
          { detail: "The stock take is closed" },
          { status: 409 },
        ),
      ),
    );
    await userEvent.click(
      within(dialog).getByRole("radio", { name: /^Set aside/ }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close location" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The stock take is closed",
    );
    expect(screen.getByLabelText("Counted quantity of Widget")).toHaveValue("");
  });

  it("closes nothing when the question about reserved goods is dismissed", async () => {
    closeAsksFirst();
    await renderPage();

    const dialog = await closeUntilAsked();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(closeAnswers).toEqual([undefined]);
    expect(screen.getByLabelText("Counted quantity of Widget")).toHaveValue("");
  });

  it("leaves an asset that is out alone when its shelf is closed", async () => {
    await renderPage();
    const dialog = await pressClose();
    expect(dialog).toHaveTextContent(
      "Every row at Rack A / Shelf 1 is counted. Close the location?",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close location" }),
    );

    await waitFor(() => expect(closes).toEqual(["shelf-1"]));
    expect(screen.getByLabelText("Counted quantity of Drill")).toHaveValue("");
  });

  it("finishes a full count over an asset that is out", async () => {
    lines = [
      {
        ...held,
        is_discrepancy: 0,
        away_quantity: "3",
        away: { picked_quantity: "3", picked_for: ["WZ/2026/014"] },
      },
      lent,
    ];
    await renderPage();
    expect(
      screen.getByText("3 pcs. picked for WZ/2026/014, added to your count"),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Complete stock take" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    // Seven on the shelf and three picked are the ten in the books.
    expect(dialog).toHaveTextContent("No counted number differs");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Complete" }),
    );

    await waitFor(() => expect(completions).toBe(1));
  });
});
