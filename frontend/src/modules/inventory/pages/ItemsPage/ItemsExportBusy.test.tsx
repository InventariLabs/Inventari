import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { onePreparedAtATime } from "@/modules/shared/lib/exportProgress";
import { mockPhoneViewport } from "@/test/viewport";
import { ItemsHeaderActions } from "./ItemsHeaderActions";

const list = {
  canWrite: false,
  canAddProduct: false,
  hasRows: true,
  listFailed: false,
  refused: false,
};

/** Both doors to the product export show that its file is on the way. */
describe.each([
  [
    "the header",
    () => (
      <ItemsHeaderActions
        {...list}
        selectionMode={false}
        onExitSelectionMode={vi.fn()}
        onOpenCategories={vi.fn()}
        onSelectItems={vi.fn()}
        onImport={vi.fn()}
        onExport={vi.fn()}
        onAddProduct={vi.fn()}
      />
    ),
  ],
  [
    "the phone's menu",
    () => (
      <MemoryRouter>
        <ItemsHeaderActions
          {...list}
          selectionMode={false}
          onExitSelectionMode={vi.fn()}
          onOpenCategories={vi.fn()}
          onSelectItems={vi.fn()}
          onImport={vi.fn()}
          onExport={vi.fn()}
          onAddProduct={vi.fn()}
        />
      </MemoryRouter>
    ),
  ],
])("the Export button in %s", (where, door) => {
  it("is disabled, with a spinner, while the export is being prepared", async () => {
    let finish!: () => void;
    if (where === "the phone's menu") mockPhoneViewport();
    render(door());
    const menu = screen.queryByRole("button", { name: "More actions" });
    if (menu) await userEvent.click(menu);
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
