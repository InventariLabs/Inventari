import { createRef, type ComponentProps, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { findPhoneScanner, mockPhoneViewport } from "@/test/viewport";
import type { ReceiptDraftLine } from "@/modules/warehouse/components/documentFormShared";
import { formatDate } from "@/utils/formatters";
import { PhoneLineByLine, type LineEntryHandle } from "./PhoneLineByLine";

// The phone's line names the warehouse record, which may be an opened
// package; its field takes the fraction below one.
vi.mock("@/hooks/useUomPrecision", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUomPrecision: () => ({
    stepString: "1",
    step: 1,
    min: 1,
    isInteger: true,
    decimalPlaces: 0,
  }),
  useUomPrecisionBySymbol: () => ({
    stepString: "1",
    step: 1,
    min: 1,
    isInteger: true,
    decimalPlaces: 0,
  }),
}));

const scan = vi.hoisted(() => vi.fn());
const camera = vi.hoisted(() => ({ onCode: (_code: string) => {} }));
const toastWarning = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: toastWarning,
  }),
}));

vi.mock("@/lib/api/labels", () => ({ labelsApi: { scan } }));
// The camera is a live device: the test hands the screen the code it read.
vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: ({
    onCodeScanned,
  }: {
    onCodeScanned: (code: string) => void;
  }) => {
    camera.onCode = onCodeScanned;
    return {
      scannerError: null,
      isCameraActive: false,
      isTorchOn: false,
      toggleTorch: vi.fn(),
      restartCamera: vi.fn(),
    };
  },
}));

function renderEntry(
  lines: ReceiptDraftLine[] = [],
  onAdd: (line: ReceiptDraftLine) => void = vi.fn(),
  onChangeQuantity: (key: string, quantity: number) => void = vi.fn(),
  merge = false,
  place: Partial<ComponentProps<typeof PhoneLineByLine>> = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // What the screen's pinned bar holds on to.
  const entry = createRef<LineEntryHandle>();
  const entryOn = (
    changed: Partial<ComponentProps<typeof PhoneLineByLine>>,
  ) => (
    <PhoneLineByLine
      entry={entry}
      lines={lines}
      stockLocationId={null}
      merge={merge}
      writeOff={false}
      wholeRecord={false}
      lineErrors={{}}
      onAdd={onAdd}
      onRemove={vi.fn()}
      onChangeQuantity={onChangeQuantity}
      {...changed}
    />
  );
  const view = render(entryOn(place), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>{children}</BrowserRouter>
      </QueryClientProvider>
    ),
  });
  return {
    onAdd,
    entry,
    moveTo: (changed: Partial<ComponentProps<typeof PhoneLineByLine>>) =>
      view.rerender(entryOn(changed)),
  };
}

/** Rice stands on Shelf B and nowhere else. */
function riceOnShelfB() {
  server.use(
    http.get("/api/v1/warehouse/product-search", ({ request }) => {
      const params = new URL(request.url).searchParams;
      const place = params.get("location_id");
      return HttpResponse.json(
        params.get("reserved") || place === "shelf-a"
          ? []
          : [{ item_id: "item-9", name: "Rice", location_name: "Shelf B" }],
      );
    }),
  );
}

const ON_SHELF_A = { stockLocationId: "shelf-a", stockLocationName: "Shelf A" };

/** The field's Enter, as a person or a hardware scanner sends it. */
async function enter(value: string) {
  const user = userEvent.setup();
  const field = screen.getByRole("textbox", { name: "Scan or type a name" });
  await user.type(field, `${value}{Enter}`);
  return { user, field };
}

function noSuchCode() {
  scan.mockRejectedValue({
    isAxiosError: true,
    response: {
      status: 404,
      data: { detail: { code: "SCAN_UNRECOGNIZED" } },
    },
  });
}

describe("PhoneLineByLine", () => {
  it("says a failed item search failed, with a retry that asks again", async () => {
    let failing = true;
    server.use(
      http.get("/api/v1/warehouse/product-search", () =>
        failing
          ? HttpResponse.json({ detail: "Unavailable" }, { status: 503 })
          : HttpResponse.json([{ item_id: "item-1", name: "Lean Quark" }]),
      ),
    );
    renderEntry();

    fireEvent.change(screen.getByLabelText("Scan or type a name"), {
      target: { value: "quark" },
    });

    const alert = await screen.findByRole("alert");
    expect(screen.queryByText("No items found")).not.toBeInTheDocument();

    failing = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("button", { name: /Lean Quark/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("accepts the remainder of an opened package typed on the line", async () => {
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-1",
      action: "show_quick_actions",
      item: { id: "item-1", name: "Lean Quark", uom_id: "uom-pcs" },
    });
    renderEntry();

    act(() => camera.onCode("5901234123457"));
    const field = await screen.findByLabelText(/How many.*Lean Quark/, {
      selector: "input",
    });

    fireEvent.change(field, { target: { value: "0.8" } });

    expect(field).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/at least 1/i)).not.toBeInTheDocument();
  });

  it("asks how many over the camera that fills the phone, and keeps it open", async () => {
    mockPhoneViewport("(max-width: 639px)");
    scan.mockResolvedValue({
      status: "assigned",
      label_code: "STM-1",
      action: "show_quick_actions",
      item: { id: "item-1", name: "Lean Quark", uom_id: "uom-pcs" },
    });
    const { onAdd, entry } = renderEntry();
    act(() => entry.current?.scan());
    const scanner = await findPhoneScanner();

    act(() => camera.onCode("5901234123457"));
    expect(
      await within(scanner).findByLabelText(/How many.*Lean Quark/, {
        selector: "input",
      }),
    ).toBeInTheDocument();
    fireEvent.click(within(scanner).getByRole("button", { name: /^Add/ }));

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(await findPhoneScanner()).toBe(scanner);
  });

  it("shows the list once the camera is closed", async () => {
    mockPhoneViewport("(max-width: 639px)");
    const shown: Element[] = [];
    HTMLElement.prototype.scrollIntoView = function () {
      shown.push(this);
    };
    const { entry } = renderEntry([
      {
        _key: "line-1",
        item_id: "item-1",
        name: "Lean Quark",
        quantity: 1,
        uom_id: "uom-pcs",
        batch_number: "",
        expiry_date: "",
        notes: "",
        unit_price: "",
        tax_rate: "",
      },
    ]);
    act(() => entry.current?.scan());
    const scanner = await findPhoneScanner();
    expect(shown).toHaveLength(0);

    fireEvent.click(
      within(scanner).getByRole("button", { name: "Close camera view" }),
    );

    await waitFor(() => expect(shown).toHaveLength(1));
    expect(shown[0]).toHaveTextContent("Lean Quark");
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("proposes two pieces when one product is read twice during its lookup", async () => {
    const answers: (() => void)[] = [];
    scan.mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve({
              status: "assigned",
              label_code: "STM-EHBH",
              action: "show_quick_actions",
              item: { id: "item-1", name: "Lean Quark", uom_id: null },
            }),
          );
        }),
    );
    renderEntry();

    act(() => {
      camera.onCode("5901234123457");
      camera.onCode("5901234123457");
    });
    await act(async () => answers[0]());
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]());

    expect(
      screen.getByLabelText(/How many.*Lean Quark/, { selector: "input" }),
    ).toHaveDisplayValue("2");
  });

  it("keeps the product on the card and says another one was not added", async () => {
    scan.mockImplementation(async (code: string) => ({
      status: "assigned",
      label_code: code,
      action: "show_quick_actions",
      item: { id: code, name: `Goods ${code}`, uom_id: null },
    }));
    renderEntry();

    await act(async () => {
      camera.onCode("AAA");
      camera.onCode("BBB");
    });

    await waitFor(() => expect(toastWarning).toHaveBeenCalledTimes(1));
    expect(toastWarning.mock.calls[0][0]).toContain("Goods BBB was not added");
    expect(
      screen.getByLabelText(/How many.*Goods AAA/, { selector: "input" }),
    ).toHaveDisplayValue("1");
  });

  it("puts the batch and expiry of the tapped row on the line", async () => {
    const soon = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const late = new Date(Date.now() + 90 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    server.use(
      http.get("/api/v1/warehouse/product-search", () =>
        HttpResponse.json([
          {
            item_id: "item-a7",
            product_template_id: "tpl-choc",
            name: "Dark chocolate",
            available_quantity: "23.000",
            uom_symbol: "pcs",
            batch_number: "L2612/A7",
            expiry_date: soon,
            location_name: "Main warehouse",
          },
          {
            item_id: "item-b2",
            product_template_id: "tpl-choc",
            name: "Dark chocolate",
            available_quantity: "20.000",
            uom_symbol: "pcs",
            batch_number: "L2612/B2",
            expiry_date: late,
            location_name: "Main warehouse",
          },
        ]),
      ),
    );
    const { onAdd } = renderEntry();

    fireEvent.change(screen.getByLabelText("Scan or type a name"), {
      target: { value: "Dark chocolate" },
    });
    const options = await screen.findAllByRole("button", {
      name: /Dark chocolate/,
    });
    fireEvent.click(options[1]);

    expect(await screen.findByText(/L2612\/B2/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        item_id: "item-b2",
        batch_number: "L2612/B2",
        expiry_date: late,
      }),
    );
  });

  it("scrolls a search result and the picked product clear of the pinned bar", async () => {
    const scroll = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    server.use(
      http.get("/api/v1/warehouse/product-search", () =>
        HttpResponse.json([
          {
            product_template_id: "tpl-quark",
            item_id: "item-1",
            name: "Lean Quark",
            available_quantity: "5",
            location_name: "Shelf A",
            uom_id: null,
            uom_symbol: null,
          },
        ]),
      ),
    );
    try {
      renderEntry();
      const search = screen.getByRole("textbox", {
        name: /Scan or type a name/i,
      });
      fireEvent.change(search, { target: { value: "Lean" } });
      const result = await screen.findByRole("button", { name: /Lean Quark/ });
      await waitFor(() =>
        expect(scroll).toHaveBeenCalledWith({ block: "nearest" }),
      );

      scroll.mockClear();
      fireEvent.click(result);
      expect(
        await screen.findByRole("button", { name: /^Add$/ }),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(scroll).toHaveBeenCalledWith({ block: "nearest" }),
      );
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("lets a listed line's quantity be cut down with a stepper", async () => {
    const onChangeQuantity = vi.fn();
    renderEntry(
      [
        {
          _key: "line-1",
          name: "Gouda Cheese",
          quantity: 50,
          uom_id: null,
          batch_number: "",
          expiry_date: "",
          notes: "",
          unit_price: "",
          tax_rate: "",
        },
      ],
      vi.fn(),
      onChangeQuantity,
    );

    const field = screen.getByRole("spinbutton", {
      name: /Gouda Cheese/,
    });
    fireEvent.change(field, { target: { value: "32" } });

    expect(onChangeQuantity).toHaveBeenCalledWith("line-1", 32);
    expect(
      screen.getByRole("button", { name: /Decrease Gouda Cheese/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Increase Gouda Cheese/ }),
    ).toBeInTheDocument();
  });

  it("does not let a one-piece line be cut to zero", async () => {
    server.use(
      http.get("/api/v1/uoms", () =>
        HttpResponse.json(
          onePage([
            {
              id: "uom-pcs",
              symbol: "pcs",
              name: "Piece",
              rounding: "1.000000",
            },
          ]),
        ),
      ),
    );
    const onChangeQuantity = vi.fn();
    renderEntry(
      [
        {
          _key: "line-1",
          name: "Gouda Cheese",
          quantity: 1,
          uom_id: "uom-pcs",
          batch_number: "",
          expiry_date: "",
          notes: "",
          unit_price: "",
          tax_rate: "",
        },
      ],
      vi.fn(),
      onChangeQuantity,
    );

    const decrease = await screen.findByRole("button", {
      name: /Decrease Gouda Cheese/,
    });
    await waitFor(() => expect(decrease).toBeDisabled());
  });

  it("reports an emptied line as zero, not the quantity it held", () => {
    const onChangeQuantity = vi.fn();
    renderEntry(
      [
        {
          _key: "line-1",
          name: "Gouda Cheese",
          quantity: 50,
          uom_id: null,
          batch_number: "",
          expiry_date: "",
          notes: "",
          unit_price: "",
          tax_rate: "",
        },
      ],
      vi.fn(),
      onChangeQuantity,
    );

    fireEvent.change(screen.getByRole("spinbutton", { name: /Gouda Cheese/ }), {
      target: { value: "" },
    });

    expect(onChangeQuantity).toHaveBeenCalledWith("line-1", 0);
  });

  it("says a searched product is reserved rather than not found", async () => {
    server.use(
      http.get("/api/v1/warehouse/product-search", ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("reserved")
            ? [
                {
                  item_id: "item-1",
                  name: "Gouda Cheese",
                  available_quantity: "0",
                  is_stub: false,
                },
              ]
            : [],
        ),
      ),
    );
    renderEntry();

    fireEvent.change(screen.getByLabelText("Scan or type a name"), {
      target: { value: "gouda" },
    });

    expect(
      await screen.findByText("Found, but all of it is reserved"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No items found")).not.toBeInTheDocument();
  });

  it("shows the batch and date on a listed line so duplicate products differ", async () => {
    const expiry = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    renderEntry([
      {
        _key: "line-1",
        name: "Gouda Cheese",
        quantity: 50,
        uom_id: null,
        batch_number: "L-2601",
        expiry_date: expiry,
        notes: "",
        unit_price: "",
        tax_rate: "",
      },
    ]);

    expect(await screen.findByText(/L-2601/)).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`Expiry date: ${formatDate(expiry)}`)),
    ).toBeInTheDocument();
  });

  it("counts all of a picked batch on the shelf for a dispatch", async () => {
    const row = (item_id: string, available_quantity: string) => ({
      item_id,
      product_template_id: "tpl-choc",
      name: "Dark chocolate",
      available_quantity,
      uom_symbol: "kg",
      batch_number: "L2612/A7",
      location_name: "Rack A",
      shelf_quantity: "9.000",
      lot_quantity: "5.000",
    });
    server.use(
      http.get("/api/v1/warehouse/product-search", () =>
        HttpResponse.json([row("item-a", "3.000"), row("item-b", "2.000")]),
      ),
    );
    renderEntry([], vi.fn(), vi.fn(), true);

    fireEvent.change(screen.getByLabelText("Scan or type a name"), {
      target: { value: "Dark chocolate" },
    });
    fireEvent.click(
      (await screen.findAllByRole("button", { name: /Dark chocolate/ }))[0],
    );
    const card = await screen.findByRole("region", { name: "Dark chocolate" });
    for (let pressed = 0; pressed < 3; pressed += 1)
      fireEvent.click(within(card).getByRole("button", { name: "Increase" }));

    expect(card).toHaveTextContent(
      "In stock at Rack A with number L2612/A7: 5 kg",
    );
    expect(card).not.toHaveTextContent(/More than|Rack A.*Rack A/);
  });

  it("names the unit beside a listed line's quantity", async () => {
    server.use(
      http.get("/api/v1/uoms", () =>
        HttpResponse.json(
          onePage([{ id: "uom-g", symbol: "g", name: "Gram" }]),
        ),
      ),
    );
    renderEntry([
      {
        _key: "line-1",
        name: "Flour",
        quantity: 1200,
        uom_id: "uom-g",
        batch_number: "",
        expiry_date: "",
        notes: "",
        unit_price: "",
        tax_rate: "",
      },
    ]);

    expect(await screen.findByText(/^Quantity: 1,?200 g$/)).toBeInTheDocument();
  });

  it("marks a summed search row as naming no chosen batch", async () => {
    server.use(
      http.get("/api/v1/warehouse/product-search", () =>
        HttpResponse.json([
          {
            product_template_id: "tpl-quark",
            item_id: "seed",
            name: "Lean Quark",
            available_quantity: "16",
            merged: true,
            location_name: "Shelf A",
            uom_id: null,
            uom_symbol: null,
          },
        ]),
      ),
    );
    const onAdd = vi.fn();
    renderEntry([], onAdd);
    const search = screen.getByRole("textbox", {
      name: /Scan or type a name/i,
    });
    fireEvent.change(search, { target: { value: "Lean" } });
    fireEvent.click(await screen.findByRole("button", { name: /Lean Quark/ }));

    fireEvent.click(await screen.findByRole("button", { name: /^Add$/ }));

    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        item_id: "seed",
        meta_data: { warehouse: { merged_stock_row: true } },
      }),
    );
  });

  it("says the search covers the chosen place and where else the product stands", async () => {
    riceOnShelfB();
    const onChangeSource = vi.fn();
    renderEntry([], vi.fn(), vi.fn(), false, {
      ...ON_SHELF_A,
      onChangeSource,
    });

    fireEvent.change(screen.getByLabelText("Scan or type a name"), {
      target: { value: "rice" },
    });

    expect(await screen.findByText("No items found")).toBeInTheDocument();
    expect(screen.getByText("Products in Shelf A")).toBeInTheDocument();
    expect(screen.getByText("in Shelf B")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Change source location" }),
    );
    expect(onChangeSource).toHaveBeenCalledOnce();
  });

  it("asks the typed name again when another place is chosen", async () => {
    riceOnShelfB();
    const onChangeSource = vi.fn();
    const { moveTo } = renderEntry([], vi.fn(), vi.fn(), false, {
      ...ON_SHELF_A,
      onChangeSource,
    });
    fireEvent.change(screen.getByLabelText("Scan or type a name"), {
      target: { value: "rice" },
    });
    await screen.findByText("No items found");

    moveTo({
      stockLocationId: "shelf-b",
      stockLocationName: "Shelf B",
      onChangeSource,
    });

    expect(
      await screen.findByRole("button", { name: /Rice/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No items found")).not.toBeInTheDocument();
  });

  it("keeps a typed name that Enter finds no code for, and calls it no code", async () => {
    riceOnShelfB();
    noSuchCode();
    vi.mocked(toast).mockClear();
    renderEntry([], vi.fn(), vi.fn(), false, {
      ...ON_SHELF_A,
      onChangeSource: vi.fn(),
    });

    const { user, field } = await enter("rice");

    await waitFor(() => expect(field).toHaveValue("rice"));
    // It comes back selected, not a moment later: the next code replaces it.
    const { selectionStart, selectionEnd } = field as HTMLInputElement;
    expect([selectionStart, selectionEnd]).toEqual([0, 4]);
    expect(await screen.findByText("in Shelf B")).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
    await user.keyboard("5901234123457");
    expect(field).toHaveValue("5901234123457");
  });

  it("still calls a code the camera reads unknown", async () => {
    noSuchCode();
    vi.mocked(toast).mockClear();
    renderEntry();

    act(() => camera.onCode("999000"));

    await waitFor(() => expect(toast).toHaveBeenCalledWith("Unknown code"));
    expect(screen.getByLabelText("Scan or type a name")).toHaveValue("");
  });
});
