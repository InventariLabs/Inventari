import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import i18n from "i18next";
import { toast } from "sonner";
import PickingView from "./PickingView";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";

/**
 * The last ingredient is also the end of the pick. Finishing it must say so
 * and hand the session to the cook: without that id the cook offers to take
 * the same ingredients again, and a meal plan asks nothing afterwards.
 */

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const start = {
  picking_session_id: "sess-1",
  recipe_name: "Pasta",
  servings: 2,
  items_to_pick: [
    {
      ingredient_id: "ing-1",
      name: "Spaghetti",
      quantity_to_pick: 200,
      uom_symbol: "g",
      recommended_item_id: "item-1",
      location: "Pantry",
      fefo_days_left: null,
      fefo_expiry_date: null,
      status: "pending" as const,
      is_linked: true,
    },
  ],
};

const lastPick = {
  status: "picked",
  ingredient_id: "ing-1",
  ingredient_name: "Spaghetti",
  quantity_consumed: 200,
  uom_symbol: "g",
  session_complete: true,
  message: "picked",
};

async function pickTheLastIngredient(onClose: () => void) {
  const user = userEvent.setup();
  render(
    <QueryWrapper>
      <PickingView recipeId="r1" recipeName="Pasta" onClose={onClose} />
    </QueryWrapper>,
  );
  await user.click(
    screen.getByRole("button", { name: /take from stock|pobierz ze stanu/i }),
  );
  await user.click(await screen.findByRole("button", { name: /Spaghetti/ }));
}

async function closeTheSummary() {
  await userEvent.click(await screen.findByText("Close"));
}

describe("PickingView — the last pick finishes the sheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json(start),
      ),
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json(lastPick),
      ),
      http.post("/api/v1/recipes/:id/picking/:sessionId/complete", () =>
        HttpResponse.json({ status: "completed", session_id: "sess-1" }),
      ),
    );
  });

  it("says the pick finished and hands its session to the cook", async () => {
    const onClose = vi.fn();
    await pickTheLastIngredient(onClose);
    await closeTheSummary();

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true, "sess-1"));
    expect(toast.success).toHaveBeenCalledWith(
      i18n.t("recipes:picking.session_complete"),
    );
  });

  it("does not call a list with a missing ingredient collected", async () => {
    const onClose = vi.fn();
    server.use(
      http.post("/api/v1/recipes/:id/picking/start", () =>
        HttpResponse.json({
          ...start,
          items_to_pick: [
            ...start.items_to_pick,
            {
              ...start.items_to_pick[0],
              ingredient_id: "ing-2",
              name: "Basil",
              recommended_item_id: null,
              status: "missing",
            },
          ],
        }),
      ),
    );
    await pickTheLastIngredient(onClose);
    await closeTheSummary();

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true, "sess-1"));
    expect(toast.success).toHaveBeenCalledWith(
      "Picking finished: 1 of 2 ingredients taken",
    );
  });

  it("does not speak of a scan when a tapped row fails", async () => {
    server.use(
      http.post("/api/v1/recipes/:id/picking/:sessionId/scan", () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );
    await pickTheLastIngredient(vi.fn());

    expect(
      await screen.findByText("The ingredient could not be taken. Try again."),
    ).toBeInTheDocument();
  });
});
