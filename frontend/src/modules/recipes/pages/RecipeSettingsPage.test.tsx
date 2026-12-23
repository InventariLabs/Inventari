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

const renderPage = () =>
  render(
    <PageHeaderContext.Provider value={{ data: {}, setHeader: vi.fn() }}>
      <RecipeSettingsPage />
    </PageHeaderContext.Provider>,
  );

describe("RecipeSettingsPage", () => {
  it("keeps its tabs on one scrollable line instead of wrapping the strip", () => {
    renderPage();

    const list = screen.getByRole("tablist");
    expect(list).not.toHaveClass("flex-wrap");
    expect(list.querySelector(".overflow-x-auto")).toContainElement(
      screen.getAllByRole("tab")[2]!,
    );
  });
});
