import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { ShortageModal } from "./ShortageModal";
import { withLanguage } from "@/test/mocks/i18n";
import { mockPhoneViewport } from "@/test/viewport";
import type { ShortageEntry } from "@/modules/maker/types/maker";

const shortage: ShortageEntry = {
  child_template_id: "tpl-flour",
  child_template_name: "Flour",
  needed: "5.000000",
  available: "0",
  shortage: "5.000000",
  uom_symbol: "kg",
  convertible: true,
};

function renderModal(
  props: Partial<React.ComponentProps<typeof ShortageModal>> = {},
) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ShortageModal
      open
      variant="warning"
      shortages={[shortage]}
      canConfirm
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onConfirm, onCancel };
}

describe("ShortageModal", () => {
  it("WARN variant offers a working confirm button", () => {
    const { onConfirm } = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Plan anyway" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("BLOCK variant hides the confirm button", () => {
    renderModal({ variant: "danger", canConfirm: false, onConfirm: undefined });
    expect(
      screen.queryByRole("button", { name: "Plan anyway" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Cannot create — ingredients missing"),
    ).toBeInTheDocument();
    // The hint appears exactly once (no duplication).
    expect(
      screen.getAllByText(
        "Restock these ingredients or switch the shortage strategy in settings.",
      ),
    ).toHaveLength(1);
  });

  it("formats decimal quantities without trailing zeros", () => {
    renderModal();
    const cells = screen.getAllByText(/^5 kg$/);
    // needed + short cells both render "5 kg" (not "5.000000 kg")
    expect(cells.length).toBe(2);
  });

  it("asks in the recipe's unit, not the unit the stock happens to be kept in", () => {
    renderModal({
      shortages: [
        {
          ...shortage,
          needed: "100.000000",
          available: "80.000000",
          shortage: "20.000000",
          uom_symbol: "g",
          in_stock_unit: {
            uom_symbol: "pcs",
            needed: "0.500000",
            available: "0.400000",
            shortage: "0.100000",
          },
        },
      ],
    });
    expect(screen.getByText("100 g")).toBeInTheDocument();
    expect(screen.getByText("80 g")).toBeInTheDocument();
    expect(screen.getByText("20 g")).toBeInTheDocument();
    expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();
  });

  it("writes pcs the way the interface writes it, not the way the wire does", async () => {
    // The modal shared the preview's old habit of printing the raw symbol:
    // a Polish flow said "20 pcs" where the shelf said "20 SZT.". "kg"
    // passes unitLabel untouched, so this pins the translation itself.
    await withLanguage("pl", () => {
      renderModal({
        shortages: [
          {
            ...shortage,
            uom_symbol: "pcs",
            needed: "22000.000",
            shortage: "20000.000",
          },
        ],
      });

      expect(screen.getByText("22 000 szt.")).toBeInTheDocument();
      expect(screen.getByText("20 000 szt.")).toBeInTheDocument();
      // The raw symbol must not come back, and the thousands are grouped
      // the way the reader's language groups them.
      expect(screen.queryByText(/pcs/)).not.toBeInTheDocument();
      expect(screen.queryByText(/22000/)).not.toBeInTheDocument();
    });
  });

  it("shows the unit-mismatch hint for non-convertible entries", () => {
    renderModal({ shortages: [{ ...shortage, convertible: false }] });
    expect(screen.getByText("unit mismatch")).toBeInTheDocument();
  });

  it.each(["a computer", "a phone"])(
    "says on %s that a short ingredient is on hold",
    (screenSize) => {
      const realMatchMedia = window.matchMedia;
      if (screenSize === "a phone") mockPhoneViewport("(max-width: 639px)");
      try {
        renderModal({ shortages: [{ ...shortage, held: "8.000000" }] });
        expect(screen.getByText("on hold: 8 kg")).toBeInTheDocument();
      } finally {
        window.matchMedia = realMatchMedia;
      }
    },
  );

  it("shows a phone each shortage as a card, with every amount labelled", () => {
    const realMatchMedia = window.matchMedia;
    mockPhoneViewport("(max-width: 639px)");
    try {
      const longName =
        "Smoked pork belly with juniper berries and garlic, dry-cured";
      renderModal({
        shortages: [
          {
            ...shortage,
            child_template_name: longName,
            needed: "1.500000",
            shortage: "1.500000",
          },
        ],
      });

      const card = screen.getByTestId("shortage-card");
      expect(within(card).getByText(longName)).toBeInTheDocument();
      expect(within(card).getByText("Needed")).toBeInTheDocument();
      expect(within(card).getByText("Available")).toBeInTheDocument();
      expect(within(card).getByText("Short")).toBeInTheDocument();
      // The missing amount is the answer the dialog exists to give.
      expect(screen.getByTestId("shortage-card-missing")).toHaveTextContent(
        "1.5 kg",
      );
      // The phone reads cards, not a table cut at its right edge.
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });
});
