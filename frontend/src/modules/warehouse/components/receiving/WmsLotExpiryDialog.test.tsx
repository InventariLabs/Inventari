import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "@/test/utils";
import LotDateQuestion from "@/modules/shared/components/LotDateQuestion";
import WmsLotExpiryDialog from "./WmsLotExpiryDialog";

// The camera is a live device; what the dialog does with a read is tested.
vi.mock("../ScanToFill", () => ({
  ScanToFill: ({
    label,
    onCode,
  }: {
    label: string;
    onCode: (code: string) => void;
  }) => (
    <button type="button" onClick={() => onCode("LOT-2026-17")}>
      {label}
    </button>
  ),
}));

function renderDialog(onConfirm = vi.fn()) {
  renderWithProviders(
    <WmsLotExpiryDialog
      productName="Yoghurt"
      isLoading={false}
      onConfirm={onConfirm}
      onCancel={vi.fn()}
    />,
  );
  return onConfirm;
}

describe("WmsLotExpiryDialog", () => {
  it("opens without putting the keyboard over the expiry date", () => {
    renderDialog();

    expect(screen.getByLabelText("Lot")).not.toHaveFocus();
    expect(document.activeElement?.tagName).not.toBe("INPUT");
  });

  it("takes the lot from the camera instead of the keyboard", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(
      await screen.findByRole("button", { name: "Scan lot code" }),
    );

    expect(screen.getByLabelText("Lot")).toHaveValue("LOT-2026-17");
  });
});

describe("a question about a lot while its answer is being saved", () => {
  const questions = {
    "the lot and date": (isLoading: boolean, onCancel: () => void) => (
      <WmsLotExpiryDialog
        productName="Yoghurt"
        isLoading={isLoading}
        onConfirm={vi.fn()}
        onCancel={onCancel}
      />
    ),
    "which date is right": (isLoading: boolean, onCancel: () => void) => (
      <LotDateQuestion
        product="Yoghurt"
        lotName="L-1"
        known="2026-01-31"
        stated="2026-02-28"
        isLoading={isLoading}
        onChoose={vi.fn()}
        onCancel={onCancel}
      />
    ),
  };

  it.each(Object.entries(questions))(
    "does not close %s on Escape or a press beside it",
    async (_name, question) => {
      const user = userEvent.setup();
      const onCancel = vi.fn();
      const { rerender } = renderWithProviders(question(true, onCancel));
      const backdrop = screen.getByRole("dialog").parentElement as HTMLElement;

      await user.keyboard("{Escape}");
      await user.click(backdrop);
      expect(onCancel).not.toHaveBeenCalled();

      rerender(question(false, onCancel));
      await user.keyboard("{Escape}");
      expect(onCancel).toHaveBeenCalledTimes(1);
    },
  );
});
