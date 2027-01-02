import { useState, type ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@/test/utils";
import { mockWideViewport } from "@/test/viewport";
import { ActionBar } from "./ActionBar";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { Dialog, DialogContent, DialogTitle } from "./Dialog";
import { FormSheetFooter } from "./FormSheetFooter";
import { PageActions } from "./PageActions";
import { Sheet } from "./Sheet";

/** An optional date, which keeps its day while it refuses typed text. */
function OptionalDate() {
  const [value, setValue] = useState("2026-08-15");
  return <DateInput label="Best before" value={value} onChange={setValue} />;
}

const field = () => screen.getByRole("combobox", { name: "Best before" });

/** Types into the date box and presses `button` straight from it. */
async function typeAndPress(text: string, button = "Save") {
  const user = userEvent.setup();
  await user.clear(field());
  await user.type(field(), text);
  await user.click(screen.getByRole("button", { name: button }));
}

describe("a save by a click stops at a refused date", () => {
  beforeEach(() => mockWideViewport());

  const savers = {
    "a sheet footer": (save: () => void) => (
      <Sheet open onClose={vi.fn()} aria-label="Lot">
        <OptionalDate />
        <FormSheetFooter
          isPending={false}
          lineCount={0}
          cancelText="Cancel"
          submitText="Save"
          onCancel={vi.fn()}
          onSubmit={save}
        />
      </Sheet>
    ),
    "a confirm dialog": (save: () => void) => (
      <ConfirmDialog
        open
        title="Lot"
        message="Record the lot"
        confirmLabel="Save"
        onConfirm={save}
        onCancel={vi.fn()}
      >
        <OptionalDate />
      </ConfirmDialog>
    ),
    "a page's action bar": (save: () => void) => (
      <>
        <OptionalDate />
        <ActionBar next={{ label: "Save", onClick: save }} />
      </>
    ),
    "a page header's due step": (save: () => void) => (
      <>
        <OptionalDate />
        <PageActions
          actions={[
            { id: "save", label: "Save", role: "next", onSelect: save },
          ]}
        />
      </>
    ),
    "a form the browser does not validate": (save: () => void) => (
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <OptionalDate />
        <Button type="submit" saves>
          Save
        </Button>
      </form>
    ),
  };

  it.each(Object.entries(savers))(
    "in %s, and saves once the date reads",
    async (_, saver) => {
      const save = vi.fn();
      render(saver(save));

      await typeAndPress("soon");
      expect(save).not.toHaveBeenCalled();
      expect(field()).toHaveFocus();
      expect(field()).toHaveValue("soon");
      expect(field()).toBeInvalid();

      await typeAndPress("01.09.2026");
      expect(save).toHaveBeenCalledOnce();
    },
  );

  it("leaves a button that saves nothing alone", async () => {
    const cancel = vi.fn();
    render(
      <>
        <OptionalDate />
        <Button onClick={cancel}>Cancel</Button>
      </>,
    );

    await typeAndPress("soon", "Cancel");

    expect(cancel).toHaveBeenCalledOnce();
  });

  const dialogs = {
    "a sheet": (button: ReactNode) => (
      <Sheet open onClose={vi.fn()} aria-label="Move">
        {button}
      </Sheet>
    ),
    "a dialog": (button: ReactNode) => (
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Move</DialogTitle>
          {button}
        </DialogContent>
      </Dialog>
    ),
  };

  it.each(Object.entries(dialogs))(
    "looks only in %s that is open, not at the page behind it",
    async (_, dialog) => {
      const save = vi.fn();
      const user = userEvent.setup();
      const page = (open: boolean) => (
        <>
          <OptionalDate />
          {open &&
            dialog(
              <Button saves onClick={save}>
                Save
              </Button>,
            )}
        </>
      );
      const { rerender } = render(page(false));
      await user.clear(field());
      await user.type(field(), "soon");
      await user.tab();

      rerender(page(true));
      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(save).toHaveBeenCalledOnce();
    },
  );
});
