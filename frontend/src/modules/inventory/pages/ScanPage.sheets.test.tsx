import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError } from "axios";
import { toast } from "sonner";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { signInWith, signOut } from "@/test/auth";
import { buildItem } from "@/test/factories/item";
import { labelsApi } from "@/lib/api/labels";
import { useScanStore } from "@/store/scanStore";
import type { LabelScanView } from "@/types";
import ScanPage from "./ScanPage";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  camera: {
    onCodeScanned: null as ((code: string) => void) | null,
    pauseCamera: vi.fn(() => Promise.resolve()),
    resumeCamera: vi.fn(),
    restartCamera: vi.fn(),
    toggleTorch: vi.fn(),
    setIsCameraActive: vi.fn(),
    scannerError: null as string | null,
    isCameraActive: true,
  },
  enabledModules: [] as string[],
  addToShoppingList: vi.fn(),
  addQuantity: vi.fn(),
  lookupProduct: vi.fn(),
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// The organization's enabled modules; a test sets it to say what is switched on.
vi.mock("@/contexts/ModulesContext", () => ({
  useEnabledModulesOptional: () => mocks.enabledModules,
  useFocusModuleOptional: () => null,
}));

vi.mock("@/lib/api/labels", () => ({
  labelsApi: { scan: vi.fn() },
}));

vi.mock("@/modules/shared/lib/productLookup", () => ({
  lookupProductByBarcode: mocks.lookupProduct,
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: ({
    onCodeScanned,
  }: {
    onCodeScanned: (c: string) => void;
  }) => {
    mocks.camera.onCodeScanned = onCodeScanned;
    return {
      scannerError: mocks.camera.scannerError,
      isCameraActive: mocks.camera.isCameraActive,
      isTorchOn: false,
      setIsCameraActive: mocks.camera.setIsCameraActive,
      restartCamera: mocks.camera.restartCamera,
      resumeCamera: mocks.camera.resumeCamera,
      pauseCamera: mocks.camera.pauseCamera,
      toggleTorch: mocks.camera.toggleTorch,
    };
  },
}));

vi.mock("@/module-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/module-sdk")>();
  return { ...actual, useLocationOffer: () => ({ total: 2 }) };
});

vi.mock("@/modules/inventory/hooks/useScanActions", () => ({
  useScanUsePartially: () => vi.fn(),
  useScanAddQuantity: () => ({ mutateAsync: mocks.addQuantity }),
  useScanAddToShoppingList: () => ({
    mutateAsync: mocks.addToShoppingList,
  }),
}));

// The sheets are the page's children with tests of their own; here they are
// the buttons the page wires up, so what the page does with each answer shows.
vi.mock("../components/ScanCameraView", () => ({
  default: (props: {
    onBack: () => void;
    onStartCamera: () => void;
    onRestartCamera: () => void;
    onToggleTorch: () => void;
    onClearStorageContext: () => void;
    onManualCode: (code: string) => void;
    lookupFailure?: {
      code: string;
      message: string;
      onSearch?: () => void;
      onAdd?: () => void;
    } | null;
    onDismissLookupFailure: () => void;
  }) => (
    <div>
      {props.lookupFailure && (
        <div role="alert">
          {props.lookupFailure.code}: {props.lookupFailure.message}
          {props.lookupFailure.onAdd && (
            <button onClick={props.lookupFailure.onAdd}>add product</button>
          )}
          {props.lookupFailure.onSearch && (
            <button onClick={props.lookupFailure.onSearch}>search code</button>
          )}
          <button onClick={props.onDismissLookupFailure}>dismiss</button>
        </div>
      )}
      <button onClick={props.onBack}>back</button>
      <button onClick={props.onStartCamera}>start camera</button>
      <button onClick={props.onClearStorageContext}>clear context</button>
      <button onClick={() => props.onManualCode("LBL-1")}>type code</button>
    </div>
  ),
}));

vi.mock("@/modules/inventory/components/QuickAddModal", () => ({
  default: (props: {
    labelCode: string;
    initialData?: { name?: string };
    onClose: () => void;
    onSuccess: () => void;
  }) => (
    <div role="dialog" aria-label="quick add">
      <span>label {props.labelCode}</span>
      {props.initialData?.name && <span>name {props.initialData.name}</span>}
      <button onClick={props.onClose}>close quick add</button>
      <button onClick={props.onSuccess}>save quick add</button>
    </div>
  ),
}));

vi.mock("@/modules/inventory/components/ProductCard", () => ({
  default: (props: {
    item: { name: string };
    onClose: () => void;
    onEdit: () => void;
  }) => (
    <div role="dialog" aria-label="product card">
      <span>card of {props.item.name}</span>
      <button onClick={props.onClose}>close card</button>
      <button onClick={props.onEdit}>edit record</button>
    </div>
  ),
}));

vi.mock("../components/ItemEditModal", () => ({
  default: (props: { itemId: string; onClose: () => void }) => (
    <div role="dialog" aria-label="edit">
      <span>editing {props.itemId}</span>
      <button onClick={props.onClose}>close edit</button>
    </div>
  ),
}));

vi.mock("../components/ArchivedItemSheet", () => ({
  default: (props: {
    canAddProduct?: boolean;
    onClose: () => void;
    onReuse: () => void;
  }) => (
    <div role="dialog" aria-label="archived">
      <button onClick={props.onClose}>close archived</button>
      {(props.canAddProduct ?? true) && (
        <button onClick={props.onReuse}>reuse label</button>
      )}
    </div>
  ),
}));

vi.mock("../components/StockActionSheet", () => ({
  default: (props: {
    canWrite?: boolean;
    canAddProduct?: boolean;
    onClose: () => void;
    onAdd: () => void;
    onAddOne: (id: string) => void;
    onConsume: (id?: string) => void;
    onAddToShoppingList?: () => void;
    onOpenRecord: (id: string) => void;
    onOpenProduct: (id: string) => void;
  }) => (
    <div role="dialog" aria-label="stock">
      <button onClick={() => props.onOpenRecord("item-1")}>tap record</button>
      <button onClick={() => props.onOpenProduct("template-1")}>
        open product
      </button>
      <button onClick={props.onClose}>close stock</button>
      {(props.canAddProduct ?? props.canWrite) && (
        <button onClick={props.onAdd}>add more</button>
      )}
      <button onClick={() => props.onAddOne("missing")}>add one missing</button>
      {props.canWrite && (
        <button onClick={() => props.onConsume("item-1")}>consume one</button>
      )}
      {props.onAddToShoppingList && (
        <button onClick={props.onAddToShoppingList}>to shopping list</button>
      )}
    </div>
  ),
}));

const item = { id: "item-1", name: "Rice", quantity: 2 };

function scanAnswers(view: Partial<LabelScanView>) {
  vi.mocked(labelsApi.scan).mockResolvedValue({
    label_code: "LBL-1",
    ...view,
  } as unknown as LabelScanView);
}

/** A scan the API answers as "nothing matched this code".
 *
 * `productCode` is what the server says a product would save the code as, or
 * null for a code no product can carry. */
function scanRefusesUnrecognized(productCode: string | null = "LBL-1") {
  vi.mocked(labelsApi.scan).mockRejectedValueOnce(
    new AxiosError("refused", "404", undefined, undefined, {
      status: 404,
      statusText: "",
      data: {
        detail: {
          code: "SCAN_UNRECOGNIZED",
          message: "Nothing matches",
          product_code: productCode,
        },
      },
      headers: {},
      config: {} as never,
    }),
  );
}

// `entries` with a second entry puts the scanner mid-history, as a reader who
// arrived from another screen has it.
function renderPage(entries = ["/"], index = 0) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={entries} initialIndex={index}>
        <ScanPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/**
 * Which sheet a scanned label opens, and what closing each sheet does: every
 * way out hands the camera back, "Edit" swaps the card for the edit
 * form on the scanned record, an archived label can be reused for a new
 * record, and the stock sheet's add and shopping-list actions leave it. A
 * way out that forgets `resumeCamera` leaves the reader in front of a frozen
 * viewfinder.
 */
describe("ScanPage — the sheets a scan opens, and the ways out of them", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabledModules = ["shopping_lists"];
    mocks.camera.scannerError = null;
    mocks.camera.isCameraActive = true;
    signInWith([
      "items:read",
      "items:write",
      "locations:read",
      "shopping_lists:write",
    ]);
    useScanStore.getState().setStorageContext(null);
  });

  afterEach(() => signOut());

  it("opens the card of a scanned record, then its edit form", async () => {
    scanAnswers({ action: "show_quick_actions", item } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    expect(mocks.camera.pauseCamera).toHaveBeenCalled();
    await user.click(
      await screen.findByRole("button", { name: "edit record" }),
    );

    expect(screen.getByText("editing item-1")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "product card" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "close edit" }));
    expect(screen.queryByRole("dialog", { name: "edit" })).toBeNull();
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("hands the camera back when the card closes", async () => {
    scanAnswers({ action: "show_quick_actions", item } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(await screen.findByRole("button", { name: "close card" }));
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("keeps the refusal of a typed code on the page instead of a toast, until the next code or a dismiss", async () => {
    scanRefusesUnrecognized();
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("LBL-1");
    expect(toast.error).not.toHaveBeenCalled();
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers to add an unknown product, with the search beside it, and opens the form on what the catalogue knows", async () => {
    scanRefusesUnrecognized();
    mocks.lookupProduct.mockResolvedValue({
      product_template_id: "template-1",
      name: "Basmati rice",
      brand: "Farm",
      barcode: null,
      sku: null,
      uom_id: null,
      uom_symbol: null,
      image_url: null,
      description: null,
      weight_value: null,
      source: "local",
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    const add = await screen.findByRole("button", { name: "add product" });
    expect(
      screen.getByRole("button", { name: "search code" }),
    ).toBeInTheDocument();

    const pauses = mocks.camera.pauseCamera.mock.calls.length;
    await user.click(add);

    // The sheet owns the camera while it is open, as every other sheet here
    // does; the scan's own pause is not the last one.
    expect(mocks.camera.pauseCamera).toHaveBeenCalledTimes(pauses + 1);
    expect(
      await screen.findByRole("dialog", { name: "quick add" }),
    ).toBeInTheDocument();
    expect(screen.getByText("label LBL-1")).toBeInTheDocument();
    expect(screen.getByText("name Basmati rice")).toBeInTheDocument();
    expect(mocks.lookupProduct).toHaveBeenCalledWith("LBL-1");
  });

  it.each([
    ["knows nothing", null],
    ["fails", new Error("network")],
  ])(
    "still opens the form with the code alone when the lookup %s",
    async (_case, answer) => {
      scanRefusesUnrecognized();
      if (answer === null) {
        mocks.lookupProduct.mockResolvedValue(null);
      } else {
        mocks.lookupProduct.mockRejectedValue(answer);
      }
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole("button", { name: "type code" }));
      await user.click(
        await screen.findByRole("button", { name: "add product" }),
      );

      expect(
        await screen.findByRole("dialog", { name: "quick add" }),
      ).toBeInTheDocument();
      expect(screen.getByText("label LBL-1")).toBeInTheDocument();
      expect(screen.queryByText(/^name /)).toBeNull();
    },
  );

  it("offers add only to a reader who may create products", async () => {
    scanRefusesUnrecognized();
    const user = userEvent.setup();
    const writer = renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    expect(
      await screen.findByRole("button", { name: "add product" }),
    ).toBeInTheDocument();
    writer.unmount();

    signOut();
    signInWith(["items:read"]);
    scanRefusesUnrecognized();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("LBL-1");
    expect(screen.queryByRole("button", { name: "add product" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "search code" }),
    ).toBeInTheDocument();
  });

  it("offers no add to a writer who may not see locations", async () => {
    signInWith(["items:read", "items:write"]);
    scanRefusesUnrecognized("5901234567890");
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    expect(
      await screen.findByRole("button", { name: "search code" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "add product" })).toBeNull();
  });

  it("opens the form on the code the server says a product can save", async () => {
    // The server normalizes a printed code — spaces folded out of an EAN —
    // and the form must carry that form, or the saved row would not be the
    // barcode the camera later reads.
    scanRefusesUnrecognized("5901234567890");
    mocks.lookupProduct.mockResolvedValue(null);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "add product" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "quick add" }),
    ).toBeInTheDocument();
    expect(screen.getByText("label 5901234567890")).toBeInTheDocument();
    expect(mocks.lookupProduct).toHaveBeenCalledWith("5901234567890");
  });

  it("offers no add for a code no product can carry, and keeps the search", async () => {
    scanRefusesUnrecognized(null);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("LBL-1");
    expect(screen.queryByRole("button", { name: "add product" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "search code" }),
    ).toBeInTheDocument();
    expect(mocks.lookupProduct).not.toHaveBeenCalled();
  });

  it("reuses an archived label for a new record, and closes back to the camera", async () => {
    scanAnswers({ action: "show_archived_info", item } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "reuse label" }),
    );
    expect(screen.getByText("label LBL-1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "save quick add" }));
    expect(screen.queryByRole("dialog", { name: "quick add" })).toBeNull();
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("closes an archived label's sheet back to the camera", async () => {
    scanAnswers({ action: "show_archived_info", item } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "close archived" }),
    );
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("takes a blank label into the form, and a second one only renames the label", async () => {
    const blank: LabelScanView = {
      status: "unassigned",
      label_code: "LBL-1",
      message_key: "scan:result.labelReady",
      message_params: {},
      action: "show_quick_add",
    };
    scanAnswers(blank);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    expect(await screen.findByText("label LBL-1")).toBeInTheDocument();

    // Batch mode: the camera keeps reading while the form is open.
    scanAnswers({ ...blank, label_code: "LBL-2" });
    await act(async () => mocks.camera.onCodeScanned?.("LBL-2"));
    expect(await screen.findByText("label LBL-2")).toBeInTheDocument();
    expect(labelsApi.scan).toHaveBeenLastCalledWith("LBL-2");

    await user.click(screen.getByRole("button", { name: "close quick add" }));
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("says a viewer's code belongs to an archived product, not that it is unknown", async () => {
    signInWith(["items:read"]);
    scanAnswers({
      action: "show_quick_add",
      status: "unassigned",
      message_key: "scan:result.foundInHistory",
      message_params: { product: "Basmati rice" },
    } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Basmati rice is archived"),
      ),
    );
  });

  it.each([["items:write"], ["items:read"]])(
    "opens a catalogued product no shelf holds as that product (%s)",
    async (permission) => {
      signInWith(["items:read", permission]);
      scanAnswers({
        action: "show_quick_add",
        status: "unassigned",
        message_key: "scan:result.notInStock",
        message_params: { product: "Rice" },
        stock_summary: {
          total_quantity: 0,
          unit: "",
          template: { name: "Rice" },
          items: [],
        },
      });
      const user = userEvent.setup();
      renderPage();

      await user.click(screen.getByRole("button", { name: "type code" }));

      expect(
        await screen.findByRole("dialog", { name: "stock" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("dialog", { name: "quick add" })).toBeNull();
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  const stockView = {
    action: "show_stock_actions",
    stock_summary: {
      template: { name: "Rice" },
      items: [{ id: "item-1", quantity: 2, expiry_date: null }],
    },
  } as never;

  it("leaves the stock sheet for the form when more is added", async () => {
    scanAnswers(stockView);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(await screen.findByRole("button", { name: "add more" }));
    expect(screen.queryByRole("dialog", { name: "stock" })).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "quick add" }),
    ).toBeInTheDocument();
  });

  it("offers a role that reads no locations the stock, not a new record", async () => {
    signInWith(["items:read", "items:write"]);
    scanAnswers(stockView);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    expect(
      await screen.findByRole("button", { name: "consume one" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "add more" })).toBeNull();
  });

  it("does not offer such a role an archived label for a new product", async () => {
    signInWith(["items:read", "items:write"]);
    scanAnswers({ action: "show_archived_info", item: buildItem() });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));

    expect(
      await screen.findByRole("dialog", { name: "archived" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "reuse label" })).toBeNull();
  });

  it("puts the scanned product on the shopping list and leaves the sheet", async () => {
    scanAnswers(stockView);
    mocks.addToShoppingList.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "to shopping list" }),
    );

    expect(mocks.addToShoppingList).toHaveBeenCalledWith({
      templateName: "Rice",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "stock" })).toBeNull(),
    );
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("offers no shopping-list action to an administrator when the module is off", async () => {
    scanAnswers(stockView);
    mocks.enabledModules = [];
    signOut();
    signInWith([], { role: "admin" });
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await screen.findByRole("dialog", { name: "stock" });
    expect(
      screen.queryByRole("button", { name: "to shopping list" }),
    ).toBeNull();
  });

  it("keeps the stock sheet and says so when the shopping list refuses", async () => {
    scanAnswers(stockView);
    mocks.addToShoppingList.mockRejectedValue(new Error("x"));
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "to shopping list" }),
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Could not add to shopping list",
      ),
    );
    expect(screen.getByRole("dialog", { name: "stock" })).toBeInTheDocument();
  });

  it("reports a record it cannot read and adds nothing for one not on the label", async () => {
    scanAnswers(stockView);
    server.use(
      http.get("/api/v1/items/item-1", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "consume one" }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Error while removing from stock",
      ),
    );

    await user.click(screen.getByRole("button", { name: "add one missing" }));
    expect(mocks.addQuantity).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "close stock" }));
    expect(mocks.camera.resumeCamera).toHaveBeenCalledTimes(1);
  });

  it("opens on everything left when the record holds less than one unit", async () => {
    scanAnswers({
      action: "show_stock_actions",
      stock_summary: {
        template: { name: "Copper wire" },
        items: [{ id: "item-1", quantity: 0.5, expiry_date: null }],
      },
    } as never);
    server.use(
      http.get("/api/v1/items/item-1", () =>
        HttpResponse.json({
          id: "item-1",
          name: "Copper wire",
          quantity: "0.5",
          location_id: "loc-1",
          is_deleted: false,
        }),
      ),
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "consume one" }),
    );

    expect(await screen.findByLabelText("Quantity to remove")).toHaveValue(0.5);

    // A disposal reason picked there goes to discard, as on the product list.
    let discarded: unknown = null;
    server.use(
      http.patch("/api/v1/items/item-1/discard", async ({ request }) => {
        discarded = await request.json();
        return HttpResponse.json({
          id: "item-1",
          name: "Copper wire",
          quantity: "0",
          is_deleted: false,
        });
      }),
    );
    await user.selectOptions(screen.getByLabelText("Reason"), "DAMAGED");
    await user.click(screen.getByRole("button", { name: /^Remove/ }));
    await waitFor(() =>
      expect(discarded).toMatchObject({ quantity: 0.5, reason: "DAMAGED" }),
    );
  });

  it("goes back, starts the camera and drops the scan context from the camera view", async () => {
    useScanStore.getState().setStorageContext({
      id: "loc-1",
      name: "Pantry",
      icon: "📦",
    } as never);
    const user = userEvent.setup();
    renderPage(["/inventory", "/inventory/scan"], 1);

    await user.click(screen.getByRole("button", { name: "back" }));
    expect(mocks.navigate).toHaveBeenCalledWith(-1);
    await user.click(screen.getByRole("button", { name: "start camera" }));
    expect(mocks.camera.setIsCameraActive).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole("button", { name: "clear context" }));
    expect(useScanStore.getState().storageContext).toBeNull();
  });

  it.each([
    ["running", null, true],
    ["blocked", "Camera unavailable", true],
    ["not started", null, false],
  ] as const)(
    "keeps the scanner beneath the phone's module bar with the camera %s",
    (_state, scannerError, isCameraActive) => {
      mocks.camera.scannerError = scannerError;
      mocks.camera.isCameraActive = isCameraActive;
      const { container } = renderPage();

      // The More sheet grows upward from that bar. At the app bar's layer the
      // scanner painted over it and a tap on More looked like nothing. The
      // layer belongs to the page, so it holds in every camera state.
      expect(container.firstElementChild).toHaveClass(
        "z-[calc(var(--z-module-nav)-1)]",
      );
    },
  );

  it("renders the sheet a scan opens outside the scanner's own layer", async () => {
    // A dialog rendered inside the scanner's layer is under the module bar
    // with it, so the bar takes the tap meant for the sheet's footer, where
    // Cancel and Save sit: the sheet looks alive and nothing happens.
    scanAnswers({ action: "show_quick_add", status: "unassigned" });
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(screen.getByRole("button", { name: "type code" }));
    const sheet = await screen.findByRole("dialog", { name: "quick add" });

    expect(container.firstElementChild).toHaveClass(
      "z-[calc(var(--z-module-nav)-1)]",
    );
    expect(container.firstElementChild?.contains(sheet)).toBe(false);
  });

  describe("a record picked in the stock window", () => {
    const stock: Partial<LabelScanView> = {
      action: "show_stock_actions",
      stock_summary: {
        total_quantity: 2,
        unit: "pcs",
        items: [
          { id: "item-1", location: "Pantry", quantity: 2, expiry_date: null },
        ],
      },
    };

    async function tapRecord() {
      scanAnswers(stock);
      const user = userEvent.setup();
      renderPage();
      await user.click(screen.getByRole("button", { name: "type code" }));
      await user.click(
        await screen.findByRole("button", { name: "tap record" }),
      );
      return user;
    }

    beforeEach(() => {
      server.use(
        http.get("*/items/item-1", () =>
          HttpResponse.json(buildItem({ id: "item-1", name: "Rice" })),
        ),
      );
    });

    it("opens its card over the window, and closing it reads the label again", async () => {
      const user = await tapRecord();

      expect(await screen.findByText("card of Rice")).toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "stock" })).toBeInTheDocument();
      expect(labelsApi.scan).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole("button", { name: "close card" }));

      expect(screen.queryByRole("dialog", { name: "product card" })).toBeNull();
      await waitFor(() => expect(labelsApi.scan).toHaveBeenCalledTimes(2));
      expect(screen.getByRole("dialog", { name: "stock" })).toBeInTheDocument();
      expect(mocks.camera.resumeCamera).not.toHaveBeenCalled();
    });

    it("comes back to the window from the card's edit form", async () => {
      const user = await tapRecord();
      await user.click(
        await screen.findByRole("button", { name: "edit record" }),
      );

      expect(screen.getByText("editing item-1")).toBeInTheDocument();
      // The form is no sheet of the stack, so Escape would reach a window
      // left standing under it.
      expect(screen.queryByRole("dialog", { name: "stock" })).toBeNull();
      await user.click(screen.getByRole("button", { name: "close edit" }));

      expect(screen.getByRole("dialog", { name: "stock" })).toBeInTheDocument();
      await waitFor(() => expect(labelsApi.scan).toHaveBeenCalledTimes(2));
      expect(mocks.camera.resumeCamera).not.toHaveBeenCalled();
    });

    it("says why when the record cannot be read, and keeps the window", async () => {
      server.use(
        http.get("*/items/item-1", () =>
          HttpResponse.json(null, { status: 500 }),
        ),
      );
      await tapRecord();

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("dialog", { name: "product card" })).toBeNull();
      expect(screen.getByRole("dialog", { name: "stock" })).toBeInTheDocument();
      expect(mocks.camera.resumeCamera).not.toHaveBeenCalled();
    });
  });

  it("opens a product with no record over the window, and closes back to it", async () => {
    server.use(
      http.get("*/product-templates/template-1", () =>
        HttpResponse.json({
          id: "template-1",
          name: "Gouda",
          organization_id: "org-1",
        }),
      ),
      http.get("*/product-templates/template-1/stock", () =>
        HttpResponse.json({ has_records: false, total_quantity: "0" }),
      ),
    );
    scanAnswers({
      action: "show_quick_add",
      status: "unassigned",
      message_key: "scan:result.notInStock",
      stock_summary: {
        total_quantity: 0,
        unit: "pcs",
        template: { id: "template-1", name: "Gouda" },
        items: [],
      } as LabelScanView["stock_summary"],
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: "type code" }));
    await user.click(
      await screen.findByRole("button", { name: "open product" }),
    );

    expect(await screen.findByText("Gouda")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByText("Gouda")).toBeNull());
    await waitFor(() => expect(labelsApi.scan).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog", { name: "stock" })).toBeInTheDocument();
  });
});
