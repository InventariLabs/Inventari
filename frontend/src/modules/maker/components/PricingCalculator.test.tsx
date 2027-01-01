import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import { signInWith } from "@/test/auth";
import { gate, settle } from "@/test/time";
import { PricingCalculator } from "@/modules/maker/components/PricingCalculator";
import type { ProductOption } from "@/modules/maker/api/products";

const CHICKEN_HAM: ProductOption = {
  product_template_id: "t-1",
  name: "Chicken Ham",
  sku: null,
  barcode: null,
  brand: null,
  uom_id: "uom-kg",
  uom_symbol: "kg",
  image_url: null,
  is_stub: false,
};

function renderWithQuery(node: React.ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("PricingCalculator", () => {
  it("names the margin controls — the slider and the field mirroring it", async () => {
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
      />,
    );

    // One value, two controls, one name: the label points at the slider,
    // the number field names itself from the same label.
    expect(
      await screen.findByRole("slider", { name: "Target margin (%)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("spinbutton", { name: "Target margin (%)" }),
    ).toBeInTheDocument();
  });

  it("puts the product's unit on the quantity and a percent on the margin", async () => {
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
        unit="kg"
      />,
    );

    // The stored margin has arrived once its line is up.
    expect(await screen.findByText("(system default)")).toBeInTheDocument();
    expect(screen.getByText("kg")).toBeInTheDocument();
    expect(screen.getByText("%")).toBeInTheDocument();
  });

  async function preview(compute: Record<string, unknown>) {
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", () =>
        HttpResponse.json(compute),
      ),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
      />,
    );

    fireEvent.click(await screen.findByTestId("maker-pricing-preview-button"));
  }

  it("refuses a sale price built on a cost nobody could compute", async () => {
    // Measured: a formula with no purchase prices priced at "TOTAL COST
    // $0.00 · UNIT COST $0.00 · SUGGESTED SALE PRICE $0.00" — the last one
    // at a 95% margin, which is a suggestion somebody would follow.
    await preview({
      template_id: "t-1",
      produced_qty: "10",
      total_cost: "0.00",
      unit_cost: "0.00",
      target_margin_pct: "30",
      unit_sale_price: "0.00",
      ingredient_count: 2,
      unrated_ingredient_count: 2,
    });

    expect(await screen.findByText("Suggested sale price")).toBeInTheDocument();
    expect(screen.queryByText(/0[.,]00/)).toBeNull();
    expect(
      screen.getAllByText(
        "None of the 2 ingredients has a price — there is nothing to add up.",
      ).length,
    ).toBeGreaterThan(0);
  });

  it("keeps the total of a partly priced formula but no price per unit", async () => {
    await preview({
      template_id: "t-1",
      produced_qty: "10",
      total_cost: "20.00",
      unit_cost: "2.00",
      target_margin_pct: "30",
      unit_sale_price: "2.86",
      ingredient_count: 3,
      unrated_ingredient_count: 1,
    });

    expect(await screen.findByText(/20[.,]00/)).toBeInTheDocument();
    // A price per unit built from part of the recipe is set a margin against.
    expect(screen.queryByText(/2[.,]86/)).toBeNull();
    expect(screen.queryByText(/^\D*2[.,]00\D*$/)).toBeNull();
    expect(
      screen.getByText(
        "1 ingredient has no price yet: there is no cost per unit, and the total leaves it out.",
      ),
    ).toBeInTheDocument();
  });

  it("shows what the cost is made of, so a figure that leaves one out cannot pass unseen", async () => {
    await preview({
      template_id: "t-1",
      produced_qty: "10",
      total_cost: "252.80",
      ingredients_cost: "112.80",
      fixed_cost: "20.00",
      labour_cost: "120.00",
      unit_cost: "25.28",
      target_margin_pct: "30",
      unit_sale_price: "36.11",
      ingredient_count: 3,
      unrated_ingredient_count: 0,
    });

    const parts = await screen.findByTestId("maker-pricing-cost-parts");
    expect(parts.textContent).toMatch(/Ingredients.*112[.,]80/);
    expect(parts.textContent).toMatch(/Fixed costs.*20[.,]00/);
    expect(parts.textContent).toMatch(/Labour.*120[.,]00/);
  });

  it("says a product with no formula has no formula, not an empty one", async () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    await preview({
      template_id: "t-1",
      produced_qty: "10",
      total_cost: "0.00",
      unit_cost: "0.00",
      target_margin_pct: "30",
      unit_sale_price: "0.00",
      ingredient_count: 0,
      unrated_ingredient_count: 0,
      recipe_state: "no_recipe",
      recipe_id: null,
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(/no recipe/i);
    expect(screen.queryByText(/no ingredients/i)).not.toBeInTheDocument();
    expect(
      screen.getByTestId("missing-recipe-create-link"),
    ).toBeInTheDocument();
    // Nothing was priced, so there is no price for a default margin to sit
    // beside; the button must not save one as if there were.
    expect(screen.getByTestId("maker-pricing-save-default")).toBeDisabled();
  });

  it("names the product whose default the margin is, and offers saving it once a price is there", async () => {
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", () =>
        HttpResponse.json({
          template_id: "t-1",
          produced_qty: "10",
          total_cost: "20.00",
          unit_cost: "2.00",
          target_margin_pct: "30",
          unit_sale_price: "2.86",
          ingredient_count: 2,
          unrated_ingredient_count: 0,
          recipe_state: "has_lines",
          recipe_id: "recipe-1",
        }),
      ),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
        product={CHICKEN_HAM}
      />,
    );

    // The name stands in the line of text above, which wraps; the button
    // keeps a label that fits its one line whatever the product is called.
    const stored = await screen.findByText(/Default margin for “Chicken Ham”:/);
    const save = screen.getByTestId("maker-pricing-save-default");
    expect(save).toHaveTextContent(/^Save as default$/);
    expect(save).toHaveAccessibleDescription(stored.textContent ?? "");
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByTestId("maker-pricing-preview-button"));
    expect(await screen.findByText("Suggested sale price")).toBeInTheDocument();
    await waitFor(() => expect(save).toBeEnabled());
  });

  it("an empty formula keeps its sentence and gains the door to its composition", async () => {
    await preview({
      template_id: "t-1",
      produced_qty: "10",
      total_cost: "0.00",
      unit_cost: "0.00",
      target_margin_pct: "30",
      unit_sale_price: "0.00",
      ingredient_count: 0,
      unrated_ingredient_count: 0,
      recipe_state: "empty",
      recipe_id: "recipe-t1",
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no ingredients/i,
    );
    expect(
      await screen.findByRole("link", { name: /add ingredients/i }),
    ).toHaveAttribute("href", "/maker/recipes/recipe-t1");
  });

  it("prices the ingredients a run states, not the formula scaled to its output", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({
          template_id: "t-1",
          produced_qty: "1.35",
          total_cost: "40.22",
          ingredients_cost: "40.22",
          fixed_cost: "0.00",
          labour_cost: "0.00",
          unit_cost: "29.79",
          target_margin_pct: "30",
          unit_sale_price: "42.56",
          ingredient_count: 4,
          unrated_ingredient_count: 0,
          recipe_state: "has_lines",
          recipe_id: "recipe-1",
        });
      }),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="1.35"
        recipeId="recipe-1"
        outputLocationId="loc-1"
        fromIngredients={{
          method: "WEIGHT",
          ingredients: [
            { template_id: "tpl-pork", qty: "1.7" },
            { template_id: "tpl-salt", qty: "0.0374" },
          ],
        }}
      />,
    );

    fireEvent.click(await screen.findByTestId("maker-pricing-preview-button"));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      template_id: "t-1",
      produced_qty: "1.35",
      target_margin_pct: "30",
      recipe_id: "recipe-1",
      output_location_id: "loc-1",
      from_ingredients: {
        method: "WEIGHT",
        ingredients: [
          { template_id: "tpl-pork", qty: "1.7" },
          { template_id: "tpl-salt", qty: "0.0374" },
        ],
      },
    });
    expect((await screen.findAllByText(/40[.,]22/)).length).toBeGreaterThan(0);
    // What the sheet prices is the batch on the form, so no fallback word is due.
    expect(
      screen.queryByTestId("maker-pricing-recipe-fallback"),
    ).not.toBeInTheDocument();
  });

  it("says plainly when the quantities on the form cannot price the batch", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({
          template_id: "t-1",
          produced_qty: "1.35",
          total_cost: "39.51",
          ingredients_cost: "39.51",
          fixed_cost: "0.00",
          labour_cost: "0.00",
          unit_cost: "29.26",
          target_margin_pct: "30",
          unit_sale_price: "41.80",
          ingredient_count: 4,
          unrated_ingredient_count: 0,
          recipe_state: "has_lines",
          recipe_id: "recipe-1",
        });
      }),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="1.35"
        recipeId="recipe-1"
        pricesRecipe
      />,
    );

    expect(
      await screen.findByTestId("maker-pricing-recipe-fallback"),
    ).toHaveTextContent(
      "The batch cannot be estimated from the ingredients entered, so this price is for the recipe, not this batch.",
    );

    fireEvent.click(await screen.findByTestId("maker-pricing-preview-button"));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("from_ingredients");
  });

  it("says what one unit of the product costs and sells for, and keeps no result for another quantity", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({
          template_id: "t-1",
          produced_qty: "1",
          total_cost: "7.95",
          ingredients_cost: "7.95",
          fixed_cost: "0.00",
          labour_cost: "0.00",
          unit_cost: "7.9500",
          target_margin_pct: "30",
          unit_sale_price: "11.36",
          ingredient_count: 3,
          unrated_ingredient_count: 0,
          recipe_state: "has_lines",
          recipe_id: "recipe-1",
        });
      }),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="1"
        unit="kg"
      />,
    );

    fireEvent.click(await screen.findByTestId("maker-pricing-preview-button"));
    expect(await screen.findByText(/7[.,]95 per kg$/)).toBeInTheDocument();
    expect(screen.getByText(/11[.,]36 per kg$/)).toBeInTheDocument();

    // Above the old total a new quantity would read as its cost.
    fireEvent.change(screen.getByLabelText("Produced quantity"), {
      target: { value: "12000" },
    });
    await waitFor(() =>
      expect(screen.queryByText("Suggested sale price")).toBeNull(),
    );

    fireEvent.click(screen.getByTestId("maker-pricing-preview-button"));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1].produced_qty).toBe("12000");
  });

  it("applies the stored margin once, so typing 30 is not undone", async () => {
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", () =>
        HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "25",
          is_default: true,
        }),
      ),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
      />,
    );

    const margin = await screen.findByRole("spinbutton", {
      name: "Target margin (%)",
    });
    await waitFor(() => expect(margin).toHaveValue(25));

    // 30 is the field's starting value, not a request to restore the stored
    // one: the reader is allowed to choose it.
    fireEvent.change(margin, { target: { value: "30" } });
    await waitFor(() => expect(margin).toHaveValue(30));

    fireEvent.change(margin, { target: { value: "30.5" } });
    expect(margin).toHaveValue(30.5);
  });

  it("keeps a margin chosen before the stored one has arrived", async () => {
    const storedAnswer = gate();
    const saved: string[] = [];
    server.use(
      http.get("/api/v1/maker/pricing/margin/t-1", async () => {
        await storedAnswer.promise;
        return HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: "30",
          is_default: true,
        });
      }),
      http.post("/api/v1/maker/pricing/compute", () =>
        HttpResponse.json({
          template_id: "t-1",
          produced_qty: "10",
          total_cost: "20.00",
          unit_cost: "2.00",
          target_margin_pct: "22",
          unit_sale_price: "2.56",
          ingredient_count: 2,
          unrated_ingredient_count: 0,
          recipe_state: "has_lines",
          recipe_id: "recipe-1",
        }),
      ),
      http.put("/api/v1/maker/pricing/margin/t-1", async ({ request }) => {
        const body = (await request.json()) as { target_margin_pct: string };
        saved.push(body.target_margin_pct);
        return HttpResponse.json({
          template_id: "t-1",
          target_margin_pct: body.target_margin_pct,
          is_default: true,
        });
      }),
    );

    renderWithQuery(
      <PricingCalculator
        open
        onClose={vi.fn()}
        templateId="t-1"
        producedQty="10"
      />,
    );

    // The reader chooses while the default is still loading. The answer that
    // arrives afterwards is a starting point, not an override, so the number
    // on screen — and the one Save as default stores — stays theirs.
    const margin = await screen.findByRole("spinbutton", {
      name: "Target margin (%)",
    });
    fireEvent.change(margin, { target: { value: "22" } });
    expect(margin).toHaveValue(22);

    storedAnswer.open();
    await settle();
    expect(margin).toHaveValue(22);

    fireEvent.click(screen.getByTestId("maker-pricing-preview-button"));
    const save = screen.getByTestId("maker-pricing-save-default");
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(saved).toEqual(["22"]));
  });

  it("drops the previous product's result when the product changes", async () => {
    signInWith(["maker:read", "maker:write", "maker:manage"]);
    server.use(
      http.get("/api/v1/maker/pricing/margin/:id", ({ params }) =>
        HttpResponse.json({
          template_id: params.id,
          target_margin_pct: "30",
          is_default: true,
        }),
      ),
      http.post("/api/v1/maker/pricing/compute", () =>
        HttpResponse.json({
          template_id: "t-1",
          produced_qty: "10",
          total_cost: "0.00",
          unit_cost: "0.00",
          target_margin_pct: "30",
          unit_sale_price: "0.00",
          ingredient_count: 0,
          unrated_ingredient_count: 0,
          recipe_state: "no_recipe",
          recipe_id: null,
        }),
      ),
    );
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    const sheet = (templateId: string) => (
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>
          <PricingCalculator
            open
            onClose={vi.fn()}
            templateId={templateId}
            producedQty="10"
          />
        </QueryClientProvider>
      </MemoryRouter>
    );
    const { rerender } = render(sheet("t-1"));

    fireEvent.click(await screen.findByTestId("maker-pricing-preview-button"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no recipe/i);

    rerender(sheet("t-2"));

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
