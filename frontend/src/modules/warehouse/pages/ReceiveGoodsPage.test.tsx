/**
 * The one-screen receive: the order fills the sheet, the planner says where
 * each line goes, and one press posts the whole receipt.
 *
 * These tests pin the behaviour the screen was built for, not the layout:
 * choosing a supplier loads its open order, the filled counts travel to
 * `/warehouse/documents/post` with the order's prices and line ids, prices stay out of
 * the way until accounting asks for them, and the keyboard can do the whole
 * job — Enter through the counts and Ctrl+Enter to post.
 */
import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render as renderPlain } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nextProvider } from "react-i18next";
import { toast } from "sonner";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useParams,
} from "react-router-dom";
import { AxiosError, AxiosHeaders } from "axios";
import { fireEvent, render, screen, waitFor, within } from "@/test/utils";
import i18n from "@/i18n/config";
import * as modulesCtx from "@/contexts/ModulesContext";
import { moduleRegistry, slotComponent } from "@/lib/moduleRegistry";
import type { SlotDataMap } from "@/lib/moduleRegistry";
import { ReadableError } from "@/lib/errors";
import { useFormGuardStore } from "@/store/formGuardStore";
import { serveLocations } from "@/test/serveLocations";
import { createProductTemplate } from "@/lib/api/productTemplateOptions";
import { confirmMissing } from "@/test/confirmMissing";
import ReceiveGoodsPage from "./ReceiveGoodsPage";
import { gate, settle } from "@/test/time";
import {
  pauseBeforeScan,
  scanIntoField,
  scanWithHardwareScanner,
} from "@/test/scanner";
import { mockPhoneViewport, mockWideViewport } from "@/test/viewport";

const state = vi.hoisted(() => ({
  postNew: vi.fn(),
  createDraft: vi.fn(),
  confirmDraft: vi.fn(),
  assign: vi.fn(),
  undo: vi.fn(),
  search: vi.fn(),
  // What the server reads off a code: nothing, unless a test says so.
  readGs1: vi.fn(async (_code: string): Promise<unknown> => null),
  importResult: {} as Record<string, unknown>,
  // What the page asked the locations endpoint for.
  locationRequests: [] as URLSearchParams[],
  // Whether the organization tracks the value of what it receives.
  valueShown: false,
  // The profile's VAT handling: "NONE" keeps the rate off the sheet.
  taxHandling: "NONE",
}));

const rights = vi.hoisted(() => ({ write: true, items: true, orders: true }));
const ordersHook = vi.hoisted(() => vi.fn());
const supplierHook = vi.hoisted(() => vi.fn());
const openReceiptsHook = vi.hoisted(() => vi.fn());
const confirmDraftHook = vi.hoisted(() => vi.fn());
const confirmRefusedHook = vi.hoisted(() => vi.fn());

vi.mock("@/modules/warehouse/hooks/useWorkItems", () => ({
  useAssignWorkItem: () => ({ mutate: state.assign }),
}));

vi.mock("@/store/authStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/authStore")>();
  const signedIn = {
    user: { id: "user-me", permissions: ["warehouse:read"] },
  };
  return {
    ...actual,
    useAuthStore: (selector?: (s: typeof signedIn) => unknown) =>
      selector ? selector(signedIn) : signedIn,
  };
});

vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: (moduleName: string) =>
    moduleName === "items"
      ? rights.items
      : moduleName === "purchase_orders"
        ? rights.orders
        : rights.write,
  useCanManage: () => true,
}));

vi.mock("@/hooks/useModulePageHeader", () => ({
  useModulePageHeader: () => ({ setHeader: vi.fn() }),
}));

vi.mock("@/hooks/usePartnerPicker", () => ({
  usePartnerPicker: () => ({
    options: [{ id: "partner-1", name: "Hurtownia Kowalski" }],
    selectedType: "SUPPLIER",
    setSearch: vi.fn(),
    loading: false,
    error: null,
    retry: vi.fn(),
    selectedOffered: true,
  }),
}));

vi.mock("@/hooks/useOpenPurchaseOrders", () => ({
  useOpenPurchaseOrders: ordersHook,
  useOrderSupplier: supplierHook,
  useOrderOpenReceipts: openReceiptsHook,
  useConfirmDraftPurchaseOrder: confirmDraftHook,
  useDraftConfirmRefused: confirmRefusedHook,
}));

// The catalogue a line typed by hand on the order is named from.
vi.mock("@/lib/api/productTemplateOptions", () => ({
  searchProductTemplates: vi.fn(async () => [
    { product_template_id: "tpl-dell", name: "Dell laptop" },
  ]),
  createProductTemplate: vi.fn(),
}));

// The units the receive screen's quick create offers for a new product, and
// the weight pair a gram price is read in.
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useUoms: () => ({
    data: [
      {
        id: "weight",
        name: "Weight",
        uoms: [
          {
            id: "uom-g",
            category_id: "weight",
            name: "Gram",
            symbol: "g",
            factor: "1",
            is_reference: true,
            is_system: true,
            rounding: "0.001",
          },
          {
            id: "uom-kg",
            category_id: "weight",
            name: "Kilogram",
            symbol: "kg",
            factor: "1000",
            is_reference: false,
            is_system: true,
            rounding: "0.001",
          },
        ],
      },
      {
        id: "volume",
        name: "Volume",
        uoms: [
          {
            id: "uom-ml",
            category_id: "volume",
            name: "Millilitre",
            symbol: "ml",
            factor: "1",
            is_reference: true,
            is_system: true,
            rounding: "0.001",
          },
          {
            id: "uom-l",
            category_id: "volume",
            name: "Litre",
            symbol: "l",
            factor: "1000",
            is_reference: false,
            is_system: true,
            rounding: "0.001",
          },
        ],
      },
    ],
    isError: false,
  }),
  useFlatUoms: () => ({
    data: [{ id: "uom-pcs", name: "Pieces", symbol: "pcs" }],
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({
    data: { value_tracking_enabled: false, tax_handling: state.taxHandling },
  }),
}));

vi.mock("@/modules/warehouse/hooks/useShowDocumentValue", () => ({
  useShowDocumentValue: () => state.valueShown,
}));

vi.mock("@/modules/warehouse/hooks/useReceiptPlan", () => ({
  useReceiptPlan: () => ({
    plansByKey: {
      get: () => ({
        planned_location_id: "shelf-1",
        planned_location_name: "Shelf A",
        planned_source: "rule",
        planned_rule_match_key: "product_template",
        planned_rule_match_name: "Jasmine Rice",
        planned_rule_warning: null,
        planned_over_capacity: false,
        planned_capacity_used: null,
        planned_capacity_max: null,
        planned_shelf_fill: null,
      }),
    },
    isFetching: false,
    error: null,
  }),
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/modules/warehouse/hooks/useDocuments")
    >();
  return {
    ...actual,
    usePostNewDocument: () => ({
      mutateAsync: state.postNew,
      isPending: false,
    }),
    useCreateDocument: () => ({
      mutateAsync: state.createDraft,
      isPending: false,
    }),
    useUndoDocument: () => ({
      mutate: state.undo,
      isPending: false,
    }),
  };
});

// The camera is a live device: a test hands the screen the code it read.
const camera = vi.hoisted(() => ({
  onCode: null as ((code: string) => void) | null,
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: ({
    onCodeScanned,
  }: {
    onCodeScanned: (c: string) => void;
  }) => {
    camera.onCode = onCodeScanned;
    return {
      scannerError: null,
      isCameraActive: false,
      setIsCameraActive: vi.fn(),
      restartCamera: vi.fn(),
      toggleTorch: vi.fn(),
      isTorchOn: false,
    };
  },
}));

vi.mock("@/modules/warehouse/api/documents_products", () => ({
  documentsProductsApi: {
    productSearch: state.search,
    readGs1: state.readGs1,
  },
}));

vi.mock("@/components/ui/SearchableCombobox", () => ({
  SearchableCombobox: ({
    id,
    label,
    value,
    options,
    onChange,
    placeholder,
    error,
    createLabel,
    onCreateNew,
    searchPlaceholder,
    emptyMessage,
    singleLineWide,
    "aria-label": ariaLabel,
  }: {
    singleLineWide?: boolean;
    id?: string;
    error?: string;
    label?: string;
    "aria-label"?: string;
    value: string;
    options: Array<{ id: string; name: string }>;
    onChange: (id: string) => void;
    placeholder?: string;
    createLabel?: string;
    onCreateNew?: (query: string) => void;
    searchPlaceholder?: string;
    emptyMessage?: string;
  }) => (
    <label>
      {onCreateNew && (
        <span
          role="button"
          tabIndex={0}
          onClick={(event) => {
            event.preventDefault();
            onCreateNew("Palarnia Nowa");
          }}
        >
          {createLabel}
        </span>
      )}
      {label}
      <select
        id={id}
        aria-label={label ?? ariaLabel}
        aria-invalid={error ? true : undefined}
        data-search-placeholder={searchPlaceholder}
        data-empty-message={emptyMessage}
        data-single-line={singleLineWide ? "true" : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      {/* A real picker reports a choice of the option it already holds; a
          select does not, so the stub offers that press as a button. */}
      <button type="button" onClick={() => onChange(value)}>
        {`Choose ${label ?? "option"} again`}
      </button>
      {error && <span role="alert">{error}</span>}
    </label>
  ),
}));

vi.mock("@/modules/warehouse/components/DocumentImportModal", () => ({
  DocumentImportModal: ({
    onImported,
    holdsUnsavedWork,
    initialSource,
  }: {
    onImported: (result: Record<string, unknown>) => void;
    holdsUnsavedWork?: boolean;
    initialSource?: string;
  }) => (
    <button
      type="button"
      data-holds-work={String(holdsUnsavedWork)}
      data-source={initialSource}
      onClick={() => onImported(state.importResult)}
    >
      import-stub
    </button>
  ),
}));

function order() {
  return {
    id: "po-1",
    number: "PO/2026/002",
    currency: "PLN",
    lines: [
      {
        poId: "po-1",
        poNumber: "PO/2026/002",
        poCurrency: "PLN",
        poLineId: "pol-1",
        productTemplateId: "tpl-rice",
        name: "Jasmine Rice",
        outstanding: "40",
        ordered: "40",
        uomId: "uom-1",
        uomSymbol: "pcs",
        unitPrice: "6.20",
        taxRate: "23",
      },
    ],
  };
}

/** The same order for goods kept in grams, priced per gram by the supplier. */
function gramOrder() {
  const first = order();
  return {
    ...first,
    lines: [
      {
        ...first.lines[0],
        name: "Jasmine Rice",
        outstanding: "400",
        ordered: "400",
        uomId: "uom-g",
        uomSymbol: "g",
        unitPrice: "0.0789",
      },
    ],
  };
}

/** The same order with a line in grams and a line in millilitres. */
function gramAndMlOrder() {
  const first = order();
  return {
    ...first,
    lines: [
      {
        ...first.lines[0],
        name: "Saffron",
        poLineId: "pol-g",
        productTemplateId: "tpl-saffron",
        outstanding: "1000",
        ordered: "1000",
        uomId: "uom-g",
        uomSymbol: "g",
        unitPrice: "0.125",
      },
      {
        ...first.lines[0],
        name: "Rose Water",
        poLineId: "pol-ml",
        productTemplateId: "tpl-rose-water",
        outstanding: "1000",
        ordered: "1000",
        uomId: "uom-ml",
        uomSymbol: "ml",
        unitPrice: "0.01998",
      },
    ],
  };
}

/** The same order with a second line the delivery may leave out. */
function twoLineOrder() {
  const first = order();
  return {
    ...first,
    lines: [
      ...first.lines,
      {
        ...first.lines[0],
        poLineId: "pol-2",
        productTemplateId: "tpl-sugar",
        name: "Cane Sugar",
        outstanding: "10",
        ordered: "10",
        uomId: "uom-sugar",
        unitPrice: "9.40",
      },
    ],
  };
}

function posted() {
  return {
    id: "doc-1",
    number: "PZ/2026/015",
    type: "IN",
    status: "COMPLETED",
    lines: [{ id: "line-1" }],
  };
}

/** The correction an undo writes against the receipt. */
function reversal() {
  return {
    id: "doc-cor-1",
    number: "COR/2026/001",
    type: "COR",
    status: "COMPLETED",
    lines: [],
  };
}

/** One row of a pasted sheet, as the import API answers it. */
function pastedRow(args: {
  id: string;
  quantity: string;
  batch?: string;
  expiry?: string;
  name?: string;
}) {
  return {
    id: args.id,
    name: args.name ?? "Jasmine Rice",
    quantity: args.quantity,
    product_template_id: "tpl-rice",
    item_id: null,
    uom_id: "uom-1",
    batch_number: args.batch ?? null,
    expiry_date: args.expiry ?? null,
    unit_price: null,
    tax_rate: null,
  };
}

function renderPage() {
  return render(<ReceiveGoodsPage />);
}

/** The page reached by a link, with the order's own screen behind it. */
function renderAt(url: string) {
  const queryClient = new QueryClient();
  return renderPlain(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <I18nextProvider i18n={i18n}>
          <Routes>
            <Route path="/warehouse/receive" element={<ReceiveGoodsPage />} />
            <Route path="/purchase-orders/:id" element={<OrderStub />} />
            <Route path="/warehouse/documents/:id" element={<DocumentStub />} />
          </Routes>
        </I18nextProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function OrderStub() {
  const { id } = useParams();
  return <p>Order {id}</p>;
}

/** The receipt's page, with the hash that says which sheet it opens. */
function DocumentStub() {
  const { id } = useParams();
  const { hash } = useLocation();
  return <p>{`Document ${id}${hash}`}</p>;
}

/** A screen narrower than `sm`, as a phone in the hand is. */
function holdAPhone() {
  window.matchMedia = vi.fn();
  mockPhoneViewport("(max-width: 639px)");
}

/** The bar's filled button, which counts the goods it is about to receive. */
const receiveLines = { name: /^Receive \d+ lines?$/ };

/** Opens the full-screen camera and answers with what it reads. */
async function openCamera() {
  camera.onCode = null;
  await userEvent.click(screen.getByRole("button", { name: "Scan" }));
  const screenOver = await screen.findByRole("dialog");
  return {
    dialog: screenOver,
    read: async (code: string) => {
      await act(async () => camera.onCode?.(code));
      await settle();
    },
  };
}

// The year after this one, so that the date read is never a past one.
const expiryYear = new Date().getFullYear() + 1;

describe("ReceiveGoodsPage", () => {
  it("offers only places that may hold stock, never another module's", async () => {
    // A receipt puts goods down: it asks for the stock slice, which leaves
    // a module's own places out whatever the general lists mix.
    renderPage();
    await waitFor(() =>
      expect(state.locationRequests.length).toBeGreaterThan(0),
    );
    for (const asked of state.locationRequests) {
      expect(asked.get("exclude_module_contexts")).toBe("true");
    }
  });

  it("adds a supplier that does not exist yet without leaving the form", async () => {
    const user = userEvent.setup();
    renderPage();

    const supplier = screen.getByLabelText("From");
    expect(supplier).toHaveAttribute(
      "data-search-placeholder",
      "Search suppliers",
    );
    expect(supplier).toHaveAttribute(
      "data-empty-message",
      "No suppliers found",
    );

    await user.click(
      await screen.findByRole("button", { name: "Create new supplier" }),
    );

    expect(
      await screen.findByDisplayValue("Palarnia Nowa"),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New supplier" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add supplier" })).toBeVisible();
  });

  it("keeps the From field one line high beside the other fields of its row", () => {
    // A long supplier name wrapped to two lines made this field taller than
    // the destination and number fields next to it.
    renderPage();
    expect(screen.getByLabelText("From")).toHaveAttribute(
      "data-single-line",
      "true",
    );
  });

  it("never reads the organization's locations whole", async () => {
    // A warehouse of thousands of shelves: the page asks for a couple of rows
    // to know whether there is a place to default to, and nothing more.
    state.locationRequests = serveLocations(
      Array.from({ length: 500 }, (_, i) => ({
        id: `shelf-${i}`,
        name: `Shelf ${i}`,
      })),
    );
    renderPage();
    await waitFor(() =>
      expect(state.locationRequests.length).toBeGreaterThan(0),
    );
    await settle();
    for (const asked of state.locationRequests) {
      expect(Number(asked.get("limit"))).toBeLessThanOrEqual(30);
      expect(asked.get("offset") ?? "0").toBe("0");
    }
  });

  beforeEach(() => {
    rights.write = true;
    rights.items = true;
    rights.orders = true;
    state.valueShown = false;
    state.taxHandling = "NONE";
    confirmDraftHook.mockReturnValue({
      mutateAsync: state.confirmDraft,
      isPending: false,
    });
    confirmRefusedHook.mockReturnValue(false);
    openReceiptsHook.mockReturnValue({
      receipts: [],
      error: null,
      isError: false,
      refetch: vi.fn(),
    });
    supplierHook.mockImplementation((orderId: string | null) => ({
      partnerId: orderId ? "partner-1" : null,
      isLoading: false,
      error: null,
    }));
    state.locationRequests = serveLocations([
      { id: "loc-1", name: "Main Warehouse" },
    ]);
    vi.spyOn(modulesCtx, "useModules").mockReturnValue({
      enabledModules: ["warehouse", "partners"],
      isModuleEnabled: () => true,
      isLoading: false,
      refreshModules: vi.fn(),
      focusModule: null,
      hiddenModules: [],
    });
    // The real hook asks only once a supplier is named; mirror that here, or
    // the sheet would pre-load an order the reader never chose.
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: partnerId ? [order()] : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    state.postNew.mockReset().mockResolvedValue(posted());
    state.createDraft.mockReset();
    state.confirmDraft.mockReset();
    state.undo
      .mockReset()
      .mockImplementation(
        (_id: string, options?: { onSuccess?: (answer: unknown) => void }) =>
          options?.onSuccess?.(reversal()),
      );
    state.search.mockReset().mockImplementation((query: string) =>
      Promise.resolve(
        query.toLowerCase().includes("sugar")
          ? [
              {
                product_template_id: "tpl-sugar",
                item_id: null,
                name: "Cane Sugar",
                sku: "CS-1000",
                barcode: null,
                uom_id: "uom-sugar",
                uom_symbol: "pcs",
              },
            ]
          : [
              {
                product_template_id: "tpl-rice",
                item_id: null,
                name: "Jasmine Rice",
                sku: "JR-1000",
                barcode: null,
                uom_id: "uom-1",
                uom_symbol: "pcs",
              },
            ],
      ),
    );
    state.importResult = {
      imported: 1,
      matched: 1,
      unmatched: 0,
      stubs_created: 0,
      failed: 0,
      errors: [],
      no_stock: [],
      lines: [
        {
          id: "pasted-1",
          name: "Cane Sugar",
          quantity: "18",
          product_template_id: "tpl-sugar",
          item_id: null,
          uom_id: "uom-sugar",
          batch_number: null,
          expiry_date: null,
          unit_price: null,
          tax_rate: null,
        },
      ],
    };
  });

  it("loads the supplier's order lines as soon as the supplier is chosen", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(ordersHook).toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(await screen.findByText("Jasmine Rice")).toBeInTheDocument();
    expect(screen.getAllByText(/40 pcs/).length).toBeGreaterThan(0);
    expect(
      screen.getByRole("textbox", { name: /How many arrived: Jasmine Rice/ }),
    ).toHaveValue("40");
    expect(
      screen.getByText(/PO\/2026\/002 expects 1 line/),
    ).toBeInTheDocument();
    // The planner's answer and the reason are on the row before posting.
    expect(
      screen.getByText("→ Shelf A · rule: Jasmine Rice"),
    ).toBeInTheDocument();
  });

  it("names a supplier's draft order and offers to open it", async () => {
    const user = userEvent.setup();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-draft", number: "PO/2026/004", status: "DRAFT" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByText(
        "PO/2026/004 is still a draft order. Open it, or confirm it to receive against it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No order from this supplier is waiting."),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open PO/2026/004" }));
    // The supplier chosen by hand is work: opening the order asks first.
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Leave anyway",
      }),
    );
    expect(await screen.findByText("Order po-draft")).toBeInTheDocument();
  });

  it("keeps the sheet when the reader declines to leave it for a draft order", async () => {
    const user = userEvent.setup();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-draft", number: "PO/2026/004", status: "DRAFT" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    await user.click(
      await screen.findByRole("button", { name: "Open PO/2026/004" }),
    );

    // The supplier chosen by hand is work: declining keeps the sheet.
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("Order po-draft")).not.toBeInTheDocument();
    expect(screen.getByLabelText("From")).toHaveValue("partner-1");
  });

  it("leaves the confirmation of a draft to its own screen when the server would refuse it for want of an approval workflow", async () => {
    const user = userEvent.setup();
    confirmRefusedHook.mockReturnValue(true);
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-draft", number: "PO/2026/004", status: "DRAFT" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByRole("button", { name: "Open PO/2026/004" }),
    ).toBeInTheDocument();
    // The sentence offers no confirmation the row does not.
    expect(
      screen.getByText(
        "PO/2026/004 is still a draft order. It can be received once confirmed.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm PO/2026/004" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the confirmation of a draft the rules exempt from approval when no workflow exists", async () => {
    const user = userEvent.setup();
    // Only the order that needs an approval is refused by the server.
    confirmRefusedHook.mockImplementation((id: string) => id === "po-big");
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [
            { id: "po-big", number: "PO/2026/005", status: "DRAFT" },
            { id: "po-small", number: "PO/2026/004", status: "DRAFT" },
          ]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByRole("button", { name: "Confirm PO/2026/004" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm PO/2026/005" }),
    ).not.toBeInTheDocument();
    // Each row's sentence matches its own buttons.
    expect(
      screen.getByText(
        "PO/2026/004 is still a draft order. Open it, or confirm it to receive against it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "PO/2026/005 is still a draft order. It can be received once confirmed.",
      ),
    ).toBeInTheDocument();
  });

  it("does not say that no order is waiting while the drafts are still being read", async () => {
    const user = userEvent.setup();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: [],
      isLoading: false,
      unconfirmedLoading: Boolean(partnerId),
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByText("Looking for a waiting order…"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No order from this supplier is waiting."),
    ).not.toBeInTheDocument();
  });

  it("does not say that no order is waiting when reading the orders failed", async () => {
    const user = userEvent.setup();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: [],
      isLoading: false,
      error: partnerId ? new Error("boom") : null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByRole("button", { name: /Try again|Retry/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No order from this supplier is waiting."),
    ).not.toBeInTheDocument();
  });

  it("confirms a draft order after asking, and says it was confirmed", async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(toast, "success").mockImplementation(() => "");
    state.confirmDraft.mockResolvedValue({
      id: "po-draft",
      number: "PO/2026/004",
      status: "CONFIRMED",
    });
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-draft", number: "PO/2026/004", status: "DRAFT" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    await user.click(
      screen.getByRole("button", { name: "Confirm PO/2026/004" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Confirm order PO/2026/004?",
    });
    expect(dialog).toHaveTextContent(
      "Receiving opens once the order is confirmed.",
    );
    expect(state.confirmDraft).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(state.confirmDraft).toHaveBeenCalledWith("po-draft"),
    );
    expect(success).toHaveBeenCalledWith("Order PO/2026/004 confirmed.");
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    success.mockRestore();
  });

  it("says an order went for approval when confirming parks it", async () => {
    const user = userEvent.setup();
    const success = vi.spyOn(toast, "success").mockImplementation(() => "");
    state.confirmDraft.mockResolvedValue({
      id: "po-draft",
      number: "PO/2026/004",
      status: "PENDING_APPROVAL",
    });
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-draft", number: "PO/2026/004", status: "DRAFT" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    await user.click(
      screen.getByRole("button", { name: "Confirm PO/2026/004" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Confirm order PO/2026/004?",
    });
    await user.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(state.confirmDraft).toHaveBeenCalledWith("po-draft"),
    );
    expect(success).toHaveBeenCalledWith(
      "Order PO/2026/004 was sent for approval. Receiving opens once it is approved.",
    );
    success.mockRestore();
  });

  it("names an order waiting for approval without offering to confirm it", async () => {
    const user = userEvent.setup();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-wait", number: "PO/2026/005", status: "PENDING_APPROVAL" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByText(
        "PO/2026/005 is waiting for approval. It can be received once approved.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open PO/2026/005" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm PO/2026/005" }),
    ).not.toBeInTheDocument();
  });

  it("lets someone without purchase-order write open a draft but not confirm it", async () => {
    const user = userEvent.setup();
    rights.orders = false;
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: [],
      unconfirmedOrders: partnerId
        ? [{ id: "po-draft", number: "PO/2026/004", status: "DRAFT" }]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    renderAt("/warehouse/receive");

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    expect(
      await screen.findByText(
        "PO/2026/004 is still a draft order. It can be received once confirmed.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open PO/2026/004" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm PO/2026/004" }),
    ).not.toBeInTheDocument();
  });

  it("receives a customer's return as a receipt naming the customer", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /A customer's return/ }),
    );
    // The partner field now asks for the customer who sent the goods back.
    const customer = screen.getByLabelText("From");
    expect(customer).toHaveAttribute(
      "data-search-placeholder",
      "Search customers",
    );
    expect(customer).toHaveAttribute(
      "data-empty-message",
      "No customers found — this field only lists customers you can ship to.",
    );
    expect(screen.getByText("Create new customer")).toBeInTheDocument();
    await user.selectOptions(customer, "partner-1");
    expect(
      screen.getByLabelText("Customer's document number"),
    ).toBeInTheDocument();
    await user.type(
      screen.getByRole("combobox", { name: "Scan or search a product" }),
      "rice",
    );
    await user.keyboard("{Enter}");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive the return" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    const sent = state.postNew.mock.calls[0][0].data;
    expect(sent).toEqual(
      expect.objectContaining({ type: "IN", partner_id: "partner-1" }),
    );
    // A customer has no purchase orders waiting: none is looked for.
    expect(ordersHook).toHaveBeenLastCalledWith(null);
  });

  it("names a supplier on the tax-ID warning after posting a receipt", async () => {
    const user = userEvent.setup();
    state.postNew.mockResolvedValueOnce({
      ...posted(),
      partner_id: "partner-1",
      partner_snapshot: { name: "Dostawca Testowy", tax_id: null },
      partner_tax_id_warning: true,
    });
    renderPage();

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    await user.click(screen.getByRole("button", { name: /Receive/ }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Supplier Dostawca Testowy has no tax ID",
    );
  });

  it("books an internal receipt without a partner and adds it to stock", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      screen.getByRole("radio", { name: /An internal receipt/ }),
    );

    // Nobody outside the company stands behind these goods: no partner field
    // and no supplier's document, only the shelf they are put on.
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Supplier's document number"),
    ).not.toBeInTheDocument();

    await user.type(
      screen.getByRole("combobox", { name: "Scan or search a product" }),
      "rice",
    );
    await user.keyboard("{Enter}");
    await screen.findByText("Jasmine Rice");

    await user.click(screen.getByRole("button", { name: "Add to stock" }));

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    const sent = state.postNew.mock.calls[0][0].data;
    expect(sent.type).toBe("INTERNAL_IN");
    expect(sent.partner_id).toBeUndefined();
  });

  it("receives a supplier's delivery chosen on the screen", async () => {
    const user = userEvent.setup();
    renderPage();

    // Start on another answer, so choosing the supplier is itself the act
    // under test rather than the sheet's default.
    await user.click(
      screen.getByRole("radio", { name: /An internal receipt/ }),
    );
    await user.click(screen.getByRole("radio", { name: /From a supplier/ }));

    // The supplier's sheet asks for the supplier and its open order again.
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    expect(
      screen.getByRole("textbox", { name: /How many arrived: Jasmine Rice/ }),
    ).toHaveValue("40");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    const sent = state.postNew.mock.calls[0][0].data;
    expect(sent).toEqual(
      expect.objectContaining({ type: "IN", partner_id: "partner-1" }),
    );
    expect(sent.lines[0]).toEqual(
      expect.objectContaining({
        product_template_id: "tpl-rice",
        expected_quantity: "40",
        source_po_line_id: "pol-1",
      }),
    );
  });

  it("keeps the counted receipt when the chosen source is pressed again", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    const quantity = screen.getByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });
    await user.clear(quantity);
    await user.type(quantity, "2");

    // The choice group reports a press on the answer already chosen too.
    // That is not a change of source: the supplier, the order and the count
    // the reader has just typed must survive it.
    await user.click(screen.getByRole("radio", { name: /From a supplier/ }));

    expect(screen.getByLabelText("From")).toHaveValue("partner-1");
    expect(
      screen.getByRole("textbox", { name: /How many arrived: Jasmine Rice/ }),
    ).toHaveValue("2");
    expect(
      screen.getByText(/PO\/2026\/002 expects 1 line/),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    const sent = state.postNew.mock.calls[0][0].data;
    expect(sent).toEqual(
      expect.objectContaining({ type: "IN", partner_id: "partner-1" }),
    );
    expect(sent.lines[0]).toEqual(
      expect.objectContaining({
        expected_quantity: "2",
        source_po_line_id: "pol-1",
      }),
    );
  });

  it("keeps the order's lines when the supplier already chosen is chosen again", async () => {
    // The real hook hands back the same order object until its data moves.
    const waiting = order();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: partnerId ? [waiting] : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    // The picker reports a choice of the value it already holds; the order
    // chosen for this supplier has not changed, so nothing reloads it.
    await user.click(
      screen.getByRole("button", { name: /^Choose From.* again$/ }),
    );

    expect(
      screen.getByRole("textbox", { name: /How many arrived: Jasmine Rice/ }),
    ).toHaveValue("40");
    expect(
      screen.getByText(/PO\/2026\/002 expects 1 line/),
    ).toBeInTheDocument();
  });

  it("drops the document number typed for the previous source", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByLabelText("Supplier's document number"),
      "WZ-77",
    );

    await user.click(
      screen.getByRole("radio", { name: /A customer's return/ }),
    );

    expect(screen.getByLabelText("Customer's document number")).toHaveValue("");
  });

  it("fills the sheet from the supplier's orders as read now, not as they were cached", async () => {
    // The cached order still owes two lines while the read that follows
    // the choice is under way; the answer owes one. The sheet must carry
    // the answer, not the lines it showed first.
    const fresh = { current: false };
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: !partnerId ? [] : [fresh.current ? order() : twoLineOrder()],
      isLoading: false,
      isFetching: Boolean(partnerId) && !fresh.current,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    expect(screen.queryByText("Cane Sugar")).not.toBeInTheDocument();

    fresh.current = true;
    await user.type(
      screen.getByLabelText("Supplier's document number"),
      "WZ-1",
    );

    expect(await screen.findByText("Jasmine Rice")).toBeInTheDocument();
    expect(screen.queryByText("Cane Sugar")).not.toBeInTheDocument();
    expect(
      screen.getByText(/PO\/2026\/002 expects 1 line/),
    ).toBeInTheDocument();
  });

  it("posts the whole receipt once, with the order's count, price and line id", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(state.postNew).toHaveBeenCalledWith({
      data: {
        type: "IN",
        partner_id: "partner-1",
        target_location_id: "loc-1",
        external_reference: undefined,
        lines: [
          expect.objectContaining({
            product_template_id: "tpl-rice",
            expected_quantity: "40",
            uom_id: "uom-1",
            source_po_line_id: "pol-1",
            unit_price: "6.20",
            tax_rate: "23",
          }),
        ],
      },
      // The press is named for the server, so a retry is answered with the
      // receipt the first send made instead of a second one.
      key: expect.any(String),
      // Nobody has been asked about a surplus yet.
      confirmSurplus: false,
    });
    // The shared result panel names the document the office got.
    expect(await screen.findByText("PZ/2026/015")).toBeInTheDocument();
    expect(screen.getByText(/Received 1 line/)).toBeInTheDocument();
  });

  it("lets the shelf be changed before posting", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    const lineShelf = screen.getByRole("combobox", { name: "Line location" });
    await within(lineShelf).findByRole("option", { name: "Main Warehouse" });
    await user.selectOptions(lineShelf, "loc-1");
    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(
      state.postNew.mock.calls[0][0].data.lines[0].target_location_id,
    ).toBe("loc-1");
  });

  it("keeps prices out of the way until accounting asks for them", async () => {
    const user = userEvent.setup();
    state.taxHandling = "STANDARD";
    renderPage();
    expect(screen.queryByText("VAT rate")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Add prices for accounting" }),
    );
    expect(
      screen.getByRole("columnheader", { name: "Unit price" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "VAT rate" }),
    ).toBeInTheDocument();
  });

  it("names the order's money beside each price it loaded", async () => {
    state.valueShown = true;
    const dollars = order();
    dollars.currency = "USD";
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: partnerId ? [dollars] : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    const price = await screen.findByRole("textbox", {
      name: "Unit price: Jasmine Rice",
    });

    expect(price).toHaveValue("6.20");
    expect(screen.getByText("$")).toBeInTheDocument();
  });

  it("asks a gram order's price by the kilogram and posts the gram rate", async () => {
    state.valueShown = true;
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: partnerId ? [gramOrder()] : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    const price = screen.getByRole("textbox", {
      name: "Unit price: Jasmine Rice",
    });
    expect(price).toHaveValue("78.90");
    expect(screen.getByText("PLN / kg")).toBeInTheDocument();

    fireEvent.change(price, { target: { value: "78.91" } });

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );
    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(state.postNew.mock.calls[0][0].data.lines[0]).toEqual(
      expect.objectContaining({
        expected_quantity: "400",
        unit_price: "0.07891",
      }),
    );
  });

  it("reads an order line priced by its unit symbol per kilogram too", async () => {
    state.valueShown = true;
    const gram = gramOrder();
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: partnerId
        ? [
            {
              ...gram,
              lines: [{ ...gram.lines[0], uomId: null, unitPrice: "0.0125" }],
            },
          ]
        : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();

    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    const price = screen.getByRole("textbox", {
      name: "Unit price: Jasmine Rice",
    });
    expect(price).toHaveValue("12.50");
    expect(screen.getByText("PLN / kg")).toBeInTheDocument();
  });

  describe("a line with no price", () => {
    it("says before the post that it will carry no value", async () => {
      state.valueShown = true;
      const user = userEvent.setup();
      renderPage();
      await user.type(
        screen.getByRole("combobox", { name: "Scan or search a product" }),
        "rice",
      );
      await user.keyboard("{Enter}");
      await screen.findByRole("textbox", {
        name: /How many arrived: Jasmine Rice/,
      });

      expect(screen.getByRole("status")).toHaveTextContent(
        /Lines without a price: 1.*left out of the register totals/,
      );
    });

    it("stays quiet about a line the order already priced", async () => {
      state.valueShown = true;
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(screen.getByLabelText("From"), "partner-1");
      await screen.findByText("Jasmine Rice");

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("stays quiet when the organization tracks no value", async () => {
      const user = userEvent.setup();
      renderPage();
      await user.type(
        screen.getByRole("combobox", { name: "Scan or search a product" }),
        "rice",
      );
      await user.keyboard("{Enter}");
      await screen.findByRole("textbox", {
        name: /How many arrived: Jasmine Rice/,
      });

      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  it("tells the import sheet whether the delivery holds what was typed", async () => {
    // A session that ends during the import loses the sheet with it, and
    // the refusal says so only when there is something on it.
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    expect(
      await screen.findByRole("button", { name: "import-stub" }),
    ).toHaveAttribute("data-holds-work", "false");
  });

  it("tells the import sheet the delivery holds work once a reference is typed", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByLabelText("Supplier's document number"),
      "WZ 12/11",
    );
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    expect(
      await screen.findByRole("button", { name: "import-stub" }),
    ).toHaveAttribute("data-holds-work", "true");
  });

  it("opens the import sheet on pasting, the thing its button names", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Paste rows" }));

    expect(
      await screen.findByRole("button", { name: "import-stub" }),
    ).toHaveAttribute("data-source", "paste");
  });

  it("fills the sheet from pasted rows", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    await user.click(
      await screen.findByRole("button", { name: "import-stub" }),
    );

    expect(await screen.findByText("Cane Sugar")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: /How many arrived: Cane Sugar/ }),
    ).toHaveValue("18");
  });

  it("names the pasted rows the catalogue did not match instead of dropping them", async () => {
    state.importResult = {
      imported: 3,
      matched: 1,
      unmatched: 1,
      stubs_created: 0,
      failed: 1,
      errors: [{ row: 4, error: "Quantity must be a number" }],
      no_stock: [],
      lines: [
        {
          id: "pasted-1",
          name: "Cane Sugar",
          quantity: "18",
          product_template_id: "tpl-sugar",
          item_id: null,
          uom_id: "uom-sugar",
          batch_number: null,
          expiry_date: null,
          unit_price: null,
          tax_rate: null,
        },
        {
          id: "pasted-2",
          name: "Ghost thing",
          quantity: "3",
          product_template_id: null,
          item_id: null,
          uom_id: null,
          batch_number: null,
          expiry_date: null,
          unit_price: null,
          tax_rate: null,
        },
      ],
    };
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    await user.click(
      await screen.findByRole("button", { name: "import-stub" }),
    );

    // The matched row is on the sheet...
    expect(await screen.findByText("Cane Sugar")).toBeInTheDocument();
    // ...and the row the catalogue refused is named, with its count, rather
    // than silently left out of a receipt the reader would post.
    expect(
      screen.getByText(
        "1 pasted row is not in the catalogue and was not added:",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Ghost thing · 3")).toBeInTheDocument();
    // A row the import could not read at all is named too.
    expect(
      screen.getByText("Row 4: Quantity must be a number"),
    ).toBeInTheDocument();
  });

  it("opens the lot a pasted row brings to a line already on the sheet", async () => {
    state.importResult = {
      imported: 1,
      matched: 1,
      unmatched: 0,
      stubs_created: 0,
      failed: 0,
      errors: [],
      no_stock: [],
      lines: [
        {
          id: "pasted-1",
          name: "Jasmine Rice",
          quantity: "40",
          product_template_id: "tpl-rice",
          item_id: null,
          uom_id: "uom-1",
          batch_number: "L-77",
          expiry_date: null,
          unit_price: null,
          tax_rate: null,
        },
      ],
    };
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    await user.click(
      await screen.findByRole("button", { name: "import-stub" }),
    );

    expect(await screen.findByLabelText("Lot")).toHaveValue("L-77");
  });

  it("shows each lot a paste brings for one product as a row of its own", async () => {
    state.importResult = {
      imported: 2,
      matched: 2,
      unmatched: 0,
      stubs_created: 0,
      failed: 0,
      errors: [],
      no_stock: [],
      lines: [
        {
          id: "pasted-1",
          name: "Jasmine Rice",
          quantity: "2",
          product_template_id: "tpl-rice",
          item_id: null,
          uom_id: "uom-1",
          batch_number: "LOT-A",
          expiry_date: "2027-01-31",
          unit_price: null,
          tax_rate: null,
        },
        {
          id: "pasted-2",
          name: "Jasmine Rice",
          quantity: "3",
          product_template_id: "tpl-rice",
          item_id: null,
          uom_id: "uom-1",
          batch_number: "LOT-B",
          expiry_date: "2027-02-28",
          unit_price: null,
          tax_rate: null,
        },
      ],
    };
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    await user.click(
      await screen.findByRole("button", { name: "import-stub" }),
    );

    const counts = await screen.findAllByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });
    expect(counts.map((input) => (input as HTMLInputElement).value)).toEqual([
      "2",
      "3",
    ]);
    expect(screen.getAllByLabelText("Lot")).toHaveLength(2);
  });

  it("keeps an earlier paste's lot when a later paste brings a third one", async () => {
    const user = userEvent.setup();
    state.importResult = {
      imported: 2,
      matched: 2,
      unmatched: 0,
      stubs_created: 0,
      failed: 0,
      errors: [],
      no_stock: [],
      lines: [
        pastedRow({
          id: "pasted-1",
          quantity: "2",
          batch: "LOT-A",
          expiry: "2027-01-31",
        }),
        pastedRow({
          id: "pasted-2",
          quantity: "3",
          batch: "LOT-B",
          expiry: "2027-02-28",
        }),
      ],
    };
    renderPage();
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    await user.click(
      await screen.findByRole("button", { name: "import-stub" }),
    );
    await screen.findAllByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });

    // A second paste states another delivery row. The lots already on the
    // sheet are deliveries of their own and must survive it.
    state.importResult = {
      imported: 1,
      matched: 1,
      unmatched: 0,
      stubs_created: 0,
      failed: 0,
      errors: [],
      no_stock: [],
      lines: [
        pastedRow({
          id: "pasted-3",
          quantity: "4",
          batch: "LOT-C",
          expiry: "2027-03-31",
        }),
      ],
    };
    await user.click(screen.getByRole("button", { name: "Paste rows" }));
    await user.click(
      await screen.findByRole("button", { name: "import-stub" }),
    );

    const counts = await screen.findAllByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });
    expect(counts.map((input) => (input as HTMLInputElement).value)).toEqual([
      "2",
      "3",
      "4",
    ]);
    expect(
      screen
        .getAllByLabelText("Lot")
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual(["LOT-A", "LOT-B", "LOT-C"]);
  });

  it("says the order still expects a line the delivery leaves out", async () => {
    ordersHook.mockImplementation(() => ({
      orders: [twoLineOrder()],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    // Cane Sugar did not arrive: its row goes, and the order still owes it.
    await user.click(screen.getByRole("button", { name: "Remove Cane Sugar" }));
    // The footer must not call the order complete over a line that is gone.
    expect(
      screen.queryByText("The whole order arrived."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("1 line of the order is still expected."),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(state.postNew.mock.calls[0][0].data.lines).toHaveLength(1);
    expect(
      await screen.findByText(/PO\/2026\/002 still expects the rest of 1 line/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/PO\/2026\/002 is now received in full/),
    ).not.toBeInTheDocument();
  });

  it("asks for the location the goods go to and puts the reader there", async () => {
    state.locationRequests = serveLocations([
      { id: "loc-1", name: "Main Warehouse" },
      { id: "loc-2", name: "Annex" },
    ]);
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    // Announced once: under the field, not again in the footer.
    expect(
      await screen.findAllByText("Choose the location the goods go to."),
    ).toHaveLength(1);
    expect(screen.getByLabelText("To location")).toHaveFocus();
    // The field itself is marked, as Issue and Move mark theirs, and the
    // mark goes once a location is chosen.
    expect(screen.getByLabelText("To location")).toBeInvalid();
    expect(screen.getByLabelText("From")).toBeValid();
    await user.selectOptions(screen.getByLabelText("To location"), "loc-1");
    expect(screen.getByLabelText("To location")).toBeValid();
    expect(state.postNew).not.toHaveBeenCalled();
  });

  it("asks for a count above zero and puts the reader on the line", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    const quantity = await screen.findByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });
    await user.clear(quantity);
    await user.type(quantity, "0");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    expect(
      await screen.findByText(
        "Every line needs a quantity above zero. Remove a line that did not arrive.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(quantity).toHaveFocus());
    expect(state.postNew).not.toHaveBeenCalled();
  });

  it("adds a scanned product and walks the counts with Enter", async () => {
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.type(scan, "rice");
    await user.keyboard("{Enter}");

    const first = await screen.findByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });
    await waitFor(() => expect(first).toHaveFocus());

    // A second row, so Enter has a next line to move to.
    await user.type(scan, "sugar");
    await user.keyboard("{Enter}");
    await screen.findByText("Cane Sugar");

    first.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(first).not.toHaveFocus());
  });

  it("creates a product under the ISBN typed with its hyphens", async () => {
    state.search.mockResolvedValue([]);
    vi.mocked(createProductTemplate).mockResolvedValue({
      product_template_id: "tpl-book",
      name: "9788375780635",
      sku: null,
      barcode: "9788375780635",
    });
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByRole("combobox", { name: "Scan or search a product" }),
      "978-83-7578-063-5",
    );
    expect(await screen.findByText(/No product matches/)).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Unit of measure"),
      "uom-pcs",
    );
    await user.click(screen.getByTestId("receive-scan-create"));

    expect(createProductTemplate).toHaveBeenLastCalledWith(
      "9788375780635",
      "uom-pcs",
      { barcode: "9788375780635" },
    );
  });

  it("offers to create a product the catalogue does not hold, and lines it", async () => {
    // A first delivery of goods the catalogue has never held: the search
    // must offer the product's creation with its unit, and the made product
    // must land on the sheet like any hit.
    state.search.mockResolvedValue([]);
    vi.mocked(createProductTemplate).mockResolvedValue({
      product_template_id: "tpl-cable",
      name: "Kabel sieciowy kat. 6 szary 3 m",
      sku: null,
      barcode: null,
    });
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.type(scan, "Kabel sieciowy kat. 6 szary 3 m");

    // An empty answer says so, and promises no first result for Enter to add.
    expect(await screen.findByText(/No product matches/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Keep typing, or press Enter/),
    ).not.toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText("Unit of measure"),
      "uom-pcs",
    );
    await user.click(screen.getByTestId("receive-scan-create"));

    expect(createProductTemplate).toHaveBeenCalledWith(
      "Kabel sieciowy kat. 6 szary 3 m",
      "uom-pcs",
    );
    expect(
      await screen.findByRole("textbox", {
        name: /How many arrived: Kabel sieciowy kat\. 6 szary 3 m/,
      }),
    ).toBeInTheDocument();
    // The unit picked in the offer is the unit the line counts in.
    expect(screen.getAllByText(/1 pcs\./).length).toBeGreaterThan(0);
  });

  const supplierCode = "]C101095060001343521727123110LOT-7";
  const goods = {
    product_code: "9506000134352",
    batch_number: "LOT-7",
    expiry_date: `${expiryYear}-12-31`,
  };

  it("fills the row's lot and date from a supplier's code", async () => {
    const rice = {
      product_template_id: "tpl-rice",
      name: "Jasmine Rice",
      sku: null,
      barcode: goods.product_code,
    };
    state.search.mockImplementation(async (query: string) =>
      query === goods.product_code ? [rice] : [],
    );
    state.readGs1.mockResolvedValueOnce(goods);
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.click(scan);
    await user.paste("]C101095060001343521727123110LOT-7");
    // The separator, as a keyboard-wedge scanner types it, then more.
    fireEvent.keyDown(scan, { key: "]", code: "BracketRight", ctrlKey: true });
    await user.type(scan, "21A{Enter}");

    expect(await screen.findByLabelText("Lot")).toHaveValue("LOT-7");
    expect(screen.getByLabelText("Expiry")).toHaveTextContent(
      String(expiryYear),
    );
    expect(state.readGs1).toHaveBeenCalledWith(`${supplierCode}\x1d21A`);
  });

  it("offers an unknown supplier code's GTIN, and keeps its lot", async () => {
    state.search.mockResolvedValue([]);
    state.readGs1.mockResolvedValueOnce(goods);
    vi.mocked(createProductTemplate).mockResolvedValue({
      product_template_id: "tpl-new",
      name: goods.product_code,
      sku: null,
      barcode: goods.product_code,
    });
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.click(scan);
    await user.paste(supplierCode);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(scan).toHaveValue(goods.product_code));
    await screen.findByText(/No product matches/);
    await user.selectOptions(
      screen.getByLabelText("Unit of measure"),
      "uom-pcs",
    );
    await user.click(screen.getByTestId("receive-scan-create"));

    expect(createProductTemplate).toHaveBeenCalledWith(
      goods.product_code,
      "uom-pcs",
      { barcode: goods.product_code },
    );
    expect(await screen.findByLabelText("Lot")).toHaveValue("LOT-7");
  });

  const carton = "19506000134359";

  /** The delivery's product, found by its name only: no code is on it. */
  function serveRiceByName() {
    state.search.mockImplementation(async (query: string) =>
      query === "Rice"
        ? [
            {
              product_template_id: "tpl-rice",
              name: "Jasmine Rice",
              sku: null,
              barcode: null,
            },
          ]
        : [],
    );
  }

  it.each([
    [
      "a supplier's code",
      `(01)${carton}(10)LOT-7`,
      {
        product_code: carton,
        batch_number: "LOT-7",
        expiry_date: `${expiryYear}-12-31`,
        carton: true,
      },
    ],
    ["a bare carton GTIN", carton, null],
  ])(
    "never offers %s as a barcode: the person picks the product",
    async (_, code, read) => {
      serveRiceByName();
      if (read) state.readGs1.mockResolvedValueOnce(read);
      const user = userEvent.setup();
      renderPage();
      const scan = screen.getByRole("combobox", {
        name: "Scan or search a product",
      });
      await user.click(scan);
      await user.paste(code);
      await user.keyboard("{Enter}");

      expect(
        await screen.findByText(new RegExp(`${carton} is a carton code`)),
      ).toBeInTheDocument();
      expect(scan).toHaveValue("");
      expect(screen.queryByTestId("receive-scan-create")).toBeNull();

      await user.type(scan, "Rice");
      await user.click(
        await screen.findByRole("option", { name: "Jasmine Rice" }),
      );

      // How many the pack holds is for the person to type.
      expect(
        screen.getByLabelText("How many arrived: Jasmine Rice"),
      ).toHaveValue("");
      expect(screen.queryByText(/is a carton code/)).toBeNull();
      if (read) {
        expect(screen.getByLabelText("Lot")).toHaveValue("LOT-7");
        expect(screen.getByLabelText("Expiry")).toHaveTextContent(
          String(expiryYear),
        );
      }
    },
  );

  it("clears the order's count when a carton's lot lands on its line", async () => {
    serveRiceByName();
    state.readGs1.mockResolvedValueOnce({
      product_code: carton,
      batch_number: "CT-7",
      expiry_date: `${expiryYear}-12-31`,
      carton: true,
    });
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");
    const arrived = screen.getByLabelText("How many arrived: Jasmine Rice");
    expect(arrived).toHaveValue("40");
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });

    await user.click(scan);
    await user.paste(`(01)${carton}(10)CT-7`);
    await user.keyboard("{Enter}");
    expect(await screen.findByText(/is a carton code/)).toBeInTheDocument();
    await user.type(scan, "Rice");
    await user.click(
      await screen.findByRole("option", { name: "Jasmine Rice" }),
    );

    expect(arrived).toHaveValue("");
    expect(screen.getByLabelText("Lot")).toHaveValue("CT-7");
    expect(screen.getByLabelText("Expiry")).toHaveTextContent(
      String(expiryYear),
    );
  });

  it("keeps the count typed for a carton lot when its code is scanned again", async () => {
    serveRiceByName();
    const read = {
      product_code: carton,
      batch_number: "CT-7",
      expiry_date: `${expiryYear}-12-31`,
      carton: true,
    };
    state.readGs1.mockResolvedValueOnce(read).mockResolvedValueOnce(read);
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    const scanCarton = async () => {
      await user.click(scan);
      await user.paste(`(01)${carton}(10)CT-7`);
      await user.keyboard("{Enter}");
      expect(await screen.findByText(/is a carton code/)).toBeInTheDocument();
      await user.type(scan, "Rice");
      await user.click(
        await screen.findByRole("option", { name: "Jasmine Rice" }),
      );
    };

    await scanCarton();
    const arrived = screen.getByLabelText("How many arrived: Jasmine Rice");
    expect(arrived).toHaveValue("");
    await user.type(arrived, "5");

    await scanCarton();

    expect(screen.getByLabelText("How many arrived: Jasmine Rice")).toHaveValue(
      "5",
    );
  });

  it.each([
    ["an order line", "/warehouse/receive?order=po-1"],
    ["a fresh row", null],
  ])(
    "keeps the count typed for a bare carton on %s when its code is scanned again",
    async (_, url) => {
      serveRiceByName();
      const user = userEvent.setup();
      if (url) {
        renderAt(url);
        await screen.findByText("Jasmine Rice");
      } else {
        renderPage();
      }
      const scan = screen.getByRole("combobox", {
        name: "Scan or search a product",
      });
      const scanCarton = async () => {
        await user.click(scan);
        await user.paste(carton);
        await user.keyboard("{Enter}");
        expect(
          await screen.findByText(new RegExp(`${carton} is a carton code`)),
        ).toBeInTheDocument();
        await user.type(scan, "Rice");
        await user.click(
          await screen.findByRole("option", { name: "Jasmine Rice" }),
        );
      };

      await scanCarton();
      const arrived = screen.getByLabelText("How many arrived: Jasmine Rice");
      expect(arrived).toHaveValue("");
      await user.type(arrived, "5");

      await scanCarton();

      expect(
        screen.getByLabelText("How many arrived: Jasmine Rice"),
      ).toHaveValue("5");
    },
  );

  it("offers no product under a carton GTIN that is only typed", async () => {
    state.search.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByRole("combobox", { name: "Scan or search a product" }),
      carton,
    );

    expect(await screen.findByText(/is a carton code/)).toBeInTheDocument();
    expect(screen.queryByTestId("receive-scan-create")).toBeNull();
  });

  it("leaves a lot the code does not show the end of to be typed", async () => {
    state.search.mockImplementation(async (query: string) =>
      query === goods.product_code
        ? [
            {
              product_template_id: "tpl-rice",
              name: "Jasmine Rice",
              sku: null,
              barcode: goods.product_code,
            },
          ]
        : [],
    );
    state.readGs1.mockResolvedValueOnce({
      product_code: goods.product_code,
      batch_number: null,
      expiry_date: null,
      lot_unclear: true,
    });
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.click(scan);
    await user.paste("010950600013435210ABC12317261231");
    await user.keyboard("{Enter}");

    const lot = await screen.findByLabelText("Lot");
    expect(lot).toHaveValue("");
    expect(
      screen.getByText(/does not show where the lot number ends/),
    ).toBeInTheDocument();
    await user.type(lot, "ABC123");
    expect(
      screen.queryByText(/does not show where the lot number ends/),
    ).toBeNull();
  });

  it("offers the creation clear of the lines card above a single row", async () => {
    // The lines card clips its rounded table with overflow-hidden. The offer
    // hangs below the scan field; with one row the card ends just under it,
    // so an absolutely placed offer is cut to a sliver. Fixed against the
    // viewport is not clipped by the card.
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.type(scan, "rice");
    await user.keyboard("{Enter}");
    await screen.findByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });

    state.search.mockResolvedValue([]);
    await user.type(scan, "Kabel sieciowy kat. 6 szary 3 m");
    const offer = await screen.findByTestId("receive-scan-create");
    const panel = offer.closest("#receive-scan-results") as HTMLElement;
    expect(panel.style.position).toBe("fixed");
    expect(panel.style.top).not.toBe("");
  });

  it("keeps a typed barcode on the product it creates, so the next scan finds it", async () => {
    // A code scanned into the field is not a name: made a product without
    // its barcode, the next scan of the same code is a miss.
    const barcode = "5901234123457";
    state.search.mockResolvedValue([]);
    vi.mocked(createProductTemplate).mockResolvedValue({
      product_template_id: "tpl-cable",
      name: barcode,
      sku: null,
      barcode,
    });
    const user = userEvent.setup();
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    await user.type(scan, barcode);
    await screen.findByText(/No product matches/);
    await user.selectOptions(
      screen.getByLabelText("Unit of measure"),
      "uom-pcs",
    );
    await user.click(screen.getByTestId("receive-scan-create"));

    expect(createProductTemplate).toHaveBeenCalledWith(barcode, "uom-pcs", {
      barcode,
    });
    expect(
      await screen.findByRole("textbox", {
        name: new RegExp(`How many arrived: ${barcode}`),
      }),
    ).toBeInTheDocument();
  });

  describe("beside a product whose name holds the typed one", () => {
    const curingSalt = {
      product_template_id: "tpl-curing",
      item_id: null,
      name: "Peklosól",
      sku: "PS-1",
      barcode: null,
      uom_id: "uom-1",
      uom_symbol: "pcs",
    };

    async function typeIn(text: string) {
      state.search.mockResolvedValue([curingSalt]);
      vi.mocked(createProductTemplate).mockClear();
      const user = userEvent.setup();
      renderPage();
      const scan = screen.getByRole("combobox", {
        name: "Scan or search a product",
      });
      await user.type(scan, text);
      await screen.findByRole("option", { name: /Peklosól/ });
      return { user, scan };
    }

    it("creates the typed name from under the matches", async () => {
      vi.mocked(createProductTemplate).mockResolvedValue({
        product_template_id: "tpl-salt",
        name: "Sól",
        sku: null,
        barcode: null,
      });
      const { user } = await typeIn("Sól");

      const create = await screen.findByTestId("receive-scan-create");
      expect(screen.queryByText(/No product matches/)).toBeNull();
      expect(screen.getByRole("listbox")).not.toContainElement(create);
      await user.selectOptions(
        screen.getByLabelText("Unit of measure"),
        "uom-pcs",
      );
      await user.click(create);

      expect(createProductTemplate).toHaveBeenCalledWith("Sól", "uom-pcs");
      expect(
        await screen.findByRole("textbox", { name: "How many arrived: Sól" }),
      ).toBeInTheDocument();
    });

    it("still takes the first match on Enter", async () => {
      const { user } = await typeIn("Sól");
      await screen.findByTestId("receive-scan-create");

      await user.keyboard("{Enter}");

      expect(
        await screen.findByRole("textbox", {
          name: "How many arrived: Peklosól",
        }),
      ).toBeInTheDocument();
      expect(createProductTemplate).not.toHaveBeenCalled();
    });

    it("is reached by Arrow Down, and Escape leads back to the typed name", async () => {
      const { user, scan } = await typeIn("Sól");
      await screen.findByTestId("receive-scan-create");

      await user.keyboard("{ArrowDown}");
      const unit = screen.getByLabelText("Unit of measure");
      expect(unit).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(scan).toHaveFocus();
      expect(scan).toHaveValue("Sól");

      await user.selectOptions(unit, "uom-pcs");
      screen.getByTestId("receive-scan-create").focus();
      await user.keyboard("{ArrowUp}");
      expect(scan).toHaveFocus();
    });

    it.each(["peklosól", "ps-1", "5901234123457"])(
      "offers nothing for %s: a listed product, or a code",
      async (typed) => {
        await typeIn(typed);
        await act(async () => {});
        expect(screen.queryByTestId("receive-scan-create")).toBeNull();
      },
    );

    it("offers nothing to an account that cannot write the catalogue", async () => {
      rights.items = false;
      await typeIn("Sól");
      await act(async () => {});
      expect(screen.queryByTestId("receive-scan-create")).toBeNull();
    });
  });

  it("does not offer a product creation to an account that cannot write the catalogue", async () => {
    rights.items = false;
    state.search.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    await user.type(
      screen.getByRole("combobox", { name: "Scan or search a product" }),
      "Kabel sieciowy kat. 6 szary 3 m",
    );

    expect(
      await screen.findByText(
        /No product found for “Kabel sieciowy kat\. 6 szary 3 m”/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("receive-scan-create")).not.toBeInTheDocument();
  });

  it("scans the barcode typed now, not the hit of the earlier search", async () => {
    // The picker keeps the last list on screen while the next search is in
    // flight, so a slow catalogue leaves the name's hits visible. Enter
    // after a scan replaced that query must not add them: only the answer
    // to what is typed belongs to the press.
    state.search.mockImplementation((query: string, limit?: number) => {
      if (limit === 5) {
        return Promise.resolve([
          {
            product_template_id: "tpl-thinkpad",
            item_id: null,
            name: "ThinkPad T14s Gen 4",
            sku: "TP-1400",
            barcode: "0196881123456",
            uom_id: "uom-tp",
            uom_symbol: "pcs",
          },
        ]);
      }
      if (query.toLowerCase().includes("dell")) {
        return Promise.resolve([
          {
            product_template_id: "tpl-dell",
            item_id: null,
            name: "Dell Latitude 5540",
            sku: "DELL-5540",
            barcode: null,
            uom_id: "uom-dell",
            uom_symbol: "pcs",
          },
        ]);
      }
      // The barcode's own keystroke search is still out.
      return new Promise(() => {});
    });
    renderPage();
    const scan = screen.getByRole("combobox", {
      name: "Scan or search a product",
    });
    const user = userEvent.setup();
    await user.type(scan, "dell");
    await screen.findByText("Dell Latitude 5540");

    // A scan replaces the whole field in one change; the Dell list stays.
    fireEvent.change(scan, { target: { value: "0196881123456" } });
    await act(async () => {
      fireEvent.keyDown(scan, { key: "Enter" });
    });

    expect(
      await screen.findByRole("textbox", {
        name: /How many arrived: ThinkPad T14s Gen 4/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", {
        name: /How many arrived: Dell Latitude 5540/,
      }),
    ).not.toBeInTheDocument();
  });

  it("posts with Ctrl+Enter", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
  });

  it("posts once when the shortcut repeats while the first post is in flight", async () => {
    // The request stays open: the sheet must not wait for its answer before
    // it refuses the next press, or a held key books the delivery twice.
    state.postNew.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
        }),
      );
      // The auto-repeat of the same held key, before the post settles.
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          repeat: true,
          bubbles: true,
        }),
      );
    });

    expect(state.postNew).toHaveBeenCalledTimes(1);
  });

  it("keeps the press's name until the sheet changes, so a retry is not a second receipt", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    const receive = () =>
      screen.getByRole("button", { name: "Receive into stock" });

    // The answer never arrives: the work stays on the sheet and is pressed again.
    state.postNew.mockRejectedValueOnce(new Error("network"));
    await user.click(receive());
    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    const firstKey = state.postNew.mock.calls[0][0].key;

    // The same sheet is the same press: the server answers with the first receipt.
    state.postNew.mockRejectedValueOnce(new Error("network"));
    await user.click(receive());
    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(2));
    expect(state.postNew.mock.calls[1][0].key).toBe(firstKey);

    // A changed line is another press, with a name of its own.
    const quantity = screen.getByRole("textbox", {
      name: /How many arrived: Jasmine Rice/,
    });
    await user.clear(quantity);
    await user.type(quantity, "39");
    await user.click(receive());
    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(3));
    expect(state.postNew.mock.calls[2][0].key).not.toBe(firstKey);
  });

  it("saves a delivery with damaged goods as a draft that keeps them", async () => {
    state.createDraft.mockResolvedValue({ id: "doc-9", status: "DRAFT" });
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    await user.click(
      screen.getByRole("button", { name: "Mark as damaged or on hold" }),
    );
    await user.type(
      screen.getByRole("textbox", {
        name: "Damaged or on hold: Jasmine Rice",
      }),
      "2",
    );

    await user.click(screen.getByRole("button", { name: "Finish later" }));

    await waitFor(() => expect(state.createDraft).toHaveBeenCalledTimes(1));
    expect(state.createDraft.mock.calls[0][0].data.lines[0]).toEqual(
      expect.objectContaining({
        held_quantity: "2",
        discrepancy_code: "DAMAGE",
      }),
    );
  });

  it("names a draft save as a press too, apart from the post of the same sheet", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    const later = () => screen.getByRole("button", { name: "Finish later" });

    // The answer is lost on the way back: the server wrote the draft, the
    // screen says it could not, and the reader saves again.
    state.createDraft.mockRejectedValueOnce(new Error("network"));
    await user.click(later());
    await waitFor(() => expect(state.createDraft).toHaveBeenCalledTimes(1));
    const draftKey = state.createDraft.mock.calls[0][0].key;
    expect(draftKey).toEqual(expect.any(String));

    // The same sheet is the same save: the server answers with the first draft.
    state.createDraft.mockRejectedValueOnce(new Error("network"));
    await user.click(later());
    await waitFor(() => expect(state.createDraft).toHaveBeenCalledTimes(2));
    expect(state.createDraft.mock.calls[1][0].key).toBe(draftKey);

    // Posting the sheet is another press: under the draft's key the server
    // would answer the post with the draft.
    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );
    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(state.postNew.mock.calls[0][0].key).not.toBe(draftKey);
  });

  it("names the next identical delivery afresh once the receipt is answered", async () => {
    const user = userEvent.setup();
    renderPage();
    const chooseSupplier = () =>
      user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await chooseSupplier();
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );
    await screen.findByText("PZ/2026/015");
    await user.click(screen.getByRole("button", { name: "Receive more" }));

    // The same delivery handed over a second time: that is another receipt,
    // not a retry of the first press.
    await chooseSupplier();
    await screen.findByText("Jasmine Rice");
    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(2));
    expect(state.postNew.mock.calls[1][0].data).toEqual(
      state.postNew.mock.calls[0][0].data,
    );
    expect(state.postNew.mock.calls[1][0].key).not.toBe(
      state.postNew.mock.calls[0][0].key,
    );
  });

  it("names the delivery after Undo and Receive more afresh too", async () => {
    const user = userEvent.setup();
    renderPage();
    const chooseSupplier = () =>
      user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await chooseSupplier();
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );
    await screen.findByText("PZ/2026/015");
    await user.click(screen.getByRole("button", { name: "Undo receipt" }));
    expect(await screen.findByText(/COR\/2026\/001/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Receive more" }));
    await chooseSupplier();
    await screen.findByText("Jasmine Rice");
    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(2));
    expect(state.postNew.mock.calls[1][0].key).not.toBe(
      state.postNew.mock.calls[0][0].key,
    );
  });

  it("does not start a draft while a post is in flight", async () => {
    state.postNew.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    expect(state.postNew).toHaveBeenCalledTimes(1);

    // Both doors make the same receipt out of the same sheet: whichever is
    // running owns the sheet until it answers.
    await user.click(screen.getByRole("button", { name: "Finish later" }));
    expect(state.createDraft).not.toHaveBeenCalled();
  });

  it("does not post while a draft is being saved", async () => {
    state.createDraft.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await user.click(screen.getByRole("button", { name: "Finish later" }));
    expect(state.createDraft).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    expect(state.postNew).not.toHaveBeenCalled();
  });

  it("refuses to post without a supplier", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );
    // The field wears the refusal and it is announced once.
    expect(await screen.findAllByText("Choose the supplier.")).toHaveLength(1);
    expect(screen.getByLabelText("From")).toBeInvalid();
    // The press is not dead: the reader lands on the refused field.
    expect(screen.getByLabelText("From")).toHaveFocus();
    expect(state.postNew).not.toHaveBeenCalled();
  });

  it("flags every missing field and the missing lines on one press", async () => {
    // Two places, so neither is chosen for the reader: the sheet opens with
    // both header fields empty, as it does with more than one warehouse.
    state.locationRequests = serveLocations([
      { id: "loc-1", name: "Main Warehouse" },
      { id: "loc-2", name: "Annex" },
    ]);
    const user = userEvent.setup();
    renderPage();
    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    // Both required fields and the empty list are named at once, as Issue
    // and Move name all of theirs, instead of one per press.
    expect(await screen.findByText("Choose the supplier.")).toBeInTheDocument();
    expect(
      screen.getByText("Choose the location the goods go to."),
    ).toBeInTheDocument();
    expect(screen.getByText("Add at least one line.")).toBeInTheDocument();
    expect(screen.getByLabelText("From")).toBeInvalid();
    expect(screen.getByLabelText("To location")).toBeInvalid();
    expect(state.postNew).not.toHaveBeenCalled();

    // Answering one refusal takes only that one away; the rest stay named.
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    expect(screen.getByLabelText("From")).toBeValid();
    expect(screen.queryByText("Choose the supplier.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("To location")).toBeInvalid();
    expect(
      screen.getByText("Choose the location the goods go to."),
    ).toBeInTheDocument();
  });
  it("opens on the order a link names, with its lines, and posts it in one press", async () => {
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");

    // Nothing chosen by hand: the order brought its supplier and its lines.
    expect(await screen.findByText("Jasmine Rice")).toBeInTheDocument();
    expect(supplierHook).toHaveBeenCalledWith("po-1");
    expect(screen.getByLabelText("From")).toHaveValue("partner-1");
    expect(
      screen.getByText(/PO\/2026\/002 expects 1 line/),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(state.postNew.mock.calls[0][0].data.lines).toEqual([
      expect.objectContaining({ source_po_line_id: "pol-1" }),
    ]);
    // The way back is to the order, not to a module the reader never asked for.
    await user.click(
      await screen.findByRole("button", { name: "Back to PO/2026/002" }),
    );
    expect(await screen.findByText("Order po-1")).toBeInTheDocument();
  });

  it("drops the missing-supplier refusal when the order's supplier arrives after the press", async () => {
    // The order link names its supplier a moment after the sheet opens; a
    // press before then is refused, and the refusal must not outlive the
    // supplier that answers it.
    let known = false;
    supplierHook.mockImplementation((orderId: string | null) => ({
      partnerId: orderId && known ? "partner-1" : null,
      isLoading: !known,
      error: null,
    }));
    const user = userEvent.setup();
    const view = renderAt("/warehouse/receive?order=po-1");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );
    expect(await screen.findAllByText("Choose the supplier.")).toHaveLength(1);

    known = true;
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/warehouse/receive?order=po-1"]}>
          <I18nextProvider i18n={i18n}>
            <Routes>
              <Route path="/warehouse/receive" element={<ReceiveGoodsPage />} />
            </Routes>
          </I18nextProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByLabelText("From")).toHaveValue("partner-1"),
    );
    expect(screen.queryByText("Choose the supplier.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("From")).toBeValid();
  });

  it("lets the reader leave a sheet that is only what the order link loaded", async () => {
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    // The supplier and the lines came from the order and are still on it:
    // going back loses nothing, so nothing asks.
    expect(useFormGuardStore.getState().dirtyForm).toBeNull();

    // A count the reader changed is their own work, and leaving loses it.
    fireEvent.change(screen.getByLabelText("How many arrived: Jasmine Rice"), {
      target: { value: "38" },
    });
    await waitFor(() =>
      expect(useFormGuardStore.getState().dirtyForm).not.toBeNull(),
    );
  });

  it("asks before leaving once a supplier was chosen by hand", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    expect(useFormGuardStore.getState().dirtyForm).not.toBeNull();
  });

  it("asks before receiving a surplus past the tolerance, then sends the same press", async () => {
    // Past the tolerance a reader who may receive over it is asked, not
    // refused: the server names the surplus and its order line and writes
    // nothing until the same receipt comes back with the answer.
    const question =
      "Jasmine Rice: receiving 44 is 4 more than the 40 left on order PO/2026/002, line 1. Receive the surplus?";
    state.postNew.mockRejectedValueOnce(
      new AxiosError("Conflict", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 409,
        statusText: "Conflict",
        headers: {},
        config: { headers: {} } as never,
        data: {
          detail: { code: "SURPLUS_NEEDS_CONFIRMATION", message: question },
        },
      }),
    );
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(question);
    // A question is not a failure: nothing under the sheet says it failed.
    expect(
      screen.queryByText("Could not receive the delivery."),
    ).not.toBeInTheDocument();

    await user.click(
      within(dialog).getByRole("button", { name: "Receive the surplus" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(2));
    const [first, second] = state.postNew.mock.calls.map((call) => call[0]);
    expect(first.confirmSurplus).toBe(false);
    expect(second.confirmSurplus).toBe(true);
    // The same press, answered: the server remembers it by its key.
    expect(second.key).toBe(first.key);
    expect(second.data).toEqual(first.data);
    expect(
      await screen.findByText(/PO\/2026\/002 is now received in full/),
    ).toBeInTheDocument();
  });

  describe("numbers typed with a decimal comma", () => {
    afterEach(async () => {
      await act(() => i18n.changeLanguage("en"));
    });

    it("posts the count, the price and the VAT rate in a comma language", async () => {
      await act(() => i18n.changeLanguage("pl"));
      state.taxHandling = "STANDARD";
      state.valueShown = true;
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");
      await screen.findByText("Jasmine Rice");
      const field = (key: "quantityLabel" | "unitPriceLabel" | "vatLabel") =>
        screen.getByLabelText(
          i18n.t(`warehouse:receive.${key}`, { product: "Jasmine Rice" }),
        );
      for (const [key, typed] of [
        ["quantityLabel", "1,5"],
        ["unitPriceLabel", "12,5"],
        ["vatLabel", "23,5"],
      ] as const) {
        await user.clear(field(key));
        await user.type(field(key), typed);
      }
      // The field keeps the reader's mark, with the places the money is
      // written with.
      expect(field("unitPriceLabel")).toHaveValue("12,50");
      expect(field("quantityLabel")).not.toBeInvalid();

      await user.keyboard("{Control>}{Enter}{/Control}");

      await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
      expect(state.postNew.mock.calls[0][0].data.lines[0]).toEqual(
        expect.objectContaining({
          expected_quantity: "1.5",
          unit_price: "12.5",
          tax_rate: "23.5",
        }),
      );
    });

    it("posts a gram and a millilitre price with the places they were saved", async () => {
      await act(() => i18n.changeLanguage("pl"));
      state.valueShown = true;
      ordersHook.mockImplementation((partnerId: string | null) => ({
        orders: partnerId ? [gramAndMlOrder()] : [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      }));
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");
      await screen.findByText("Saffron");

      const price = (product: string) =>
        screen.getByLabelText(
          i18n.t("warehouse:receive.unitPriceLabel", { product }),
        );
      // 0,125 a gram is asked as 125 a kilogram; 0,01998 a millilitre as
      // 19,98 a litre.
      expect(price("Saffron")).toHaveValue("125,00");
      expect(price("Rose Water")).toHaveValue("19,98");

      await user.clear(price("Saffron"));
      await user.type(price("Saffron"), "125,00");
      await user.clear(price("Rose Water"));
      await user.type(price("Rose Water"), "19,98");

      await user.keyboard("{Control>}{Enter}{/Control}");

      await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
      const lines = state.postNew.mock.calls[0][0].data.lines;
      expect(lines[0]).toEqual(
        expect.objectContaining({ unit_price: "0.125" }),
      );
      expect(lines[1]).toEqual(
        expect.objectContaining({ unit_price: "0.01998" }),
      );
    });
  });

  /** The 422 FastAPI answers a line value it cannot read with. */
  function refusedLineValue(...entries: [field: string, msg: string][]) {
    return new AxiosError("Unprocessable", "ERR_BAD_REQUEST", undefined, null, {
      status: 422,
      statusText: "Unprocessable Entity",
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: {
        detail: entries.map(([field, msg]) => ({
          type: "decimal_parsing",
          loc: ["body", "lines", 0, field],
          msg,
        })),
      },
    });
  }

  it("marks the fields a refused line value belongs to, and says it there only", async () => {
    state.taxHandling = "STANDARD";
    state.valueShown = true;
    state.postNew.mockRejectedValueOnce(
      refusedLineValue(
        ["unit_price", "Price is not a number"],
        ["tax_rate", "Rate is not a number"],
      ),
    );
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    const price = screen.getByLabelText("Unit price: Jasmine Rice");
    await waitFor(() => expect(price).toBeInvalid());
    // The currency printed in the field is read with it, before the refusal.
    expect(price).toHaveAccessibleDescription("PLN Price is not a number");
    expect(price).toHaveFocus();
    expect(
      screen.getByLabelText("VAT rate: Jasmine Rice"),
    ).toHaveAccessibleDescription("Rate is not a number");
    expect(screen.getAllByText("Price is not a number")).toHaveLength(1);
    expect(screen.getByLabelText("How many arrived: Jasmine Rice")).toBeValid();

    // Typing in the field answers its refusal; the other one stays.
    await user.type(price, "1");
    expect(price).toBeValid();
    expect(screen.queryByText("Price is not a number")).not.toBeInTheDocument();
    expect(screen.getByText("Rate is not a number")).toBeInTheDocument();
  });

  it("opens the folded fields of a row a draft save was refused on", async () => {
    state.createDraft.mockRejectedValueOnce(
      refusedLineValue(["batch_number", "Lot is too long"]),
    );
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    await user.click(screen.getByRole("button", { name: "Finish later" }));

    await waitFor(() =>
      expect(screen.getByLabelText("Lot")).toHaveAccessibleDescription(
        "Lot is too long",
      ),
    );
    expect(screen.getAllByText("Lot is too long")).toHaveLength(1);
  });

  it("says a refusal under the sheet when no field on it can wear it", async () => {
    // The price columns are folded away: the sentence has nowhere else to go.
    state.postNew.mockRejectedValueOnce(
      refusedLineValue(["unit_price", "Price is not a number"]),
    );
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Price is not a number",
    );
  });

  it("opens the lot and expiry of the row an undated FEFO refusal names, in its own words", async () => {
    // The server's sentence is written for an API client ("send the lot and
    // expiry with the completion"). The page reads the rows the refusal
    // names, opens their lot-and-expiry fields and says which row needs the
    // date, in words a person on this screen can act on.
    state.postNew.mockRejectedValueOnce(
      new AxiosError("Bad Request", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 400,
        statusText: "Bad Request",
        headers: {},
        config: { headers: {} } as never,
        data: {
          detail: {
            code: "RECEIPT_EXPIRY_REQUIRED",
            message:
              "Send the lot and expiry with the completion, or put the date on the line",
            lines: [{ line_id: "x", line_number: 1, product: "Jasmine Rice" }],
          },
        },
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");
    expect(screen.queryByLabelText("Expiry")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    const expiry = await screen.findByLabelText("Expiry");
    expect(expiry).toBeVisible();
    expect(
      screen.getByText(/Expiry date needed for: Jasmine Rice/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/with the completion/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Could not receive the delivery."),
    ).not.toBeInTheDocument();
  });

  it("names the order's open receipt and offers to receive the rest through it", async () => {
    // A short delivery's draft, or a receipt saved for later, speaks for part
    // of what the order owes: received beside it here, the post meets a
    // refusal the sheet does not explain.
    openReceiptsHook.mockImplementation((orderId: string | null) => ({
      receipts:
        orderId === "po-1"
          ? [
              {
                id: "doc-open",
                number: "IN/2026/004",
                type: "IN",
                status: "CONFIRMED",
                created_at: "2026-10-20T08:00:00Z",
              },
            ]
          : [],
      error: null,
      isError: false,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    expect(
      screen.getByText(/PO\/2026\/002 already has an open receipt/),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Receive through IN/2026/004" }),
    );

    expect(
      await screen.findByText("Document doc-open#receive"),
    ).toBeInTheDocument();
  });

  it("says it could not look for the order's open receipts rather than that there are none", async () => {
    const refetch = vi.fn();
    openReceiptsHook.mockReturnValue({
      receipts: [],
      error: new Error("network"),
      isError: true,
      refetch,
    });
    const user = userEvent.setup();
    renderAt("/warehouse/receive?order=po-1");
    await screen.findByText("Jasmine Rice");

    expect(
      screen.getByText(
        "Could not check whether this order already has an open receipt.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps saying what the order got after the order list moves on", async () => {
    // Posting refreshes the supplier's open orders: the one just received in
    // full is no longer among them. The answer on screen is about the
    // receipt that was posted, so it must not change with that list.
    state.postNew.mockImplementation(async () => {
      ordersHook.mockImplementation(() => ({
        orders: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      }));
      return posted();
    });
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");
    await screen.findByText("Jasmine Rice");

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    expect(
      await screen.findByText(/PO\/2026\/002 is now received in full/),
    ).toBeInTheDocument();
    expect(screen.getByText(/40 pcs\. in total/)).toBeInTheDocument();
  });

  it("asks which product an order line typed by hand is, then posts it", async () => {
    const typed = {
      ...order(),
      lines: [
        {
          ...order().lines[0],
          productTemplateId: null,
          name: "Test laptop Dell",
        },
      ],
    };
    ordersHook.mockImplementation((partnerId: string | null) => ({
      orders: partnerId ? [typed] : [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }));
    const user = userEvent.setup();
    renderPage();
    await user.selectOptions(screen.getByLabelText("From"), "partner-1");

    await user.click(
      await screen.findByRole("button", {
        name: "Which product is “Test laptop Dell”?",
      }),
    );
    await user.click(await screen.findByText("Dell laptop"));
    expect(screen.getByText("Product: Dell laptop")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Receive into stock" }),
    );

    await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
    expect(state.postNew.mock.calls[0][0].data.lines).toEqual([
      expect.objectContaining({
        product_template_id: "tpl-dell",
        source_po_line_id: "pol-1",
      }),
    ]);
  });

  describe("goods that came in several lots", () => {
    it("takes each lot on a row of its own, against the one order line", async () => {
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");
      await screen.findByText("Jasmine Rice");

      await user.click(screen.getByRole("button", { name: "Lot and expiry" }));
      await user.type(screen.getByLabelText("Lot"), "L-1");
      await user.click(
        screen.getByRole("button", {
          name: "Add another lot of Jasmine Rice",
        }),
      );

      const [first, second] = screen.getAllByLabelText(
        "How many arrived: Jasmine Rice",
      );
      expect(second).toHaveFocus();
      await user.clear(first);
      await user.type(first, "25");
      await user.type(second, "15");
      await user.type(screen.getAllByLabelText("Lot")[1], "L-2");
      await user.click(
        screen.getByRole("button", { name: "Receive into stock" }),
      );

      await waitFor(() => expect(state.postNew).toHaveBeenCalled());
      expect(state.postNew.mock.calls[0][0].data.lines).toMatchObject([
        {
          batch_number: "L-1",
          expected_quantity: "25",
          source_po_line_id: "pol-1",
        },
        {
          batch_number: "L-2",
          expected_quantity: "15",
          source_po_line_id: "pol-1",
        },
      ]);
    });

    it("asks which date is right for a lot on record, and posts again with the answer", async () => {
      state.postNew.mockRejectedValueOnce(
        new AxiosError("Conflict", "ERR_BAD_REQUEST", undefined, undefined, {
          status: 409,
          statusText: "Conflict",
          headers: {},
          config: { headers: new AxiosHeaders() },
          data: {
            detail: {
              code: "LOT_EXPIRY_CONFLICT",
              message: "Lot L-1 is on record with another date",
              lines: [
                {
                  line_id: "x",
                  line_number: 1,
                  product: "Jasmine Rice",
                  lot_name: "L-1",
                  expiry_date: "2020-05-01",
                  known_expiry_date: "2020-03-01",
                },
              ],
            },
          },
        }),
      );
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");
      await screen.findByText("Jasmine Rice");
      await user.click(screen.getByRole("button", { name: "Lot and expiry" }));
      await user.type(screen.getByLabelText("Lot"), "L-1");
      await user.click(
        screen.getByRole("button", { name: "Receive into stock" }),
      );

      const question = await screen.findByRole("dialog", {
        name: "Which expiry date is right?",
      });
      expect(question).toHaveTextContent(/L-1.*Jasmine Rice.*2020.*2020/);
      await user.click(
        within(question).getByRole("button", { name: /^Keep / }),
      );

      await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(2));
      expect(state.postNew.mock.calls[1][0].data.lines[0]).toMatchObject({
        batch_number: "L-1",
        expiry_date: "2020-03-01",
        rejected_expiry_date: "2020-05-01",
      });
    });
  });

  describe("fields another module adds to the sheet", () => {
    const beforeSubmit = vi.fn();

    /** A customer module with a carrier field and a certificate per line. */
    function registerProbe() {
      function CarrierField({
        data,
      }: {
        data: SlotDataMap["document_form_extra"];
      }) {
        return (
          <>
            <p>
              Carrier panel for {data.documentType} from{" "}
              {data.partnerId ?? "nobody"}, {data.lines.length} lines
            </p>
            <button
              type="button"
              onClick={() => data.setMetaData("slot_probe", { carrier: "DHL" })}
            >
              Carrier DHL
            </button>
          </>
        );
      }
      function CertificateField({
        data,
      }: {
        data: SlotDataMap["document_line_form_extra"];
      }) {
        const { registerBeforeSubmit } = data;
        useEffect(
          () => registerBeforeSubmit(() => beforeSubmit(data.line.name)),
          [registerBeforeSubmit, data.line.name],
        );
        return (
          <label>
            Certificate for {data.line.name}
            <input
              value={String(data.line.metaData.slot_probe?.certificate ?? "")}
              onChange={(event) =>
                data.setMetaData("slot_probe", {
                  certificate: event.target.value,
                })
              }
            />
          </label>
        );
      }
      moduleRegistry.register({
        name: "slot-probe",
        routes: [],
        slots: [
          {
            slot: "document_form_extra",
            component: slotComponent(CarrierField),
          },
          {
            slot: "document_line_form_extra",
            component: slotComponent(CertificateField),
          },
        ],
      });
      vi.spyOn(modulesCtx, "useModules").mockReturnValue({
        enabledModules: ["warehouse", "partners", "slot-probe"],
        isModuleEnabled: () => true,
        isLoading: false,
        refreshModules: vi.fn(),
        focusModule: null,
        hiddenModules: [],
      });
    }

    beforeEach(() => {
      beforeSubmit.mockReset();
      registerProbe();
    });

    it("shows the module's panel and a field on every line, told what the sheet holds", async () => {
      const user = userEvent.setup();
      renderPage();
      expect(
        screen.getByText(/Carrier panel for IN from nobody, 0 lines/),
      ).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText("From"), "partner-1");

      expect(
        await screen.findByText("Certificate for Jasmine Rice"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Carrier panel for IN from partner-1, 1 lines/),
      ).toBeInTheDocument();
    });

    it("puts a module's line field under the line's lot panel, not above it", async () => {
      // It sat in the product cell between the two link-buttons, above the
      // Lot field, so a certificate "for lot L-100" read as a field of the
      // product rather than of the lot typed below it.
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(screen.getByLabelText("From"), "partner-1");
      await user.click(
        await screen.findByRole("button", { name: "Lot and expiry" }),
      );

      const lot = screen.getByLabelText("Lot");
      const field = screen.getByLabelText("Certificate for Jasmine Rice");
      expect(
        lot.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("lets the module save its values before the receipt is sent", async () => {
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(screen.getByLabelText("From"), "partner-1");
      await screen.findByText("Certificate for Jasmine Rice");

      await user.click(
        screen.getByRole("button", { name: "Receive into stock" }),
      );

      await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
      expect(beforeSubmit).toHaveBeenCalledWith("Jasmine Rice");
      expect(beforeSubmit.mock.invocationCallOrder[0]).toBeLessThan(
        state.postNew.mock.invocationCallOrder[0],
      );
    });

    it("sends what the module put on the document and on the line with the receipt", async () => {
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(screen.getByLabelText("From"), "partner-1");

      await user.type(
        await screen.findByLabelText("Certificate for Jasmine Rice"),
        "C-1",
      );
      await user.click(screen.getByRole("button", { name: "Carrier DHL" }));
      expect(screen.getByLabelText("Certificate for Jasmine Rice")).toHaveValue(
        "C-1",
      );
      await user.click(
        screen.getByRole("button", { name: "Receive into stock" }),
      );

      await waitFor(() => expect(state.postNew).toHaveBeenCalledTimes(1));
      const sent = state.postNew.mock.calls[0][0].data;
      expect(sent.meta_data).toEqual({ slot_probe: { carrier: "DHL" } });
      expect(sent.lines[0].meta_data).toEqual({
        slot_probe: { certificate: "C-1" },
      });
    });

    it("sends nothing when the module refuses, and says why", async () => {
      beforeSubmit.mockRejectedValue(
        new ReadableError("Enter the certificate for Jasmine Rice"),
      );
      const user = userEvent.setup();
      renderPage();
      await user.selectOptions(screen.getByLabelText("From"), "partner-1");
      await screen.findByText("Certificate for Jasmine Rice");

      await user.click(
        screen.getByRole("button", { name: "Receive into stock" }),
      );

      expect(
        await screen.findByText("Enter the certificate for Jasmine Rice"),
      ).toBeInTheDocument();
      expect(state.postNew).not.toHaveBeenCalled();
    });
  });

  describe("on a phone", () => {
    beforeEach(() => {
      holdAPhone();
      sessionStorage.clear();
      camera.onCode = null;
      state.assign.mockReset();
      state.createDraft.mockResolvedValue({
        id: "doc-9",
        status: "CONFIRMED",
      });
    });

    it("puts what the order expects above the question the order has answered", async () => {
      renderAt("/warehouse/receive?order=po-1");

      const note = await screen.findByText("PO/2026/002 expects 1 line.");
      const question = screen.getByText("Where do the goods come from?");
      expect(
        note.compareDocumentPosition(question) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("opens the line-by-line card without making a receipt, and Back leaves none", async () => {
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");

      const start = await screen.findByRole("button", receiveLines);
      // The desk sheet's table and its count fields are not on a phone, and
      // the note does not send the reader to lines that are not there.
      expect(
        screen.getByText("PO/2026/002 expects 1 line."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("textbox", { name: /How many arrived/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Receive into stock" }),
      ).not.toBeInTheDocument();

      await user.click(start);

      expect(
        await screen.findByRole("region", { name: "Jasmine Rice" }),
      ).toBeInTheDocument();
      expect(state.createDraft).not.toHaveBeenCalled();
      expect(state.assign).not.toHaveBeenCalled();
      // A reload now would lose the lines, so the card claims no saving.
      expect(
        screen.queryByText("Confirmed lines are saved"),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Back" }));

      expect(screen.getByRole("button", receiveLines)).toBeInTheDocument();
      expect(state.createDraft).not.toHaveBeenCalled();
      expect(screen.queryByText(/Document doc-9/)).not.toBeInTheDocument();
    });

    it("leaves a hardware scan to the counting session once it is open", async () => {
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");
      await user.click(await screen.findByRole("button", receiveLines));
      await screen.findByRole("region", { name: "Jasmine Rice" });

      // Nothing on the sheet has this code: the session says so, and the
      // screen under it does not offer to add the product as well.
      state.search.mockReset().mockResolvedValue([]);
      scanWithHardwareScanner("5909990000001", document.body);

      await waitFor(() => expect(state.search).toHaveBeenCalled());
      expect(await screen.findByText(/5909990000001/)).toBeInTheDocument();
      expect(
        screen.queryByText("You don't have this product yet"),
      ).not.toBeInTheDocument();
      expect(state.search).toHaveBeenCalledTimes(1);
    });

    it("hands a To do delivery to the receiving session, not the desk sheet", async () => {
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");

      await user.click(await screen.findByRole("button", receiveLines));

      // The first confirmed count makes the receipt; its own page opens the
      // receiving session — the camera, the stepper, the location.
      const card = await screen.findByRole("region", {
        name: "Jasmine Rice",
      });
      const count = within(card).getByRole("spinbutton");
      expect(count).toHaveValue(0);
      await user.clear(count);
      await user.type(count, "40");
      await user.click(
        screen.getByRole("button", {
          name: "Correct, finish receiving",
        }),
      );
      expect(
        await screen.findByText("Document doc-9#receive"),
      ).toBeInTheDocument();
      expect(state.createDraft).toHaveBeenCalledTimes(1);
      expect(state.createDraft.mock.calls[0][0].confirm).toBe(true);
      expect(state.createDraft.mock.calls[0][0].data).toEqual(
        expect.objectContaining({
          type: "IN",
          partner_id: "partner-1",
          target_location_id: "loc-1",
          lines: [
            expect.objectContaining({
              source_po_line_id: "pol-1",
              expected_quantity: "40",
            }),
          ],
        }),
      );
      expect(state.postNew).not.toHaveBeenCalled();
      expect(
        JSON.parse(
          sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
        )?.action,
      ).toEqual(
        expect.objectContaining({
          lineIndex: 0,
          quantity: 40,
          code: "",
        }),
      );
      // The delivery becomes the reader's when its receiving starts, after
      // the receipt is confirmed — not before anything was checked.
      expect(state.assign).toHaveBeenCalledWith({
        sourceKind: "document",
        sourceId: "doc-9",
        assigneeId: "user-me",
        onlyIfUnassigned: true,
      });
      expect(state.createDraft.mock.invocationCallOrder[0]).toBeLessThan(
        state.assign.mock.invocationCallOrder[0],
      );
    });

    it("does not warn about the receipt its own start is making", async () => {
      // The receipt is made and confirmed when the first count lands; in
      // between, the order's open receipts include that very receipt, and the
      // warning named it as one to receive through.
      let release: (value: unknown) => void = () => undefined;
      state.createDraft
        .mockReset()
        .mockReturnValue(new Promise((resolve) => (release = resolve)));
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");

      await user.click(await screen.findByRole("button", receiveLines));
      await user.click(
        await screen.findByRole("button", {
          name: "Correct, finish receiving",
        }),
      );
      await confirmMissing(user);
      await waitFor(() => expect(state.createDraft).toHaveBeenCalled());

      expect(openReceiptsHook).toHaveBeenLastCalledWith(null);
      await act(async () => {
        release({ id: "doc-9", status: "CONFIRMED" });
      });
      expect(
        await screen.findByText("Document doc-9#receive"),
      ).toBeInTheDocument();
    });

    it("assigns nothing when the start is refused before anything is sent", async () => {
      state.locationRequests = serveLocations([
        { id: "loc-1", name: "Main Warehouse" },
        { id: "loc-2", name: "Annex" },
      ]);
      renderAt("/warehouse/receive");
      await userEvent.selectOptions(screen.getByLabelText("From"), "partner-1");

      await userEvent.click(await screen.findByRole("button", receiveLines));

      expect(
        await screen.findByText("Choose the location the goods go to."),
      ).toBeInTheDocument();
      expect(state.assign).not.toHaveBeenCalled();
    });

    it("receives a product the order does not list beside the ordered one", async () => {
      // A supplier who still owes an order brings something else on the
      // same truck: the phone takes it in, and the order's lines stay.
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");
      await screen.findByRole("button", receiveLines);

      await user.click(screen.getByRole("button", { name: "Scan" }));
      await waitFor(() => expect(camera.onCode).not.toBeNull());
      // The ordered product is counted on the session, not added again.
      await act(async () => {
        camera.onCode?.("rice-code");
      });
      expect(
        await screen.findByText(
          "Jasmine Rice is on the order: count it once receiving starts.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("spinbutton", { name: /How many arrived/ }),
      ).not.toBeInTheDocument();

      await act(async () => {
        camera.onCode?.("sugar-code");
      });
      const count = await screen.findByRole("spinbutton", {
        name: "How many arrived: Cane Sugar",
      });
      await user.clear(count);
      await user.type(count, "3");

      await user.click(screen.getByRole("button", { name: "Finish" }));
      await user.click(screen.getByRole("button", receiveLines));
      await user.click(
        await screen.findByRole("button", { name: "Correct, next" }),
      );
      await confirmMissing(user);

      expect(
        await screen.findByText("Document doc-9#receive"),
      ).toBeInTheDocument();
      expect(state.createDraft.mock.calls[0][0].data).toEqual(
        expect.objectContaining({
          partner_id: "partner-1",
          lines: [
            expect.objectContaining({
              source_po_line_id: "pol-1",
              expected_quantity: "40",
            }),
            expect.objectContaining({
              product_template_id: "tpl-sugar",
              source_po_line_id: undefined,
              expected_quantity: "3",
            }),
          ],
        }),
      );
      expect(state.createDraft.mock.calls[0][0].confirm).toBe(true);
    });

    it("brings the missing To location into view instead of leaving a dead tap", async () => {
      // The field sits above the sheet's own button; the error announced
      // there is off-screen at the thumb, which reads as a tap that did
      // nothing.
      const scrolled = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
      state.locationRequests = serveLocations([
        { id: "loc-1", name: "Main Warehouse" },
        { id: "loc-2", name: "Annex" },
      ]);
      renderAt("/warehouse/receive");
      await userEvent.selectOptions(screen.getByLabelText("From"), "partner-1");

      const start = await screen.findByRole("button", receiveLines);
      scrolled.mockClear();
      await userEvent.click(start);

      expect(
        await screen.findByText("Choose the location the goods go to."),
      ).toBeInTheDocument();
      expect(screen.getByLabelText("To location")).toHaveFocus();
      expect(scrolled).toHaveBeenCalled();
      expect(state.createDraft).not.toHaveBeenCalled();
    });

    it("stays on the card when the receipt is refused, which leaves no draft", async () => {
      const user = userEvent.setup();
      state.createDraft.mockRejectedValue(new Error("refused"));
      renderAt("/warehouse/receive?order=po-1");

      await user.click(await screen.findByRole("button", receiveLines));
      await user.click(
        await screen.findByRole("button", {
          name: "Correct, finish receiving",
        }),
      );
      await confirmMissing(user);

      expect(
        await screen.findByText(
          "The count was not saved and nothing was received. Try again.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Document doc-9/)).not.toBeInTheDocument();
    });

    it("makes carrying on with the order's open receipt the main action, and still starts another", async () => {
      const receipt = (id: string, number: string, status: string) => ({
        id,
        number,
        type: "IN",
        status,
        created_at: "2026-10-20T08:00:00Z",
      });
      // Newest first, as the server lists them.
      openReceiptsHook.mockImplementation((orderId: string | null) => ({
        receipts: orderId
          ? [
              receipt("doc-draft", "DRAFT-0123456789AF", "DRAFT"),
              receipt("doc-later", "IN/2026/005", "CONFIRMED"),
              receipt("doc-first", "IN/2026/004", "CONFIRMED"),
            ]
          : [],
        error: null,
        isError: false,
        isLoading: false,
        refetch: vi.fn(),
      }));
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");

      const another = await screen.findByRole("button", receiveLines);
      const bar = screen.getByTestId("action-bar");
      expect(
        within(bar).queryByRole("button", receiveLines),
      ).not.toBeInTheDocument();
      expect(another).toBeEnabled();
      await user.click(
        within(bar).getByRole("button", {
          name: "Receive through IN/2026/004",
        }),
      );

      expect(
        await screen.findByText("Document doc-first#receive"),
      ).toBeInTheDocument();
      expect(state.createDraft).not.toHaveBeenCalled();
    });

    it("calls a draft by a label short enough for the bar", async () => {
      openReceiptsHook.mockImplementation((orderId: string | null) => ({
        receipts: orderId
          ? [
              {
                id: "doc-draft",
                number: "DRAFT-0123456789AF",
                type: "IN",
                status: "DRAFT",
                created_at: "2026-10-20T08:00:00Z",
              },
            ]
          : [],
        error: null,
        isError: false,
        isLoading: false,
        refetch: vi.fn(),
      }));
      const user = userEvent.setup();
      renderAt("/warehouse/receive?order=po-1");

      const bar = await screen.findByTestId("action-bar");
      await user.click(
        await within(bar).findByRole("button", { name: "Finish draft 89AF" }),
      );

      expect(await screen.findByText("Document doc-draft")).toBeInTheDocument();
    });

    it("holds the start until the order's open receipts are known", async () => {
      openReceiptsHook.mockImplementation((orderId: string | null) => ({
        receipts: [],
        error: null,
        isError: false,
        isLoading: Boolean(orderId),
        refetch: vi.fn(),
      }));
      renderAt("/warehouse/receive?order=po-1");

      expect(await screen.findByRole("button", receiveLines)).toBeDisabled();
    });

    it("counts goods nobody ordered with the camera and hands them to the session", async () => {
      const user = userEvent.setup();
      ordersHook.mockImplementation(() => ({
        orders: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      }));
      renderAt("/warehouse/receive");

      await user.selectOptions(screen.getByLabelText("From"), "partner-1");

      // No order lists the delivery, and still no desk sheet on a phone.
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Receive into stock" }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Scan" }));
      // The camera is its own chunk, there once the button asked for it.
      await waitFor(() => expect(camera.onCode).not.toBeNull());
      await act(async () => {
        camera.onCode?.("sugar-code");
      });

      const count = await screen.findByRole("spinbutton", {
        name: "How many arrived: Cane Sugar",
      });
      expect(count).toHaveValue(1);
      // A number alone does not say a piece from a kilogram.
      expect(count.parentElement).toHaveTextContent("pcs.");
      // The stepper's buttons step by the unit, which this test does not
      // load; the number typed between them is the same count.
      expect(
        screen.getByRole("button", { name: "Increase" }),
      ).toBeInTheDocument();
      await user.clear(count);
      await user.type(count, "3");

      await user.click(screen.getByRole("button", { name: "Finish" }));
      await user.click(screen.getByRole("button", receiveLines));
      await user.click(
        await screen.findByRole("button", {
          name: "Correct, finish receiving",
        }),
      );

      // The counted goods become a confirmed receipt, and its session puts
      // each one away at its suggested location.
      expect(
        await screen.findByText("Document doc-9#receive"),
      ).toBeInTheDocument();
      expect(state.createDraft.mock.calls[0][0].data).toEqual(
        expect.objectContaining({
          type: "IN",
          partner_id: "partner-1",
          lines: [
            expect.objectContaining({
              product_template_id: "tpl-sugar",
              expected_quantity: "3",
            }),
          ],
        }),
      );
      expect(state.createDraft.mock.calls[0][0].confirm).toBe(true);
    });

    it("lists a camera's supplier code with its lot and date", async () => {
      const user = userEvent.setup();
      ordersHook.mockImplementation(() => ({
        orders: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      }));
      state.search.mockImplementation(async (query: string) =>
        query === "9506000134352"
          ? [
              {
                product_template_id: "tpl-rice",
                name: "Jasmine Rice",
                sku: null,
                barcode: query,
              },
            ]
          : [],
      );
      state.readGs1.mockResolvedValueOnce({
        product_code: "9506000134352",
        batch_number: "LOT-7",
        expiry_date: `${expiryYear}-12-31`,
      });
      renderAt("/warehouse/receive");

      await user.click(screen.getByRole("button", { name: "Scan" }));
      await waitFor(() => expect(camera.onCode).not.toBeNull());
      await act(async () => {
        camera.onCode?.("]d201095060001343521727123110LOT-7");
      });

      const lot = await screen.findByLabelText("Lot");
      expect(lot).toHaveValue("LOT-7");
      expect(screen.getByLabelText("Expiry")).toHaveTextContent(
        String(expiryYear),
      );
      // Cleared to be typed again, the field stays.
      await user.clear(lot);
      expect(screen.getByLabelText("Lot")).toHaveValue("");
    });

    /** The catalogue knows only these codes, each a product of its own. */
    const knowCodes = (codes: Record<string, string>) =>
      state.search.mockImplementation(async (query: string) =>
        codes[query]
          ? [
              {
                product_template_id: `tpl-${query}`,
                item_id: null,
                name: codes[query],
                sku: null,
                barcode: query,
                uom_id: "uom-pcs",
                uom_symbol: "pcs",
              },
            ]
          : [],
      );

    it("starts with a name and the camera in the bar, and no empty list", () => {
      renderPage();

      const names = screen
        .getAllByRole("button")
        .map((button) => button.textContent);
      expect(names.slice(-2)).toEqual(["Enter a name", "Scan"]);
      expect(
        screen.queryByRole("button", receiveLines),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("list", { name: "What arrived" }),
      ).not.toBeInTheDocument();
    });

    it("scans five products over one camera before the supplier or the place is known", async () => {
      const user = userEvent.setup();
      state.locationRequests = serveLocations([
        { id: "loc-1", name: "Main Warehouse" },
        { id: "loc-2", name: "Annex" },
      ]);
      ordersHook.mockReturnValue({
        orders: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      const goods = {
        "111": "Dates",
        "222": "Figs",
        "333": "Plums",
        "444": "Raisins",
        "555": "Walnuts",
      };
      knowCodes(goods);
      renderAt("/warehouse/receive");
      const { dialog, read } = await openCamera();
      expect(within(dialog).getByText("Goods receipt")).toBeInTheDocument();

      for (const [at, [code, name]] of Object.entries(goods).entries()) {
        await read(code);
        // The answer names the last product; the camera under it is the same.
        expect(within(dialog).getByText(name)).toBeInTheDocument();
        expect(within(dialog).getByText("Added to the receipt")).toBeVisible();
        expect(
          within(dialog).getByText(
            at === 0 ? "1 product" : `${at + 1} products`,
          ),
        ).toBeInTheDocument();
        expect(screen.getByRole("dialog")).toBe(dialog);
      }

      await user.click(within(dialog).getByRole("button", { name: "Finish" }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      const list = screen.getByRole("list", { name: "What arrived" });
      for (const name of Object.values(goods)) {
        expect(within(list).getByText(name)).toBeInTheDocument();
      }
      // What was taken in stands above the delivery's own fields.
      expect(
        list.compareDocumentPosition(screen.getByLabelText("From")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      // Only now does the receipt ask who it is from and where it goes.
      const receive = screen.getByRole("button", { name: "Receive 5 lines" });
      await user.click(receive);
      expect(
        await screen.findByText("Choose the location the goods go to."),
      ).toBeInTheDocument();
      expect(state.createDraft).not.toHaveBeenCalled();
      expect(within(list).getAllByText("1 pcs.")).toHaveLength(5);

      await user.selectOptions(screen.getByLabelText("To location"), "loc-2");
      await user.click(receive);
      expect(
        await screen.findByText("Choose the supplier."),
      ).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText("From"), "partner-1");
      await user.click(receive);
      expect(
        await screen.findByRole("region", { name: "Dates" }),
      ).toBeInTheDocument();
    });

    it("keeps the scanned goods beside the order of a supplier chosen later", async () => {
      const user = userEvent.setup();
      renderAt("/warehouse/receive");
      const { read } = await openCamera();
      await read("sugar-code");
      await user.click(screen.getByRole("button", { name: "Finish" }));

      await user.selectOptions(screen.getByLabelText("From"), "partner-1");

      expect(
        await screen.findByRole("button", { name: "Receive 2 lines" }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("list", { name: "What arrived" })).getByText(
          "Cane Sugar",
        ),
      ).toBeInTheDocument();
    });

    it("answers codes in the order they were read, however long a lookup takes", async () => {
      knowCodes({ "111": "Dates", "222": "Figs" });
      const known = state.search.getMockImplementation()!;
      const slow = gate();
      state.search.mockImplementation(async (query: string) => {
        if (query === "111") await slow.promise;
        return known(query);
      });
      renderPage();
      const { dialog, read } = await openCamera();
      await read("111");
      await read("222");
      expect(within(dialog).getByText("Searching…")).toBeInTheDocument();

      slow.open();

      expect(await within(dialog).findByText("2 products")).toBeInTheDocument();
      expect(within(dialog).getByText("Figs")).toBeInTheDocument();
    });

    it("says a product scanned again is on the list, and counts it", async () => {
      renderPage();
      const { dialog, read } = await openCamera();
      await read("sugar-code");
      await read("sugar-code");

      expect(
        within(dialog).getByText("Already on the list: set how many arrived"),
      ).toBeInTheDocument();
      expect(within(dialog).getByText("1 product")).toBeInTheDocument();
    });

    it("takes a scanned product off again, and corrects a row from the list", async () => {
      const user = userEvent.setup();
      knowCodes({ "111": "Dates", "222": "Figs" });
      renderPage();
      const { dialog, read } = await openCamera();
      await read("111");
      await read("222");
      await user.click(
        within(dialog).getByRole("button", { name: "Remove Figs" }),
      );
      expect(within(dialog).getByText("1 product")).toBeInTheDocument();
      expect(within(dialog).queryByText("Figs")).not.toBeInTheDocument();
      await user.click(
        within(dialog).getByRole("button", { name: "Close camera view" }),
      );

      await user.click(screen.getByRole("button", { name: /^Dates/ }));
      const count = within(await screen.findByRole("dialog")).getByRole(
        "spinbutton",
        { name: "How many arrived: Dates" },
      );
      await user.clear(count);
      await user.type(count, "7");
      await user.click(screen.getByRole("button", { name: "Finish" }));

      expect(
        within(screen.getByRole("list", { name: "What arrived" })).getByText(
          "7 pcs.",
        ),
      ).toBeInTheDocument();
    });

    it("creates a product nobody knew over the camera, with its code, lot and date", async () => {
      const user = userEvent.setup();
      state.search.mockResolvedValue([]);
      state.readGs1.mockResolvedValueOnce({
        product_code: "9506000134352",
        batch_number: "LOT-7",
        expiry_date: `${expiryYear}-12-31`,
      });
      vi.mocked(createProductTemplate).mockResolvedValue({
        product_template_id: "tpl-new",
        name: "Apricots",
        sku: null,
        barcode: "9506000134352",
      });
      renderPage();
      const { dialog, read } = await openCamera();
      await read("]d201095060001343521727123110LOT-7");
      const over = within(dialog);
      expect(over.getByText("You don't have this product yet")).toBeVisible();
      expect(over.getByText("Code 9506000134352")).toBeInTheDocument();
      expect(over.getByLabelText("Lot")).toHaveValue("LOT-7");

      // A name is asked for by the field, not refused after the press.
      await user.click(over.getByRole("button", { name: "Add product" }));
      expect(over.getByText("Enter the product's name.")).toBeInTheDocument();
      expect(createProductTemplate).not.toHaveBeenCalled();

      await user.type(over.getByLabelText("Product name"), "Apricots");
      // A code that drifts past while the name is typed changes nothing.
      await read("sugar-code");
      await user.click(over.getByRole("button", { name: "Add product" }));

      expect(await over.findByText("Added to the receipt")).toBeInTheDocument();
      expect(createProductTemplate).toHaveBeenCalledWith(
        "Apricots",
        "uom-pcs",
        { barcode: "9506000134352" },
      );
      expect(over.getByLabelText("Lot")).toHaveValue("LOT-7");
      expect(over.getByText("1 product")).toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBe(dialog);
    });

    it("offers an account that cannot create products only to skip the code", async () => {
      const user = userEvent.setup();
      rights.items = false;
      state.search.mockResolvedValue([]);
      renderPage();
      const { dialog, read } = await openCamera();
      await read("0000");
      const over = within(dialog);
      expect(over.getByText("Code 0000")).toBeInTheDocument();
      expect(over.queryByLabelText("Product name")).not.toBeInTheDocument();
      expect(
        over.queryByRole("button", { name: "Add product" }),
      ).not.toBeInTheDocument();

      await user.click(over.getByRole("button", { name: "Skip" }));

      expect(over.queryByText("Code 0000")).not.toBeInTheDocument();
      expect(over.getByText("Goods receipt")).toBeInTheDocument();
    });

    it("settles a carton over the camera: its product is picked, its count typed", async () => {
      const user = userEvent.setup();
      const carton = "19506000134359";
      state.search.mockImplementation(async (query: string) =>
        query.includes("Rice")
          ? [
              {
                product_template_id: "tpl-rice",
                item_id: null,
                name: "Jasmine Rice",
                sku: null,
                barcode: null,
                uom_id: "uom-1",
                uom_symbol: "pcs",
              },
            ]
          : [],
      );
      state.readGs1.mockResolvedValueOnce({
        product_code: carton,
        batch_number: "CT-7",
        expiry_date: null,
        carton: true,
      });
      renderPage();
      const { dialog, read } = await openCamera();
      await read(`(01)${carton}(10)CT-7`);
      const over = within(dialog);
      expect(over.getByText(/is a carton code/)).toBeInTheDocument();

      await user.type(
        over.getByRole("combobox", { name: "Scan or search a product" }),
        "Rice",
      );
      await user.click(await screen.findByRole("option", { name: /Rice/ }));

      expect(await over.findByText("Set how many arrived")).toBeInTheDocument();
      expect(
        over.getByRole("spinbutton", {
          name: "How many arrived: Jasmine Rice",
        }),
      ).toHaveValue(0);
      expect(over.getByLabelText("Lot")).toHaveValue("CT-7");
    });

    it("asks for the lot a code did not say clearly, over the camera", async () => {
      knowCodes({ "9506000134352": "Dates" });
      state.readGs1.mockResolvedValueOnce({
        product_code: "9506000134352",
        batch_number: null,
        expiry_date: null,
        lot_unclear: true,
      });
      renderPage();
      const { dialog, read } = await openCamera();
      await read("010950600013435210LOT721A");

      expect(within(dialog).getByText("Dates")).toBeInTheDocument();
      expect(
        within(dialog).getByText(i18n.t("warehouse:receive.lotUnclear")),
      ).toBeInTheDocument();
    });

    describe("answers that come back late", () => {
      const NOT_ADDED = /still being added is not on the receipt/;
      let told: ReturnType<typeof vi.spyOn>;
      beforeEach(() => {
        told = vi.spyOn(toast, "info").mockImplementation(() => "");
      });
      afterEach(() => told.mockRestore());

      /** One code whose lookup answers only when the gate opens. */
      const lookSlowly = (code: string) => {
        const known = state.search.getMockImplementation()!;
        const slow = gate();
        state.search.mockImplementation(async (query: string) => {
          if (query === code) await slow.promise;
          return known(query);
        });
        return slow;
      };
      const answerNow = async (slow: ReturnType<typeof gate>) => {
        await act(async () => slow.open());
        await settle();
      };
      /** A product being created, until the gate opens. */
      const createSlowly = (name: string) => {
        const slow = gate();
        vi.mocked(createProductTemplate).mockImplementationOnce(async () => {
          await slow.promise;
          return {
            product_template_id: `tpl-${name}`,
            name,
            sku: null,
            barcode: null,
          };
        });
        return slow;
      };

      it("adds nothing to a closed scanner, says so, and answers the next opening at once", async () => {
        const user = userEvent.setup();
        knowCodes({ "111": "Dates", "222": "Figs" });
        const slow = lookSlowly("111");
        renderPage();
        const first = await openCamera();
        await first.read("111");
        await user.click(
          within(first.dialog).getByRole("button", {
            name: "Close camera view",
          }),
        );
        expect(told).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(NOT_ADDED),
        );

        // The lookup left behind holds nobody up.
        const second = await openCamera();
        await second.read("222");
        const over = within(second.dialog);
        expect(over.getByText("Figs")).toBeInTheDocument();
        expect(over.queryByText("Searching…")).not.toBeInTheDocument();

        await answerNow(slow);
        expect(over.getByText("Figs")).toBeInTheDocument();
        expect(over.getByText("1 product")).toBeInTheDocument();
        await user.click(over.getByRole("button", { name: "Finish" }));
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.queryByText("Dates")).not.toBeInTheDocument();
        expect(told).toHaveBeenCalledTimes(1);
      });

      it("leaves a product created after the scanner closed off the receipt, and says so", async () => {
        const user = userEvent.setup();
        state.search.mockResolvedValue([]);
        const slow = createSlowly("Apricots");
        renderPage();
        const { dialog, read } = await openCamera();
        await read("0000");
        const over = within(dialog);
        await user.type(over.getByLabelText("Product name"), "Apricots");
        await user.click(over.getByRole("button", { name: "Add product" }));
        await user.click(
          over.getByRole("button", { name: "Close camera view" }),
        );

        await answerNow(slow);

        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.queryByText("Apricots")).not.toBeInTheDocument();
        expect(told).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(NOT_ADDED),
        );
      });

      it("leaves a skipped product off the receipt though its creation ends later", async () => {
        const user = userEvent.setup();
        state.search.mockResolvedValue([]);
        const slow = createSlowly("Apricots");
        renderPage();
        const { dialog, read } = await openCamera();
        await read("0000");
        const over = within(dialog);
        await user.type(over.getByLabelText("Product name"), "Apricots");
        await user.click(over.getByRole("button", { name: "Add product" }));
        await user.click(over.getByRole("button", { name: "Skip" }));

        await answerNow(slow);

        expect(over.queryByText("Apricots")).not.toBeInTheDocument();
        expect(over.getByText("Goods receipt")).toBeInTheDocument();
        expect(told).not.toHaveBeenCalled();
      });

      it("still answers the pack read after the skipped one", async () => {
        const user = userEvent.setup();
        knowCodes({ "222": "Figs" });
        const slow = lookSlowly("222");
        renderPage();
        const { dialog, read } = await openCamera();
        await read("0000");
        await read("222");
        const over = within(dialog);
        await user.click(over.getByRole("button", { name: "Skip" }));

        await answerNow(slow);

        expect(over.getByText("Figs")).toBeInTheDocument();
        expect(over.getByText("1 product")).toBeInTheDocument();
      });

      it("says a code that answers while a name is typed was not added", async () => {
        const user = userEvent.setup();
        knowCodes({ "222": "Figs" });
        const slow = lookSlowly("222");
        renderPage();
        const { dialog, read } = await openCamera();
        await read("0000");
        await read("222");
        const over = within(dialog);
        await user.type(over.getByLabelText("Product name"), "Apricots");

        await answerNow(slow);

        expect(over.getByLabelText("Product name")).toHaveValue("Apricots");
        expect(told).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(NOT_ADDED),
        );
      });

      it("keeps a row opened for correcting when a scanner's code answers late", async () => {
        const user = userEvent.setup();
        knowCodes({ "11111111": "Dates", "22222222": "Figs" });
        renderPage();
        const { dialog, read } = await openCamera();
        await read("11111111");
        await user.click(
          within(dialog).getByRole("button", { name: "Finish" }),
        );
        const slow = lookSlowly("22222222");
        scanWithHardwareScanner("22222222");
        // Receiving waits for the product still on its way.
        await waitFor(() =>
          expect(screen.getByRole("button", receiveLines)).toBeDisabled(),
        );

        await user.click(screen.getByRole("button", { name: /^Dates/ }));
        await answerNow(slow);

        const sheet = within(screen.getByRole("dialog"));
        expect(
          sheet.getByRole("spinbutton", { name: "How many arrived: Dates" }),
        ).toBeInTheDocument();
        expect(screen.queryByText("Figs")).not.toBeInTheDocument();
        expect(
          screen.getByRole("button", { ...receiveLines, hidden: true }),
        ).toBeEnabled();
        expect(told).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(NOT_ADDED),
        );
      });

      it("adds nothing a name lookup finds after its sheet was closed", async () => {
        const user = userEvent.setup();
        knowCodes({ sugar: "Cane Sugar" });
        const slow = lookSlowly("sugar");
        renderPage();
        await user.click(screen.getByRole("button", { name: "Enter a name" }));
        await user.type(
          await screen.findByRole("combobox", {
            name: "Scan or search a product",
          }),
          "sugar{Enter}",
        );
        await user.click(
          within(screen.getByRole("dialog")).getByRole("button", {
            name: "Close",
          }),
        );

        await answerNow(slow);

        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.queryByText("Cane Sugar")).not.toBeInTheDocument();
      });
    });

    it("asks anew for a second lot of a product nobody knew", async () => {
      const user = userEvent.setup();
      state.search.mockResolvedValue([]);
      for (const batch of ["LOT-7", "LOT-8"]) {
        state.readGs1.mockResolvedValueOnce({
          product_code: "9506000134352",
          batch_number: batch,
          expiry_date: null,
        });
      }
      vi.mocked(createProductTemplate).mockResolvedValue({
        product_template_id: "tpl-new",
        name: "Apricots",
        sku: null,
        barcode: "9506000134352",
      });
      renderPage();
      const { dialog, read } = await openCamera();
      const over = within(dialog);
      await read("]d2010950600013435210LOT-7");
      expect(over.getByLabelText("Lot")).toHaveValue("LOT-7");

      await read("]d2010950600013435210LOT-8");
      expect(over.getByLabelText("Lot")).toHaveValue("LOT-8");

      await user.type(over.getByLabelText("Product name"), "Apricots");
      await user.click(over.getByRole("button", { name: "Add product" }));
      expect(await over.findByText("Added to the receipt")).toBeInTheDocument();
      expect(over.getByLabelText("Lot")).toHaveValue("LOT-8");
    });

    it("asks anew for a pack of an unknown product that differs only by date", async () => {
      state.search.mockResolvedValue([]);
      const years = [expiryYear, expiryYear + 1];
      for (const year of years) {
        state.readGs1.mockResolvedValueOnce({
          product_code: "9506000134352",
          batch_number: null,
          expiry_date: `${year}-12-31`,
        });
      }
      renderPage();
      const { dialog, read } = await openCamera();

      for (const year of years) {
        await read(`]d2010950600013435217${year % 100}1231`);
        expect(within(dialog).getByLabelText("Expiry")).toHaveTextContent(
          String(year),
        );
      }
    });

    it("adds a product by name, from the bar and again from the list", async () => {
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole("button", { name: "Enter a name" }));
      const field = await screen.findByRole("combobox", {
        name: "Scan or search a product",
      });
      expect(field).toHaveFocus();
      await user.type(field, "sugar");
      await user.click(
        await screen.findByRole("option", { name: /Cane Sugar/ }),
      );
      await user.click(await screen.findByRole("button", { name: "Finish" }));

      expect(
        within(screen.getByRole("list", { name: "What arrived" })).getByRole(
          "button",
          { name: "Enter a name" },
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Receive 1 line" }),
      ).toBeInTheDocument();
    });
  });

  describe("a barcode reader at the desk", () => {
    const FLOUR = "4001234567890";
    const OATS = "4009876543214";

    beforeEach(() => {
      mockWideViewport();
      const names: Record<string, string> = {
        [FLOUR]: "Flour",
        [OATS]: "Oats",
      };
      state.search.mockImplementation(async (code: string) =>
        names[code]
          ? [
              {
                product_template_id: `tpl-${code}`,
                item_id: null,
                name: names[code],
                sku: null,
                barcode: code,
                uom_id: "uom-1",
                uom_symbol: "pcs",
              },
            ]
          : [],
      );
    });

    const scanBox = () =>
      screen.getByRole("combobox", { name: "Scan or search a product" });
    const quantityOf = (name: string) =>
      screen.getByRole("textbox", { name: `How many arrived: ${name}` });
    let reads = 0;
    /**
     * A code typed into whatever has the focus, as the reader types it: each
     * a pull of the trigger of its own, never a double read of the last.
     */
    const read = (code: string) => {
      reads += 1;
      pauseBeforeScan(reads * 400);
      scanIntoField(code, document.activeElement as HTMLInputElement);
    };

    it("adds or counts a product for every code, whatever field has the focus", async () => {
      const user = userEvent.setup();
      renderPage();
      await waitFor(() => expect(scanBox()).toHaveFocus());

      read(FLOUR);
      await waitFor(() => expect(quantityOf("Flour")).toHaveFocus());
      expect(scanBox()).toHaveValue("");

      read(OATS);
      await waitFor(() => expect(quantityOf("Oats")).toHaveFocus());
      expect(quantityOf("Flour")).toHaveValue("1");

      read(OATS);
      await waitFor(() => expect(quantityOf("Oats")).toHaveValue("2"));

      // A typed count stays typed: the next code is not part of it.
      await user.clear(quantityOf("Flour"));
      await user.type(quantityOf("Flour"), "12");
      read(OATS);
      await waitFor(() => expect(quantityOf("Oats")).toHaveValue("3"));
      expect(quantityOf("Flour")).toHaveValue("12");

      await user.click(
        screen.getByRole("button", { name: "Add prices for accounting" }),
      );
      const price = screen.getByRole("textbox", { name: "Unit price: Flour" });
      await user.type(price, "3.50");
      read(FLOUR);
      await waitFor(() => expect(quantityOf("Flour")).toHaveValue("13"));
      expect(price).toHaveValue("3.50");

      const reference = screen.getByLabelText("Supplier's document number");
      await user.type(reference, "WZ 7");
      read(FLOUR);
      await waitFor(() => expect(quantityOf("Flour")).toHaveValue("14"));
      expect(reference).toHaveValue("WZ 7");
    });

    it("keeps the order of codes read faster than the catalogue answers", async () => {
      renderPage();
      await waitFor(() => expect(scanBox()).toHaveFocus());
      const answer = state.search.getMockImplementation()!;
      const slow = gate();
      state.search.mockImplementation(async (code: string) => {
        if (code === FLOUR) await slow.promise;
        return answer(code);
      });

      scanWithHardwareScanner(FLOUR, document.body);
      scanWithHardwareScanner(OATS, document.body);
      await act(async () => slow.open());

      await waitFor(() => expect(quantityOf("Oats")).toHaveFocus());
      expect(
        screen.getAllByRole("textbox", { name: /^How many arrived/ }),
      ).toEqual([quantityOf("Flour"), quantityOf("Oats")]);
    });

    it("offers a code nobody has in the scan field, wherever it was read", async () => {
      renderPage();
      await waitFor(() => expect(scanBox()).toHaveFocus());
      read(FLOUR);
      await waitFor(() => expect(quantityOf("Flour")).toHaveFocus());

      read("5909990000001");

      await waitFor(() => expect(scanBox()).toHaveValue("5909990000001"));
      expect(scanBox()).toHaveFocus();
      expect(quantityOf("Flour")).toHaveValue("1");
      expect(
        await screen.findByTestId("receive-scan-create"),
      ).toBeInTheDocument();
    });
  });
});

describe("ReceiveGoodsPage — an account that cannot post", () => {
  beforeEach(() => {
    rights.write = false;
  });

  it("is told once and is offered no pickers or Post", () => {
    renderPage();

    expect(screen.getByRole("note")).toHaveTextContent(
      "Your account cannot do this",
    );
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute(
      "href",
      "/warehouse/history",
    );
    expect(screen.queryByLabelText("From")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add to stock" }),
    ).not.toBeInTheDocument();
  });
});
