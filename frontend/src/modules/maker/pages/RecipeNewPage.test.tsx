import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { signInWith } from "@/test/auth";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import RecipeNewPage from "./RecipeNewPage";
import type { ProductOption } from "@/modules/maker/api/products";

const KG = "uom-kg";
const G = "uom-g";
const PCS = "uom-pcs";

const create = vi.fn();
const withRecipe = {
  ids: [] as string[],
  failed: false,
  error: undefined as unknown,
  refetch: vi.fn(),
};
const flatUomsState = {
  failed: false,
  error: undefined as unknown,
  refetch: vi.fn(),
};

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useCreateMakerRecipe: () => ({
    mutate: create,
    isPending: false,
    isSuccess: false,
  }),
}));

vi.mock("@/modules/maker/hooks/useBom", () => ({
  // Off, the query asks nothing, so it neither answers nor fails.
  useTemplateIdsWithBom: (enabled = true) =>
    !enabled
      ? { data: undefined, isError: false, refetch: withRecipe.refetch }
      : withRecipe.failed
        ? {
            data: undefined,
            isError: true,
            error: withRecipe.error ?? new Error("boom"),
            refetch: withRecipe.refetch,
          }
        : { data: withRecipe.ids, refetch: withRecipe.refetch },
}));

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFlatUoms: () =>
    flatUomsState.failed
      ? {
          data: undefined,
          isError: true,
          error: flatUomsState.error ?? new Error("boom"),
          refetch: flatUomsState.refetch,
        }
      : {
          data: [
            { id: KG, symbol: "kg", name: "Kilogram" },
            { id: G, symbol: "g", name: "Gram" },
            { id: PCS, symbol: "pcs", name: "Piece" },
          ],
          refetch: flatUomsState.refetch,
        },
  useUoms: () => ({
    data: [
      { id: "w", name: "Weight", uoms: [{ id: KG }, { id: G }] },
      { id: "u", name: "Unit", uoms: [{ id: PCS }] },
    ],
  }),
}));

vi.mock("@/modules/shared/components/UomSelect", () => ({
  UomSelect: ({
    value,
    onChange,
  }: {
    value: string | null;
    onChange: (id: string) => void;
  }) => (
    <select
      aria-label="unit"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">—</option>
      <option value={KG}>kg</option>
      <option value={G}>g</option>
    </select>
  ),
}));

function product(name: string, id: string, uom = KG): ProductOption {
  return {
    product_template_id: id,
    name,
    sku: null,
    barcode: null,
    brand: null,
    uom_id: uom,
    uom_symbol: null,
    image_url: null,
    is_stub: false,
  };
}

const bacon = product("Smoked bacon", "tpl-bacon");
const belly = product("Pork belly", "tpl-belly");
const salt = product("Curing salt", "tpl-salt");
const soap = product("Lavender soap", "tpl-soap", PCS);

// Each search on the page is a list of the products it may pick.
vi.mock("@/modules/maker/components/ProductSearchInput", () => ({
  ProductSearchInput: ({
    onSelect,
    onQueryChange,
    testId,
  }: {
    onSelect: (p: ProductOption) => void;
    onQueryChange?: (query: string) => void;
    testId: string;
  }) => (
    <div data-testid={testId}>
      <input
        aria-label={`${testId} search`}
        onChange={(e) => onQueryChange?.(e.target.value.trim())}
      />
      {[bacon, belly, salt, soap].map((p) => (
        <button key={p.name} type="button" onClick={() => onSelect(p)}>
          {`pick ${p.name}`}
        </button>
      ))}
    </div>
  ),
}));

/** `before` is the screen the reader came from, when there is one. */
function renderPage(state?: unknown, before: string[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: () => {} }}>
      <QueryClientProvider client={qc}>
        <MemoryRouter
          initialEntries={[
            ...before,
            { pathname: "/maker/recipes/new", state },
          ]}
        >
          <Routes>
            <Route path="/maker/recipes/new" element={<RecipeNewPage />} />
            <Route path="/maker/recipes/:id" element={<p>recipe page</p>} />
            <Route path="/maker" element={<p>catalog</p>} />
            <Route path="/inventory/items/:id" element={<p>product page</p>} />
            <Route path="/" element={<p>start</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </PageHeaderContext.Provider>,
  );
}

function pickIn(testId: string, name: string) {
  fireEvent.click(within(screen.getByTestId(testId)).getByText(`pick ${name}`));
}

/** The server's refusal of a recipe name another recipe of the product holds. */
function nameTaken(): AxiosError {
  return new AxiosError(
    "Request failed with status code 409",
    AxiosError.ERR_BAD_REQUEST,
    undefined,
    undefined,
    {
      data: { detail: "A recipe with this name exists." },
      status: 409,
      statusText: "Conflict",
      headers: new AxiosHeaders(),
      config: {} as InternalAxiosRequestConfig,
    },
  );
}

describe("RecipeNewPage", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    create.mockReset();
    withRecipe.ids = [];
    withRecipe.failed = false;
    flatUomsState.failed = false;
    flatUomsState.refetch.mockClear();
  });

  it("keeps the save button on and says by the field what is missing", () => {
    renderPage();

    const save = screen.getByTestId("maker-new-recipe-save");
    expect(save).toBeEnabled();
    fireEvent.click(save);

    expect(
      screen.getByText(
        "Type what you are making and pick it from the list, or add it there as a new product.",
      ),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("marks a typed name as not picked yet, before any save", () => {
    renderPage();
    const marked = () =>
      screen.queryByTestId("maker-new-recipe-product-unpicked");
    expect(marked()).toBeNull();
    const field = screen.getByLabelText(
      "maker-new-recipe-product-search search",
    );

    fireEvent.change(field, { target: { value: "Boczek" } });

    expect(marked()).toHaveTextContent(
      "pick it from the list, or add it there as a new product.",
    );
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    expect(marked()).toBeNull();
  });

  it("takes the reader back to the name, where its list offers to add it", () => {
    // A typed name is not a product until its row in the list is picked; a
    // click away closes the list and leaves the name standing. Save puts the
    // reader back in the field, and the field brings the list back.
    renderPage();
    const field = screen.getByLabelText(
      "maker-new-recipe-product-search search",
    );
    fireEvent.change(field, { target: { value: "Boczek" } });
    fireEvent.blur(field);

    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(field).toHaveFocus();
    expect(create).not.toHaveBeenCalled();
  });

  it("says what is missing above the field, where the list it reopens cannot cover it", () => {
    // The list opens below the field; a message under the field stood under
    // the list. On a phone Save stands far below the field: the field and its
    // message are scrolled into view, and the focus does not scroll again.
    renderPage();
    const field = screen.getByLabelText(
      "maker-new-recipe-product-search search",
    );
    const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView);
    scroll.mockClear();
    const focus = vi.spyOn(field, "focus");

    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    const message = screen.getByTestId("maker-new-recipe-product-error");
    expect(
      message.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const block = scroll.mock.contexts[0] as HTMLElement;
    expect(block.contains(message) && block.contains(field)).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("writes the product, the ingredients, the steps and the loss in one save", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    // No yield and no recipe name asked before the ingredients.
    expect(
      screen.queryByTestId("maker-new-recipe-name"),
    ).not.toBeInTheDocument();

    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    pickIn("maker-new-recipe-ingredient-search", "Curing salt");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-1"), {
      target: { value: "18" },
    });
    fireEvent.change(screen.getAllByLabelText("unit")[0], {
      target: { value: KG },
    });
    fireEvent.change(screen.getAllByLabelText("unit")[1], {
      target: { value: G },
    });
    fireEvent.change(screen.getByTestId("maker-new-recipe-step-0"), {
      target: { value: "Rub with salt" },
    });
    fireEvent.change(screen.getByTestId("maker-new-recipe-loss"), {
      target: { value: "25" },
    });
    expect(
      screen.getByText(/From 1 kg going in, expect about 0\.75 kg to come out/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      output_template_id: "tpl-bacon",
      name: "Smoked bacon",
      process_steps: [
        { text: "Rub with salt", minutes: null, wait_minutes: null },
      ],
      expected_loss_pct: "25",
      batch_yield_qty: undefined,
      lines: [
        {
          child_template_id: "tpl-belly",
          qty_per_batch: "1",
          unit: "kg",
          uom_id: KG,
        },
        {
          child_template_id: "tpl-salt",
          qty_per_batch: "18",
          unit: "g",
          uom_id: G,
        },
      ],
    });
  });

  it("leaves an added ingredient's unit to be chosen", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "400" },
    });

    // Preset to the stock unit, "400" meant as grams is saved as kilograms.
    expect(screen.getByLabelText("unit")).toHaveValue("");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("takes a row's message away as soon as its field can be saved", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Pick a unit.")).toBeInTheDocument();
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("unit"), { target: { value: KG } });

    expect(screen.queryByText("Pick a unit.")).not.toBeInTheDocument();
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "400" },
    });

    expect(
      screen.queryByText("Enter an amount above zero."),
    ).not.toBeInTheDocument();
  });

  it("leaves an ingredient added after a refused save quiet", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Pick a unit.")).toBeInTheDocument();

    pickIn("maker-new-recipe-ingredient-search", "Curing salt");

    expect(screen.getAllByTestId("maker-new-recipe-ingredient")).toHaveLength(
      2,
    );
    expect(screen.getAllByText("Pick a unit.")).toHaveLength(1);
    expect(screen.getAllByText("Enter an amount above zero.")).toHaveLength(1);
  });

  it("leaves the same product quiet when its row is added again", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Pick a unit.")).toBeInTheDocument();
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove Pork belly" }));
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");

    expect(screen.getAllByTestId("maker-new-recipe-ingredient")).toHaveLength(
      1,
    );
    expect(screen.queryByText("Pick a unit.")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Enter an amount above zero."),
    ).not.toBeInTheDocument();
  });

  it("keeps a row's message with the row when one above it goes", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    pickIn("maker-new-recipe-ingredient-search", "Curing salt");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getAllByLabelText("unit")[1], {
      target: { value: G },
    });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Pick a unit.")).toBeInTheDocument();
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove Pork belly" }));

    expect(screen.queryByText("Pick a unit.")).not.toBeInTheDocument();
    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();
  });

  it("takes the expected loss's message away once the loss can be saved", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("unit"), { target: { value: KG } });
    fireEvent.change(screen.getByTestId("maker-new-recipe-loss"), {
      target: { value: "150" },
    });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(
      screen.getByText("Enter a percentage from 0 to below 100."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("maker-new-recipe-loss"), {
      target: { value: "20" },
    });

    expect(
      screen.queryByText("Enter a percentage from 0 to below 100."),
    ).not.toBeInTheDocument();
  });

  it("takes the batch size's message away once it is typed", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Lavender soap");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(
      screen.getByText("Type how many one batch makes."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("maker-new-recipe-pieces"), {
      target: { value: "12" },
    });

    expect(
      screen.queryByText("Type how many one batch makes."),
    ).not.toBeInTheDocument();
  });

  it("takes a name's message away once a name is given", () => {
    withRecipe.ids = ["tpl-bacon"];
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    fireEvent.change(screen.getByTestId("maker-new-recipe-name"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Give this recipe a name.")).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("maker-new-recipe-name"), {
      target: { value: "Bacon, sweet cure" },
    });

    expect(
      screen.queryByText("Give this recipe a name."),
    ).not.toBeInTheDocument();
  });

  it("takes a taken name's message away once another name is typed", () => {
    withRecipe.ids = ["tpl-bacon"];
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));
    const conflict = new AxiosError(
      "Request failed with status code 409",
      AxiosError.ERR_BAD_REQUEST,
      undefined,
      undefined,
      {
        data: { detail: "A recipe with this name exists." },
        status: 409,
        statusText: "Conflict",
        headers: new AxiosHeaders(),
        config: {} as InternalAxiosRequestConfig,
      },
    );
    act(() => create.mock.calls[0][1].onError(conflict));

    expect(
      screen.getByText(
        "This product already has a recipe with this name; give this one another.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("maker-new-recipe-name"), {
      target: { value: "Bacon, sweet cure" },
    });

    expect(
      screen.queryByText(
        "This product already has a recipe with this name; give this one another.",
      ),
    ).not.toBeInTheDocument();
  });

  it("asks for a name again once a taken one is cleared", () => {
    withRecipe.ids = ["tpl-bacon"];
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));
    act(() => create.mock.calls[0][1].onError(nameTaken()));

    fireEvent.change(screen.getByTestId("maker-new-recipe-name"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Give this recipe a name.")).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("says a preset product's name is taken once the save refuses it", () => {
    renderPage({ createRecipeFor: bacon });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));
    act(() => create.mock.calls[0][1].onError(nameTaken()));

    expect(screen.getByTestId("maker-new-recipe-name")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This product already has a recipe with this name; give this one another.",
      ),
    ).toBeInTheDocument();
  });

  it("refuses an ingredient without an amount at its own row", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");

    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(screen.getByText("Enter an amount above zero.")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("says an ingredient is already in the recipe instead of dropping the pick", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");

    expect(
      screen.getByTestId("maker-new-recipe-ingredient-duplicate"),
    ).toHaveTextContent("This recipe already lists that ingredient.");
    expect(screen.getAllByTestId("maker-new-recipe-ingredient")).toHaveLength(
      1,
    );

    // Taking the duplicated row out takes the sentence with it.
    fireEvent.click(screen.getByRole("button", { name: "Remove Pork belly" }));
    expect(
      screen.queryByTestId("maker-new-recipe-ingredient-duplicate"),
    ).toBeNull();
  });

  it("asks how many a batch makes for a product counted in pieces", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Lavender soap");

    expect(
      screen.queryByTestId("maker-new-recipe-loss"),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId("maker-new-recipe-pieces"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(create.mock.calls[0][0]).toMatchObject({
      batch_yield_qty: "12",
      expected_loss_pct: undefined,
    });
  });

  it("refuses a recipe counted in pieces that does not say how many it makes", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Lavender soap");

    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(
      screen.getByText("Type how many one batch makes."),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("says a weighed recipe left without a loss makes what goes in", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("unit"), { target: { value: KG } });

    expect(
      screen.getByText(/Left empty, a batch makes as much as goes in\./),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));
    expect(create.mock.calls[0][0]).toMatchObject({
      batch_yield_qty: undefined,
      expected_loss_pct: undefined,
    });
  });

  it("asks how much a batch makes when nothing in it can be weighed", () => {
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("unit"), { target: { value: KG } });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    const refusal = new AxiosError(
      "Request failed with status code 400",
      AxiosError.ERR_BAD_REQUEST,
      undefined,
      undefined,
      {
        data: {
          detail: {
            code: "RECIPE_YIELD_UNKNOWN",
            message: "Nothing says what Pork belly weighs.",
          },
        },
        status: 400,
        statusText: "Bad Request",
        headers: new AxiosHeaders(),
        config: {} as InternalAxiosRequestConfig,
      },
    );
    act(() => create.mock.calls[0][1].onError(refusal));

    expect(
      screen.getByText("Nothing says what Pork belly weighs."),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("maker-new-recipe-pieces"), {
      target: { value: "4.2" },
    });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));
    expect(create.mock.calls[1][0]).toMatchObject({
      batch_yield_qty: "4.2",
      expected_loss_pct: undefined,
    });
  });

  it("asks a name of its own for a second recipe of the same product", () => {
    withRecipe.ids = ["tpl-bacon"];
    renderPage();
    pickIn("maker-new-recipe-product-search", "Smoked bacon");

    const name = screen.getByTestId("maker-new-recipe-name");
    fireEvent.change(name, { target: { value: "Bacon, sweet cure" } });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(create.mock.calls[0][0]).toMatchObject({
      name: "Bacon, sweet cure",
    });
  });

  it("starts from the product it was sent for", () => {
    renderPage({ createRecipeFor: bacon });

    expect(screen.getByTestId("maker-new-recipe-product")).toHaveTextContent(
      "Smoked bacon",
    );
  });

  it("tells an account that cannot write recipes so, with a way back", () => {
    signInWith(["maker:read", "maker:write"]);
    renderPage();

    expect(screen.getByRole("note")).toHaveTextContent(
      "Your account cannot do this",
    );
    expect(screen.getByRole("link", { name: "Recipes" })).toHaveAttribute(
      "href",
      "/maker",
    );
    expect(
      screen.queryByTestId("maker-new-recipe-product"),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeNewPage — a role that writes recipes without reading them", () => {
  beforeEach(() => {
    signInWith(["maker:write", "maker:manage", "items:read"]);
    create.mockReset();
    // The server refuses such a role the list of products with a recipe.
    withRecipe.failed = true;
  });
  afterEach(() => {
    withRecipe.failed = false;
  });

  it("saves the recipe and returns to the product it came from", async () => {
    renderPage({ createRecipeFor: bacon }, ["/inventory/items/item-1"]);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    pickIn("maker-new-recipe-ingredient-search", "Pork belly");
    fireEvent.change(screen.getByTestId("maker-new-recipe-qty-0"), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByLabelText("unit"), { target: { value: KG } });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));

    expect(create.mock.calls[0][0]).toMatchObject({
      output_template_id: "tpl-bacon",
      name: "Smoked bacon",
    });
    act(() => create.mock.calls[0][1].onSuccess({ id: "recipe-1" }));
    expect(await screen.findByText("product page")).toBeInTheDocument();
  });

  it("asks for another name when the server says it is taken", () => {
    renderPage({ createRecipeFor: bacon });
    fireEvent.click(screen.getByTestId("maker-new-recipe-save"));
    act(() => create.mock.calls[0][1].onError(nameTaken()));

    expect(screen.getByTestId("maker-new-recipe-name")).toBeInTheDocument();
  });

  it("cancels to the start when no screen was open before", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("start")).toBeInTheDocument();
  });

  it("names the right to write when the role lacks it", () => {
    signInWith(["maker:manage", "items:read"]);
    renderPage({ createRecipeFor: bacon });

    expect(screen.getByTestId("empty-state")).toHaveTextContent(
      "You do not have access to this",
    );
    expect(
      screen.queryByTestId("maker-new-recipe-save"),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeNewPage — failed lists", () => {
  beforeEach(() => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    create.mockReset();
    withRecipe.ids = [];
    withRecipe.failed = false;
    flatUomsState.failed = false;
    flatUomsState.refetch.mockClear();
  });

  it("says the units could not be loaded so ingredients cannot get a unit", async () => {
    flatUomsState.failed = true;
    try {
      renderPage();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(
        "Could not load the units, so ingredients cannot be given a unit.",
      );
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      expect(flatUomsState.refetch).toHaveBeenCalled();
    } finally {
      flatUomsState.failed = false;
    }
  });

  it("says which products could not be checked for an existing recipe", async () => {
    withRecipe.failed = true;
    try {
      renderPage();

      expect(
        await screen.findByText(
          "Could not load which products already have a recipe.",
        ),
      ).toBeInTheDocument();
    } finally {
      withRecipe.failed = false;
    }
  });
});
