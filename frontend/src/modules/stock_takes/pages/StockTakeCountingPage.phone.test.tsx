import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import * as scanCamera from "@/hooks/useScanCamera";
import { labelsApi } from "@/lib/api/labels";
import { signInWith } from "@/test/auth";
import { onePage } from "@/test/mocks/page";
import { server } from "@/test/mocks/server";
import { mockPhoneViewport } from "@/test/viewport";
import StockTakeCountingPage from "./StockTakeCountingPage";

vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: vi.fn(),
}));
vi.mock("@/lib/api/labels", () => ({ labelsApi: { scan: vi.fn() } }));

let cameraOnCode: (code: string) => void = () => {};
/** What the server keeps for each line; the counts it was sent, in order. */
let saved: Record<string, number>;
let patches: { lineId: string; body: Record<string, unknown> }[];

const twoDigits = (n: number) => String(n).padStart(2, "0");

const serve = (products: number, stockTake: Record<string, unknown> = {}) => {
  const ids = Array.from({ length: products }, (_, i) => twoDigits(i + 1));
  server.use(
    http.get("/api/v1/stock-takes/1", () =>
      HttpResponse.json({
        id: "1",
        name: "Door count",
        location_id: "loc-1",
        location_name: "Fridge",
        status: "in_progress",
        blind_mode: false,
        items_count: products,
        items: ids.map((id) => ({
          id: `line-${id}`,
          item_id: `item-${id}`,
          item_name: `Product ${id}`,
          system_quantity: 8,
          counted_quantity: saved[`line-${id}`] ?? null,
          is_discrepancy: (saved[`line-${id}`] ?? 8) === 8 ? 0 : 1,
          shelf_location: "Door",
        })),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...stockTake,
      }),
    ),
    http.get("/api/v1/locations/loc-1/items", () =>
      HttpResponse.json(
        onePage([
          ...ids.map((id) => ({
            id: `item-${id}`,
            name: `Product ${id}`,
            quantity: "8",
            location_id: "loc-1",
          })),
          { id: "jam", name: "Jam", quantity: "1", location_id: "loc-1" },
        ]),
      ),
    ),
    http.patch(
      "/api/v1/stock-takes/1/items/:lineId/count",
      async ({ params, request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        const lineId = String(params.lineId);
        patches.push({ lineId, body });
        saved[lineId] = Number(body.counted_quantity);
        return HttpResponse.json({});
      },
    ),
  );
};

/** The page under a header that draws its actions, as the shell does. */
function Screen() {
  const [data, setHeader] = useState<PageHeaderData>({ title: "" });
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      <header>
        {data.subtitleOnPhone && <p>{data.subtitle}</p>}
        {data.actions}
      </header>
      <Routes>
        <Route path="/stock-takes/:id" element={<StockTakeCountingPage />} />
      </Routes>
    </PageHeaderContext.Provider>
  );
}

const renderPage = async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/stock-takes/1"]}>
        <Screen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText("Product 01");
  return view;
};

/** The page goes away as in a reload: no screen is left, the tab stays. */
const reload = (view: { unmount: () => void }) => {
  const kept = Object.entries({ ...sessionStorage });
  view.unmount();
  for (const [key, value] of kept) sessionStorage.setItem(key, value);
};

const boxes = () =>
  screen.queryAllByRole("textbox", { name: /counted quantity/i });
const boxOf = (id: string) =>
  screen.getByRole("textbox", { name: `Counted quantity of Product ${id}` });
const row = (id: string) =>
  screen
    .getAllByTestId("stock-take-item-card")
    .find((el) => el.dataset.itemId === `item-${id}`)!;
const openRow = (id: string) =>
  within(row(id)).getAllByRole("button", { name: /^Product/ })[0];

beforeEach(() => {
  mockPhoneViewport();
  signInWith(["stock_takes:write"]);
  saved = {};
  patches = [];
  vi.mocked(labelsApi.scan).mockReset();
  vi.mocked(scanCamera.useScanCamera).mockImplementation(
    ({ onCodeScanned }) => {
      cameraOnCode = onCodeScanned;
      return {
        scannerError: null,
        isCameraActive: true,
        isCameraRunning: true,
        setIsCameraActive: vi.fn(),
        restartCamera: vi.fn(),
        startCamera: vi.fn(),
        resumeCamera: vi.fn(),
        pauseCamera: vi.fn(),
        toggleTorch: vi.fn(),
        isTorchOn: false,
      };
    },
  );
});

describe("counting on a phone", () => {
  it("counts ten products with nothing but the amount and Save, while no save is answered", async () => {
    serve(10);
    server.use(
      http.patch("/api/v1/stock-takes/1/items/:lineId/count", async () => {
        await new Promise(() => {});
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    await renderPage();

    for (let n = 1; n <= 10; n += 1) {
      const box = boxOf(twoDigits(n));
      await waitFor(() => expect(box).toHaveFocus());
      // Never the expected amount: what the reader did not count stays blank.
      expect(box).toHaveValue("");
      expect(boxes()).toEqual([box]);
      await user.keyboard("8");
      await user.click(
        within(row(twoDigits(n))).getByRole("button", { name: /save/i }),
      );
    }

    expect(boxes()).toEqual([]);
  });

  it("goes on with Enter too, past the rows that are counted", async () => {
    saved = { "line-02": 8 };
    serve(3);
    await renderPage();

    // Typed key by key, the test's pace is a scanner's and the scanner takes it.
    fireEvent.change(boxOf("01"), { target: { value: "8" } });
    fireEvent.keyDown(boxOf("01"), { key: "Enter" });

    expect(boxOf("03")).toHaveFocus();
    await waitFor(() =>
      expect(patches).toMatchObject([
        { lineId: "line-01", body: { counted_quantity: 8 } },
      ]),
    );
  });

  it("shows the counted amount and the difference on a closed row", async () => {
    saved = { "line-01": 5, "line-02": 8 };
    serve(3);
    await renderPage();

    expect(await within(row("01")).findByText("Missing")).toBeInTheDocument();
    expect(row("01")).toHaveTextContent(/5.*expected 8/);
    expect(within(row("02")).queryByText("Missing")).toBeNull();
    expect(boxes()).toEqual([boxOf("03")]);
  });

  it("keeps an amount that was not saved when another row is opened", async () => {
    serve(3);
    server.use(
      http.patch(
        "/api/v1/stock-takes/1/items/:lineId/count",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    await renderPage();

    await user.type(boxOf("01"), "5");
    await user.click(openRow("02"));
    expect(boxes()).toEqual([boxOf("02")]);
    // The row says so itself, and holds the number.
    expect(await within(row("01")).findByRole("alert")).toBeInTheDocument();
    await user.click(openRow("01"));

    expect(boxOf("01")).toHaveValue("5");
  });

  it("brings an unsaved amount and its note back after a reload, with the row open", async () => {
    saved = { "line-02": 8 };
    serve(3);
    const user = userEvent.setup();
    const view = await renderPage();
    await user.click(openRow("03"));
    await user.click(
      screen.getByRole("button", { name: "Add a note: Product 03" }),
    );
    await user.keyboard("dented");
    fireEvent.change(boxOf("03"), { target: { value: "2." } });

    reload(view);
    await renderPage();

    expect(boxes()).toEqual([boxOf("03")]);
    expect(boxOf("03")).toHaveValue("2.");
    expect(within(row("03")).getByText("Not saved")).toBeInTheDocument();
    expect(screen.getByDisplayValue("dented")).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it("does not hold an amount that was saved before the reload against a later one", async () => {
    serve(2);
    const view = await renderPage();
    fireEvent.change(boxOf("01"), { target: { value: "5" } });
    // The save arrived; its answer was lost with the page.
    saved = { "line-01": 5 };

    reload(view);
    await renderPage();

    expect(boxes()).toEqual([boxOf("02")]);
    // Another counter corrects the row; the next answer brings it here.
    saved = { "line-01": 7 };
    fireEvent.change(boxOf("02"), { target: { value: "8" } });
    fireEvent.keyDown(boxOf("02"), { key: "Enter" });

    await waitFor(() => expect(row("01")).toHaveTextContent(/7.*expected 8/));
    expect(within(row("01")).queryByText("Not saved")).toBeNull();
  });

  it("forgets an unsaved amount when the count is left", async () => {
    serve(2);
    const view = await renderPage();
    fireEvent.change(boxOf("01"), { target: { value: "5" } });

    view.unmount();
    await renderPage();

    expect(boxOf("01")).toHaveValue("");
  });

  it("opens the row a scan names, and only that one", async () => {
    serve(3);
    vi.mocked(labelsApi.scan).mockResolvedValue({
      status: "assigned",
      label_code: "AB12CD",
      action: "show_quick_actions",
      item: { id: "item-03", name: "Product 03" },
    } as Awaited<ReturnType<typeof labelsApi.scan>>);
    await renderPage();

    await act(async () => cameraOnCode("AB12CD"));

    await waitFor(() => expect(boxes()).toEqual([boxOf("03")]));
    await waitFor(() => expect(boxOf("03")).toHaveValue("1"));
    expect(patches).toMatchObject([
      { lineId: "line-03", body: { counted_quantity: 1 } },
    ]);
  });

  it("puts the cursor in the row of a product found here and kept elsewhere", async () => {
    serve(1);
    const found = {
      id: "line-jam",
      item_id: "item-jam-here",
      item_name: "Honey",
      system_quantity: 0,
      counted_quantity: null,
      is_discrepancy: 0,
    };
    let listed = false;
    server.use(
      http.get("/api/v1/stock-takes/1", () =>
        HttpResponse.json({
          id: "1",
          name: "Door count",
          location_id: "loc-1",
          status: "in_progress",
          items: [
            {
              id: "line-01",
              item_id: "item-01",
              item_name: "Product 01",
              system_quantity: 8,
              counted_quantity: 8,
              is_discrepancy: 0,
            },
            ...(listed ? [found] : []),
          ],
        }),
      ),
      http.get("/api/v1/items", ({ request }) => {
        const scoped = new URL(request.url).searchParams.has("location_id");
        return HttpResponse.json(
          onePage(
            scoped
              ? []
              : [{ id: "honey-away", name: "Honey", location_id: "cellar" }],
          ),
        );
      }),
      http.post("/api/v1/stock-takes/1/items", () => {
        listed = true;
        return HttpResponse.json(found, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    await renderPage();

    fireEvent.change(screen.getByTestId("stock-take-counting-input"), {
      target: { value: "honey" },
    });
    await user.click(await screen.findByRole("button", { name: /Honey/ }));

    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "Counted quantity of Honey" }),
      ).toHaveFocus(),
    );
  });

  it("shows a scanned row the filter hides", async () => {
    saved = { "line-01": 5 };
    serve(3);
    vi.mocked(labelsApi.scan).mockResolvedValue({
      status: "assigned",
      label_code: "AB12CD",
      action: "show_quick_actions",
      item: { id: "item-03", name: "Product 03" },
    } as Awaited<ReturnType<typeof labelsApi.scan>>);
    await renderPage();
    await userEvent.click(screen.getByRole("button", { name: /Discrep/ }));
    expect(screen.queryByText("Product 03")).not.toBeInTheDocument();

    await act(async () => cameraOnCode("AB12CD"));

    await waitFor(() => expect(boxes()).toEqual([boxOf("03")]));
  });

  it("names a row's place only where it is not the place being counted", async () => {
    const line = (id: string, location: string, place: string) => ({
      id: `line-${id}`,
      item_id: `item-${id}`,
      item_name: `Product ${id}`,
      system_quantity: 8,
      counted_quantity: null,
      is_discrepancy: 0,
      location_id: location,
      shelf_location: place,
    });
    serve(4, {
      closed_locations: [],
      counted_locations: [
        { id: "loc-1", path: "Kitchen › Fridge" },
        { id: "loc-2", path: "Kitchen › Fridge › Drawer" },
      ],
      items: [
        line("01", "loc-1", "Kitchen › Fridge"),
        line("02", "loc-1", "A-1-01"),
        line("03", "loc-2", "Kitchen › Fridge › Drawer"),
        line("04", "loc-2", "Kitchen › Fridge › Drawer"),
      ],
    });
    vi.mocked(labelsApi.scan).mockResolvedValue({
      status: "storage_context",
      label_code: "AB12CD",
      action: "set_storage_context",
      location: { id: "loc-2", name: "Drawer" },
    } as Awaited<ReturnType<typeof labelsApi.scan>>);
    await renderPage();

    expect(row("01")).not.toHaveTextContent("Kitchen");
    expect(row("02")).toHaveTextContent("A-1-01");
    expect(row("03")).toHaveTextContent("Kitchen › Fridge › Drawer");

    await act(async () => cameraOnCode("AB12CD"));

    expect(await screen.findByTestId("stock-take-shelf")).toHaveTextContent(
      "Kitchen › Fridge › Drawer",
    );
    expect(row("03")).not.toHaveTextContent("Kitchen");
  });

  it.each([
    ["Door count", true],
    ["Count: Kitchen › Fridge — 12/26/2026", false],
  ])(
    "a count named %s has its place under the title: %s",
    async (name, shown) => {
      serve(1, {
        name,
        counted_locations: [{ id: "loc-1", path: "Kitchen › Fridge" }],
      });
      await renderPage();

      expect(screen.queryAllByText("Fridge")).toHaveLength(shown ? 1 : 0);
    },
  );

  it("asks for a note only when it is wanted, and sends it with the amount", async () => {
    serve(2);
    const user = userEvent.setup();
    await renderPage();
    expect(screen.queryByPlaceholderText(/note/i)).not.toBeInTheDocument();

    await user.type(boxOf("01"), "8");
    await user.click(
      screen.getByRole("button", { name: "Add a note: Product 01" }),
    );
    expect(screen.getByPlaceholderText(/note/i)).toHaveFocus();
    await user.keyboard("dented");
    await user.click(within(row("01")).getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(patches.at(-1)).toMatchObject({
        lineId: "line-01",
        body: { counted_quantity: 8, notes: "dented" },
      }),
    );
  });

  it("folds the products outside the list into one line", async () => {
    serve(2);
    const { container } = await renderPage();
    const line = await screen.findByText("1 product not on the list is here");
    const fold = container.querySelector("details")!;
    expect(fold.open).toBe(false);

    await userEvent.click(line);

    expect(fold.open).toBe(true);
    expect(
      within(fold).getByRole("button", { name: /Add as surplus/ }),
    ).toBeInTheDocument();
  });

  it("deletes the count from the header's menu, after asking", async () => {
    serve(1);
    const deleted: string[] = [];
    server.use(
      http.delete("/api/v1/stock-takes/:id", ({ params }) => {
        deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(
      await screen.findByRole("button", { name: "Delete stock take" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(deleted).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleted).toEqual(["1"]));
  });

  it("keeps finishing at the bottom, and adding a product and cancelling in the menu", async () => {
    serve(2);
    const user = userEvent.setup();
    await renderPage();

    expect(
      within(await screen.findByTestId("action-bar")).getAllByRole("button"),
    ).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = within(await screen.findByRole("dialog"));
    expect(
      menu.getByRole("button", { name: "Cancel stock take" }),
    ).toBeInTheDocument();
    fireEvent.click(menu.getByRole("button", { name: /Add new/ }));

    expect(
      within(await screen.findByRole("dialog")).getByLabelText(/Name/),
    ).toBeInTheDocument();
  });
});
