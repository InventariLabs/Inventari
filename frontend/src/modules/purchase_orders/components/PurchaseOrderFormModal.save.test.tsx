import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import PurchaseOrderFormModal from "./PurchaseOrderFormModal";
import type { PurchaseOrder } from "../types/purchase-orders";

vi.mock("@/modules/warehouse/moduleApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/warehouse/moduleApi")>()),
  useDocumentProfile: () => ({ data: undefined }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useScanCamera: vi.fn(() => ({
    isCameraActive: false,
    scannerError: null,
    isTorchOn: false,
    toggleTorch: vi.fn(),
    restartCamera: vi.fn(),
    setIsCameraActive: vi.fn(),
  })),
}));

vi.mock("@/hooks/usePartners", () => ({
  usePartners: vi.fn(() => ({
    data: { items: [{ id: "p1", name: "ACME Supplies" }] },
  })),
  usePartner: vi.fn(() => ({ data: null })),
}));

const mutations = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
}));
vi.mock("../hooks/usePurchaseOrders", () => ({
  useCreatePurchaseOrder: () => ({
    mutateAsync: mutations.create,
    isPending: false,
  }),
  useUpdatePurchaseOrder: () => ({
    mutateAsync: mutations.update,
    isPending: false,
  }),
}));

vi.mock("@/modules/warehouse/api/documents", () => ({
  documentsApi: { lookupByBarcode: vi.fn() },
}));

vi.mock("@/modules/partners/components/PartnerInlineCreate", () => ({
  PartnerInlineCreate: ({ onCancel }: { onCancel: () => void }) => (
    <div data-testid="partner-inline-create">
      <button type="button" onClick={onCancel}>
        Cancel partner
      </button>
    </div>
  ),
}));

vi.mock("@/components/ui/SearchableCombobox", () => ({
  SearchableCombobox: ({
    createLabel,
    onCreateNew,
  }: {
    createLabel?: string;
    onCreateNew?: (query: string) => void;
  }) =>
    createLabel && onCreateNew ? (
      <button type="button" onClick={() => onCreateNew("Zed")}>
        {createLabel}
      </button>
    ) : null,
}));

const ORDER = {
  id: "po-1",
  number: "PO/2026/001",
  status: "DRAFT",
  partner_id: "p1",
  scheduled_date: null,
  notes: "keep cold",
  currency: "EUR",
  lines: [
    {
      id: "line-1",
      product_template_id: "pt-1",
      name: "Latte cups",
      quantity_ordered: "3.000",
      unit_price: "2.50",
      tax_rate: "23.00",
      uom_id: null,
    },
  ],
} as unknown as PurchaseOrder;

/** A gram product's line, already carrying the six-place rate of 0,125 a gram. */
const GRAM_ORDER: PurchaseOrder = {
  ...ORDER,
  currency: "PLN",
  lines: [
    {
      ...ORDER.lines[0],
      name: "Saffron",
      unit_price: "0.125",
      uom_id: "1",
    },
  ],
};

/**
 * What the order form sends: its lines in the order they stand, an added and
 * then removed line gone, the chosen currency, blank optional values left
 * out; it closes only after the save went through and says why when it did
 * not. A save that kept a removed line, dropped the currency or reported a
 * refusal as success fails here.
 */
describe("PurchaseOrderFormModal — what a save sends", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates the order with its lines and the chosen currency", async () => {
    mutations.create.mockResolvedValue({ id: "po-9" });
    const onSuccess = vi.fn();
    const user = userEvent.setup();
    render(<PurchaseOrderFormModal onClose={vi.fn()} onSuccess={onSuccess} />);

    await user.type(screen.getByPlaceholderText("Product"), "Custom Widget");
    await user.click(screen.getByRole("button", { name: /add line/i }));
    expect(screen.getAllByPlaceholderText("Product")).toHaveLength(2);
    const removes = screen.getAllByRole("button", { name: /remove line/i });
    await user.click(removes[removes.length - 1]);
    expect(screen.getAllByPlaceholderText("Product")).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Currency"), {
      target: { value: "EUR" },
    });
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() => expect(mutations.create).toHaveBeenCalledOnce());
    const payload = mutations.create.mock.calls[0][0];
    expect(payload.currency).toBe("EUR");
    expect(payload.notes).toBeNull();
    expect(payload.lines).toHaveLength(1);
    expect(payload.lines[0]).toMatchObject({
      name: "Custom Widget",
      quantity_ordered: 1,
      unit_price: undefined,
      tax_rate: undefined,
    });
    expect(toast.success).toHaveBeenCalledWith("Purchase order created");
    expect(onSuccess).toHaveBeenCalled();
  });

  it("keeps the form open and says why when the save is refused", async () => {
    mutations.create.mockRejectedValue(new Error("boom"));
    const onSuccess = vi.fn();
    const user = userEvent.setup();
    render(<PurchaseOrderFormModal onClose={vi.fn()} onSuccess={onSuccess} />);
    await user.type(screen.getByPlaceholderText("Product"), "Widget");
    await user.click(screen.getByRole("button", { name: "Create order" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The order was not created. Try again.",
      ),
    );
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("says the changes were not saved when an edit fails", async () => {
    mutations.update.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    render(
      <PurchaseOrderFormModal
        purchaseOrder={ORDER}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The changes to the order were not saved. Try again.",
      ),
    );
  });

  it("shows a refused price on the line it belongs to until it is edited", async () => {
    mutations.create.mockRejectedValue(
      Object.assign(new Error("422"), {
        isAxiosError: true,
        response: {
          status: 422,
          data: {
            detail: [
              {
                loc: ["body", "lines", 1, "unit_price"],
                msg: "Must be less than or equal to 99999999.99",
                type: "less_than_equal",
              },
            ],
          },
        },
      }),
    );
    const user = userEvent.setup();
    render(<PurchaseOrderFormModal onClose={vi.fn()} onSuccess={vi.fn()} />);
    await user.type(screen.getByPlaceholderText("Product"), "Widget");
    await user.click(screen.getByRole("button", { name: /add line/i }));
    await user.type(screen.getAllByPlaceholderText("Product")[1], "Gadget");
    await user.click(screen.getByRole("button", { name: "Create order" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Unit price: Must be less than or equal to 99999999.99",
      ),
    );
    // Each line draws a desktop and a phone price field, in line order.
    const prices = screen.getAllByLabelText(/^Unit price/);
    const invalid = prices.filter(
      (price) => price.getAttribute("aria-invalid") === "true",
    );
    expect(invalid).toEqual(prices.slice(2));

    await user.type(invalid[0], "5");

    for (const price of screen.getAllByLabelText(/^Unit price/)) {
      expect(price).toBeValid();
    }
  });

  it("refuses an order with no lines at all", async () => {
    const user = userEvent.setup();
    render(<PurchaseOrderFormModal onClose={vi.fn()} onSuccess={vi.fn()} />);
    // Each line carries a phone and a desktop remove button.
    await user.click(
      screen.getAllByRole("button", { name: /remove line/i })[0],
    );
    await user.click(screen.getByRole("button", { name: "Create order" }));
    expect(toast.error).toHaveBeenCalled();
    expect(mutations.create).not.toHaveBeenCalled();
  });

  it("updates the order it opened, with its own lines and prices", async () => {
    mutations.update.mockResolvedValue(ORDER);
    const onSuccess = vi.fn();
    const user = userEvent.setup();
    render(
      <PurchaseOrderFormModal
        purchaseOrder={ORDER}
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(mutations.update).toHaveBeenCalledOnce());
    const { id, data } = mutations.update.mock.calls[0][0];
    expect(id).toBe("po-1");
    expect(data).toMatchObject({
      partner_id: "p1",
      notes: "keep cold",
      currency: "EUR",
    });
    expect(data.lines[0]).toMatchObject({
      product_template_id: "pt-1",
      name: "Latte cups",
      quantity_ordered: 3,
      unit_price: "2.50",
      tax_rate: "23.00",
    });
    expect(mutations.create).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("Purchase order updated");
    expect(onSuccess).toHaveBeenCalled();
  });

  it("saves a gram line's price typed with the reader's decimal comma", async () => {
    mutations.update.mockResolvedValue(GRAM_ORDER);
    await withLanguage("pl", async () => {
      const user = userEvent.setup();
      render(
        <PurchaseOrderFormModal
          purchaseOrder={GRAM_ORDER}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
        />,
      );

      const price = screen.getAllByLabelText(/^Cena netto/)[0];
      // The field asks a gram product's price per kilogram: 0,125 a gram
      // reads 125,00 a kilogram once the unit catalogue has arrived.
      await waitFor(() => expect(price).toHaveValue("125,00"));

      await user.clear(price);
      await user.type(price, "125,5");
      await user.click(screen.getByRole("button", { name: "Zapisz zmiany" }));

      await waitFor(() => expect(mutations.update).toHaveBeenCalledOnce());
      expect(mutations.update.mock.calls[0][0].data.lines[0]).toMatchObject({
        unit_price: "0.1255",
      });
    });
  });

  it("closes the partner shortcut on its own Cancel, keeping the order form", async () => {
    const user = userEvent.setup();
    render(<PurchaseOrderFormModal onClose={vi.fn()} onSuccess={vi.fn()} />);
    await user.click(
      screen.getByRole("button", { name: "Create new partner" }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel partner" }));
    expect(
      screen.queryByTestId("partner-inline-create"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
