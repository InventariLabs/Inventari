import { render, screen, waitFor } from "@/test/utils";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { RecipeIngredientForm } from "./RecipeIngredientForm";
import { recipeApi } from "@/modules/maker/api/recipes";
import type { BomLine } from "@/modules/maker/types/maker";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/modules/maker/api/recipes", () => ({
  recipeApi: { addBomLine: vi.fn() },
}));

const unitsRead = vi.hoisted(() => ({ failed: false }));

/** What the server answers for a line it added. */
const addedLine: BomLine = {
  id: "line-1",
  organization_id: "org-1",
  recipe_id: "r-1",
  parent_template_id: "tpl-out",
  child_template_id: "tpl-flour",
  qty_per_batch: "1",
  unit: "kg",
  yield_loss_pct: "0",
  make_fresh: false,
  notes: null,
  created_at: "2026-11-29T08:00:00Z",
  updated_at: "2026-11-29T08:00:00Z",
  typed_unit_price_in_use: false,
  unit_mismatch: false,
};
vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: () => ({
    data: unitsRead.failed
      ? undefined
      : [
          {
            id: "u1",
            symbol: "pcs",
            name: "Piece",
            category_id: "c2",
            factor: 1,
          },
        ],
    isError: unitsRead.failed,
  }),
  useUoms: () => ({ data: [], isLoading: false }),
}));

vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: (props: {
    convertibleHint?: string;
    onChange: (id: string) => void;
  }) => (
    <div data-testid="uom-select" data-hint={props.convertibleHint ?? ""}>
      <button type="button" onClick={() => props.onChange("u1")}>
        choose the unit
      </button>
    </div>
  ),
}));

vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: ({
    onSelect,
  }: {
    onSelect: (p: {
      product_template_id: string;
      name: string;
      uom_id: string;
      uom_symbol: string | null;
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        // The picked product carries its own unit — the ingredient form
        // follows it, and a product with no unit leaves the picker empty
        // rather than pre-filling a unit the guard may refuse.
        onSelect({
          product_template_id: "tpl-1",
          name: "The recipe itself",
          uom_id: "u1",
          uom_symbol: "pcs",
        })
      }
    >
      pick a product
    </button>
  ),
}));

function rejectWith(status: number, message: string) {
  vi.mocked(recipeApi.addBomLine).mockRejectedValue({
    isAxiosError: true,
    response: {
      status,
      data: { detail: { code: "VALIDATION_ERROR", message } },
    },
  });
}

async function pickAndAdd(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText("pick a product"));
  await user.click(screen.getByText("choose the unit"));
  await user.click(screen.getByTestId("maker-composition-add-line"));
}

describe("RecipeIngredientForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    unitsRead.failed = false;
  });

  it("names the stock unit in the picker's hint once the units are known", async () => {
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);
    await user.click(screen.getByText("pick a product"));

    expect(screen.getByTestId("uom-convertible-hint").textContent).toMatch(
      /pcs/,
    );
    // From sm up the hint sits under the unit column, not the ingredient one.
    expect(screen.getByTestId("uom-convertible-hint").className).toContain(
      "sm:col-start-3",
    );
    expect(screen.getByTestId("uom-convertible-hint").className).toContain(
      "sm:row-start-2",
    );
    expect(screen.getByTestId("uom-select").getAttribute("data-hint")).toBe("");
  });

  it("reads the hint before the Add button on a phone and under the unit column from sm up", async () => {
    // Below sm the row is one column: the sentence explains the unit picker,
    // so it comes right after it and above the button. From sm up it keeps
    // the width of the unit and action columns on the second grid row.
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);
    await user.click(screen.getByText("pick a product"));

    const hint = screen.getByTestId("uom-convertible-hint");
    const addButton = screen.getByTestId("maker-composition-add-line");
    expect(
      hint.compareDocumentPosition(addButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(hint.className).toContain("sm:col-span-2");
  });

  it("puts the unit label on the same label-to-control gap as its neighbours", async () => {
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);

    const unitLabel = screen.getByText("Unit");
    expect(unitLabel.parentElement).toHaveClass("space-y-1.5");

    const user = userEvent.setup();
    await user.click(screen.getByText("pick a product"));
    const selected = screen.getByTestId("maker-composition-child-selected");
    expect(selected).toHaveClass("h-control", "md:h-10");
    expect(selected.parentElement).toHaveClass("space-y-1.5");
  });

  it("gives the selected product and unit picker the same label gap as the fields", async () => {
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);
    await user.click(screen.getByText("pick a product"));

    expect(
      screen.getByTestId("maker-composition-child-selected").parentElement
        ?.className,
    ).toContain("space-y-1.5");
    const unitPicker = screen.getByTestId("uom-select");
    expect(unitPicker.parentElement?.className).toContain("space-y-1.5");
    expect(unitPicker.previousElementSibling).toHaveClass("block", "uppercase");
  });

  it("drops the hint rather than naming a unit it cannot read when the units failed", async () => {
    // The hint reads "convertible into {{unit}}"; without the catalogue the
    // unit came out empty and the sentence broke in the middle.
    unitsRead.failed = true;
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r1" outputTemplateId="tpl-out" />);
    await user.click(screen.getByText("pick a product"));

    expect(screen.queryByTestId("uom-convertible-hint")).toBeNull();
  });

  it("makes the line stand for a class any product may fill", async () => {
    vi.mocked(recipeApi.addBomLine).mockResolvedValue(addedLine);
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r-1" outputTemplateId="tpl-out" />);

    await user.click(screen.getByText("pick a product"));
    await user.click(screen.getByText("choose the unit"));
    await user.click(screen.getByTestId("maker-composition-more-toggle"));
    await user.type(
      screen.getByTestId("maker-composition-class-input"),
      "  Meat class I ",
    );
    await user.click(screen.getByTestId("maker-composition-add-line"));

    await waitFor(() =>
      expect(vi.mocked(recipeApi.addBomLine).mock.calls[0][1]).toMatchObject({
        group_name: "Meat class I",
      }),
    );
  });

  it("adds a line with no class as no class", async () => {
    vi.mocked(recipeApi.addBomLine).mockResolvedValue(addedLine);
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r-1" outputTemplateId="tpl-out" />);

    await pickAndAdd(user);

    await waitFor(() =>
      expect(vi.mocked(recipeApi.addBomLine).mock.calls[0][1]).toMatchObject({
        group_name: null,
      }),
    );
  });

  it("keeps the backend's refusal on screen, next to the line it is about", async () => {
    rejectWith(
      400,
      "A BOM line cannot reference the product itself — it would make the product an ingredient of its own BOM.",
    );
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r-1" outputTemplateId="tpl-out" />);

    await pickAndAdd(user);

    await waitFor(() =>
      expect(screen.getByTestId("maker-composition-error")).toHaveTextContent(
        "A BOM line cannot reference the product itself — it would make the product an ingredient of its own BOM.",
      ),
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("names a duplicate in the app's own words", async () => {
    rejectWith(409, "already there");
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r-1" outputTemplateId="tpl-out" />);

    await pickAndAdd(user);

    await waitFor(() =>
      expect(screen.getByTestId("maker-composition-error")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("maker-composition-error")).not.toHaveTextContent(
      "already there",
    );
  });

  it("clears the refusal once a different product is picked", async () => {
    rejectWith(
      400,
      "A BOM line cannot reference the product itself — it would make the product an ingredient of its own BOM.",
    );
    const user = userEvent.setup();
    render(<RecipeIngredientForm recipeId="r-1" outputTemplateId="tpl-out" />);

    await pickAndAdd(user);
    await waitFor(() =>
      expect(screen.getByTestId("maker-composition-error")).toBeInTheDocument(),
    );

    await user.click(screen.getByTestId("maker-composition-child-clear"));

    expect(screen.queryByTestId("maker-composition-error")).toBeNull();
  });
});
