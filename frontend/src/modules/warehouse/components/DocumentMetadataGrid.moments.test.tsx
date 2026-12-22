import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { DocumentMetadataGrid } from "./DocumentMetadataGrid";
import { warehouseDocument } from "@/test/factories/documents";

vi.mock("@/contexts/ModulesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ModulesContext")>()),
  useEnabledModulesOptional: () => [],
}));

const t = (key: string) =>
  (
    ({
      "warehouse:fields.createdAt": "Created",
      "warehouse:fields.createdBy": "Created by",
      "warehouse:fields.confirmedAt": "Confirmed at",
      "warehouse:fields.confirmedBy": "Confirmed by",
      "warehouse:fields.approvedAt": "Approved at",
      "warehouse:fields.approvedBy": "Approved by",
      "warehouse:fields.completedAt": "Completed at",
      "warehouse:fields.completedBy": "Completed by",
      "warehouse:fields.cancelledAt": "Cancelled at",
      "warehouse:fields.cancelledBy": "Cancelled by",
    }) as Record<string, string>
  )[key] ?? key;

function renderGrid() {
  const doc = warehouseDocument({
    type: "IN",
    number: "IN/2026/0006",
    status: "CONFIRMED",
    created_by_name: "QA Many User",
    created_at: "2026-12-20T16:24:00Z",
    updated_at: "2026-12-20T16:29:00Z",
    confirmed_by: "u-worker",
    confirmed_by_name: "QA Many User",
    confirmed_at: "2026-12-20T16:25:00Z",
    approval: {
      request_id: "req-1",
      status: "APPROVED",
      created_at: "2026-12-20T16:25:00Z",
      decisions: [
        {
          status: "APPROVED",
          decided_at: "2026-12-20T16:29:00Z",
          decided_by: "u-admin",
          decided_by_name: "QA Many Admin",
        },
      ],
    },
  });
  render(
    <MemoryRouter>
      <DocumentMetadataGrid
        doc={doc}
        isDraft={false}
        partners={[]}
        notesEditValue={null}
        onNotesChange={() => {}}
        onNotesBlur={() => {}}
        onPartnerChange={() => {}}
        formatDate={(d) => d ?? "—"}
        formatDateTime={(d) => d ?? "—"}
        t={t}
      />
    </MemoryRouter>,
  );
}

describe("DocumentMetadataGrid workflow moments", () => {
  it("keeps the confirmation's own time and hand beside the approval's", () => {
    renderGrid();

    expect(screen.getByText("Confirmed at")).toBeInTheDocument();
    expect(screen.getByText("2026-12-20T16:25:00Z")).toBeInTheDocument();
    expect(screen.getAllByText("QA Many User").length).toBeGreaterThan(0);
    expect(screen.getByText("Approved at")).toBeInTheDocument();
    expect(screen.getByText("2026-12-20T16:29:00Z")).toBeInTheDocument();
    expect(screen.getByText("QA Many Admin")).toBeInTheDocument();
  });
});
