/**
 * A count of two thousand rows: ordered from look-ups, a keystroke redraws its
 * row alone, and only the rows in view are in the page.
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import { labelsApi } from "@/lib/api/labels";
import { countRows } from "@/modules/stock_takes/countRows";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { mockPhoneViewport } from "@/test/viewport";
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

vi.mock("@/modules/stock_takes/countRows", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/stock_takes/countRows")>();
  return { ...actual, countRows: vi.fn(actual.countRows) };
});

/** How often each row was drawn: a card and a phone row both draw this part. */
const drawn = vi.hoisted(() => new Map<string, number>());
vi.mock("@/modules/stock_takes/components/StockTakeAway", () => ({
  default: ({ line }: { line?: { item_id?: string } }) => {
    const id = line?.item_id ?? "";
    drawn.set(id, (drawn.get(id) ?? 0) + 1);
    return null;
  },
}));

const ROWS = 2000;
/** jsdom has no layout: a row is as tall as this, in a window of 768. */
const ROW_HEIGHT = 100;

const numbers = Array.from({ length: ROWS }, (_, i) =>
  String(i + 1).padStart(4, "0"),
);
let patches: string[] = [];

const serve = () => {
  server.use(
    http.get("/api/v1/stock-takes/1", () =>
      HttpResponse.json({
        id: "1",
        name: "Long count",
        location_id: "loc-1",
        location_name: "Hall",
        status: "in_progress",
        blind_mode: false,
        items_count: ROWS,
        items: numbers.map((n) => ({
          id: `line-${n}`,
          item_id: `item-${n}`,
          item_name: `Product ${n}`,
          system_quantity: 8,
          counted_quantity: null,
          shelf_location: "A",
        })),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    ),
    http.get("/api/v1/locations/loc-1/items", () =>
      HttpResponse.json(
        onePage(
          numbers.map((n) => ({
            id: `item-${n}`,
            name: `Product ${n}`,
            quantity: "8",
            location_id: "loc-1",
          })),
        ),
      ),
    ),
    http.get("/api/v1/items", ({ request }) => {
      const found = new URL(request.url).searchParams.get("search") === "1500";
      return HttpResponse.json({
        items: found
          ? [{ id: "item-1500", name: "Product 1500", quantity: "8" }]
          : [],
        total: found ? 1 : 0,
      });
    }),
    http.patch("/api/v1/stock-takes/1/items/:lineId/count", ({ params }) => {
      patches.push(String(params.lineId));
      return HttpResponse.json({});
    }),
  );
};

const renderPage = async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
          <Routes>
            <Route
              path="/stock-takes/:id"
              element={<StockTakeCountingPage />}
            />
          </Routes>
        </PageHeaderContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("Product 0001", {}, { timeout: 10_000 });
  // The place's products arrive after the rows, and each row then shows them.
  await waitFor(() => expect(queryClient.isFetching()).toBe(0), {
    timeout: 10_000,
  });
  return view;
};

const rowsOnPage = () => screen.queryAllByTestId("stock-take-item-card");
const boxOf = (n: string) =>
  screen.queryByRole("textbox", { name: `Counted quantity of Product ${n}` });

const scrollPageTo = (top: number) => {
  act(() => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: top,
    });
    window.dispatchEvent(new Event("scroll"));
  });
};

beforeEach(() => {
  signInWith(["stock_takes:write"]);
  patches = [];
  drawn.clear();
  vi.mocked(countRows).mockClear();
  vi.mocked(labelsApi.scan).mockReset();
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
    ROW_HEIGHT,
  );
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  // The list starts at the top of the page, so it moves up as the page scrolls.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ top: -window.scrollY }) as DOMRect,
  );
  serve();
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

describe("StockTakeCountingPage with two thousand rows", () => {
  it("orders them without scanning the list, and not again at a keystroke", async () => {
    const scanned: number[] = [];
    const find = Array.prototype.find;
    vi.spyOn(Array.prototype, "find").mockImplementation(function (
      this: unknown[],
      ...args: Parameters<typeof find>
    ) {
      if (this.length >= ROWS) scanned.push(this.length);
      return find.apply(this, args);
    });
    await renderPage();
    expect(scanned).toHaveLength(0);

    vi.mocked(countRows).mockClear();
    await userEvent.type(boxOf("0002")!, "5");

    expect(boxOf("0002")).toHaveValue("5");
    expect(countRows).not.toHaveBeenCalled();
    expect(scanned).toHaveLength(0);
  }, 30_000);

  it("redraws the row typed into and no other", async () => {
    await renderPage();
    const box = boxOf("0002")!;
    act(() => box.focus());
    drawn.clear();

    fireEvent.change(box, { target: { value: "5" } });

    expect([...drawn.keys()]).toEqual(["item-0002"]);
  }, 30_000);

  it("redraws one phone row too", async () => {
    mockPhoneViewport();
    await renderPage();
    const box = boxOf("0001")!;
    drawn.clear();

    fireEvent.change(box, { target: { value: "5" } });

    expect([...drawn.keys()]).toEqual(["item-0001"]);
  }, 30_000);

  it("holds a window of rows, and keeps the one with the focus", async () => {
    await renderPage();
    expect(rowsOnPage().length).toBeLessThan(40);
    expect(boxOf("1500")).toBeNull();

    act(() => boxOf("0002")!.focus());
    fireEvent.change(boxOf("0002")!, { target: { value: "7" } });
    scrollPageTo(1000 * ROW_HEIGHT);

    // Rows from the middle of the list are drawn now, and the top ones are not.
    const numbersOnPage = rowsOnPage().map((row) =>
      Number(row.dataset.itemId?.slice("item-".length)),
    );
    expect(Math.max(...numbersOnPage)).toBeGreaterThan(500);
    expect(boxOf("0001")).toBeNull();
    expect(rowsOnPage().length).toBeLessThan(50);
    // Still there, so that leaving it saves what was typed.
    expect(boxOf("0002")).toHaveValue("7");
    act(() => boxOf("0002")!.blur());
    await waitFor(() => expect(patches).toEqual(["line-0002"]));
  }, 30_000);

  it("draws the row a search picked, far out of view", async () => {
    await renderPage();

    await userEvent.type(
      screen.getByTestId("stock-take-counting-input"),
      "1500",
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /Product 1500/ }),
    );

    expect(boxOf("1500")).not.toBeNull();
    expect(rowsOnPage().length).toBeLessThan(50);
  }, 30_000);

  it("counts a scanned product whose row is out of view, and draws it", async () => {
    vi.mocked(labelsApi.scan).mockResolvedValue({
      status: "product_stock",
      label_code: "5901234123457",
      action: "show_stock_actions",
      stock_summary: {
        total_quantity: 1,
        unit: "pcs",
        items: [
          {
            id: "item-1800",
            expiry_date: null,
            location: "Hall",
            quantity: 1,
          },
        ],
      },
    });
    await renderPage();
    const input = screen.getByTestId("stock-take-counting-input");

    fireEvent.change(input, { target: { value: "5901234123457" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(patches).toEqual(["line-1800"]));
    expect(boxOf("1800")).toHaveValue("1");
    expect(rowsOnPage().length).toBeLessThan(50);
  }, 30_000);

  it("goes on from a phone's open row to the next, far from the top", async () => {
    mockPhoneViewport();
    await renderPage();
    scrollPageTo(1000 * ROW_HEIGHT);
    expect(boxOf("0002")).toBeNull();
    // The open row stays with its box while the page is elsewhere.
    fireEvent.change(boxOf("0001")!, { target: { value: "8" } });

    fireEvent.keyDown(boxOf("0001")!, { key: "Enter" });

    expect(boxOf("0002")).toHaveFocus();
  }, 30_000);
});
