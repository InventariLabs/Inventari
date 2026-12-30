import { beforeEach, describe, expect, it, vi } from "vitest";
import { findScannedProduct } from "./findScannedProduct";

const api = vi.hoisted(() => ({
  productSearch: vi.fn(),
  readGs1: vi.fn(),
}));

vi.mock("@/modules/warehouse/api/documents_products", () => ({
  documentsProductsApi: api,
}));

beforeEach(() => {
  api.productSearch.mockReset().mockResolvedValue([]);
  api.readGs1.mockReset().mockResolvedValue(null);
});

describe("findScannedProduct", () => {
  it("carries whether a GS1 code's lot is already on record", async () => {
    api.readGs1.mockResolvedValue({
      product_code: "9506000134352",
      batch_number: "LOT-7",
      expiry_date: null,
      carton: false,
      lot_unclear: false,
      lot_known: true,
    });
    api.productSearch.mockImplementation(async (query: string) =>
      query === "9506000134352"
        ? [{ product_template_id: "tpl-rice", name: "Rice" }]
        : [],
    );

    const found = await findScannedProduct("]C1010950600013435210LOT-7");

    expect(found.lot).toMatchObject({
      batchNumber: "LOT-7",
      lotKnown: true,
    });
  });

  it("says a new GS1 lot is not on record", async () => {
    api.readGs1.mockResolvedValue({
      product_code: "9506000134352",
      batch_number: "LOT-8",
      expiry_date: null,
      carton: false,
      lot_unclear: false,
      lot_known: false,
    });
    api.productSearch.mockImplementation(async (query: string) =>
      query === "9506000134352"
        ? [{ product_template_id: "tpl-rice", name: "Rice" }]
        : [],
    );

    const found = await findScannedProduct("]C1010950600013435210LOT-8");

    expect(found.lot).toMatchObject({
      batchNumber: "LOT-8",
      lotKnown: false,
    });
  });

  it("saves a printed ISBN as the code its barcode reads", async () => {
    const found = await findScannedProduct("978-83-7578-063-5");

    expect(found).toMatchObject({ code: "9788375780635", product: null });
    expect(api.readGs1).not.toHaveBeenCalled();
  });
});
