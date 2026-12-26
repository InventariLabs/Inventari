import { afterEach, describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import i18n from "@/i18n/config";
import userEvent from "@testing-library/user-event";
import RecipeIngredientRow, {
  type IngredientDraft,
} from "./RecipeIngredientRow";
import type { IngredientStockUnit } from "@/modules/recipes/hooks/useIngredientStockUnits";

// The row says the narrowing rule itself, at its own width; the picker is
// a stub here, and it renders the hint it was handed as the real one does.
vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: ({ convertibleHint }: { convertibleHint?: string }) => (
    <div data-testid="uom-select">
      {convertibleHint && (
        <p data-testid="uom-convertible-hint">{convertibleHint}</p>
      )}
    </div>
  ),
}));
// The row asks the catalogue for the unit of the ingredient's stock unit, and
// its category to tell a counted unit from a kilogram. The real `isCountedUom`
// is kept, so the category rule under test is the shipped one.
const uomCatalogue = vi.hoisted(() => ({
  failed: false,
  flat: [] as Array<{ id: string; symbol: string }>,
  categories: [] as Array<{
    id: string;
    name: string;
    uoms: Array<{ id: string; symbol: string }>;
  }>,
}));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>();
  return {
    ...actual,
    useFlatUoms: () => ({
      data: uomCatalogue.failed ? undefined : uomCatalogue.flat,
      isError: uomCatalogue.failed,
    }),
    useUoms: () => ({
      data: uomCatalogue.failed ? undefined : uomCatalogue.categories,
      isLoading: false,
      isError: uomCatalogue.failed,
    }),
  };
});

afterEach(() => {
  uomCatalogue.failed = false;
  uomCatalogue.flat = [];
  uomCatalogue.categories = [];
});
vi.mock("./ExclusionToggle", () => ({
  ExclusionToggle: () => <div data-testid="exclusion-toggle" />,
}));
vi.mock("./AllergenPicker", () => ({
  AllergenPicker: () => <div data-testid="allergen-picker" />,
}));
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const draft: IngredientDraft = {
  sort_order: 0,
  _key: 1,
  name: "ryż",
  quantity: "200",
  uom_id: null,
  uom_symbol: null,
  calories_kcal_per_100g: "",
  price: "",
  price_uom_id: null,
  is_optional: false,
  is_spice: false,
  picking_skip: null,
  template_id: null,
  allergens: [],
};

async function renderExpanded(
  ing: Partial<IngredientDraft> = {},
  stockUnit?: IngredientStockUnit,
) {
  const user = userEvent.setup();
  render(
    <RecipeIngredientRow
      ing={{ ...draft, ...ing }}
      idx={0}
      errors={{}}
      onUpdate={vi.fn()}
      onRemove={vi.fn()}
      onNameBlur={vi.fn()}
      stockUnit={stockUnit}
    />,
  );
  // kcal and price live behind the row's "more options" disclosure.
  await user.click(screen.getByRole("button", { expanded: false }));
}

describe("RecipeIngredientRow — the unit beside a number", () => {
  it("names the calorie unit once while the field is still empty", async () => {
    await renderExpanded();

    // The suffix carries it; the placeholder does not say it a second time, so
    // an empty field reads "kcal/100g" once.
    expect(screen.getAllByText("kcal/100g")).toHaveLength(1);
    expect(
      screen.getByPlaceholderText("0"),
      "the calorie field asks for a number, not for its own unit",
    ).toBeInTheDocument();
  });

  it("names it once again when the field has a value", async () => {
    await renderExpanded({ calories_kcal_per_100g: "130" });

    expect(screen.getAllByText(/kcal\/100g/)).toHaveLength(1);
  });

  it("reads a stored calorie value with the reader's decimal separator", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      await renderExpanded({ calories_kcal_per_100g: "304.50" });

      expect(screen.getByText("304,5 kcal/100g")).toBeInTheDocument();
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("asks only the price for an ingredient with no unit chosen yet", async () => {
    await renderExpanded();

    // With no unit there is no amount of it to have paid for: the price
    // alone is asked, and no raw key leaks into the row.
    expect(screen.getByLabelText("Price")).toBeInTheDocument();
    expect(screen.queryByLabelText("Amount bought")).not.toBeInTheDocument();
    expect(screen.queryByText(/form\.unit/)).not.toBeInTheDocument();
  });

  it("keeps the disclosure at a 44px touch target below md", () => {
    // Measured at 390x844: the chevron was 24x24 — smaller than the text
    // beside it and half the floor — in a row whose neighbours are fields a
    // thumb aims at, so a miss collapsed the wrong line. The size is stated
    // at the call site because `content` hands the height back by design.
    render(
      <RecipeIngredientRow
        ing={draft}
        idx={0}
        errors={{}}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
        onNameBlur={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { expanded: false })).toHaveClass(
      "min-h-touch",
      "min-w-touch",
      "md:min-h-0",
      "md:min-w-0",
    );
  });
});

describe("RecipeIngredientRow — the name row on a phone", () => {
  function renderRow() {
    render(
      <RecipeIngredientRow
        ing={draft}
        idx={0}
        errors={{}}
        onUpdate={vi.fn()}
        onRemove={vi.fn()}
        onNameBlur={vi.fn()}
      />,
    );
  }

  it("gives the name a phone's whole first line, the actions under it", () => {
    // Measured at 390x844: the name input was 72px wide beside the chip, the
    // chevron and the delete button in one line, so only 'Na' of the
    // placeholder showed.
    renderRow();

    const nameInput = screen.getByRole("textbox", {
      name: /ingredient name/i,
    });
    expect(nameInput.closest(".col-span-2")).not.toBeNull();
  });

  it("keeps the two actions in one cell, so neither drops alone", () => {
    renderRow();

    const actions = screen.getByRole("button", {
      name: /^remove$/i,
    }).parentElement;
    expect(actions).toContainElement(
      screen.getByRole("button", { name: /more options/i }),
    );
    expect(actions).toHaveClass("col-start-3", "sm:col-start-4");
    expect(actions?.parentElement).toHaveClass("grid");
  });

  it("keeps the delete button at a 44px touch target below md", () => {
    renderRow();

    expect(screen.getByRole("button", { name: /^remove$/i })).toHaveClass(
      "min-h-touch",
      "min-w-touch",
      "md:min-h-0",
      "md:min-w-0",
    );
  });
});

describe("RecipeIngredientRow — a counted unit with nothing saying what it measures", () => {
  const pieceCatalogue = () => {
    uomCatalogue.categories = [
      {
        id: "cat-unit",
        name: "Unit",
        uoms: [{ id: "u-pcs", symbol: "pcs" }],
      },
    ];
    uomCatalogue.flat = [{ id: "u-pcs", symbol: "pcs" }];
  };

  it("points at the product card's weight or volume per piece", async () => {
    // The picker offered only "pcs." and the hint named the rule but not the
    // way out: the card's per-piece measure is what puts ml on one scale
    // with the stocked piece.
    pieceCatalogue();

    await renderExpanded({}, { uomId: "u-pcs", measureUomIds: [] });

    expect(screen.getByTestId("uom-convertible-hint")).toHaveTextContent(
      "of one piece on the product card",
    );
  });

  it("names the stock unit the way the reader's language writes it", async () => {
    // The hint printed the raw symbol ("przeliczalne na pcs") where every
    // other Polish screen says "szt.".
    pieceCatalogue();
    await act(() => i18n.changeLanguage("pl"));
    try {
      await renderExpanded({}, { uomId: "u-pcs", measureUomIds: [] });

      const hint = screen.getByTestId("uom-convertible-hint").textContent;
      expect(hint).toContain("szt.");
      expect(hint).not.toContain("pcs");
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });

  it("does not name the stock unit by its id when the units failed to load", async () => {
    // The hint falls back to the unit's id when the catalogue has no symbol
    // for it, which is what a failed request looked like: "Only units
    // convertible into 3f2a… are offered."
    pieceCatalogue();
    uomCatalogue.failed = true;

    await renderExpanded({}, { uomId: "u-pcs", measureUomIds: ["u-ml"] });

    expect(screen.queryByTestId("uom-convertible-hint")).toBeNull();
  });

  it("says the measure's units are offered once the card carries it", async () => {
    // The sentence says the measure's units are offered as well, once the
    // card's weight or volume makes g and ml readable as it.
    pieceCatalogue();

    await renderExpanded({}, { uomId: "u-pcs", measureUomIds: ["u-ml"] });

    const hint = screen.getByTestId("uom-convertible-hint").textContent;
    expect(hint).toBe(
      "You can pick pcs. or a unit of weight or volume: the product card says how much one piece holds.",
    );
  });

  it("points at the card's measure for a bulk package too", async () => {
    // A pack is counted like a piece, and the card's weight or volume per
    // unit is the same bridge for it (ADR-015) — the way out must not stop
    // at the Unit category.
    uomCatalogue.categories = [
      {
        id: "cat-pack",
        name: "Pack",
        uoms: [{ id: "u-pack", symbol: "pack" }],
      },
    ];
    uomCatalogue.flat = [{ id: "u-pack", symbol: "pack" }];

    await renderExpanded({}, { uomId: "u-pack", measureUomIds: [] });

    expect(screen.getByTestId("uom-convertible-hint")).toHaveTextContent(
      "of one piece on the product card",
    );
  });

  it("keeps a measured unit's plain rule — the card's measure is not its way out", async () => {
    // Length has a scale of its own; "enter weight or volume per piece"
    // would send the reader to a field that does not move a centimetre.
    uomCatalogue.categories = [
      {
        id: "cat-length",
        name: "Length",
        uoms: [{ id: "u-cm", symbol: "cm" }],
      },
    ];
    uomCatalogue.flat = [{ id: "u-cm", symbol: "cm" }];

    await renderExpanded({}, { uomId: "u-cm", measureUomIds: [] });

    const hint = screen.getByTestId("uom-convertible-hint").textContent;
    expect(hint).toBe("You can pick any unit that converts into cm");
  });
});

describe("RecipeIngredientRow — a line renamed over its link", () => {
  it("names the linked product the stock and cost still read", async () => {
    // The name is a read key, but typing another one does not unlink the
    // line: the badge has to say which product still answers for it.
    await renderExpanded({
      name: "Sól morska gruboziarnista z delikatesów",
      template_id: "tpl-rock-salt",
      template_name: "Sól kłodawska kamienna niejodowana",
    });

    expect(
      screen.getByText("Linked product: Sól kłodawska kamienna niejodowana"),
    ).toBeInTheDocument();
  });
});
