import { http, HttpResponse } from "msw";
import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import PickingView from "./PickingView";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import { toast } from "sonner";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const line = (id: string, name: string, substitute_name?: string) => ({
  ingredient_id: id,
  name,
  substitute_name,
  quantity_to_pick: 200,
  quantity_picked: 0,
  uom_symbol: "g",
  recommended_item_id: `item-${id}`,
  location: "Pantry",
  fefo_days_left: null,
  fefo_expiry_date: null,
  status: "pending",
  is_linked: true,
});

/** An open sheet of two lines; answers every scan as a pick of what it asked. */
function serveSheet(flourSubstitute?: string) {
  const scans: Record<string, unknown>[] = [];
  server.use(
    http.post("*/recipes/r1/picking/start", () =>
      HttpResponse.json({
        picking_session_id: "sess-1",
        recipe_name: "Bread",
        servings: 1,
        items_to_pick: [
          line("flour", "Flour", flourSubstitute),
          line("sugar", "Sugar"),
        ],
      }),
    ),
    http.post("*/recipes/r1/picking/sess-1/scan", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      scans.push(body);
      return HttpResponse.json({
        status: "picked",
        ingredient_id: "flour",
        ingredient_name: "Flour",
        quantity_consumed: body.quantity ?? "200",
        uom_symbol: "g",
        ingredient_remaining_quantity: null,
        session_complete: false,
        opened_suggestion: null,
      });
    }),
  );
  return scans;
}

describe("picking — the amount the cook really used", () => {
  it("opens on the recipe's amount and takes what is typed over it", async () => {
    const scans = serveSheet();
    const user = userEvent.setup();
    render(
      <QueryWrapper>
        <PickingView recipeId="r1" recipeName="Bread" onClose={vi.fn()} />
      </QueryWrapper>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Take from stock" }),
    );

    const amountButtons = () =>
      screen.queryAllByRole("button", { name: "Take another amount" });
    await screen.findByText("Flour");
    await user.click(amountButtons()[0]);
    const field = screen.getByRole("spinbutton", {
      name: /amount you used/i,
    });
    expect(field).toHaveValue(200);
    await user.clear(field);
    await user.type(field, "150");
    await user.click(screen.getByRole("button", { name: "Take this amount" }));

    await waitFor(() => expect(scans).toHaveLength(1));
    expect(scans[0]).toEqual({
      item_id: "item-flour",
      from_checklist: true,
      quantity: "150",
    });
    // The line is done at 150 g: nothing is left of it to pick.
    expect(await screen.findByText(/^150\s*g/)).toBeInTheDocument();
    // Only the sugar still offers another amount.
    expect(amountButtons()).toHaveLength(1);
  });
  const openAmount = async (
    user: ReturnType<typeof userEvent.setup>,
    amount: string,
  ) => {
    render(
      <QueryWrapper>
        <PickingView recipeId="r1" recipeName="Bread" onClose={vi.fn()} />
      </QueryWrapper>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Take from stock" }),
    );
    await screen.findByText("Flour");
    await user.click(
      screen.getAllByRole("button", { name: "Take another amount" })[0],
    );
    const field = screen.getByRole("spinbutton", { name: /amount you used/i });
    await user.clear(field);
    await user.type(field, amount);
  };
  const takeButton = () =>
    screen.findByRole("button", { name: "Take this amount" });
  /** The session as the server has it, with this much flour taken. */
  const serveSession = (taken: number) =>
    server.use(
      http.get("*/recipes/r1/picking/sess-1", () =>
        HttpResponse.json({
          picking_session_id: "sess-1",
          recipe_name: "Bread",
          servings: 1,
          items_to_pick: [
            {
              ...line("flour", "Flour"),
              ...(taken > 0 && {
                status: "picked",
                quantity_to_pick: taken,
                quantity_picked: taken,
              }),
            },
            line("sugar", "Sugar"),
          ],
        }),
      ),
    );
  const failNextScan = () =>
    server.use(
      http.post(
        "*/recipes/r1/picking/sess-1/scan",
        () => HttpResponse.json({ detail: "boom" }, { status: 500 }),
        { once: true },
      ),
    );

  it("keeps the typed amount when the take fails, and takes exactly it on the next press", async () => {
    const scans = serveSheet();
    serveSession(0);
    failNextScan();
    const user = userEvent.setup();
    await openAmount(user, "150");
    await user.click(await takeButton());

    const sheet = within(await screen.findByRole("dialog", { name: "Flour" }));
    expect(await sheet.findByRole("alert")).toBeInTheDocument();
    expect(sheet.getByRole("spinbutton")).toHaveValue(150);

    await user.click(await takeButton());
    await waitFor(() => expect(scans).toHaveLength(1));
    expect(scans[0]).toMatchObject({ quantity: "150" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Flour" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("offers no second take of an amount that left the shelf although its answer was lost", async () => {
    serveSheet();
    serveSession(150);
    failNextScan();
    const user = userEvent.setup();
    await openAmount(user, "150");
    await user.click(await takeButton());

    expect(await screen.findByText(/^150\s*g/)).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Flour" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the typed amount when it fails after the cook chose the record", async () => {
    const scans = serveSheet();
    serveSession(0);
    failNextScan();
    server.use(
      http.post(
        "*/recipes/r1/picking/sess-1/scan",
        () =>
          HttpResponse.json({
            status: "fefo_mismatch",
            ingredient_id: "flour",
            ingredient_name: "Flour",
            fefo_scanned_item_id: "item-flour",
            fefo_recommended_item_id: "item-older",
            fefo_recommended_expiry_date: null,
            session_complete: false,
          }),
        { once: true },
      ),
    );
    const user = userEvent.setup();
    await openAmount(user, "150");
    await user.click(await takeButton());
    await user.click(await screen.findByRole("button", { name: /scanned/i }));

    const sheet = within(await screen.findByRole("dialog", { name: "Flour" }));
    expect(await sheet.findByRole("alert")).toBeInTheDocument();
    await user.click(await takeButton());
    await waitFor(() => expect(scans).toHaveLength(1));
    expect(scans[0]).toMatchObject({ quantity: "150" });
  });

  it("asks for and announces the substitute, not what it stands in for", async () => {
    serveSheet("Spelt");
    const user = userEvent.setup();
    render(
      <QueryWrapper>
        <PickingView recipeId="r1" recipeName="Bread" onClose={vi.fn()} />
      </QueryWrapper>,
    );
    await user.click(
      await screen.findByRole("button", { name: "Take from stock" }),
    );
    await screen.findByText("Spelt");
    await user.click(
      screen.getAllByRole("button", { name: "Take another amount" })[0],
    );

    const sheet = screen.getByRole("dialog", { name: "Spelt" });
    expect(within(sheet).getByRole("heading")).toHaveTextContent("Spelt");
    await user.click(screen.getByRole("button", { name: "Take this amount" }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringContaining("Spelt"),
      ),
    );
  });
});
