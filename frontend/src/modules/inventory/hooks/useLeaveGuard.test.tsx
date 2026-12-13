import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { render } from "@testing-library/react";
import { Sheet } from "@/components/ui/Sheet";
import { useLeaveGuard } from "./useLeaveGuard";

function Form({
  onClose,
  onSheetClose,
}: {
  onClose: () => void;
  onSheetClose?: () => void;
}) {
  useLeaveGuard(false, onClose, vi.fn());
  return onSheetClose ? (
    <Sheet open onClose={onSheetClose} aria-label="Scanner">
      over the form
    </Sheet>
  ) : null;
}

describe("useLeaveGuard", () => {
  it("closes the form on Escape", async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("leaves the form open when a sheet over it takes the Escape", async () => {
    const onClose = vi.fn();
    const onSheetClose = vi.fn();
    render(<Form onClose={onClose} onSheetClose={onSheetClose} />);

    await userEvent.keyboard("{Escape}");

    expect(onSheetClose).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });
});
