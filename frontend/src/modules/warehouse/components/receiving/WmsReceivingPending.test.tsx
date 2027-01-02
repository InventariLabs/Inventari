import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import WmsReceivingPending from "./WmsReceivingPending";
import { openedCounts, pendingCameraCode } from "./pendingFirstCount";
import { confirmMissing } from "@/test/confirmMissing";
import { pauseBeforeScan, scanIntoField } from "@/test/scanner";
import {
  withImportedLines,
  type ReceiveDraftLine,
} from "../receive/receiveDraft";
import type { DocumentCreate } from "@/modules/warehouse/types";
import { formatDate } from "@/utils/formatters";
import { addDays, format } from "date-fns";

const state = vi.hoisted(() => ({
  create: vi.fn(),
  assign: vi.fn(),
  wayOutToast: vi.fn(),
  scan: vi.fn(),
  navigate: vi.fn(),
  proposed: null as string | null,
  plannedCode: null as string | null,
  profile: { confirm_shelf_by_scan: false },
  choices: [
    {
      id: "shelf-1",
      path: "Shelf A",
      name: "Shelf A",
      code: "LOC-S1",
      leaf: true,
    },
    {
      id: "shelf-2",
      path: "Shelf B",
      name: "Shelf B",
      code: "LOC-S2",
      leaf: true,
    },
  ],
}));

const toast = vi.hoisted(() => ({
  show: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(toast.show, {
    success: toast.success,
    error: toast.error,
  }),
}));

vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => state.navigate,
}));

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: { user: { id: string } }) => unknown) => {
    const signedIn = { user: { id: "user-me" } };
    return selector ? selector(signedIn) : signedIn;
  },
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({
  useDocument: () => ({
    data: { partner_snapshot: { name: "Supplier" } },
  }),
  useCreateDocument: () => ({ mutateAsync: state.create }),
}));

vi.mock("@/modules/warehouse/hooks/useWorkItems", () => ({
  useAssignWorkItem: () => ({ mutate: state.assign }),
}));

vi.mock("@/modules/warehouse/hooks/useConfirmRefusalToast", () => ({
  useRefusalWayOutToast: () => state.wayOutToast,
}));

vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: () => ({ data: state.profile }),
}));

vi.mock("@/modules/warehouse/hooks/useReceiptPlan", () => ({
  useReceiptPlan: () => ({
    plansByKey: new Map([
      [
        "line-1",
        {
          planned_location_id: "shelf-1",
          planned_location_name: "Shelf A",
          planned_source: "rule",
          planned_rule_match_key: "product_template",
          planned_rule_match_name: "Rice",
          planned_rule_warning: null,
          planned_over_capacity: false,
          planned_capacity_used: null,
          planned_capacity_max: null,
          planned_shelf_fill: null,
          proposed_expiry_date: state.proposed,
          product_code: state.plannedCode,
        },
      ],
      [
        "line-2",
        {
          planned_location_id: "shelf-1",
          planned_location_name: "Shelf A",
          planned_source: "rule",
          planned_rule_match_key: "product_template",
          planned_rule_match_name: "Sugar",
          planned_rule_warning: null,
          planned_over_capacity: false,
          planned_capacity_used: null,
          planned_capacity_max: null,
          planned_shelf_fill: null,
          proposed_expiry_date: null,
        },
      ],
    ]),
    isFetching: false,
    error: null,
  }),
}));

// A product code is not a location label.
vi.mock("@/module-sdk", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  labelsApi: { scan: () => Promise.reject(new Error("not a label")) },
}));

vi.mock("./useLineLocations", () => ({
  useLineLocations: () => ({
    choices: state.choices,
    tree: { isError: false, error: null, refetch: vi.fn() },
  }),
}));

vi.mock("@/modules/warehouse/components/receive/findScannedProduct", () => ({
  findScannedProduct: (code: string) => state.scan(code),
}));

vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({
    data: [],
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: () => ({
    scannerError: null,
    isCameraActive: false,
    isCameraRunning: false,
    setIsCameraActive: vi.fn(),
    restartCamera: vi.fn(),
    startCamera: vi.fn(),
    resumeCamera: vi.fn(),
    pauseCamera: vi.fn(),
    toggleTorch: vi.fn(),
    isTorchOn: false,
  }),
}));

function draft(overrides: Partial<ReceiveDraftLine> = {}): ReceiveDraftLine {
  return {
    key: "line-1",
    itemId: null,
    productTemplateId: "tpl-rice",
    name: "Rice",
    sku: null,
    barcode: null,
    uomId: "uom-1",
    uomSymbol: "pcs",
    ordered: null,
    quantity: "3",
    targetLocationId: null,
    batchNumber: "",
    expiryDate: "",
    unitPrice: "",
    taxRate: "",
    sourcePoLineId: null,
    chosenProductName: null,
    heldQuantity: "",
    heldCode: "DAMAGE",
    ...overrides,
  };
}

const payload: DocumentCreate = { type: "IN", lines: [] };

function renderPending(
  lines = [draft()],
  onClose = vi.fn(),
  buildPayload = vi.fn((): DocumentCreate => payload),
) {
  return render(
    <WmsReceivingPending
      lines={lines}
      partnerId="partner-1"
      partnerName="Supplier"
      targetLocationId="loc-1"
      buildPayload={buildPayload}
      onClose={onClose}
    />,
  );
}

beforeEach(() => {
  state.create.mockReset().mockResolvedValue({ id: "doc-9" });
  state.assign.mockReset();
  state.wayOutToast.mockReset().mockReturnValue(false);
  state.navigate.mockReset();
  state.scan.mockReset().mockImplementation(async (code: string) => ({
    code,
    product: null,
    lot: undefined,
    carton: false,
  }));
  state.proposed = null;
  state.plannedCode = null;
  state.profile.confirm_shelf_by_scan = false;
  toast.show.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

describe("WmsReceivingPending", () => {
  it("opens the card without creating a receipt, and Back leaves none", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderPending([draft()], onClose);

    expect(
      await screen.findByRole("region", { name: "Rice" }),
    ).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(state.create).not.toHaveBeenCalled();
  });

  it("shows the code to scan of a line filled from an order", async () => {
    state.plannedCode = "RICE-1";
    renderPending();

    const card = await screen.findByRole("region", { name: "Rice" });
    expect(within(card).getByText("RICE-1")).toBeInTheDocument();
  });

  it("creates and confirms the receipt only when the first count is confirmed", async () => {
    const user = userEvent.setup();
    renderPending();
    const card = await screen.findByRole("region", { name: "Rice" });
    // Typed on the sheet already: confirming it untouched receives it.
    expect(within(card).getByRole("spinbutton")).toHaveValue(3);

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );

    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({
        data: payload,
        confirm: true,
      }),
    );
    expect(state.assign).toHaveBeenCalledWith({
      sourceKind: "document",
      sourceId: "doc-9",
      assigneeId: "user-me",
      onlyIfUnassigned: true,
    });
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
    ) as { action: { lineIndex: number; quantity: number; code: string } };
    expect(stored.action).toEqual(
      expect.objectContaining({ lineIndex: 0, quantity: 3, code: "" }),
    );
    expect(state.navigate).toHaveBeenCalledWith(
      "/warehouse/documents/doc-9#receive",
      { replace: true },
    );
  });

  it("asks before nothing counted on the only line makes and ends a receipt", async () => {
    const user = userEvent.setup();
    renderPending([draft({ sourcePoLineId: "po-line-1" })]);
    const finish = await screen.findByRole("button", {
      name: "Correct, finish receiving",
    });

    await user.click(finish);
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Keep receiving",
      }),
    );
    expect(state.create).not.toHaveBeenCalled();

    await user.click(finish);
    await confirmMissing(user);
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
  });

  it("hands the first count over to a receipt that waits for approval, and keeps none of it", async () => {
    sessionStorage.clear();
    state.create.mockResolvedValue({
      id: "doc-9",
      status: "PENDING_APPROVAL",
    });
    const user = userEvent.setup();
    renderPending();
    const card = await screen.findByRole("region", { name: "Rice" });
    const count = within(card).getByRole("spinbutton");
    await user.clear(count);
    await user.type(count, "2");
    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );

    // No "#receive": the approval would open the receiving by itself.
    await waitFor(() =>
      expect(state.navigate.mock.calls).toEqual([
        [
          "/warehouse/documents/doc-9",
          {
            replace: true,
            state: {
              unsavedCount: { product: "Rice", quantity: 2, unit: "pcs" },
            },
          },
        ],
      ]),
    );
    expect(
      sessionStorage.getItem("wms-receiving-first-count:doc-9"),
    ).toBeNull();
  });

  it.each([
    ["the product has no code", "line-1"],
    ["the plan has not answered", "line-unplanned"],
  ])(
    "does not offer an imported row's unknown barcode when %s",
    async (_case, key) => {
      const [imported] = withImportedLines(
        [],
        [
          {
            id: "import-1",
            name: "Rice",
            barcode: "5909999999999",
            quantity: "3",
            product_template_id: "tpl-rice",
          },
        ],
      ).lines;
      renderPending([{ ...imported, key }]);

      await screen.findByRole("region", { name: "Rice" });
      expect(screen.queryByText("5909999999999")).not.toBeInTheDocument();
    },
  );

  it.each([
    ["barcode", { barcode: "5901234123457", sku: "RICE-1" }, "5901234123457"],
    ["SKU", { sku: "RICE-1" }, "RICE-1"],
  ])(
    "shows the picked product's %s while the plan has not answered",
    async (_case, codes, shown) => {
      renderPending([draft({ key: "line-unplanned", ...codes })]);

      const card = await screen.findByRole("region", { name: "Rice" });
      expect(within(card).getByText(shown)).toBeInTheDocument();
    },
  );

  it("shows the date the product card proposes for the first count and sends it", async () => {
    const proposed = format(addDays(new Date(), 730), "yyyy-MM-dd");
    state.proposed = proposed;
    const user = userEvent.setup();
    renderPending();
    const card = await screen.findByRole("region", { name: "Rice" });

    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(proposed));
    expect(
      within(card).getByText(/suggested from the product's shelf life/i),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
    ) as {
      action: { tracking?: { expiry_date?: string } };
    };
    expect(stored.action.tracking).toEqual(
      expect.objectContaining({
        expiry_date: proposed,
        expiry_suggested: true,
      }),
    );
  });

  it("keeps the suggested date marked as a suggestion for a typed lot on the first count", async () => {
    const proposed = format(addDays(new Date(), 730), "yyyy-MM-dd");
    state.proposed = proposed;
    const user = userEvent.setup();
    renderPending();
    const card = await screen.findByRole("region", { name: "Rice" });

    await user.type(within(card).getByLabelText("Lot"), "B-7");
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(proposed));
    expect(
      within(card).getByText(/suggested from the product's shelf life/i),
    ).toBeInTheDocument();
    expect(
      within(card).getByText(/already on record, this date is not used/i),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
    ) as {
      action: {
        tracking?: {
          batch_number?: string;
          expiry_date?: string | null;
          expiry_suggested?: boolean;
        };
      };
    };
    expect(stored.action.tracking).toEqual(
      expect.objectContaining({
        batch_number: "B-7",
        expiry_date: proposed,
        expiry_suggested: true,
      }),
    );
  });

  it("keeps the suggested date for a scanned new lot and saves the scan", async () => {
    const proposed = format(addDays(new Date(), 730), "yyyy-MM-dd");
    state.proposed = proposed;
    const newLot = {
      code: "9506000134352",
      product: {
        product_template_id: "tpl-rice",
        name: "Rice",
        sku: null,
        barcode: "9506000134352",
        uom_id: "uom-1",
        uom_symbol: "pcs",
        is_stub: false,
      },
      lot: { batchNumber: "LOT-7", expiryDate: "", lotKnown: false },
      carton: false,
    };
    state.scan.mockResolvedValueOnce(newLot);
    const user = userEvent.setup();
    renderPending();
    const card = await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole("textbox", { name: "Scan any product" });
    await user.type(field, "9506000134352{Enter}");

    await waitFor(() =>
      expect(within(card).getByLabelText("Lot")).toHaveValue("LOT-7"),
    );
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent(formatDate(proposed));
    expect(
      within(card).getByText(/suggested from the product's shelf life/i),
    ).toBeInTheDocument();
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-scans:doc-9") ?? "null",
    ) as { codes: string[] };
    expect(stored.codes).toEqual(["9506000134352"]);
  });

  it("drops the suggested date for a scanned lot already on record and saves the scan", async () => {
    const proposed = format(addDays(new Date(), 730), "yyyy-MM-dd");
    state.proposed = proposed;
    state.scan.mockResolvedValue({
      code: "9506000134352",
      product: {
        product_template_id: "tpl-rice",
        name: "Rice",
        sku: null,
        barcode: "9506000134352",
        uom_id: "uom-1",
        uom_symbol: "pcs",
        is_stub: false,
      },
      lot: { batchNumber: "LOT-7", expiryDate: "", lotKnown: true },
      carton: false,
    });
    const user = userEvent.setup();
    renderPending();
    const card = await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole("textbox", { name: "Scan any product" });
    await user.type(field, "9506000134352{Enter}");

    await waitFor(() =>
      expect(within(card).getByLabelText("Lot")).toHaveValue("LOT-7"),
    );
    expect(
      within(card).getByRole("combobox", { name: "Expiry date" }),
    ).toHaveTextContent("No date");
    expect(
      within(card).queryByText(/suggested from the product's shelf life/i),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-scans:doc-9") ?? "null",
    ) as { codes: string[] };
    expect(stored.codes).toEqual(["9506000134352"]);
  });

  it("asks for the shelf label before the first count and carries it to the session", async () => {
    state.profile.confirm_shelf_by_scan = true;
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });
    expect(
      screen.getByText("Scan the location to confirm"),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    expect(state.create).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Scan the location first"),
    );

    const field = screen.getByRole("textbox", { name: "Scan any product" });
    await user.type(field, "LOC-S1{Enter}");
    expect(await screen.findByText("Location confirmed")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
    ) as { action: { shelfCode: string; shelfId: string } };
    expect(stored.action).toEqual(
      expect.objectContaining({ shelfCode: "LOC-S1", shelfId: "shelf-1" }),
    );
  });

  it("says when a scanned product is on no line, and makes no receipt", async () => {
    state.scan.mockImplementation(async (code: string) =>
      code === "sugar"
        ? {
            code,
            product: {
              product_template_id: "tpl-sugar",
              name: "Sugar",
              sku: null,
              barcode: code,
              uom_id: "uom-1",
              uom_symbol: "pcs",
              is_stub: false,
            },
            lot: undefined,
            carton: false,
          }
        : {
            code,
            product: {
              product_template_id: "tpl-other",
              name: "Other",
              sku: null,
              barcode: code,
              uom_id: "uom-1",
              uom_symbol: "pcs",
              is_stub: false,
            },
            lot: undefined,
            carton: false,
          },
    );
    const user = userEvent.setup();
    renderPending([
      draft(),
      draft({ key: "line-2", productTemplateId: "tpl-sugar", name: "Sugar" }),
    ]);
    await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole("textbox", { name: "Scan any product" });

    await user.type(field, "unknown{Enter}");
    expect(
      await screen.findByText(/Other is not on this delivery/),
    ).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();
  });

  const sugarRead = {
    code: "sugar",
    product: {
      product_template_id: "tpl-sugar",
      name: "Sugar",
      sku: null,
      barcode: "sugar",
      uom_id: "uom-1",
      uom_symbol: "pcs",
      is_stub: false,
    },
    lot: undefined,
    carton: false,
  };
  const withSugar = () => [
    draft(),
    draft({ key: "line-2", productTemplateId: "tpl-sugar", name: "Sugar" }),
  ];
  const keptScans = () =>
    (
      JSON.parse(
        sessionStorage.getItem("wms-receiving-first-scans:doc-9") ?? "null",
      ) as { codes: string[] } | null
    )?.codes;

  it("saves the first scan of an expected product and every scan read while the receipt is made", async () => {
    sessionStorage.clear();
    state.scan.mockResolvedValue(sugarRead);
    let made: (value: { id: string }) => void = () => undefined;
    state.create.mockReturnValue(
      new Promise<{ id: string }>((resolve) => {
        made = resolve;
      }),
    );
    renderPending(withSugar());
    await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Scan any product",
    });

    scanIntoField("sugar", field);
    pauseBeforeScan(400);
    scanIntoField("sugar", field);
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    made({ id: "doc-9" });

    await waitFor(() => expect(keptScans()).toEqual(["sugar", "sugar"]));
    expect(state.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the camera open and the code it read last", true, "sugar"],
    ["no camera when a hardware scanner made the receipt", false, null],
  ])("hands the session %s", async (_case, withCamera, code) => {
    sessionStorage.clear();
    state.scan.mockResolvedValue(sugarRead);
    renderPending(withSugar());
    await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Scan any product",
    });
    if (withCamera) {
      await userEvent.click(screen.getByRole("button", { name: "Scan" }));
    }

    scanIntoField("sugar", field);

    await waitFor(() => expect(state.navigate).toHaveBeenCalled());
    expect(pendingCameraCode("doc-9")).toBe(code);
  });

  it("keeps no scan and makes no second receipt when the first waits for approval", async () => {
    sessionStorage.clear();
    state.scan.mockResolvedValue(sugarRead);
    let made: (document: object) => void = () => undefined;
    state.create.mockReturnValue(
      new Promise((resolve) => {
        made = resolve;
      }),
    );
    renderPending(withSugar());
    await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Scan any product",
    });

    scanIntoField("sugar", field);
    pauseBeforeScan(400);
    scanIntoField("sugar", field);
    await waitFor(() => expect(state.create).toHaveBeenCalled());
    made({ id: "doc-9", status: "PENDING_APPROVAL" });

    await waitFor(() => expect(state.navigate).toHaveBeenCalled());
    expect(state.navigate).toHaveBeenCalledWith("/warehouse/documents/doc-9", {
      replace: true,
      state: { unsavedCount: { product: "Sugar" } },
    });
    // The second scan has had its turn once the queue is through.
    await act(async () => {});
    expect(state.scan).toHaveBeenCalledTimes(1);
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(keptScans()).toBeUndefined();
  });

  it("does not offer to finish without the rest while a card holds a count", async () => {
    const ordered = draft({
      key: "ordered",
      name: "Flour",
      sourcePoLineId: "po-line-1",
    });
    const view = renderPending([ordered]);
    await screen.findByRole("region", { name: "Flour" });
    const finish = { name: /The rest did not come/ };
    expect(screen.getByRole("button", finish)).toBeInTheDocument();
    view.unmount();

    // Beside goods counted on the sheet, closing would put those away too.
    renderPending([ordered, draft()]);
    await screen.findByRole("region", { name: "Flour" });
    expect(screen.queryByRole("button", finish)).toBeNull();
  });

  it("starts a line an order stands behind at zero", async () => {
    renderPending([draft({ sourcePoLineId: "po-line-1" })]);
    const card = await screen.findByRole("region", { name: "Rice" });
    expect(within(card).getByRole("spinbutton")).toHaveValue(0);
  });

  it("hands a count corrected on the card to the receipt a scan makes", async () => {
    sessionStorage.clear();
    state.scan.mockResolvedValue(sugarRead);
    const user = userEvent.setup();
    renderPending(withSugar());
    const card = await screen.findByRole("region", { name: "Rice" });
    await user.click(within(card).getByRole("button", { name: "Decrease" }));

    await user.type(
      screen.getByRole("textbox", { name: "Scan any product" }),
      "sugar{Enter}",
    );

    await waitFor(() => expect(keptScans()).toEqual(["sugar"]));
    expect(openedCounts("doc-9")).toEqual([2, null]);
  });

  it("counts no scan before the shelf label, and sends the label first", async () => {
    sessionStorage.clear();
    state.profile.confirm_shelf_by_scan = true;
    state.scan.mockResolvedValue(sugarRead);
    const user = userEvent.setup();
    renderPending(withSugar());
    await screen.findByRole("region", { name: "Rice" });
    const field = screen.getByRole("textbox", { name: "Scan any product" });

    await user.type(field, "sugar{Enter}");
    expect(
      await screen.findByText(/Scan the location first/),
    ).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();

    await user.type(
      screen.getByRole("textbox", { name: "Scan any product" }),
      "LOC-S1{Enter}",
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    await user.type(
      screen.getByRole("textbox", { name: "Scan any product" }),
      "sugar{Enter}",
    );

    await waitFor(() => expect(keptScans()).toEqual(["LOC-S1", "sugar"]));
  });

  it("records a carton's line and count as the first count", async () => {
    state.scan.mockResolvedValue({
      code: "CARTON-1",
      product: null,
      lot: {
        batchNumber: "L-7",
        expiryDate: `${new Date().getFullYear() + 1}-12-31`,
      },
      carton: true,
    });
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });

    const field = screen.getByRole("textbox", { name: "Scan any product" });
    await user.type(field, "CARTON-1{Enter}");

    const carton = await screen.findByRole("dialog", { name: "Carton code" });
    await user.click(within(carton).getByRole("button", { name: /^Rice/ }));
    const count = await screen.findByRole("dialog", {
      name: "Record received quantity",
    });
    const quantity = within(count).getByLabelText("Final received quantity");
    await user.clear(quantity);
    await user.type(quantity, "4");
    await user.click(within(count).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(state.create).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
    ) as {
      action: { quantity: number; tracking: { batch_number: string } };
    };
    expect(stored.action.quantity).toBe(4);
    expect(stored.action.tracking).toEqual(
      expect.objectContaining({ batch_number: "L-7" }),
    );
  });

  it("writes what the first count holds back on the receipt it creates", async () => {
    const user = userEvent.setup();
    const build = vi.fn((): DocumentCreate => ({
      type: "IN",
      lines: [{ product_template_id: "tpl-rice", expected_quantity: "3" }],
    }));
    renderPending([draft()], vi.fn(), build);
    const card = await screen.findByRole("region", { name: "Rice" });
    const count = within(card).getByRole("spinbutton", {
      name: "How many of Rice arrived",
    });
    await user.clear(count);
    await user.type(count, "3");
    await user.click(
      screen.getByRole("button", { name: "Some of it is damaged or on hold" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Record received quantity",
    });
    await user.type(within(sheet).getByTestId("short-receive-held"), "1");

    await user.click(within(sheet).getByRole("button", { name: /Confirm/ }));

    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    expect(state.create.mock.calls[0][0].data.lines[0]).toEqual(
      expect.objectContaining({
        held_quantity: 1,
        discrepancy_code: "DAMAGE",
      }),
    );
  });

  it("keeps the held answer typed when the receipt could not be created, and sends it again", async () => {
    state.create.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    const build = vi.fn((): DocumentCreate => ({
      type: "IN",
      lines: [{ product_template_id: "tpl-rice", expected_quantity: "3" }],
    }));
    renderPending([draft()], vi.fn(), build);
    await screen.findByRole("region", { name: "Rice" });
    await user.click(
      screen.getByRole("button", { name: "Some of it is damaged or on hold" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", { name: "Record received quantity" }),
    );
    const held = sheet.getByTestId("short-receive-held");
    await user.clear(held);
    await user.type(held, "2");
    await user.click(sheet.getByRole("button", { name: /Confirm/ }));

    expect(await sheet.findByRole("alert")).toHaveTextContent(
      "The count was not saved and nothing was received. Try again.",
    );
    expect(held).toHaveValue(2);

    await user.click(sheet.getByRole("button", { name: /Confirm/ }));
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
    expect(state.create.mock.calls[1][0].data.lines[0]).toEqual(
      expect.objectContaining({ held_quantity: 2, discrepancy_code: "DAMAGE" }),
    );
  });

  it("asks for the shelf label before the held sheet opens", async () => {
    state.profile.confirm_shelf_by_scan = true;
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });
    await user.click(
      screen.getByRole("button", { name: "Some of it is damaged or on hold" }),
    );
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Shelf A"),
    );
    expect(
      screen.queryByRole("dialog", { name: "Record received quantity" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the typed lots open when the save fails, and saves them on the next press", async () => {
    sessionStorage.clear();
    state.create.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });
    await user.click(screen.getByRole("button", { name: "Several lots" }));
    const sheet = await screen.findByRole("dialog", {
      name: "Lots in this delivery",
    });
    const [first, second] = within(sheet).getAllByRole("group");
    await user.type(within(first).getByLabelText("Lot"), "A-1");
    const firstCount = within(first).getByRole("spinbutton");
    await user.clear(firstCount);
    await user.type(firstCount, "2");
    await user.type(within(second).getByLabelText("Lot"), "B-2");
    await user.type(within(second).getByRole("spinbutton"), "1");
    const receive = within(sheet).getByRole("button", { name: "Receive" });

    await user.click(receive);

    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "The count was not saved and nothing was received. Try again.",
    );
    expect(within(first).getByLabelText("Lot")).toHaveValue("A-1");
    expect(firstCount).toHaveValue(2);
    expect(within(second).getByLabelText("Lot")).toHaveValue("B-2");

    await user.click(receive);

    await waitFor(() => expect(state.navigate).toHaveBeenCalled());
    const stored = JSON.parse(
      sessionStorage.getItem("wms-receiving-first-count:doc-9") ?? "null",
    ) as {
      action: { quantity: number; tracking: { parts: object[] } };
    };
    expect(stored.action.quantity).toBe(3);
    expect(stored.action.tracking.parts).toEqual([
      expect.objectContaining({ batch_number: "A-1", quantity: "2" }),
      expect.objectContaining({ batch_number: "B-2", quantity: "1" }),
    ]);
  });

  it("keeps the held goods' count open when the save fails, and does not carry the error into a reopened sheet", async () => {
    state.create.mockRejectedValue(new Error("down"));
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });
    const open = { name: "Some of it is damaged or on hold" };
    await user.click(screen.getByRole("button", open));
    const sheet = await screen.findByRole("dialog", {
      name: "Record received quantity",
    });
    await user.type(within(sheet).getByTestId("short-receive-held"), "1");

    await user.click(within(sheet).getByRole("button", { name: /Confirm/ }));

    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "The count was not saved and nothing was received. Try again.",
    );
    expect(within(sheet).getByTestId("short-receive-held")).toHaveValue(1);

    await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", open));
    const reopened = await screen.findByRole("dialog", {
      name: "Record received quantity",
    });
    expect(within(reopened).queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["Several lots", "Lots in this delivery", "Receive"],
    ["Some of it is damaged or on hold", "Record received quantity", "Confirm"],
  ])(
    "does not close '%s' while it is being saved, so a failure finds the typed count",
    async (opener, name, confirm) => {
      let fail: (reason: Error) => void = () => {};
      state.create.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      );
      const user = userEvent.setup();
      renderPending();
      await screen.findByRole("region", { name: "Rice" });
      await user.click(screen.getByRole("button", { name: opener }));
      const sheet = await screen.findByRole("dialog", { name });
      for (const count of within(sheet).getAllByRole("spinbutton")) {
        await user.clear(count);
        await user.type(count, "2");
      }

      await user.click(within(sheet).getByRole("button", { name: confirm }));
      await waitFor(() => expect(state.create).toHaveBeenCalled());
      const close = within(sheet).queryByRole("button", { name: "Close" });
      if (close) await user.click(close);
      await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
      await user.click(sheet.parentElement as HTMLElement);
      await user.keyboard("{Escape}");
      await act(async () => fail(new Error("down")));

      const kept = screen.getByRole("dialog", { name });
      expect(within(kept).getByRole("alert")).toHaveTextContent(
        "The count was not saved and nothing was received. Try again.",
      );
      for (const count of within(kept).getAllByRole("spinbutton")) {
        expect(count).toHaveValue(2);
      }

      // The save is over, so the sheet closes again.
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name })).not.toBeInTheDocument();
    },
  );

  it("says why a receipt could not be created and stays on the card", async () => {
    state.create.mockRejectedValue(new Error("down"));
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );

    expect(
      await screen.findByText(
        "The count was not saved and nothing was received. Try again.",
      ),
    ).toBeInTheDocument();
    expect(state.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Rice" })).toBeInTheDocument();
  });

  it("leaves a refusal that comes with a way out to its toast", async () => {
    const refusal = new Error("refused");
    state.create.mockRejectedValue(refusal);
    state.wayOutToast.mockReturnValue(true);
    const user = userEvent.setup();
    renderPending();
    await screen.findByRole("region", { name: "Rice" });

    await user.click(
      screen.getByRole("button", { name: "Correct, finish receiving" }),
    );

    await waitFor(() =>
      expect(state.wayOutToast).toHaveBeenCalledWith(
        refusal,
        "The count was not saved and nothing was received. Try again.",
      ),
    );
    await act(async () => {});
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(state.navigate).not.toHaveBeenCalled();
  });
});
