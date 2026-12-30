import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@/test/utils";
import { withLanguage } from "@/test/mocks/i18n";
import { UomSelect } from "./UomSelect";
import { Sheet } from "@/components/ui/Sheet";
import type { Uom } from "@/types";

// The catalogue the picker offers; what this spec measures is the word it
// writes for one of them, not how the list is fetched.
const uomsState = vi.hoisted(() => ({
  failed: false,
  lengths: false,
  refetch: vi.fn(),
}));

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUoms: () =>
    uomsState.failed
      ? {
          data: undefined,
          isLoading: false,
          isError: true,
          error: new Error("boom"),
          refetch: uomsState.refetch,
        }
      : {
          data: [
            ...(uomsState.lengths
              ? [
                  {
                    id: "cat-length",
                    name: "Length",
                    uoms: [
                      ["m", "Meter"],
                      ["cm", "Centimeter"],
                    ].map(([symbol, name]) => ({
                      id: `uom-${symbol}`,
                      name,
                      symbol,
                      category_id: "cat-length",
                      factor: 1,
                      rounding: "0.001000",
                    })),
                  },
                ]
              : []),
            {
              id: "cat-units",
              name: "Units",
              uoms: [
                {
                  id: "uom-pcs",
                  name: "Piece",
                  symbol: "pcs",
                  category_id: "cat-units",
                  factor: 1,
                  rounding: "1.000000",
                },
                {
                  id: "uom-tbsp",
                  name: "Tablespoon",
                  symbol: "tbsp",
                  category_id: "cat-units",
                  factor: 1,
                  rounding: "0.001000",
                },
              ],
            },
          ],
          isLoading: false,
        },
}));

const PIECE = {
  id: "uom-pcs",
  name: "Piece",
  symbol: "pcs",
  category_id: "cat-units",
  category_name: "Units",
  factor: 1,
  rounding: "1.000000",
} as unknown as Uom;

/**
 * The word for a unit comes from one catalogue, and every reader takes it
 * from there.
 *
 * This picker reads the canonical unit labels, not a copy of its own such as
 * `items:uomSymbols`, which would be keyed by the unit's *name* rather than its
 * symbol and would not be mirrored in the backend or covered by
 * `check-units-labels`. A word changed on the canonical side must reach the
 * picker, so the picker has no copy of its own to fall behind.
 */
describe("UomSelect", () => {
  it("writes the unit the way the canonical catalogue does", async () => {
    await withLanguage("pl", () => {
      render(<UomSelect value={PIECE.id} onChange={() => {}} />);

      // common:units.pcs — the one the backend mirrors and the gate guards.
      expect(screen.getAllByText("szt.").length).toBeGreaterThan(0);
      expect(screen.queryByText("pcs")).toBeNull();
      // and the unit's name from the catalogue that translates names
      expect(screen.getByText("Sztuka")).toBeInTheDocument();
    });
  });

  it.each([
    ["1", "łyżka"],
    ["2", "łyżki"],
    ["5", "łyżek"],
    ["", "łyżka"],
  ])("agrees with the amount %s written beside it", async (amount, word) => {
    await withLanguage("pl", () => {
      render(
        <UomSelect
          compact
          value="uom-tbsp"
          amount={amount}
          onChange={() => {}}
        />,
      );

      expect(screen.getByRole("button")).toHaveTextContent(word);
    });
  });

  it("wraps a unit's name on its tile instead of cutting it", async () => {
    const user = userEvent.setup();
    await withLanguage("pl", async () => {
      render(<UomSelect value={PIECE.id} onChange={() => {}} />);

      await user.click(screen.getByRole("button", { name: /Sztuka/ }));
      const dialog = await screen.findByRole("dialog");
      const name = within(dialog).getByText("Sztuka");

      // "Kilogr…" and "Opako…" named no unit at all.
      expect(name).toHaveClass("break-words");
      expect(name).not.toHaveClass("truncate");
    });
  });

  /**
   * The compact trigger shows a symbol, and an `aria-label` of "Unit"
   * replaced it in the name: a voice user saying "pcs" reached nothing
   * (WCAG 2.5.3). The field's name leads and the shown symbol follows.
   */
  it("shows the unit a save will land on as chosen, not as an open question", () => {
    render(
      <UomSelect
        compact
        value={null}
        unitWhenUnset="pcs"
        onChange={() => {}}
      />,
    );
    const trigger = screen.getByRole("button");
    expect(trigger).toHaveTextContent("pcs");
    expect(trigger).not.toHaveTextContent("Unit…");
  });

  it("names the field on the compact trigger while no unit is chosen", () => {
    render(<UomSelect compact value={null} onChange={() => {}} />);

    const trigger = screen.getByRole("button", { name: "Unit…" });
    expect(within(trigger).getByText("Unit…")).not.toHaveClass("sr-only");
  });

  it("keeps the shown symbol in the compact trigger's name", () => {
    render(<UomSelect compact value={PIECE.id} onChange={() => {}} />);

    const trigger = screen.getByRole("button", { name: /^Unit pcs/ });
    expect(trigger).not.toHaveAttribute("aria-label");
  });

  it("closes the modal sheet on Escape", async () => {
    const user = userEvent.setup();
    render(<UomSelect value={PIECE.id} onChange={() => {}} />);

    await user.click(screen.getAllByRole("button")[0]);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("anchors the modal sheet to the bottom of the screen", async () => {
    const user = userEvent.setup();
    render(<UomSelect value={PIECE.id} onChange={() => {}} />);

    await user.click(screen.getAllByRole("button")[0]);
    const sheet = screen.getByTestId("uom-select-sheet");
    expect(sheet).not.toHaveClass("mb-16");
    expect(sheet.style.maxHeight).toBe("85dvh");
  });
  it("leaves the form sheet around it open when Escape closes the picker", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} aria-label="Add to list">
        <UomSelect value={PIECE.id} onChange={() => {}} />
      </Sheet>,
    );

    await user.click(screen.getByRole("button", { name: /piece/i }));
    expect(screen.getByRole("dialog", { name: "Unit" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Unit" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole("dialog", { name: "Add to list" }),
    ).toBeInTheDocument();

    // The next press is the form's.
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("names the units when they could not be loaded and retries them", async () => {
    uomsState.failed = true;
    uomsState.refetch.mockClear();
    try {
      render(<UomSelect value={null} onChange={() => {}} />);
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        "Could not load the units, so no unit can be chosen.",
      );
      await userEvent.click(
        within(alert).getByRole("button", { name: /try again/i }),
      );
      expect(uomsState.refetch).toHaveBeenCalled();
    } finally {
      uomsState.failed = false;
    }
  });
});

describe("UomSelect for a product kept in a rare unit", () => {
  async function open(props: {
    convertibleTo?: string[];
    categoryFilter?: string[];
  }) {
    const user = userEvent.setup();
    render(
      <UomSelect compact inline value={null} onChange={() => {}} {...props} />,
    );
    await user.click(screen.getByRole("button", { name: /unit/i }));
    return within(await screen.findByRole("dialog"));
  }

  beforeEach(() => {
    uomsState.lengths = true;
    localStorage.clear();
  });
  afterEach(() => {
    uomsState.lengths = false;
  });

  it("offers its own unit among the first choices", async () => {
    const panel = await open({ convertibleTo: ["uom-m"] });

    expect(panel.getByRole("button", { name: /Meter$/ })).toBeInTheDocument();
    // The rest of its kind stays behind the toggle.
    expect(panel.queryByRole("button", { name: /Centimeter$/ })).toBeNull();
    expect(
      panel.getByRole("button", { name: "More options" }),
    ).toBeInTheDocument();
  });

  it("shows a list of rare units whole, with no empty toggle", async () => {
    const panel = await open({ categoryFilter: ["Length"] });

    expect(panel.getByRole("button", { name: /Meter$/ })).toBeInTheDocument();
    expect(
      panel.getByRole("button", { name: /Centimeter$/ }),
    ).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: "More options" })).toBeNull();
  });
});
