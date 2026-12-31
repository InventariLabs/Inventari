import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import PickingView from "./PickingView";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import { readPickedRun } from "../pickedRun";

/**
 * Finishing a picking: what it took is shown before the sheet closes, and one
 * that took nothing says it does not count as cooked.
 */

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const row = {
  ingredient_id: "ing-1",
  name: "Eggs",
  quantity_to_pick: 200,
  quantity_picked: 0,
  uom_symbol: "g",
  recommended_item_id: "item-1",
  location: "Fridge",
  fefo_days_left: null,
  fefo_expiry_date: null,
  status: "pending",
  is_linked: true,
};

function serve(items: object[], status: "completed" | "cancelled") {
  server.use(
    http.post("/api/v1/recipes/:id/picking/start", () =>
      HttpResponse.json({
        picking_session_id: "sess-1",
        recipe_name: "Scrambled eggs",
        servings: 2,
        items_to_pick: items,
      }),
    ),
    http.post("/api/v1/recipes/:id/picking/:sessionId/complete", () =>
      HttpResponse.json({ status, session_id: "sess-1" }),
    ),
  );
}

async function openAndAskToFinish(onClose: () => void) {
  const user = userEvent.setup();
  render(
    <QueryWrapper>
      <PickingView
        recipeId="r1"
        recipeName="Scrambled eggs"
        onClose={onClose}
      />
    </QueryWrapper>,
  );
  await user.click(screen.getByRole("button", { name: "Take from stock" }));
  await user.click(
    await screen.findByRole("button", { name: "Finish picking" }),
  );
  return { user, question: screen.getByRole("alertdialog") };
}

describe("PickingView — finishing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("lists what was taken and what was not before it closes", async () => {
    serve(
      [
        { ...row, status: "picked", quantity_picked: 200 },
        {
          ...row,
          ingredient_id: "ing-2",
          name: "Butter",
          quantity_to_pick: 30,
          quantity_picked: 10,
          status: "picked",
        },
        { ...row, ingredient_id: "ing-3", name: "Milk" },
        { ...row, ingredient_id: "ing-4", name: "Salt", status: "skipped" },
      ],
      "completed",
    );
    const onClose = vi.fn();
    const { user, question } = await openAndAskToFinish(onClose);
    await user.click(
      within(question).getByRole("button", { name: "Finish picking" }),
    );

    const summary = await screen.findByRole("dialog", {
      name: "Taken from stock",
    });
    const rows = within(summary)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(rows).toEqual(["Eggs200 g", "Butter20 g still needed10 g"]);
    expect(within(summary).getByText(/Not taken:/)).toHaveTextContent(
      "Not taken: Milk",
    );
    expect(onClose).not.toHaveBeenCalled();

    await user.click(within(summary).getByText("Close"));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true, "sess-1"));
  });

  it("names the substitute taken, and keeps the run for its cook", async () => {
    const parmesan = {
      ...row,
      name: "Parmesan",
      substitute_name: "Gouda",
      status: "picked",
      quantity_picked: 60,
    };
    const butter = { name: "Butter", substitute_name: "Margarine" };
    serve(
      [parmesan, { ...row, ...butter, ingredient_id: "ing-2" }],
      "completed",
    );
    const { user, question } = await openAndAskToFinish(vi.fn());
    expect(within(question).getByRole("listitem")).toHaveTextContent(
      /^Gouda —/,
    );
    await user.click(
      within(question).getByRole("button", { name: "Finish picking" }),
    );

    const summary = await screen.findByRole("dialog", {
      name: "Taken from stock",
    });
    expect(within(summary).getByRole("listitem")).toHaveTextContent(
      /^Goudainstead of: Parmesan.*60 g$/,
    );
    expect(within(summary).getByText(/Not taken:/)).toHaveTextContent(
      "Not taken: Margarine",
    );
    expect(readPickedRun("r1")).toEqual({
      sessionId: "sess-1",
      substitutes: { "ing-1": "Gouda", "ing-2": "Margarine" },
    });
  });

  it("says an empty finish is not a cook, and closes as not completed", async () => {
    serve([row], "cancelled");
    const onClose = vi.fn();
    const { user, question } = await openAndAskToFinish(onClose);

    expect(question).toHaveTextContent("does not count as cooked");
    await user.click(
      within(question).getByRole("button", { name: "Finish picking" }),
    );

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false, undefined));
    expect(toast).toHaveBeenCalledWith(
      "Nothing was taken, so this does not count as cooked.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(readPickedRun("r1")).toBeUndefined();
    expect(
      screen.queryByRole("dialog", { name: "Taken from stock" }),
    ).not.toBeInTheDocument();
  });
});
