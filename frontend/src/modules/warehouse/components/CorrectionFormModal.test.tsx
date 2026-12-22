import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@/test/utils";
import i18n from "@/i18n/config";
import userEvent from "@testing-library/user-event";
import { CorrectionFormModal } from "./CorrectionFormModal";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { documentLine } from "@/test/factories/documents";
import { warehouseDocument } from "@/test/factories/documents";

const { mutateMock } = vi.hoisted(() => ({
  mutateMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  Toaster: () => null,
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({
  useCreateCorrection: () => ({
    mutate: mutateMock,
    isPending: false,
  }),
}));

function makeDocument(
  overrides?: Partial<WarehouseDocument>,
): WarehouseDocument {
  return warehouseDocument({
    id: "doc-1",
    organization_id: "org-1",
    type: "IN",
    number: "IN/2026/001",
    status: "COMPLETED",
    partner_id: null,
    source_location_id: null,
    target_location_id: null,
    scheduled_date: null,
    notes: null,
    external_reference: null,
    lines: [
      documentLine({
        id: "line-1",
        document_id: "doc-1",
        line_number: 1,
        name: "Widget",
        quantity: "3",
        done_quantity: "3",
        expiry_date: null,
        notes: null,
        item_id: null,
        product_template_id: null,
        brand: null,
        barcode: null,
        sku: null,
        uom_id: null,
        batch_number: null,
        serial_number: null,
        unit_price: null,
        tax_rate: null,
      }),
    ],
    created_by: "user-1",
    confirmed_by: null,
    confirmed_at: null,
    created_at: "2026-01-01T00:00:00",
    updated_at: "2026-01-01T00:00:00",
    completed_at: "2026-01-02T00:00:00",
    ...overrides,
  });
}

describe("CorrectionFormModal", () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage("en"));
  });

  it("writes the quantity limit with the reader's decimal mark", async () => {
    await act(() => i18n.changeLanguage("pl"));
    const document = makeDocument();
    document.lines[0].done_quantity = "2.5";

    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Możesz odjąć najwyżej 2,5")).toBeInTheDocument();
  });

  it("writes the typed change with the reader's decimal mark", async () => {
    await act(() => i18n.changeLanguage("pl"));
    const document = makeDocument();
    document.lines[0].done_quantity = "2.5";

    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Rzeczywista ilość",
    });
    fireEvent.change(actualInput, { target: { value: "2" } });

    expect(screen.getByText("Zmiana: -0,5")).toBeInTheDocument();
    expect(screen.queryByText(/Zmiana: -0\.5/)).not.toBeInTheDocument();
  });

  it("turns the real quantity typed into the signed change", async () => {
    const user = userEvent.setup();
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          quantity: "50",
          expected_quantity: "50",
          done_quantity: "50",
          returnable_quantity: "50",
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 50")).toBeInTheDocument();
    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    expect(actualInput).toHaveValue(50);

    fireEvent.change(actualInput, { target: { value: "5" } });
    expect(screen.getByText("Change: -45")).toBeInTheDocument();

    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "WRONG_QUANTITY",
    );
    await user.click(
      screen.getByRole("button", { name: "Create correction (1 line)" }),
    );

    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({
            original_line_number: 1,
            quantity_delta: -45,
          }),
        ],
      }),
      expect.any(Object),
    );
  });

  it("measures the real quantity against what earlier corrections left", async () => {
    const user = userEvent.setup();
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          quantity: "50",
          expected_quantity: "50",
          done_quantity: "50",
          correction_delta: "-45",
          corrected_quantity: "5",
          returnable_quantity: "5",
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 5")).toBeInTheDocument();
    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    expect(actualInput).toHaveValue(5);
    fireEvent.change(actualInput, { target: { value: "3" } });

    expect(screen.getByText("Change: -2")).toBeInTheDocument();
    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "WRONG_QUANTITY",
    );
    await user.click(
      screen.getByRole("button", { name: "Create correction (1 line)" }),
    );
    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({
            original_line_number: 1,
            quantity_delta: -2,
          }),
        ],
      }),
      expect.any(Object),
    );
  });

  it("keeps an over-limit change in the field and creates nothing from it", () => {
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);
    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    const create = () =>
      screen.getByRole("button", { name: "Create correction (1 line)" });

    fireEvent.change(actualInput, { target: { value: "-24" } });

    expect((actualInput as HTMLInputElement).value).toBe("-24");
    expect(actualInput).toBeInvalid();
    expect(screen.getByText("Can't remove more than 3")).toBeInTheDocument();
    expect(create()).toBeDisabled();

    fireEvent.change(actualInput, { target: { value: "0" } });

    expect(create()).toBeEnabled();
  });

  it("flags a negative delta past the executed quantity instead of rewriting it", () => {
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 3")).toBeInTheDocument();

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "-15" } });

    // The typed figure stays as the reader typed it and says why it cannot
    // be saved; it is not silently rewritten to -3.
    expect((actualInput as HTMLInputElement).value).toBe("-15");
    expect(screen.getByText("You can remove up to 3")).toBeInTheDocument();
    expect(screen.getByText("Can't remove more than 3")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /create correction/i }),
    ).toBeDisabled();

    fireEvent.blur(actualInput);
    expect((actualInput as HTMLInputElement).value).toBe("-15");
  });

  it("flags a negative delta past what the document says can still be removed", () => {
    // Part of the receipt was held back, or an earlier return took some: the
    // line executed 3, the server says 2 can still come off.
    const base = makeDocument();
    const document = makeDocument({
      lines: [{ ...base.lines[0], returnable_quantity: "2" }],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 3")).toBeInTheDocument();
    expect(screen.getByText("You can remove up to 2")).toBeInTheDocument();

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "0" } });
    fireEvent.blur(actualInput);
    expect((actualInput as HTMLInputElement).value).toBe("0");
    expect(screen.getByText("Can't remove more than 2")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /create correction/i }),
    ).toBeDisabled();
  });

  it("says that the shelf holds less than the line executed", () => {
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          done_quantity: "5",
          returnable_quantity: "3.3",
          returnable_on_shelf: "3.3",
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 5")).toBeInTheDocument();
    expect(screen.getByText("You can remove up to 3.3")).toBeInTheDocument();
    expect(screen.getByText("On hand: 3.3")).toBeInTheDocument();
  });

  it("names the draft correction that already holds the line", () => {
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          done_quantity: "5",
          returnable_quantity: "3",
          returnable_held_by: {
            id: "draft-1",
            number: "DRAFT-3CB4B1BD5F1C",
            type: "CORRECTION",
            status: "DRAFT",
          },
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(
      screen.getByText(
        "Correction – draft 5F1C already holds part of this line — delete that draft to remove more.",
      ),
    ).toBeInTheDocument();
  });

  it("names the draft return that already holds the line", () => {
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          done_quantity: "5",
          returnable_quantity: "3",
          returnable_held_by: {
            id: "draft-2",
            number: "DRAFT-7FFC907ABBAB",
            type: "OUT",
            status: "DRAFT",
          },
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(
      screen.getByText(
        "Delivery – draft BBAB already holds part of this line — delete that draft to remove more.",
      ),
    ).toBeInTheDocument();
  });

  it("names the draft and the shelf that share what the line still offers", () => {
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          done_quantity: "5",
          returnable_quantity: "0.3",
          returnable_on_shelf: "2.3",
          returnable_held_by: {
            id: "draft-1",
            number: "DRAFT-3CB4B1BD5F1C",
            type: "CORRECTION",
            status: "DRAFT",
          },
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 5")).toBeInTheDocument();
    expect(screen.getByText("You can remove up to 0.3")).toBeInTheDocument();
    expect(screen.getByText("On hand: 2.3")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Correction – draft 5F1C already holds part of this line — delete that draft to remove more.",
      ),
    ).toBeInTheDocument();
  });

  it("says nothing about a limit that equals what the line executed", () => {
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    expect(screen.queryByText(/On hand:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/already holds/)).not.toBeInTheDocument();
  });

  it("still says why when the server names no single cause", () => {
    const base = makeDocument();
    const document = makeDocument({
      lines: [{ ...base.lines[0], returnable_quantity: "2" }],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(
      screen.getByText(
        "Part of this line has already been taken or is no longer in stock.",
      ),
    ).toBeInTheDocument();
  });

  it("treats a cleared field as no change, not as NaN", async () => {
    // Number("") is NaN; it survived the old clamp, counted as a changed line
    // and was posted as null, which the API answered with a 422. A cleared
    // field still means no change — the line returns to the quantity it
    // stands at now on blur instead of keeping an empty or zero figure.
    const user = userEvent.setup();
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "2" } });
    fireEvent.change(actualInput, { target: { value: "" } });

    expect((actualInput as HTMLInputElement).value).toBe("");
    fireEvent.blur(actualInput);
    expect((actualInput as HTMLInputElement).value).toBe("3");
    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "WRONG_QUANTITY",
    );
    expect(
      screen.getByRole("button", { name: /create correction/i }),
    ).toBeDisabled();
    expect(mutateMock).not.toHaveBeenCalled();
  });

  it("says in the banner which way a difference moves stock", () => {
    const { unmount } = render(
      <CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />,
    );
    expect(
      screen.getByText(/A positive change adds goods to stock/),
    ).toBeInTheDocument();
    unmount();

    render(
      <CorrectionFormModal
        document={makeDocument({ type: "OUT" })}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/more was issued and removes goods from stock/),
    ).toBeInTheDocument();
  });

  it("writes the line's unit beside its quantities", () => {
    const base = makeDocument();
    const document = makeDocument({
      lines: [
        {
          ...base.lines[0],
          uom: { ...base.lines[0].uom, symbol: "kg" } as NonNullable<
            (typeof base.lines)[0]["uom"]
          >,
          returnable_quantity: "2",
          returnable_on_shelf: "2",
        },
      ],
    });
    render(<CorrectionFormModal document={document} onClose={vi.fn()} />);

    expect(screen.getByText("Executed: 3 kg")).toBeInTheDocument();
    expect(screen.getByText("You can remove up to 2 kg")).toBeInTheDocument();
    expect(screen.getByText("On hand: 2 kg")).toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Actual quantity" }),
      {
        target: { value: "2" },
      },
    );
    expect(screen.getByText("Change: -1 kg")).toBeInTheDocument();
  });

  it("speaks of writing off, not issuing, when it corrects a write-off", () => {
    render(
      <CorrectionFormModal
        document={makeDocument({ type: "SCRAP" })}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/more was written off/)).toBeInTheDocument();
    expect(screen.queryByText(/issued/)).not.toBeInTheDocument();
  });

  it("does not clamp a positive delta", async () => {
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "15" } });

    // Only the lower side is bounded — over-receipt corrections are allowed.
    expect((actualInput as HTMLInputElement).value).toBe("15");
    expect(screen.getByText("Change: +12")).toBeInTheDocument();
  });

  it("blocks 'Other' with a whitespace-only note", async () => {
    const user = userEvent.setup();
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "2" } });

    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "OTHER",
    );
    await user.type(screen.getByTestId("correction-reason-note"), "   ");
    await user.click(
      screen.getByRole("button", { name: "Create correction (1 line)" }),
    );

    expect(mutateMock).not.toHaveBeenCalled();
    expect(
      screen.getByText("Say what happened, or pick a named reason"),
    ).toBeInTheDocument();
  });

  it("says the reason is missing instead of leaving the button dead", async () => {
    const user = userEvent.setup();
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "2" } });

    // The button counts lines, so a disabled one reads as "not enough lines".
    const submit = screen.getByRole("button", {
      name: "Create correction (1 line)",
    });
    expect(submit).toBeEnabled();

    await user.click(submit);

    expect(mutateMock).not.toHaveBeenCalled();
    expect(screen.getByText("Pick a reason")).toBeInTheDocument();
  });

  it("does not ask for a note under a named reason", async () => {
    const user = userEvent.setup();
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Actual quantity" }),
      {
        target: { value: "2" },
      },
    );
    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "WRONG_PRICE",
    );
    await user.click(
      screen.getByRole("button", { name: "Create correction (1 line)" }),
    );

    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({ reason_code: "WRONG_PRICE", notes: null }),
      expect.any(Object),
    );
  });

  it("does not submit a delta past what can be removed as another number", async () => {
    const user = userEvent.setup();
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "-15" } });

    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "OTHER",
    );
    await user.type(
      screen.getByTestId("correction-reason-note"),
      "Damage found during cycle count",
    );

    const submit = screen.getByRole("button", {
      name: "Create correction (1 line)",
    });
    expect(submit).toBeDisabled();
    await user.click(submit);

    expect(mutateMock).not.toHaveBeenCalled();
  });

  it("submits the delta with the reason", async () => {
    const user = userEvent.setup();
    render(<CorrectionFormModal document={makeDocument()} onClose={vi.fn()} />);

    const actualInput = screen.getByRole("spinbutton", {
      name: "Actual quantity",
    });
    fireEvent.change(actualInput, { target: { value: "0" } });

    await user.selectOptions(
      screen.getByTestId("correction-reason-code"),
      "OTHER",
    );
    await user.type(
      screen.getByTestId("correction-reason-note"),
      "Damage found during cycle count",
    );

    await user.click(
      screen.getByRole("button", { name: "Create correction (1 line)" }),
    );

    expect(mutateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        corrects_document_id: "doc-1",
        lines: [
          expect.objectContaining({
            original_line_number: 1,
            quantity_delta: -3,
          }),
        ],
        reason_code: "OTHER",
        notes: "Damage found during cycle count",
      }),
      expect.any(Object),
    );
  });

  describe("leaving a filled-in sheet", () => {
    it("asks before Escape throws away an entered quantity", async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(
        <CorrectionFormModal document={makeDocument()} onClose={onClose} />,
      );
      fireEvent.change(screen.getByRole("spinbutton"), {
        target: { value: "1" },
      });

      await user.keyboard("{Escape}");

      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("asks before the close button discards it", async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(
        <CorrectionFormModal document={makeDocument()} onClose={onClose} />,
      );
      fireEvent.change(screen.getByRole("spinbutton"), {
        target: { value: "1" },
      });

      await user.click(screen.getByRole("button", { name: "Close" }));

      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("asks before a click on the backdrop discards it", async () => {
      const onClose = vi.fn();
      render(
        <CorrectionFormModal document={makeDocument()} onClose={onClose} />,
      );
      fireEvent.change(screen.getByRole("spinbutton"), {
        target: { value: "1" },
      });

      const backdrop = screen.getByRole("dialog").parentElement as HTMLElement;
      fireEvent.mouseDown(backdrop);
      fireEvent.click(backdrop);

      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it("asks before the cancel button discards it, and closes on confirm", async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(
        <CorrectionFormModal document={makeDocument()} onClose={onClose} />,
      );
      fireEvent.change(screen.getByRole("spinbutton"), {
        target: { value: "1" },
      });

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(onClose).not.toHaveBeenCalled();

      await user.click(await screen.findByRole("button", { name: "Discard" }));
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("closes an untouched sheet without a question", async () => {
      const onClose = vi.fn();
      const user = userEvent.setup();
      render(
        <CorrectionFormModal document={makeDocument()} onClose={onClose} />,
      );

      await user.keyboard("{Escape}");

      expect(onClose).toHaveBeenCalledOnce();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });
});
