import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "./Dialog";
import { ModalShell } from "./ModalShell";
import { Sheet } from "./Sheet";

/**
 * The backdrop must only close on a press that *started* on it. A press that
 * starts on a child and ends on the backdrop (because the content shrank under
 * the cursor) reaches the backdrop as a `click` — see.
 */
describe("ModalShell backdrop guard", () => {
  const setup = (onClose: () => void) => {
    render(
      <ModalShell open onClose={onClose}>
        <button>Inside</button>
      </ModalShell>,
    );
    const inside = screen.getByRole("button", { name: "Inside" });
    // `contents` wrapper -> backdrop
    const backdrop = inside.parentElement!.parentElement as HTMLElement;
    return { inside, backdrop };
  };

  it("closes when the whole press happens on the backdrop", () => {
    const onClose = vi.fn();
    const { backdrop } = setup(onClose);
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close when the press starts on content and lands on the backdrop", () => {
    const onClose = vi.fn();
    const { inside, backdrop } = setup(onClose);
    fireEvent.mouseDown(inside);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not close on a click with no preceding press on the backdrop", () => {
    const onClose = vi.fn();
    const { backdrop } = setup(onClose);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not close when clicking inside the content", () => {
    const onClose = vi.fn();
    const { inside } = setup(onClose);
    fireEvent.mouseDown(inside);
    fireEvent.click(inside);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renders nothing when closed", () => {
    render(
      <ModalShell open={false} onClose={() => {}}>
        <div>content</div>
      </ModalShell>,
    );
    expect(screen.queryByText("content")).toBeNull();
  });
});

/**
 * Rendered in place, the overlay is a flow sibling of the page around it. A
 * container with `space-y-*` gives every such sibling a top margin, which
 * pushed the overlay down 24px and left the top of the app bar undimmed and
 * clickable. jsdom has no stylesheet, so this pins the class that cancels it.
 */
describe("ModalShell inside a spaced container", () => {
  it("cancels the margin a space-y parent would hand its overlay", () => {
    render(
      <div className="space-y-6">
        <p>Page</p>
        <ModalShell open>
          <button>Inside</button>
        </ModalShell>
      </div>,
    );
    const overlay = screen.getByRole("button", { name: "Inside" })
      .parentElement!.parentElement as HTMLElement;
    expect(overlay.className).toContain("fixed");
    expect(overlay.className).toContain("!m-0");
  });
});

describe("ModalShell over a sheet", () => {
  const pressEscape = (on: string) =>
    fireEvent.keyDown(screen.getByRole("button", { name: on }), {
      key: "Escape",
    });

  it("keeps the sheet under it open on Escape", () => {
    const onSheetClose = vi.fn();
    render(
      <>
        <Sheet open onClose={onSheetClose}>
          <p>Card</p>
        </Sheet>
        <ModalShell open onClose={() => {}}>
          <button>Field</button>
        </ModalShell>
      </>,
    );

    pressEscape("Field");

    expect(onSheetClose).not.toHaveBeenCalled();
  });

  it("hands Escape back to the sheet once it closes", () => {
    const onSheetClose = vi.fn();
    const both = (formOpen: boolean) => (
      <>
        <Sheet open onClose={onSheetClose}>
          <button>Card</button>
        </Sheet>
        <ModalShell open={formOpen}>
          <p>Form</p>
        </ModalShell>
      </>
    );
    const { rerender } = render(both(true));

    rerender(both(false));
    pressEscape("Card");

    expect(onSheetClose).toHaveBeenCalledTimes(1);
  });

  it("lets a dialog opened from the form close on Escape", () => {
    const onDialogChange = vi.fn();
    render(
      <>
        <Sheet open onClose={() => {}}>
          <p>Card</p>
        </Sheet>
        <ModalShell open>
          <Dialog open onOpenChange={onDialogChange}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Why</DialogTitle>
              <button>Reason</button>
            </DialogContent>
          </Dialog>
        </ModalShell>
      </>,
    );

    pressEscape("Reason");

    expect(onDialogChange).toHaveBeenCalledWith(false);
  });

  it("leaves Escape to a sheet opened over it", () => {
    const onSheetClose = vi.fn();
    const form = (sheetOpen: boolean) => (
      <ModalShell open>
        <p>Form</p>
        <Sheet open={sheetOpen} onClose={onSheetClose}>
          <button>Picker</button>
        </Sheet>
      </ModalShell>
    );
    const { rerender } = render(form(false));

    rerender(form(true));
    pressEscape("Picker");

    expect(onSheetClose).toHaveBeenCalledTimes(1);
  });
});
