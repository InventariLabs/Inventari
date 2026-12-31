import { render as renderBare, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mayBePlanned, undoLabelKey } from "@/modules/warehouse/types";
import { mockPhoneViewport } from "@/test/viewport";
import { DocumentActionButtons as ActionRow } from "./DocumentActionButtons";
import {
  groupActionProps,
  type FlatActionProps,
} from "@/test/factories/documentActions";
import { tFor } from "@/test/mocks/i18n";

// The component asks for the permissions the API checks, so the spec grants
// them rather than naming a role. `warehouse:manage` is what guards cancel and
// delete on the server; `warehouse:write` is what guards the rest.
const mockAuthState: {
  user: {
    id?: string;
    role: string;
    is_superuser: boolean;
    permissions: string[];
  } | null;
} = {
  user: {
    id: "user-1",
    role: "user",
    is_superuser: false,
    permissions: ["warehouse:read", "warehouse:write", "warehouse:manage"],
  },
};

function grant(...permissions: string[]) {
  mockAuthState.user = {
    id: "user-1",
    role: "user",
    is_superuser: false,
    permissions,
  };
}

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: typeof mockAuthState) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState,
}));

const t = tFor("warehouse");

const baseProps = {
  isDraft: true,
  isConfirmed: false,
  docStatus: "DRAFT",
  docType: "IN",
  number: "DRAFT-3CB4B1BD5F1C",
  isApplyCorrectionPending: false,
  isCompletePending: false,
  isPdfDownloading: false,
  canStartPicking: false,
  canStartReceiving: false,
  onApplyCorrection: vi.fn(),
  onEdit: vi.fn(),
  onConfirm: vi.fn(),
  onPostNow: vi.fn(),
  onCancel: vi.fn(),
  onDelete: vi.fn(),
  onExecute: vi.fn(),
  onNewCorrection: vi.fn(),
  onReturn: vi.fn(),
  onDownloadPdf: vi.fn(),
  t,
};

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

function DocumentActionButtons(props: FlatActionProps) {
  return <ActionRow {...groupActionProps(props)} />;
}

describe("DocumentActionButtons permission gating", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  it("shows cancel and delete to an account holding warehouse:manage", () => {
    render(<DocumentActionButtons {...baseProps} />);
    expect(screen.getByText("Cancel document")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("leaves correcting and refusing to the page that asks for the decision", () => {
    render(<DocumentActionButtons {...baseProps} decidedOnThePage />);
    expect(screen.queryByText("Edit")).not.toBeInTheDocument();
    expect(screen.queryByText("Cancel document")).not.toBeInTheDocument();
    expect(screen.getByText("Receive stock")).toBeInTheDocument();
  });

  it("does not offer delete on a numbered draft, only cancel", () => {
    render(<DocumentActionButtons {...baseProps} number="IN/2026/0007" />);
    expect(screen.getByText("Cancel document")).toBeInTheDocument();
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("does not offer delete on a numbered draft correction, only cancel", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        docType="CORRECTION"
        number="KOR/2026/0002"
      />,
    );
    expect(screen.getByText("Cancel document")).toBeInTheDocument();
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("shows them to an admin, whose bypass still holds", () => {
    mockAuthState.user = {
      role: "admin",
      is_superuser: false,
      permissions: [],
    };
    render(<DocumentActionButtons {...baseProps} />);
    expect(screen.getByText("Cancel document")).toBeInTheDocument();
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("hides cancel and delete without warehouse:manage", () => {
    grant("warehouse:read", "warehouse:write");
    render(<DocumentActionButtons {...baseProps} />);
    expect(screen.queryByText("Cancel document")).not.toBeInTheDocument();
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
    expect(screen.getByText("Edit")).toBeInTheDocument();
    expect(screen.getByText("Receive stock")).toBeInTheDocument();
  });

  it("hides delete on a draft correction without warehouse:manage", () => {
    grant("warehouse:read", "warehouse:write");
    render(<DocumentActionButtons {...baseProps} docType="CORRECTION" />);
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
    expect(screen.getByText("Apply correction")).toBeInTheDocument();
  });

  it("offers a member delete on the draft correction they wrote", () => {
    grant("warehouse:read", "warehouse:write");
    render(
      <DocumentActionButtons
        {...baseProps}
        docType="CORRECTION"
        createdBy="user-1"
      />,
    );
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("keeps another member's draft correction a manager's to delete", () => {
    grant("warehouse:read", "warehouse:write");
    render(
      <DocumentActionButtons
        {...baseProps}
        docType="CORRECTION"
        createdBy="another-user"
      />,
    );
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("offers a member delete on the draft receipt they wrote", () => {
    grant("warehouse:read", "warehouse:write");
    render(
      <DocumentActionButtons {...baseProps} docType="IN" createdBy="user-1" />,
    );
    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(screen.queryByText("Cancel document")).not.toBeInTheDocument();
  });

  it("keeps another member's draft receipt a manager's to delete", () => {
    grant("warehouse:read", "warehouse:write");
    render(
      <DocumentActionButtons
        {...baseProps}
        docType="IN"
        createdBy="another-user"
      />,
    );
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("keeps Apply correction on a CONFIRMED correction for retry", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed={true}
        docStatus="CONFIRMED"
        docType="CORRECTION"
      />,
    );
    expect(screen.getByText("Apply correction")).toBeInTheDocument();
  });

  it("offers Cancel on a stuck CONFIRMED correction to a manager of documents", async () => {
    const onCancel = vi.fn();
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed={true}
        docStatus="CONFIRMED"
        docType="CORRECTION"
        onCancel={onCancel}
      />,
    );
    const button = screen.getByRole("button", { name: "Cancel" });
    await userEvent.click(button);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("hides Cancel on a CONFIRMED correction without warehouse:manage", () => {
    grant("warehouse:read", "warehouse:write");
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed={true}
        docStatus="CONFIRMED"
        docType="CORRECTION"
      />,
    );
    expect(screen.getByText("Apply correction")).toBeInTheDocument();
    expect(screen.queryByText("Cancel")).not.toBeInTheDocument();
  });
});

/**
 * The statuses the API will cancel a document in, and therefore the statuses
 * the screen has to offer it in.
 *
 * ``cancel_document`` in ``_document_workflow_transitions.py`` accepts DRAFT,
 * PENDING_APPROVAL and CONFIRMED and refuses the rest; a backend test pins
 * that set and points back here. The screen offers the action on each of those
 * statuses, so no document is left holding its reservation without a way out.
 */
const CANCELLABLE = ["DRAFT", "PENDING_APPROVAL", "CONFIRMED"];

describe("DocumentActionButtons cancel reaches every status the API cancels", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  it.each(CANCELLABLE)(
    "offers cancel on %s to a manager",
    async (docStatus) => {
      const onCancel = vi.fn();
      render(
        <DocumentActionButtons
          {...baseProps}
          isDraft={docStatus === "DRAFT"}
          isConfirmed={docStatus === "CONFIRMED"}
          docStatus={docStatus}
          onCancel={onCancel}
        />,
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Cancel document" }),
      );
      expect(onCancel).toHaveBeenCalledTimes(1);
    },
  );

  it("does not offer it once the document is completed", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed={false}
        docStatus="COMPLETED"
      />,
    );
    expect(screen.queryByText("Cancel document")).not.toBeInTheDocument();
  });

  // A delivery holds the stock it will issue; a receipt holds none.
  it.each([
    [
      "OUT",
      "Cancelling this document releases the stock it holds \u2014 ask someone who can manage documents.",
    ],
    [
      "IN",
      "Only someone who can manage documents can cancel this document \u2014 ask them.",
    ],
  ])(
    "tells a write-only account who can cancel a confirmed %s instead",
    (docType, sentence) => {
      grant("warehouse:read", "warehouse:write");
      render(
        <DocumentActionButtons
          {...baseProps}
          docType={docType}
          isDraft={false}
          isConfirmed={true}
          docStatus="CONFIRMED"
        />,
      );
      const button = screen.getByRole("button", { name: "Cancel document" });
      expect(button).toBeDisabled();
      expect(button.parentElement).toHaveAttribute("title", sentence);
    },
  );

  it("offers cancel on the member's own empty receipt", async () => {
    grant("warehouse:read", "warehouse:write");
    const onCancel = vi.fn();
    render(
      <DocumentActionButtons
        {...baseProps}
        docType="IN"
        isDraft={false}
        isConfirmed={true}
        docStatus="CONFIRMED"
        isOwnEmptyReceipt={true}
        onCancel={onCancel}
      />,
    );
    const button = screen.getByRole("button", { name: "Cancel document" });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("says nothing about it to an account that cannot write either", () => {
    grant("warehouse:read");
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed={true}
        docStatus="CONFIRMED"
      />,
    );
    expect(screen.queryByText("Cancel document")).not.toBeInTheDocument();
  });
});

describe("DocumentActionButtons WMS actions", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  const confirmedProps = {
    ...baseProps,
    isDraft: false,
    isConfirmed: true,
    docStatus: "CONFIRMED",
  };

  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  it("offers picking once the document is confirmed and picking is possible", async () => {
    const onStartPicking = vi.fn();
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartPicking
        onStartPicking={onStartPicking}
      />,
    );

    const button = screen.getByRole("button", {
      name: "Scan picking",
    });
    expect(button).toBeEnabled();

    await userEvent.click(button);
    expect(onStartPicking).toHaveBeenCalledTimes(1);
  });

  it("disables picking while an approval request is pending", async () => {
    const onStartPicking = vi.fn();
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartPicking
        hasPendingApproval
        onStartPicking={onStartPicking}
      />,
    );

    const button = screen.getByRole("button", {
      name: "Scan picking",
    });
    expect(button).toBeDisabled();
    expect(button.parentElement).toHaveAttribute(
      "title",
      "Waiting for approval \u2014 execution is blocked until the request is resolved.",
    );

    await userEvent.click(button);
    expect(onStartPicking).not.toHaveBeenCalled();
  });

  it("hides picking when the document cannot be picked", () => {
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartPicking={false}
        onStartPicking={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", {
        name: "Scan picking",
      }),
    ).toBeNull();
  });

  it("offers receiving once the document is confirmed and receiving is possible", async () => {
    const onStartReceiving = vi.fn();
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartReceiving
        onStartReceiving={onStartReceiving}
      />,
    );

    const button = screen.getByRole("button", {
      name: "Scan receiving",
    });
    expect(button).toBeEnabled();

    await userEvent.click(button);
    expect(onStartReceiving).toHaveBeenCalledTimes(1);
  });

  it("disables receiving while an approval request is pending", () => {
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartReceiving
        hasPendingApproval
        onStartReceiving={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", {
        name: "Scan receiving",
      }),
    ).toBeDisabled();
  });

  it("disables execution and says why when approval is required but no request is open", () => {
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartReceiving
        approvalRequiredNoRequest
        onStartReceiving={vi.fn()}
      />,
    );

    const button = screen.getByRole("button", { name: "Scan receiving" });
    expect(button).toBeDisabled();
    expect(button.parentElement).toHaveAttribute(
      "title",
      expect.stringContaining("request approval first"),
    );
  });

  it("disables the manual form while a scan session holds the document", async () => {
    const onExecute = vi.fn();
    render(
      <DocumentActionButtons
        {...confirmedProps}
        canStartReceiving
        scanSessionOpen
        onStartReceiving={vi.fn()}
        onExecute={onExecute}
      />,
    );

    const manual = screen.getByRole("button", { name: "Receive stock" });
    expect(manual).toBeDisabled();
    expect(manual.parentElement).toHaveAttribute(
      "title",
      expect.stringContaining("scan session"),
    );
    await userEvent.click(manual);
    expect(onExecute).not.toHaveBeenCalled();
    // The scan door stays the way back into the session the banner offers.
    expect(
      screen.getByRole("button", { name: "Scan receiving" }),
    ).toBeEnabled();
  });
});

describe("DocumentActionButtons naming", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  it("names the document action, not just 'Cancel'", () => {
    // The confirm dialog's own Cancel means "do not confirm"; this one
    // cancels the document. Two buttons of the same name on one screen, with
    // opposite meanings.
    render(<DocumentActionButtons {...baseProps} />);
    expect(screen.getByText("Cancel document")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Cancel$/ }),
    ).not.toBeInTheDocument();
  });

  it("says what the inline execution does, per document type", () => {
    // "Receive stock" and "Execute" sat side by side meaning the same thing
    // to the reader. The inline path takes the document type's verb...
    const { rerender } = render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed
        docStatus="CONFIRMED"
        docType="IN"
      />,
    );
    expect(screen.getByText("Receive stock")).toBeInTheDocument();
    expect(screen.queryByText("Execute")).not.toBeInTheDocument();

    rerender(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed
        docStatus="CONFIRMED"
        docType="OUT"
      />,
    );
    expect(screen.getByText("Pick items")).toBeInTheDocument();

    // A scrap is executed by writing the goods off; nothing is picked for
    // anybody, and the button said "Pick items" all the same.
    rerender(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed
        docStatus="CONFIRMED"
        docType="SCRAP"
      />,
    );
    expect(screen.getByText("Write off stock")).toBeInTheDocument();
    expect(screen.queryByText("Pick items")).not.toBeInTheDocument();
  });

  it.each(["IN", "OUT", "INT"])(
    "offers a return on a completed %s, as the API takes one",
    (docType) => {
      // The server returns receipts, deliveries and transfers; the screen
      // offered the button on the last two only, so goods sent back to a
      // supplier had no way in but the API.
      render(
        <DocumentActionButtons
          {...baseProps}
          isDraft={false}
          docStatus="COMPLETED"
          docType={docType}
        />,
      );
      expect(screen.getByText("Create return")).toBeInTheDocument();
    },
  );

  it.each(["INTERNAL_IN", "INTERNAL_OUT", "SCRAP"])(
    "offers no return on a completed %s, which the API refuses",
    (docType) => {
      render(
        <DocumentActionButtons
          {...baseProps}
          isDraft={false}
          docStatus="COMPLETED"
          docType={docType}
        />,
      );
      expect(screen.queryByText("Create return")).not.toBeInTheDocument();
    },
  );

  it("offers no return on a document Undo has put back in full", () => {
    // The server would refuse it: nothing is left of any line to send back.
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="OUT"
        isReversed
      />,
    );
    expect(screen.queryByText("Create return")).not.toBeInTheDocument();
  });

  it("offers no return on a completed document that only records another step", () => {
    // It moved no stock itself, so the server refuses a return of it.
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="OUT"
        stockAlreadyApplied
      />,
    );
    expect(screen.queryByText("Create return")).not.toBeInTheDocument();
  });

  it("leads a wide screen with the scan walk, and keeps the typed panel beside it", () => {
    // The walk names the work — Scan receiving — and takes the filled style
    // at every width, not only on a phone; the typed panel stands beside it.
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed
        docStatus="CONFIRMED"
        docType="IN"
        canStartReceiving
        onStartReceiving={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Scan receiving" })).toHaveClass(
      "bg-primary-700",
    );
    expect(
      screen.getByRole("button", { name: "Receive stock" }),
    ).not.toHaveClass("bg-primary-700");
  });

  it.each([
    ["OUT", "Scan picking", "Pick items", { canStartPicking: true }],
    ["IN", "Scan receiving", "Receive stock", { canStartReceiving: true }],
  ])(
    "leads a phone's %s with the scan walk",
    (docType, scan, typed, offers) => {
      const before = vi.mocked(window.matchMedia).getMockImplementation()!;
      mockPhoneViewport();
      try {
        render(
          <DocumentActionButtons
            {...baseProps}
            isDraft={false}
            isConfirmed
            docStatus="CONFIRMED"
            {...offers}
            docType={docType}
            onStartPicking={vi.fn()}
            onStartReceiving={vi.fn()}
          />,
        );
        expect(screen.getByRole("button", { name: scan })).toHaveClass(
          "bg-primary-700",
        );
        expect(screen.getByRole("button", { name: typed })).not.toHaveClass(
          "bg-primary-700",
        );
      } finally {
        vi.mocked(window.matchMedia).mockImplementation(before);
      }
    },
  );

  it("offers the new-correction action in a completed document's action bar", async () => {
    const user = userEvent.setup();
    const onNewCorrection = vi.fn();
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="IN"
        onNewCorrection={onNewCorrection}
      />,
    );

    const button = screen.getByRole("button", { name: "New correction" });
    await user.click(button);
    expect(onNewCorrection).toHaveBeenCalledOnce();
  });

  it.each([
    ["a correction", { docType: "CORRECTION" }],
    ["an adjustment", { docType: "ADJUSTMENT" }],
    [
      "a document that only records another step's movement",
      { docType: "INTERNAL_OUT", stockAlreadyApplied: true },
    ],
  ])(
    "keeps new correction out of the bar on %s",
    (
      _label,
      overrides: Partial<Parameters<typeof DocumentActionButtons>[0]>,
    ) => {
      render(
        <DocumentActionButtons
          {...baseProps}
          isDraft={false}
          docStatus="COMPLETED"
          docType="IN"
          {...overrides}
        />,
      );
      expect(screen.queryByText("New correction")).not.toBeInTheDocument();
    },
  );
});

describe("DocumentActionButtons one-step posting", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  it.each([
    ["IN", "Receive stock"],
    ["INTERNAL_IN", "Receive stock"],
    ["OUT", "Issue stock"],
    ["INT", "Move stock"],
    ["INTERNAL_OUT", "Remove from stock"],
    ["SCRAP", "Write off stock"],
    ["ADJUSTMENT", "Adjust stock"],
  ])("offers the one-step %s action under its own verb", (docType, label) => {
    const onPostNow = vi.fn();
    render(
      <DocumentActionButtons
        {...baseProps}
        docType={docType}
        onPostNow={onPostNow}
      />,
    );
    const button = screen.getByRole("button", { name: label });
    expect(button).toBeInTheDocument();
    // The two-step confirm is not the draft's primary action any more, and
    // without a future date there is no plan to make either.
    expect(
      screen.queryByRole("button", { name: "Confirm" }),
    ).not.toBeInTheDocument();
    return userEvent.click(button).then(() => {
      expect(onPostNow).toHaveBeenCalledTimes(1);
    });
  });

  it("says 'Send for approval' when the profile requires one", () => {
    render(
      <DocumentActionButtons {...baseProps} docType="OUT" approvalRequired />,
    );
    expect(
      screen.getByRole("button", { name: "Send for approval" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Issue stock" }),
    ).not.toBeInTheDocument();
  });

  it("names a record-only draft's action for the record, not for a stock movement", () => {
    // A recipe's internal issue was already taken by the picking session,
    // so "Remove from stock" promised a second movement that never comes.
    render(
      <DocumentActionButtons
        {...baseProps}
        docType="INTERNAL_OUT"
        stockAlreadyApplied
      />,
    );
    expect(
      screen.getByRole("button", { name: "Record it — stock already updated" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove from stock" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the confirm step in the menu for a future date, under its own name", async () => {
    const onConfirm = vi.fn();
    render(
      <DocumentActionButtons
        {...baseProps}
        isPlanned
        onConfirm={onConfirm}
        onPostNow={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Receive stock" }),
    ).toBeInTheDocument();
    // The menu closes the row, after every button of it.
    const buttons = screen.getAllByRole("button");
    expect(buttons[buttons.length - 1]).toHaveAccessibleName("More actions");
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    // The menu, the dialog and the status all call this act "Confirm".
    const confirm = screen.getByRole("button", { name: "Confirm" });
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("DocumentActionButtons without an approval workflow", () => {
  it("names the missing workflow when approval is required and cannot be requested", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        isConfirmed
        docStatus="CONFIRMED"
        approvalRequiredNoRequest
        approvalWorkflowMissing
      />,
    );
    const button = screen.getByRole("button", { name: "Receive stock" });
    expect(button).toBeDisabled();
    expect(button.parentElement).toHaveAttribute(
      "title",
      expect.stringContaining("Ask your administrator"),
    );
  });
});

describe("DocumentActionButtons undo", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  it("offers the receipt's own undo verb on a completed receipt", async () => {
    const onUndo = vi.fn();
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="IN"
        canUndo
        onUndo={onUndo}
      />,
    );
    const button = screen.getByRole("button", { name: "Undo receipt" });
    await userEvent.click(button);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("names the issue and the move in their own words", () => {
    const { unmount } = render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="OUT"
        canUndo
        onUndo={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Undo issue" }),
    ).toBeInTheDocument();
    unmount();
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="INT"
        canUndo
        onUndo={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Undo move" }),
    ).toBeInTheDocument();
  });

  it("does not offer undo where later movements may have used the stock", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="IN"
        canUndo={false}
        onUndo={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Undo receipt" }),
    ).not.toBeInTheDocument();
  });

  it("keeps undo away from a correction", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        isDraft={false}
        docStatus="COMPLETED"
        docType="CORRECTION"
        canUndo
        onUndo={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Undo receipt" }),
    ).not.toBeInTheDocument();
  });
});

describe("mayBePlanned", () => {
  const today = "2026-11-03";

  it("lets today's issue be planned, so that it can be picked", () => {
    expect(mayBePlanned("OUT", today, today)).toBe(true);
    expect(mayBePlanned("OUT", null, today)).toBe(true);
  });

  it("keeps a future date plannable on any type", () => {
    expect(mayBePlanned("IN", "2026-11-04", today)).toBe(true);
  });

  it("does not offer a plan for a receipt or a move dated today", () => {
    expect(mayBePlanned("IN", today, today)).toBe(false);
    expect(mayBePlanned("INT", today, today)).toBe(false);
  });
});

describe("DocumentActionButtons on a transfer back that corrects its original", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
  });

  const completed = {
    ...baseProps,
    isDraft: false,
    docStatus: "COMPLETED",
    docType: "INT",
    number: "MM/2026/0002",
    canUndo: true,
    onUndo: vi.fn(),
  };
  const offered = () =>
    [undoLabelKey("INT"), "warehouse:corrections.new", "warehouse:returns.new"]
      .map((key) => screen.queryByText(t(key)))
      .filter(Boolean).length;

  it("offers a transfer undo, a correction and a return", () => {
    render(<DocumentActionButtons {...completed} />);
    expect(offered()).toBe(3);
  });

  it("offers none of them on the correcting one, and still prints it", () => {
    render(<DocumentActionButtons {...completed} isItselfACorrection />);
    expect(offered()).toBe(0);
    expect(screen.getByText(t("warehouse:actions.downloadPdf"))).toBeVisible();
  });
});
