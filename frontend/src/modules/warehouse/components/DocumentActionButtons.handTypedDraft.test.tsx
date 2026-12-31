import { render as renderBare, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentActionButtons as ActionRow } from "./DocumentActionButtons";
import {
  groupActionProps,
  type FlatActionProps,
} from "@/test/factories/documentActions";
import { tFor } from "@/test/mocks/i18n";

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
    permissions: ["warehouse:read", "warehouse:write"],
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
  createdBy: "user-1",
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
  onReturn: vi.fn(),
  onDownloadPdf: vi.fn(),
  t,
};

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

function DocumentActionButtons(props: FlatActionProps) {
  return <ActionRow {...groupActionProps(props)} />;
}

describe("DocumentActionButtons on the author's hand-typed drafts", () => {
  beforeEach(() => {
    grant("warehouse:read", "warehouse:write");
  });

  it("offers a member Delete on their own receipt draft", () => {
    render(<DocumentActionButtons {...baseProps} />);
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });

  it("does not offer Delete on a numbered draft its author typed", () => {
    render(<DocumentActionButtons {...baseProps} number="IN/2026/0007" />);
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("does not offer Delete on a backorder the application raised in their name", () => {
    render(<DocumentActionButtons {...baseProps} backorderId="origin-1" />);
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("does not offer Delete on a module's draft in their name", () => {
    render(
      <DocumentActionButtons
        {...baseProps}
        createdByModule="customer_orders"
      />,
    );
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("does not offer Delete on a record of stock already applied", () => {
    render(<DocumentActionButtons {...baseProps} stockAlreadyApplied />);
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
  });

  it("still offers a manager Delete on every draft", () => {
    grant("warehouse:read", "warehouse:write", "warehouse:manage");
    render(
      <DocumentActionButtons
        {...baseProps}
        createdBy="another-user"
        backorderId="origin-1"
        createdByModule="customer_orders"
        stockAlreadyApplied
      />,
    );
    expect(screen.getByText("Delete")).toBeInTheDocument();
  });
});
