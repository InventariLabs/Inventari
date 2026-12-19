import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { withLanguage } from "@/test/mocks/i18n";
import type { Uom, UomCategory } from "@/types";
import { UnitPriceInput, UnitPriceText } from "./UnitPrice";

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
  {
    id: "volume",
    name: "Volume",
    uoms: [
      unit("u-l", "l", "volume", "1000"),
      unit("u-ml", "ml", "volume", "1"),
    ],
  },
  { id: "unit", name: "Unit", uoms: [unit("u-pcs", "pcs", "unit", "1")] },
];

function renderInput(
  props: Partial<React.ComponentProps<typeof UnitPriceInput>> = {},
) {
  const onChange = vi.fn<(value: string) => void>();
  const view = render(
    <UnitPriceInput
      label="Price"
      value="0.0789"
      uomId="u-g"
      onChange={onChange}
      {...props}
    />,
  );
  return { onChange, ...view };
}

const priceField = () => screen.getByLabelText("Price");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("UnitPriceInput — a gram price typed per kilogram", () => {
  it("shows a stored gram price as the price of a kilogram", () => {
    renderInput();

    expect(priceField()).toHaveValue(78.9);
    expect(priceField()).toHaveAttribute("step", "any");
    expect(screen.getByText("/ kg")).toBeInTheDocument();
  });

  it("turns a typed kilogram figure back into the stored gram price", () => {
    const { onChange } = renderInput();

    fireEvent.change(priceField(), { target: { value: "78.91" } });

    expect(onChange).toHaveBeenLastCalledWith("0.07891");
  });

  it("says a millilitre price per litre", () => {
    renderInput({ uomId: "u-ml" });

    expect(priceField()).toHaveValue(78.9);
    expect(screen.getByText("/ l")).toBeInTheDocument();
  });

  it("leaves a price already kept in kilograms as it is", () => {
    const { onChange } = renderInput({
      value: "4.2",
      uomId: "u-kg",
    });

    expect(priceField()).toHaveValue(4.2);
    expect(screen.queryByText("/ kg")).not.toBeInTheDocument();

    fireEvent.change(priceField(), { target: { value: "4.25" } });
    expect(onChange).toHaveBeenLastCalledWith("4.25");
  });

  it("reads a gram price per kilogram when only the unit symbol is known", () => {
    const { onChange } = renderInput({ uomId: null, uomSymbol: "g" });

    expect(priceField()).toHaveValue(78.9);
    expect(screen.getByText("/ kg")).toBeInTheDocument();
    fireEvent.change(priceField(), { target: { value: "78.91" } });
    expect(onChange).toHaveBeenLastCalledWith("0.07891");
  });

  it("leaves a price with no unit as it is", () => {
    renderInput({ value: "0.0789", uomId: null });

    expect(priceField()).toHaveValue(0.0789);
    expect(screen.queryByText("/ kg")).not.toBeInTheDocument();
  });

  it("follows a price the record receives while the field is not being typed in", () => {
    const { rerender } = renderInput();
    rerender(
      <UnitPriceInput
        label="Price"
        value="0.125"
        uomId="u-g"
        onChange={vi.fn()}
      />,
    );

    expect(priceField()).toHaveValue(125);
  });

  it("does not rewrite the figure under the reader's cursor", () => {
    function Controlled() {
      const [value, setValue] = useState("0.0789");
      return (
        <UnitPriceInput
          label="Price"
          value={value}
          uomId="u-g"
          onChange={setValue}
        />
      );
    }
    render(<Controlled />);

    fireEvent.focus(priceField());
    fireEvent.change(priceField(), { target: { value: "78.9" } });
    // The stored value moved to 0.0789, but the field keeps what was typed.
    expect(priceField()).toHaveValue(78.9);

    fireEvent.change(priceField(), { target: { value: "78.91" } });
    expect(priceField()).toHaveValue(78.91);
  });

  it("an emptied field clears the stored price", () => {
    const { onChange } = renderInput();

    fireEvent.change(priceField(), { target: { value: "" } });

    expect(onChange).toHaveBeenLastCalledWith("");
    expect(priceField()).toHaveValue(null);
  });

  it("takes a price typed with a decimal comma as a text field", async () => {
    await withLanguage("pl", async () => {
      const { onChange } = renderInput({ type: "text" });

      expect(priceField()).toHaveValue("78,9");

      fireEvent.change(priceField(), { target: { value: "78,91" } });

      expect(onChange).toHaveBeenLastCalledWith("0.07891");
    });
  });

  // The unit is drawn inside the field, 12px from its right edge, and the
  // field reserves its measured width plus that inset and a gap: the figure
  // ends before the unit starts without losing its digits in a narrow column.
  it("keeps the room the unit needs inside a narrow column", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 28,
      height: 0,
      top: 0,
      left: 0,
      right: 28,
      bottom: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    renderInput({ className: "h-10 px-2 text-right" });

    expect(priceField()).toHaveStyle({
      paddingRight: "calc(28px + 1.25rem)",
    });
    expect(priceField()).toHaveClass("pr-12");
    expect(priceField()).toHaveClass("px-2");
  });
});

describe("UnitPriceText — a stored rate read per the unit people quote", () => {
  it("shows a gram price per kilogram", () => {
    const { container } = render(
      <UnitPriceText amount="0.0789" currency="PLN" uomId="u-g" />,
    );

    expect(container).toHaveTextContent("PLN 78.90 / kg");
  });

  it("shows a millilitre price per litre", () => {
    const { container } = render(
      <UnitPriceText amount="0.00699" currency="PLN" uomId="u-ml" />,
    );

    expect(container).toHaveTextContent("PLN 6.99 / l");
  });

  it("keeps the stored rate where the unit has no thousandth neighbour", () => {
    const { container } = render(
      <UnitPriceText amount="4.2" currency="PLN" uomId="u-pcs" />,
    );

    expect(container).toHaveTextContent("PLN 4.20 / pcs.");
  });

  it("names the unit a record carries when the catalogue does not", () => {
    const { container } = render(
      <UnitPriceText amount="4.5" currency="PLN" uomId={null} uomSymbol="l" />,
    );

    expect(container).toHaveTextContent("PLN 4.50 / l");
  });

  it("reads a gram price per kilogram from its symbol when the id is missing", () => {
    const { container } = render(
      <UnitPriceText
        amount="0.0789"
        currency="PLN"
        uomId={null}
        uomSymbol="g"
      />,
    );

    expect(container).toHaveTextContent("PLN 78.90 / kg");
  });

  it("says no price without a unit after the dash", () => {
    const { container } = render(
      <UnitPriceText amount={null} currency="PLN" uomId="u-g" />,
    );

    expect(container).toHaveTextContent("—");
    expect(container).not.toHaveTextContent("/ kg");
  });
});

const sixLanguages = [
  ["en", "19.98", /PLN\s*19\.98/],
  ["pl", "19,98", /19,98\s*zł/],
  ["de", "19,98", /19,98\s*PLN/],
  ["fr", "19,98", /19,98\s*PLN/],
  ["es", "19,98", /19,98\s*PLN/],
  ["pt", "19,98", /PLN\s*19,98/],
] as const;

describe("a price with the places it was saved, in all six languages", () => {
  it.each(sixLanguages)(
    "reads a millilitre price typed and shown in %s",
    async (language, shown, pattern) => {
      await withLanguage(language, async () => {
        const { onChange } = renderInput({
          type: "text",
          uomId: "u-ml",
          value: "0.01998",
        });

        // 0,01998 a millilitre reads as 19,98 a litre; the mark is the
        // reader's, so the same figure is typed back in it.
        expect(priceField()).toHaveValue(shown);
        fireEvent.change(priceField(), { target: { value: "" } });
        fireEvent.change(priceField(), { target: { value: shown } });

        expect(onChange).toHaveBeenLastCalledWith("0.01998");
        expect(priceField()).toHaveValue(shown);

        const { container } = render(
          <UnitPriceText amount="0.01998" currency="PLN" uomId="u-ml" />,
        );
        expect(container.textContent).toMatch(pattern);
        expect(container.textContent).toMatch(/\/\s*l/);
      });
    },
  );
});
