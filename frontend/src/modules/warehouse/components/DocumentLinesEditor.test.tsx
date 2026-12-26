import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { addDays, format } from "date-fns";
import { fireEvent, render, screen } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import userEvent from "@testing-library/user-event";
import { DocumentLinesEditor } from "./DocumentLinesEditor";
import type { LineItemProduct } from "@/modules/shared/components/LineItemsEditor";
import type { ReceiptDraftLine, QuickAddLineDraft } from "./documentFormShared";

const { searchResults, searchError, elsewhereResults, heldAll, priceHint } =
  vi.hoisted(() => ({
    searchError: { current: null as string | null },
    heldAll: { current: false },
    searchResults: { current: [] as unknown[] },
    elsewhereResults: { current: [] as unknown[] },
    priceHint: vi.fn(),
  }));

const torch = vi.hoisted(() => ({ available: true }));
vi.mock("@/hooks/useTorchAvailable", () => ({
  useTorchAvailable: () => torch.available,
}));

// A document line may name the record of an opened package, whose fraction
// below one is stock the document takes.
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

vi.mock("@/modules/warehouse/hooks/useProductSearch", () => ({
  useProductSearch: () => ({
    results: searchResults.current,
    elsewhere: elsewhereResults.current,
    reserved: heldAll.current,
    isLoading: false,
    error: searchError.current,
    search: vi.fn(),
    clearSearch: vi.fn(),
  }),
}));

vi.mock("@/modules/warehouse/api/documents", () => ({
  documentsApi: { priceHint },
}));

vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: ({ value }: { value: string | null }) => (
    <div data-testid="uom-select-stub">{value ?? "no-uom"}</div>
  ),
}));

vi.mock("@/modules/warehouse/components/DocumentQuickAddPanel", () => ({
  DocumentQuickAddPanel: ({
    onSubmit,
    onCancel,
  }: {
    onSubmit: () => void;
    onCancel: () => void;
  }) => (
    <div data-testid="quick-add-panel">
      <button onClick={onSubmit}>Submit Quick Add</button>
      <button onClick={onCancel}>Cancel Quick Add</button>
    </div>
  ),
}));

const defaultCallbacks = {
  onAddEmptyLine: vi.fn(),
  onConsolidate: vi.fn(),
  onQuickAddChange: vi.fn(),
  onQuickAddSubmit: vi.fn(),
  onQuickAddCancel: vi.fn(),
  onScanToggle: vi.fn(),
  onToggleTorch: vi.fn(),
  onManualCode: vi.fn(),
  onRemoveLine: vi.fn(),
  onUpdateLine: vi.fn(),
};

const emptyLine: ReceiptDraftLine = {
  _key: "k1",
  name: "Widget",
  quantity: 5,
  batch_number: "",
  expiry_date: "",
  notes: "",
};

const draftQuickAdd: QuickAddLineDraft = {
  name: "",
  brand: "",
  barcode: "",
  sku: "",
  quantity: 1,
  batch_number: "",
  expiry_date: "",
  notes: "",
};

function renderEditor(
  overrides: Partial<Parameters<typeof DocumentLinesEditor>[0]> = {},
) {
  return render(
    <DocumentLinesEditor
      lines={[emptyLine]}
      quickAddOpen={false}
      quickAddValue={draftQuickAdd}
      scanOpen={false}
      scanLoading={false}
      scannerError={null}
      isCameraActive={false}
      isTorchOn={false}
      documentType="IN"
      {...defaultCallbacks}
      {...overrides}
    />,
  );
}

describe("DocumentLinesEditor", () => {
  it("takes a typed code in the scan panel, so a camera-less desk can scan", async () => {
    const onManualCode = vi.fn();
    renderEditor({ scanOpen: true, onManualCode });

    const input = screen.getByTestId("line-items-manual-code");
    await userEvent.type(input, "5901234123457{Enter}");

    expect(onManualCode).toHaveBeenCalledWith("5901234123457");
  });

  it("keeps the typed code reachable when the camera itself failed", async () => {
    const onManualCode = vi.fn();
    renderEditor({
      scanOpen: true,
      scannerError: "Camera permission denied",
      onManualCode,
    });

    expect(screen.getByTestId("scan-error")).toBeInTheDocument();
    await userEvent.type(
      screen.getByTestId("line-items-manual-code"),
      "STM-0001{Enter}",
    );
    expect(onManualCode).toHaveBeenCalledWith("STM-0001");
  });

  it.each([
    [false, 1],
    [true, 0],
  ])(
    "promises to keep a typed name only where the screen takes one (stock only: %s)",
    async (needsStockRow, promises) => {
      renderEditor({ needsStockRow });

      await userEvent.type(screen.getByRole("combobox"), "x");

      expect(await screen.findByText(/No items found/)).toBeInTheDocument();
      expect(screen.queryAllByTestId("line-item-adhoc-hint")).toHaveLength(
        promises,
      );
    },
  );

  it("shows empty state when no lines", () => {
    renderEditor({ lines: [] });
    expect(screen.getByText(/search for existing items/i)).toBeInTheDocument();
  });

  it("renders line rows when lines exist", () => {
    renderEditor();
    expect(
      screen.getByTestId("document-line-card-layout-0"),
    ).toBeInTheDocument();
    expect(screen.getByDisplayValue("Widget")).toBeInTheDocument();
  });

  it("accepts a fraction below one on a line that may name an opened package", () => {
    renderEditor({
      lines: [{ ...emptyLine, uom_id: "uom-pcs", quantity: 0.8 }],
    });

    const field = screen.getByRole("spinbutton", { name: /quantity/i });

    expect(field).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/at least 1/i)).not.toBeInTheDocument();
  });

  it("writes a price with the places its currency has", () => {
    renderEditor({
      lines: [
        { ...emptyLine, unit_price: "125" },
        { ...emptyLine, _key: "k2", unit_price: "2.7" },
      ],
      showValueFields: true,
      currency: "PLN",
    });

    // "125" and "2,7" side by side read as two different kinds of figure.
    expect(screen.getAllByDisplayValue(/^125[.,]00$/).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByDisplayValue(/^2[.,]70$/).length).toBeGreaterThan(0);
  });

  it("asks a gram line for the price of a kilogram and stores the gram rate", async () => {
    const onUpdateLine = vi.fn();
    renderEditor({
      lines: [{ ...emptyLine, uom_id: "1", unit_price: "0.0789" }],
      showValueFields: true,
      onUpdateLine,
    });

    // The desktop and the phone field both read the stored rate per kilogram.
    expect(await screen.findAllByDisplayValue("78.9")).toHaveLength(2);
    expect(screen.getAllByText("/ kg").length).toBeGreaterThan(0);

    fireEvent.change(screen.getAllByLabelText("Unit price")[0], {
      target: { value: "78.91" },
    });

    expect(onUpdateLine).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ unit_price: "0.07891" }),
    );
  });

  it("takes a gram line's price with the decimal comma the issue screen types", async () => {
    await withLanguage("pl", async () => {
      const onUpdateLine = vi.fn();
      renderEditor({
        lines: [{ ...emptyLine, uom_id: "1", unit_price: "0.125" }],
        showValueFields: true,
        onUpdateLine,
      });

      // The stored 0,125 a gram reads as 125 a kilogram; the comma is the
      // reader's decimal mark, not a thousands separator.
      const price = (await screen.findAllByDisplayValue("125"))[0];
      expect(price).toHaveValue("125");

      fireEvent.change(price, { target: { value: "125,5" } });

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ unit_price: "0.1255" }),
      );
    });
  });

  it("renders multiple line rows", () => {
    const line2: ReceiptDraftLine = {
      ...emptyLine,
      _key: "k2",
      name: "Gadget",
    };
    renderEditor({ lines: [emptyLine, line2] });
    expect(
      screen.getByTestId("document-line-card-layout-0"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("document-line-card-layout-1"),
    ).toBeInTheDocument();
  });

  it("calls onAddEmptyLine when Add Line is clicked", async () => {
    const onAddEmptyLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({ onAddEmptyLine });
    await user.click(screen.getByRole("button", { name: /add line/i }));
    expect(onAddEmptyLine).toHaveBeenCalledOnce();
  });

  it("calls onScanToggle when scan button is clicked", async () => {
    const onScanToggle = vi.fn();
    const user = userEvent.setup();
    renderEditor({ onScanToggle });
    await user.click(screen.getByRole("button", { name: /scan/i }));
    expect(onScanToggle).toHaveBeenCalledOnce();
  });

  it("shows scanner area when scanOpen is true", () => {
    renderEditor({ scanOpen: true, isCameraActive: true });
    expect(screen.getByText(/point camera at barcode/i)).toBeInTheDocument();
  });

  it("shows scanner error when present", () => {
    renderEditor({ scanOpen: true, scannerError: "Camera access denied" });
    expect(screen.getByText("Camera access denied")).toBeInTheDocument();
  });

  it("shows quick add panel when quickAddOpen is true", () => {
    renderEditor({ quickAddOpen: true });
    expect(screen.getByTestId("quick-add-panel")).toBeInTheDocument();
  });

  it("shows consolidate button when duplicates exist and onConsolidate provided", () => {
    const line1: ReceiptDraftLine = { ...emptyLine, _key: "k1", item_id: "i1" };
    const line2: ReceiptDraftLine = { ...emptyLine, _key: "k2", item_id: "i1" };
    renderEditor({ lines: [line1, line2] });
    expect(screen.getByText(/consolidate/i)).toBeInTheDocument();
  });

  it("hides consolidate button when no duplicates", () => {
    renderEditor();
    expect(screen.queryByText(/consolidate/i)).not.toBeInTheDocument();
  });

  it("shows desktop header when lines exist", () => {
    renderEditor();
    expect(
      screen.getByTestId("document-lines-desktop-header"),
    ).toBeInTheDocument();
  });

  it("shows value columns when showValueFields is true", () => {
    renderEditor({ showValueFields: true });
    expect(screen.getAllByText(/unit price/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/net value/i).length).toBeGreaterThan(0);
  });

  it("shows tax column when both showValueFields and showTaxField are true", () => {
    renderEditor({ showValueFields: true, showTaxField: true });
    expect(screen.getAllByText(/vat/i).length).toBeGreaterThan(0);
  });

  it("shows torch toggle when scan open and camera active", () => {
    renderEditor({ scanOpen: true, isCameraActive: true });
    expect(
      screen.getByRole("button", { name: /torch on/i }),
    ).toBeInTheDocument();
  });

  it("shows close scan button when scan is open", () => {
    renderEditor({ scanOpen: true });
    expect(screen.getByText(/close/i)).toBeInTheDocument();
  });

  it("maps row updates back to index-based callbacks", async () => {
    const onUpdateLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({ onUpdateLine });
    const nameInput = screen.getByDisplayValue("Widget");
    await user.clear(nameInput);
    await user.type(nameInput, "Gadget");
    expect(onUpdateLine).toHaveBeenCalled();
    const calls = onUpdateLine.mock.calls as [
      number,
      Partial<ReceiptDraftLine>,
    ][];
    const [index, updates] = calls[calls.length - 1];
    expect(index).toBe(0);
    expect(updates).toHaveProperty("name");
  });

  it("maps row remove back to index-based callback", async () => {
    const onRemoveLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({ onRemoveLine });
    const removeButtons = screen.getAllByRole("button", {
      name: "Remove",
    });
    await user.click(removeButtons[0]);
    expect(onRemoveLine).toHaveBeenCalledWith(0);
  });

  it("shows live Net/VAT/Gross totals when value fields are enabled", () => {
    const priced: ReceiptDraftLine = {
      ...emptyLine,
      quantity: 2,
      unit_price: "10.00",
      tax_rate: "23",
    };
    renderEditor({
      lines: [priced],
      showValueFields: true,
      showTaxField: true,
      currency: "PLN",
    });
    expect(screen.getByText(/net total/i)).toBeInTheDocument();
    expect(screen.getByText(/gross total/i)).toBeInTheDocument();
    // 2 × 10.00 = 20.00 net, 4.60 VAT, 24.60 gross
    expect(screen.getAllByText(/20[.,]00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/24[.,]60/).length).toBeGreaterThan(0);
  });

  it("hides totals when showValueFields is false", () => {
    const priced: ReceiptDraftLine = {
      ...emptyLine,
      quantity: 2,
      unit_price: "10.00",
      tax_rate: "23",
    };
    renderEditor({ lines: [priced], currency: "PLN" });
    expect(screen.queryByText(/net total/i)).not.toBeInTheDocument();
  });

  it("updates totals live when line props change", () => {
    const priced: ReceiptDraftLine = {
      ...emptyLine,
      quantity: 2,
      unit_price: "10.00",
      tax_rate: "0",
    };
    const { rerender } = renderEditor({
      lines: [priced],
      showValueFields: true,
      currency: "PLN",
    });
    expect(screen.getAllByText(/20[.,]00/).length).toBeGreaterThan(0);

    rerender(
      <DocumentLinesEditor
        lines={[{ ...priced, quantity: 5 }]}
        quickAddOpen={false}
        quickAddValue={draftQuickAdd}
        scanOpen={false}
        scanLoading={false}
        scannerError={null}
        isCameraActive={false}
        isTorchOn={false}
        documentType="IN"
        showValueFields={true}
        currency="PLN"
        {...defaultCallbacks}
      />,
    );
    expect(screen.getAllByText(/50[.,]00/).length).toBeGreaterThan(0);
  });
});

/**
 * The suggestion endpoint answers with a price *and* a rate. The client
 * threw both away whenever the price was missing, which is the common case
 * for a product nobody has bought yet — and the rate it dropped was the
 * partner's, the most specific one the system has.
 */
// A dispatch takes a batch across its records, and a line that names none
// takes across all of the product on the shelf; a move takes one record. The
// search states those totals: a summed row names no batch to add them up by.
describe("DocumentLinesEditor — the stock figure under a picked row", () => {
  const row = (
    over: Partial<LineItemProduct> & { available_quantity: number },
  ): LineItemProduct => ({
    product_template_id: "tmpl-1",
    item_id: "a",
    name: "Flour",
    uom_symbol: "kg",
    location_name: "Rack A",
    shelf_quantity: 26,
    ...over,
  });
  const batch = row({
    available_quantity: 3,
    batch_number: "L-1",
    lot_quantity: 5,
  });
  const loose = row({ available_quantity: 4, batchless_quantity: 7 });
  const summed = row({ available_quantity: 16, merged: true });
  // A hold on dated stock leaves the row offering less than its draw takes.
  const trimmed = row({
    available_quantity: 8,
    merged: true,
    undated_quantity: 16,
  });

  it.each([
    ["a batch on a dispatch", "OUT", batch, 4, "with number L-1: 5 kg", false],
    [
      "no batch on a dispatch",
      "OUT",
      summed,
      20,
      "In stock at Rack A: 26 kg",
      false,
    ],
    [
      "a summed row written off",
      "SCRAP",
      summed,
      20,
      "More than this line can take at Rack A (16 kg)",
      true,
    ],
    [
      "a summed row offering less than its undated stock, written off",
      "SCRAP",
      trimmed,
      12,
      "Available to this line at Rack A: 16 kg",
      false,
    ],
    [
      "a batchless record written off",
      "SCRAP",
      loose,
      7,
      "Available to this line at Rack A: 7 kg",
      false,
    ],
    [
      "a record on a move",
      "TRANSFER",
      batch,
      4,
      "More than this record at Rack A has available (3 kg)",
      true,
    ],
  ] as const)(
    "counts what the line can take: %s",
    async (_what, documentType, picked, quantity, words, warns) => {
      searchResults.current = [picked];
      const onUpdateLine = vi.fn();
      const props = {
        documentType,
        needsStockRow: true,
        mergeStockRows: documentType !== "TRANSFER",
      };
      const user = userEvent.setup();
      const line = { ...emptyLine, name: "" };
      const { unmount } = renderEditor({
        ...props,
        lines: [line],
        onUpdateLine,
      });
      await user.type(screen.getAllByPlaceholderText("Item")[0], "Flo");
      await user.click(screen.getAllByRole("option")[0]);
      // Typing writes the name first; the pick is what writes the figure.
      const update = onUpdateLine.mock.calls.find(([, u]) => u.onHand)?.[1];
      unmount();

      renderEditor({ ...props, lines: [{ ...line, ...update, quantity }] });

      expect(screen.getByText(words, { exact: false })).toBeInTheDocument();
      expect(screen.queryByRole("status") !== null).toBe(warns);
    },
  );
});

describe("DocumentLinesEditor — what it keeps from a price suggestion", () => {
  const product = {
    product_template_id: "tmpl-1",
    item_id: null,
    name: "Widget",
    sku: "W-1",
    barcode: null,
    brand: null,
    image_url: null,
    uom_id: "uom-1",
  };

  async function selectTheProduct(
    onUpdateLine: Mock,
    onPriceHintResult?: (key: string, suggested: boolean) => void,
    productOverride: Partial<LineItemProduct> = {},
  ) {
    searchResults.current = [{ ...product, ...productOverride }];
    const user = userEvent.setup();
    renderEditor({
      lines: [{ ...emptyLine, name: "" }],
      showValueFields: true,
      showTaxField: true,
      currency: "PLN",
      onUpdateLine,
      onPriceHintResult,
    });
    await user.type(screen.getAllByPlaceholderText("Item")[0], "Wid");
    await user.click(screen.getAllByRole("option")[0]);
  }

  it("writes the batch and expiry of the tapped stock row onto the line", async () => {
    priceHint.mockResolvedValue({ unit_price: null, tax_rate: null });
    const onUpdateLine = vi.fn();
    const expiry = new Date(Date.now() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);

    await selectTheProduct(onUpdateLine, undefined, {
      item_id: "item-b2",
      available_quantity: 20,
      batch_number: "L2612/B2",
      expiry_date: expiry,
    });

    await vi.waitFor(() => {
      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-b2",
          batch_number: "L2612/B2",
          expiry_date: expiry,
        }),
      );
    });
  });

  describe("a stock row on a dispatch", () => {
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    // The search lists each batch on the shelf as its own row; the later-dated
    // one comes first here, as it did on the screen.
    const rows = () => [
      {
        ...product,
        item_id: "item-b2",
        barcode: "5901234123457",
        available_quantity: 18,
        shelf_quantity: 41,
        batch_number: "L2612/B2",
        expiry_date: inDays(190),
      },
      {
        ...product,
        item_id: "item-a7",
        barcode: "5901234123457",
        available_quantity: 23,
        shelf_quantity: 41,
        batch_number: "L2612/A7",
        expiry_date: inDays(87),
      },
    ];

    async function enterOnTheList(
      keys: string,
      mergeStockRows: boolean,
      listed: LineItemProduct[] = rows(),
    ) {
      priceHint.mockResolvedValue({ unit_price: null, tax_rate: null });
      searchResults.current = listed;
      const onUpdateLine = vi.fn();
      const user = userEvent.setup();
      renderEditor({
        lines: [{ ...emptyLine, name: "" }],
        documentType: mergeStockRows ? "OUT" : "TRANSFER",
        stockLocationId: "loc-a1",
        needsStockRow: true,
        mergeStockRows,
        onUpdateLine,
      });
      await user.type(
        screen.getAllByPlaceholderText("Item")[0],
        `5901234123457${keys}`,
      );
      return onUpdateLine;
    }

    it("leaves the batch to the removal order for a code typed and entered", async () => {
      const onUpdateLine = await enterOnTheList("{Enter}", true);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-b2",
          batch_number: "",
          expiry_date: "",
          meta_data: { warehouse: { scanned_product: true } },
        }),
      );
    });

    it("gives an entered code all the shelf holds as its stock figure", async () => {
      const onUpdateLine = await enterOnTheList("{Enter}", true);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          onHand: expect.objectContaining({ quantity: 41 }),
        }),
      );
    });

    it("gives a picked row its own figure", async () => {
      const onUpdateLine = await enterOnTheList("{ArrowDown}{Enter}", true);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          onHand: expect.objectContaining({ quantity: 23 }),
        }),
      );
    });

    it("takes the batch the arrows went to", async () => {
      const onUpdateLine = await enterOnTheList("{ArrowDown}{Enter}", true);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-a7",
          batch_number: "L2612/A7",
          expiry_date: inDays(87),
          meta_data: undefined,
        }),
      );
    });

    it("keeps a summed first row to its undated stock for a typed code", async () => {
      const [dated] = rows();
      const summed = {
        ...product,
        item_id: "item-undated",
        barcode: "5901234123457",
        available_quantity: 5,
        merged: true,
      };

      const onUpdateLine = await enterOnTheList("{Enter}", true, [
        summed,
        dated,
      ]);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-undated",
          meta_data: { warehouse: { merged_stock_row: true } },
        }),
      );
    });

    // The search matches a fragment of a serial or a label, so the unit whose
    // code was typed in full may stand below one whose code only contains it.
    const units = () => [
      {
        ...product,
        item_id: "item-sn10",
        available_quantity: 1,
        serial_number: "SN-10",
        label_code: "INV0010",
        batch_number: "L2612/B2",
        expiry_date: inDays(190),
      },
      {
        ...product,
        item_id: "item-sn1",
        available_quantity: 1,
        serial_number: "SN-1",
        label_code: "INV001",
        batch_number: "L2612/A7",
        expiry_date: inDays(87),
      },
    ];

    async function enterTyped(typed: string) {
      priceHint.mockResolvedValue({ unit_price: null, tax_rate: null });
      searchResults.current = units();
      const onUpdateLine = vi.fn();
      const user = userEvent.setup();
      renderEditor({
        lines: [{ ...emptyLine, name: typed }],
        documentType: "OUT",
        stockLocationId: "loc-a1",
        needsStockRow: true,
        mergeStockRows: true,
        onUpdateLine,
      });
      await user.click(screen.getAllByPlaceholderText("Item")[0]);
      await user.keyboard("{Enter}");
      return onUpdateLine;
    }

    it.each([
      ["serial number", "sn-1 "],
      ["label code", "INV001"],
    ])("takes the unit whose %s was typed and entered", async (_, typed) => {
      const onUpdateLine = await enterTyped(typed);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-sn1",
          serial_number: "SN-1",
          batch_number: "L2612/A7",
          expiry_date: inDays(87),
          meta_data: undefined,
        }),
      );
    });

    it("leaves the unit to the removal order for part of a serial", async () => {
      const onUpdateLine = await enterTyped("SN-");

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-sn10",
          serial_number: undefined,
          batch_number: "",
          expiry_date: "",
          meta_data: { warehouse: { scanned_product: true } },
        }),
      );
    });

    it("names the batch a move takes, since it moves that record", async () => {
      const onUpdateLine = await enterOnTheList("{Enter}", false);

      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          item_id: "item-b2",
          batch_number: "L2612/B2",
          expiry_date: inDays(190),
          meta_data: undefined,
        }),
      );
    });
  });

  it("keeps the suggested rate even when there is no suggested price", async () => {
    priceHint.mockResolvedValue({ unit_price: null, tax_rate: 23 });
    const onUpdateLine = vi.fn();

    await selectTheProduct(onUpdateLine);

    await vi.waitFor(() => {
      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ tax_rate: "23" }),
      );
    });
  });

  it("still fills the price when the suggestion carries one", async () => {
    priceHint.mockResolvedValue({ unit_price: 5.14, tax_rate: 23 });
    const onUpdateLine = vi.fn();

    await selectTheProduct(onUpdateLine);

    await vi.waitFor(() => {
      expect(onUpdateLine).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ unit_price: "5.14", tax_rate: "23" }),
      );
    });
  });

  it("asks for a delivery's rate of tax and reports no search for a price", async () => {
    // A delivery is offered no purchase price, so the line was never short
    // of one the price books or past purchases could have given.
    priceHint.mockResolvedValue({ unit_price: null, tax_rate: 23 });
    searchResults.current = [product];
    const onUpdateLine = vi.fn();
    const reported = vi.fn();
    const user = userEvent.setup();
    renderEditor({
      lines: [{ ...emptyLine, name: "" }],
      showValueFields: true,
      documentType: "OUT",
      onUpdateLine,
      onPriceHintResult: reported,
    });
    await user.type(screen.getAllByPlaceholderText("Item")[0], "Wid");
    await user.click(screen.getAllByRole("option")[0]);

    await vi.waitFor(() =>
      expect(onUpdateLine).toHaveBeenCalledWith(0, { tax_rate: "23" }),
    );
    expect(priceHint).toHaveBeenCalledWith(
      expect.objectContaining({ template_id: "tmpl-1", document_type: "OUT" }),
    );
    expect(reported).not.toHaveBeenCalled();
  });

  it("asks for the price of the quantity the line already carries", async () => {
    // A volume price the line does not reach is not the line's price.
    priceHint.mockResolvedValue({ unit_price: 3, tax_rate: null });

    await selectTheProduct(vi.fn());

    await vi.waitFor(() =>
      expect(priceHint).toHaveBeenCalledWith(
        expect.objectContaining({ template_id: "tmpl-1", quantity: 5 }),
      ),
    );
  });

  it("keeps a quote in another currency out of the document's price field", async () => {
    // The number would be stored under the document's own currency.
    priceHint.mockResolvedValue({
      unit_price: 4,
      tax_rate: 23,
      currency: "EUR",
    });
    const onUpdateLine = vi.fn();
    const reported = vi.fn();

    await selectTheProduct(onUpdateLine, reported);

    await vi.waitFor(() =>
      expect(onUpdateLine).toHaveBeenCalledWith(0, { tax_rate: "23" }),
    );
    expect(reported).toHaveBeenCalledWith(expect.any(String), false);
  });

  it("fills a quote in the document's own currency", async () => {
    priceHint.mockResolvedValue({
      unit_price: 4,
      tax_rate: null,
      currency: "PLN",
    });
    const onUpdateLine = vi.fn();

    await selectTheProduct(onUpdateLine);

    await vi.waitFor(() =>
      expect(onUpdateLine).toHaveBeenCalledWith(0, { unit_price: "4" }),
    );
  });

  it("reports a kept promise when the suggestion carries a price", async () => {
    // The empty-price warning promises a suggestion; whether that promise
    // can be kept is exactly what the editor learns here and passes up.
    priceHint.mockResolvedValue({ unit_price: 5.14, tax_rate: 23 });
    const reported = vi.fn();
    await selectTheProduct(vi.fn(), reported);
    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(expect.any(String), true),
    );
  });

  it("reports an empty price book when nothing came back", async () => {
    priceHint.mockResolvedValue({ unit_price: null, tax_rate: null });
    const reported = vi.fn();
    await selectTheProduct(vi.fn(), reported);
    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(expect.any(String), false),
    );
  });

  it("reports the ask as answered when the suggestion request fails", async () => {
    // A rejected ask was made all the same — the warning above the form may
    // not keep promising a suggestion for a line that already went looking
    // and got an error back.
    priceHint.mockRejectedValue(new Error("hint lookup failed"));
    const reported = vi.fn();
    await selectTheProduct(vi.fn(), reported);
    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(expect.any(String), false),
    );
  });

  it("counts a hand-named product as asked when no catalogue entry exists", async () => {
    // Without a template there is nothing to hint from: the answer is known
    // before asking, and the line counts as asked.
    priceHint.mockResolvedValue({ unit_price: 5.14, tax_rate: 23 });
    const reported = vi.fn();
    await selectTheProduct(vi.fn(), reported, {
      product_template_id: undefined,
    });
    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(expect.any(String), false),
    );
    expect(priceHint).not.toHaveBeenCalled();
  });

  it("asks for no suggestion where the form shows no price", async () => {
    // A transfer hides its price; a hint written into the hidden field would
    // store a value nobody saw.
    priceHint.mockResolvedValue({ unit_price: 5.14, tax_rate: 23 });
    const onUpdateLine = vi.fn();
    const reported = vi.fn();
    searchResults.current = [product];
    const user = userEvent.setup();
    renderEditor({
      lines: [{ ...emptyLine, name: "" }],
      showValueFields: false,
      onUpdateLine,
      onPriceHintResult: reported,
    });
    await user.type(screen.getAllByPlaceholderText("Item")[0], "Wid");
    await user.click(screen.getAllByRole("option")[0]);

    await vi.waitFor(() =>
      expect(reported).toHaveBeenCalledWith(expect.any(String), false),
    );
    expect(priceHint).not.toHaveBeenCalled();
    for (const [, updates] of onUpdateLine.mock.calls) {
      expect(updates).not.toHaveProperty("unit_price");
      expect(updates).not.toHaveProperty("tax_rate");
    }
  });

  it("writes nothing when the suggestion is empty", async () => {
    priceHint.mockResolvedValue({ unit_price: null, tax_rate: null });
    const onUpdateLine = vi.fn();

    await selectTheProduct(onUpdateLine);

    await vi.waitFor(() => {
      expect(onUpdateLine).toHaveBeenCalled();
    });
    for (const [, updates] of onUpdateLine.mock.calls) {
      expect(updates).not.toHaveProperty("unit_price");
      expect(updates).not.toHaveProperty("tax_rate");
    }
  });
});

describe("DocumentLinesEditor — the labels travel with the suggestions", () => {
  it("prints the best-before and the shelf with their labels, end to end", async () => {
    // The editor owns the labels; the row hands them to the dropdown. A
    // test that handed labels straight to the dropdown could not see the
    // editor drop them on the floor — a bare date reads like part of the
    // name, and an unlabelled shelf reads like a typo.
    const user = userEvent.setup();
    searchResults.current = [
      {
        product_template_id: "pt-1",
        item_id: "item-1",
        name: "Yogurt",
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
        uom_id: null,
        available_quantity: 4,
        expiry_date: "2026-12-01",
        location_name: "Regal — Shelf A",
      },
    ];
    renderEditor({ lines: [emptyLine] });

    await user.click(screen.getAllByRole("combobox")[0]);

    expect(screen.getByText(/expiry date: 2026-12-01/i)).toBeInTheDocument();
    expect(screen.getByText(/location: regal — shelf a/i)).toBeInTheDocument();
    expect(screen.getByText(/in stock: 4/i)).toBeInTheDocument();
  });
});

describe("DocumentLinesEditor — a search limited to the source location", () => {
  const sourceProps = {
    stockLocationId: "dry-goods",
    stockLocationName: "Dry Goods",
  };

  afterEach(() => {
    searchResults.current = [];
    elsewhereResults.current = [];
    heldAll.current = false;
  });

  it("says a product the search cannot offer is reserved", async () => {
    searchResults.current = [];
    heldAll.current = true;
    renderEditor({
      ...sourceProps,
      lines: [{ ...emptyLine, name: "gouda" }],
      onChangeSource: vi.fn(),
    });
    await userEvent.click(screen.getByRole("combobox", { name: /item/i }));

    expect(
      screen.getByText("Found, but all of it is reserved"),
    ).toBeInTheDocument();
  });

  it("says the reservation is the source's beside free stock in another place", async () => {
    heldAll.current = true;
    elsewhereResults.current = [
      { name: "Gouda Cheese", location_name: "Fridge B" },
    ];
    renderEditor({
      ...sourceProps,
      lines: [{ ...emptyLine, name: "gouda" }],
      onChangeSource: vi.fn(),
    });
    await userEvent.click(screen.getByRole("combobox", { name: /item/i }));

    expect(
      screen.getByText("Everything that matches here is reserved"),
    ).toBeInTheDocument();
    expect(screen.getByText("in Fridge B")).toBeInTheDocument();
    expect(
      screen.queryByText("Found, but all of it is reserved"),
    ).not.toBeInTheDocument();
  });

  it("says the list holds the products in the source location", async () => {
    renderEditor({ ...sourceProps, onChangeSource: vi.fn() });
    await userEvent.click(screen.getByRole("combobox", { name: /item/i }));

    expect(screen.getByText("Products in Dry Goods")).toBeInTheDocument();
  });

  it("points to where a product stands that the source does not hold", async () => {
    // A transfer from Dry Goods, searching for a cheese that stands in Fridge
    // B, points to where it stands, not only "No items found".
    elsewhereResults.current = [
      { name: "Gouda Cheese", location_name: "Fridge B" },
    ];
    const onChangeSource = vi.fn();
    renderEditor({ ...sourceProps, onChangeSource });
    await userEvent.click(screen.getByRole("combobox", { name: /item/i }));

    expect(screen.getByText("Gouda Cheese")).toBeInTheDocument();
    expect(screen.getByText("in Fridge B")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Change source location" }),
    );
    expect(onChangeSource).toHaveBeenCalledTimes(1);
  });

  it("says nothing about a location when the document has none", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("combobox", { name: /item/i }));

    expect(screen.queryByText(/Products in/)).not.toBeInTheDocument();
  });
});

describe("DocumentLinesEditor — what a picked stock row tells the server", () => {
  afterEach(() => {
    searchResults.current = [];
  });

  it("drops the scan marker when a row is picked from the list", async () => {
    searchResults.current = [
      {
        product_template_id: "tmpl-1",
        item_id: "item-new",
        name: "Chosen row",
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
        uom_id: null,
      },
    ];
    const onUpdateLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({
      lines: [
        {
          ...emptyLine,
          name: "",
          meta_data: { warehouse: { scanned_product: true } },
        },
      ],
      needsStockRow: true,
      onUpdateLine,
    });

    await user.type(screen.getByRole("combobox", { name: /item/i }), "Cho");
    await user.click(screen.getAllByRole("option")[0]);

    const picked = onUpdateLine.mock.calls.find(
      ([, updates]) => updates.item_id === "item-new",
    );
    expect(picked?.[1].meta_data).toBeUndefined();
  });

  it("keeps the batch and date of the batch row picked from the list", async () => {
    searchResults.current = [
      {
        product_template_id: "tmpl-1",
        item_id: "item-old",
        name: "Yogurt",
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
        uom_id: null,
        batch_number: "V-OLD",
        expiry_date: "2026-12-10",
      },
    ];
    const onUpdateLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({
      lines: [{ ...emptyLine, name: "" }],
      needsStockRow: true,
      onUpdateLine,
    });

    await user.type(screen.getByRole("combobox", { name: /item/i }), "Yog");
    await user.click(screen.getAllByRole("option")[0]);

    const picked = onUpdateLine.mock.calls.find(
      ([, updates]) => updates.item_id === "item-old",
    );
    expect(picked?.[1]).toMatchObject({
      batch_number: "V-OLD",
      expiry_date: "2026-12-10",
    });
  });

  it("keeps a typed batch and date when a catalogue product is picked", async () => {
    searchResults.current = [
      {
        product_template_id: "tmpl-1",
        item_id: null,
        name: "Widget",
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
        uom_id: null,
      },
    ];
    const onUpdateLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({
      lines: [
        {
          ...emptyLine,
          name: "",
          batch_number: "B-TYPED",
          expiry_date: format(addDays(new Date(), 30), "yyyy-MM-dd"),
        },
      ],
      onUpdateLine,
    });

    await user.type(screen.getByRole("combobox", { name: /item/i }), "Wid");
    await user.click(screen.getAllByRole("option")[0]);

    const picked = onUpdateLine.mock.calls.find(
      ([, updates]) => updates.product_template_id === "tmpl-1",
    );
    expect(picked).toBeDefined();
    expect(picked?.[1]).not.toHaveProperty("batch_number");
    expect(picked?.[1]).not.toHaveProperty("expiry_date");
  });

  it("marks a summed row picked from the list as naming no chosen batch", async () => {
    searchResults.current = [
      {
        product_template_id: "tmpl-1",
        item_id: "seed",
        name: "Summed row",
        merged: true,
        sku: null,
        barcode: null,
        brand: null,
        image_url: null,
        uom_id: null,
      },
    ];
    const onUpdateLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({
      lines: [
        {
          ...emptyLine,
          name: "",
          meta_data: { warehouse: { scanned_product: true } },
        },
      ],
      needsStockRow: true,
      onUpdateLine,
    });

    await user.type(screen.getByRole("combobox", { name: /item/i }), "Sum");
    await user.click(screen.getAllByRole("option")[0]);

    const picked = onUpdateLine.mock.calls.find(
      ([, updates]) => updates.item_id === "seed",
    );
    expect(picked?.[1].meta_data).toEqual({
      warehouse: { merged_stock_row: true },
    });
  });

  it("clears both stock-choice markers when the product is cleared", async () => {
    const onUpdateLine = vi.fn();
    const user = userEvent.setup();
    renderEditor({
      lines: [
        {
          ...emptyLine,
          item_id: "item-1",
          product_template_id: "tpl-1",
          meta_data: {
            warehouse: {
              scanned_product: true,
              merged_stock_row: true,
            },
            certs_demo: { number: "C-1" },
          },
        },
      ],
      onUpdateLine,
    });

    await user.click(screen.getByRole("button", { name: "Clear" }));

    const cleared = onUpdateLine.mock.calls.find(
      ([, updates]) => updates.item_id === undefined && "item_id" in updates,
    );
    expect(cleared?.[1].meta_data).toEqual({
      certs_demo: { number: "C-1" },
    });
  });
});

describe("DocumentLinesEditor — a product search that failed", () => {
  afterEach(() => {
    searchError.current = null;
  });

  it("says the search failed instead of that no product was found", async () => {
    searchResults.current = [];
    searchError.current = "Product search failed";
    renderEditor({ onCreateProduct: vi.fn() });
    await userEvent.click(screen.getByRole("combobox", { name: /item/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Product search failed",
    );
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("line-item-create-product"),
    ).not.toBeInTheDocument();
  });
});
