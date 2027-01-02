import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { LeftoversSheet } from "./LeftoversSheet";
import { QueryWrapper } from "@/test/queryWrapper";
import { server } from "@/test/mocks/server";
import { onePage } from "@/test/mocks/page";
import { serveLocations } from "@/test/serveLocations";
import { useFormGuardStore } from "@/store/formGuardStore";
import { keepsUntil } from "@/utils/shelfLife";
import { formatDate } from "@/utils/formatters";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

/** A recipe whose leftovers are the product given, kept in the unit given. */
function serveDish(uomId: string) {
  const saved: Record<string, unknown>[] = [];
  serveLocations([{ id: "fridge", name: "Fridge" }]);
  server.use(
    http.get("*/recipes/r1", () =>
      HttpResponse.json({
        id: "r1",
        name: "Stew",
        servings: 4,
        ingredients: [],
        dish_template_id: "tpl-stew",
      }),
    ),
    http.get("*/items/product-templates/tpl-stew", () =>
      HttpResponse.json({
        id: "tpl-stew",
        name: "Stew portions",
        uom_id: uomId,
        shelf_life_days: 3,
        frozen_shelf_life_days: 90,
      }),
    ),
    http.get("*/uoms", () =>
      HttpResponse.json(
        onePage([
          { id: "uom-pcs", symbol: "pcs", name: "Piece", rounding: 1 },
          { id: "uom-g", symbol: "g", name: "Gram", rounding: 0.001 },
        ]),
      ),
    ),
    http.post("*/recipes/r1/picking/sess-1/leftovers", async ({ request }) => {
      saved.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(
        {
          item_id: "item-1",
          product_template_id: "tpl-stew",
          product_name: "Stew portions",
          quantity: "2",
          portions_left: "2",
        },
        { status: 201 },
      );
    }),
  );
  return saved;
}

function renderSheet(onClose = vi.fn()) {
  render(
    <QueryWrapper>
      <LeftoversSheet
        recipeId="r1"
        getSessionId={() => Promise.resolve("sess-1")}
        portionsLeft={4}
        onClose={onClose}
      />
    </QueryWrapper>,
  );
  return onClose;
}

async function chooseTheFridge() {
  fireEvent.click(screen.getByRole("combobox", { name: /where/i }));
  fireEvent.click(await screen.findByText("Fridge"));
}

describe("putting leftovers away", () => {
  it("proposes the recipe's product and sends the portions to the place", async () => {
    const saved = serveDish("uom-pcs");
    const user = userEvent.setup();
    const onClose = renderSheet();

    expect(
      await screen.findByDisplayValue("Stew portions"),
    ).toBeInTheDocument();
    const portions = screen.getByRole("spinbutton", {
      name: "Portions left over",
    });
    await user.clear(portions);
    await user.type(portions, "2");
    await chooseTheFridge();
    // The date the product's three days give, shown before saving.
    expect(
      await screen.findByText(formatDate(keepsUntil(3))),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Put away" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saved).toEqual([
      {
        portions: "2",
        location_id: "fridge",
        product_template_id: "tpl-stew",
        new_product_name: null,
        quantity: null,
        expiry_date: null,
      },
    ]);
  });

  it("says the leftovers were not put into stock when the save fails", async () => {
    serveDish("uom-pcs");
    server.use(
      http.post(
        "*/recipes/r1/picking/sess-1/leftovers",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const user = userEvent.setup();
    const onClose = renderSheet();
    await screen.findByDisplayValue("Stew portions");
    await chooseTheFridge();
    await user.click(screen.getByRole("button", { name: "Put away" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The leftovers were not put into stock. Try again.",
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks how much it is for a product kept by weight", async () => {
    const saved = serveDish("uom-g");
    const user = userEvent.setup();
    renderSheet();
    const amount = await screen.findByRole("spinbutton", {
      name: /how much it is/i,
    });
    await chooseTheFridge();
    const put = screen.getByRole("button", { name: "Put away" });
    expect(put).toBeDisabled();

    await user.type(amount, "600");
    await user.click(put);

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ portions: "1", quantity: "600" });
  });

  it("refuses more portions than are left", async () => {
    serveDish("uom-pcs");
    const user = userEvent.setup();
    renderSheet();
    await screen.findByDisplayValue("Stew portions");
    await chooseTheFridge();

    const portions = screen.getByRole("spinbutton", {
      name: "Portions left over",
    });
    await user.clear(portions);
    await user.type(portions, "5");

    expect(
      screen.getByText("Only 4 portions are left to put away"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Put away" })).toBeDisabled();
  });
});

describe("naming the dish", () => {
  it("offers the typed name as new beside products whose names hold it", async () => {
    const saved = serveDish("uom-pcs");
    server.use(
      http.get("*/items/product-templates", () =>
        HttpResponse.json([
          { id: "tpl-stew", name: "Stew portions", uom_id: "uom-pcs" },
        ]),
      ),
    );
    const user = userEvent.setup();
    renderSheet();
    await screen.findByDisplayValue("Stew portions");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.type(screen.getByTestId("leftovers-product-input"), "Stew");

    await user.click(
      await screen.findByRole("button", { name: /Stew.*new product/i }),
    );
    await chooseTheFridge();
    await user.click(screen.getByRole("button", { name: "Put away" }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({
      product_template_id: null,
      new_product_name: "Stew",
    });
  });
});

describe("the leftovers sheet guards the way out", () => {
  beforeEach(() => useFormGuardStore.getState().setDirtyForm(null));
  afterEach(() => useFormGuardStore.getState().setDirtyForm(null));

  it("asks nothing while the sheet still holds its proposal", async () => {
    serveDish("uom-pcs");
    renderSheet();
    await screen.findByDisplayValue("Stew portions");

    expect(useFormGuardStore.getState().dirtyForm).toBeNull();
  });

  it("tells the navigation gate once the cook types", async () => {
    serveDish("uom-pcs");
    const user = userEvent.setup();
    renderSheet();
    await screen.findByDisplayValue("Stew portions");
    const portions = screen.getByRole("spinbutton", {
      name: "Portions left over",
    });

    await user.clear(portions);
    await user.type(portions, "2");

    expect(useFormGuardStore.getState().dirtyForm).toBe(
      "Putting leftovers away",
    );
  });
});
