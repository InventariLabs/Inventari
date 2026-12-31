import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n/config";
import type { IngredientAvailability } from "@/modules/recipes/types/core";
import IngredientRow from "./IngredientRow";

const base: IngredientAvailability = {
  ingredient_id: "i1",
  name: "Sugar",
  required_quantity: 2.25,
  required_uom: "g",
  status: "available",
  match_type: "exact",
  is_linked: true,
  is_spice: false,
  excluded: false,
  quantities_comparable: true,
  available_quantity: null,
  available_uom: null,
  best_item: null,
  alternative_items: [],
  display_text: null,
  original_quantity: null,
  original_unit_text: null,
};

function show(ingredient: Partial<IngredientAvailability>, onOpen = vi.fn()) {
  render(
    <IngredientRow ingredient={{ ...base, ...ingredient }} onOpen={onOpen} />,
  );
  return screen.getByTestId("ingredient-line");
}

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("IngredientRow — one line", () => {
  it("reads as the recipe wrote it, with the name once and no converted figure", async () => {
    await i18n.changeLanguage("pl");
    // What an earlier import stored: the measure repeated in the text.
    const row = show({
      name: "cukier",
      display_text: "cukier - 0.75 łyżeczka",
      original_quantity: 0.75,
      original_unit_text: "tsp",
      original_unit_symbol: "tsp",
    });

    expect(row).toHaveTextContent(/^¾ łyżeczki\s?cukier$/);
  });

  it("is a single control that opens the ingredient's details", async () => {
    const onOpen = vi.fn();
    const row = show({ status: "unknown", is_linked: false }, onOpen);

    await userEvent.click(within(row).getByRole("button"));

    expect(onOpen).toHaveBeenCalledWith("i1", expect.any(HTMLElement));
    expect(within(row).queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps where the stock is and how it was found out of the line", () => {
    const row = show({
      status: "missing",
      match_type: "fuzzy",
      is_linked: false,
      best_item: {
        item_id: "x",
        available_quantity: 500,
        uom_symbol: "g",
        location: "Fridge A",
        expiry_date: "2026-03-15",
        fefo_days_left: -2,
        expired: true,
      },
    });

    expect(row).toHaveTextContent(/^2¼ g\s?Sugar$/);
  });
});

describe("IngredientRow — the status mark", () => {
  it.each([
    ["available", "Available"],
    ["available_approx", "Similar"],
    ["incomparable", "Cannot be compared"],
    ["insufficient", "Not enough"],
    ["missing", "Missing"],
    ["unknown", "Unknown"],
  ])("names %s for a reader who sees no colour", (status, label) => {
    show({ status });
    expect(screen.getByRole("img", { name: label })).toBeInTheDocument();
  });

  it("draws a different shape for each standing", () => {
    const shapes = ["available", "incomparable", "insufficient", "missing"].map(
      (status) => {
        show({ status });
        const shape = screen.getByRole("img").innerHTML;
        cleanup();
        return shape;
      },
    );
    expect(new Set(shapes).size).toBe(4);
  });

  it("marks a missing ingredient that is always at home as at home", () => {
    show({ status: "missing", excluded: true });
    expect(
      screen.getByRole("img", { name: "Always at home" }),
    ).toBeInTheDocument();
  });
});

describe("IngredientRow — substitutes", () => {
  const standIn = (at_home: boolean) => [
    { template_id: "t1", name: "Honey", at_home },
  ];

  it("says a lacking line has one at home, in the colour of a warning", () => {
    const row = show({ status: "missing", substitutes: standIn(true) });

    expect(row).toHaveTextContent("has a substitute");
    expect(screen.getByRole("img", { name: "Missing" })).toHaveClass(
      "text-on-warning",
    );
  });

  it.each([
    ["none is at home", { substitutes: standIn(false) }],
    ["it is always at home", { substitutes: standIn(true), excluded: true }],
  ])("says nothing of substitutes where %s", (_, ingredient) => {
    const row = show({ status: "missing", ...ingredient });
    expect(row).not.toHaveTextContent("substitute");
  });

  it("names what it is cooked with, and what that replaces", () => {
    const row = show({
      substitute: { template_id: "t1", name: "Honey" },
      substitutes: standIn(true),
    });

    expect(screen.getByTestId("ingredient-name")).toHaveTextContent(/^Honey$/);
    expect(row).toHaveTextContent("instead of: Sugar");
    expect(row).not.toHaveTextContent("has a substitute");
  });
});
