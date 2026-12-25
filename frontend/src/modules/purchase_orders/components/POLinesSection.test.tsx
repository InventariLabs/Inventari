import { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, it, expect, vi } from "vitest";
import { POLinesSection, type POLineInput } from "./POLinesSection";
import en from "../i18n/en.json";

/** The module's English text for a key, so the test reads what a person sees. */
function translate(key: string): string {
  const found = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      en,
    );
  return typeof found === "string" ? found : key;
}

// A purchase order's lines name catalogue products, not opened records, so
// the quantity field keeps the whole-number rule of a sealed piece.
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

const productSearch = vi.hoisted(() => ({ error: null as string | null }));
vi.mock("@/modules/warehouse/moduleApi", () => ({
  useProductSearch: () => ({
    results: productSearch.error
      ? []
      : [
          {
            product_template_id: "tpl-1",
            name: "Ground coffee",
            purchase_price: "45.00",
          },
          { product_template_id: "tpl-2", name: "Ground cocoa" },
          {
            product_template_id: "tpl-3",
            name: "Taxed goods",
            tax_rate: "23",
          },
        ],
    isLoading: false,
    error: productSearch.error,
    search: vi.fn(),
    clearSearch: vi.fn(),
  }),
}));

const organization = vi.hoisted(() => ({
  currency: undefined as string | undefined,
}));
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => organization.currency,
}));

const emptyLine: POLineInput = {
  id: "line-1",
  product_template_id: null,
  name: "",
  sku: null,
  barcode: null,
  brand: null,
  image_url: null,
  quantity_ordered: 1,
  unit_price: "",
  tax_rate: "",
  uom_id: null,
};

function renderSection(
  line: POLineInput,
  onUpdateData = vi.fn(),
  currency?: string,
  defaultTaxRate?: string,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <POLinesSection
          lines={[line]}
          defaultTaxRate={defaultTaxRate}
          currency={currency}
          scanOpen={false}
          scanLoading={false}
          isCameraActive={false}
          scannerError={null}
          isTorchOn={false}
          onToggleScan={vi.fn()}
          onAddLine={vi.fn()}
          onToggleTorch={vi.fn()}
          onManualCode={vi.fn()}
          onUpdateData={onUpdateData}
          onRemove={vi.fn()}
          t={translate}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onUpdateData;
}

async function pick(name: RegExp) {
  await userEvent.type(screen.getAllByRole("combobox")[0], "Gr");
  await userEvent.click(await screen.findByText(name));
}

/** What the pick itself wrote: the calls before it are the typed search. */
function pickUpdate(onUpdateData: ReturnType<typeof vi.fn>) {
  const call = onUpdateData.mock.calls.find(
    ([, data]) => data.product_template_id,
  );
  return call?.[1];
}

describe("POLinesSection quantity field", () => {
  it("refuses a fraction of a sealed piece, as the order line always did", () => {
    renderSection({ ...emptyLine, quantity_ordered: 0.8 });

    const field = screen.getByRole("spinbutton", { name: "Quantity" });

    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(/at least 1/i)).toBeInTheDocument();
  });
});

describe("POLinesSection line value with VAT left empty", () => {
  it("shows the gross the saved order gets from the profile default", () => {
    renderSection(
      {
        ...emptyLine,
        quantity_ordered: 10,
        unit_price: "10.00",
        tax_rate: "",
      },
      vi.fn(),
      "PLN",
      "23",
    );

    expect(screen.getAllByText(/123[.,]00/).length).toBeGreaterThan(0);
  });
});

describe("POLinesSection product pick", () => {
  it("keeps the rate the search says the line will take", async () => {
    const onUpdateData = renderSection(emptyLine);

    await pick(/taxed goods/i);

    expect(pickUpdate(onUpdateData)).toMatchObject({
      product_template_id: "tpl-3",
      effective_tax_rate: "23",
    });
  });

  it("starts the line's price from what the product last cost", async () => {
    const onUpdateData = renderSection(emptyLine);

    await pick(/ground coffee/i);

    expect(onUpdateData).toHaveBeenCalledWith(
      "line-1",
      expect.objectContaining({
        product_template_id: "tpl-1",
        unit_price: "45.00",
      }),
    );
  });

  it("leaves the price alone for a product that has none", async () => {
    const onUpdateData = renderSection(emptyLine);

    await pick(/ground cocoa/i);

    const update = pickUpdate(onUpdateData);
    expect(update).toMatchObject({ product_template_id: "tpl-2" });
    expect(update).not.toHaveProperty("unit_price");
  });

  it("keeps a price already typed on the line", async () => {
    const onUpdateData = renderSection({ ...emptyLine, unit_price: "40" });

    await pick(/ground coffee/i);

    const update = pickUpdate(onUpdateData);
    expect(update).toMatchObject({ product_template_id: "tpl-1" });
    expect(update).not.toHaveProperty("unit_price");
  });

  describe("on an order with a stated currency", () => {
    afterEach(() => {
      organization.currency = undefined;
    });

    it("proposes the price when the order is in the organization's currency", async () => {
      organization.currency = "PLN";
      const onUpdateData = renderSection(emptyLine, vi.fn(), "PLN");

      await pick(/ground coffee/i);

      expect(pickUpdate(onUpdateData)).toMatchObject({ unit_price: "45.00" });
    });

    it("proposes nothing on an order in another currency", async () => {
      organization.currency = "PLN";
      const onUpdateData = renderSection(emptyLine, vi.fn(), "EUR");

      await pick(/ground coffee/i);

      const update = pickUpdate(onUpdateData);
      expect(update).toMatchObject({ product_template_id: "tpl-1" });
      expect(update).not.toHaveProperty("unit_price");
    });
  });

  it("writes a stored price with the places of the order's currency", () => {
    renderSection({ ...emptyLine, unit_price: "2.800000" }, vi.fn(), "PLN");

    // One field for the wide row, one for the narrow one.
    const fields = screen.getAllByRole("textbox", {
      name: translate("form.lineUnitPrice"),
    });
    expect(fields).toHaveLength(2);
    for (const field of fields) expect(field).toHaveValue("2.80");
  });

  describe("with the line kept in state", () => {
    function Harness() {
      const [line, setLine] = useState<POLineInput>(emptyLine);
      return (
        <POLinesSection
          lines={[line]}
          scanOpen={false}
          scanLoading={false}
          isCameraActive={false}
          scannerError={null}
          isTorchOn={false}
          onToggleScan={vi.fn()}
          onAddLine={vi.fn()}
          onToggleTorch={vi.fn()}
          onManualCode={vi.fn()}
          onUpdateData={(_id, data) =>
            setLine((prev) => ({ ...prev, ...data }))
          }
          onRemove={vi.fn()}
          t={(key) => (key === "common:actions.clear" ? "Clear product" : key)}
        />
      );
    }

    function renderHarness() {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <Harness />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    }

    async function clearProduct() {
      await userEvent.click(
        screen.getAllByRole("button", { name: "Clear product" })[0],
      );
      // Picking an option blurs the input, and the row closes its panel
      // 200 ms later; the input is gone by then, so until that timer runs the
      // old panel hangs open with no focus behind it. Typing into the new
      // input while that timer is still pending races it. Start the next pick
      // from the settled state instead.
      await waitFor(() => {
        expect(screen.queryAllByRole("option")).toHaveLength(0);
      });
    }

    it("drops the price proposed for a product when another one without a price is picked", async () => {
      renderHarness();
      await pick(/ground coffee/i);
      expect(screen.getAllByDisplayValue("45").length).toBeGreaterThan(0);

      await clearProduct();
      await pick(/ground cocoa/i);

      // Both the desktop and the mobile layout render a price input, and the
      // state may still be settling right after the pick.
      await waitFor(() =>
        expect(screen.queryAllByDisplayValue("45")).toHaveLength(0),
      );
    });

    it("keeps a price typed over the proposed one when another product is picked", async () => {
      renderHarness();
      await pick(/ground coffee/i);
      const [price] = screen.getAllByDisplayValue("45");
      await userEvent.clear(price);
      await userEvent.type(price, "40");

      await clearProduct();
      await pick(/ground cocoa/i);

      expect(screen.getAllByDisplayValue("40").length).toBeGreaterThan(0);
    });
  });
});

describe("POLinesSection — a product search that failed", () => {
  it("says the search failed instead of that no product was found", async () => {
    productSearch.error = "Product search failed";
    try {
      renderSection({ ...emptyLine, name: "Ground coffee" });
      await userEvent.click(screen.getAllByRole("combobox")[0]);

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Product search failed",
      );
      expect(
        screen.getByRole("button", { name: "Try again" }),
      ).toBeInTheDocument();
    } finally {
      productSearch.error = null;
    }
  });
});
