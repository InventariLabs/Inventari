import { useState, useCallback } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { signInWith, signOut } from "@/test/auth";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import RecipeDetailPage from "./RecipeDetailPage";
import type { MakerRecipe } from "@/modules/maker/types/maker";
import {
  moduleRegistry,
  slotComponent,
  type SlotDataMap,
} from "@/lib/moduleRegistry";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from "sonner";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";

const deleteMutate = vi.fn();
const updateMutate = vi.fn();
const availabilityArgs = vi.hoisted(() => ({ calls: [] as unknown[][] }));

let currentRecipe: MakerRecipe | undefined;
let currentError: unknown = undefined;
let currentCanManage = true;

let currentCanWrite = true;

vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => currentCanWrite,
  useCanManage: () => currentCanManage,
}));

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useMakerRecipe: () => ({
    data: currentRecipe,
    isLoading: false,
    error: currentError,
    refetch: vi.fn(),
  }),
  useDeleteMakerRecipe: () => ({ mutate: deleteMutate, isPending: false }),
  useUpdateMakerRecipe: () => ({ mutate: updateMutate, isPending: false }),
  useMakerRecipeAvailability: (...args: unknown[]) => {
    availabilityArgs.calls.push(args);
    return { data: undefined };
  },
  useOrderRecipeShortages: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useAddIngredientStock: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveMissingIngredient: () => ({ mutate: vi.fn() }),
}));

// Purchasing is off in these tests: the shortage notice's order button is
// the other flow, covered where that notice is tested.
const modulesOn = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useModules: () => ({
    isModuleEnabled: () => false,
    enabledModules: modulesOn.list,
    isLoading: false,
  }),
}));

vi.mock("@/modules/maker/components/AvailabilityBadge", () => ({
  AvailabilityBadge: () => <div data-testid="maker-recipe-availability" />,
}));

vi.mock("@/modules/maker/components/ProductionCreateSheet", () => ({
  ProductionCreateSheet: ({
    preselectedProduct,
  }: {
    preselectedProduct?: { output_template_id: string; recipe_id?: string };
  }) => (
    <div role="dialog">
      new batch of {preselectedProduct?.output_template_id} by{" "}
      {preselectedProduct?.recipe_id}
    </div>
  ),
}));

vi.mock("./tabs/CompositionTab", () => ({
  CompositionTab: () => <div />,
}));
vi.mock("./tabs/CostResultTab", () => ({
  CostResultTab: () => <div />,
}));
vi.mock("./tabs/HistoryTab", () => ({ HistoryTab: () => <div /> }));

const baseRecipe: MakerRecipe = {
  id: "rec-1",
  organization_id: "org-1",
  output_template_id: "tpl-jar",
  name: "Jar of jam",
  batch_yield_qty: "1",
  batch_yield_uom_id: null,
  process_steps: null,
  reference_price: null,
  is_default: false,
  consumption_rule: "WARN",
  source_recipe_id: null,
  source_snapshot_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  output_template_name: "Jar",
  batch_yield_uom_symbol: "pcs",
  cost_lines: [],
  lines: [],
  estimated_unit_cost: null,
};

// The set-default button lives in the header's actions slot, which a stubbed
// context would swallow — render what the page hands to setHeader, so the
// tests see the row the reader gets.
function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function HeaderHarness({ children }: { children: React.ReactNode }) {
    const [actions, setActions] = useState<React.ReactNode>(null);
    const [subtitle, setSubtitle] = useState<string | undefined>(undefined);
    // Stable, as the real shell's is: a fresh identity per render would make
    // the page's header effect fire every render and loop this harness.
    const setHeader = useCallback(
      (config: { actions?: React.ReactNode; subtitle?: string }) => {
        setActions(config.actions ?? null);
        setSubtitle(config.subtitle);
      },
      [],
    );
    return (
      <PageHeaderContext.Provider value={{ data: {}, setHeader }}>
        {children}
        <div data-testid="header-actions">{actions}</div>
        <div data-testid="header-subtitle">{subtitle}</div>
      </PageHeaderContext.Provider>
    );
  }
  // The harness stands inside the router, as the shell's header does.
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/maker/recipes/rec-1"]}>
        <HeaderHarness>
          <Routes>
            <Route
              path="/maker/recipes/:recipeId"
              element={<RecipeDetailPage />}
            />
          </Routes>
        </HeaderHarness>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("RecipeDetailPage — the default formula is a choice, not a birthright", () => {
  beforeEach(() => {
    currentRecipe = { ...baseRecipe };
    currentCanManage = true;
    vi.clearAllMocks();
  });

  it("names the product under the title only when it is a different name", () => {
    currentRecipe = { ...baseRecipe, name: "Jar", output_template_name: "Jar" };
    const { unmount } = renderPage();
    expect(screen.getByTestId("header-subtitle")).toHaveTextContent(
      /^One batch makes 1 pcs\.$/,
    );
    unmount();

    currentRecipe = {
      ...baseRecipe,
      name: "Jar, large batch",
      output_template_name: "Jar",
    };
    renderPage();
    expect(screen.getByTestId("header-subtitle")).toHaveTextContent("Jar");
  });

  it("leaves the recipe's name to the page title", () => {
    currentRecipe = { ...baseRecipe, is_default: true };
    renderPage();
    // The title is the shell's header; nothing in the page body repeats it.
    expect(screen.queryByText("Jar of jam")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    // "Main" is said in the catalog, beside a second recipe of the product.
    expect(screen.queryByText(/main/i)).not.toBeInTheDocument();
  });

  it("says under the title what goes in, what comes out and the loss", () => {
    currentRecipe = {
      ...baseRecipe,
      name: "Smoked bacon",
      output_template_name: "Smoked bacon",
      batch_yield_qty: "0.7635",
      batch_yield_uom_symbol: "kg",
      batch_weight_g: "1018",
      expected_loss_pct: "25.00",
    };
    renderPage();

    expect(screen.getByTestId("header-subtitle")).toHaveTextContent(
      "1.02 kg of ingredients makes about 0.764 kg · processing loss 25%",
    );
  });

  // The header drops its subtitle on a phone, so the page carries the line
  // there itself.
  it("says what comes out on the page too, for a phone", () => {
    currentRecipe = baseRecipe;
    renderPage();

    const line = screen.getByTestId("maker-recipe-summary");
    expect(line).toHaveTextContent("One batch makes 1 pcs");
    expect(line).toHaveClass("sm:hidden");
  });

  it("starts a batch of this recipe from its own page", () => {
    currentRecipe = baseRecipe;
    renderPage();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByTestId("maker-recipe-make-batch"));

    expect(screen.getByRole("dialog")).toHaveTextContent(
      "new batch of tpl-jar by rec-1",
    );
  });

  it("offers Set as default on a formula that is not the default", () => {
    currentRecipe = { ...baseRecipe, is_default: false };
    renderPage();

    expect(screen.getByTestId("maker-recipe-set-default")).toBeInTheDocument();
  });

  it("demotes nothing visually: the default formula offers no such button", () => {
    currentRecipe = { ...baseRecipe, is_default: true };
    renderPage();

    expect(
      screen.queryByTestId("maker-recipe-set-default"),
    ).not.toBeInTheDocument();
  });

  it("sends is_default: true through the update mutation and confirms", () => {
    currentRecipe = { ...baseRecipe, is_default: false };
    renderPage();

    fireEvent.click(screen.getByTestId("maker-recipe-set-default"));

    expect(updateMutate).toHaveBeenCalledWith(
      { recipeId: "rec-1", data: { is_default: true } },
      expect.objectContaining({
        onSuccess: expect.any(Function),
        onError: expect.any(Function),
      }),
    );
  });

  it("keeps the choice away from an account that only runs the floor", () => {
    currentCanManage = false;
    renderPage();

    expect(
      screen.queryByTestId("maker-recipe-set-default"),
    ).not.toBeInTheDocument();
  });
});

describe("RecipeDetailPage — toast speaks for the set-default result", () => {
  beforeEach(() => {
    currentRecipe = { ...baseRecipe };
    currentCanManage = true;
    vi.clearAllMocks();
  });

  it("confirms with the success toast the mutation was given", () => {
    renderPage();

    fireEvent.click(screen.getByTestId("maker-recipe-set-default"));
    const call = updateMutate.mock.calls[0];
    call?.[1]?.onSuccess?.();

    expect(toast.success).toHaveBeenCalled();
  });
});

describe("RecipeDetailPage — what a batch would lack", () => {
  it("asks for one batch, because zero batches need nothing", () => {
    availabilityArgs.calls.length = 0;
    currentRecipe = baseRecipe;
    currentCanManage = false;
    renderPage();
    expect(availabilityArgs.calls[0]?.[0]).toBe("rec-1");
    // The endpoint's own default is no batches; without this the notice was
    // handed an empty need and a short BOM read as a covered one.
    expect(availabilityArgs.calls[0]?.[1]).toBe("1");
  });
});

describe("RecipeDetailPage — whether a batch was ever made", () => {
  it("says it could not ask, and offers to ask again", async () => {
    currentRecipe = baseRecipe;
    server.use(
      http.get("*/api/v1/maker/production/orders", () =>
        HttpResponse.json({ detail: "down" }, { status: 500 }),
      ),
      http.get("*/api/v1/maker/recipes/:recipeId/yields", () =>
        HttpResponse.json({ recipe_id: "rec-1", batch_yield_qty: "1" }),
      ),
    );
    renderPage();

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });
});

// What fills the slot is a trade add-on's; stood in for here so the file tests
// the mount point and what it hands over.
function CuringPanel({ data }: { data: SlotDataMap["maker_recipe_extra"] }) {
  const own = data.recipe.meta_data?.cured_meats as
    { nitrite_ppm?: number } | undefined;
  return (
    <p data-testid="curing-panel">
      {data.recipe.name}: {own?.nitrite_ppm} ppm
    </p>
  );
}

moduleRegistry.register({
  name: "cured_meats",
  routes: [],
  slots: [
    { slot: "maker_recipe_extra", component: slotComponent(CuringPanel) },
  ],
});

describe("RecipeDetailPage — a trade add-on's panel", () => {
  it("draws the add-on's panel with the recipe and the fields it keeps on it", () => {
    modulesOn.list = ["cured_meats"];
    currentRecipe = {
      ...baseRecipe,
      meta_data: { cured_meats: { nitrite_ppm: 120 } },
    };
    renderPage();

    expect(screen.getByTestId("curing-panel")).toHaveTextContent(
      "Jar of jam: 120 ppm",
    );
  });

  it("draws nothing while the add-on is off for the organization", () => {
    modulesOn.list = [];
    currentRecipe = { ...baseRecipe };
    renderPage();

    expect(screen.queryByTestId("curing-panel")).not.toBeInTheDocument();
  });
});

describe("RecipeDetailPage — a failed read", () => {
  it("names the recipe and keeps a way back", async () => {
    currentRecipe = undefined;
    currentError = new Error("boom");
    server.use(
      http.get("*/api/v1/maker/production/orders", () =>
        HttpResponse.json({
          items: [],
          total: 0,
          limit: 1,
          offset: 0,
          has_more: false,
        }),
      ),
      http.get("*/api/v1/maker/recipes/:id/yields", () =>
        HttpResponse.json({ recipe_id: "rec-1", batch_yield_qty: "1" }),
      ),
    );
    try {
      renderPage();

      expect(
        await screen.findByRole("heading", {
          name: "Could not load the recipe",
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "The server did not answer the request for this recipe.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Back to recipes" }),
      ).toHaveAttribute("href", "/maker");
      expect(
        screen.getByRole("button", { name: "Try again" }),
      ).toBeInTheDocument();
    } finally {
      currentError = undefined;
    }
  });
});

describe("RecipeDetailPage — an account that cannot write", () => {
  afterEach(() => {
    currentCanWrite = true;
    currentCanManage = true;
    signOut();
  });

  it("is told the recipe is view only", () => {
    currentRecipe = { ...baseRecipe };
    currentCanWrite = false;
    currentCanManage = false;
    signInWith(["maker:read"]);
    renderPage();

    expect(screen.getByRole("note")).toHaveTextContent(
      "You can view this, not change it",
    );
  });
});
