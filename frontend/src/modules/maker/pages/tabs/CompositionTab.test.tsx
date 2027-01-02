import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import {
  act,
  render,
  screen,
  fireEvent,
  renderHook,
  waitFor,
  within,
} from "@testing-library/react";
import { CompositionTab } from "./CompositionTab";
import { tFor, withLanguage } from "@/test/mocks/i18n";
import { mockPhoneViewport, mockResizableViewport } from "@/test/viewport";
import { QueryWrapper } from "@/test/queryWrapper";
import type { BomLine, MakerRecipe } from "@/modules/maker/types/maker";
import type { ProductSearchResult } from "@/modules/warehouse/api/documents_products";
import { useRecordOnPhone } from "@/hooks/useRecordOnPhone";

const updateRecipeMutate = vi.fn();
const updateBomLineMutate = vi.fn();
const addBomLineMutate = vi.fn();
const deleteBomLineMutate = vi.fn();

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useUpdateMakerRecipe: () => ({
    mutateAsync: updateRecipeMutate,
    isPending: false,
  }),
  useUpdateBomLine: () => ({
    mutateAsync: updateBomLineMutate,
    isPending: false,
  }),
  useAddBomLineToRecipe: () => ({
    mutate: addBomLineMutate,
    isPending: false,
  }),
  useLinkMissingIngredient: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteBomLine: () => ({
    mutateAsync: deleteBomLineMutate,
    isPending: false,
  }),
  useSetIngredientPrice: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
}));

// The open drafts that read the BOM, asked only while a confirmation that
// quotes their number is open.
const drafts = vi.hoisted(() => ({
  items: [] as { recipe_id: string }[],
  // The read has not answered (or failed): the count is unknown.
  unknown: false,
}));
vi.mock("@/modules/maker/hooks/useProduction", () => ({
  useProductionOrders: (_params: unknown, options?: { enabled?: boolean }) => ({
    data:
      options?.enabled === false || drafts.unknown
        ? undefined
        : { items: drafts.items },
    isError: drafts.unknown,
  }),
}));

const unitsRead = vi.hoisted(() => ({ failed: false }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: toastError },
}));

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/shared/hooks/useUoms")>()),
  useFlatUoms: () => ({
    data: unitsRead.failed
      ? undefined
      : [
          {
            id: "uom-kg",
            symbol: "kg",
            name: "Kilogram",
            category_id: "cat-weight",
            factor: 1000,
          },
        ],
    isError: unitsRead.failed,
    refetch: vi.fn(),
  }),
  // UomSelect reads the categorised list; the flat one is for lookups.
  useUoms: () => ({
    data: [
      {
        id: "cat-weight",
        name: "Weight",
        uoms: [
          {
            id: "uom-kg",
            symbol: "kg",
            name: "Kilogram",
            category_id: "cat-weight",
            factor: 1000,
          },
        ],
      },
      {
        id: "cat-length",
        name: "Length",
        uoms: [
          {
            id: "uom-m",
            symbol: "m",
            name: "Meter",
            category_id: "cat-length",
            factor: 1,
          },
          {
            id: "uom-cm",
            symbol: "cm",
            name: "Centimeter",
            category_id: "cat-length",
            factor: 0.01,
          },
        ],
      },
      {
        id: "cat-count",
        name: "Count",
        uoms: [
          {
            id: "uom-pcs",
            symbol: "pcs",
            name: "Piece",
            category_id: "cat-count",
            factor: 1,
          },
        ],
      },
    ],
    isLoading: false,
  }),
}));

// Which products have a recipe of their own.
const withRecipe = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("@/modules/maker/hooks/useBom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/maker/hooks/useBom")>()),
  useTemplateIdsWithBom: () => ({ data: withRecipe.ids }),
}));

vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: ({
    onSelect,
  }: {
    onSelect: (product: ProductSearchResult) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({
          product_template_id: "tpl-oats",
          name: "Oats",
          sku: null,
          barcode: null,
          brand: null,
          // The catalogue's own unit for this product. A product with none
          // leaves the picker empty on purpose (the maker cannot tell whether
          // the line's unit would be convertible), and these tests are about
          // adding a line, not about that case.
          uom_id: "uom-kg",
          uom_symbol: "kg",
          image_url: null,
          is_stub: false,
        })
      }
    >
      pick-ingredient
    </button>
  ),
}));

const line: BomLine = {
  id: "line-1",
  organization_id: "org-1",
  recipe_id: "recipe-1",
  parent_template_id: "tpl-1",
  child_template_id: "tpl-oats",
  child_template_name: "Oats",
  qty_per_batch: "2.0000",
  uom_id: "uom-kg",
  unit: "kg",
  yield_loss_pct: "0.00",
  make_fresh: false,
  notes: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  typed_unit_price_in_use: false,
  unit_mismatch: false,
};

const recipe: MakerRecipe = {
  id: "r-1",
  organization_id: "org-1",
  output_template_id: "tpl-1",
  name: "Granola Bars",
  batch_yield_qty: "5",
  batch_yield_uom_id: null,
  process_steps: [
    { text: "Heat oven", minutes: null },
    { text: "Mix dry ingredients", minutes: null },
  ],
  reference_price: null,
  is_default: true,
  consumption_rule: "WARN",
  source_recipe_id: null,
  source_snapshot_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  output_template_name: "Granola Bars 500g",
  cost_lines: [],
  lines: [],
  estimated_unit_cost: null,
};

function renderTab(overrides: Partial<MakerRecipe> = {}) {
  render(
    <QueryWrapper>
      <CompositionTab recipe={{ ...recipe, ...overrides }} />
    </QueryWrapper>,
  );
}

describe("CompositionTab yield editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.items = [];
    drafts.unknown = false;
    withRecipe.ids = [];
    // The tab edits the formula, so the tests render the manager's account.
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("gives the yield editor's field and buttons one height", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-yield-edit"));

    const input = screen.getByTestId("maker-yield-input");
    expect(input).toHaveClass("h-control", "md:h-10");
    expect(input).not.toHaveClass("h-8");
    for (const name of ["Save", "Cancel"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toHaveClass("h-touch", "md:h-10");
      expect(button).not.toHaveClass("md:h-8");
    }
  });

  it("edits the batch yield quantity via PATCH", async () => {
    renderTab();
    expect(screen.getByText("This recipe makes 5")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    const input = screen.getByTestId("maker-yield-input");
    fireEvent.change(input, { target: { value: "8" } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-yield-save"));
    });

    expect(updateRecipeMutate).toHaveBeenCalledWith({
      recipeId: "r-1",
      data: { batch_yield_qty: "8" },
    });
  });

  it("asks first, naming the open drafts it changes, when drafts read the BOM", async () => {
    drafts.items = [{ recipe_id: "r-1" }, { recipe_id: "r-1" }];
    drafts.items.push({ recipe_id: "another" });
    renderTab();

    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    fireEvent.change(screen.getByTestId("maker-yield-input"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByTestId("maker-yield-save"));

    expect(updateRecipeMutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Planned batches: 2. Each keeps the amount it was planned at; the recipe's ingredients are read when it closes.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(updateRecipeMutate).toHaveBeenCalledWith({
      recipeId: "r-1",
      data: { batch_yield_qty: "8" },
    });
  });

  it("asks before saving when the count of open drafts is not known", async () => {
    drafts.unknown = true;
    renderTab();

    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    fireEvent.change(screen.getByTestId("maker-yield-input"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByTestId("maker-yield-save"));

    expect(updateRecipeMutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Planned batches keep the amount they were planned at; the recipe's ingredients are read when they close. How many there are is not known.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(updateRecipeMutate).toHaveBeenCalledWith({
      recipeId: "r-1",
      data: { batch_yield_qty: "8" },
    });
  });

  it("names the yield's unit when the BOM takes it from its product", () => {
    // A BOM made in its product's unit stores no unit of its own; the server
    // sends the product's symbol, and the header beside this tab already
    // reads "This recipe makes 5 kg".
    renderTab({ batch_yield_uom_id: null, batch_yield_uom_symbol: "kg" });

    expect(screen.getByText("This recipe makes 5 kg")).toBeInTheDocument();
  });

  it("shows the yield without the column's zero padding, and edits it that way", () => {
    renderTab({ batch_yield_qty: "12.0000" });
    expect(screen.getByText("This recipe makes 12")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    expect(screen.getByTestId("maker-yield-input")).toHaveValue("12");
  });

  it("reads and sends the yield with the reader's decimal mark", async () => {
    await withLanguage("pl", async () => {
      renderTab({ batch_yield_qty: "2.5000" });
      fireEvent.click(screen.getByTestId("maker-yield-edit"));
      const input = screen.getByTestId("maker-yield-input");
      expect(input).toHaveValue("2,5");

      fireEvent.change(input, { target: { value: "3,25" } });
      await act(async () => {
        fireEvent.click(screen.getByTestId("maker-yield-save"));
      });

      expect(updateRecipeMutate).toHaveBeenCalledWith({
        recipeId: "r-1",
        data: { batch_yield_qty: "3.25" },
      });
    });
  });

  it("refuses a zero yield out loud instead of silently restoring the old one", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    fireEvent.change(screen.getByTestId("maker-yield-input"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByTestId("maker-yield-save"));

    expect(updateRecipeMutate).not.toHaveBeenCalled();
    // The field stays open — the user's value is still there to correct.
    expect(screen.getByTestId("maker-yield-input")).toBeInTheDocument();
  });

  it("explains what the number means once the field is open", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    expect(
      screen.getByText(/How much one batch of this recipe makes/),
    ).toBeInTheDocument();
  });

  it("keeps the yield and loss out of the ingredients' header, so a phone has room", () => {
    // At 390 px a header with the editors beside its description pushed the
    // yield and loss pencils past the card's edge. They sit in the folded
    // settings below the ingredients instead, on a line of their own.
    renderTab();
    // The heading, its description, then the card the ingredients are in.
    const card = screen.getByText("Ingredients").parentElement
      ?.parentElement as HTMLElement;
    expect(card).not.toContainElement(screen.getByTestId("maker-yield-edit"));
    expect(screen.getByTestId("maker-recipe-settings")).toContainElement(
      screen.getByTestId("maker-yield-edit"),
    );
  });

  it("wraps the open yield editor's controls instead of pushing Cancel off screen", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-yield-edit"));

    const save = screen.getByTestId("maker-yield-save");
    const row = save.parentElement as HTMLElement;
    expect(row.className).toContain("flex-wrap");
    expect(row.className).toContain("max-w-full");
  });
});

/** Picks the ingredient and, as nothing presets it, the line's unit. */
function pickIngredient() {
  fireEvent.click(screen.getByRole("button", { name: "pick-ingredient" }));
  fireEvent.click(screen.getByRole("button", { name: /^(Unit|Jednostka)/ }));
  fireEvent.click(screen.getByRole("button", { name: /Kilogram/ }));
}

describe("CompositionTab ingredients", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.items = [];
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("offers the add form on an empty recipe instead of a dead end", () => {
    renderTab();
    expect(
      screen.getByText("No ingredients yet — add the first one below."),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("maker-composition-add-line"),
    ).toBeInTheDocument();
  });

  it("asks nothing of an account that has no add form", () => {
    signInWith(["maker:read"]);
    renderTab();

    expect(screen.getByText("No ingredients yet.")).toBeInTheDocument();
    expect(screen.queryByText(/add the first one/i)).not.toBeInTheDocument();
  });

  it("adds an ingredient to this recipe, not to the product's default one", () => {
    renderTab();
    pickIngredient();
    fireEvent.change(screen.getByTestId("maker-composition-qty-input"), {
      target: { value: "1.5" },
    });
    fireEvent.click(screen.getByTestId("maker-composition-add-line"));

    expect(addBomLineMutate).toHaveBeenCalledWith(
      {
        recipeId: "r-1",
        data: {
          child_template_id: "tpl-oats",
          qty_per_batch: "1.5",
          unit: "kg",
          uom_id: "uom-kg",
          yield_loss_pct: "0",
          notes: null,
          group_name: null,
        },
      },
      expect.objectContaining({ onSuccess: expect.any(Function) }),
    );
  });

  it("sends yield loss and notes from the More section", () => {
    renderTab();
    pickIngredient();
    fireEvent.click(screen.getByTestId("maker-composition-more-toggle"));
    fireEvent.change(screen.getByTestId("maker-composition-yield-input"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByTestId("maker-composition-notes-input"), {
      target: { value: "Peel before weighing" },
    });
    fireEvent.click(screen.getByTestId("maker-composition-add-line"));

    expect(addBomLineMutate.mock.calls[0][0].data).toMatchObject({
      yield_loss_pct: "12",
      notes: "Peel before weighing",
    });
  });

  it("keeps the extra fields folded away until asked for", () => {
    renderTab();
    expect(
      screen.queryByTestId("maker-composition-yield-input"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-composition-notes-input"),
    ).not.toBeInTheDocument();
  });

  it("keeps the add button disabled until a product and a positive qty are set", () => {
    renderTab();
    expect(screen.getByTestId("maker-composition-add-line")).toBeDisabled();

    pickIngredient();
    expect(screen.getByTestId("maker-composition-add-line")).toBeEnabled();

    fireEvent.change(screen.getByTestId("maker-composition-qty-input"), {
      target: { value: "0" },
    });
    expect(screen.getByTestId("maker-composition-add-line")).toBeDisabled();
  });

  it("renders line amounts without the scale padding", () => {
    renderTab({ lines: [{ ...line, yield_loss_pct: "7.50" }] });
    expect(screen.getByText("2 kg")).toBeInTheDocument();
    expect(screen.getByText("+7.5%")).toBeInTheDocument();
  });

  it("opens a line's numbers as this reader writes them and sends them back", async () => {
    signInWith(["maker:read", "maker:manage"]);
    await withLanguage("pl", async () => {
      renderTab({
        lines: [{ ...line, qty_per_batch: "13.0000", yield_loss_pct: "0.00" }],
      });
      const t = tFor("maker");
      fireEvent.click(screen.getByRole("button", { name: t("detail.edit") }));
      const qty = screen.getByRole("textbox", {
        name: t("detail.line.qtyLabel"),
      });
      const loss = screen.getByRole("textbox", {
        name: t("detail.line.yieldLabel"),
      });
      expect(qty).toHaveValue("13");
      expect(loss).toHaveValue("0");
      // Named on screen too, not only to a screen reader.
      for (const key of [
        "detail.line.qtyLabel",
        "detail.line.yieldLabel",
        "composition.classLabel",
      ]) {
        expect(
          screen.getByText(t(key), { selector: "label" }),
        ).toBeInTheDocument();
      }

      fireEvent.change(qty, { target: { value: "13,5" } });
      fireEvent.change(loss, { target: { value: "2,5" } });
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: tFor("common")("actions.save") }),
        );
      });

      expect(updateBomLineMutate).toHaveBeenCalledWith({
        recipeId: "r-1",
        lineId: "line-1",
        data: {
          qty_per_batch: "13.5",
          yield_loss_pct: "2.5",
          uom_id: "uom-kg",
          group_name: "",
        },
      });
    });
    signOut();
  });

  it("takes a new line's quantity with the reader's decimal mark", async () => {
    await withLanguage("pl", () => {
      renderTab();
      pickIngredient();
      fireEvent.change(screen.getByTestId("maker-composition-qty-input"), {
        target: { value: "1,5" },
      });
      fireEvent.click(screen.getByTestId("maker-composition-add-line"));

      expect(addBomLineMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ qty_per_batch: "1.5" }),
        }),
        expect.anything(),
      );
    });
  });

  it("marks a line whose unit cannot be read as the stock unit", () => {
    renderTab({ lines: [{ ...line, unit_mismatch: true }] });

    expect(
      screen.getByTestId("maker-composition-unit-mismatch"),
    ).toHaveTextContent(/set one before the next batch/);
  });

  it("leaves a line whose unit reads as the stock unit unmarked", () => {
    renderTab({ lines: [line] });

    expect(
      screen.queryByTestId("maker-composition-unit-mismatch"),
    ).not.toBeInTheDocument();
  });

  it("lets an ingredient row wrap, and writes the whole name", () => {
    // jsdom has no layout, so the wrap is pinned by its classes: on a phone
    // the name has the row beside the thumbnail and takes a second line
    // rather than being cut.
    renderTab({ lines: [line] });
    const name = screen.getByText(line.child_template_name ?? "", {
      selector: "span.break-words",
    });
    expect(name.className).not.toContain("truncate");
    expect(name.className).toContain("basis-[calc(100%-2.5rem)]");
    const row = name.parentElement as HTMLElement;
    expect(row.className).toContain("flex-wrap");
    expect(name.className).toContain("min-w-[7rem]");
    // The amount, the yield note and the actions travel as one group, so they
    // drop under the name together instead of one by one.
    const amount = screen.getByText("2 kg");
    expect(amount.parentElement?.className).toContain("ml-auto");
  });

  it("writes line amounts with the translated unit and the reader's decimal mark", async () => {
    // "2.5 pcs" was the wire's sentence; the interface's is "2,5 szt.".
    // One formatter owns the number and the unit together.
    await withLanguage("pl", () => {
      renderTab({
        lines: [{ ...line, qty_per_batch: "2.5000", unit: "pcs" }],
      });

      expect(screen.getByText("2,5 szt.")).toBeInTheDocument();
      expect(screen.queryByText(/2\.5\s+pcs/)).not.toBeInTheDocument();
    });
  });

  it("says how many open drafts the removal changes", () => {
    drafts.items = [{ recipe_id: "r-1" }];
    renderTab({ lines: [line] });

    fireEvent.click(screen.getByTestId("maker-composition-delete-line"));

    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Planned batches: 1. The recipe changes what they take when they close.",
    );
  });

  it("says the removal may change open drafts when their count is not known", () => {
    drafts.unknown = true;
    renderTab({ lines: [line] });

    fireEvent.click(screen.getByTestId("maker-composition-delete-line"));

    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Planned batches take the recipe when they close; how many there are is not known.",
    );
  });

  it("removes an ingredient only after the confirmation is accepted", async () => {
    renderTab({ lines: [line] });
    fireEvent.click(screen.getByTestId("maker-composition-delete-line"));
    expect(deleteBomLineMutate).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    });

    expect(deleteBomLineMutate).toHaveBeenCalledWith({
      recipeId: "r-1",
      lineId: "line-1",
    });
  });

  it("edits the unit with the shared picker, showing the line's own unit once", () => {
    // The native list this replaced opened with the current unit as a blank
    // option and then listed it again with a raw English name from the
    // database — "kg" above "kg — Kilogram" in a Polish interface.
    renderTab({ lines: [line] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const pickers = screen.getAllByRole("button", { name: /^Unit\b/ });
    // The rule card's own select lists its options; the unit picker none.
    expect(
      screen
        .queryAllByRole("option")
        .filter((o) => !o.closest('[data-testid="maker-consumption-rule"]')),
    ).toHaveLength(0);
    expect(
      screen.getAllByRole("button", { name: "Unit kg" }).length,
    ).toBeGreaterThan(0);
    expect(pickers.every((b) => !b.textContent?.includes("Kilogram"))).toBe(
      true,
    );
  });
});

describe("CompositionTab units offered to a line being edited", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    drafts.items = [];
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  function openUnits(overrides: Partial<BomLine>, phone = false) {
    renderTab({ lines: [{ ...line, ...overrides }] });
    // On a phone a line's actions open with its row.
    if (phone) fireEvent.click(screen.getByRole("button", { name: /Oats/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    // The line's editor stands above the form that adds an ingredient.
    fireEvent.click(screen.getAllByRole("button", { name: /^Unit\b/ })[0]);
    return within(screen.getByRole("dialog", { name: "Unit" }));
  }

  it.each([false, true])(
    "offers a product kept in metres its own unit at once (phone: %s)",
    (phone) => {
      if (phone) mockPhoneViewport();
      const panel = openUnits(
        { uom_id: "uom-m", unit: "m", stock_uom_id: "uom-m" },
        phone,
      );

      expect(panel.getByRole("button", { name: /Meter$/ })).toBeVisible();
      // The rest of its kind waits behind "More options".
      expect(panel.queryByRole("button", { name: /Centimeter$/ })).toBeNull();
      expect(panel.queryByRole("button", { name: /Kilogram$/ })).toBeNull();
      expect(panel.queryByRole("button", { name: /Piece$/ })).toBeNull();
    },
  );

  it("also offers the kind of unit the product states its weight in", () => {
    const panel = openUnits({
      uom_id: "uom-pcs",
      unit: "pcs",
      stock_uom_id: "uom-pcs",
      measure_uom_ids: ["uom-kg"],
    });

    expect(panel.getByRole("button", { name: /Piece$/ })).toBeVisible();
    expect(panel.getByRole("button", { name: /Kilogram$/ })).toBeVisible();
    expect(panel.queryByRole("button", { name: /Meter$/ })).toBeNull();
  });

  it("still names the unit of a line its product cannot be read in", () => {
    renderTab({
      lines: [{ ...line, stock_uom_id: "uom-m", unit_mismatch: true }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(screen.getByRole("button", { name: "Unit kg" })).toBeInTheDocument();
  });

  it("offers every unit when the product names none", () => {
    const panel = openUnits({ stock_uom_id: null });

    expect(panel.getByRole("button", { name: /Kilogram$/ })).toBeVisible();
    expect(panel.getByRole("button", { name: /Piece$/ })).toBeVisible();
  });
});

describe("CompositionTab line class", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateBomLineMutate.mockResolvedValue(undefined);
    drafts.items = [];
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("puts a line written before classes into one", async () => {
    renderTab({ lines: [line] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    fireEvent.change(
      screen.getByRole("textbox", { name: "Class (optional)" }),
      {
        target: { value: "Meat class I" },
      },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(updateBomLineMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        lineId: "line-1",
        data: expect.objectContaining({ group_name: "Meat class I" }),
      }),
    );
  });

  it("takes a line out of its class when the class is cleared", async () => {
    renderTab({ lines: [{ ...line, group_name: "Meat class I" }] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const field = screen.getByRole("textbox", { name: "Class (optional)" });
    expect(field).toHaveValue("Meat class I");
    fireEvent.change(field, { target: { value: "  " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(updateBomLineMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ group_name: "" }),
      }),
    );
  });
});

describe("CompositionTab legacy unit while the units are unavailable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.items = [];
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    unitsRead.failed = false;
    signOut();
  });

  const legacy = { ...line, uom_id: null };

  it("reads a legacy line's unit back off its symbol once the catalogue is there", () => {
    renderTab({ lines: [legacy] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(
      screen.getAllByRole("button", { name: "Unit kg" }).length,
    ).toBeGreaterThan(0);
  });

  it("does not open the editor on a unit that only looks unset when the units failed", () => {
    // With no catalogue the symbol resolves to nothing and the picker would
    // show an em dash for a line that has a unit.
    unitsRead.failed = true;
    renderTab({ lines: [legacy] });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("maker-yield-input")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
  });
});

describe("CompositionTab process steps editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.items = [];
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  it("adds and removes steps, then saves the list via PATCH", async () => {
    renderTab();
    expect(screen.getByText("Heat oven")).toBeInTheDocument();
    expect(screen.getByText("Mix dry ingredients")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("maker-steps-edit"));

    // Add a new step.
    fireEvent.change(screen.getByTestId("maker-steps-input"), {
      target: { value: "Bake for 20 min" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    expect(screen.getByText("Bake for 20 min")).toBeInTheDocument();

    // Remove the second step.
    const deleteButtons = screen.getAllByLabelText("Delete");
    fireEvent.click(deleteButtons[1]);
    expect(screen.queryByText("Mix dry ingredients")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-steps-save"));
    });

    expect(updateRecipeMutate).toHaveBeenCalledWith({
      recipeId: "r-1",
      data: {
        process_steps: [
          { text: "Heat oven", minutes: null, wait_minutes: null },
          { text: "Bake for 20 min", minutes: null, wait_minutes: null },
        ],
      },
    });
  });

  it("keeps a multi-line step intact and adds it with ctrl+enter", async () => {
    renderTab({ process_steps: [] });
    fireEvent.click(screen.getByTestId("maker-steps-edit"));

    const field = screen.getByTestId("maker-steps-input");
    expect(field.tagName).toBe("TEXTAREA");

    const longStep = "Zmielić mięso\nDodać przyprawy i wymieszać";
    fireEvent.change(field, { target: { value: longStep } });
    // A bare Enter belongs to the text now, not to the form: the draft is
    // untouched and the field keeps what was typed.
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveValue(longStep);
    expect(screen.queryByLabelText("Delete")).not.toBeInTheDocument();

    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    await act(async () => {
      fireEvent.click(screen.getByTestId("maker-steps-save"));
    });

    expect(updateRecipeMutate).toHaveBeenCalledWith({
      recipeId: "r-1",
      data: {
        process_steps: [{ text: longStep, minutes: null, wait_minutes: null }],
      },
    });
  });

  it("cancels editing without saving", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-steps-edit"));
    fireEvent.change(screen.getByTestId("maker-steps-input"), {
      target: { value: "Unwanted step" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add step" }));
    fireEvent.click(screen.getByLabelText("Cancel"));

    expect(updateRecipeMutate).not.toHaveBeenCalled();
    // Read-only list is restored without the unsaved step.
    expect(screen.queryByText("Unwanted step")).not.toBeInTheDocument();
    expect(screen.getByText("Heat oven")).toBeInTheDocument();
  });

  it("labels the edit affordance so an empty recipe shows a way in", () => {
    renderTab({ process_steps: [] });
    expect(screen.getByTestId("maker-steps-edit")).toHaveTextContent(
      "Add steps",
    );
  });
});

describe("CompositionTab explains itself", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.items = [];
    // Only a recipe with a sub-assembly is offered the nested view.
    withRecipe.ids = [];
    // These hints sit inside the manager's editing affordances, so the
    // account that can edit is the one that reads them.
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => {
    signOut();
  });

  /** The empty tab was the one screen with no answer to "what is this for?". */
  it("says what a BOM is while there is nothing else to read", () => {
    renderTab({ lines: [] });

    const intro = screen.getByTestId("maker-composition-intro");
    expect(intro).toHaveTextContent(/list of what goes into one batch/i);
    expect(intro).toHaveTextContent(/the Cost tab/i);
  });

  it("gets out of the way once the first ingredient is there", () => {
    renderTab({ lines: [line] });

    expect(
      screen.queryByTestId("maker-composition-intro"),
    ).not.toBeInTheDocument();
  });

  it("keeps the rare settings folded under one heading", () => {
    renderTab({ lines: [line] });

    const more = screen.getByTestId("maker-recipe-settings");
    expect(more).not.toHaveAttribute("open");
    expect(more).toHaveTextContent("More settings");
    expect(more).toContainElement(screen.getByTestId("maker-yield-edit"));
    expect(more).toContainElement(screen.getByTestId("maker-consumption-rule"));
    // Nothing here has a recipe of its own, so there is nothing to nest.
    expect(screen.queryByTestId("maker-composition-tree-toggle")).toBeNull();
  });

  /** The hint says how recipes nest and how a line is re-parented, and when
   *  opening the view is worth it — not a list of gestures to find out. */
  it("says when the nested view is worth opening", () => {
    withRecipe.ids = ["tpl-oats"];
    renderTab({ lines: [line] });
    expect(screen.getByTestId("maker-recipe-settings")).toContainElement(
      screen.getByTestId("maker-composition-tree-toggle"),
    );

    const hint = screen.getByTestId("maker-composition-tree-hint");
    expect(hint).toHaveTextContent(/a recipe can be nested inside another/i);
    expect(hint).toHaveTextContent(
      /dragging one onto another moves it into that ingredient's recipe/i,
    );
    expect(hint).toHaveTextContent(
      /worth opening only when an ingredient has a recipe of its own/i,
    );
  });

  /**
   * The field answers "how much to reserve", and the question people bring to
   * it is "how much did I lose" — which is measured when the order is closed.
   */
  it("says the loss field is a planning figure and that zero is normal", () => {
    renderTab();
    fireEvent.click(screen.getByTestId("maker-composition-more-toggle"));

    const hint = screen.getByTestId("maker-composition-yield-hint");
    expect(hint).toHaveTextContent(/planning figure/i);
    expect(hint).toHaveTextContent(/Leaving it at 0 is normal/i);
    expect(screen.getByTestId("maker-composition-yield-input")).toHaveAttribute(
      "aria-describedby",
      hint.id,
    );
  });
});

describe("CompositionTab ingredient thumbnails", () => {
  it("shows the ingredient's picture when the product has one", () => {
    renderTab({
      lines: [
        { ...line, child_template_image_url: "https://img.example/oats.png" },
      ],
    });

    const img = screen.getByAltText("");
    expect(img).toHaveAttribute("src", "https://img.example/oats.png");
  });

  it("stays with the icon when the ingredient has no picture", () => {
    renderTab({ lines: [line] });

    expect(screen.queryByAltText("")).not.toBeInTheDocument();
  });
});

describe("CompositionTab on a phone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.items = [];
    drafts.unknown = false;
    signInWith(["maker:read", "maker:write", "maker:manage", "items:write"]);
    mockPhoneViewport();
  });

  afterEach(() => {
    signOut();
  });

  it("keeps a line's edit and remove behind a press on its row", () => {
    renderTab({ lines: [line] });
    const row = screen.getByRole("button", { name: /Oats/ });

    expect(row).toHaveTextContent("2 kg");
    expect(row).toHaveTextContent("No price");
    expect(
      screen.queryByTestId("maker-composition-delete-line"),
    ).not.toBeInTheDocument();

    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit product Oats" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Set price" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("maker-composition-delete-line"));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("edits a line in place", async () => {
    updateBomLineMutate.mockResolvedValue({});
    renderTab({ lines: [line] });
    fireEvent.click(screen.getByRole("button", { name: /Oats/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Qty per batch"), {
      target: { value: "3" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(updateBomLineMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        lineId: "line-1",
        data: expect.objectContaining({ qty_per_batch: "3" }),
      }),
    );
  });

  it("opens the add form from the last row", () => {
    renderTab({ lines: [line] });
    expect(
      screen.queryByTestId("maker-composition-add-line"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("maker-composition-add-row"));
    expect(
      screen.getByTestId("maker-composition-add-line"),
    ).toBeInTheDocument();
  });

  it("arrives with the add form open on an empty recipe", () => {
    renderTab();
    expect(
      screen.getByTestId("maker-composition-add-line"),
    ).toBeInTheDocument();
  });
});

describe("CompositionTab when the phone is turned", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signInWith(["maker:read", "maker:write", "maker:manage"]);
  });

  afterEach(() => signOut());

  it.each([
    { from: "upright", to: "on its side", startOnPhone: true },
    { from: "on its side", to: "upright", startOnPhone: false },
  ])(
    "keeps a partly filled add form turned from $from to $to",
    async ({ startOnPhone }) => {
      const resize = mockResizableViewport();
      renderTab();
      const layout = renderHook(() => useRecordOnPhone());
      resize(startOnPhone);
      expect(layout.result.current).toBe(startOnPhone);
      pickIngredient();
      const qty = screen.getByTestId("maker-composition-qty-input");
      fireEvent.change(qty, { target: { value: "1.5" } });

      resize(!startOnPhone);

      expect(screen.getByTestId("maker-composition-qty-input")).toBe(qty);
      expect(qty).toHaveValue("1.5");
      expect(layout.result.current).toBe(startOnPhone);

      // Emptied again, the screen follows the width.
      fireEvent.click(screen.getByTestId("maker-composition-child-clear"));
      fireEvent.change(qty, { target: { value: "1" } });
      await waitFor(() => expect(layout.result.current).toBe(!startOnPhone));
    },
  );

  it("keeps a yield being changed until the editor closes", async () => {
    const resize = mockResizableViewport();
    renderTab();
    const layout = renderHook(() => useRecordOnPhone());
    fireEvent.click(screen.getByTestId("maker-yield-edit"));
    resize(true);

    expect(layout.result.current).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(layout.result.current).toBe(true));
  });
});
