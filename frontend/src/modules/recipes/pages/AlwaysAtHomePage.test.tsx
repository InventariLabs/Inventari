import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { signInWith } from "@/test/auth";
import { PageHeaderShell } from "@/test/pageHeader";
import { mockPhoneViewport } from "@/test/viewport";
import AlwaysAtHomePage from "./AlwaysAtHomePage";

const exclusions = vi.hoisted(() => ({
  rows: [] as unknown[],
  remove: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/modules/recipes/hooks/useMealPlans", () => ({
  useShoppingExclusions: () => ({
    data: exclusions.rows,
    isLoading: false,
  }),
  useCreateShoppingExclusion: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteShoppingExclusion: () => ({ mutate: exclusions.remove }),
}));

describe("AlwaysAtHomePage — the empty list explains itself", () => {
  it("splits the how-to sentence out of the empty-state title", () => {
    render(<AlwaysAtHomePage />, { wrapper: PageHeaderShell });

    const empty = screen.getByTestId("empty-state");
    expect(within(empty).getByText("No exclusions yet")).toBeInTheDocument();
    expect(
      within(empty).getByText(
        "Mark ingredients from a recipe or type a name above — they will be left off every shopping list.",
      ),
    ).toBeInTheDocument();
  });
});

describe("AlwaysAtHomePage on a phone", () => {
  it("draws a row per product, with its way off the list in the menu", () => {
    mockPhoneViewport();
    signInWith(["recipes:read", "recipes:write"]);
    exclusions.rows = [
      { id: "e1", name: "Salt", template_barcode: "5900000000017" },
      { id: "e2", name: "Pepper" },
    ];
    render(<AlwaysAtHomePage />, { wrapper: PageHeaderShell });

    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("2 items excluded")).toBeInTheDocument();
    const salt = screen.getByRole("heading", { name: "Salt" }).closest("li")!;
    expect(salt).toHaveTextContent("5900000000017");
    // Removing is behind the row's menu: one tap on the row deletes nothing.
    expect(
      within(salt).queryByRole("button", { name: "Remove" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(salt).getByRole("button", { name: "Actions for Salt" }),
    );
    expect(exclusions.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Remove"));
    expect(exclusions.remove).toHaveBeenCalledWith("e1", expect.anything());
  });
});

describe("AlwaysAtHomePage table", () => {
  it("names every column header, the actions one included", () => {
    signInWith(["recipes:read", "recipes:write"]);
    exclusions.rows = [{ id: "e1", name: "Salt" }];
    render(<AlwaysAtHomePage />, { wrapper: PageHeaderShell });

    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveAccessibleName();
    }
  });
});
