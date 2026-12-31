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
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import StockTakeCountingPage from "./StockTakeCountingPage";
import { server } from "@/test/mocks/server";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";

import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { scanIntoField } from "@/test/scanner";
import { serveLocations } from "@/test/serveLocations";
import { formatDate } from "@/utils/formatters";

// The page asks whether this account may write before it renders the
// form at all; rendering it signed out tests the denial instead.
beforeEach(() => {
  signInWith(["stock_takes:write"]);
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// Create a stable mock for setHeader
const mockSetHeader = vi.fn();

describe("StockTakeCountingPage", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          gcTime: 0,
        },
      },
    });
    mockSetHeader.mockClear();
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          id: "1",
          name: "Stock Take 1",
          location_id: "1",
          location_name: "Fridge",
          status: "in_progress",
          items_count: 2,
          items: [
            {
              id: "sti-1",
              item_id: "1",
              name: "Milk",
              system_quantity: 2,
              counted_quantity: 2,
            },
            {
              id: "sti-2",
              item_id: "2",
              name: "Bread",
              system_quantity: 1,
              counted_quantity: 1,
            },
          ],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      ),
      http.get("/api/v1/locations/1/items", () =>
        HttpResponse.json(
          onePage([
            { id: "1", name: "Milk", quantity: 2 },
            { id: "2", name: "Bread", quantity: 1 },
          ]),
        ),
      ),
      http.post("/api/v1/stock-takes/1/items", () =>
        HttpResponse.json({}, { status: 201 }),
      ),
      http.post("/api/v1/stock-takes/1/complete", () => HttpResponse.json({})),
    );
  });

  it("should display stock take items after loading", async () => {
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Milk")).toBeInTheDocument();
      expect(screen.getByText("Bread")).toBeInTheDocument();
    });
  });

  it("should allow updating counted quantity", async () => {
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Milk")).toBeInTheDocument();
    });

    const milkInput = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });

    await userEvent.clear(milkInput);
    await userEvent.type(milkInput, "3");

    expect(milkInput).toHaveValue("3");
  });

  it("should show complete button", async () => {
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      const calls = mockSetHeader.mock.calls;
      const callWithActions = calls.find(
        (call) => call[0]?.title === "Stock Take 1" && call[0]?.actions != null,
      );
      expect(callWithActions).toBeDefined();
    });
  });

  // A search hit that is NOT on the stock take list joins the count —
  // the search is the only path to add an existing product. The row is
  // added first; the number is the counter's to type.
  it("registers a non-listed search result without a prefilled number", async () => {
    const posts: Record<string, unknown>[] = [];
    let added = false;
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          id: "1",
          name: "Stock Take 1",
          location_id: "1",
          location_name: "Fridge",
          status: "in_progress",
          items_count: added ? 2 : 1,
          items: [
            {
              id: "sti-1",
              item_id: "1",
              name: "Milk",
              system_quantity: 2,
              counted_quantity: null,
            },
            ...(added
              ? [
                  {
                    id: "sti-2",
                    item_id: "2",
                    item_name: "Bread",
                    system_quantity: 1,
                    counted_quantity: null,
                  },
                ]
              : []),
          ],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      ),
      http.get("/api/v1/items", ({ request }) => {
        const url = new URL(request.url);
        const match = url.searchParams.get("search") === "bre";
        return HttpResponse.json({
          items: match ? [{ id: "2", name: "Bread", quantity: 1 }] : [],
          total: match ? 1 : 0,
        });
      }),
      http.get("/api/v1/locations/1/items", () =>
        HttpResponse.json(onePage([{ id: "1", name: "Milk", quantity: 2 }])),
      ),
      http.post("/api/v1/stock-takes/1/items", async ({ request }) => {
        posts.push((await request.json()) as Record<string, unknown>);
        added = true;
        return HttpResponse.json({ id: "sti-2" }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Milk")).toBeInTheDocument();
    });

    await user.type(screen.getByTestId("stock-take-counting-input"), "bre");
    const breadResult = await screen.findByText("Bread");
    await user.click(breadResult);

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ item_id: "2" });
    expect(
      await screen.findByRole("textbox", { name: "Counted quantity of Bread" }),
    ).toHaveValue("");
  });

  // in blind mode the expected quantities disappear from the cards
  // — the screen must say why instead of hiding them silently.
  it("shows a notice when blind mode is active", async () => {
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          id: "1",
          name: "Stock Take 1",
          location_id: "1",
          location_name: "Fridge",
          status: "in_progress",
          blind_mode: true,
          items_count: 2,
          items: [],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      ),
    );

    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Blind mode active — expected quantities are hidden."),
      ).toBeInTheDocument();
    });
  });

  it("names the counter buttons after the product they count", async () => {
    // Sixty-four buttons on a page of thirty-two products, every one of them
    // announcing itself as nothing at all.
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("button", { name: "One more Milk" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "One fewer Bread" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Counted quantity of Milk" }),
    ).toBeInTheDocument();
  });

  it("does not tell a counter their stock take is gone when the request failed", async () => {
    // Somebody halfway down a bay reads "Stock take not found" as work lost,
    // and there is no way to tell from the screen that it is only an outage.
    server.use(
      http.get(
        "/api/v1/stock-takes/1",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );

    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", {
        name: "Could not load the stock take",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The server did not answer the request for this stock take.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to stock takes" }),
    ).toHaveAttribute("href", "/inventory/stock-takes");
    expect(screen.queryByText("Stock take not found")).not.toBeInTheDocument();
  });

  it("keeps a refused count in its box and marks its row", async () => {
    // The progress bar still reads the server's rows, so a refused save does
    // not make the shelf look counted. The number stays in the box and the
    // row says why, so the reader can retry instead of losing what they typed.
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          id: "1",
          name: "Stock Take 1",
          location_id: "1",
          location_name: "Fridge",
          status: "in_progress",
          items_count: 1,
          items: [
            {
              id: "sti-1",
              item_id: "1",
              name: "Milk",
              system_quantity: 2,
              counted_quantity: null,
            },
          ],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      ),
      http.patch(
        "/api/v1/stock-takes/1/items/sti-1/count",
        () => new HttpResponse(null, { status: 403 }),
      ),
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());
    expect(screen.getByText("0 / 1 items")).toBeInTheDocument();

    const quantityInput = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(quantityInput);
    await user.type(quantityInput, "4");
    await user.click(
      screen.getByRole("button", { name: "Save the count for Milk" }),
    );

    await waitFor(() =>
      expect(screen.getByText("0 / 1 items")).toBeInTheDocument(),
    );
    expect(quantityInput).toHaveValue("4");
    expect(await screen.findByText(/Failed to save/)).toBeInTheDocument();
  });
  it("marks a typed count as unsaved instead of counting it", async () => {
    // Typing a number looked exactly like saving one: the row showed
    // "Counted: 20" with the difference worked out, and the bar moved. The
    // number was gone on the way back from the door, and the bar had been
    // saying the shelf was done for the whole hour in between.
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          id: "1",
          name: "Stock Take 1",
          location_id: "1",
          location_name: "Fridge",
          status: "in_progress",
          items_count: 1,
          items: [
            {
              id: "sti-1",
              item_id: "1",
              name: "Milk",
              system_quantity: 2,
              counted_quantity: null,
            },
          ],
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      ),
      http.get("/api/v1/locations/1/items", () =>
        HttpResponse.json(onePage([{ id: "1", name: "Milk", quantity: 2 }])),
      ),
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider
                  value={{ data: {}, setHeader: mockSetHeader }}
                >
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());
    expect(screen.getByText("0 / 1 items")).toBeInTheDocument();
    expect(screen.queryByText("Not saved")).not.toBeInTheDocument();

    const countedField = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(countedField);
    await user.type(countedField, "20");

    expect(screen.getByText("Not saved")).toBeInTheDocument();
    expect(
      screen.getByText("1 line has changes that are not saved"),
    ).toBeInTheDocument();
    // The record says nothing was counted, and says so on the row too.
    expect(screen.getByText("0 / 1 items")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(
      screen.queryByText("1 discrepancy detected"),
    ).not.toBeInTheDocument();
  });
  describe("why a row differs", () => {
    const withRows = (flagged: number) => ({
      id: "1",
      name: "Stock Take 1",
      location_id: "1",
      location_name: "Fridge",
      status: "in_progress",
      items_count: 2,
      items: [
        {
          id: "sti-1",
          item_id: "1",
          name: "Milk",
          system_quantity: 10,
          counted_quantity: 8,
          is_discrepancy: flagged,
        },
        {
          id: "sti-2",
          item_id: "2",
          name: "Bread",
          system_quantity: 1,
          counted_quantity: 1,
          is_discrepancy: 0,
        },
      ],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const renderPage = () =>
      render(
        <MemoryRouter initialEntries={["/stock-takes/1"]}>
          <Routes>
            <Route
              path="/stock-takes/:id"
              element={
                <QueryClientProvider client={queryClient}>
                  <PageHeaderContext.Provider
                    value={{ data: {}, setHeader: mockSetHeader }}
                  >
                    <StockTakeCountingPage />
                  </PageHeaderContext.Provider>
                </QueryClientProvider>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

    it("asks only on the row that differs", async () => {
      server.use(
        http.get("/api/v1/stock-takes/1", () => HttpResponse.json(withRows(1))),
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());

      // One flagged row, one that matches: one question, not two.
      expect(screen.getAllByTestId("discrepancy-reason-code")).toHaveLength(1);
      expect(
        screen.getByRole("option", { name: "Lost or taken" }),
      ).toBeInTheDocument();
    });

    it("says nothing where the count agrees with the records", async () => {
      server.use(
        http.get("/api/v1/stock-takes/1", () => HttpResponse.json(withRows(0))),
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());

      expect(
        screen.queryByTestId("discrepancy-reason-code"),
      ).not.toBeInTheDocument();
    });

    it("holds the save until Other has been explained", async () => {
      const patches: Record<string, unknown>[] = [];
      server.use(
        http.get("/api/v1/stock-takes/1", () => HttpResponse.json(withRows(1))),
        http.patch(
          "/api/v1/stock-takes/1/items/sti-1/count",
          async ({ request }) => {
            patches.push((await request.json()) as Record<string, unknown>);
            return HttpResponse.json({ id: "sti-1" });
          },
        ),
      );
      const user = userEvent.setup();
      renderPage();
      await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());

      await user.selectOptions(
        screen.getByTestId("discrepancy-reason-code"),
        "OTHER",
      );
      await user.click(
        screen.getByRole("button", { name: "Save the count for Milk" }),
      );

      // Refused here rather than by the server: the number stays in its box
      // and the reason field says what is missing.
      expect(patches).toHaveLength(0);
      expect(
        screen.getByText("Say what happened, or pick a named reason"),
      ).toBeInTheDocument();

      await user.type(
        screen.getByTestId("discrepancy-reason-note"),
        "Two crates went to the fair",
      );
      await user.click(
        screen.getByRole("button", { name: "Save the count for Milk" }),
      );

      await waitFor(() => expect(patches).toHaveLength(1));
      expect(patches[0].discrepancy_reason_code).toBe("OTHER");
      expect(patches[0].discrepancy_reason).toBe("Two crates went to the fair");
    });
  });
  describe("finishing right after a save", () => {
    it("finishes a saved count while the refreshed rows are still on their way", async () => {
      const counted = { value: null as number | null };
      let answerReads = () => {};
      const readsHeld = new Promise<void>((resolve) => {
        answerReads = resolve;
      });
      let reads = 0;
      vi.mocked(toast.error).mockClear();
      server.use(
        http.get("/api/v1/stock-takes/1", async () => {
          reads += 1;
          // The first read draws the page; those after the save wait here.
          if (reads > 1) await readsHeld;
          return HttpResponse.json({
            id: "1",
            name: "Stock Take 1",
            location_id: "1",
            location_name: "Fridge",
            status: "in_progress",
            require_full_count: true,
            items_count: 1,
            items: [
              {
                id: "sti-1",
                item_id: "1",
                item_name: "Milk",
                name: "Milk",
                system_quantity: 2,
                counted_quantity: counted.value,
              },
            ],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
        }),
        http.patch("/api/v1/stock-takes/1/items/sti-1/count", () => {
          counted.value = 2;
          return HttpResponse.json({ id: "sti-1" });
        }),
      );
      // The page's buttons reach the screen through setHeader.
      const Header = () => {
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
                  <Header />
                </QueryClientProvider>
              }
            />
          </Routes>
        </MemoryRouter>,
      );
      const user = userEvent.setup();
      const box = await screen.findByRole("textbox", {
        name: "Counted quantity of Milk",
      });
      await user.type(box, "2");
      const complete = screen.getByTestId("stock-take-complete-btn");
      expect(complete).toBeEnabled();

      await user.click(
        screen.getByRole("button", { name: "Save the count for Milk" }),
      );
      await waitFor(() => expect(reads).toBeGreaterThan(1));
      // The save has its answer; finishing waits for it and saves nothing
      // else, rather than being held back by a refresh still in flight.
      expect(complete).toBeEnabled();

      await user.click(complete);
      expect(
        await screen.findByRole("alertdialog", {
          name: "Complete stock take",
        }),
      ).toBeInTheDocument();
      answerReads();
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  describe("finishing saves what is still pending", () => {
    let countedValue: number | null;
    let patches: Record<string, unknown>[];
    let completeBodies: Record<string, unknown>[];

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

    beforeEach(() => {
      countedValue = null;
      patches = [];
      completeBodies = [];
      vi.mocked(toast.error).mockClear();
      server.use(
        http.get("/api/v1/stock-takes/1", () =>
          HttpResponse.json({
            id: "1",
            name: "Stock Take 1",
            location_id: "1",
            location_name: "Fridge",
            status: "in_progress",
            require_full_count: true,
            items_count: 1,
            items: [
              {
                id: "sti-1",
                item_id: "1",
                item_name: "Milk",
                name: "Milk",
                system_quantity: 2,
                counted_quantity: countedValue,
              },
            ],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }),
        ),
        http.get("/api/v1/locations/1/items", () =>
          HttpResponse.json(onePage([{ id: "1", name: "Milk", quantity: 2 }])),
        ),
        http.patch(
          "/api/v1/stock-takes/1/items/sti-1/count",
          async ({ request }) => {
            const body = (await request.json()) as Record<string, unknown>;
            patches.push(body);
            countedValue = Number(body.counted_quantity);
            return HttpResponse.json({
              id: "sti-1",
              counted_quantity: String(body.counted_quantity),
            });
          },
        ),
        http.post("/api/v1/stock-takes/1/complete", async ({ request }) => {
          completeBodies.push(
            (await request.json()) as Record<string, unknown>,
          );
          return HttpResponse.json({ stock_take_id: "1" });
        }),
      );
    });

    const renderWithHeader = async () => {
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
      await screen.findByRole("textbox", {
        name: "Counted quantity of Milk",
      });
    };

    it("saves a count still in its box and finishes the stock take with it", async () => {
      const user = userEvent.setup({ delay: 60 });
      await renderWithHeader();

      await user.type(
        screen.getByRole("textbox", { name: "Note about Milk" }),
        "Dented box",
      );
      await user.type(
        screen.getByRole("textbox", { name: "Counted quantity of Milk" }),
        "7",
      );
      await user.click(screen.getByTestId("stock-take-complete-btn"));

      const dialog = await screen.findByRole("alertdialog", {
        name: "Complete stock take",
      });
      await user.click(
        within(dialog).getByRole("button", { name: "Complete" }),
      );

      await waitFor(() => expect(completeBodies).toHaveLength(1));
      expect(patches).toHaveLength(1);
      expect(patches[0]).toMatchObject({
        counted_quantity: 7,
        notes: "Dented box",
      });
    });

    it("shows a failed save on its row and blocks finishing", async () => {
      server.use(
        http.patch(
          "/api/v1/stock-takes/1/items/sti-1/count",
          () => new HttpResponse(null, { status: 500 }),
        ),
      );
      const user = userEvent.setup({ delay: 60 });
      await renderWithHeader();

      const field = screen.getByRole("textbox", {
        name: "Counted quantity of Milk",
      });
      await user.type(field, "4");
      await user.tab();

      const card = screen.getByTestId("stock-take-item-card");
      await waitFor(() =>
        expect(within(card).getByRole("alert")).toHaveTextContent(
          "Failed to save the count of Milk",
        ),
      );

      expect(screen.getByTestId("stock-take-complete-btn")).toBeDisabled();
      await waitFor(() => expect(toast.error).toHaveBeenCalled());

      expect(
        screen.queryByRole("alertdialog", { name: "Complete stock take" }),
      ).not.toBeInTheDocument();
      expect(completeBodies).toHaveLength(0);
    });
  });

  describe("counting a row again", () => {
    const row = (extra: Record<string, unknown>) => ({
      id: "1",
      name: "Stock Take 1",
      location_id: "1",
      location_name: "Fridge",
      status: "in_progress",
      items_count: 1,
      items: [
        {
          id: "sti-1",
          item_id: "1",
          name: "Milk",
          system_quantity: 10,
          counted_quantity: 4,
          is_discrepancy: 1,
          ...extra,
        },
      ],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const renderPage = () =>
      render(
        <MemoryRouter initialEntries={["/stock-takes/1"]}>
          <Routes>
            <Route
              path="/stock-takes/:id"
              element={
                <QueryClientProvider client={queryClient}>
                  <PageHeaderContext.Provider
                    value={{ data: {}, setHeader: mockSetHeader }}
                  >
                    <StockTakeCountingPage />
                  </PageHeaderContext.Provider>
                </QueryClientProvider>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

    it("sends the row back without closing the count", async () => {
      const asked: string[] = [];
      server.use(
        http.get("/api/v1/stock-takes/1", () => HttpResponse.json(row({}))),
        http.post("/api/v1/stock-takes/1/items/sti-1/recount", ({ params }) => {
          asked.push(String(params.itemId ?? "sti-1"));
          return HttpResponse.json({ id: "sti-1" });
        }),
      );
      const user = userEvent.setup();
      renderPage();
      await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());

      await user.click(
        screen.getByRole("button", { name: "Count Milk again" }),
      );
      await waitFor(() => expect(asked).toHaveLength(1));
    });

    it("marks a row waiting for a second look and stops offering the button", async () => {
      server.use(
        http.get("/api/v1/stock-takes/1", () =>
          HttpResponse.json(row({ recount_requested: true })),
        ),
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());

      expect(screen.getByText("To count again")).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Count Milk again" }),
      ).not.toBeInTheDocument();
    });

    it("shows both numbers once the row has been counted twice", async () => {
      server.use(
        http.get("/api/v1/stock-takes/1", () =>
          HttpResponse.json(
            row({
              counted_quantity: 9,
              counts: [
                {
                  sequence: 1,
                  quantity: 4,
                  counted_at: new Date().toISOString(),
                  counted_by_name: "Anna",
                },
                {
                  sequence: 2,
                  quantity: 9,
                  counted_at: new Date().toISOString(),
                  counted_by_name: "Piotr",
                },
              ],
            }),
          ),
        ),
      );
      renderPage();
      await waitFor(() => expect(screen.getByText("Milk")).toBeInTheDocument());

      // The second number does not replace the first, and each carries the
      // name of whoever gave it.
      expect(
        screen.getByText("Count 1: 4 (Anna) · Count 2: 9 (Piotr)"),
      ).toBeInTheDocument();
    });
  });
});

/**
 * The counting screen's own controls: the filter that narrows the cards, the
 * note on a card, and the short form that adds a product nobody had listed.
 */
describe("StockTakeCountingPage — filter, notes and a product that was not listed", () => {
  const stockTake = {
    id: "1",
    name: "Stock Take 1",
    location_id: "1",
    location_name: "Fridge",
    status: "in_progress",
    items_count: 2,
    items: [
      {
        id: "sti-1",
        item_id: "1",
        name: "Milk",
        system_quantity: 10,
        counted_quantity: 8,
        is_discrepancy: 1,
      },
      {
        id: "sti-2",
        item_id: "2",
        name: "Bread",
        system_quantity: 1,
        counted_quantity: 1,
        is_discrepancy: 0,
      },
    ],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  let queryClient: QueryClient;
  let patches: Record<string, unknown>[];
  let created: Record<string, unknown>[];
  let surpluses: Record<string, unknown>[];

  beforeEach(() => {
    signInWith(["stock_takes:write"]);
    setHeader.mockClear();
    patches = [];
    created = [];
    surpluses = [];
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    server.use(
      http.get("/api/v1/stock-takes/1", () => HttpResponse.json(stockTake)),
      http.get("/api/v1/locations/1/items", () =>
        HttpResponse.json(
          onePage([
            { id: "1", name: "Milk", quantity: 10 },
            { id: "2", name: "Bread", quantity: 1 },
          ]),
        ),
      ),
      http.patch(
        "/api/v1/stock-takes/1/items/:lineId/count",
        async ({ request, params }) => {
          patches.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({ id: params.lineId });
        },
      ),
      http.post("/api/v1/items", async ({ request }) => {
        created.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(
          { id: "new-item", name: "Jam" },
          { status: 201 },
        );
      }),
      http.post("/api/v1/stock-takes/1/items", async ({ request }) => {
        surpluses.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ id: "sti-new" }, { status: 201 });
      }),
    );
  });

  const setHeader = vi.fn();

  const renderPage = async () => {
    render(
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Routes>
          <Route
            path="/stock-takes/:id"
            element={
              <QueryClientProvider client={queryClient}>
                <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
                  <StockTakeCountingPage />
                </PageHeaderContext.Provider>
              </QueryClientProvider>
            }
          />
          <Route
            path="/inventory/stock-takes"
            element={<p>stock take list</p>}
          />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText("Milk");
  };

  it("narrows the cards to the differences and brings the rest back with All", async () => {
    // A filter that could be turned on and not off again would leave the
    // counter looking at two cards while the rest of the shelf waits unseen.
    const user = userEvent.setup();
    await renderPage();
    expect(screen.getByText("Bread")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Discrepancies/ }));
    await waitFor(() => expect(screen.queryByText("Bread")).toBeNull());
    expect(screen.getByText("Milk")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^All/ }));
    expect(await screen.findByText("Bread")).toBeInTheDocument();
  });

  it("says so when a typed code or name matches nothing", async () => {
    // A miss must read as a miss, not as a slow answer: the sentence appears
    // only once the search has answered and found nothing.
    const user = userEvent.setup();
    server.use(http.get("/api/v1/items", () => HttpResponse.json(onePage([]))));
    await renderPage();

    await user.type(screen.getByTestId("stock-take-counting-input"), "zzzzqq");

    expect(
      await screen.findByText(/Nothing matches “zzzzqq”/),
    ).toBeInTheDocument();
  });

  it("sends the note typed on a card along with the count", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.type(
      screen.getByRole("textbox", { name: "Note about Bread" }),
      "Dented box",
    );
    const counted = screen.getByRole("textbox", {
      name: "Counted quantity of Bread",
    });
    await user.clear(counted);
    await user.type(counted, "7");
    await user.click(
      screen.getByRole("button", { name: "Save the count for Bread" }),
    );

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({
      counted_quantity: 7,
      notes: "Dented box",
    });
  });

  it("names a typed note as a change, and asks for a count when the box is empty", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.type(
      screen.getByRole("textbox", { name: "Note about Bread" }),
      "Dented box",
    );
    // No number was typed: the words must not say one was.
    expect(screen.getByText("Not saved")).toBeInTheDocument();
    expect(
      screen.getByText("1 line has changes that are not saved"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/count typed/)).not.toBeInTheDocument();

    await user.clear(
      screen.getByRole("textbox", { name: "Counted quantity of Bread" }),
    );
    expect(
      screen.getByText("Not saved — enter a count to save"),
    ).toBeInTheDocument();
  });

  it("saves a typed count with Enter", async () => {
    // A person's pace: keys closer together than a scanner's are a scan.
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    const counted = screen.getByRole("textbox", {
      name: "Counted quantity of Bread",
    });
    await user.clear(counted);
    await user.type(counted, "7{Enter}");

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ counted_quantity: 7 });
  });

  it("saves a typed count and its note when the field is left", async () => {
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    await user.type(
      screen.getByRole("textbox", { name: "Note about Bread" }),
      "Dented box",
    );
    const counted = screen.getByRole("textbox", {
      name: "Counted quantity of Bread",
    });
    await user.clear(counted);
    await user.type(counted, "7");
    await user.tab();

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({
      counted_quantity: 7,
      notes: "Dented box",
    });
  });

  it("takes a scan into a count box as a scan, not as the quantity", async () => {
    const scanned: string[] = [];
    server.use(
      http.get("/api/v1/labels/scan/:code", ({ params }) => {
        scanned.push(String(params.code));
        return HttpResponse.json({}, { status: 404 });
      }),
    );
    await renderPage();

    const counted = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Counted quantity of Bread",
    });
    // At the scanner's own pace: keys sent on the real clock fall apart into
    // typing on a busy machine.
    scanIntoField("5901234123457", counted);

    await waitFor(() => expect(scanned).toEqual(["5901234123457"]));
    expect(counted).toHaveValue("1");
    expect(patches).toHaveLength(0);
  });

  it("keeps the reason picked with the typed number when it is saved", async () => {
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    const counted = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(counted);
    await user.type(counted, "9");
    fireEvent.change(screen.getByTestId("discrepancy-reason-code"), {
      target: { value: "DAMAGE" },
    });
    await user.keyboard("{Enter}");

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({
      counted_quantity: 9,
      discrepancy_reason_code: "DAMAGE",
    });
  });

  it("saves a reason as it is picked on a counted row", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.selectOptions(
      screen.getByTestId("discrepancy-reason-code"),
      "DAMAGE",
    );

    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({
      counted_quantity: 8,
      discrepancy_reason_code: "DAMAGE",
    });
  });

  it("keeps a picked reason back while the number is still being typed", async () => {
    const user = userEvent.setup();
    await renderPage();

    const counted = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    fireEvent.change(counted, { target: { value: "9" } });
    await user.selectOptions(
      screen.getByTestId("discrepancy-reason-code"),
      "DAMAGE",
    );

    expect(patches).toHaveLength(0);
  });

  it("tells a search hit apart by its place and expiry, and offers no plus for a listed row", async () => {
    const user = userEvent.setup();
    serveLocations([{ id: "shelf-b", name: "Shelf B" }]);
    const expiry = new Date(Date.now() + 90 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    server.use(
      http.get("/api/v1/items", () =>
        HttpResponse.json(
          onePage([
            {
              id: "1",
              name: "Milk",
              location_id: "shelf-b",
              effective_expiry_date: expiry,
            },
            { id: "9", name: "Milk powder" },
          ]),
        ),
      ),
    );
    await renderPage();

    await user.type(screen.getByTestId("stock-take-counting-input"), "mil");

    const listed = await screen.findByRole("button", {
      name: new RegExp(`Shelf B.*${formatDate(expiry)}`),
    });
    expect(listed.querySelector("svg.lucide-plus")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /Milk powder/ })
        .querySelector("svg.lucide-plus"),
    ).not.toBeNull();
  });

  it("creates the product in the counted location, then books it as a surplus", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("button", { name: "Add new product" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Jam");
    await user.type(
      screen.getByRole("textbox", { name: "Barcode" }),
      "5901234123457",
    );
    const quantity = screen.getByRole("spinbutton", { name: "Quantity" });
    // An emptied box snaps back to 1, so the number is replaced, not typed.
    fireEvent.change(quantity, { target: { value: "3" } });
    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Category" }),
      "1",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Unit" }),
      "3",
    );
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      name: "Jam",
      barcode: "5901234123457",
      // Held at zero: the count posts the surplus when it closes.
      quantity: 0,
      category_id: "1",
      uom_id: "3",
      location_id: "1",
    });
    await waitFor(() => expect(surpluses).toHaveLength(1));
    expect(surpluses[0]).toMatchObject({
      item_id: "new-item",
      counted_quantity: 3,
    });
    // The form closes once the product exists.
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Barcode" })).toBeNull(),
    );
  });

  it("steps the counted number up and down from the buttons on the card", async () => {
    const user = userEvent.setup();
    await renderPage();
    const counted = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    expect(counted).toHaveValue("8");

    await user.click(screen.getByRole("button", { name: "One more Milk" }));
    expect(counted).toHaveValue("9");

    await user.click(screen.getByRole("button", { name: "One fewer Milk" }));
    await user.click(screen.getByRole("button", { name: "One fewer Milk" }));
    expect(counted).toHaveValue("7");
    // Stepping is typing, not saving: nothing has gone to the server yet.
    expect(patches).toEqual([]);
  });

  it("offers a product found in the place but missing from the count, and puts it on the list", async () => {
    // The snapshot is silent about goods that arrived after it was taken;
    // the bar is the only place that says so.
    const user = userEvent.setup();
    const posts: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          ...stockTake,
          items_count: 1,
          items: [stockTake.items[0]],
        }),
      ),
      http.post("/api/v1/stock-takes/1/items", async ({ request }) => {
        posts.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ id: "sti-2" }, { status: 201 });
      }),
    );
    await renderPage();
    expect(
      await screen.findByText(
        "1 product outside the stock take is in this location",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Counted quantity of Bread" }),
    ).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add as surplus" }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ item_id: "2" });
    expect(
      await screen.findByRole("textbox", { name: "Counted quantity of Bread" }),
    ).toHaveValue("");
  });

  /** "Eggs" (id 9) is found by the search and is not on the count. */
  const pickEggs = async (
    answer: () => Response | Promise<Response>,
    user = userEvent.setup(),
  ) => {
    server.use(
      http.get("/api/v1/items", () =>
        HttpResponse.json(onePage([{ id: "9", name: "Eggs" }])),
      ),
      http.post("/api/v1/stock-takes/1/items", answer),
    );
    await renderPage();
    await user.type(screen.getByTestId("stock-take-counting-input"), "egg");
    await user.click(await screen.findByRole("button", { name: /Eggs/ }));
    return user;
  };
  const refusal = () =>
    HttpResponse.json(
      {
        detail: {
          code: "STOCK_TAKE_ITEM_OUTSIDE_LOCATION",
          message: "This product is kept elsewhere.",
        },
      },
      { status: 409 },
    );
  const eggsRow = () => document.querySelector('[data-item-id="9"]');

  it("leaves no row behind for a picked product the server refuses", async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await pickEggs(async () => {
      await held;
      return refusal();
    });
    // The row is there while the answer is out, for the screen to go to.
    await waitFor(() => expect(eggsRow()).not.toBeNull());

    answer();

    await waitFor(() => expect(eggsRow()).toBeNull());
    expect(toast.error).toHaveBeenCalledWith("This product is kept elsewhere.");
  });

  it("keeps a number typed into the new row before the refusal came", async () => {
    vi.mocked(toast.error).mockClear();
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await pickEggs(async () => {
      await held;
      return refusal();
    });
    await waitFor(() => expect(eggsRow()).not.toBeNull());
    const box = eggsRow()!.querySelector<HTMLInputElement>(
      'input[inputmode="decimal"]',
    )!;
    fireEvent.change(box, { target: { value: "4" } });

    answer();

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(box).toBeInTheDocument();
    expect(box).toHaveValue("4");
  });

  it("cancels the stock take after a confirmation and returns to the list", async () => {
    const user = userEvent.setup();
    const cancelled: Record<string, unknown>[] = [];
    server.use(
      http.patch("/api/v1/stock-takes/1/status", async ({ request }) => {
        cancelled.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ ...stockTake, status: "cancelled" });
      }),
    );
    await renderPage();
    const header = await waitFor(() => {
      const call = setHeader.mock.calls.find(
        ([value]) => value?.actions != null,
      );
      expect(call).toBeDefined();
      return call![0] as { actions: React.ReactNode };
    });
    render(<div>{header.actions}</div>);

    await user.click(screen.getByTestId("stock-take-cancel-btn"));
    await user.click(
      await screen.findByRole("button", { name: "Cancel stock take" }),
    );

    expect(await screen.findByText("stock take list")).toBeInTheDocument();
    expect(cancelled).toEqual([{ status: "cancelled" }]);
  });

  it("keeps the stock take when the cancellation is declined", async () => {
    const user = userEvent.setup();
    const cancelled: unknown[] = [];
    server.use(
      http.patch("/api/v1/stock-takes/1/status", async ({ request }) => {
        cancelled.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    await renderPage();
    const header = await waitFor(() => {
      const call = setHeader.mock.calls.find(
        ([value]) => value?.actions != null,
      );
      expect(call).toBeDefined();
      return call![0] as { actions: React.ReactNode };
    });
    render(<div>{header.actions}</div>);

    await user.click(screen.getByTestId("stock-take-cancel-btn"));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Keep counting" }),
    );

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(cancelled).toEqual([]);
    expect(screen.queryByText("stock take list")).toBeNull();
  });

  it("narrows the cards to one level of the place and shows them all again", async () => {
    // Walking a tall rack one level at a time: the other levels' cards are
    // noise until the walker gets there.
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          ...stockTake,
          items: [
            { ...stockTake.items[0], shelf_location: "A-1-01" },
            { ...stockTake.items[1], shelf_location: "B-2-01" },
          ],
        }),
      ),
    );
    await renderPage();
    const level = await screen.findByRole("combobox", {
      name: "Location level",
    });

    await user.selectOptions(level, "B");
    await waitFor(() => expect(screen.queryByText("Milk")).toBeNull());
    expect(screen.getByText("Bread")).toBeInTheDocument();

    await user.selectOptions(level, "");
    expect(await screen.findByText("Milk")).toBeInTheDocument();
  });
});
