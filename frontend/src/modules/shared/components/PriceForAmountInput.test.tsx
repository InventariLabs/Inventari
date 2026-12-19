import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import i18n from "@/i18n/config";
import type { Uom, UomCategory } from "@/types";
import {
  PriceForAmountInput,
  type PriceForAmount,
} from "./PriceForAmountInput";

const unit = (
  id: string,
  symbol: string,
  category_id: string,
  factor: string,
): Uom => ({
  id,
  category_id,
  name: symbol,
  symbol,
  factor,
  is_reference: factor === "1",
  is_system: true,
  rounding: "0.001",
});

const catalogue = vi.hoisted(() => ({
  categories: undefined as UomCategory[] | undefined,
}));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useUoms: () => ({ data: catalogue.categories, isError: false }),
}));
catalogue.categories = [
  {
    id: "weight",
    name: "Weight",
    uoms: [
      unit("u-kg", "kg", "weight", "1000"),
      unit("u-g", "g", "weight", "1"),
    ],
  },
  { id: "unit", name: "Unit", uoms: [unit("u-pcs", "pcs", "unit", "1")] },
];

function renderInput(
  props: Partial<React.ComponentProps<typeof PriceForAmountInput>> = {},
) {
  const onChange = vi.fn<(price: PriceForAmount) => void>();
  const view = render(
    <PriceForAmountInput
      baseUomId="u-g"
      currency="PLN"
      label="Price"
      onChange={onChange}
      {...props}
    />,
  );
  return { onChange, ...view };
}

const paidField = () => screen.getByLabelText("Price");
const amountField = () => screen.getByLabelText("Amount bought");
const unitField = () => screen.getByRole("combobox", { name: "Unit bought" });
const offeredUnits = () =>
  within(unitField())
    .getAllByRole("option")
    .map((o) => o.textContent);

describe("PriceForAmountInput — what was paid, for how much", () => {
  it("asks a gram line for the price of one kilogram", () => {
    renderInput();

    expect(unitField()).toHaveValue("u-kg");
    expect(amountField()).toHaveValue("1");
    expect(
      offeredUnits(),
      "the units of the line's own category, and only those",
    ).toEqual(["g", "kg"]);
  });

  it("gives the price of a kilogram as the rate per kilogram", () => {
    const { onChange } = renderInput();

    fireEvent.change(paidField(), { target: { value: "4" } });

    expect(onChange).toHaveBeenLastCalledWith({
      paid: "4",
      amount: "1",
      uomId: "u-kg",
      rate: "4",
    });
  });

  it("gives a 20 g bag bought for 2.50 as 0.125 a gram, and says so", () => {
    const { onChange, rerender } = renderInput();

    fireEvent.change(unitField(), { target: { value: "u-g" } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ uomId: "u-g" }),
    );
    // The parent keeps the unit it was told, and hands it back.
    rerender(
      <PriceForAmountInput
        baseUomId="u-g"
        uomId="u-g"
        currency="PLN"
        label="Price"
        onChange={onChange}
      />,
    );
    fireEvent.change(paidField(), { target: { value: "2.50" } });
    fireEvent.change(amountField(), { target: { value: "20" } });

    expect(onChange).toHaveBeenLastCalledWith({
      paid: "2.50",
      amount: "20",
      uomId: "u-g",
      rate: "0.125",
    });
    expect(screen.getByTestId("price-for-amount-rate")).toHaveTextContent(
      "= PLN 0.125 / g",
    );
  });

  it("says no rate while the amount is one, since the price is the rate", () => {
    renderInput();

    fireEvent.change(paidField(), { target: { value: "4" } });

    expect(
      screen.queryByTestId("price-for-amount-rate"),
    ).not.toBeInTheDocument();
  });

  it("takes a price below a grosz", () => {
    const { onChange } = renderInput();

    fireEvent.change(paidField(), { target: { value: "0.125" } });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ rate: "0.125" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("writes and reads the decimal comma of a Polish reader", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      const { onChange } = renderInput({
        initialRate: "23.9",
        uomId: "u-kg",
        label: "Price",
      });
      expect(paidField()).toHaveValue("23,9");

      fireEvent.change(paidField(), { target: { value: "23,90" } });

      expect(paidField()).toHaveValue("23,90");
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ paid: "23.90", rate: "23.9" }),
      );
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("says a price that is no number is none", () => {
    const { onChange } = renderInput();

    fireEvent.change(paidField(), { target: { value: "four" } });

    expect(paidField()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number.");
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ rate: null }),
    );
  });

  it("says the unit is still to come on a line that has none", () => {
    renderInput({ baseUomId: null });

    expect(screen.getByText("PLN for …")).toBeInTheDocument();
  });

  it("starts from a stored rate in the unit it is quoted per", () => {
    renderInput({ initialRate: "0.125", uomId: "u-g" });

    expect(paidField()).toHaveValue("0.125");
    expect(unitField()).toHaveValue("u-g");
  });

  it("restates a saved amount in its own currency while the field names none", () => {
    // A saved amount in a former currency wears no symbol (it is not the
    // current one), but the rate it is restated to is still in it.
    const { onChange } = renderInput({
      currency: undefined,
      rateCurrency: "EUR",
      initialRate: "4",
      uomId: "u-kg",
    });

    fireEvent.change(amountField(), { target: { value: "2" } });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ rate: "2" }),
    );
    expect(screen.getByTestId("price-for-amount-rate")).toHaveTextContent(
      "= €2.00 / kg",
    );
    expect(screen.getByText("for")).toBeInTheDocument();
  });

  it("refuses an amount of nothing instead of dropping the price", () => {
    const { onChange } = renderInput();

    fireEvent.change(paidField(), { target: { value: "4" } });
    fireEvent.change(amountField(), { target: { value: "0" } });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ rate: null }),
    );
    expect(amountField()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter an amount above zero",
    );
  });

  it("asks only for the price when the line has no unit", () => {
    const { onChange } = renderInput({ baseUomId: null });

    expect(screen.queryByLabelText("Amount bought")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Unit bought")).not.toBeInTheDocument();
    fireEvent.change(paidField(), { target: { value: "3" } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ rate: "3", uomId: null }),
    );
  });

  it("keeps the unit a price was quoted in after the line moved to another", () => {
    // Quoted per kilogram, the line now counted in pieces: the select still
    // names the kilogram rather than showing a unit the price is not per.
    renderInput({ baseUomId: "u-pcs", uomId: "u-kg", initialRate: "4" });

    expect(unitField()).toHaveValue("u-kg");
    expect(offeredUnits()).toEqual(["pcs.", "kg"]);
  });

  it("wraps on a phone rather than pushing the unit off the row", () => {
    renderInput();

    expect(paidField().closest(".flex-wrap")).not.toBeNull();
  });

  it("labels every field visibly", () => {
    renderInput();

    expect(screen.getByText("Price", { selector: "label" })).toHaveAttribute(
      "for",
      paidField().id,
    );
    expect(
      screen.getByText("Amount bought", { selector: "label" }),
    ).toHaveAttribute("for", amountField().id);
    expect(
      screen.getByText("Unit bought", { selector: "label" }),
    ).toHaveAttribute("for", unitField().id);
  });

  it("keeps a validation message under the row so the fields do not move", () => {
    renderInput();

    fireEvent.change(paidField(), { target: { value: "abc" } });

    const row = paidField().closest(".flex-wrap");
    expect(row).not.toBeNull();
    expect(row).not.toContainElement(screen.getByRole("alert"));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a number.");
  });
});
