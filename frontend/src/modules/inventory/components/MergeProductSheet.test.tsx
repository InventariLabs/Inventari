import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@/test/utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { productTemplatesApi } from "@/lib/api/productTemplates";
import { MergeProductSheet } from "./MergeProductSheet";

const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: said }));

const found = [
  { id: "kept", name: "Oat drink", organization_id: "org-1" },
  { id: "twin", name: "Oat milk", organization_id: "org-1" },
  { id: "shared", name: "Oat flakes", organization_id: null },
];

async function pickTheTwin() {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(
    <MergeProductSheet
      productId="kept"
      productName="Oat drink"
      onClose={onClose}
    />,
  );
  await user.type(
    screen.getByLabelText("Product to merge into this one"),
    "oat",
  );
  const twin = await screen.findByText("Oat milk");
  return { user, onClose, twin };
}

describe("MergeProductSheet", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    said.success.mockClear();
    said.error.mockClear();
    vi.spyOn(productTemplatesApi, "search").mockResolvedValue(
      found as Awaited<ReturnType<typeof productTemplatesApi.search>>,
    );
  });

  it("offers neither the product itself nor one of the shared catalogue", async () => {
    await pickTheTwin();

    expect(screen.queryByText("Oat flakes")).toBeNull();
    expect(screen.queryByText("Oat drink")).toBeNull();
  });

  it("says what goes where before the merge can be pressed", async () => {
    const merge = vi
      .spyOn(productTemplatesApi, "merge")
      .mockResolvedValue(
        {} as Awaited<ReturnType<typeof productTemplatesApi.merge>>,
      );
    const { user, onClose, twin } = await pickTheTwin();
    const confirm = screen.getByRole("button", { name: "Merge products" });
    expect(confirm).toBeDisabled();

    await user.click(twin);

    const effects = await screen.findByTestId("merge-effects");
    expect(effects).toHaveTextContent(
      "Stock, its value, batches and history of “Oat milk” move to “Oat drink”.",
    );
    expect(effects).toHaveTextContent("This cannot be undone.");
    await user.click(confirm);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(merge).toHaveBeenCalledWith("kept", "twin");
    expect(said.success).toHaveBeenCalledWith(
      "“Oat milk” is now part of “Oat drink”.",
    );
  });

  it("stays open with the server's reason when the merge is refused", async () => {
    vi.spyOn(productTemplatesApi, "merge").mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 400,
        data: { detail: { message: "Kept in different units.", code: "X" } },
      },
    });
    const { user, onClose, twin } = await pickTheTwin();
    await user.click(twin);
    await user.click(screen.getByRole("button", { name: "Merge products" }));

    await waitFor(() =>
      expect(said.error).toHaveBeenCalledWith("Kept in different units."),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
