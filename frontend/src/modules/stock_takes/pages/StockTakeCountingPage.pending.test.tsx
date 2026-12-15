import { useCallback, useState, type ReactNode } from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  act,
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
import { queryKeys } from "@/hooks/queries/keys";
import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import StockTakeCountingPage from "./StockTakeCountingPage";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));

const line = (overrides: Record<string, unknown> = {}) => ({
  id: "sti-1",
  item_id: "1",
  item_name: "Milk",
  name: "Milk",
  system_quantity: 2,
  counted_quantity: 2,
  location_id: "1",
  shelf_location: "A-1",
  is_discrepancy: 0,
  ...overrides,
});

let lines: ReturnType<typeof line>[] = [];
let patches: Record<string, unknown>[] = [];
let completeBodies: Record<string, unknown>[] = [];
let requireFullCount = false;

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
  await screen.findByRole("textbox", { name: "Counted quantity of Milk" });
  return queryClient;
};

beforeEach(() => {
  signInWith(["stock_takes:write"]);
  lines = [line()];
  patches = [];
  completeBodies = [];
  requireFullCount = false;
  server.use(
    http.get("/api/v1/stock-takes/1", () =>
      HttpResponse.json({
        id: "1",
        name: "Stock Take 1",
        location_id: "1",
        location_name: "Fridge",
        status: "in_progress",
        require_full_count: requireFullCount,
        items_count: lines.length,
        items: lines,
        counted_locations: [{ id: "1", path: "Rack A" }],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    ),
    http.get("/api/v1/locations/1/items", () =>
      HttpResponse.json(
        onePage(
          lines.map((row) => ({
            id: row.item_id,
            name: row.item_name,
            quantity: 2,
          })),
        ),
      ),
    ),
    http.patch(
      "/api/v1/stock-takes/1/items/:lineId/count",
      async ({ params, request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        lines = lines.map((row) =>
          row.id === String(params.lineId)
            ? { ...row, counted_quantity: body.counted_quantity as number }
            : row,
        );
        return HttpResponse.json({
          id: String(params.lineId),
          counted_quantity: String(body.counted_quantity),
        });
      },
    ),
    http.post("/api/v1/stock-takes/1/complete", async ({ request }) => {
      completeBodies.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ stock_take_id: "1" });
    }),
  );
});

const finish = async () => {
  const user = userEvent.setup({ delay: 60 });
  await user.click(screen.getByTestId("stock-take-complete-btn"));
  const dialog = await screen.findByRole("alertdialog", {
    name: "Complete stock take",
  });
  await user.click(within(dialog).getByRole("button", { name: "Complete" }));
};

describe("StockTakeCountingPage — pending work on finish", () => {
  it("warns and finishes when only a note sits on an uncounted row", async () => {
    lines = [line({ counted_quantity: null })];
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    await user.type(
      screen.getByRole("textbox", { name: "Note about Milk" }),
      "Dented box",
    );
    await user.click(screen.getByTestId("stock-take-complete-btn"));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Complete stock take",
    });
    expect(dialog).toHaveTextContent(/has not been saved/);
    await user.click(within(dialog).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(completeBodies).toHaveLength(1));
    expect(patches).toHaveLength(0);
  });

  it("warns and finishes when a counted row holds a malformed box", async () => {
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    const box = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(box);
    await user.type(box, "1.2.3");
    await user.click(screen.getByTestId("stock-take-complete-btn"));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Complete stock take",
    });
    expect(dialog).toHaveTextContent(/has not been saved/);
    await user.click(within(dialog).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(completeBodies).toHaveLength(1));
    expect(patches).toHaveLength(0);
  });

  it("warns and finishes when a counted row's box was emptied", async () => {
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    const box = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(box);
    await user.click(screen.getByTestId("stock-take-complete-btn"));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Complete stock take",
    });
    expect(dialog).toHaveTextContent(/has not been saved/);
    await user.click(within(dialog).getByRole("button", { name: "Complete" }));
    await waitFor(() => expect(completeBodies).toHaveLength(1));
    expect(patches).toHaveLength(0);
  });
});

describe("StockTakeCountingPage — another counter's row", () => {
  it("follows the server's number on an untouched row and does not write it back", async () => {
    const queryClient = await renderPage();

    lines = [line({ counted_quantity: 9 })];
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.stockTakes.detail("1"),
      });
    });
    const box = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await waitFor(() => expect(box).toHaveValue("9"));
    fireEvent.blur(box);
    expect(patches).toHaveLength(0);

    await finish();
    await waitFor(() => expect(completeBodies).toHaveLength(1));
    expect(patches).toHaveLength(0);
  });

  it("sends a corrected number again after the row changed to a value saved before", async () => {
    lines = [line({ counted_quantity: 3, system_quantity: 5 })];
    const user = userEvent.setup({ delay: 60 });
    const queryClient = await renderPage();

    const box = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(box);
    await user.type(box, "5{Enter}");
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ counted_quantity: 5 });

    lines = [line({ counted_quantity: 6, system_quantity: 5 })];
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.stockTakes.detail("1"),
      });
    });
    await waitFor(() => expect(box).toHaveValue("6"));

    await user.clear(box);
    await user.type(box, "5{Enter}");
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toMatchObject({ counted_quantity: 5 });

    await finish();
    await waitFor(() => expect(completeBodies).toHaveLength(1));
  });
});

describe("StockTakeCountingPage — leaving a field while another save is out", () => {
  it("queues the second row's count instead of dropping it", async () => {
    lines = [
      line({ id: "sti-1", item_id: "1", item_name: "Milk", name: "Milk" }),
      line({
        id: "sti-2",
        item_id: "2",
        item_name: "Bread",
        name: "Bread",
        system_quantity: 1,
        counted_quantity: 1,
        shelf_location: "A-2",
      }),
    ];
    let releaseFirst = () => {};
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let patchCount = 0;
    server.use(
      http.patch(
        "/api/v1/stock-takes/1/items/:lineId/count",
        async ({ params, request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          patches.push(body);
          patchCount += 1;
          if (patchCount === 1) await firstHeld;
          return HttpResponse.json({
            id: String(params.lineId),
            counted_quantity: String(body.counted_quantity),
          });
        },
      ),
    );
    const user = userEvent.setup({ delay: 60 });
    await renderPage();

    const milk = screen.getByRole("textbox", {
      name: "Counted quantity of Milk",
    });
    await user.clear(milk);
    await user.type(milk, "5{Enter}");
    await waitFor(() => expect(patches).toHaveLength(1));

    const bread = screen.getByRole("textbox", {
      name: "Counted quantity of Bread",
    });
    await user.clear(bread);
    await user.type(bread, "7");
    await user.tab();

    releaseFirst();
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toMatchObject({ counted_quantity: 7 });
  });
});
