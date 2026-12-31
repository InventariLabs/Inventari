/**
 * A page read again between the shelf and the stove. The server has dropped the
 * substitute choices with the closed run, so what the cook reads and what the
 * dinner is recorded as come from what this device kept.
 */
import { useState } from "react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import { RecipeCookingFlow } from "./RecipeCookingFlow";
import { readPickedRun } from "../pickedRun";
import type { RecipeIngredient } from "../types/core";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const parmesan = {
  id: "parmesan",
  name: "Parmesan",
  quantity: "100",
  uom_symbol: "g",
} as RecipeIngredient;

const pickingLine = {
  ingredient_id: "parmesan",
  name: "Parmesan",
  substitute_name: "Gouda",
  quantity_to_pick: 100,
  quantity_picked: 0,
  uom_symbol: "g",
  recommended_item_id: "item-1",
  location: "Fridge",
  fefo_days_left: null,
  fefo_expiry_date: null,
  status: "pending",
  is_linked: true,
};

/** A server that keeps the choice until the run is closed, or a cook recorded. */
function serve() {
  const state = { chosen: true, recorded: [] as unknown[], refuse: "" };
  server.use(
    http.get("*/recipes/r1/availability", () =>
      HttpResponse.json({
        ingredients: [
          {
            ingredient_id: "parmesan",
            name: "Parmesan",
            substitute: state.chosen
              ? { template_id: "t1", name: "Gouda" }
              : null,
          },
        ],
      }),
    ),
    http.post("*/recipes/r1/picking/start", () =>
      HttpResponse.json({
        picking_session_id: "sess-1",
        recipe_name: "Penne",
        servings: 2,
        items_to_pick: [pickingLine],
      }),
    ),
    http.post("*/recipes/r1/picking/sess-1/scan", () =>
      HttpResponse.json({
        status: "picked",
        ingredient_id: "parmesan",
        ingredient_name: "Parmesan",
        quantity_consumed: "100",
        uom_symbol: "g",
        session_complete: true,
      }),
    ),
    http.post("*/recipes/r1/picking/sess-1/complete", () => {
      state.chosen = false;
      return HttpResponse.json({ status: "completed", session_id: "sess-1" });
    }),
    http.post("*/recipes/r1/history", async ({ request }) => {
      const body = (await request.json()) as { session_id?: string };
      state.recorded.push(body);
      if (state.refuse && body.session_id === state.refuse) {
        return HttpResponse.json({ detail: "gone" }, { status: 404 });
      }
      return HttpResponse.json({ session_id: body.session_id ?? "new-1" });
    }),
  );
  return state;
}

function Page() {
  const [open, setOpen] = useState<"picking" | "cooking" | null>(null);
  return (
    <>
      <button onClick={() => setOpen("picking")}>pick</button>
      <button onClick={() => setOpen("cooking")}>cook</button>
      <RecipeCookingFlow
        recipeId="r1"
        recipeName="Penne"
        instructions="Boil and grate."
        ingredients={[parmesan]}
        activeServings={2}
        baseServings={2}
        picking={open === "picking"}
        cooking={open === "cooking"}
        onPickingClose={() => setOpen(null)}
        onCookingClose={() => setOpen(null)}
      />
    </>
  );
}

const openPage = () =>
  render(
    <QueryWrapper>
      <Page />
    </QueryWrapper>,
  );

const press = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole("button", { name }));

/** Takes the only line, which ends the run, and leaves its summary open. */
async function pickEverything() {
  await press("pick");
  await press("Take from stock");
  await press(/^Gouda/);
  await screen.findByRole("dialog", { name: "Taken from stock" });
}

async function openIngredients() {
  await press("cook");
  await press(/Ingredients/);
}

async function finishCooking() {
  await press(/^Done/);
  await press(/^Skip/);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

beforeEach(() => localStorage.clear());

describe("RecipeCookingFlow — the page read again after picking", () => {
  it("lists the product taken and records that run, asking for no stock", async () => {
    const state = serve();
    const page = openPage();
    // Read again while the summary still stands: the run is already closed.
    await pickEverything();
    page.unmount();

    const again = openPage();
    await openIngredients();
    expect(await screen.findByText("Gouda")).toHaveTextContent(
      "instead of: Parmesan",
    );
    await press(/^Done/);
    expect(screen.queryByTestId("deduct-section")).toBeNull();
    await press(/^Skip/);

    await waitFor(() =>
      expect(state.recorded).toEqual([{ servings: 2, session_id: "sess-1" }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    again.unmount();

    // That dinner is eaten: the next one follows the recipe.
    openPage();
    await openIngredients();
    expect(await screen.findByText("Parmesan")).toBeInTheDocument();
    expect(screen.queryByText("Gouda")).toBeNull();
  });

  it("keeps the run when the cook was closed without recording anything", async () => {
    serve();
    const page = openPage();
    await pickEverything();
    page.unmount();
    const again = openPage();
    await openIngredients();
    await press("Close");
    again.unmount();

    openPage();
    await openIngredients();
    expect(await screen.findByText("Gouda")).toBeInTheDocument();
  });

  it("gives the dinner its own entry when the run is no longer open to it", async () => {
    const state = serve();
    const page = openPage();
    await pickEverything();
    page.unmount();
    state.refuse = "sess-1";

    openPage();
    await press("cook");
    await finishCooking();

    expect(state.recorded).toEqual([
      { servings: 2, session_id: "sess-1" },
      { servings: 2 },
    ]);
    expect(readPickedRun("r1")).toBeUndefined();
  });
});
