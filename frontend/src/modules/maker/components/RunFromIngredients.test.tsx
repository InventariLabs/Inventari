import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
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
} from "@/modules/maker/hooks/useProductionSheet";
import { useCompleteRun } from "@/modules/maker/hooks/useCompleteRun";
import { productionApi } from "@/modules/maker/api/production";
import { batchesApi } from "@/modules/maker/api/batches";
import { recipeApi } from "@/modules/maker/api/recipes";
import { bomApi } from "@/modules/maker/api/bom";
import type {
  EstimateRead,
  EstimateRequest,
  ProductionOrder,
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

function Sheet({ mode }: { mode: "made" | "planned" }) {
  const form = useProductionForm(true, OFFER, PRODUCT, mode);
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
  vi.spyOn(recipeApi, "getSettings").mockResolvedValue({} as never);
  vi.spyOn(productionApi, "estimate").mockImplementation(async (request) =>
    estimateOf(request),
  );
  vi.spyOn(productionApi, "preview").mockResolvedValue({} as never);
  vi.spyOn(productionApi, "create").mockResolvedValue({ id: "o" } as never);
  vi.spyOn(productionApi, "recordMade").mockResolvedValue({ id: "o" } as never);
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
    expect(estimateBox().textContent).toContain("Tomatoes limits it");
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
    expect(sent.from_ingredients).toEqual({
      method: "LIMITING",
      ingredients: [
        { template_id: "tomatoes", qty: "10", uom_id: "kg" },
        { template_id: "onions", qty: "5", uom_id: "pcs" },
      ],
    });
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

const closed = {
  id: "ord-1",
  status: "COMPLETED",
  planned_qty: "8",
  actual_qty: "6",
  scrap_qty: "2",
  overproduced: false,
  total_cost: "12.50",
  output_uom_symbol: "pcs",
  created_at: "2026-01-15T10:00:00Z",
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
} as unknown as ProductionOrder;

describe("a closed run from ingredients", () => {
  it("shows the batch yield beside the recipe's and the loss in percent and money", () => {
    withProviders(<ProductionOrderStats order={closed} />);

    expect(screen.getByText("Yield of this run")).toBeInTheDocument();
    expect(screen.getByText(/6 pcs\.? per batch/)).toBeInTheDocument();
    expect(screen.getByText(/BOM: 8 pcs\.? per batch/)).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();
    expect(screen.getByText(/3\.13/)).toBeInTheDocument();
    expect(screen.getByText(/estimated: 8/)).toBeInTheDocument();
    expect(screen.queryByText("Scrap")).toBeNull();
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
  it("asks no question above the estimate and plans batches from the draft", async () => {
    const draft = {
      ...closed,
      status: "DRAFT",
      actual_qty: null,
      output_template_id: "jars",
      output_location_id: "loc-1",
    } as unknown as ProductionOrder;
    withProviders(<Closing order={draft} />);
    fireEvent.click(screen.getByText("open"));

    fireEvent.change(screen.getByTestId("maker-complete-actual-qty-input"), {
      target: { value: "20" },
    });

    expect(screen.queryByTestId("maker-overproduction-notice")).toBeNull();
    expect(
      screen.getByText(/taken from stock, whatever came out/),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        vi.mocked(batchesApi.ingredientBatches).mock.calls[0]?.[0].order_id,
      ).toBe("ord-1"),
    );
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
    const update = vi.spyOn(recipeApi, "update").mockResolvedValue({} as never);
    withProviders(<RecipeYieldsCard recipeId="recipe-1" canManage />);

    expect(await screen.findByText(/Went in: Tomatoes 5 kg/)).toBeTruthy();
    expect(screen.getByText(/On average 7\.5 pcs\.? per batch/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("maker-yields-adopt"));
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
