import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@/test/utils";
import { IngredientName } from "./IngredientName";

const rights = { write: true };
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => rights.write,
}));
vi.mock("@/modules/shared/components/ProductDefinitionSheet", () => ({
  ProductDefinitionSheet: ({ templateId }: { templateId: string }) => (
    <div role="dialog">editing {templateId}</div>
  ),
}));

describe("IngredientName", () => {
  it("opens the product the line takes", () => {
    rights.write = true;
    render(<IngredientName templateId="t-water" name="Water" />);

    fireEvent.click(screen.getByRole("button", { name: "Edit product Water" }));

    expect(screen.getByRole("dialog")).toHaveTextContent("editing t-water");
  });

  it("is only a name for an account that cannot change products", () => {
    rights.write = false;
    render(<IngredientName templateId="t-water" name="Water" />);

    expect(screen.getByText("Water")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
