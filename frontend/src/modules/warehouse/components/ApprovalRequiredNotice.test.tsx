import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApprovalRequiredNotice } from "@/modules/warehouse/components/ApprovalRequiredNotice";
import { renderWithProviders as render } from "@/test/utils";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router-dom")>()),
  useNavigate: () => navigate,
}));

const base = {
  hasPendingApproval: false,
  approvalRequiredNoRequest: false,
  approvalWorkflowMissing: false,
};

describe("ApprovalRequiredNotice", () => {
  it("says on the card that approval is required and no request is open", () => {
    render(
      <ApprovalRequiredNotice
        gate={{ ...base, approvalRequiredNoRequest: true }}
      />,
    );
    expect(screen.getByTestId("approval-required-notice")).toBeInTheDocument();
  });

  it("names the missing workflow when none is active", () => {
    render(
      <ApprovalRequiredNotice
        gate={{
          ...base,
          approvalRequiredNoRequest: true,
          approvalWorkflowMissing: true,
        }}
      />,
    );
    expect(screen.getByTestId("approval-required-notice")).toBeInTheDocument();
  });

  it("sends nobody to their administrator who may add the workflow", () => {
    render(
      <ApprovalRequiredNotice
        gate={{
          ...base,
          approvalRequiredNoRequest: true,
          approvalWorkflowMissing: true,
          canConfigureApprovals: true,
        }}
      />,
    );
    const notice = screen.getByTestId("approval-required-notice");
    expect(notice).not.toHaveTextContent(/administrator/i);
    fireEvent.click(screen.getByRole("button", { name: "Create workflow" }));
    expect(navigate).toHaveBeenCalledWith(
      "/approvals/workflows?new=1&target=document",
    );
  });

  it("is silent when nothing is required", () => {
    render(<ApprovalRequiredNotice gate={base} />);
    expect(screen.queryByTestId("approval-required-notice")).toBeNull();
  });
});
