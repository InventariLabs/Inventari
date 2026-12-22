import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { afterEach, describe, it, expect, vi } from "vitest";
import i18n from "@/i18n/config";
import UnifiedFieldRenderer from "./UnifiedFieldRenderer";
import type { FieldDefinition } from "@/types";

/**
 * The price field sits directly under "quantity" and a unit button. Somebody
 * holding an invoice for ten kilos of wax at 45 types 45, and every candle made
 * from 0.2 kg is then costed at 9.00 instead of 0.90 — the error multiplies by
 * the pack size, so an oil bought in 500 ml bottles came out 200× high.
 *
 * Everything downstream already treats the number as a rate: a valuation layer
 * opens at that unit cost, AVCO comes off those layers, a production cost is
 * rate × quantity. Only the form was silent. It now names the unit the price is
 * per, using the one actually picked.
 */

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <BrowserRouter>{children}</BrowserRouter>
  </QueryClientProvider>
);

const priceField: FieldDefinition = {
  key: "purchase_price",
  type: "number",
  label: "fields.purchase_price",
  visible: true,
  required: false,
  is_system: false,
  is_custom: false,
};

function renderPrice(formData: Record<string, unknown>) {
  const onChange = vi.fn();
  const view = render(
    <UnifiedFieldRenderer
      fieldDefinitions={[priceField]}
      formData={formData}
      onChange={onChange}
    />,
    { wrapper },
  );
  return { onChange, ...view };
}

describe("purchase price says which unit it is per", () => {
  it("names the unit once one is picked", async () => {
    // "2" is the Kilogram in the mocked catalogue.
    renderPrice({ purchase_price: "45", uom_id: "2" });

    await waitFor(() =>
      expect(
        screen.getByLabelText("Purchase price per 1 kg"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("Purchase price per 1 kg")).toBeInTheDocument();
  });

  it("asks a gram product for the price of a kilogram", async () => {
    const { onChange } = renderPrice({ purchase_price: "0.0789", uom_id: "1" });

    const field = screen.getByLabelText(/purchase price/i);
    await waitFor(() => expect(field).toHaveValue(78.9));
    expect(screen.getByText(/per 1 kg/i)).toBeInTheDocument();

    fireEvent.change(field, { target: { value: "78.91" } });
    expect(onChange).toHaveBeenCalledWith("purchase_price", "0.07891", false);
  });

  it("says what the number is not", async () => {
    renderPrice({ purchase_price: "45", uom_id: "2" });

    await waitFor(() =>
      expect(
        screen.getByText(/not the amount paid for the whole quantity/i),
      ).toBeInTheDocument(),
    );
  });

  it("says a correction also moves the stock on hand and recipe costs", async () => {
    renderPrice({ purchase_price: "45", uom_id: "2" });

    await waitFor(() =>
      expect(
        screen.getByText(/also changes the value of the stock on hand/i),
      ).toBeInTheDocument(),
    );
  });

  it("stays quiet when no unit has been chosen", async () => {
    renderPrice({ purchase_price: "45" });

    await waitFor(() =>
      expect(screen.getByLabelText(/purchase price/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/per 1/i)).not.toBeInTheDocument();
  });
});

describe("the unit in the hint is named the way the unit picker names it", () => {
  const originalLanguage = i18n.language;
  afterEach(async () => {
    await act(() => i18n.changeLanguage(originalLanguage));
  });

  // "3" is the Piece in the mocked catalogue, whose symbol is the raw "pcs".
  it.each([
    ["pl", /za 1 szt\./],
    ["de", /pro 1 Stk\./],
    ["es", /por 1 uds\./],
    ["fr", /pour 1 pcs/],
    ["en", /per 1 pcs/],
  ])("in %s", async (language, hint) => {
    await i18n.changeLanguage(language);
    renderPrice({ purchase_price: "45", uom_id: "3" });

    await waitFor(() => expect(screen.getByText(hint)).toBeInTheDocument());
  });
});

describe("purchase price says which money it is in", () => {
  it("names the currency and writes its decimal places", async () => {
    renderPrice({ purchase_price: "24.9", uom_id: "2" });

    const field = screen.getByLabelText(/purchase price/i);
    // The test organization keeps its books in PLN.
    await waitFor(() => expect(field).toHaveDisplayValue("24.90"));
    expect(field.parentElement).toHaveTextContent(/PLN|zł/);
  });

  it("writes no symbol beside a price kept in a former currency", async () => {
    renderPrice({ purchase_price: "24.9", uom_id: "2", currency: "USD" });

    const field = screen.getByLabelText(/purchase price/i);
    await waitFor(() => expect(screen.getByText(/USD/)).toBeInTheDocument());
    expect(field.parentElement).not.toHaveTextContent(/PLN|zł|\$/);
  });
});
