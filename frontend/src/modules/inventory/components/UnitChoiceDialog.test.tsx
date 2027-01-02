import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/config";
import { act, fireEvent, render, screen } from "@/test/utils";
import { UnitChoiceDialog } from "./UnitChoiceDialog";
import type { PendingUnitChoice } from "@/modules/inventory/hooks/useItemForm";

const choice: PendingUnitChoice = {
  template: { productName: "Mąka", uomSymbol: "pcs", uomName: "Piece" },
  chosenUomId: "uom-pcs",
  chosenSymbol: "pcs",
  chosenName: "Piece",
  conversion: "sameMeasure",
};

/** A litre amount of something kept in kilograms. */
const litresOfBananas = (
  conversion: PendingUnitChoice["conversion"],
): PendingUnitChoice => ({
  template: { productName: "Bananas", uomSymbol: "kg", uomName: "Kilogram" },
  chosenUomId: "uom-l",
  chosenSymbol: "l",
  chosenName: "Litre",
  conversion,
});

describe("UnitChoiceDialog", () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage("en"));
  });

  it("names both units the way the reader's language writes them", async () => {
    await act(() => i18n.changeLanguage("pl"));

    render(<UnitChoiceDialog choice={choice} onResolve={vi.fn()} />);

    expect(
      screen.getByRole("button", { name: "Wpisz w szt." }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Zostaw szt." }),
    ).toBeInTheDocument();
    expect(screen.getByText(/jest prowadzony w szt\./)).toBeInTheDocument();
    expect(screen.queryByText(/\bpcs\b/)).not.toBeInTheDocument();
  });

  it("offers only the product's unit when the chosen one cannot convert", () => {
    const onResolve = vi.fn();
    render(
      <UnitChoiceDialog
        choice={litresOfBananas("refused")}
        onResolve={onResolve}
      />,
    );

    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "an amount in l cannot be converted",
    );
    expect(screen.queryByText(/is converted/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Enter in l" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep kg" }));

    expect(onResolve).toHaveBeenCalledWith(false);
  });

  it("promises a conversion by the piece only once one piece is measured", () => {
    render(
      <UnitChoiceDialog
        choice={litresOfBananas("needsPieceMeasure")}
        onResolve={vi.fn()}
      />,
    );

    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "only if the form says what one piece weighs or holds",
    );
    expect(
      screen.getByRole("button", { name: "Enter in l" }),
    ).toBeInTheDocument();
  });
});
