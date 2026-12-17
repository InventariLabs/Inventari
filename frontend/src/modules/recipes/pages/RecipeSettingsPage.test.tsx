import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PageHeaderContext } from "@/hooks/useModulePageHeader";
import RecipeSettingsPage from "./RecipeSettingsPage";

vi.mock("./IngredientDefaultsPage", () => ({
  default: () => <div>ingredient defaults</div>,
}));
vi.mock("./UnitConversionsPage", () => ({
  default: () => <div>unit conversions</div>,
}));
vi.mock("./AlwaysAtHomePage", () => ({
  default: () => <div>always at home</div>,
}));

describe("RecipeSettingsPage", () => {
  it("keeps its tabs on one scrollable line instead of wrapping the strip", () => {
    render(
      <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
        <RecipeSettingsPage />
      </PageHeaderContext.Provider>,
    );

    const list = screen.getByRole("tablist");
    expect(list).toHaveClass("overflow-x-auto");
    expect(list).not.toHaveClass("flex-wrap");
  });
});
