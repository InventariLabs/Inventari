import { describe, expect, it } from "vitest";
import { renderRouted as render, screen } from "@/test/utils";
import { productionOrder } from "@/test/factories/maker";
import { ProductionPhoneRow } from "./ProductionPhoneRow";

describe("a batch's row on a phone", () => {
  it("names the amount under the quantity as the cost", () => {
    render(
      <ProductionPhoneRow
        order={productionOrder({
          status: "COMPLETED",
          actual_qty: "11.4",
          output_uom_symbol: "kg",
          total_cost: "95.36",
        })}
      />,
    );

    expect(screen.getByTestId("maker-order-row")).toHaveTextContent(
      /11\.4 kgCost: 95\.36/,
    );
  });
});
