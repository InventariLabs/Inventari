import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { signInWith, signOut } from "@/test/auth";
import { RecipeShortageNotice } from "./RecipeShortageNotice";
import type { AvailabilityResponse } from "@/modules/maker/types/maker";

const orderShortages = vi.hoisted(() => vi.fn());
const addStock = vi.hoisted(() => vi.fn());

vi.mock("@/modules/maker/hooks/useRecipes", () => ({
  useOrderRecipeShortages: () => ({
    mutateAsync: orderShortages,
    isPending: false,
  }),
  useAddIngredientStock: () => ({ mutateAsync: addStock, isPending: false }),
}));

const useStorages = vi.hoisted(() => vi.fn());
vi.mock("@/modules/shared/hooks/useStorages", () => ({ useStorages }));

vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

const availability: AvailabilityResponse = {
  has_shortage: true,
  has_unknown: false,
  max_batches: "0",
  ingredients: [
    {
      child_template_id: "tpl-lye",
      child_template_name: "Lye",
      needed: "1.5",
      available: "0",
      shortage: "1.5",
      uom_symbol: "kg",
      convertible: true,
      to_buy: "1.5",
      to_buy_uom_symbol: "kg",
    },
  ],
};

const allspice: AvailabilityResponse = {
  ...availability,
  ingredients: [
    {
      child_template_id: "tpl-allspice",
      child_template_name: "Allspice",
      needed: "25.000",
      available: "0",
      shortage: "25.000",
      uom_symbol: "g",
      convertible: true,
      to_buy: "25.000",
      to_buy_uom_symbol: "g",
    },
  ],
};

function renderNotice(
  props?: Partial<React.ComponentProps<typeof RecipeShortageNotice>>,
) {
  render(
    <MemoryRouter>
      <RecipeShortageNotice
        recipeId="rec-1"
        availability={availability}
        canAddStock
        canOrder
        used
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("RecipeShortageNotice", () => {
  beforeEach(() => {
    orderShortages.mockReset();
    addStock.mockReset();
    useStorages.mockReset();
    useStorages.mockReturnValue({
      data: [{ id: "loc-1", name: "Pantry" }],
      isLoading: false,
    });
    toastSuccess.mockReset();
    toastError.mockReset();
    signInWith([
      "maker:read",
      "maker:write",
      "maker:manage",
      "items:write",
      "purchase_orders:write",
    ]);
  });

  afterEach(() => {
    signOut();
  });

  it("says at the top of the formula what the records do not hold", () => {
    renderNotice();
    const notice = screen.getByTestId("maker-recipe-shortage-notice");
    expect(notice.textContent).toContain("Lye");
    expect(notice.textContent).toContain("1.5 kg");
  });

  it("is one quiet line with a way to add stock before the first batch", () => {
    renderNotice({ used: false });

    expect(
      screen.queryByTestId("maker-recipe-shortage-notice"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("maker-recipe-have")).toHaveTextContent(
      "You have 0 of 1 ingredient",
    );
    expect(screen.getByTestId("maker-recipe-have")).toHaveTextContent(
      "Missing: Lye",
    );
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Add what you have");
  });

  it("names held stock, before the first batch too", () => {
    renderNotice({
      used: false,
      availability: {
        ...availability,
        ingredients: [{ ...availability.ingredients[0], held: "2" }],
      },
    });
    expect(
      screen.getByTestId("maker-recipe-shortage-notice"),
    ).toHaveTextContent("missing 1.5 kg · on hold: 2 kg");
  });

  it("shows what is already in stock and asks how much to add", () => {
    renderNotice({
      availability: {
        ...availability,
        ingredients: [
          {
            ...availability.ingredients[0],
            available: "0.4",
            recorded: "0.4",
            shortage: "1.1",
          },
        ],
      },
    });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const sheet = screen.getByRole("dialog");
    expect(
      within(sheet).getByTestId("maker-add-stock-recorded"),
    ).toHaveTextContent(/^in stock: 400 g$/);
    expect(sheet).toHaveTextContent("only what is not in stock yet");
    expect(within(sheet).getByLabelText("To add")).toHaveValue(null);
  });

  it("counts reserved and held goods as in stock, and names them", () => {
    renderNotice({
      availability: {
        ...availability,
        ingredients: [
          {
            ...availability.ingredients[0],
            available: "1.1",
            recorded: "1.3",
            shortage: "0.4",
          },
        ],
      },
    });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    expect(screen.getByTestId("maker-add-stock-recorded")).toHaveTextContent(
      /^in stock: 1\.3 kg · of which not usable: 200 g$/,
    );
  });

  it("names a small missing amount in grams, as the line writes it", () => {
    renderNotice({
      availability: {
        ...allspice,
        ingredients: [
          {
            ...allspice.ingredients[0],
            shortage: "18.000",
            to_buy: "0.018",
            to_buy_uom_symbol: "kg",
          },
        ],
      },
    });
    expect(
      screen.getByTestId("maker-recipe-shortage-notice").textContent,
    ).toContain("missing 18 g");
  });

  it("names a 20 g shortage in grams, not as one piece of stock", () => {
    renderNotice({
      availability: {
        ...allspice,
        ingredients: [
          {
            ...allspice.ingredients[0],
            child_template_name: "Vanilla sugar",
            shortage: "20.000",
            uom_symbol: "g",
            to_buy: "1",
            to_buy_uom_symbol: "pcs",
          },
        ],
      },
    });
    expect(
      screen.getByTestId("maker-recipe-shortage-notice").textContent,
    ).toContain("missing 20 g");
    expect(
      screen.getByTestId("maker-recipe-shortage-notice").textContent,
    ).not.toContain("1 pcs.");
  });

  it("lets a long shortage line wrap instead of cutting the missing amount", () => {
    // A phone cut the row with an ellipsis, so German read "es fehlen 1 …"
    // and the amount — the point of the line — was gone.
    renderNotice();

    const line = screen.getByText("Lye").closest("li") as HTMLElement;
    expect(line.className).toContain("break-words");
    expect(line.className).not.toContain("truncate");
  });

  it("offers no way out that this account or this organization cannot use", () => {
    renderNotice({ canAddStock: false, canOrder: false });
    expect(
      screen.queryByTestId("maker-recipe-add-stock"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("maker-recipe-order-shortage"),
    ).not.toBeInTheDocument();
  });

  it("orders the missing ingredients without leaving production", async () => {
    orderShortages.mockResolvedValue({
      purchase_order_id: "po-1",
      number: "PO/2026/0001",
      added_count: 1,
    });
    renderNotice();
    fireEvent.click(screen.getByTestId("maker-recipe-order-shortage"));

    await waitFor(() => expect(orderShortages).toHaveBeenCalledWith("rec-1"));
    expect(toastSuccess).toHaveBeenCalledWith(
      expect.stringContaining("PO/2026/0001"),
    );
  });

  it("adds the stock the user has, quantity and what it cost, as one record per ingredient", async () => {
    addStock.mockResolvedValue(undefined);
    renderNotice();
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "1.5" },
    });
    fireEvent.change(screen.getByTestId("maker-add-stock-paid"), {
      target: { value: "12.00" },
    });
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith({
        name: "Lye",
        template_id: "tpl-lye",
        location_id: "loc-1",
        quantity: "1.5",
        purchase_price: "8",
      }),
    );
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("names the ingredient and the field a refused quantity belongs to", async () => {
    addStock.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 422,
        data: {
          detail: [{ loc: ["body", "quantity"], msg: "Too large a number" }],
        },
      },
    });
    renderNotice();
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));
    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "9999999999" },
    });
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Lye — To add: Too large a number",
      ),
    );
  });

  it("refuses a negative amount paid instead of saving the stock", async () => {
    addStock.mockResolvedValue(undefined);
    renderNotice();
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "1" },
    });
    fireEvent.change(screen.getByTestId("maker-add-stock-paid"), {
      target: { value: "-5" },
    });

    expect(
      screen.getByText("The amount paid cannot be negative."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("maker-add-stock-save")).toBeDisabled();
    expect(addStock).not.toHaveBeenCalled();

    // Correcting the price clears the message and lets the row through.
    fireEvent.change(screen.getByTestId("maker-add-stock-paid"), {
      target: { value: "5" },
    });
    expect(
      screen.queryByText("The amount paid cannot be negative."),
    ).toBeNull();
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: "1", purchase_price: "5" }),
      ),
    );
  });

  it("asks what was bought and what was paid, and reads the gram price per kilogram", async () => {
    addStock.mockResolvedValue(undefined);
    renderNotice({ availability: allspice });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const row = screen.getByTestId("maker-add-stock-row");
    // The shortfall, named as one and without padding zeros; nothing is
    // typed for the person, since only they know what they bought.
    expect(row.textContent).toContain("missing 25 g");
    expect(row.textContent).not.toContain("25.000");
    expect(screen.getByTestId("maker-add-stock-quantity")).toHaveValue(null);

    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "20" },
    });
    fireEvent.change(screen.getByTestId("maker-add-stock-paid"), {
      target: { value: "2.50" },
    });
    // A bag priced per gram is read back per kilogram, the unit a receipt
    // and the stock screens quote: 2.50 for 20 g is 125 a kilogram.
    expect(screen.getByTestId("maker-add-stock-rate").textContent).toMatch(
      /125\.00.*kg/,
    );
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith({
        name: "Allspice",
        template_id: "tpl-allspice",
        location_id: "loc-1",
        quantity: "20",
        purchase_price: "0.125",
      }),
    );
  });

  it("reads a receipt's sum back as the price per kilogram, not a rounded gram", () => {
    renderNotice({
      availability: {
        ...allspice,
        ingredients: [
          {
            ...allspice.ingredients[0],
            child_template_name: "Boczek wieprzowy surowy bez skóry",
            to_buy: "1000",
            to_buy_uom_symbol: "g",
          },
        ],
      },
    });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "1000" },
    });
    fireEvent.change(screen.getByTestId("maker-add-stock-paid"), {
      target: { value: "6.99" },
    });

    const rate = screen.getByTestId("maker-add-stock-rate");
    expect(rate.textContent).toMatch(/6\.99.*kg/);
    expect(rate.textContent).not.toMatch(/0\.007/);
  });

  it("keeps a long ingredient name whole on a phone instead of cutting it", () => {
    const longName = "Boczek wieprzowy surowy bez skóry";
    renderNotice({
      availability: {
        ...allspice,
        ingredients: [
          { ...allspice.ingredients[0], child_template_name: longName },
        ],
      },
    });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const name = within(screen.getByTestId("maker-add-stock-row")).getByText(
      longName,
    );
    expect(name.className).toContain("[overflow-wrap:anywhere]");
    expect(name.className).not.toContain("truncate");
  });

  it("asks where the stock goes instead of taking the first of several places", async () => {
    useStorages.mockReturnValue({
      data: [
        { id: "freezer", name: "Freezer" },
        { id: "pantry", name: "Pantry" },
      ],
      isLoading: false,
    });
    addStock.mockResolvedValue(undefined);
    renderNotice({ availability: allspice });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const place = screen.getByTestId("maker-add-stock-location");
    expect(place).toHaveValue("");
    expect(
      screen.getByRole("option", { name: "Choose a location" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("maker-add-stock-save")).toBeDisabled();

    fireEvent.change(place, { target: { value: "pantry" } });
    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith(
        expect.objectContaining({ location_id: "pantry" }),
      ),
    );
  });

  it("takes a small amount in grams and records it in the kilograms the shelf counts", async () => {
    addStock.mockResolvedValue(undefined);
    renderNotice({
      availability: {
        ...allspice,
        ingredients: [
          {
            ...allspice.ingredients[0],
            shortage: "18.000",
            to_buy: "0.018",
            to_buy_uom_symbol: "kg",
          },
        ],
      },
    });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const row = screen.getByTestId("maker-add-stock-row");
    expect(row).toHaveTextContent("missing 18 g");
    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "1000" },
    });
    fireEvent.change(screen.getByTestId("maker-add-stock-paid"), {
      target: { value: "4.00" },
    });
    // The price is said for the unit the shelf counts in.
    expect(screen.getByTestId("maker-add-stock-rate").textContent).toMatch(
      /4\.00.*kg/,
    );
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: "1", purchase_price: "4" }),
      ),
    );
  });

  it("asks in kilograms for what the recipe writes in kilograms, however little is missing", async () => {
    addStock.mockResolvedValue(undefined);
    renderNotice({
      availability: {
        ...availability,
        ingredients: [
          {
            ...availability.ingredients[0],
            shortage: "0.565",
            to_buy: "0.565",
          },
        ],
      },
    });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    // 2.4 typed for a 2.4 kg purchase is 2.4 kg, never 2.4 g.
    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "2.4" },
    });
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: "2.4" }),
      ),
    );
  });

  it("records a quantity without a price when nothing was said about the cost", async () => {
    addStock.mockResolvedValue(undefined);
    renderNotice({ availability: allspice });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    fireEvent.change(screen.getByTestId("maker-add-stock-quantity"), {
      target: { value: "5" },
    });
    expect(screen.queryByTestId("maker-add-stock-rate")).toBeNull();
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() =>
      expect(addStock).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: "5", purchase_price: null }),
      ),
    );
  });

  it("says in one plain sentence what the price is for", () => {
    renderNotice({ availability: allspice });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const sheet = screen.getByRole("dialog");
    expect(sheet.textContent).not.toMatch(/cost layer/i);
    expect(sheet.textContent).not.toMatch(/per unit/i);
  });
});

describe("RecipeShortageNotice — a retry and a second order", () => {
  beforeEach(() => {
    orderShortages.mockReset();
    addStock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    signInWith([
      "maker:read",
      "maker:write",
      "maker:manage",
      "items:write",
      "purchase_orders:write",
    ]);
  });

  afterEach(() => {
    signOut();
  });

  it("offers no place goods are held back in for the stock it adds", () => {
    renderNotice({ availability });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    expect(useStorages).toHaveBeenCalledWith(undefined, {
      excludeModuleContexts: true,
      excludeHeldBack: true,
    });
  });

  it("offers no place at a partner for the stock it adds", async () => {
    // Production does not draw from a café's place: stock entered there
    // would leave the shortage standing.
    useStorages.mockReturnValue({
      data: [
        { id: "cafe", name: "Café Lipowa", at_partner_name: "Lipowa" },
        { id: "pantry", name: "Pantry", at_partner_name: null },
      ],
      isLoading: false,
    });
    addStock.mockResolvedValue(undefined);
    renderNotice({ availability });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));

    const place = screen.getByTestId("maker-add-stock-location");
    expect(place).toHaveValue("pantry");
    expect(screen.queryByRole("option", { name: "Café Lipowa" })).toBeNull();
  });

  it("keeps only the rows that did not save when a later one fails", async () => {
    // Every row was kept after a failure, so the retry entered the stock that
    // had already been saved a second time. The saved rows leave the sheet.
    addStock
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);
    const twoIngredients: AvailabilityResponse = {
      ...availability,
      ingredients: [
        availability.ingredients[0],
        {
          ...availability.ingredients[0],
          child_template_id: "tpl-oil",
          child_template_name: "Oil",
        },
      ],
    };
    renderNotice({ availability: twoIngredients });
    fireEvent.click(screen.getByTestId("maker-recipe-add-stock"));
    for (const field of screen.getAllByTestId("maker-add-stock-quantity"))
      fireEvent.change(field, { target: { value: "1" } });
    fireEvent.click(screen.getByTestId("maker-add-stock-save"));

    await waitFor(() => expect(addStock).toHaveBeenCalledTimes(2));
    expect(toastError).toHaveBeenCalledWith(
      "Saved 1 of 2. The rest is still in the sheet.",
      { description: "Oil — Failed to save the stock." },
    );
    // The failed ingredient is the only one left, so a retry cannot enter
    // the saved one again.
    const rows = screen.getAllByTestId("maker-add-stock-row");
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain("Oil");
    expect(rows[0].textContent).not.toContain("Lye");

    fireEvent.click(screen.getByTestId("maker-add-stock-save"));
    await waitFor(() => expect(addStock).toHaveBeenCalledTimes(3));
    expect(addStock.mock.calls[2][0].template_id).toBe("tpl-oil");
  });

  it("says the shortage is already on an open order instead of ordering it again", async () => {
    orderShortages.mockResolvedValue({
      purchase_order_id: null,
      number: null,
      added_count: 0,
      already_ordered_count: 1,
    });
    renderNotice();
    fireEvent.click(screen.getByTestId("maker-recipe-order-shortage"));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(
        expect.stringMatching(/already on an open purchase order/i),
      ),
    );
  });
});

describe("RecipeShortageNotice — a unit that does not match, and an order placed", () => {
  const mismatch: AvailabilityResponse = {
    ...availability,
    ingredients: [
      {
        ...availability.ingredients[0],
        child_template_id: "tpl-flour",
        child_template_name: "Wheat flour",
        shortage: null,
        to_buy: null,
      },
    ],
  };

  beforeEach(() => {
    orderShortages.mockReset();
    signInWith(["maker:read", "maker:write", "items:write"]);
  });

  afterEach(() => {
    signOut();
  });

  it("does not call a unit mismatch missing stock, and offers no stock for it", () => {
    renderNotice({ availability: mismatch });

    expect(
      screen.getByText("A unit on this recipe does not match the stock"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/missing \d/)).toBeNull();
    expect(screen.queryByTestId("maker-recipe-add-stock")).toBeNull();
    expect(screen.queryByTestId("maker-recipe-order-shortage")).toBeNull();
  });

  it("keeps the ways out for a real shortage that stands beside a mismatch", () => {
    renderNotice({
      availability: {
        ...availability,
        ingredients: [availability.ingredients[0], mismatch.ingredients[0]],
      },
    });

    // Named once, beside how much of it is missing.
    expect(screen.getAllByText(/Lye/)).toHaveLength(1);
    expect(screen.getByTestId("maker-recipe-add-stock")).toBeInTheDocument();
  });

  it("says the missing quantity is on order, links the order and stops offering it", async () => {
    orderShortages.mockResolvedValue({
      purchase_order_id: "po-1",
      number: "PO/2026/0001",
      added_count: 1,
    });
    renderNotice();

    fireEvent.click(screen.getByTestId("maker-recipe-order-shortage"));

    expect(
      await screen.findByTestId("maker-recipe-on-order"),
    ).toHaveTextContent("on order");
    expect(screen.getByRole("link", { name: "PO/2026/0001" })).toHaveAttribute(
      "href",
      "/purchase-orders/po-1",
    );
    expect(screen.queryByTestId("maker-recipe-order-shortage")).toBeNull();
  });
});
