import { describe, expect, it, vi, beforeAll } from "vitest";
import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@/test/utils";

import { ReadableError } from "@/lib/errors";
import DocumentDetailModals from "./DocumentDetailModals";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { loadCalendar } from "@/components/ui/DateCalendar";

// The calendar is fetched apart from the screen; these tests open it at once.
beforeAll(async () => {
  await loadCalendar();
});

const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
}));

/** The picking sheet at its summary: the two ways out it hands the page. */
vi.mock("@/modules/warehouse/components/picking/WmsPickingView", () => ({
  default: ({
    onClose,
    onPack,
    withoutCarrier,
  }: {
    onClose: (completed?: boolean) => void;
    onPack?: () => void;
    withoutCarrier?: boolean;
  }) => (
    <div data-testid="picking" data-without-carrier={String(!!withoutCarrier)}>
      <button onClick={() => onClose(true)}>Close</button>
      {onPack && <button onClick={onPack}>Pack</button>}
    </div>
  ),
}));

const closed = {
  editOpen: false,
  onEditClose: vi.fn(),
  correctionOpen: false,
  onCorrectionClose: vi.fn(),
  returnOpen: false,
  onReturnClose: vi.fn(),
  pickingOpen: false,
  onPickingClose: vi.fn(),
  receivingOpen: false,
  onReceivingClose: vi.fn(),
  confirmTitle: "Cancel this document?",
  confirmMessage: "This cannot be undone.",
  confirmVariant: "danger" as const,
  onConfirmAction: vi.fn(),
  onConfirmCancel: vi.fn(),
};

const doc = { id: "d-1", type: "IN", status: "DRAFT" } as WarehouseDocument;

describe("DocumentDetailModals confirm dialog", () => {
  it("words the two cancel-document buttons as different decisions", () => {
    render(
      <DocumentDetailModals doc={doc} confirmAction="cancel" {...closed} />,
    );

    expect(
      screen.getByRole("button", { name: "Cancel document" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Keep document" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel" }),
    ).not.toBeInTheDocument();
  });

  it("names the delete and the keep of a draft", () => {
    render(
      <DocumentDetailModals doc={doc} confirmAction="delete" {...closed} />,
    );

    expect(
      screen.getByRole("button", { name: "Delete draft" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Keep draft" }),
    ).toBeInTheDocument();
  });

  it("asks why for a cancel and keeps the reason it typed", async () => {
    const onConfirmAction = vi.fn();
    render(
      <DocumentDetailModals
        doc={doc}
        confirmAction="cancel"
        {...closed}
        onConfirmAction={onConfirmAction}
      />,
    );

    await userEvent.type(
      screen.getByLabelText("Reason (optional)"),
      "  Ordered by mistake  ",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Cancel document" }),
    );

    expect(onConfirmAction).toHaveBeenCalledWith("Ordered by mistake");
  });

  it("keeps the typed reason in the open dialog when the cancel is refused", async () => {
    const onConfirmAction = vi
      .fn()
      .mockRejectedValue(new ReadableError("Already shipped"));
    render(
      <DocumentDetailModals
        doc={doc}
        confirmAction="cancel"
        {...closed}
        onConfirmAction={onConfirmAction}
      />,
    );
    const reason = screen.getByLabelText("Reason (optional)");
    await userEvent.type(reason, "Ordered by mistake");
    const confirm = screen.getByRole("button", { name: "Cancel document" });
    await userEvent.click(confirm);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Already shipped",
    );
    expect(reason).toHaveValue("Ordered by mistake");
    await userEvent.click(confirm);
    expect(onConfirmAction).toHaveBeenLastCalledWith("Ordered by mistake");
  });

  it("names the one-step action as sending for approval when that is all it does", () => {
    render(
      <DocumentDetailModals
        doc={doc}
        confirmAction="postNow"
        {...closed}
        postNowSendsForApproval
      />,
    );

    expect(
      screen.getByRole("button", { name: "Send for approval" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Post" }),
    ).not.toBeInTheDocument();
  });

  it("keeps Post on the one-step action that posts", () => {
    render(
      <DocumentDetailModals doc={doc} confirmAction="postNow" {...closed} />,
    );

    expect(screen.getByRole("button", { name: "Post" })).toBeInTheDocument();
  });

  it("names the write-off of a scrap draft instead of posting a document", () => {
    const scrap = { ...doc, type: "SCRAP" } as WarehouseDocument;
    render(
      <DocumentDetailModals
        doc={scrap}
        confirmAction="postNow"
        {...closed}
        confirmTitle="Post this document?"
      />,
    );

    expect(screen.getByText("Write off this stock?")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Write off stock" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Post this document?")).not.toBeInTheDocument();
  });

  it("leaves the plain Confirm and Cancel on a confirmation", () => {
    render(
      <DocumentDetailModals doc={doc} confirmAction="confirm" {...closed} />,
    );

    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});

describe("DocumentDetailModals picking summary", () => {
  it("offers packing on a dispatch: closes without completing and points at the step", async () => {
    const onPickingClose = vi.fn();
    const dispatch = {
      id: "d-2",
      type: "OUT",
      status: "CONFIRMED",
    } as WarehouseDocument;
    render(
      <DocumentDetailModals
        doc={dispatch}
        confirmAction={null}
        {...closed}
        pickingOpen
        onPickingClose={onPickingClose}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Pack" }));

    expect(onPickingClose).toHaveBeenCalledWith(false);
    expect(navigate).toHaveBeenCalledWith("#pack", {
      replace: true,
      state: { shipment: expect.anything() },
    });
  });

  it("asks a dispatch that leaves the company for a carrier, an internal issue not", async () => {
    const view = (type: string) => (
      <DocumentDetailModals
        doc={{ id: "d-4", type, status: "CONFIRMED" } as WarehouseDocument}
        confirmAction={null}
        {...closed}
        pickingOpen
      />
    );
    const { rerender } = render(view("OUT"));
    expect(await screen.findByTestId("picking")).toHaveAttribute(
      "data-without-carrier",
      "false",
    );

    rerender(view("INTERNAL_OUT"));
    expect(screen.getByTestId("picking")).toHaveAttribute(
      "data-without-carrier",
      "true",
    );
  });

  it("offers no packing on a transfer", async () => {
    const transfer = {
      id: "d-3",
      type: "INT",
      status: "CONFIRMED",
    } as WarehouseDocument;
    render(
      <DocumentDetailModals
        doc={transfer}
        confirmAction={null}
        {...closed}
        pickingOpen
      />,
    );

    await screen.findByRole("button", { name: "Close" });
    expect(screen.queryByRole("button", { name: "Pack" })).toBeNull();
  });
});

describe("DocumentDetailModals receipt expiry question", () => {
  it("reads the lot and date of the undated line and hands them back", async () => {
    const onConfirm = vi.fn();
    render(
      <DocumentDetailModals
        doc={doc}
        confirmAction={null}
        {...closed}
        receiptExpiry={{
          prompt: { lineId: "l1", product: "Yoghurt" },
          isLoading: false,
          serverError: null,
          onConfirm,
          onChoose: vi.fn(),
          onClose: vi.fn(),
        }}
      />,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Lot and expiry",
    });
    expect(within(dialog).getByText(/Yoghurt/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Lot"), "LOT-C1");
    await userEvent.click(within(dialog).getByRole("combobox"));
    await userEvent.click(
      within(screen.getAllByRole("dialog").at(-1)!).getAllByTestId(
        "date-preset",
      )[1],
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Receive" }),
    );

    expect(onConfirm).toHaveBeenCalledWith(
      "LOT-C1",
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
  });

  const inDays = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const otherDate = {
    lotName: "L-1",
    known: inDays(30),
    stated: inDays(60),
  };

  it.each([
    ["the lot and date", undefined],
    ["which date is right", otherDate],
  ])(
    "says why the answer to %s was not saved, inside the question",
    async (_question, conflict) => {
      render(
        <DocumentDetailModals
          doc={doc}
          confirmAction={null}
          {...closed}
          receiptExpiry={{
            prompt: { lineId: "l1", product: "Yoghurt", conflict },
            isLoading: false,
            serverError: "Failed to complete document",
            onConfirm: vi.fn(),
            onChoose: vi.fn(),
            onClose: vi.fn(),
          }}
        />,
      );

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("alert")).toHaveTextContent(
        "Failed to complete document",
      );
    },
  );

  it("starts the sheet blank for the next line, even when it is the same product", async () => {
    const onConfirm = vi.fn();
    const { rerender } = render(
      <DocumentDetailModals
        doc={doc}
        confirmAction={null}
        {...closed}
        receiptExpiry={{
          prompt: { lineId: "l1", product: "Yoghurt" },
          isLoading: false,
          serverError: null,
          onConfirm,
          onChoose: vi.fn(),
          onClose: vi.fn(),
        }}
      />,
    );

    const first = await screen.findByRole("dialog", { name: "Lot and expiry" });
    await userEvent.type(within(first).getByLabelText("Lot"), "LOT-ALPHA");

    rerender(
      <DocumentDetailModals
        doc={doc}
        confirmAction={null}
        {...closed}
        receiptExpiry={{
          prompt: { lineId: "l2", product: "Yoghurt" },
          isLoading: false,
          serverError: null,
          onConfirm,
          onChoose: vi.fn(),
          onClose: vi.fn(),
        }}
      />,
    );

    const second = screen.getByRole("dialog", { name: "Lot and expiry" });
    expect(within(second).getByLabelText("Lot")).toHaveValue("");
  });
});
