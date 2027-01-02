import { act, useState, type ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  type InitialEntry,
} from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import {
  PageHeaderContext,
  type PageHeaderData,
} from "@/hooks/useModulePageHeader";
import DocumentDetailPage from "./DocumentDetailPage";
import { RouteFreshAtPath } from "@/App";
import * as documentHooks from "@/modules/warehouse/hooks/useDocuments";
import * as documentApprovalHooks from "@/modules/warehouse/hooks/useDocumentApproval";
import * as profileHooks from "@/modules/warehouse/hooks/useDocumentProfile";
import * as scanSessionHooks from "@/modules/warehouse/hooks/useDocumentScanSession";
import type { DocumentScanSession } from "@/modules/warehouse/hooks/useDocumentScanSession";
import * as partnerHooks from "@/modules/partners/hooks/usePartners";
import { serveLocations } from "@/test/serveLocations";
import { SAME_NAMED_SHELVES } from "@/test/factories/sameNamedShelves";
import * as modulesCtx from "@/contexts/ModulesContext";
import type { WarehouseDocument } from "@/modules/warehouse/types";
import type { ApprovalRequest } from "@/modules/approvals/api/approvals";
import { withLanguage } from "@/test/mocks/i18n";
import { documentLine } from "@/test/factories/documents";
import { warehouseDocument } from "@/test/factories/documents";
import { formatDateTime } from "@/utils/formatters";

// Both layouts at once: these tests hold the table and the cards to the
// same content, and each screen shows one of the two.
vi.mock("@/components/ui/TableOrCards", () => ({
  TableOrCards: (p: { table: ReactNode; cards: ReactNode }) => (
    <>
      {p.cards}
      {p.table}
    </>
  ),
}));

const workflowMutations = vi.hoisted(() => ({
  confirm: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  delete: vi.fn(),
  approve: vi.fn(),
  requestApproval: vi.fn(),
  reject: vi.fn(),
}));

const DUPLICATE_MUTATION = {
  mutate: vi.fn(),
  mutateAsync: vi.fn(),
  isPending: false,
};

const slotSpy = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const mockAuthState = {
  user: { role: "admin", is_superuser: false },
  isAuthenticated: true,
  isLoading: false,
};

vi.mock("@/store/authStore", () => ({
  useAuthStore: (selector?: (s: typeof mockAuthState) => unknown) =>
    selector ? selector(mockAuthState) : mockAuthState,
}));

// Mock the leaf, not the composition: useDocumentCurrency stays real so the
// page is rendered with the resolution chain it actually runs in production.
// Stubbing useDocumentCurrency itself hid the organization fallback and let
// the test claim amounts render unsigned when they never do.
vi.mock("@/hooks/useOrganizationCurrency", () => ({
  useOrganizationCurrency: () => "PLN",
}));

// The windows an address hash opens, reduced to what the page hands them: the
// ways they close.
vi.mock("@/modules/warehouse/components/DocumentFormModal", () => ({
  default: (p: { onClose: () => void }) => (
    <div role="dialog" aria-label="Edit form">
      <button onClick={p.onClose}>Close</button>
    </div>
  ),
}));

interface FloorWindow {
  onClose: (completed?: boolean) => void;
  onRequestApproval?: () => void;
  onPack?: () => void;
}

const floorWindow = vi.hoisted(
  () => (name: string) =>
    function FloorWindowStub(p: FloorWindow) {
      return (
        <div role="dialog" aria-label={name}>
          <button onClick={() => p.onClose()}>Close</button>
          <button onClick={() => p.onClose(true)}>Finish</button>
          <button onClick={p.onRequestApproval}>Ask for approval</button>
          <button onClick={p.onPack}>Pack</button>
        </div>
      );
    },
);

vi.mock("@/modules/warehouse/components/picking/WmsPickingView", () => ({
  default: floorWindow("Picking"),
}));

vi.mock("@/modules/warehouse/components/receiving/WmsReceivingView", () => ({
  default: floorWindow("Receiving"),
}));

vi.mock("@/modules/warehouse/hooks/useDocuments", () => ({
  useDocument: vi.fn(),
  useDocumentCorrections: vi.fn(() => ({ data: [] })),
  useUpdateDocument: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useDocumentWorkflow: vi.fn(() => ({
    confirmDocument: { mutate: workflowMutations.confirm, isPending: false },
    postDocumentNow: { mutate: vi.fn(), isPending: false },
    completeDocument: { mutate: workflowMutations.complete, isPending: false },
    cancelDocument: { mutate: workflowMutations.cancel, isPending: false },
    deleteDocument: { mutate: workflowMutations.delete, isPending: false },
    undoDocument: { mutate: vi.fn(), isPending: false },
    isSavingDraft: false,
    isTransitionPending: false,
  })),
  useDuplicateDocument: () => DUPLICATE_MUTATION,
  useSetLineTarget: () => ({ mutate: vi.fn(), isPending: false }),
  useSetDocumentMetaData: () => ({ mutateAsync: vi.fn() }),
  useCreateCorrection: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/modules/shared/hooks/useUoms", () => ({
  useFlatUoms: vi.fn(() => []),
}));

vi.mock("@/modules/partners/hooks/usePartners", () => ({
  usePartners: vi.fn(),
  usePartner: vi.fn(() => ({ data: undefined, isError: false })),
}));

vi.mock("@/modules/warehouse/hooks/useExtraCosts", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/modules/warehouse/hooks/useExtraCosts")
  >()),
  useExtraCosts: vi.fn(() => ({
    data: { editable: false, costs: [], variances: [] },
  })),
}));

vi.mock("@/modules/warehouse/hooks/useDocumentApproval", () => ({
  useApproveDocument: vi.fn(() => ({
    mutateAsync: workflowMutations.approve,
    isPending: false,
  })),
  useRequestDocumentApproval: vi.fn(() => ({
    mutateAsync: workflowMutations.requestApproval,
    isPending: false,
  })),
  useRejectDocument: vi.fn(() => ({
    mutateAsync: workflowMutations.reject,
    isPending: false,
  })),
  useDocumentApproval: vi.fn(() => ({ data: null })),
  // The rule itself is the backend's; the page only reads its answer, so the
  // dialog's wording is exercised by handing the page that answer.
  useDocumentApprovalRequirement: vi.fn(() => ({
    data: { approval_required: false, workflow_configured: false },
  })),
}));

// The confirm sentence is threshold-aware, so the page reads the profile.
// Unmocked it would fetch, and the fetch would trip the console gate on
// every test in this file.
vi.mock("@/modules/warehouse/hooks/useDocumentProfile", () => ({
  useDocumentProfile: vi.fn(() => ({ data: undefined })),
}));

// The page reads it through this module: with the hook unmocked the render
// would ask the API two questions no handler in this file answers.
vi.mock("@/modules/warehouse/hooks/useDocumentScanSession", () => ({
  useDocumentScanSession: vi.fn(() => ({ data: undefined })),
}));

vi.mock("@/components/Slot", () => ({
  // Named per slot: the page renders more than one now, and a stub that
  // answers to every name made the second one look like a duplicate of the
  // first.
  TypedSlot: (props: unknown) => {
    slotSpy(props);
    const { name } = props as { name: string };
    return <div data-testid={`slot-${name}`} />;
  },
}));

// The page reads useModules to gate the
// approvals data fetch and the approvals slot link.
// Mock it so the page renders without a ModulesProvider — the real hook
// throws "useModules must be used within a ModulesProvider" otherwise.
vi.mock("@/contexts/ModulesContext", async () => {
  const actual = await vi.importActual<typeof modulesCtx>(
    "@/contexts/ModulesContext",
  );
  return {
    ...actual,
    useModules: () => ({
      enabledModules: ["warehouse", "approvals"],
      isModuleEnabled: (name: string) =>
        ["warehouse", "approvals"].includes(name),
      isLoading: false,
      refreshModules: vi.fn(),
    }),
  };
});

function ShellWrapper({ children }: { children: ReactNode }) {
  const [headerData, setHeaderData] = useState<PageHeaderData>({});

  return (
    <PageHeaderContext.Provider
      value={{ data: headerData, setHeader: setHeaderData }}
    >
      {headerData.backTo && <a href={headerData.backTo}>Back</a>}
      {headerData.title && <h1>{headerData.title}</h1>}
      <p data-testid="header-subtitle">{headerData.subtitle}</p>
      {headerData.statusBadge}
      {headerData.actions}
      {children}
    </PageHeaderContext.Provider>
  );
}

/** The address as the reader sees it, and the way back from it. */
function AddressBar() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <p data-testid="address">{pathname + search + hash}</p>
      <button onClick={() => navigate(-1)}>Browser back</button>
    </>
  );
}

function pageTree(
  client: QueryClient,
  path: InitialEntry = "/warehouse/documents/doc-1",
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/warehouse", path]} initialIndex={1}>
        <AddressBar />
        <Routes>
          <Route path="/warehouse" element={null} />
          <Route
            path="/warehouse/documents/:id"
            element={
              <ShellWrapper>
                <DocumentDetailPage />
              </ShellWrapper>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

async function renderWithRoute(path?: InitialEntry) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(pageTree(client, path));
  });
  return { view, client };
}

function buildDocument(
  overrides: Partial<WarehouseDocument> = {},
): WarehouseDocument {
  return warehouseDocument({
    id: "doc-1",
    organization_id: "org-1",
    type: "INT",
    number: "MM/2026/001",
    status: "DRAFT",
    partner_id: "partner-1",
    source_location_id: "loc-1",
    target_location_id: "loc-2",
    scheduled_date: "2026-04-15",
    notes: "Move stock to staging",
    external_reference: "MOVE-1",
    lines: [
      documentLine({
        id: "line-1",
        document_id: "doc-1",
        item_id: null,
        product_template_id: null,
        name: "Widget",
        brand: null,
        barcode: null,
        quantity: "1",
        batch_number: null,
        expiry_date: null,
        notes: null,
        line_number: 1,
      }),
    ],
    created_by: "user-1",
    confirmed_by: null,
    created_at: "2026-04-01T10:00:00Z",
    updated_at: "2026-04-01T10:00:00Z",
    confirmed_at: null,
    completed_at: null,
    ...overrides,
  });
}

/** The request an approver sent back — the one the card must not restate
 * once the document has moved on from the draft it left behind. */
function rejectedRequest(): ApprovalRequest {
  return {
    id: "req-1",
    organization_id: "org-1",
    workflow_id: "wf-1",
    target_type: "document",
    target_id: "doc-1",
    status: "REJECTED",
    current_stage: 1,
    total_stages: 1,
    created_by: "user-1",
    created_by_name: "Alice",
    meta_data: null,
    workflow_stages: [],
    decisions: [
      {
        id: "d-1",
        stage_order: 1,
        approver_id: "u-2",
        approver_name: "Bob Manager",
        status: "REJECTED",
        notes: "too expensive",
        decided_at: "2026-10-10T09:00:00Z",
        created_at: "2026-10-10T09:00:00Z",
      },
    ],
    created_at: "2026-10-10T08:00:00Z",
  };
}

/** The approvals slot's props, whichever order the page renders slots in. */
function approvalSlotProps() {
  const calls = slotSpy.mock.calls
    .map((call) => call[0] as unknown as { name: string })
    .filter((props) => props.name === "approval_status_badge");
  return calls[calls.length - 1];
}

let locationRequests: URLSearchParams[] = [];

/** The page reads this document, already loaded; overrides shape a failed
 * refresh of it without a second unchecked cast in every test. */
function documentAnswer(
  data: WarehouseDocument,
  overrides: Partial<ReturnType<typeof documentHooks.useDocument>> = {},
) {
  return {
    data,
    isLoading: false,
    ...overrides,
  } as unknown as ReturnType<typeof documentHooks.useDocument>;
}

function showDocument(
  data: WarehouseDocument,
  overrides: Partial<ReturnType<typeof documentHooks.useDocument>> = {},
) {
  vi.mocked(documentHooks.useDocument).mockReturnValue(
    documentAnswer(data, overrides),
  );
}

/** The session the page's scan notice reads, shaped once for every test. */
function showScanSession(data: DocumentScanSession | undefined) {
  vi.mocked(scanSessionHooks.useDocumentScanSession).mockReturnValue({
    data,
  } as unknown as ReturnType<typeof scanSessionHooks.useDocumentScanSession>);
}

/** The note save the page calls on blur, shaped once for every test. */
function showUpdateDocument(mutate: ReturnType<typeof vi.fn>) {
  vi.mocked(documentHooks.useUpdateDocument).mockReturnValue({
    mutate,
    isPending: false,
  } as unknown as ReturnType<typeof documentHooks.useUpdateDocument>);
}

describe("DocumentDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(documentHooks.useDocumentWorkflow).mockReturnValue({
      confirmDocument: { mutate: workflowMutations.confirm, isPending: false },
      postDocumentNow: { mutate: vi.fn(), isPending: false },
      completeDocument: {
        mutate: workflowMutations.complete,
        isPending: false,
      },
      cancelDocument: { mutate: workflowMutations.cancel, isPending: false },
      deleteDocument: { mutate: workflowMutations.delete, isPending: false },
      undoDocument: { mutate: vi.fn(), isPending: false },
      isSavingDraft: false,
      isTransitionPending: false,
    } as unknown as ReturnType<typeof documentHooks.useDocumentWorkflow>);

    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: null,
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);
    vi.mocked(
      documentApprovalHooks.useDocumentApprovalRequirement,
    ).mockReturnValue({
      data: { approval_required: false, workflow_configured: false },
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApprovalRequirement
    >);
    vi.mocked(profileHooks.useDocumentProfile).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof profileHooks.useDocumentProfile>);
    showScanSession(undefined);
    showDocument(buildDocument());
    vi.mocked(partnerHooks.usePartners).mockReturnValue({
      data: {
        items: [
          {
            id: "partner-1",
            name: "ACME Supplies",
          },
        ],
        total: 1,
      },
    } as unknown as ReturnType<typeof partnerHooks.usePartners>);
    // The page names the two places the document stands between, by id.
    locationRequests = serveLocations([
      { id: "loc-1", name: "Receiving" },
      { id: "loc-2", name: "Staging Zone" },
      ...Array.from({ length: 300 }, (_, i) => ({
        id: `shelf-${i}`,
        name: `Shelf ${i}`,
      })),
    ]);
  });

  it("links a written-off quarantine hold to the write-off that settled it", async () => {
    showDocument(
      buildDocument({
        type: "IN",
        status: "COMPLETED",
        write_offs: [
          {
            id: "scrap-1",
            number: "SCR/2026/001",
            type: "SCRAP",
            status: "COMPLETED",
            created_at: "2026-09-01T16:36:00Z",
            reason_code: "DAMAGED",
          },
        ],
      }),
    );

    await renderWithRoute();

    expect(
      screen.getByRole("heading", { name: "Write-offs" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "SCR/2026/001" })).toHaveAttribute(
      "href",
      "/warehouse/documents/scrap-1",
    );
  });

  it("shows the missing partner tax ID as a warning with a link to the partner", async () => {
    showDocument(
      buildDocument({
        partner_snapshot: { name: "ACME Supplies", tax_id: null },
        partner_tax_id_warning: true,
      }),
    );

    await renderWithRoute();

    expect(screen.getByRole("status")).toHaveTextContent(
      "ACME Supplies has no tax ID",
    );
    expect(
      screen.getByRole("link", { name: "Open the partner" }),
    ).toHaveAttribute("href", "/partners?edit=partner-1");
    // Let the place lookups the page starts settle before the test ends.
    expect(await screen.findByText("Receiving")).toBeInTheDocument();
  });

  it("shows partner, source, target, and scheduled date metadata", async () => {
    await renderWithRoute();

    expect(screen.getByText("MM/2026/001")).toBeInTheDocument();
    expect(screen.getByText("ACME Supplies")).toBeInTheDocument();
    expect(await screen.findByText("Receiving")).toBeInTheDocument();
    expect(await screen.findByText("Staging Zone")).toBeInTheDocument();
    // The places are named by id: the organization's other shelves are not
    // downloaded to find them.
    const naming = locationRequests.filter((asked) => asked.has("ids"));
    expect(naming.flatMap((asked) => asked.getAll("ids")).sort()).toEqual([
      "loc-1",
      "loc-2",
    ]);
    expect(
      locationRequests.every((asked) => Number(asked.get("limit")) <= 100),
    ).toBe(true);
    // scheduled_date formatted with toLocaleDateString — verify it contains the day
    expect(document.body.textContent).toMatch(
      /Apr.*15|15.*Apr|4.15.2026|15\.4\.2026|15.*kwi|kwi.*15/,
    );
  });

  it("says the partners could not be loaded instead of leaving the picker empty", async () => {
    vi.mocked(partnerHooks.usePartners).mockReturnValue({
      data: undefined,
      isError: true,
      error: new Error("boom"),
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof partnerHooks.usePartners>);

    await renderWithRoute();

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /try again/i }),
    ).toBeInTheDocument();
  });

  it("renders scheduled_date as a day, with no hour attached", async () => {
    // `scheduled_date` is a DATE column — a calendar day, not an instant.
    // Printed through the timestamp formatter it read "Apr 15, 2026, 12:00 AM":
    // midnight, an hour nobody schedules and one that only exists in UTC.
    await renderWithRoute();

    expect(screen.getByText("Apr 15, 2026")).toBeInTheDocument();
  });

  it("renders the approvals slot with the atomic document approve adapter", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "CONFIRMED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(
      screen.getByTestId("slot-approval_status_badge"),
    ).toBeInTheDocument();
    const props = approvalSlotProps() as unknown as {
      name: string;
      data: {
        targetType: string;
        targetId: string;
        onApprove: (requestId: string) => Promise<void>;
      };
    };
    expect(props.name).toBe("approval_status_badge");
    expect(props.data.targetType).toBe("document");
    expect(props.data.targetId).toBe("doc-1");

    await props.data.onApprove("request-1");
    expect(workflowMutations.approve).toHaveBeenCalledWith({ docId: "doc-1" });
  });

  it("shows no card around an approvals slot that has nothing to say", async () => {
    // A confirmed document with no request: the approvals module renders
    // nothing, and the frame must not stand there empty.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "CONFIRMED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const slot = screen.getByTestId("slot-approval_status_badge");
    expect(slot.closest("[hidden]")).not.toBeNull();
  });

  it("keeps the card while a request waits, for the queue link it carries", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "PENDING_APPROVAL" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const slot = screen.getByTestId("slot-approval_status_badge");
    expect(slot.closest("[hidden]")).toBeNull();
  });

  it.each([
    [{ product: "Rice", quantity: 8, unit: "pcs" }, "Rice · 8 pcs."],
    [{ product: "Rice" }, "Rice"],
  ])(
    "says on a receipt that takes no count yet that the count which opened it was not saved",
    async (unsavedCount, counted) => {
      const notice = `Your count (${counted}) was not saved, because this receipt is waiting for approval. Once it is approved, count the whole delivery from the start.`;
      const unconfirmed = `Your count (${counted}) was not saved, because this receipt could not be confirmed. Once it is confirmed, count the whole delivery from the start.`;
      const show = async (
        status: "PENDING_APPROVAL" | "DRAFT" | "CONFIRMED",
      ) => {
        vi.mocked(documentHooks.useDocument).mockReturnValue({
          data: buildDocument({ status }),
          isLoading: false,
        } as ReturnType<typeof documentHooks.useDocument>);
        const { view } = await renderWithRoute({
          pathname: "/warehouse/documents/doc-1",
          state: { unsavedCount },
        });
        return view;
      };

      const waiting = await show("PENDING_APPROVAL");
      expect(screen.getByText(notice)).toBeInTheDocument();
      waiting.unmount();

      const refused = await show("DRAFT");
      expect(screen.getByText(unconfirmed)).toBeInTheDocument();
      refused.unmount();

      await show("CONFIRMED");
      expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument();
    },
  );

  it("says why a receipt with no price waits for approval", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "PENDING_APPROVAL" }),
      isLoading: false,
    } as ReturnType<typeof documentHooks.useDocument>);
    type Requirement = ReturnType<
      typeof documentApprovalHooks.useDocumentApprovalRequirement
    >;
    const unpriced: Partial<Requirement> = {
      data: {
        approval_required: true,
        value_unknown: true,
        workflow_configured: true,
        approval_solvable: true,
      },
    };
    vi.mocked(
      documentApprovalHooks.useDocumentApprovalRequirement,
    ).mockReturnValue(unpriced as Requirement);

    await renderWithRoute();

    expect(screen.getByText(/No line has a price/)).toBeInTheDocument();
  });

  it("routes request-approval through the document endpoint adapter", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "CONFIRMED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const props = approvalSlotProps() as unknown as {
      data: {
        onRequest: () => Promise<void>;
        onReject: (requestId: string, notes: string) => Promise<void>;
      };
    };

    await props.data.onRequest();
    expect(workflowMutations.requestApproval).toHaveBeenCalledWith({
      docId: "doc-1",
    });

    await props.data.onReject("request-1", "wrong quantities");
    expect(workflowMutations.reject).toHaveBeenCalledWith({
      docId: "doc-1",
      notes: "wrong quantities",
    });
  });

  it("hands the slot the document's own approval request", async () => {
    // The request on the document — the one GET /approvals/documents/{id}/approval
    // answers with even for a viewer the scoped request list blinds. The
    // slot must receive it instead of guessing from that list.
    const documentRequest = {
      id: "req-1",
      organization_id: "org-1",
      workflow_id: "wf-1",
      target_type: "document",
      target_id: "doc-1",
      status: "PENDING",
      current_stage: 1,
      total_stages: 1,
      created_by: "manager-1",
      created_by_name: "Manager",
      meta_data: null,
      workflow_stages: [
        { order: 1, role: "manager", label: "Manager", approver_user_ids: [] },
      ],
      decisions: [],
      created_at: "2026-04-01T10:00:00Z",
      viewer_can_decide: false,
    };
    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: documentRequest,
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "PENDING_APPROVAL" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const props = approvalSlotProps() as unknown as {
      data: { approval: unknown };
    };
    expect(props.data.approval).toEqual(documentRequest);
  });

  it("shows the failed approval read with a retry, not a card that offers a request", async () => {
    // A failed read is not "there is no request": the card would offer Request
    // Approval over a document that is already waiting.
    const refetch = vi.fn();
    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: undefined,
      isError: true,
      error: new Error("Request failed with status code 500"),
      refetch,
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "PENDING_APPROVAL" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(
      screen.queryByTestId("slot-approval_status_badge"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the rejection off a document reworked and confirmed again", async () => {
    // The rejection left a draft; the reader edited it, brought the value
    // under the threshold and confirmed again — no approval was needed, so
    // the header now says CONFIRMED while the only request on the document
    // is still the rejected one. The banner and the panel do not restate it, so
    // one status shows at a time and no "edit and re-submit" is offered on a
    // document that is already confirmed.
    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: rejectedRequest(),
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "CONFIRMED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(
      screen.queryByTestId("approval-rejected-banner"),
    ).not.toBeInTheDocument();
    const props = approvalSlotProps() as unknown as {
      data: { approval: unknown };
    };
    expect(props.data.approval).toBeNull();
  });

  it("still speaks the rejection on the draft it left behind", async () => {
    // The rejected draft is where the rejection is the present: the banner
    // is the next step there, and nothing may quiet it.
    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: rejectedRequest(),
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);

    await renderWithRoute();

    expect(screen.getByTestId("approval-rejected-banner")).toBeInTheDocument();
  });

  it("names what requesting approval does on a confirmed document", async () => {
    // A confirmed document goes back to the approval queue when its
    // approval is requested — the card must say so before the click.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "CONFIRMED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const props = approvalSlotProps() as unknown as {
      data: { requestConsequence?: string };
    };
    expect(props.data.requestConsequence).toBeTruthy();
  });

  it("names no consequence when the document already awaits approval", async () => {
    // Re-requesting on a parked document changes nothing about the
    // document — its state is the one the request would move it to.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "PENDING_APPROVAL" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const props = approvalSlotProps() as unknown as {
      data: { requestConsequence?: string };
    };
    expect(props.data.requestConsequence).toBeUndefined();
  });
  it.each(["COMPLETED", "CANCELLED"] as const)(
    "does not render the approvals slot for terminal status %s",
    async (status) => {
      vi.mocked(documentHooks.useDocument).mockReturnValue({
        data: buildDocument({ status }),
        isLoading: false,
      } as unknown as ReturnType<typeof documentHooks.useDocument>);

      await renderWithRoute();

      expect(
        screen.queryByTestId("slot-approval_status_badge"),
      ).not.toBeInTheDocument();
    },
  );

  it("offers Undo on a completed receipt and asks before writing the reversal", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ type: "IN", status: "COMPLETED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    await userEvent.click(screen.getByRole("button", { name: "Undo receipt" }));
    expect(screen.getByText("Undo this document?")).toBeInTheDocument();
  });

  it("offers no Undo on a receipt that booked nothing", async () => {
    showDocument(
      buildDocument({
        type: "IN",
        status: "COMPLETED",
        lines: [documentLine({ done_quantity: "0" })],
      }),
    );

    await renderWithRoute();

    expect(
      screen.queryByRole("button", { name: "Undo receipt" }),
    ).not.toBeInTheDocument();
  });

  it("does not render the approvals slot for a draft", async () => {
    await renderWithRoute();
    expect(
      screen.queryByTestId("slot-approval_status_badge"),
    ).not.toBeInTheDocument();
  });

  it("offers no posting on a draft whose approval check failed, and says so", async () => {
    // A failed read is not "none needed": the press would promise a posting
    // the server may turn into a request for approval.
    const refetch = vi.fn();
    type Requirement = ReturnType<
      typeof documentApprovalHooks.useDocumentApprovalRequirement
    >;
    const failedRead: Partial<Requirement> = {
      data: undefined,
      errorUpdateCount: 1,
      error: new Error("Request failed with status code 500"),
      refetch,
    };
    vi.mocked(
      documentApprovalHooks.useDocumentApprovalRequirement,
    ).mockReturnValue(failedRead as Requirement);

    await renderWithRoute();

    expect(screen.getByRole("button", { name: "Move stock" })).toBeDisabled();
    expect(
      screen.getByText("Could not check whether this document needs approval."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("says on the page how far an open scanning session got, and offers to continue or discard it", async () => {
    // The session a closed sheet left behind is named up front, not only in the
    // refusal at the last click, by which time the reader has filled in a form over it.
    showScanSession({
      kind: "receiving",
      id: "session-1",
      status: "active",
      started_at: "2026-10-11T08:00:00Z",
      assigned_to: "user-1",
      doneLines: 1,
      totalLines: 2,
      assigned_to_name: "Picker",
      deliveries: [],
      skippedLines: 0,
      nothingCounted: false,
      shortLines: [],
    });
    showDocument(
      buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
    );

    await renderWithRoute();

    expect(screen.getByTestId("open-scan-session-notice")).toHaveTextContent(
      "lines received: 1/2",
    );
    expect(
      screen.getByRole("button", { name: "Continue (1/2)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Discard scans" }),
    ).toBeInTheDocument();
  });

  it("counts a handled exception in the summary, matching the session banner, and blocks the manual form", async () => {
    showScanSession({
      kind: "receiving",
      id: "session-1",
      status: "paused",
      started_at: "2026-10-11T08:00:00Z",
      assigned_to: "user-1",
      doneLines: 1,
      totalLines: 3,
      assigned_to_name: "Picker",
      deliveries: [],
      skippedLines: 0,
      nothingCounted: false,
      shortLines: [],
    });
    const pcs = { id: "u-pcs", symbol: "pcs", name: "pieces", rounding: "1" };
    showDocument(
      buildDocument({
        type: "IN",
        number: "IN/2026/007",
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            item_id: "item-milk",
            product_template_id: "item-milk",
            name: "UHT Milk 3.2%",
            quantity: "10",
            expected_quantity: "10",
            done_quantity: "7",
            discrepancy_code: "SHORTAGE",
            uom: pcs,
            line_number: 1,
          }),
          documentLine({
            id: "line-2",
            document_id: "doc-1",
            item_id: "item-yoghurt",
            product_template_id: "item-yoghurt",
            name: "Natural Yoghurt 400g",
            quantity: "6",
            expected_quantity: "6",
            done_quantity: "0",
            uom: pcs,
            line_number: 2,
          }),
          documentLine({
            id: "line-3",
            document_id: "doc-1",
            item_id: "item-butter",
            product_template_id: "item-butter",
            name: "Butter Extra 82%",
            quantity: "4",
            expected_quantity: "4",
            done_quantity: "0",
            uom: pcs,
            line_number: 3,
          }),
        ],
      }),
    );

    await renderWithRoute("/warehouse/documents/doc-1#execute");

    expect(screen.getByTestId("open-scan-session-notice")).toHaveTextContent(
      "lines received: 1/3",
    );
    expect(
      screen.getByText(/Lines handled 1\/3 · Exception: 1/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Receive stock" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("heading", { name: "Receive stock" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["receiving", "IN"],
    ["picking", "INT"],
  ] as const)(
    "names a finished %s scan that booked nothing, and completes the document in one step",
    async (kind, type) => {
      // Leaving the summary by the back arrow or a closed tab leaves every line done
      // and nothing booked, so the page says so and offers a way to finish it.
      showScanSession({
        kind,
        id: "session-1",
        status: "finished",
        started_at: "2026-10-11T08:00:00Z",
        assigned_to: "user-1",
        doneLines: 0,
        totalLines: 1,
        assigned_to_name: "Picker",
        deliveries: [],
        skippedLines: 0,
        nothingCounted: false,
        shortLines: [],
      });
      showDocument(
        buildDocument({
          type,
          status: "CONFIRMED",
          confirmed_at: "2026-04-01T11:00:00Z",
        }),
      );

      await renderWithRoute();

      expect(screen.getByText(/no stock is booked yet/)).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Complete and post stock" }),
      );

      expect(workflowMutations.complete).toHaveBeenCalledWith(
        { id: "doc-1", data: undefined },
        expect.anything(),
      );
    },
  );

  it("says nothing about a session the document does not have", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(
      screen.queryByTestId("open-scan-session-notice"),
    ).not.toBeInTheDocument();
  });

  it("shows an execution section with line status counts", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            item_id: null,
            product_template_id: null,
            name: "Widget",
            brand: null,
            barcode: null,
            quantity: "5",
            expected_quantity: "5",
            done_quantity: "3",
            discrepancy_code: "SHORTAGE",
            batch_number: null,
            expiry_date: null,
            notes: null,
            line_number: 1,
          }),
          documentLine({
            id: "line-2",
            document_id: "doc-1",
            item_id: null,
            product_template_id: null,
            name: "Cable",
            brand: null,
            barcode: null,
            quantity: "2",
            expected_quantity: "2",
            done_quantity: "2",
            batch_number: null,
            expiry_date: null,
            notes: null,
            line_number: 2,
          }),
        ],
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const snapshot = within(
      screen.getByTestId("document-operational-snapshot"),
    );

    expect(screen.getByText("Execution summary")).toBeInTheDocument();
    expect(snapshot.getByText("Pending")).toBeInTheDocument();
    expect(snapshot.getByText("Partial")).toBeInTheDocument();
    expect(snapshot.getByText("Exception")).toBeInTheDocument();
    expect(snapshot.getByText("Done")).toBeInTheDocument();
    expect(snapshot.getAllByText("1")).toHaveLength(2);
    expect(snapshot.getAllByText("0")).toHaveLength(2);
    // the headline names both counts, because the tiles beside it
    // count lines and the progress counts the summed quantity.
    expect(
      screen.getByText("Lines handled 2/2 · Exception: 1 · quantity 5/7"),
    ).toBeInTheDocument();
  });

  it("shows line notes in the lines table when present", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            item_id: null,
            product_template_id: null,
            name: "Widget",
            brand: null,
            barcode: null,
            quantity: "1",
            batch_number: null,
            expiry_date: null,
            notes: "Handle with care",
            line_number: 1,
          }),
        ],
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    // The lines render twice — a table from `sm` up, cards below it —
    // so scope the assertion to the table branch.
    const linesTable = screen.getByRole("table");
    expect(
      within(linesTable).getByText("Handle with care"),
    ).toBeInTheDocument();
  });

  it("shows every stock-take difference, including those the history row leaves to the count", async () => {
    // The history row names the first two products and counts the rest. The
    // document it links to is where the reader sees every difference, so a
    // three-line count must not hide the third product's number there.
    showDocument(
      buildDocument({
        type: "ADJUSTMENT",
        number: "ADJ/2026/001",
        status: "COMPLETED",
        stock_already_applied: true,
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            name: "Packing tape",
            quantity: "-1",
            expected_quantity: "-1",
            done_quantity: "-1",
            uom: { id: "u1", symbol: "pcs", name: "Piece", rounding: "1" },
            line_number: 1,
          }),
          documentLine({
            id: "line-2",
            document_id: "doc-1",
            name: "Coffee beans",
            quantity: "-28",
            expected_quantity: "-28",
            done_quantity: "-28",
            uom: { id: "u2", symbol: "g", name: "Gram", rounding: "0.001" },
            line_number: 2,
          }),
          documentLine({
            id: "line-3",
            document_id: "doc-1",
            name: "Stretch film",
            quantity: "3",
            expected_quantity: "3",
            done_quantity: "3",
            uom: { id: "u3", symbol: "pcs", name: "Piece", rounding: "1" },
            line_number: 3,
          }),
        ],
      }),
    );

    await renderWithRoute();

    const linesTable = screen.getByRole("table");
    const rowFor = (name: string) =>
      within(linesTable).getByText(name).closest("tr") as HTMLTableRowElement;
    const quantityOf = (name: string) => rowFor(name).cells[2];
    const unitOf = (name: string) => rowFor(name).cells[3];

    expect(quantityOf("Packing tape")).toHaveTextContent("-1");
    expect(quantityOf("Coffee beans")).toHaveTextContent("-28");
    expect(unitOf("Coffee beans")).toHaveTextContent("g");
    expect(quantityOf("Stretch film")).toHaveTextContent("3");
    // The phone cards carry the same three lines and their differences.
    expect(screen.getAllByText("Coffee beans")).toHaveLength(2);
    expect(screen.getAllByText("-28")).toHaveLength(2);
  });

  it("names the kind under a number, and not again under a draft's name", async () => {
    showDocument(buildDocument());
    const { view } = await renderWithRoute();
    expect(screen.getByTestId("header-subtitle")).toHaveTextContent("Transfer");
    view.unmount();

    // A draft has no number yet, so its title already says what it is.
    showDocument(buildDocument({ number: "DRAFT-3CB4B1BD5F1C" }));
    await renderWithRoute();
    expect(screen.getByTestId("header-subtitle")).toBeEmptyDOMElement();
  });

  it("shows draft actions and hides completion action for draft documents", async () => {
    showDocument(buildDocument({ number: "DRAFT-3CB4B1BD5F1C" }));
    await renderWithRoute();

    expect(screen.getByRole("button", { name: /Edit/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Move stock/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancel/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Delete/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Complete/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Print pick list" }),
    ).not.toBeInTheDocument();
  });

  it("offers cancel instead of delete on a draft that already has a number", async () => {
    await renderWithRoute();

    expect(
      screen.getByRole("button", { name: "Cancel document" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/i }),
    ).not.toBeInTheDocument();
  });

  it("disables execute and picking actions while an approval is pending", async () => {
    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: { id: "req-1", status: "PENDING" },
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "CONFIRMED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByRole("button", { name: /Pick items/i })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /Scan picking/i }),
    ).toBeDisabled();
  });

  it("shows completion and the way back out for confirmed documents", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(
      screen.getByRole("button", { name: /Pick items/i }),
    ).toBeInTheDocument();
    // The paper list is offered while the dispatch waits to be picked.
    expect(
      screen.getByRole("button", { name: "Print pick list" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Edit/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Confirm/i }),
    ).not.toBeInTheDocument();
    // Cancelling is what releases the reservation this document holds, so a
    // manager keeps the way out of a document that will not execute.
    expect(
      screen.getByRole("button", { name: /Cancel document/i }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /Delete/i }),
    ).not.toBeInTheDocument();
  });

  it("shows no workflow actions for completed documents", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "COMPLETED",
        confirmed_at: "2026-04-02T09:00:00Z",
        completed_at: "2026-04-03T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(
      screen.queryByRole("button", { name: /Edit/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Confirm/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Cancel/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Delete/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Complete/i }),
    ).not.toBeInTheDocument();
  });

  it("shows the shipment a completed dispatch left with", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "OUT",
        status: "COMPLETED",
        confirmed_at: "2026-04-02T09:00:00Z",
        completed_at: "2026-04-03T11:00:00Z",
        shipment: {
          carrier: "DHL",
          tracking_number: "JD0001",
          tracking_url:
            "https://www.dhl.com/global-en/home/tracking.html?tracking-id=JD0001",
          shipped_at: "2026-04-03T11:00:00Z",
          shipped_by_name: "Kamil Wiśniewski",
          package_count: 1,
        },
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);
    // A completed dispatch asks for its packages, to keep their slips.
    server.use(
      http.get("/api/v1/warehouse/documents/doc-1/packages", () =>
        HttpResponse.json({ packages: [], lines: [], editable: false }),
      ),
    );

    await renderWithRoute();

    expect(
      screen.getByRole("heading", { name: "Shipment" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Track parcel JD0001/ }),
    ).toHaveAttribute(
      "href",
      "https://www.dhl.com/global-en/home/tracking.html?tracking-id=JD0001",
    );
  });

  it("shows no shipment card on a document that never shipped", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ status: "COMPLETED" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);
    // A completed dispatch asks for its packages whether or not it shipped.
    server.use(
      http.get("/api/v1/warehouse/documents/doc-1/packages", () =>
        HttpResponse.json({ packages: [], lines: [], editable: false }),
      ),
    );

    await renderWithRoute();

    expect(
      screen.queryByRole("heading", { name: "Shipment" }),
    ).not.toBeInTheDocument();
  });

  it("names who created the document", async () => {
    // The record carried the creator's name and the header showed only the
    // date; three months later nobody could say whose document it was.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        created_by: "user-7",
        created_by_name: "Kamil Wiśniewski",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("Kamil Wiśniewski")).toBeInTheDocument();
    expect(screen.getByText("Created by")).toBeInTheDocument();
  });

  it("names the confirmer and the approver separately", async () => {
    // The approval overwrote the confirmation, so the card named the
    // approver as the one who confirmed the document. Two hands, two names.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T10:00:00Z",
        confirmed_by: "user-kamil",
        confirmed_by_name: "Kamil Wiśniewski",
        approval: {
          request_id: "req-1",
          status: "APPROVED",
          current_stage: 1,
          total_stages: 1,
          created_at: "2026-04-01T10:00:05Z",
          decisions: [
            {
              status: "APPROVED",
              decided_at: "2026-04-01T11:00:00Z",
              decided_by: "user-piotr",
              decided_by_name: "Piotr Nowak",
            },
          ],
        },
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("Confirmed by")).toBeInTheDocument();
    expect(screen.getByText("Kamil Wiśniewski")).toBeInTheDocument();
    expect(screen.getByText("Approved by")).toBeInTheDocument();
    expect(screen.getByText("Piotr Nowak")).toBeInTheDocument();
  });

  it("keeps the confirmer, the approver and the canceller apart", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CANCELLED",
        confirmed_at: "2026-04-01T10:00:00Z",
        confirmed_by: "user-kamil",
        confirmed_by_name: "Kamil Wiśniewski",
        cancelled_by: "user-anna",
        cancelled_by_name: "Anna Kowalska",
        cancelled_at: "2026-04-05T14:53:47Z",
        approval: {
          request_id: "req-1",
          status: "APPROVED",
          current_stage: 1,
          total_stages: 1,
          created_at: "2026-04-01T10:00:05Z",
          decisions: [
            {
              status: "APPROVED",
              decided_at: "2026-04-01T11:00:00Z",
              decided_by: "user-piotr",
              decided_by_name: "Piotr Nowak",
            },
          ],
        },
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("Kamil Wiśniewski")).toBeInTheDocument();
    expect(screen.getByText("Piotr Nowak")).toBeInTheDocument();
    expect(screen.getByText("Anna Kowalska")).toBeInTheDocument();
    expect(screen.getByText("Approved by")).toBeInTheDocument();
    expect(screen.getByText("Cancelled by")).toBeInTheDocument();
  });

  it("shows a cancelled status progression for cancelled documents", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CANCELLED",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const progressList = screen.getByRole("list", { name: /Status progress/i });

    expect(within(progressList).getByText("Draft")).toBeInTheDocument();
    expect(within(progressList).getByText("Cancelled")).toBeInTheDocument();
    expect(
      within(progressList).queryByText("Completed"),
    ).not.toBeInTheDocument();
  });

  it("names who cancelled the document and when", async () => {
    // A withdrawal with no author and no time is an unexplained hole in
    // the books: the card has to say who took the document out and when.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CANCELLED",
        cancelled_by: "user-9",
        cancelled_by_name: "Warehouse Manager",
        cancelled_at: "2026-04-05T14:53:47Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("Warehouse Manager")).toBeInTheDocument();
    expect(screen.getByText("Cancelled by")).toBeInTheDocument();
  });

  it("tells the reader a cancellation releases stock only when it does", async () => {
    // The reservation sentence was written for issues and shown to every
    // confirmed document — a receipt, which reserves nothing, promised a
    // return to the shelf that never happened.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "IN",
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    await userEvent.click(
      screen.getByRole("button", { name: /Cancel document/i }),
    );
    expect(screen.getByText(/This cannot be undone/i)).toBeInTheDocument();
    expect(screen.queryByText(/stock it reserved/i)).not.toBeInTheDocument();
  });

  it("keeps the reservation sentence for a document that holds one", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "OUT",
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    await userEvent.click(
      screen.getByRole("button", { name: /Cancel document/i }),
    );
    expect(screen.getByText(/stock it reserved/i)).toBeInTheDocument();
  });

  it("dates the submission rung at the submission and the confirmed rung at the approval", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        created_at: "2026-04-01T08:00:00Z",
        confirmed_at: "2026-04-01T09:00:00Z",
        confirmed_by: "u-1",
        confirmed_by_name: "Stamp Submitter",
        approval: {
          status: "APPROVED",
          created_at: "2026-04-01T09:00:00Z",
          decisions: [
            {
              status: "APPROVED",
              decided_at: "2026-04-01T10:00:00Z",
              decided_by_name: "Approval Approver",
            },
          ],
        },
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const progressList = screen.getByRole("list", { name: /Status progress/i });
    const dated = within(progressList)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "")
      .filter((text) => /2026/.test(text));
    expect(dated).toHaveLength(3);
    expect(dated[0]).toContain(formatDateTime("2026-04-01T08:00:00Z"));
    // The submission keeps its own moment and the hand that made it, and the
    // approval is dated separately at the decision's time by the approver.
    expect(dated[1]).toContain(formatDateTime("2026-04-01T09:00:00Z"));
    expect(dated[1]).toContain("Stamp Submitter");
    expect(dated[2]).toContain(formatDateTime("2026-04-01T10:00:00Z"));
    expect(dated[2]).toContain("Approval Approver");
  });

  it("shows an explicit status progression for confirmed documents", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const progressList = screen.getByRole("list", { name: /Status progress/i });

    expect(within(progressList).getByText("Draft")).toBeInTheDocument();
    expect(within(progressList).getByText("Confirmed")).toBeInTheDocument();
    expect(within(progressList).getByText("Completed")).toBeInTheDocument();
    expect(within(progressList).getAllByText(/2026/).length).toBeGreaterThan(1);
  });

  it("shows planned and done quantities when execution data is available", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            item_id: null,
            product_template_id: null,
            name: "Widget",
            brand: null,
            barcode: null,
            quantity: "8",
            expected_quantity: "8",
            done_quantity: "5",
            discrepancy_code: "SHORTAGE",
            discrepancy_reason: "Supplier short shipped 3 pcs",
            batch_number: null,
            expiry_date: null,
            notes: null,
            line_number: 1,
          }),
        ],
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("Execution summary")).toBeInTheDocument();
    expect(
      screen.getByText("1 line still needs attention. Exceptions: 1."),
    ).toBeInTheDocument();
    // summaryExceptions_one, not the base summaryExceptions — with one
    // exception the badge reads "Exception: 1".
    expect(screen.getByText("Exception: 1")).toBeInTheDocument();
    // Summary tile, table row, and the phone card branch.
    expect(screen.getAllByText("Exception")).toHaveLength(3);
    // The summary sentence prints in both variants now — the table row used
    // to carry it as a title only, and a title is gone since then; jsdom
    // renders both variants, so the sentence shows up twice.
    expect(screen.getAllByText("Done 5 / planned 8")).toHaveLength(2);
    expect(
      screen.getByText("Lines handled 1/1 · Exception: 1 · quantity 5/8"),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("Shortage: 3 · Supplier short shipped 3 pcs"),
    ).toHaveLength(2);
  });

  it("brings the execution panel into view when the header opens it", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "OUT",
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();
    // The panel mounts below a tall metadata card; on a phone it opens past
    // the fold, so the tap on "Pick items" must carry the reader to it.
    const scrolled = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    scrolled.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Pick items" }));

    expect(scrolled).toHaveBeenCalledOnce();
    // What was scrolled is the panel itself, not some other section of the
    // page that happens to mount at the same time.
    const panel = within(scrolled.mock.instances[0] as HTMLElement);
    // The sheet is named after the button that opens it.
    expect(
      panel.getByRole("heading", { name: "Pick items" }),
    ).toBeInTheDocument();
  });

  it("requires a discrepancy code for partial execution and submits it with an optional note", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            item_id: "item-1",
            product_template_id: null,
            name: "Widget",
            brand: null,
            barcode: null,
            quantity: "8",
            expected_quantity: "8",
            done_quantity: "0",
            batch_number: null,
            expiry_date: null,
            notes: null,
            line_number: 1,
          }),
        ],
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    fireEvent.click(screen.getByRole("button", { name: /Pick items/i }));

    expect(
      screen.getByRole("heading", { name: "Pick items" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Executed quantity"), {
      target: { value: "3" },
    });

    fireEvent.click(
      within(screen.getByTestId("action-bar")).getByRole("button", {
        name: "Pick items",
      }),
    );

    // The message appears both globally and next to the field.
    expect(
      screen.getAllByText(
        "Select a discrepancy code when executed quantity is lower than planned.",
      ).length,
    ).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("Discrepancy code"), {
      target: { value: "SHORTAGE" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add note" }));

    fireEvent.change(screen.getByLabelText("Discrepancy reason"), {
      target: { value: "Supplier short shipped 5 pcs" },
    });
    fireEvent.click(
      within(screen.getByTestId("action-bar")).getByRole("button", {
        name: "Pick items",
      }),
    );

    expect(workflowMutations.complete).toHaveBeenCalledWith(
      {
        id: "doc-1",
        data: {
          lines: [
            {
              line_id: "line-1",
              done_quantity: 3,
              discrepancy_code: "SHORTAGE",
              discrepancy_reason: "Supplier short shipped 5 pcs",
            },
          ],
        },
      },
      expect.any(Object),
    );
  });

  /**
   * Both quantity writers on this page — the execution section's unit counts
   * and the line's own table cell — went through `toLocaleString(undefined)`,
   * which reads the browser's language rather than the interface's.
   */
  it("writes executed quantities with the language's decimal mark", async () => {
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        status: "CONFIRMED",
        confirmed_at: "2026-04-01T11:00:00Z",
        lines: [
          documentLine({
            id: "line-1",
            document_id: "doc-1",
            item_id: null,
            product_template_id: null,
            name: "Widget",
            brand: null,
            barcode: null,
            quantity: "2.5",
            expected_quantity: "2.5",
            done_quantity: "1.5",
            batch_number: null,
            expiry_date: null,
            notes: null,
            line_number: 1,
          }),
        ],
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await withLanguage("pl", async () => {
      await renderWithRoute();

      // The execution section's headline, then the line's own table cell.
      expect(
        screen.getByText("Pozycje obsłużone 0/1 · Ilość 1,5/2,5"),
      ).toBeInTheDocument();
      // The table row and the phone card both carry the line's quantity —
      // what came in, with the plan in the sentence beside it.
      expect(screen.getAllByText("1,5").length).toBeGreaterThan(0);
      expect(screen.queryByText("1.5")).not.toBeInTheDocument();
      expect(screen.queryByText("2.5")).not.toBeInTheDocument();
    });
  });

  it("signs the totals with the document currency", async () => {
    vi.mocked(profileHooks.useDocumentProfile).mockReturnValue({
      data: { value_tracking_enabled: true },
    } as unknown as ReturnType<typeof profileHooks.useDocumentProfile>);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "IN",
        number: "IN/2026/001",
        total_net: "100.00",
        total_tax: "23.00",
        total_gross: "123.00",
        currency: "EUR",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("€123.00")).toBeInTheDocument();
  });

  it("signs the totals with the organization currency when the document has none", async () => {
    vi.mocked(profileHooks.useDocumentProfile).mockReturnValue({
      data: { value_tracking_enabled: true },
    } as unknown as ReturnType<typeof profileHooks.useDocumentProfile>);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "IN",
        number: "IN/2026/001",
        total_net: "100.00",
        total_tax: "23.00",
        total_gross: "123.00",
        currency: null,
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("PLN 123.00")).toBeInTheDocument();
    expect(screen.queryByText("123.00 ?")).not.toBeInTheDocument();
  });

  it("quotes no totals for a transfer, whatever the profile tracks", async () => {
    // The default document here is a move: its totals are stored and
    // registered, and no card on the page quotes them back.
    vi.mocked(profileHooks.useDocumentProfile).mockReturnValue({
      data: { value_tracking_enabled: true },
    } as unknown as ReturnType<typeof profileHooks.useDocumentProfile>);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        total_net: "100.00",
        total_tax: "23.00",
        total_gross: "123.00",
        currency: "EUR",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.queryByText(/123\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText("Unit price")).not.toBeInTheDocument();
  });
  it("keeps the page and a typed correction when a refetch fails", async () => {
    // The failed write's invalidation asks for the document again, and the
    // network is down by then. What is on screen is still the document the
    // reader was working on, so the page stays, with the form over it and
    // everything typed in it, and says the copy may be out of date.
    const refetch = vi.fn();
    const completed = buildDocument({
      type: "IN",
      status: "COMPLETED",
      confirmed_at: "2026-04-01T11:00:00Z",
      completed_at: "2026-04-02T09:00:00Z",
      lines: [
        documentLine({
          id: "line-1",
          document_id: "doc-1",
          name: "Widget",
          quantity: "4",
          done_quantity: "4",
          line_number: 1,
        }),
      ],
    });
    showDocument(completed);

    const { view, client } = await renderWithRoute();

    fireEvent.click(screen.getByRole("button", { name: "New correction" }));
    fireEvent.change(screen.getByLabelText("Actual quantity"), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByTestId("correction-reason-code"), {
      target: { value: "WRONG_QUANTITY" },
    });

    showDocument(completed, {
      isError: true,
      error: new Error("Network Error"),
      refetch,
    });
    await act(async () => {
      view.rerender(pageTree(client));
    });

    expect(
      screen.getByRole("heading", { name: "Create correction" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Actual quantity")).toHaveValue(2);
    expect(screen.getByTestId("correction-reason-code")).toHaveValue(
      "WRONG_QUANTITY",
    );
    expect(screen.getByText(/may be out of date/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("offers a way back when the document does not exist", async () => {
    // The not-found state rendered a single sentence: no heading, no link, no
    // way on except the browser's back button.
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: Object.assign(new Error("not found"), {
        isAxiosError: true,
        response: { status: 404 },
        toJSON: () => ({}),
      }),
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    expect(screen.getByText("Document not found")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /back to list/i }),
    ).toBeInTheDocument();
  });

  it("the confirm dialog names the approval queue when the rule asks for one", async () => {
    vi.mocked(
      documentApprovalHooks.useDocumentApprovalRequirement,
    ).mockReturnValue({
      data: { approval_required: true, workflow_configured: true },
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApprovalRequirement
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ type: "IN" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));

    expect(await screen.findByText(/approval queue/)).toBeInTheDocument();
    expect(
      screen.queryByText(/ready for warehouse execution/),
    ).not.toBeInTheDocument();
  });

  it("names the threshold exception when the rule asks for no approval", async () => {
    // Only an organization that has configured a threshold has an
    // exception to name; without one the sentence is a plain confirm.
    vi.mocked(profileHooks.useDocumentProfile).mockReturnValue({
      data: { approval_threshold: "100" },
    } as unknown as ReturnType<typeof profileHooks.useDocumentProfile>);
    vi.mocked(
      documentApprovalHooks.useDocumentApprovalRequirement,
    ).mockReturnValue({
      data: { approval_required: false, workflow_configured: false },
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApprovalRequirement
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({ type: "IN" }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();
    fireEvent.click(screen.getByRole("button", { name: "Receive stock" }));

    // The rule says this document is not gated by its type — the profile's
    // value threshold still may send it to the queue server-side, and the
    // sentence names that exception instead of promising an outcome the
    // server may overrule.
    expect(await screen.findByText(/approval threshold/)).toBeInTheDocument();
    expect(
      screen.queryByText(
        /Confirming will send this document to the approval queue/,
      ),
    ).not.toBeInTheDocument();
  });

  it("sends a note the reader emptied as null, not as a key that is missing", async () => {
    const mutate = vi.fn();
    showUpdateDocument(mutate);

    vi.mocked(
      documentApprovalHooks.useDocumentApprovalRequirement,
    ).mockReturnValue({
      data: { approval_required: false },
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApprovalRequirement
    >);
    vi.mocked(documentHooks.useDocument).mockReturnValue({
      data: buildDocument({
        type: "CORRECTION",
        notes: "reason for the correction",
      }),
      isLoading: false,
    } as unknown as ReturnType<typeof documentHooks.useDocument>);

    await renderWithRoute();

    const notes = screen.getByRole("textbox", { name: "Notes" });
    await userEvent.clear(notes);
    fireEvent.blur(notes);

    // `undefined` drops the key on the wire and the server reads that as
    // "leave it alone" — the save answered "updated" over an unchanged note
    // (backend/AGENTS.md §2b).
    expect(mutate).toHaveBeenCalledWith(
      { id: "doc-1", data: { notes: null } },
      expect.anything(),
    );
  });

  it("starts fresh when the route moves to another document, so a note is not carried over", async () => {
    const mutate = vi.fn();
    showUpdateDocument(mutate);
    const first = buildDocument({
      id: "doc-1",
      type: "CORRECTION",
      number: "MM/2026/001",
      notes: "First note",
    });
    const second = buildDocument({
      id: "doc-2",
      type: "CORRECTION",
      number: "MM/2026/002",
      notes: "Second note",
    });
    vi.mocked(documentHooks.useDocument).mockImplementation((id) =>
      documentAnswer(id === "doc-2" ? second : first),
    );

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/warehouse/documents/doc-1"]}>
          <Routes>
            <Route
              path="/warehouse/documents/:id"
              element={
                <RouteFreshAtPath>
                  <ShellWrapper>
                    <DocumentDetailPage />
                    <Link to="/warehouse/documents/doc-2">
                      Open next document
                    </Link>
                  </ShellWrapper>
                </RouteFreshAtPath>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const notes = screen.getByRole("textbox", { name: "Notes" });
    fireEvent.change(notes, { target: { value: "Unsaved note" } });
    fireEvent.blur(notes);
    expect(mutate).toHaveBeenCalledWith(
      { id: "doc-1", data: { notes: "Unsaved note" } },
      expect.anything(),
    );

    fireEvent.click(screen.getByRole("link", { name: "Open next document" }));

    // The failed save leaves the typed note in the old page's state; the new
    // document must show its own note, not the one that was never saved.
    expect(await screen.findByDisplayValue("Second note")).toBeInTheDocument();
  });

  it("names every place it prints by its path", async () => {
    serveLocations(SAME_NAMED_SHELVES);
    const line = {
      document_id: "doc-1",
      item_id: null,
      product_template_id: null,
    };
    showDocument(
      buildDocument({
        type: "IN",
        status: "CONFIRMED",
        source_location_id: "shelf-2",
        source_location_name: "Shelf A",
        target_location_id: "shelf-2",
        target_location_name: "Shelf A",
        lines: [
          documentLine({
            ...line,
            id: "planned",
            line_number: 1,
            planned_location_id: "shelf-1",
            planned_location_name: "Shelf A",
            planned_source: "line",
            source_location_id: "shelf-2",
            source_location_name: "Shelf A",
          }),
          documentLine({
            ...line,
            id: "landed",
            line_number: 2,
            executed_location_id: "shelf-1",
            executed_location_name: "Shelf A",
          }),
        ],
      }),
    );

    await renderWithRoute();

    const room1 = "Main Store › Room 1 › Shelf A";
    const room2 = "Main Store › Room 2 › Shelf A";
    // The header's two ends: its source, and the shelf the lines go to.
    expect(
      await screen.findByText(room1, { selector: "p.text-on" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(room2, { selector: "p.text-on" }),
    ).toBeInTheDocument();
    // Each line's sentences, in the table and on the phone's cards alike.
    for (const sentence of [
      `→ ${room1} · named on the line`,
      `Taken from ${room2}`,
      `Put away at ${room1}`,
    ]) {
      expect(
        screen.getAllByText((text) => text.includes(sentence)),
      ).toHaveLength(2);
    }
  });
});

describe("DocumentDetailPage windows opened by the address", () => {
  const PAGE = "/warehouse/documents/doc-1?from=todo";
  const confirmed = (type: WarehouseDocument["type"]) =>
    buildDocument({ type, status: "CONFIRMED" });
  const address = () => screen.getByTestId("address").textContent;

  beforeEach(() => {
    vi.clearAllMocks();
    serveLocations([
      { id: "loc-1", name: "Receiving" },
      { id: "loc-2", name: "Staging Zone" },
    ]);
    showScanSession(undefined);
    showDocument(buildDocument());
    workflowMutations.requestApproval.mockImplementation(
      (_payload: unknown, opts: { onSuccess: () => void }) => opts.onSuccess(),
    );
    vi.mocked(documentApprovalHooks.useRequestDocumentApproval).mockReturnValue(
      {
        mutate: workflowMutations.requestApproval,
        isPending: false,
      } as unknown as ReturnType<
        typeof documentApprovalHooks.useRequestDocumentApproval
      >,
    );
  });

  it.each([
    ["#edit", "Edit form", "Close", buildDocument()],
    ["#receive", "Receiving", "Close", confirmed("IN")],
    ["#receive", "Receiving", "Finish", confirmed("IN")],
    ["#receive", "Receiving", "Ask for approval", confirmed("IN")],
    ["#pick", "Picking", "Close", confirmed("OUT")],
    ["#pick", "Picking", "Finish", confirmed("OUT")],
    ["#pick", "Picking", "Ask for approval", confirmed("OUT")],
  ] as const)(
    "takes %s off the address when its window closes (%s: %s)",
    async (hash, name, leaving, doc) => {
      const user = userEvent.setup();
      showDocument(doc);
      await renderWithRoute(PAGE + hash);
      const opened = screen.getByRole("dialog", { name });

      await user.click(within(opened).getByRole("button", { name: leaving }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(address()).toBe(PAGE);

      // The window left no entry of its own to come back to.
      await user.click(screen.getByRole("button", { name: "Browser back" }));
      expect(address()).toBe("/warehouse");
    },
  );

  it("takes #execute off the address when its panel is closed", async () => {
    const user = userEvent.setup();
    showDocument(confirmed("IN"));
    await renderWithRoute(`${PAGE}#execute`);
    expect(
      screen.getByRole("heading", { name: "Receive stock" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.queryByRole("heading", { name: "Receive stock" }),
    ).not.toBeInTheDocument();
    expect(address()).toBe(PAGE);
  });

  it("takes #execute off the address once the document is posted", async () => {
    const user = userEvent.setup();
    workflowMutations.complete.mockImplementation(
      (_payload: unknown, opts: { onSuccess: () => void }) => opts.onSuccess(),
    );
    showDocument(confirmed("IN"));
    await renderWithRoute(`${PAGE}#execute`);

    fireEvent.change(screen.getByLabelText("Executed quantity"), {
      target: { value: "1" },
    });
    await user.click(
      within(screen.getByTestId("action-bar")).getByRole("button", {
        name: "Receive stock",
      }),
    );

    expect(workflowMutations.complete).toHaveBeenCalled();
    expect(address()).toBe(PAGE);
  });

  it("leaves the picking summary for the packing step's own hash", async () => {
    const user = userEvent.setup();
    showDocument(confirmed("OUT"));
    await renderWithRoute("/warehouse/documents/doc-1#pick");

    await user.click(screen.getByRole("button", { name: "Pack" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(address()).toBe("/warehouse/documents/doc-1#pack");
  });

  it("leaves another hash alone when a window opened from the page closes", async () => {
    const user = userEvent.setup();
    showDocument(confirmed("IN"));
    await renderWithRoute(`${PAGE}#pack`);
    await user.click(screen.getByRole("button", { name: "Scan receiving" }));

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(address()).toBe(`${PAGE}#pack`);
  });

  it("opens the edit form again from the rejection banner after closing it", async () => {
    const user = userEvent.setup();
    vi.mocked(documentApprovalHooks.useDocumentApproval).mockReturnValue({
      data: rejectedRequest(),
    } as unknown as ReturnType<
      typeof documentApprovalHooks.useDocumentApproval
    >);
    await renderWithRoute();
    const link = within(
      screen.getByTestId("approval-rejected-banner"),
    ).getByRole("link");

    for (const press of ["first", "second"]) {
      await user.click(link);
      expect(
        screen.getByRole("dialog", { name: "Edit form" }),
        `the ${press} press`,
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    }

    // Two visits to the form, and one press of Back still leaves the page.
    await user.click(screen.getByRole("button", { name: "Browser back" }));
    expect(address()).toBe("/warehouse");
  });
});
