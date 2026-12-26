import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@/test/utils";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import * as modulesCtx from "@/contexts/ModulesContext";
import * as mediaQuery from "@/hooks/useMediaQuery";
import * as documentHooks from "@/modules/warehouse/hooks/useDocuments";
import MoveGoodsPage from "./MoveGoodsPage";
import { onePage } from "@/test/mocks/page";
import { serveLocations } from "@/test/serveLocations";
import { makeStorageSummary } from "@/test/factories/storage";
import { formatDate } from "@/utils/formatters";
import { labelsApi } from "@/lib/api/labels";
import { pauseBeforeScan, scanIntoField } from "@/test/scanner";
import { fireEvent } from "@testing-library/react";
import { toast } from "sonner";

const soonDate = new Date(Date.now() + 30 * 86_400_000)
  .toISOString()
  .slice(0, 10);
const laterDate = new Date(Date.now() + 90 * 86_400_000)
  .toISOString()
  .slice(0, 10);

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  Toaster: () => null,
}));

vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: vi.fn() }));
const rights = vi.hoisted(() => ({ write: true }));
vi.mock("@/hooks/useCanWrite", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useCanWrite")>()),
  useCanWrite: () => rights.write,
}));
vi.mock("@/hooks/useDocumentCurrency", () => ({
  useDocumentCurrency: () => "USD",
}));
vi.mock("@/hooks/useScanCamera", () => ({
  useTorchAvailable: () => false,
  useScanCamera: () => ({
    isCameraActive: false,
    scannerError: null,
    isTorchOn: false,
    toggleTorch: vi.fn(),
    restartCamera: vi.fn(),
  }),
}));

vi.mock("@/modules/settings/hooks/useOrganization", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/modules/settings/hooks/useOrganization")
  >()),
  useShowModuleData: () => false,
}));

vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({
    // Value tracking on: a move still offers no price.
    data: { value_tracking_enabled: true, tax_handling: "SIMPLE_RATE" },
  }),
}));

vi.mock("@/modules/warehouse/hooks/useDocumentPartnerOptions", () => ({
  useDocumentPartnerOptions: () => ({
    partnerTypes: [],
    selectedPartnerOffered: true,
    fieldProps: { partners: [], onPartnerSearch: vi.fn() },
  }),
}));

const rice = {
  item_id: "rec-1",
  product_template_id: "pt-rice",
  name: "Jasmine Rice",
  available_quantity: "12",
  location_name: "Shelf A",
  uom_id: null,
  uom_symbol: "pcs",
  is_stub: false,
};

vi.mock("@/modules/warehouse/hooks/useProductSearch", () => ({
  useProductSearch: () => ({
    results: [rice],
    elsewhere: [],
    isLoading: false,
    error: null,
    search: vi.fn(),
    selectResult: vi.fn(),
    clearSearch: vi.fn(),
    query: "",
    setQuery: vi.fn(),
  }),
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({
  usePostNewDocument: vi.fn(),
  useUndoDocument: () => ({ mutate: vi.fn(), isPending: false }),
}));

// A native <select> stands in for the searchable picker. Its create door
// follows the real combobox: beside existing rows it shows only when the
// caller asks for it always (a destination picker), or when nothing is listed.
vi.mock("@/components/ui/SearchableCombobox", () => ({
  SearchableCombobox: ({
    options,
    value,
    onChange,
    label,
    error,
    id,
    onCreateNew,
    createLabel,
    alwaysOfferCreate,
  }: {
    options: { id: string; name: string }[];
    value: string;
    onChange: (v: string) => void;
    label?: string;
    error?: string;
    id?: string;
    onCreateNew?: (query: string) => void;
    createLabel?: string;
    alwaysOfferCreate?: boolean;
  }) => (
    <div>
      <select
        id={id}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">—</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {onCreateNew &&
        createLabel &&
        (alwaysOfferCreate || options.length === 0) && (
          <button
            type="button"
            id={id ? `${id}-create` : undefined}
            onClick={() => onCreateNew("")}
          >
            {createLabel}
          </button>
        )}
      {error && <p role="alert">{error}</p>}
    </div>
  ),
}));

const postMutate = vi.fn();

function renderPage() {
  const header = { data: { title: "", actions: null }, setHeader: vi.fn() };
  return render(
    <PageHeaderContext.Provider value={header}>
      <MoveGoodsPage />
    </PageHeaderContext.Provider>,
  );
}

function record(id: string, name: string, quantity: number) {
  return {
    id,
    name,
    quantity,
    uom_id: null,
    location_id: "shelf-a",
    template_id: `pt-${id}`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  serveLocations([
    {
      id: "wh",
      name: "Main Warehouse",
      direct_children_count: 1,
      is_leaf: false,
    },
    { id: "shelf-a", name: "Shelf A", parent_id: "wh" },
  ]);
  vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(false);
  vi.spyOn(modulesCtx, "useModules").mockReturnValue({
    enabledModules: ["warehouse"],
    isModuleEnabled: () => true,
    isLoading: false,
    refreshModules: vi.fn(),
    focusModule: null,
    hiddenModules: [],
  } as unknown as ReturnType<typeof modulesCtx.useModules>);
  vi.mocked(documentHooks.usePostNewDocument).mockReturnValue({
    mutate: postMutate,
    isPending: false,
  } as unknown as ReturnType<typeof documentHooks.usePostNewDocument>);
  server.use(
    http.get("/api/v1/locations/shelf-a/items", () =>
      HttpResponse.json(
        onePage([
          record("rec-1", "Jasmine Rice", 12),
          record("rec-2", "Rolled Oats", 4),
          record("rec-empty", "Cane Sugar", 0),
        ]),
      ),
    ),
  );
});

describe("MoveGoodsPage", () => {
  it("moves everything standing on a shelf, each record whole, in one post", async () => {
    const user = userEvent.setup();
    postMutate.mockImplementation((_payload, options) =>
      options.onSuccess({
        id: "doc-2",
        number: "INT/2026/004",
        type: "INT",
        status: "COMPLETED",
        lines: [],
      }),
    );
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    expect(await screen.findByText("2 lines")).toBeInTheDocument();
    expect(
      await screen.findByText(/^Available from this record: 12/),
    ).toBeInTheDocument();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "To location" }),
      "wh",
    );

    expect(
      screen.queryByRole("button", { name: "Add prices for accounting" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(postMutate).toHaveBeenCalledOnce();
    const payload = postMutate.mock.calls[0][0].data;
    expect(payload).toMatchObject({
      type: "INT",
      source_location_id: "shelf-a",
      target_location_id: "wh",
      lines: [
        { item_id: "rec-1", expected_quantity: 12 },
        { item_id: "rec-2", expected_quantity: 4 },
      ],
    });
    expect(payload.partner_id).toBeUndefined();
    expect(
      payload.lines.every(
        (line: { unit_price?: string }) => line.unit_price === undefined,
      ),
    ).toBe(true);
    expect(
      await screen.findByRole("heading", { name: "Moved 2 lines" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo move" })).toBeVisible();
  });

  it("counts one more for a code a reader takes into a line's quantity", async () => {
    vi.spyOn(labelsApi, "scan").mockResolvedValue({
      status: "product_stock",
      label_code: "5901234123457",
      action: "show_stock_actions",
      stock_summary: {
        total_quantity: 20,
        unit: "pcs",
        template: { id: "pt-rice", name: "Jasmine Rice" },
        items: [
          {
            id: "rec-1",
            location: "Shelf A",
            location_id: "shelf-a",
            expiry_date: null,
            quantity: 20,
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await screen.findByRole("button", { name: "Scan" });
    const quantity = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: /^Quantity/,
    });
    await user.click(quantity);

    scanIntoField("5901234123457", quantity);
    await screen.findByText("Jasmine Rice");
    const counted = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: /^Quantity/,
    });
    expect(counted).toHaveValue(1);

    await user.click(counted);
    pauseBeforeScan(400);
    scanIntoField("5901234123457", counted);

    await waitFor(() => expect(counted).toHaveValue(2));

    // The line's note takes several rows, and the reader's code is not one.
    await user.click(screen.getAllByRole("button", { name: "More fields" })[0]);
    const note = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Notes",
    });
    await user.type(note, "Torn");
    pauseBeforeScan(800);
    scanIntoField("5901234123457", note);

    await waitFor(() => expect(counted).toHaveValue(3));
    expect(note).toHaveValue("Torn");
  });

  it("loads only what is free of reservations and carries each record's batch and date", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/locations/shelf-a/items", () =>
        HttpResponse.json(
          onePage([
            {
              ...record("rec-gouda-50", "Gouda Cheese", 50),
              available_quantity: "32",
              reserved_quantity: "18",
              lot_name: "L-2601",
              effective_expiry_date: soonDate,
            },
            {
              ...record("rec-gouda-5", "Gouda Cheese", 5),
              available_quantity: "5",
              reserved_quantity: "0",
            },
            {
              ...record("rec-held", "Sour Cream 18%", 15),
              available_quantity: "0",
              reserved_quantity: "15",
            },
          ]),
        ),
      ),
    );
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );

    expect(await screen.findByText("2 lines")).toBeInTheDocument();
    expect(screen.queryByText("Sour Cream 18%")).not.toBeInTheDocument();
    const quantities = screen.getAllByRole("spinbutton", {
      name: "Quantity",
    });
    expect(
      quantities.map((field) => (field as HTMLInputElement).value),
    ).toEqual(["32", "5"]);
    expect(screen.getByText(/L-2601/)).toBeInTheDocument();
    expect(
      screen.getAllByText(new RegExp(formatDate(soonDate))).length,
    ).toBeGreaterThan(0);
  });

  it("says the stock is reserved where everything on the shelf is held", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/locations/shelf-a/items", () =>
        HttpResponse.json(
          onePage([
            {
              ...record("rec-gouda", "Gouda Cheese", 18),
              available_quantity: "0",
              reserved_quantity: "18",
            },
          ]),
        ),
      ),
    );
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        "Nothing more can be moved from Shelf A: the stock there is reserved",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says nothing more stands where the free records are listed and the rest is held", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/locations/shelf-a/items", () =>
        HttpResponse.json(
          onePage([
            {
              ...record("rec-rice", "Jasmine Rice", 12),
              available_quantity: "12",
              reserved_quantity: "0",
            },
            {
              ...record("rec-held", "Sour Cream 18%", 4),
              available_quantity: "0",
              reserved_quantity: "4",
            },
          ]),
        ),
      ),
    );
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    const everything = screen.getByRole("button", {
      name: "Everything in Shelf A",
    });
    await user.click(everything);
    expect(await screen.findByText("1 line")).toBeInTheDocument();
    await waitFor(() => expect(everything).toBeEnabled());
    await user.click(everything);

    await waitFor(() =>
      expect(toast.success).toHaveBeenLastCalledWith(
        "Nothing more stands in Shelf A",
      ),
    );
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("asks for no quantity on a phone line while a fraction is being typed", async () => {
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "To location" }),
      "wh",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    const field = await screen.findByRole("spinbutton", {
      name: /Jasmine Rice/,
    });
    // A browser reports the half-typed "2." of a number field as empty.
    await user.click(field);
    fireEvent.change(field, { target: { value: "" } });

    expect(field).not.toHaveAttribute("aria-invalid", "true");
    expect(
      screen.queryByText("Quantity must be greater than 0"),
    ).not.toBeInTheDocument();

    fireEvent.change(field, { target: { value: "2.5" } });
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(postMutate).toHaveBeenCalledOnce();
    expect(postMutate.mock.calls[0][0].data.lines[0]).toMatchObject({
      item_id: "rec-1",
      expected_quantity: 2.5,
    });
  });

  it("refuses to post a phone line whose quantity was cleared", async () => {
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "To location" }),
      "wh",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    const field = await screen.findByRole("spinbutton", {
      name: /Jasmine Rice/,
    });
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(postMutate).not.toHaveBeenCalled();
    // The refusal sends the focus back to the field, which still says why.
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).not.toHaveValue(12);
    expect(
      screen.getByText("Quantity must be greater than 0"),
    ).toBeInTheDocument();
  });

  it("asks for no quantity while a fraction is typed after a refused move", async () => {
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "To location" }),
      "wh",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    const field = await screen.findByRole("spinbutton", {
      name: /Jasmine Rice/,
    });
    await user.clear(field);
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(postMutate).not.toHaveBeenCalled();

    await user.click(field);
    fireEvent.change(field, { target: { value: "12" } });
    // A browser reports the half-typed "12." of a number field as empty.
    fireEvent.change(field, { target: { value: "" } });

    expect(field).not.toHaveAttribute("aria-invalid", "true");
    expect(
      screen.queryByText("Quantity must be greater than 0"),
    ).not.toBeInTheDocument();

    // Left blank, the field says what it needs again.
    await user.tab();
    expect(field).toHaveAttribute("aria-invalid", "true");

    await user.click(field);
    fireEvent.change(field, { target: { value: "2.5" } });
    await user.click(screen.getByRole("button", { name: "Move" }));
    expect(postMutate).toHaveBeenCalledOnce();
    expect(postMutate.mock.calls[0][0].data.lines[0]).toMatchObject({
      expected_quantity: 2.5,
    });
  });

  it("lets a phone trim a loaded line and tells duplicate products apart by batch and date", async () => {
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    server.use(
      http.get("/api/v1/locations/shelf-a/items", () =>
        HttpResponse.json(
          onePage([
            {
              ...record("rec-gouda-50", "Gouda Cheese", 50),
              available_quantity: "32",
              reserved_quantity: "18",
              lot_name: "L-2601",
              effective_expiry_date: soonDate,
            },
            {
              ...record("rec-gouda-5", "Gouda Cheese", 5),
              available_quantity: "5",
              reserved_quantity: "0",
              lot_name: "L-2501",
              effective_expiry_date: laterDate,
            },
          ]),
        ),
      ),
    );
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    await screen.findByText("2 products on the list");
    expect(screen.getByText(/L-2601/)).toBeInTheDocument();
    expect(screen.getByText(/L-2501/)).toBeInTheDocument();
    expect(
      screen.getAllByText(new RegExp(formatDate(laterDate))).length,
    ).toBeGreaterThan(0);

    const fields = screen.getAllByRole("spinbutton", {
      name: /Gouda Cheese/,
    });
    fireEvent.change(fields[0], { target: { value: "12" } });
    await waitFor(() =>
      expect((fields[0] as HTMLInputElement).value).toBe("12"),
    );
  });

  it("starts a picked record at all it holds, as on a phone", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(
      await screen.findByRole("combobox", { name: /Item/ }),
      "rice",
    );
    await user.click(
      await screen.findByRole("option", { name: /Jasmine Rice/ }),
    );

    expect(screen.getByLabelText(/^Quantity/)).toHaveValue(12);
  });

  // A move takes the one record its line names, and the shelf may hold more of
  // the product in other records: the figure is the record's and says so.
  it("words a line's figure as its record's, not as all the shelf holds", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(
      await screen.findByRole("combobox", { name: /Item/ }),
      "rice",
    );
    await user.click(
      await screen.findByRole("option", { name: /Jasmine Rice/ }),
    );

    expect(
      screen.getByText("Available from this record at Shelf A: 12 pcs."),
    ).toBeInTheDocument();
    const quantity = screen.getByLabelText(/^Quantity/);
    await user.clear(quantity);
    await user.type(quantity, "13");
    expect(
      screen.getByText(
        "More than this record at Shelf A has available (12 pcs.)",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/in stock at/i)).not.toBeInTheDocument();
  });

  it("words it the same on a phone, on the card and on the list", async () => {
    vi.mocked(mediaQuery.useMediaQuery).mockReturnValue(true);
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByRole("textbox", { name: /Scan or type a name/ }),
      "rice",
    );
    await user.click(screen.getByRole("button", { name: /Jasmine Rice/ }));

    const card = screen.getByRole("region", { name: "Jasmine Rice" });
    expect(
      within(card).getByText("Available from this record at Shelf A: 12 pcs."),
    ).toBeInTheDocument();
    expect(within(card).queryByText(/^In Shelf A/)).not.toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Increase" }));
    const over = "More than this record at Shelf A has available (12 pcs.)";
    expect(within(card).getByText(over)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Add" }));

    expect(screen.getByText(over)).toBeInTheDocument();
  });

  it("offers everything only for a location nothing else sits in", async () => {
    // The button reads the records standing on the source itself; offered
    // for a warehouse whose shelves hold the stock it answered "Nothing more
    // stands in Main Warehouse" over full shelves.
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "wh",
    );
    expect(
      screen.queryByRole("button", { name: /^Everything in/ }),
    ).not.toBeInTheDocument();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    expect(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    ).toBeInTheDocument();
  });

  it("asks where the goods go before posting", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    await screen.findByText("2 lines");
    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(postMutate).not.toHaveBeenCalled();
    expect(
      screen.getByRole("combobox", { name: "To location" }),
    ).toHaveAttribute("aria-invalid", "true");
    // The screen names no document type, so the shared check's sentence
    // about one would be a riddle.
    expect(
      screen.getByText("Choose the location the goods go to."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/is required for this document type/),
    ).not.toBeInTheDocument();
  });

  it("counts a blank row added to the list, not the one the screen opens with", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      (await screen.findAllByRole("button", { name: "Remove" }))[0],
    );
    expect(screen.queryByText(/^\d+ lines?$/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add line" }));
    expect(screen.getByText("1 line")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(screen.queryByText("No lines added yet")).not.toBeInTheDocument();
    expect(postMutate).not.toHaveBeenCalled();
  });

  it("names the place the goods come from when it is left empty", async () => {
    const user = userEvent.setup();
    // Two warehouses and none remembered: no source is picked for the reader.
    serveLocations([
      { id: "wh", name: "Main Warehouse" },
      { id: "cold", name: "Cold Store" },
    ]);
    renderPage();
    await screen.findAllByRole("option", { name: "Cold Store" });

    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(
      screen.getByText("Choose the location the goods come from."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/is required for this document type/),
    ).not.toBeInTheDocument();
  });

  it("creates the destination shelf in place and keeps the lines already entered", async () => {
    const user = userEvent.setup();
    const rows = [
      makeStorageSummary({
        id: "wh",
        name: "Main Warehouse",
        full_path: "Main Warehouse",
        is_leaf: false,
        direct_children_count: 1,
      }),
      makeStorageSummary({
        id: "shelf-a",
        name: "Shelf A",
        parent_id: "wh",
        full_path: "Main Warehouse › Shelf A",
      }),
    ];
    server.use(
      http.get("/api/v1/organizations/my", () =>
        HttpResponse.json({ id: "org-1", name: "Org", settings: {} }),
      ),
      http.get("/api/v1/locations", () =>
        HttpResponse.json({
          items: rows,
          total: rows.length,
          limit: 30,
          offset: 0,
          has_more: false,
        }),
      ),
      http.post("/api/v1/locations", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        const created = makeStorageSummary({
          id: "shelf-new",
          name: String(body.name),
          parent_id: (body.parent_id as string) ?? null,
          full_path: `Main Warehouse › ${body.name}`,
        });
        rows.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });

    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );
    await user.click(
      screen.getByRole("button", { name: "Everything in Shelf A" }),
    );
    expect(await screen.findByText("2 lines")).toBeInTheDocument();

    // Only the destination is a place goods are put into; the source is not
    // offered a new place to issue goods from.
    expect(document.getElementById("move-source-create")).toBeNull();
    expect(document.getElementById("move-target-create")).not.toBeNull();
    await user.click(document.getElementById("move-target-create")!);
    const sheet = await screen.findByRole("dialog", {
      name: "Add new location",
    });
    await user.type(within(sheet).getByLabelText(/^name$/i), "Shelf New");
    await user.selectOptions(
      await within(sheet).findByRole("combobox", { name: /inside/i }),
      "wh",
    );
    await user.click(within(sheet).getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "To location" })).toHaveValue(
        "shelf-new",
      ),
    );
    expect(screen.getByText("2 lines")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Move" }));

    expect(postMutate).toHaveBeenCalledOnce();
    const payload = postMutate.mock.calls[0][0].data;
    expect(payload.target_location_id).toBe("shelf-new");
    expect(payload.lines).toEqual([
      expect.objectContaining({ item_id: "rec-1", expected_quantity: 12 }),
      expect.objectContaining({ item_id: "rec-2", expected_quantity: 4 }),
    ]);
  });

  it("takes each code a barcode reader sends, whatever has the focus", async () => {
    vi.spyOn(labelsApi, "scan").mockImplementation(
      async (code): ReturnType<typeof labelsApi.scan> =>
        code === "SEED-32HU"
          ? {
              status: "storage_context",
              label_code: code,
              action: "set_storage_context",
              location: { id: "wh", name: "Main Warehouse", icon: "warehouse" },
            }
          : {
              status: "product_stock",
              label_code: code,
              action: "show_stock_actions",
              stock_summary: {
                total_quantity: 12,
                unit: "pcs",
                template: { id: "pt-rice", name: "Jasmine Rice" },
                items: [
                  {
                    id: "rec-1",
                    location: "Shelf A",
                    location_id: "shelf-a",
                    expiry_date: null,
                    quantity: 12,
                  },
                ],
              },
            },
    );
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByRole("option", { name: "Shelf A" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "From location" }),
      "shelf-a",
    );

    const product = await screen.findByRole<HTMLInputElement>("combobox", {
      name: /Item/,
    });
    await user.click(product);
    scanIntoField("4001234567890", product);
    // The blank row's search box gives way to the scanned product.
    await waitFor(() => expect(product).not.toBeInTheDocument());
    expect(screen.getByText("Jasmine Rice")).toBeInTheDocument();
    const quantity = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: /Quantity/,
    });

    // Past the window in which the same code is one double read.
    await user.click(quantity);
    pauseBeforeScan(400);
    scanIntoField("4001234567890", quantity);
    await waitFor(() => expect(quantity).toHaveValue(2));
    expect(quantity).toHaveFocus();

    pauseBeforeScan();
    scanIntoField("SEED-32HU", quantity);
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "To location" })).toHaveValue(
        "wh",
      ),
    );
    expect(quantity).toHaveValue(2);
    expect(screen.getByText("1 line")).toBeInTheDocument();
  });
});

describe("MoveGoodsPage — an account that cannot post", () => {
  afterEach(() => {
    rights.write = true;
    signOut();
  });

  it("is told the account cannot do this, and where it can look", () => {
    rights.write = false;
    signInWith(["warehouse:read"]);
    renderPage();

    expect(screen.getByRole("note")).toHaveTextContent(
      "Your account cannot do this",
    );
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute(
      "href",
      "/warehouse/history",
    );
  });
});
