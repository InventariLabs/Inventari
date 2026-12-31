import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState, type ReactNode } from "react";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from "axios";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { signInWith } from "@/test/auth";
import i18n from "@/i18n/config";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import { hasUnsavedWork } from "@/hooks/useFormGuard";
import RecipeNewPage from "./RecipeNewPage";
import type { ProductOption } from "@/modules/maker/api/products";

const KG = "uom-kg";
const G = "uom-g";
const L = "uom-l";
const PCS = "uom-pcs";
const M = "uom-m";

const UOMS = [
  { id: KG, symbol: "kg", name: "Kilogram", category_id: "w", factor: 1000 },
  { id: G, symbol: "g", name: "Gram", category_id: "w", factor: 1 },
  { id: L, symbol: "l", name: "Litre", category_id: "v", factor: 1 },
  { id: PCS, symbol: "pcs", name: "Piece", category_id: "u", factor: 1 },
  { id: M, symbol: "m", name: "Metre", category_id: "d", factor: 1 },
];

const create = vi.fn();
const api = {
  catalogue: [] as ProductOption[],
  searchFailed: false,
  createProduct: vi.fn(),
  template: {} as Record<string, unknown>,
  hasRecords: false,
  update: vi.fn(),
  facts: {} as Record<string, unknown>,
  setFacts: vi.fn(),
};
const withRecipe = { ids: [] as string[], failed: false };
const flatUomsState = { failed: false, refetch: vi.fn() };
const settings = { reference_direction: "PROFIT" };

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useCreateMakerRecipe: () => ({
    mutate: create,
    isPending: false,
    isSuccess: false,
  }),
  useMakerSettings: () => ({ data: settings }),
}));

vi.mock("@/modules/maker/hooks/useBom", () => ({
  // Off, the query asks nothing, so it neither answers nor fails.
  useTemplateIdsWithBom: (enabled = true) =>
    !enabled
      ? { data: undefined, isError: false, refetch: vi.fn() }
      : withRecipe.failed
        ? {
            data: undefined,
            isError: true,
            error: new Error("boom"),
            refetch: vi.fn(),
          }
        : { data: withRecipe.ids, refetch: vi.fn() },
}));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

vi.mock("@/modules/shared/hooks/useUoms", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFlatUoms: () =>
    flatUomsState.failed
      ? {
          data: undefined,
          isError: true,
          error: new Error("boom"),
          refetch: flatUomsState.refetch,
        }
      : { data: UOMS, refetch: flatUomsState.refetch },
  useUoms: () => ({
    data: [
      { id: "w", name: "Weight", uoms: [{ id: KG }, { id: G }] },
      { id: "u", name: "Unit", uoms: [{ id: PCS }] },
    ],
  }),
}));

vi.mock("@/modules/maker/api/products", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  makerProductsApi: {
    search: async (query: string) => {
      if (api.searchFailed) throw new Error("boom");
      return api.catalogue.filter((p) =>
        p.name.toLowerCase().includes(query.toLowerCase()),
      );
    },
    create: (name: string, uomId: string) => api.createProduct(name, uomId),
  },
}));

vi.mock("@/lib/api/productTemplates", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  productTemplatesApi: {
    get: async () => api.template,
    getStock: async () => ({ has_records: api.hasRecords }),
    update: (id: string, body: unknown) => api.update(id, body),
  },
}));

vi.mock("@/modules/maker/api/labelling", () => ({
  labellingApi: {
    facts: async () => api.facts,
    setFacts: (id: string, body: unknown) => api.setFacts(id, body),
  },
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
const soap = product("Lavender soap", "tpl-soap", PCS);
const belly = product("Pork belly", "tpl-belly");
const saltPeklo = product("Peklosól", "tpl-peklo");
const salt = product("Sól", "tpl-salt");

// The product the recipe makes is picked from a list of its own.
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
      {[bacon, soap].map((p) => (
        <button key={p.name} type="button" onClick={() => onSelect(p)}>
          {`pick ${p.name}`}
        </button>
      ))}
    </div>
  ),
}));

/** The shell's part: it draws the actions the page hands to its header. */
function Shell({ children }: { children: ReactNode }) {
  const [data, setHeader] = useState<PageHeaderData>({});
  return (
    <PageHeaderContext.Provider value={{ data, setHeader }}>
      {data.actions}
      {children}
    </PageHeaderContext.Provider>
  );
}

/** `before` is the screen the reader came from, when there is one. */
function renderPage(state?: unknown, before: string[] = []) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter
        initialEntries={[...before, { pathname: "/maker/recipes/new", state }]}
      >
        <Shell>
          <Routes>
            <Route path="/maker/recipes/new" element={<RecipeNewPage />} />
            <Route path="/maker/recipes/:id" element={<p>recipe page</p>} />
            <Route path="/maker" element={<p>catalog</p>} />
            <Route path="/inventory/items/:id" element={<p>product page</p>} />
            <Route path="/" element={<p>start</p>} />
          </Routes>
        </Shell>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const byId = (id: string) => screen.getByTestId(id);
const lineField = () => byId("maker-new-recipe-line");
const rows = () => screen.queryAllByTestId("maker-new-recipe-ingredient");

function pickOutput(name = "Smoked bacon") {
  fireEvent.click(
    within(byId("maker-new-recipe-product-search")).getByText(`pick ${name}`),
  );
}

function type(testId: string, value: string) {
  fireEvent.change(byId(testId), { target: { value } });
}

async function press(field: HTMLElement, key: string) {
  await act(async () => {
    fireEvent.keyDown(field, { key });
  });
}

/** One ingredient typed on its line, then Enter. */
async function write(line: string) {
  type("maker-new-recipe-line", line);
  await press(lineField(), "Enter");
}

async function save() {
  await act(async () => {
    fireEvent.click(byId("maker-new-recipe-save"));
  });
}

const sent = (call = 0) => create.mock.calls[call]?.[0];

async function answer(recipeId = "recipe-1") {
  await act(async () => {
    create.mock.calls[0]?.[1].onSuccess({ id: recipeId });
  });
}

async function refuse(error: AxiosError, call = 0) {
  await act(async () => {
    create.mock.calls[call]?.[1].onError(error);
  });
}

function serverRefusal(status: number, detail: unknown): AxiosError {
  return new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_REQUEST,
    undefined,
    undefined,
    {
      data: { detail },
      status,
      statusText: "Refused",
      headers: new AxiosHeaders(),
      config: {} as InternalAxiosRequestConfig,
    },
  );
}

const nameTaken = () => serverRefusal(409, "A recipe with this name exists.");

beforeEach(() => {
  signInWith([
    "maker:read",
    "maker:write",
    "maker:manage",
    "items:read",
    "items:write",
  ]);
  create.mockReset();
  api.catalogue = [belly, saltPeklo];
  api.searchFailed = false;
  api.createProduct.mockReset();
  api.createProduct.mockImplementation(async (name: string, uomId: string) =>
    product(name, "tpl-made", uomId),
  );
  api.template = { organization_id: "org-1", shelf_life_days: null };
  api.hasRecords = false;
  api.update.mockReset();
  api.update.mockResolvedValue({});
  api.facts = { label_name: null, allergens: null, may_contain: [] };
  api.setFacts.mockReset();
  api.setFacts.mockResolvedValue({});
  withRecipe.ids = [];
  withRecipe.failed = false;
  flatUomsState.failed = false;
  flatUomsState.refetch.mockClear();
  settings.reference_direction = "PROFIT";
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

describe("RecipeNewPage — ingredients typed line by line", () => {
  it("shows what a line will add before Enter, then writes it and keeps the focus", async () => {
    renderPage();
    pickOutput();
    lineField().focus();
    type("maker-new-recipe-line", "pork belly 5 kg");

    const offered = await screen.findByTestId("maker-new-recipe-line-choice");
    expect(offered).toHaveTextContent("5 kg");
    expect(offered).toHaveTextContent("Pork belly");
    expect(rows()).toHaveLength(0);

    await press(lineField(), "Enter");

    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("5 kg");
    expect(rows()[0]).toHaveTextContent("Pork belly");
    expect(rows()[0]).not.toHaveTextContent("new ingredient");
    expect(lineField()).toHaveValue("");
    expect(lineField()).toHaveFocus();
  });

  it("offers a shorter name as new beside a longer one, and takes the new one", async () => {
    renderPage();
    pickOutput();
    type("maker-new-recipe-line", "20 g sól");

    const offered = await screen.findAllByTestId(
      "maker-new-recipe-line-choice",
    );
    expect(offered).toHaveLength(2);
    expect(offered[0]).toHaveTextContent("Peklosól");
    expect(offered[1]).toHaveTextContent("Sól");
    expect(offered[1]).toHaveTextContent("new ingredient");

    await press(lineField(), "Enter");

    expect(rows()[0]).toHaveTextContent("Sól");
    expect(rows()[0]).not.toHaveTextContent("Peklosól");
    expect(rows()[0]).toHaveTextContent("new ingredient");
    // Nothing is created before the recipe is saved.
    expect(api.createProduct).not.toHaveBeenCalled();
  });

  it("takes the very name when a product has it, and another one by the arrows", async () => {
    api.catalogue = [saltPeklo, salt];
    renderPage();
    pickOutput();
    await write("20 g sól");
    expect(rows()[0]).not.toHaveTextContent("Peklosól");
    expect(rows()[0]).not.toHaveTextContent("new ingredient");

    type("maker-new-recipe-line", "5 g sól");
    await screen.findAllByTestId("maker-new-recipe-line-choice");
    await press(lineField(), "ArrowDown");
    await press(lineField(), "Enter");

    expect(rows()[1]).toHaveTextContent("Peklosól");
  });

  it.each([
    ["allspice", "How much? Add an amount and a unit, for example 3 g."],
    ["allspice 3", "Add a unit after the number, for example g or pcs."],
    ["g allspice", "Add how much: a number before the unit."],
  ])("keeps %j in the field and asks what is missing", async (line, asked) => {
    renderPage();
    pickOutput();
    type("maker-new-recipe-line", line);
    expect(screen.queryByText(asked)).not.toBeInTheDocument();

    await press(lineField(), "Enter");

    expect(screen.getByText(asked)).toBeInTheDocument();
    expect(lineField()).toHaveValue(line);
    expect(rows()).toHaveLength(0);
  });

  it("refuses a unit the product's stock unit cannot take, before the save", async () => {
    renderPage();
    pickOutput();
    await write("2 l pork belly");

    expect(
      await screen.findByText(
        "Pork belly is counted in kg, and l cannot be turned into it.",
      ),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(0);
    expect(lineField()).toHaveValue("2 l pork belly");

    await save();
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses the same ingredient twice and the recipe's own product", async () => {
    api.catalogue = [belly, bacon];
    renderPage();
    pickOutput();
    await write("1 kg pork belly");
    await write("2 kg pork belly");

    expect(
      await screen.findByText("This recipe already lists that ingredient."),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(1);

    // Its own name is not offered as an existing product, nor made anew.
    await write("1 kg smoked bacon");
    expect(
      await screen.findByText(
        "Smoked bacon is what this recipe makes, so it cannot go into itself.",
      ),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(1);
  });

  it("says under a written line that the product picked later is that line", async () => {
    renderPage();
    await write("1 kg smoked bacon");
    pickOutput();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Smoked bacon is what this recipe makes",
    );
    await save();
    expect(create).not.toHaveBeenCalled();
  });

  it("calls no name new while the products could not be searched", async () => {
    api.searchFailed = true;
    renderPage();
    type("maker-new-recipe-line", "pork belly 5 kg");
    expect(await screen.findByText("Try again")).toBeInTheDocument();
    expect(screen.queryByText("new ingredient")).not.toBeInTheDocument();
    await press(lineField(), "Enter");
    expect(rows()).toHaveLength(0);
    expect(lineField()).toHaveValue("pork belly 5 kg");

    api.searchFailed = false;
    await act(async () => {
      fireEvent.click(screen.getByText("Try again"));
    });
    await press(lineField(), "Enter");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("Pork belly");
  });

  it("changes a written line in place and removes one, from the keyboard", async () => {
    renderPage();
    pickOutput();
    await write("1 kg pork belly");
    await write("20 g sól");

    fireEvent.click(
      screen.getByRole("button", { name: "Change 1 kg Pork belly" }),
    );
    const edit = byId("maker-new-recipe-edit-line");
    expect(edit).toHaveValue("1 kg Pork belly");
    expect(edit).toHaveFocus();
    type("maker-new-recipe-edit-line", "1.5 kg Pork belly");
    await press(edit, "Enter");

    expect(rows()[0]).toHaveTextContent("1.5 kg");
    expect(lineField()).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Change 20 g Sól" }));
    type("maker-new-recipe-edit-line", "");
    await press(byId("maker-new-recipe-edit-line"), "Enter");

    expect(rows()).toHaveLength(1);
    expect(lineField()).toHaveFocus();

    fireEvent.click(
      screen.getByRole("button", { name: "Change 1.5 kg Pork belly" }),
    );
    type("maker-new-recipe-edit-line", "9 kg Pork belly");
    await press(byId("maker-new-recipe-edit-line"), "Escape");
    expect(rows()[0]).toHaveTextContent("1.5 kg");

    fireEvent.click(
      screen.getByRole("button", { name: "Change 1.5 kg Pork belly" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Pork belly" }));
    expect(rows()).toHaveLength(0);
  });

  it("does not leave a typed line behind at the save", async () => {
    renderPage();
    pickOutput();
    type("maker-new-recipe-line", "3 g allspice");

    await save();

    expect(create).not.toHaveBeenCalled();
    expect(
      screen.getByText("Press Enter to add this line, or clear it."),
    ).toBeInTheDocument();
  });
});

describe("RecipeNewPage — saving", () => {
  it("saves the product, the ingredients, the steps and the loss in one", async () => {
    renderPage();
    pickOutput();
    await write("5 kg pork belly");
    await write("sól 120,5 g");
    type("maker-new-recipe-step-0", "Rub with salt");
    type("maker-new-recipe-step-minutes-0", "20");
    type("maker-new-recipe-step-wait-0", "30");
    await press(byId("maker-new-recipe-step-0"), "Enter");
    type("maker-new-recipe-step-1", "Smoke");
    type("maker-new-recipe-loss", "25");

    expect(byId("maker-new-recipe-outcome")).toHaveTextContent(
      "From 5.12 kg about 3.84 kg comes out.",
    );
    await save();

    expect(api.createProduct).toHaveBeenCalledWith("Sól", G);
    expect(create).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({
      output_template_id: "tpl-bacon",
      name: "Smoked bacon",
      process_steps: [
        { text: "Rub with salt", minutes: "20", wait_minutes: "30" },
        { text: "Smoke", minutes: null, wait_minutes: null },
      ],
      reference_price: undefined,
      expected_loss_pct: "25",
      batch_yield_qty: undefined,
      lines: [
        {
          child_template_id: "tpl-belly",
          qty_per_batch: "5",
          unit: "kg",
          uom_id: KG,
        },
        {
          child_template_id: "tpl-made",
          qty_per_batch: "120.5",
          unit: "g",
          uom_id: G,
        },
      ],
    });

    await answer();
    expect(screen.getByText("recipe page")).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalled();
    // Nothing of the product was touched, so nothing more is sent.
    expect(api.update).not.toHaveBeenCalled();
    expect(api.setFacts).not.toHaveBeenCalled();
  });

  it("creates a new ingredient once, though the recipe is refused and sent again", async () => {
    renderPage();
    pickOutput();
    await write("20 g allspice");
    await save();
    await refuse(serverRefusal(400, "No."));

    expect(byId("maker-new-recipe-error")).toHaveTextContent("No.");
    await save();

    expect(api.createProduct).toHaveBeenCalledTimes(1);
    expect(sent(1).lines[0].child_template_id).toBe("tpl-made");
  });

  it("sends no recipe when a new ingredient cannot be created", async () => {
    api.createProduct.mockRejectedValue(serverRefusal(400, "Not that name."));
    renderPage();
    pickOutput();
    await write("20 g allspice");
    await save();

    expect(create).not.toHaveBeenCalled();
    expect(byId("maker-new-recipe-error")).toHaveTextContent("Not that name.");
  });

  it("asks no second name for the recipe it has just saved", async () => {
    renderPage();
    pickOutput();
    await save();
    // The list of products with a recipe is read again, and now holds this one.
    withRecipe.ids = ["tpl-bacon"];
    type("maker-new-recipe-loss", "1");

    expect(screen.queryByTestId("maker-new-recipe-name")).toBeNull();
  });

  it("keeps Save on and says by the field that the product is missing", async () => {
    renderPage();
    const field = screen.getByLabelText(
      "maker-new-recipe-product-search search",
    );
    const scroll = vi.mocked(HTMLElement.prototype.scrollIntoView);
    scroll.mockClear();
    const focus = vi.spyOn(field, "focus");

    expect(byId("maker-new-recipe-save")).toBeEnabled();
    await save();

    const message = byId("maker-new-recipe-product-error");
    expect(
      message.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const block = scroll.mock.contexts[0] as HTMLElement;
    expect(block.contains(message) && block.contains(field)).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(create).not.toHaveBeenCalled();
  });

  it("marks a typed name as not picked yet, before any save", () => {
    renderPage();
    const marked = () =>
      screen.queryByTestId("maker-new-recipe-product-unpicked");
    fireEvent.change(
      screen.getByLabelText("maker-new-recipe-product-search search"),
      { target: { value: "Boczek" } },
    );

    expect(marked()).toHaveTextContent("pick it from the list");
    pickOutput();
    expect(marked()).toBeNull();
  });

  it("asks a second recipe of a product for a name of its own", async () => {
    withRecipe.ids = ["tpl-bacon"];
    renderPage();
    pickOutput();
    type("maker-new-recipe-name", "");
    await save();
    expect(screen.getByText("Give this recipe a name.")).toBeInTheDocument();

    type("maker-new-recipe-name", "Bacon, sweet cure");
    expect(
      screen.queryByText("Give this recipe a name."),
    ).not.toBeInTheDocument();
    await save();

    expect(sent()).toMatchObject({ name: "Bacon, sweet cure" });
  });

  it("asks for another name when the server says this one is taken", async () => {
    renderPage({ createRecipeFor: bacon });
    await save();
    await refuse(nameTaken());

    const taken =
      "This product already has a recipe with this name; give this one another.";
    expect(screen.getByText(taken)).toBeInTheDocument();
    type("maker-new-recipe-name", "Bacon, sweet cure");
    expect(screen.queryByText(taken)).not.toBeInTheDocument();
  });

  it("asks a counted product how many it makes instead of the loss", async () => {
    renderPage();
    pickOutput("Lavender soap");
    expect(screen.queryByTestId("maker-new-recipe-loss")).toBeNull();

    await save();
    expect(
      screen.getByText("Type how many it makes at a time."),
    ).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    type("maker-new-recipe-pieces", "12");
    expect(
      screen.queryByText("Type how many it makes at a time."),
    ).not.toBeInTheDocument();
    await save();

    expect(sent()).toMatchObject({
      batch_yield_qty: "12",
      expected_loss_pct: undefined,
    });
  });

  it("asks how much it makes when the server cannot weigh what goes in", async () => {
    renderPage();
    pickOutput();
    await write("5 kg pork belly");
    await save();
    await refuse(
      serverRefusal(400, {
        code: "RECIPE_YIELD_UNKNOWN",
        message: "Nothing says what Pork belly weighs.",
      }),
    );

    expect(
      screen.getByText("Nothing says what Pork belly weighs."),
    ).toBeInTheDocument();
    type("maker-new-recipe-pieces", "4.2");
    await save();
    expect(sent(1)).toMatchObject({
      batch_yield_qty: "4.2",
      expected_loss_pct: undefined,
    });
  });

  it("refuses a loss of the whole batch until it is put right", async () => {
    renderPage();
    pickOutput();
    type("maker-new-recipe-loss", "150");
    await save();

    const invalid = "Enter a percentage from 0 to below 100.";
    expect(screen.getByText(invalid)).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    type("maker-new-recipe-loss", "20");
    expect(screen.queryByText(invalid)).not.toBeInTheDocument();
  });

  it("guards what was typed and not saved", () => {
    renderPage();
    expect(hasUnsavedWork()).toBe(false);

    type("maker-new-recipe-line", "3 g");

    expect(hasUnsavedWork()).toBe(true);
  });
});

/** A press on the More row; the browser reports the change a moment later. */
async function pressMore() {
  await act(async () => {
    fireEvent.click(byId("maker-new-recipe-more-toggle"));
    await new Promise((resolve) => setTimeout(resolve));
  });
}

describe("RecipeNewPage — the rest, behind More", () => {
  it("stays closed, and saves the price, the days and the allergens typed in it", async () => {
    api.facts = {
      label_name: "Bacon",
      allergens: null,
      may_contain: ["celery"],
    };
    renderPage();
    pickOutput();
    expect(byId("maker-new-recipe-price")).not.toBeVisible();

    await pressMore();
    type("maker-new-recipe-price", "12.50");
    fireEvent.change(await screen.findByTestId("maker-new-recipe-days"), {
      target: { value: "21" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Mustard" }));
    await save();

    expect(sent()).toMatchObject({ reference_price: "12.50" });
    expect(api.update).not.toHaveBeenCalled();
    await answer();

    expect(api.update).toHaveBeenCalledWith("tpl-bacon", {
      shelf_life_days: 21,
    });
    expect(api.setFacts).toHaveBeenCalledWith("tpl-bacon", {
      label_name: "Bacon",
      allergens: ["mustard"],
      may_contain: ["celery"],
    });
    expect(screen.getByText("recipe page")).toBeInTheDocument();
  });

  it("only reads the days of a product that has records", async () => {
    api.hasRecords = true;
    api.template = { organization_id: "org-1", shelf_life_days: 14 };
    renderPage();
    pickOutput();
    await pressMore();

    const read = await screen.findByTestId("maker-new-recipe-days-read");
    expect(read).toHaveTextContent("14");
    expect(read).toHaveTextContent("This product already has records");
    expect(screen.queryByTestId("maker-new-recipe-days")).toBeNull();
  });

  it("refuses days that are no whole number, with the section open", async () => {
    renderPage();
    pickOutput();
    await pressMore();
    fireEvent.change(await screen.findByTestId("maker-new-recipe-days"), {
      target: { value: "1,5" },
    });
    await pressMore();
    expect(byId("maker-new-recipe-more")).not.toHaveAttribute("open");
    await save();

    expect(create).not.toHaveBeenCalled();
    expect(byId("maker-new-recipe-more")).toHaveAttribute("open");
    expect(
      screen.getByText("Type a whole number of days, at least 1."),
    ).toBeInTheDocument();
  });

  it("goes to the saved recipe and says what of the product did not save", async () => {
    api.update.mockRejectedValue(serverRefusal(400, "No."));
    renderPage();
    pickOutput();
    await pressMore();
    fireEvent.change(await screen.findByTestId("maker-new-recipe-days"), {
      target: { value: "21" },
    });
    await save();
    await answer();

    expect(screen.getByText("recipe page")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(
      "The recipe is saved, but how long the product keeps is not. Set it with Edit product.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("says the allergens did not save, and where to set them", async () => {
    api.setFacts.mockRejectedValue(serverRefusal(400, "No."));
    renderPage();
    pickOutput();
    await pressMore();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Mustard" }));
    await save();
    await answer();

    expect(screen.getByText("recipe page")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "The recipe is saved, but the allergens are not. Set them on the recipe's label.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("RecipeNewPage — in Polish", () => {
  it("writes the card without the word for a batch", async () => {
    await act(() => i18n.changeLanguage("pl"));
    try {
      const { container } = renderPage();
      pickOutput();
      await write("5 kg pork belly");
      type("maker-new-recipe-step-0", "Natrzyj solą");
      type("maker-new-recipe-loss", "12");
      await pressMore();
      await screen.findByTestId("maker-new-recipe-days");

      expect(container).toHaveTextContent("po pierwszym razie");
      expect(container.textContent).not.toMatch(/parti/i);
    } finally {
      await act(() => i18n.changeLanguage("en"));
    }
  });
});

describe("RecipeNewPage — rights and failed lists", () => {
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
    expect(screen.queryByTestId("maker-new-recipe-save")).toBeNull();
  });

  it("names the right to write when the role lacks it", () => {
    signInWith(["maker:manage", "items:read"]);
    renderPage({ createRecipeFor: bacon });

    expect(byId("empty-state")).toHaveTextContent(
      "You do not have access to this",
    );
    expect(screen.queryByTestId("maker-new-recipe-save")).toBeNull();
  });

  it("saves for a role that writes without reading, and returns where it was", async () => {
    signInWith(["maker:write", "maker:manage", "items:read"]);
    // The server refuses such a role the list of products with a recipe.
    withRecipe.failed = true;
    renderPage({ createRecipeFor: bacon }, ["/inventory/items/item-1"]);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await write("1 kg pork belly");
    await save();
    expect(sent()).toMatchObject({
      output_template_id: "tpl-bacon",
      name: "Smoked bacon",
    });
    await answer();

    expect(screen.getByText("product page")).toBeInTheDocument();
  });

  it("cancels to the recipes", async () => {
    renderPage();
    await act(async () => {
      fireEvent.click(byId("maker-new-recipe-cancel"));
    });

    expect(screen.getByText("catalog")).toBeInTheDocument();
  });

  it("asks before cancelling what was typed, and stays when told to", async () => {
    renderPage();
    type("maker-new-recipe-line", "3 g");

    fireEvent.click(byId("maker-new-recipe-cancel"));
    const question = await screen.findByRole("alertdialog", {
      name: "Unsaved changes",
    });
    await act(async () => {
      fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    });
    expect(lineField()).toHaveValue("3 g");

    fireEvent.click(byId("maker-new-recipe-cancel"));
    const leave = await screen.findByRole("button", { name: "Leave anyway" });
    await act(async () => {
      fireEvent.click(leave);
    });
    expect(screen.getByText("catalog")).toBeInTheDocument();
  });

  it("says the units could not be loaded, with a way to try again", async () => {
    flatUomsState.failed = true;
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load the units");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(flatUomsState.refetch).toHaveBeenCalled();
  });

  it("says which products could not be checked for an existing recipe", async () => {
    withRecipe.failed = true;
    renderPage();

    expect(
      await screen.findByText(
        "Could not load which products already have a recipe.",
      ),
    ).toBeInTheDocument();
  });
});
