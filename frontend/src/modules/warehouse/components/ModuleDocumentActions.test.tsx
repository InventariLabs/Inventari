import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/utils";
import { useAuthStore } from "@/store/authStore";
import { tFor } from "@/test/mocks/i18n";
import type { User } from "@/types/core";
import { moduleRegistry } from "@/lib/moduleRegistry";
import { ReadableError } from "@/lib/errors";
import type { DocumentView } from "@/lib/moduleRegistry";
import type { DocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";
import { documentLine, warehouseDocument } from "@/test/factories/documents";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import { mockPhoneViewport } from "@/test/viewport";
import { DocumentHeaderActions } from "./ModuleDocumentActions";

const toastError = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

let canWrite = true;
let canManage = true;
vi.mock("@/hooks/useCanWrite", () => ({
  useCanWrite: () => canWrite,
  useCanManage: () => canManage,
}));

const scanSession = vi.hoisted(() => ({
  data: null as DocumentScanSession | null,
}));
vi.mock("@/modules/warehouse/hooks/useDocumentScanSession", () => ({
  useDocumentScanSession: () => ({ data: scanSession.data, isPending: false }),
}));

/** One scan session over the document, with nothing left to count. */
const session = (
  status: DocumentScanSession["status"],
  kind: DocumentScanSession["kind"] = "receiving",
): DocumentScanSession => ({
  kind,
  id: "s1",
  status,
  started_at: null,
  assigned_to: null,
  doneLines: 1,
  totalLines: 1,
  assigned_to_name: "Picker",
  deliveries: [],
  skippedLines: 0,
  nothingCounted: false,
  shortLines: [],
});

const enabled = vi.hoisted(() => ({ modules: [] as string[] }));
vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useEnabledModulesOptional: () => enabled.modules,
}));

const run = vi.fn<(doc: DocumentView) => Promise<string | void>>();

moduleRegistry.register({
  name: "certs_actions_demo",
  routes: [],
  documentActionContributors: [
    {
      key: "file",
      label: "File the certificates",
      isAvailable: (doc) => doc.type === "IN" && doc.status === "CONFIRMED",
      run: (doc) => run(doc),
    },
  ],
});

const receipt = (status: string): WarehouseDocument =>
  ({
    id: "d1",
    number: "PZ/2026/014",
    type: "IN",
    status,
    meta_data: null,
    lines: [
      {
        id: "l1",
        batch_number: "LOT-7",
        meta_data: { certs_actions_demo: { number: "C-17" } },
      },
    ],
  }) as unknown as WarehouseDocument;

const nothing = vi.fn();

/** The header's row over a document, with every handler a page gives it. */
function HeaderActions({
  doc,
  hasPendingApproval,
}: {
  doc: WarehouseDocument;
  hasPendingApproval?: boolean;
}) {
  return (
    <DocumentHeaderActions
      doc={doc}
      approval={{ hasPendingApproval }}
      pending={{
        isApplyCorrectionPending: false,
        isCompletePending: false,
        isPdfDownloading: false,
      }}
      handlers={{
        onApplyCorrection: nothing,
        onEdit: nothing,
        onConfirm: nothing,
        onPostNow: nothing,
        onCancel: nothing,
        onDelete: nothing,
        onExecute: nothing,
        onReturn: nothing,
        onDownloadPdf: nothing,
        onStartReceiving: nothing,
        onStartPicking: nothing,
      }}
      onSessionComplete={nothing}
      t={tFor("warehouse")}
    />
  );
}

describe("DocumentHeaderActions with an action a module adds", () => {
  beforeEach(() => {
    canWrite = true;
    canManage = true;
    enabled.modules = ["certs_actions_demo"];
    run.mockReset();
    toastError.mockReset();
    toastSuccess.mockReset();
  });

  it("offers a module's action where the module says it belongs", () => {
    const { unmount } = renderWithProviders(
      <HeaderActions doc={receipt("CONFIRMED")} />,
    );
    expect(
      screen.getByRole("button", { name: "File the certificates" }),
    ).toBeInTheDocument();
    unmount();

    renderWithProviders(<HeaderActions doc={receipt("COMPLETED")} />);
    expect(
      screen.queryByRole("button", { name: "File the certificates" }),
    ).not.toBeInTheDocument();
  });

  it("hands the action the document with its lines' module fields", async () => {
    run.mockResolvedValue();
    renderWithProviders(<HeaderActions doc={receipt("CONFIRMED")} />);

    await userEvent.click(
      screen.getByRole("button", { name: "File the certificates" }),
    );

    expect(run).toHaveBeenCalledWith({
      id: "d1",
      type: "IN",
      number: "PZ/2026/014",
      status: "CONFIRMED",
      metaData: {},
      lines: [
        {
          id: "l1",
          batchNumber: "LOT-7",
          metaData: { certs_actions_demo: { number: "C-17" } },
        },
      ],
    });
    expect(toastError).not.toHaveBeenCalled();
    // Nothing to say, nothing shown.
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("shows the sentence an action resolves with", async () => {
    // A key nobody translated reads as itself.
    run.mockResolvedValue("1 certificate filed");
    renderWithProviders(<HeaderActions doc={receipt("CONFIRMED")} />);

    await userEvent.click(
      screen.getByRole("button", { name: "File the certificates" }),
    );

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("1 certificate filed"),
    );
  });

  it("shows the module's own sentence when the action is refused", async () => {
    run.mockRejectedValue(new ReadableError("Certificate C-17 has lapsed"));
    renderWithProviders(<HeaderActions doc={receipt("CONFIRMED")} />);

    await userEvent.click(
      screen.getByRole("button", { name: "File the certificates" }),
    );

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Certificate C-17 has lapsed"),
    );
    // The button is pressable again once the refusal is shown.
    expect(
      screen.getByRole("button", { name: "File the certificates" }),
    ).toBeEnabled();
  });

  it("offers nothing to a reader who may not write documents", () => {
    canWrite = false;
    renderWithProviders(<HeaderActions doc={receipt("CONFIRMED")} />);
    expect(
      screen.queryByRole("button", { name: "File the certificates" }),
    ).not.toBeInTheDocument();
  });

  it("offers nothing while the module is switched off", () => {
    enabled.modules = [];
    renderWithProviders(<HeaderActions doc={receipt("CONFIRMED")} />);
    expect(
      screen.queryByRole("button", { name: "File the certificates" }),
    ).not.toBeInTheDocument();
  });
});

describe("DocumentHeaderActions with an open scan session", () => {
  const receiptConfirmed = warehouseDocument({
    id: "d1",
    number: "IN/2026/007",
    type: "IN",
    status: "CONFIRMED",
    confirmed_at: "2026-04-01T11:00:00Z",
    lines: [documentLine({ id: "l1", quantity: "7", done_quantity: "7" })],
  });

  const renderRow = () => {
    canWrite = true;
    enabled.modules = [];
    renderWithProviders(<HeaderActions doc={receiptConfirmed} />);
  };

  it("keeps the manual form closed while a session is paused", () => {
    scanSession.data = session("paused");

    renderRow();

    expect(
      screen.getByRole("button", { name: "Receive stock" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Scan receiving" }),
    ).toBeEnabled();
  });

  it("offers the manual form once no session is open", () => {
    scanSession.data = session("finished");

    renderRow();

    expect(screen.getByRole("button", { name: "Receive stock" })).toBeEnabled();
  });

  it.each([
    ["paused", "paused" as const, false],
    ["finished", "finished" as const, false],
    ["no", null, true],
  ])("leaves the main button to the notice: %s session", (_, status, leads) => {
    scanSession.data = status && session(status);

    renderRow();

    const scan = screen.getByRole("button", { name: "Scan receiving" });
    expect(scan.classList.contains("bg-primary-700")).toBe(leads);
  });
});

describe("DocumentHeaderActions on a dispatch with goods picked", () => {
  const dispatch = warehouseDocument({
    id: "d2",
    number: "OUT/2026/008",
    type: "OUT",
    status: "CONFIRMED",
    lines: [documentLine({ id: "l1", quantity: "2", done_quantity: "2" })],
  });

  const renderRow = () => {
    canWrite = true;
    enabled.modules = [];
    renderWithProviders(<HeaderActions doc={dispatch} />);
  };
  const button = (key: string) =>
    screen.queryByRole("button", { name: tFor("warehouse")(key) });

  it("offers no picking once the picking scan has finished", () => {
    scanSession.data = session("finished");

    renderRow();

    expect(button("picking.start_picking")).not.toBeInTheDocument();
    expect(button("actions.executePick")).not.toBeInTheDocument();
  });

  it("keeps both while no scan has run over it", () => {
    scanSession.data = null;

    renderRow();

    expect(button("picking.start_picking")).toBeInTheDocument();
    expect(button("actions.executePick")).toBeInTheDocument();
  });
});

describe("DocumentHeaderActions on an empty receipt, without manage", () => {
  beforeEach(() => {
    canWrite = true;
    canManage = false;
    enabled.modules = [];
    useAuthStore.setState({ user: { id: "user-me" } as User });
  });

  const cancelButton = (
    overrides: Partial<WarehouseDocument>,
    done: number,
  ) => {
    renderWithProviders(
      <HeaderActions
        doc={warehouseDocument({
          type: "IN",
          status: "CONFIRMED",
          created_by: "user-other",
          confirmed_by: "user-other",
          lines: [documentLine({ done_quantity: String(done) })],
          ...overrides,
        })}
      />,
    );
    return screen.getByRole("button", { name: "Cancel document" });
  };

  it.each(["created_by", "confirmed_by"] as const)(
    "lets the member named in %s cancel it",
    (field) => {
      expect(cancelButton({ [field]: "user-me" }, 0)).toBeEnabled();
    },
  );

  it("keeps another member's receipt a manager's to cancel", () => {
    expect(cancelButton({}, 0)).toBeDisabled();
  });

  it("keeps a receipt with something counted a manager's to cancel", () => {
    expect(cancelButton({ created_by: "user-me" }, 1)).toBeDisabled();
  });
});

describe("DocumentHeaderActions on a phone", () => {
  const confirmed = { status: "CONFIRMED" } as const;

  beforeEach(() => {
    mockPhoneViewport();
    canWrite = true;
    canManage = true;
    enabled.modules = [];
    scanSession.data = null;
  });

  /** The words in the bar, left to right; nothing where there is no bar. */
  const barOf = (doc: Partial<WarehouseDocument>) => {
    renderWithProviders(
      <HeaderActions
        doc={warehouseDocument({
          lines: [documentLine({ id: "l1", quantity: "2" })],
          ...doc,
        })}
      />,
    );
    const bar = screen.queryByRole("region", { name: "Actions" });
    return bar
      ? within(bar)
          .getAllByRole("button")
          .map((button) => button.textContent)
      : [];
  };

  it.each([
    [
      "a draft receipt",
      { type: "IN", status: "DRAFT" },
      ["Edit", "Receive stock"],
    ],
    [
      "a draft issue",
      { type: "OUT", status: "DRAFT" },
      ["Edit", "Issue stock"],
    ],
    [
      "a receipt",
      { type: "IN", ...confirmed },
      ["Receive stock", "Scan receiving"],
    ],
    ["an issue", { type: "OUT", ...confirmed }, ["Pick items", "Scan picking"]],
    [
      "a transfer",
      { type: "INT", ...confirmed },
      ["Pick items", "Scan picking"],
    ],
    ["a scrap", { type: "SCRAP", ...confirmed }, ["Write off stock"]],
    ["a completed issue", { type: "OUT", status: "COMPLETED" }, []],
    ["a cancelled issue", { type: "OUT", status: "CANCELLED" }, []],
  ] as [string, Partial<WarehouseDocument>, string[]][])(
    "offers what is due on %s",
    (_, doc, expected) => {
      expect(barOf(doc)).toEqual(expected);
    },
  );

  it("goes on with an open scan session before anything else", () => {
    scanSession.data = session("active");
    expect(barOf({ type: "IN", ...confirmed })).toEqual(["Continue (1/1)"]);
    expect(
      screen.queryByRole("button", { name: "Scan receiving" }),
    ).not.toBeInTheDocument();
  });

  it("asks to post what a finished session moved, not to scan it again", () => {
    scanSession.data = session("finished");
    expect(barOf({ type: "INT", ...confirmed })).toEqual([
      "Complete and post stock",
    ]);
  });

  it.each(["IN", "SCRAP"] as const)(
    "has nothing due on a document of type %s while an approval is awaited",
    (type) => {
      renderWithProviders(
        <HeaderActions
          hasPendingApproval
          doc={warehouseDocument({ type, ...confirmed })}
        />,
      );
      expect(
        screen.queryByRole("region", { name: "Actions" }),
      ).not.toBeInTheDocument();
    },
  );
});
