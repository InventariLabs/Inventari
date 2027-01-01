import { afterEach, describe, it, expect, vi } from "vitest";
import { renderWithProviders, screen, fireEvent } from "@/test/utils";
import type { ReactElement } from "react";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import ImportReview from "./ImportReview";
import type { RecipeCreateInput } from "@/modules/recipes/types/core";
import type { RecipeImportPreview } from "@/modules/recipes/types/nutrition";

const unitsRead = vi.hoisted(() => ({ failed: false, refetch: vi.fn() }));
vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFlatUoms: () => ({
    data: [
      {
        id: "uom-pcs",
        name: "Pieces",
        symbol: "pcs",
        factor: 1,
        rounding: 1,
        is_reference: false,
        category_id: "cat",
      },
      {
        id: "uom-g",
        name: "Gram",
        symbol: "g",
        factor: 1,
        rounding: 1,
        is_reference: true,
        category_id: "weight",
      },
    ],
  }),
  useUoms: () => ({
    data: [],
    isLoading: false,
    isError: unitsRead.failed,
    refetch: unitsRead.refetch,
  }),
}));

vi.mock("@/modules/recipes/hooks/useUnitConversions", () => ({
  useUnitConversions: () => ({ data: [] }),
}));

vi.mock("@/modules/recipes/hooks/useMealPlans", () => ({
  useShoppingExclusions: () => ({ data: [], isLoading: false }),
  useCreateShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
}));

/** The review names its page through the shell it stands in. */
const setHeader = vi.fn();
const render = (ui: ReactElement) =>
  renderWithProviders(
    <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
      {ui}
    </PageHeaderContext.Provider>,
  );

/** Opens the options behind a line's three dots. */
const openOptions = (line: number) =>
  fireEvent.click(
    screen.getAllByRole("button", { name: /^More options:/ })[line],
  );

const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));

const names = () =>
  screen
    .getAllByRole("textbox", { name: "Ingredient name" })
    .map((input) => (input as HTMLInputElement).value);

function preview(): RecipeImportPreview {
  return {
    name: "Bolognese",
    description: null,
    instructions: null,
    servings: 2,
    prep_time_minutes: null,
    image_source_url: null,
    source_url: null,
    tags: [],
    parse_warning: null,
    ingredients: [
      {
        name: "Bay leaf",
        quantity: 1,
        uom_symbol: "pcs",
        uom_id: "uom-pcs",
        original_text: null,
        group_name: null,
        template_id: null,
        template_name: null,
        is_optional: false,
        is_spice: false,
        original_quantity: null,
        original_unit_text: null,
        unit_display: null,
      },
      {
        name: "Salt",
        quantity: 5,
        uom_symbol: "g",
        uom_id: "uom-g",
        original_text: null,
        group_name: null,
        template_id: null,
        template_name: null,
        is_optional: false,
        is_spice: false,
        original_quantity: null,
        original_unit_text: null,
        unit_display: null,
      },
    ],
  };
}

describe("ImportReview — the spice mark reaches the save payload", () => {
  it("preserves imported spice marks and allergens through review edits", () => {
    const imported = preview();
    imported.ingredients[0] = {
      ...imported.ingredients[0],
      is_spice: true,
      allergens: ["mustard"],
    };
    imported.ingredients[1] = {
      ...imported.ingredients[1],
      is_spice: false,
      allergens: ["gluten", "milk"],
    };
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={imported}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    openOptions(0);
    expect(screen.getByRole("checkbox", { name: "Spice" })).toBeChecked();
    fireEvent.change(screen.getByDisplayValue("Bay leaf"), {
      target: { value: "Imported bay leaf" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    expect(onSave.mock.calls[0][0].ingredients).toEqual([
      expect.objectContaining({
        name: "Imported bay leaf",
        is_spice: true,
        allergens: ["mustard"],
      }),
      expect.objectContaining({
        name: "Salt",
        is_spice: false,
        allergens: ["gluten", "milk"],
      }),
    ]);
  });

  it("lets the cook clear an imported spice mark without losing allergens", () => {
    const imported = preview();
    imported.ingredients[0] = {
      ...imported.ingredients[0],
      is_spice: true,
      allergens: ["mustard"],
    };
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={imported}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    openOptions(0);
    fireEvent.click(screen.getByRole("checkbox", { name: "Spice" }));
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    expect(onSave.mock.calls[0][0].ingredients?.[0]).toMatchObject({
      is_spice: false,
      allergens: ["mustard"],
    });
  });

  it("carries a piece the cook marked as a spice, and only that one", () => {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={preview()}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );

    openOptions(0);
    const box = screen.getByRole("checkbox", { name: "Spice" });
    // One bay leaf is not a spice by amount; the tick is the only mark it has.
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(box).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));

    expect(onSave).toHaveBeenCalledTimes(1);
    const ingredients = onSave.mock.calls[0][0].ingredients ?? [];
    expect(ingredients[0]).toMatchObject({ name: "Bay leaf", is_spice: true });
    expect(ingredients[1]).toMatchObject({ name: "Salt", is_spice: false });
  });
});

describe("ImportReview — a small amount", () => {
  it("is ticked as a spice, cannot be unticked, and says why", () => {
    render(
      <ImportReview
        preview={preview()}
        onSave={vi.fn()}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    openOptions(1);
    const box = screen.getByRole("checkbox", { name: "Spice" });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    expect(box).toHaveAccessibleDescription(/spices section/);
  });

  it("is the only one explained", () => {
    render(
      <ImportReview
        preview={preview()}
        onSave={vi.fn()}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    openOptions(0);
    expect(screen.queryByText(/spices section/)).not.toBeInTheDocument();
  });
});

describe("ImportReview — the source's own measure", () => {
  function inCups(): RecipeImportPreview {
    const imported = preview();
    imported.ingredients = [
      {
        ...imported.ingredients[1],
        name: "Flour",
        quantity: 240,
        original_text: "2 cups of flour",
        original_quantity: 2,
        original_unit_text: "cups",
        unit_display: "cups",
      },
    ];
    return imported;
  }

  function open(imported: RecipeImportPreview) {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={imported}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    return onSave;
  }

  it("shows the converted amount over the line as the source wrote it", () => {
    open(inCups());
    expect(screen.getByLabelText("Quantity")).toHaveValue(240);
    expect(
      screen.getByText("in the source: “2 cups of flour”"),
    ).toBeInTheDocument();
  });

  it("saves the source's measure in proportion to the amount", () => {
    const onSave = open(inCups());
    fireEvent.change(screen.getByLabelText("Quantity"), {
      target: { value: "360" },
    });
    save();
    expect(onSave.mock.calls[0][0].ingredients?.[0]).toMatchObject({
      quantity: 360,
      original_quantity: 3,
      original_unit_text: "cups",
      display_text: null,
    });
  });
});

describe("ImportReview — an emptied amount", () => {
  it("is refused at save, never sent as one", () => {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={preview()}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );

    const salt = screen.getAllByRole("spinbutton", { name: "Quantity" })[1];
    fireEvent.change(salt, { target: { value: "" } });
    save();

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Quantity must be > 0")).toBeInTheDocument();
    expect(salt).toHaveValue(null);
  });
});

describe("ImportReview — the page's photo and address", () => {
  function fromPage(): RecipeImportPreview {
    return {
      ...preview(),
      source_url: "https://example.com/bolognese",
      image_source_url: "https://example.com/bolognese.jpg",
    };
  }

  it("says where the recipe came from and keeps both in the payload", () => {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={fromPage()}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    expect(screen.getByText("example.com/bolognese")).toBeInTheDocument();
    save();
    expect(onSave.mock.calls[0][0]).toMatchObject({
      source_url: "https://example.com/bolognese",
      image_source_url: "https://example.com/bolognese.jpg",
    });
  });

  it("leaves the page's photo behind once it is removed", () => {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={fromPage()}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete photo" }));
    save();
    expect(onSave.mock.calls[0][0].image_source_url).toBeUndefined();
  });
});

describe("ImportReview — the heading it stands under", () => {
  it("takes the list's title off a wide screen, and links back to the list", () => {
    const onBack = vi.fn();
    render(
      <ImportReview
        preview={preview()}
        onSave={vi.fn()}
        onBack={onBack}
        isSaving={false}
      />,
    );
    const header = setHeader.mock.lastCall?.[0];
    expect(header).toMatchObject({
      untitled: true,
      parent: { label: "Recipes", to: "/recipes" },
    });
    // The list's address is this one, so the way there is to close the review.
    header.parent.onSelect();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe("ImportReview — description and allergens in the review", () => {
  function open(imported: RecipeImportPreview) {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={imported}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );
    return onSave;
  }

  it("carries the imported description into the create payload", () => {
    const imported = preview();
    imported.description = "Slow-cooked ragù";
    const onSave = open(imported);
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    expect(onSave.mock.calls[0][0].description).toBe("Slow-cooked ragù");
  });

  it("holds the recipe's name to the length the server accepts", () => {
    open(preview());
    expect(
      screen.getByRole("textbox", { name: "Recipe name" }),
    ).toHaveAttribute("maxlength", "255");
  });

  it("lets the cook edit the description before saving", () => {
    const imported = preview();
    imported.description = "Slow-cooked ragù";
    const onSave = open(imported);
    fireEvent.change(screen.getByDisplayValue("Slow-cooked ragù"), {
      target: { value: "Sunday ragù" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    expect(onSave.mock.calls[0][0].description).toBe("Sunday ragù");
  });

  it("shows the imported allergens on the row and lets the cook change them", () => {
    const imported = preview();
    imported.ingredients[1] = {
      ...imported.ingredients[1],
      allergens: ["gluten", "milk"],
    };
    const onSave = open(imported);
    // Row 2 carries two allergens: the picker trigger says so.
    openOptions(1);
    expect(
      screen.getByRole("button", { name: /2 allergens/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2 allergens/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Milk" }));
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    expect(onSave.mock.calls[0][0].ingredients?.[1]).toMatchObject({
      name: "Salt",
      allergens: ["gluten"],
    });
  });
});

describe("ImportReview — the units did not load", () => {
  afterEach(() => {
    unitsRead.failed = false;
    unitsRead.refetch.mockClear();
  });

  it("says so, with a retry, instead of judging the imported units against an empty catalogue", () => {
    unitsRead.failed = true;
    render(
      <ImportReview
        preview={preview()}
        onSave={vi.fn()}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );

    // Each line's unit picker says so.
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: /try again/i })[0]);
    expect(unitsRead.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("ImportReview — a unit the import could not read", () => {
  function withUnreadUnit(): RecipeImportPreview {
    const imported = preview();
    imported.ingredients.push({
      ...imported.ingredients[0],
      name: "Soy sauce",
      quantity: 2,
      uom_symbol: null,
      uom_id: null,
      original_unit_text: "tbsp",
    });
    return imported;
  }

  it("names the unit it could not read and will not save the line without one", () => {
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={withUnreadUnit()}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );

    expect(screen.getByTestId("unit-unread")).toHaveTextContent("tbsp");
    expect(
      screen.getByText(/Missing the unit for one ingredient: Soy sauce\./),
    ).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Save recipe" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("saves once every named line has a unit", () => {
    const imported = withUnreadUnit();
    imported.ingredients[2] = { ...imported.ingredients[2], uom_id: "uom-pcs" };
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={imported}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );

    expect(screen.queryByTestId("unit-unread")).not.toBeInTheDocument();
    save();
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe("ImportReview — the import's warnings", () => {
  it("keeps the parse warning and a failed save on the page", () => {
    render(
      <ImportReview
        preview={{ ...preview(), parse_warning: "llm_fallback" }}
        onSave={vi.fn()}
        onBack={vi.fn()}
        isSaving={false}
        saveError="The server said no"
      />,
    );
    const [warning, failure] = screen.getAllByRole("alert");
    expect(warning).toHaveTextContent("simpler method");
    expect(failure).toHaveTextContent("The server said no");
  });
});

describe("ImportReview — ingredient groups", () => {
  it("shows the groups and saves each line in its own", () => {
    const imported = preview();
    imported.ingredients[1] = {
      ...imported.ingredients[1],
      uom_id: "uom-pcs",
      section_name: "Filling",
    };
    const onSave = vi.fn<(data: RecipeCreateInput) => void>();
    render(
      <ImportReview
        preview={imported}
        onSave={onSave}
        onBack={vi.fn()}
        isSaving={false}
      />,
    );

    expect(screen.getByRole("textbox", { name: "Group name" })).toHaveValue(
      "Filling",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Add ingredient to Filling" }),
    );
    expect(names()).toEqual(["Bay leaf", "Salt", ""]);
    save();

    // The empty line is not saved.
    expect(
      onSave.mock.calls[0]?.[0].ingredients?.map((i) => i.section_name),
    ).toEqual([null, "Filling"]);
  });
});
