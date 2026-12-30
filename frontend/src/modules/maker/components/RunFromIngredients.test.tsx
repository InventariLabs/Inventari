import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProductionRunFields } from "./ProductionRunFields";
import { ProductionOrderStats } from "./ProductionOrderStats";
import { RecipeYieldsCard } from "./RecipeYieldsCard";
import { CompleteRunDialog } from "./CompleteRunDialog";
import {
  useProductionForm,
  useProductionSave,
  type PreselectedProduct,
} from "@/modules/maker/hooks/useProductionSheet";
import { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import { useIngredientRun } from "@/modules/maker/hooks/useIngredientRun";
import { productionApi } from "@/modules/maker/api/production";
import { batchesApi } from "@/modules/maker/api/batches";
import { recipeApi } from "@/modules/maker/api/recipes";
import { bomApi } from "@/modules/maker/api/bom";
import type {
  EstimateRead,
  EstimateRequest,
  MakerRecipe,
  MakerSettings,
  ProductionOrder,
  ProductionPreviewResponse,
} from "@/modules/maker/types/maker";

vi.mock("@/hooks/useActiveProfile", () => ({ useActiveProfile: () => null }));
vi.mock("@/contexts/ModulesContext", () => ({
  useModules: () => ({ isModuleEnabled: () => true }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => true,
  useCanManage: () => true,
}));

const OFFER = { total: 1, first: [{ id: "loc-1" }] };
const PRODUCT = { output_template_id: "jars", name: "Passata" };

const AT = "2026-01-15T10:00:00Z";

const SETTINGS: MakerSettings = {
  organization_id: "org-1",
  reference_direction: "MARGIN",
  allow_overproduction: false,
  availability_check_scope: "GLOBAL",
  create_on_shortage_strategy: "ALLOW",
  labor_hourly_rate: "0",
  created_at: AT,
  updated_at: AT,
};

const PREVIEW: ProductionPreviewResponse = {
  output_template_id: "jars",
  planned_qty: "8",
  total_cost: "0",
  ingredients_cost: "0",
  fixed_cost: "0",
  labour_cost: "0",
  entries: [],
  missing_cost_lines: [],
  recipe_state: "has_lines",
  has_shortage: false,
};

const RECIPE: MakerRecipe = {
  id: "recipe-1",
  organization_id: "org-1",
  output_template_id: "jars",
  name: "Passata",
  batch_yield_qty: "7.5000",
  batch_yield_uom_id: null,
  process_steps: null,
  reference_price: null,
  is_default: true,
  consumption_rule: "WARN",
  source_recipe_id: null,
  source_snapshot_at: null,
  created_at: AT,
  updated_at: AT,
};

/** A run of 8 jars from ingredients that gave 6. */
const closed: ProductionOrder = {
  id: "ord-1",
  organization_id: "org-1",
  output_template_id: "jars",
  output_location_id: "loc-1",
  status: "COMPLETED",
  planned_qty: "8",
  planned_is_estimate: true,
  actual_qty: "6",
  scrap_qty: "2",
  overproduced: false,
  total_cost: "12.50",
  output_uom_symbol: "pcs",
  production_date: null,
  notes: null,
  created_by: null,
  completed_by: null,
  created_at: AT,
  completed_at: AT,
  uncosted_ingredients: 0,
  good_batch: false,
  lines: [],
  from_ingredients: {
    method: "WEIGHT",
    batches: "1",
    ingredients: [],
    recipe_yield_qty: "8",
    batch_yield_qty: "6",
    loss_percent: "25.0",
    loss_cost: "3.13",
  },
};

/** The server's answer: 8 jars a batch, tomatoes and onions of unknown weight. */
function estimateOf(request: EstimateRequest): EstimateRead {
  const tomatoes = Number(request.ingredients?.[0].qty ?? 5);
  const method = request.method ?? "WEIGHT";
  const base: EstimateRead = {
    recipe_id: "recipe-1",
    method,
    batch_yield_qty: "8",
    output_uom_symbol: "pcs",
    ingredients: [
      {
        template_id: "tomatoes",
        name: "Tomatoes",
        batch_qty: "5.0000",
        uom_id: "kg",
        uom_symbol: "kg",
        unit_options: [{ id: "kg", symbol: "kg" }],
      },
      {
        template_id: "onions",
        name: "Onions",
        batch_qty: "5.0000",
        uom_id: "pcs",
        uom_symbol: "pcs",
        unit_options: [{ id: "pcs", symbol: "pcs" }],
      },
    ],
    planned_qty: null,
    batches: null,
    weight_in_g: null,
    batch_weight_g: null,
    limiting_template_id: null,
    limiting_name: null,
    skipped: [],
    problem: null,
    unweighed: [],
    mismatched: [],
  };
  if (method === "WEIGHT") {
    return { ...base, problem: "weight", unweighed: ["Onions"] };
  }
  return {
    ...base,
    batches: String(tomatoes / 5),
    planned_qty: String((tomatoes / 5) * 8),
    limiting_name: "Tomatoes",
  };
}

function withProviders(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>,
  );
}

function Sheet({
  mode,
  product = PRODUCT,
}: {
  mode: "made" | "planned";
  product?: PreselectedProduct;
}) {
  const form = useProductionForm(true, OFFER, product, mode);
  const { save } = useProductionSave(form, { onClose: vi.fn() });
  return (
    <>
      <ProductionRunFields
        form={form}
        locationField={null}
        onShowPreview={vi.fn()}
        onShowPricing={vi.fn()}
      />
      <button disabled={!form.canPreview} onClick={() => save(false)}>
        save
      </button>
    </>
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(bomApi, "templateIdsWithBom").mockResolvedValue({
    template_ids: [],
  });
  vi.spyOn(recipeApi, "getSettings").mockResolvedValue(SETTINGS);
  vi.spyOn(productionApi, "estimate").mockImplementation(async (request) =>
    estimateOf(request),
  );
  vi.spyOn(productionApi, "preview").mockResolvedValue(PREVIEW);
  vi.spyOn(productionApi, "create").mockResolvedValue(closed);
  vi.spyOn(productionApi, "recordMade").mockResolvedValue(closed);
  vi.spyOn(batchesApi, "ingredientBatches").mockResolvedValue({
    ingredients: [],
  });
});

async function startFromIngredients() {
  fireEvent.click(screen.getByRole("radio", { name: "What goes in" }));
  return screen.findByLabelText("Tomatoes", {}, { timeout: 3000 });
}

const estimateBox = () => screen.getByTestId("maker-run-estimate");

describe("a run from ingredients in the production form", () => {
  it("starts at one batch, names what has no weight and offers the other way", async () => {
    withProviders(<Sheet mode="planned" />);

    const tomatoes = await startFromIngredients();

    expect(tomatoes).toHaveValue(5);
    await waitFor(() => expect(estimateBox().textContent).toContain("Onions"), {
      timeout: 3000,
    });
    expect(screen.getByText("save")).toBeDisabled();

    fireEvent.click(
      within(estimateBox()).getByRole("button", {
        name: "Estimate by the limiting ingredient",
      }),
    );

    await waitFor(
      () => expect(estimateBox().textContent).toContain("Estimated output: 8"),
      { timeout: 3000 },
    );
    expect(estimateBox().textContent).toContain("Tomatoes runs out first");
  });

  it("estimates by weight beside what it left out, and can be planned", async () => {
    vi.mocked(productionApi.estimate).mockImplementation(async (request) => ({
      ...estimateOf(request),
      planned_qty: "8",
      batches: "1",
      weight_in_g: "5000",
      batch_weight_g: "5000",
      problem: null,
      unweighed: ["Onions"],
    }));
    withProviders(<Sheet mode="planned" />);
    await startFromIngredients();

    await waitFor(
      () =>
        expect(estimateBox()).toHaveTextContent(
          "Without weight, so not counted: Onions.",
        ),
      { timeout: 3000 },
    );
    expect(estimateBox()).toHaveTextContent("Estimated output: 8");
    await waitFor(() => expect(screen.getByText("save")).toBeEnabled());
  });

  it("follows the typing and plans what went in, not a quantity", async () => {
    withProviders(<Sheet mode="planned" />);
    const tomatoes = await startFromIngredients();
    fireEvent.click(
      screen.getByRole("radio", { name: /By the limiting ingredient/ }),
    );
    expect(screen.queryByTestId("maker-create-qty-input")).toBeNull();

    fireEvent.change(tomatoes, { target: { value: "10" } });

    await waitFor(
      () => expect(estimateBox().textContent).toContain("Estimated output: 16"),
      { timeout: 3000 },
    );
    await waitFor(() => expect(screen.getByText("save")).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByText("save"));
    });
    const sent = vi.mocked(productionApi.create).mock.calls[0][0];
    expect(sent.planned_qty).toBeUndefined();
    // Tomatoes are the base: twice a batch of them takes twice the onions.
    expect(sent.from_ingredients).toEqual({
      method: "LIMITING",
      ingredients: [
        { template_id: "tomatoes", qty: "10", uom_id: "kg" },
        { template_id: "onions", qty: "10", uom_id: "pcs" },
      ],
    });
  });

  it("makes an earlier batch again, scaled to the meat on hand", async () => {
    // That batch put in 10 kg of tomatoes and 4 onions.
    withProviders(
      <Sheet
        mode="planned"
        product={{
          ...PRODUCT,
          like: {
            tomatoes: { qty: 10, uomId: "kg" },
            onions: { qty: 4, uomId: "pcs" },
          },
        }}
      />,
    );
    const tomatoes = await screen.findByLabelText(
      "Tomatoes",
      {},
      { timeout: 3000 },
    );
    const onions = screen.getByLabelText("Onions");

    expect(tomatoes).toHaveValue(10);
    expect(onions).toHaveValue(4);
    fireEvent.change(tomatoes, { target: { value: "5" } });
    expect(onions).toHaveValue(2);
  });

  it("keeps a line typed by hand and lets it follow the base again", async () => {
    withProviders(<Sheet mode="planned" />);
    const tomatoes = await startFromIngredients();
    const onions = screen.getByLabelText("Onions");

    fireEvent.change(onions, { target: { value: "7" } });
    fireEvent.change(tomatoes, { target: { value: "15" } });

    expect(onions).toHaveValue(7);
    fireEvent.click(screen.getByTestId("maker-ingredient-follow-onions"));
    expect(onions).toHaveValue(15);
    // The base itself has nothing to follow.
    expect(screen.queryByTestId("maker-ingredient-follow-tomatoes")).toBeNull();
  });

  it("does not carry the batch's number into another unit", async () => {
    vi.mocked(productionApi.estimate).mockImplementation(async (request) => {
      const answer = estimateOf(request);
      const [tomatoes, ...rest] = answer.ingredients ?? [];
      const units = [
        ...(tomatoes.unit_options ?? []),
        { id: "g", symbol: "g" },
      ];
      return {
        ...answer,
        ingredients: [{ ...tomatoes, unit_options: units }, ...rest],
      };
    });
    withProviders(<Sheet mode="planned" />);
    const tomatoes = await startFromIngredients();
    const unit = screen.getByLabelText("Unit of Tomatoes");
    expect(tomatoes).toHaveValue(5);

    fireEvent.change(unit, { target: { value: "g" } });
    expect(tomatoes).toHaveValue(null);
    fireEvent.change(unit, { target: { value: "kg" } });
    expect(tomatoes).toHaveValue(5);

    // A number the person typed is theirs, whichever unit they then pick.
    fireEvent.change(tomatoes, { target: { value: "800" } });
    fireEvent.change(unit, { target: { value: "g" } });
    expect(tomatoes).toHaveValue(800);
  });

  it("records a made run with what went in and what came out", async () => {
    withProviders(<Sheet mode="made" />);
    await startFromIngredients();
    fireEvent.click(
      screen.getByRole("radio", { name: /By the limiting ingredient/ }),
    );
    fireEvent.change(screen.getByTestId("maker-create-qty-input"), {
      target: { value: "7" },
    });

    await waitFor(() => expect(screen.getByText("save")).toBeEnabled(), {
      timeout: 3000,
    });
    await act(async () => {
      fireEvent.click(screen.getByText("save"));
    });

    const sent = vi.mocked(productionApi.recordMade).mock.calls[0][0];
    expect(sent.actual_qty).toBe("7");
    expect(sent.from_ingredients?.ingredients).toHaveLength(2);
    await waitFor(() =>
      expect(
        vi.mocked(batchesApi.ingredientBatches).mock.calls.at(-1)?.[0]
          .from_ingredients,
      ).toBeDefined(),
    );
  });
});

describe("a new batch of something measured by weight", () => {
  function weighedOutput() {
    vi.mocked(productionApi.estimate).mockImplementation(async (request) => {
      const answer = estimateOf({ ...request, method: "LIMITING" });
      const [tomatoes, onions] = answer.ingredients ?? [];
      return {
        ...answer,
        output_uom_symbol: "kg",
        ingredients: [
          { ...tomatoes, grams_per_unit: "1000" },
          { ...onions, grams_per_unit: "100" },
        ],
      };
    });
  }

  it("starts from what is on the scale", async () => {
    weighedOutput();
    withProviders(<Sheet mode="planned" />);

    const tomatoes = await screen.findByLabelText(
      "Tomatoes",
      {},
      { timeout: 3000 },
    );

    expect(tomatoes).toHaveValue(5);
    expect(screen.getByRole("radio", { name: "What goes in" })).toBeChecked();
  });

  it("stays sized by what comes out once the person asks for that", async () => {
    weighedOutput();
    withProviders(<Sheet mode="planned" />);
    await screen.findByLabelText("Tomatoes", {}, { timeout: 3000 });

    fireEvent.click(screen.getByRole("radio", { name: "The output" }));

    expect(screen.getByTestId("maker-create-qty-input")).toBeInTheDocument();
    expect(screen.queryByLabelText("Tomatoes")).toBeNull();
  });

  it("starts from what comes out for something counted in pieces", async () => {
    withProviders(<Sheet mode="planned" />);

    await waitFor(() => expect(productionApi.estimate).toHaveBeenCalled());

    expect(screen.getByRole("radio", { name: "The output" })).toBeChecked();
    expect(screen.queryByLabelText("Tomatoes")).toBeNull();
  });

  it("keeps the batch number and the note folded until wanted", () => {
    withProviders(<Sheet mode="planned" />);

    const more = screen.getByTestId("maker-create-more");
    expect(more).not.toHaveAttribute("open");
    expect(more).toHaveTextContent("Batch number and notes");
    expect(more).toContainElement(
      screen.getByTestId("maker-create-output-lot-input"),
    );
    expect(more).toContainElement(
      screen.getByRole("textbox", { name: /note/i }),
    );
  });
});

describe("a closed run from ingredients", () => {
  it("shows the batch yield beside the recipe's and the loss in percent and money", () => {
    withProviders(<ProductionOrderStats order={closed} />);

    expect(screen.getByText("Yield of this batch")).toBeInTheDocument();
    expect(screen.getByText(/6 pcs\.? per batch/)).toBeInTheDocument();
    expect(screen.getByText(/Recipe: 8 pcs\.? per batch/)).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
    expect(screen.getByText(/3\.13/)).toBeInTheDocument();
    expect(screen.getByText(/estimated: 8/)).toBeInTheDocument();
    // Not weighed: what fell short of the estimate, in neutral words.
    expect(screen.getByText("Below the estimate")).toBeInTheDocument();
    expect(screen.queryByText("Below the plan")).toBeNull();
  });

  it("says a measured yield on the quantity column's step, as the recipe does", () => {
    const order: ProductionOrder = {
      ...closed,
      from_ingredients: {
        ...closed.from_ingredients!,
        batch_yield_qty: "9.3507",
        recipe_yield_qty: "9.3333",
      },
    };
    withProviders(<ProductionOrderStats order={order} />);

    expect(screen.getByText(/9\.351 pcs\.? per batch/)).toBeInTheDocument();
    expect(
      screen.getByText(/Recipe: 9\.333 pcs\.? per batch/),
    ).toBeInTheDocument();
  });
});

function Closing({ order }: { order: ProductionOrder }) {
  const run = useCompleteRun(order);
  return (
    <>
      <button onClick={() => run.setShowConfirm(true)}>open</button>
      <CompleteRunDialog order={order} run={run} bomIsEmpty={false} />
    </>
  );
}

describe("closing a run from ingredients", () => {
  const draft: ProductionOrder = {
    ...closed,
    status: "DRAFT",
    actual_qty: null,
  };

  it("asks before closing far above the estimate, and plans batches from the draft", async () => {
    withProviders(<Closing order={draft} />);
    fireEvent.click(screen.getByText("open"));

    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "20" },
    });

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("12");
    expect(notice.textContent).toContain("estimated from the ingredients");
    const complete = within(screen.getByRole("alertdialog")).getByRole(
      "button",
      { name: "Finish batch" },
    ) as HTMLButtonElement;
    expect(complete.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(complete.disabled).toBe(false);
    expect(
      screen.getByText(/taken from stock, whatever came out/),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        vi.mocked(batchesApi.ingredientBatches).mock.calls[0]?.[0].order_id,
      ).toBe("ord-1"),
    );
  });

  it("asks when the output is above what went in, even below the estimate", () => {
    const poured: ProductionOrder = {
      ...draft,
      planned_qty: "20",
      output_uom_symbol: "kg",
      from_ingredients: { ...draft.from_ingredients!, put_in_qty: "5" },
    };
    withProviders(<Closing order={poured} />);
    fireEvent.click(screen.getByText("open"));

    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "10" },
    });

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("went into this batch");
    expect(notice.textContent).not.toContain("estimated from the ingredients");
    expect(
      (
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(
      (
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Finish batch",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("asks against the ingredients the closing says were used, not the run's first figure", async () => {
    const spent: ProductionOrder = {
      ...draft,
      planned_qty: "1.89",
      output_uom_symbol: "kg",
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [
          {
            template_id: "pork",
            name: "Pork belly",
            qty: "2.36",
            uom_id: "kg",
            uom_symbol: "kg",
            put_in_qty: "2.36",
          },
        ],
        recipe_yield_qty: "1.89",
        put_in_qty: "2.36",
      },
    };
    vi.mocked(batchesApi.ingredientBatches).mockResolvedValue({
      ingredients: [
        {
          template_id: "pork",
          template_name: "Pork belly",
          uom_symbol: "kg",
          needed: "2.36",
          removal_strategy: "FIFO",
          plan: [],
          batches: [],
        },
      ],
    });
    withProviders(<Closing order={spent} />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "1.5" },
    });
    fireEvent.change(await screen.findByTestId("maker-used-pork"), {
      target: { value: "1" },
    });
    // The used difference asks its own question first.
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    const notice = screen.getByTestId("maker-overproduction-notice");
    expect(notice.textContent).toContain("went into this batch");
    expect(notice.textContent).toContain("1 kg");
    const complete = within(screen.getByRole("alertdialog")).getByRole(
      "button",
      { name: "Finish batch" },
    ) as HTMLButtonElement;
    expect(complete.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("maker-overproduction-confirm"));
    expect(complete.disabled).toBe(false);

    // Another used amount moves the bound, so the same output asks again.
    fireEvent.change(screen.getByTestId("maker-used-pork"), {
      target: { value: "0.5" },
    });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));
    expect(complete.disabled).toBe(true);
  });

  it("asks nothing when the output equals the ingredients the closing says were used", async () => {
    const spent: ProductionOrder = {
      ...draft,
      planned_qty: "1.89",
      output_uom_symbol: "kg",
      from_ingredients: {
        method: "WEIGHT",
        batches: "1",
        ingredients: [
          {
            template_id: "pork",
            name: "Pork belly",
            qty: "2.36",
            uom_id: "kg",
            uom_symbol: "kg",
            put_in_qty: "2.36",
          },
        ],
        recipe_yield_qty: "1.89",
        put_in_qty: "2.36",
      },
    };
    vi.mocked(batchesApi.ingredientBatches).mockResolvedValue({
      ingredients: [
        {
          template_id: "pork",
          template_name: "Pork belly",
          uom_symbol: "kg",
          needed: "2.36",
          removal_strategy: "FIFO",
          plan: [],
          batches: [],
        },
      ],
    });
    withProviders(<Closing order={spent} />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "0.8" },
    });
    fireEvent.change(await screen.findByTestId("maker-used-pork"), {
      target: { value: "0.8" },
    });
    fireEvent.click(screen.getByTestId("maker-used-confirm"));

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });

  it("asks nothing within the estimate and within what went in", () => {
    const withinIt: ProductionOrder = {
      ...draft,
      planned_qty: "8",
      from_ingredients: { ...draft.from_ingredients!, put_in_qty: "10" },
    };
    withProviders(<Closing order={withinIt} />);
    fireEvent.click(screen.getByText("open"));

    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "9" },
    });

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
  });
});

describe("the recipe's yields", () => {
  it("lists recent runs and sets the recipe's yield to their average", async () => {
    vi.spyOn(productionApi, "recipeYields").mockResolvedValue({
      recipe_id: "recipe-1",
      batch_yield_qty: "8.0000",
      output_uom_symbol: "pcs",
      average_yield_qty: "7.5000",
      runs: [
        {
          order_id: "ord-1",
          number: "PR/2026/0001",
          day: "2026-01-15",
          batches: "1",
          actual_qty: "6",
          yield_qty: "6.0000",
          ingredients: [
            {
              template_id: "tomatoes",
              name: "Tomatoes",
              qty: "5",
              uom_id: "kg",
              uom_symbol: "kg",
            },
          ],
        },
      ],
    });
    const update = vi.spyOn(recipeApi, "update").mockResolvedValue(RECIPE);
    withProviders(<RecipeYieldsCard recipeId="recipe-1" canManage />);

    expect(await screen.findByText(/Went in: Tomatoes 5 kg/)).toBeTruthy();
    expect(screen.getByText(/On average 7\.5 pcs\.? per batch/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("maker-yields-adopt"));
    // A unit written with a period ("pcs.") does not end the sentence twice.
    expect(screen.getByRole("alertdialog").textContent).not.toContain("..");
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Use the average",
        }),
      );
    });

    expect(update).toHaveBeenCalledWith("recipe-1", {
      batch_yield_qty: "7.5000",
    });
  });
});

describe("one cut filling two classes", () => {
  it("is stated once for each class it fills", async () => {
    const meat = (id: string, name: string, group: string) => ({
      template_id: id,
      name,
      batch_qty: "1",
      uom_id: "kg",
      uom_symbol: "kg",
      group_name: group,
    });
    vi.spyOn(productionApi, "estimate").mockResolvedValue({
      recipe_id: "recipe-1",
      method: "WEIGHT",
      batch_yield_qty: "2",
      ingredients: [
        meat("shoulder", "Pork shoulder", "Class I"),
        meat("belly", "Pork belly", "Class II"),
      ],
      planned_qty: "2",
      batches: "1",
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result } = renderHook(
      () => useIngredientRun({ templateId: "sausage", recipeId: null }, true),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(2));

    act(() =>
      result.current.setProduct("belly", {
        id: "shoulder",
        name: "Pork shoulder",
      }),
    );

    await waitFor(
      () =>
        expect(result.current.input?.ingredients).toEqual([
          { template_id: "shoulder", qty: "1", uom_id: "kg" },
          { template_id: "shoulder", qty: "1", uom_id: "kg", fills: "belly" },
        ]),
      { timeout: 3000 },
    );
  });
});
