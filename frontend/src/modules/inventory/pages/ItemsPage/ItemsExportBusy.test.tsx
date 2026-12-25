import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, render, screen } from "@/test/utils";
import { mockPhoneViewport } from "@/test/viewport";
import { onePreparedAtATime } from "@/modules/shared/lib/exportProgress";
import { ItemsHeaderActions } from "./ItemsHeaderActions";

const header = (
  <ItemsHeaderActions
    canWrite={false}
    canAddProduct={false}
    hasRows
    listFailed={false}
    refused={false}
    selectionMode={false}
    onExitSelectionMode={vi.fn()}
    onOpenCategories={vi.fn()}
    onSelectItems={vi.fn()}
    onImport={vi.fn()}
    onExport={vi.fn()}
    onAddProduct={vi.fn()}
  />
);

/** Both doors to the product export show that its file is on the way. */
describe.each([
  ["the header", false],
  ["the phone's menu", true],
])("the Export button in %s", (_where, phone) => {
  it("is disabled, with a spinner, while the export is being prepared", async () => {
    if (phone) mockPhoneViewport();
    let finish!: () => void;
    render(header);
    if (phone) {
      await userEvent.click(
        screen.getByRole("button", { name: "More actions" }),
      );
    }
    const button = screen.getByRole("button", { name: "Export" });
    let running!: Promise<void>;

    act(() => {
      running = onePreparedAtATime(
        "items-export",
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
    });

    expect(button).toBeDisabled();
    expect(button.querySelector(".animate-spin")).not.toBeNull();
    await act(async () => {
      finish();
      await running;
    });
    expect(button).toBeEnabled();
  });
});
