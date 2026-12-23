import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import PurchaseOrderFormModal from "./PurchaseOrderFormModal";

/**
 * A price a product pick proposes is what the product last cost, in the
 * organization's currency. When the order's currency changes after the pick,
 * that figure would read as a price in the new currency, so it is cleared; a
 * price the reader typed is theirs and stays.
 */

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

// What the chosen supplier's price list answers; empty unless a test fills it.
const supplier = vi.hoisted(() => ({ offers: [] as unknown[] }));
vi.mock("../hooks/usePricelist", () => ({
  usePricelistForPartner: () => ({ data: supplier.offers }),
}));
afterEach(() => {
  supplier.offers = [];
});

vi.mock("@/modules/warehouse/moduleApi", () => ({
  useDocumentProfile: () => ({ data: undefined }),
  useProductSearch: () => ({
    results: [
      {
        product_template_id: "tpl-1",
        name: "Ground coffee",
        purchase_price: "45.00",
      },
    ],
    isLoading: false,
    search: vi.fn(),
    clearSearch: vi.fn(),
  }),
}));

vi.mock("@/hooks/useScanCamera", () => ({
  useTorchAvailable: () => false,
  useScanCamera: vi.fn(() => ({
    isCameraActive: false,
    scannerError: null,
    isTorchOn: false,
    toggleTorch: vi.fn(),
    restartCamera: vi.fn(),
  })),
}));

vi.mock("@/hooks/usePartners", () => ({
  usePartners: vi.fn(() => ({ data: { items: [] } })),
  usePartner: vi.fn(() => ({ data: null })),
}));

vi.mock("../hooks/usePurchaseOrders", () => ({
  useCreatePurchaseOrder: vi.fn(() => ({ mutateAsync: vi.fn() })),
  useUpdatePurchaseOrder: vi.fn(() => ({ mutateAsync: vi.fn() })),
}));

vi.mock("@/modules/warehouse/api/documents", () => ({
  documentsApi: { lookupByBarcode: vi.fn() },
}));

// The supplier field is a search too; standing in for it keeps the line's
// product search the only one on the form.
vi.mock("@/components/ui/SearchableCombobox", () => ({
  SearchableCombobox: () => null,
}));

async function pickCoffee(proposed = "45.00") {
  const user = userEvent.setup();
  render(<PurchaseOrderFormModal onClose={vi.fn()} onSuccess={vi.fn()} />);
  // The currency select is a combobox as well; the product search is the
  // first one typed into.
  const [search] = screen
    .getAllByRole("combobox")
    .filter((field) => field.tagName === "INPUT");
  await user.type(search, "Gr");
  await user.click(await screen.findByText(/ground coffee/i));
  await waitFor(() =>
    expect(screen.getAllByDisplayValue(proposed).length).toBeGreaterThan(0),
  );
  return user;
}

describe("PurchaseOrderFormModal currency change", () => {
  it("clears a price the product pick proposed", async () => {
    const user = await pickCoffee();

    await user.selectOptions(screen.getByLabelText("Currency"), "EUR");

    await waitFor(() =>
      expect(screen.queryAllByDisplayValue("45.00")).toHaveLength(0),
    );
  });

  it("keeps a price the reader typed", async () => {
    const user = await pickCoffee();
    const [price] = screen.getAllByDisplayValue("45.00");
    await user.clear(price);
    await user.type(price, "40");

    await user.selectOptions(screen.getByLabelText("Currency"), "EUR");

    expect(screen.getAllByDisplayValue("40.00").length).toBeGreaterThan(0);
  });
});

const offer = (unit_price: string, min_quantity: string | null = null) => ({
  product_template_id: "tpl-1",
  currency: "PLN",
  uom_id: null,
  unit_price,
  min_quantity,
});

describe("PurchaseOrderFormModal supplier prices", () => {
  it("proposes the supplier's price for the quantity, not the last cost", async () => {
    supplier.offers = [offer("52.0000"), offer("48.0000", "10.0000")];
    const user = await pickCoffee("52.00");

    const quantity = screen.getByLabelText(/^Quantity/);
    await user.clear(quantity);
    await user.type(quantity, "10");

    await waitFor(() =>
      expect(screen.getAllByDisplayValue("48.00").length).toBeGreaterThan(0),
    );
  });
});
