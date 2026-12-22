import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { DocumentStatusTimeline } from "./DocumentStatusTimeline";
import type { DocumentStatus } from "@/modules/warehouse/types";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function doc(status: DocumentStatus, extra: Record<string, unknown> = {}) {
  return {
    status,
    createdAt: "2026-09-26T14:47:00Z",
    confirmedAt: "2026-09-26T16:50:00Z",
    completedAt: null as string | null,
    cancelledAt: null as string | null,
    ...extra,
  };
}

function trace(
  status: string,
  decided: {
    status: string;
    decided_at: string | null;
    decided_by_name?: string | null;
    decided_by?: string | null;
  }[] = [],
  createdAt = "2026-09-26T16:50:05Z",
) {
  return {
    request_id: "req-1",
    status,
    current_stage: 1,
    total_stages: 1,
    created_at: createdAt,
    created_by_name: "Rita Requester",
    decisions: decided,
  };
}

const rungs = () =>
  screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
const currentRung = () => {
  const current = document.querySelector('li[aria-current="step"]');
  if (!current) throw new Error("no current rung on the ladder");
  return current.textContent ?? "";
};

describe("DocumentStatusTimeline — the ladder keeps the rungs it climbed", () => {
  it("marks the approval rung current while the document waits (not Confirmed)", () => {
    render(
      <DocumentStatusTimeline
        {...doc("PENDING_APPROVAL")}
        approval={trace("PENDING")}
        formatDate={(d) => d ?? "—"}
      />,
    );
    expect(currentRung()).toContain("status.PENDING_APPROVAL");
    expect(currentRung()).not.toContain("status.CONFIRMED");
  });

  it("dates the submission and the approval with their own moments and hands", () => {
    render(
      <DocumentStatusTimeline
        {...doc("CONFIRMED", {
          confirmedAt: "2026-09-26T16:50:00Z",
          confirmedByName: "QA Many User",
        })}
        approval={trace(
          "APPROVED",
          [
            {
              status: "APPROVED",
              decided_at: "2026-09-26T17:51:38Z",
              decided_by: "u-approver",
              decided_by_name: "QA Many Admin",
            },
          ],
          "2026-09-26T16:50:00Z",
        )}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const pendingRung = rungs().find((l) =>
      l.includes("status.PENDING_APPROVAL"),
    );
    const confirmedRung = rungs().find((l) => l.includes("status.CONFIRMED"));
    expect(pendingRung).toBeDefined();
    expect(pendingRung).toContain("2026-09-26T16:50:00Z");
    expect(pendingRung).toContain("QA Many User");
    expect(pendingRung).not.toContain("17:51:38");
    expect(confirmedRung).toBeDefined();
    expect(confirmedRung).toContain("2026-09-26T17:51:38Z");
    expect(confirmedRung).toContain("QA Many Admin");
  });

  it("keeps the rungs with their own dates on a completed document", () => {
    render(
      <DocumentStatusTimeline
        {...doc("COMPLETED", {
          completedAt: "2026-09-27T09:00:00Z",
          completedByName: "QA Many Admin",
        })}
        approval={trace(
          "APPROVED",
          [
            {
              status: "APPROVED",
              decided_at: "2026-09-26T17:51:38Z",
              decided_by_name: "QA Many Admin",
            },
          ],
          "2026-09-26T16:50:00Z",
        )}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const labels = rungs();
    const approvalRung = labels.find((l) =>
      l.includes("status.PENDING_APPROVAL"),
    );
    const confirmedRung = labels.find((l) => l.includes("status.CONFIRMED"));
    const completedRung = labels.find((l) => l.includes("status.COMPLETED"));
    expect(approvalRung).toContain("2026-09-26T16:50:00Z");
    expect(confirmedRung).toContain("2026-09-26T17:51:38Z");
    expect(completedRung).toContain("2026-09-27T09:00:00Z");
  });

  it("leaves the rung off a document that never asked for approval", () => {
    render(
      <DocumentStatusTimeline
        {...doc("CONFIRMED")}
        approval={null}
        formatDate={(d) => d ?? "—"}
      />,
    );
    expect(rungs().some((l) => l.includes("status.PENDING_APPROVAL"))).toBe(
      false,
    );
  });

  it("shows the submission, rejection date and rejecter on a rejected document", () => {
    render(
      <DocumentStatusTimeline
        {...doc("DRAFT", { confirmedAt: null })}
        approval={trace(
          "REJECTED",
          [
            {
              status: "REJECTED",
              decided_at: "2026-09-26T16:29:00Z",
              decided_by: "u-admin",
              decided_by_name: "QA Many Admin",
            },
          ],
          "2026-09-26T16:27:00Z",
        )}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const labels = rungs();
    const pendingRung = labels.find((l) =>
      l.includes("status.PENDING_APPROVAL"),
    );
    const rejectedRung = labels.find((l) => l.includes("status.REJECTED"));
    expect(pendingRung).toContain("2026-09-26T16:27:00Z");
    expect(pendingRung).toContain("Rita Requester");
    expect(pendingRung).not.toContain("—");
    expect(rejectedRung).toContain("2026-09-26T16:29:00Z");
    expect(rejectedRung).toContain("QA Many Admin");
    expect(currentRung()).toContain("status.REJECTED");
  });

  it("keeps the rejection date on a draft reworked and confirmed again", () => {
    render(
      <DocumentStatusTimeline
        {...doc("CONFIRMED", {
          confirmedAt: "2026-09-26T18:00:00Z",
          confirmedByName: "QA Many User",
        })}
        approval={trace(
          "REJECTED",
          [
            {
              status: "REJECTED",
              decided_at: "2026-09-26T16:29:00Z",
              decided_by_name: "QA Many Admin",
            },
          ],
          "2026-09-26T16:27:00Z",
        )}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const labels = rungs();
    const rejectedRung = labels.find((l) => l.includes("status.REJECTED"));
    expect(rejectedRung).toContain("2026-09-26T16:29:00Z");
    expect(rejectedRung).toContain("QA Many Admin");
    const confirmedRung = labels.find((l) => l.includes("status.CONFIRMED"));
    expect(confirmedRung).toContain("2026-09-26T18:00:00Z");
    expect(confirmedRung).toContain("QA Many User");
  });

  it("keeps the confirmation and dates the cancellation on a cancelled document", () => {
    render(
      <DocumentStatusTimeline
        {...doc("CANCELLED", {
          createdAt: "2026-09-28T14:20:00Z",
          confirmedAt: "2026-09-28T14:25:00Z",
          confirmedByName: "QA Many User",
          cancelledAt: "2026-09-28T14:53:47Z",
          cancelledByName: "QA Many Admin",
        })}
        approval={null}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const labels = rungs();
    const confirmedRung = labels.find((l) => l.includes("status.CONFIRMED"));
    const cancelledRung = labels.find((l) => l.includes("status.CANCELLED"));
    expect(confirmedRung).toBeDefined();
    expect(confirmedRung).toContain("2026-09-28T14:25:00Z");
    expect(confirmedRung).toContain("QA Many User");
    expect(cancelledRung).toContain("2026-09-28T14:53:47Z");
    expect(cancelledRung).toContain("QA Many Admin");
  });

  it("dates the cancelled rung and keeps the approval it passed", () => {
    render(
      <DocumentStatusTimeline
        {...doc("CANCELLED", { cancelledAt: "2026-09-28T14:53:47Z" })}
        approval={trace("APPROVED", [
          {
            status: "APPROVED",
            decided_at: "2026-09-26T17:51:38Z",
            decided_by_name: "QA Many Admin",
          },
        ])}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const labels = rungs();
    expect(labels.some((l) => l.includes("status.PENDING_APPROVAL"))).toBe(
      true,
    );
    expect(labels.some((l) => l.includes("status.CONFIRMED"))).toBe(true);
    const cancelledRung = labels.find((l) => l.includes("status.CANCELLED"));
    expect(cancelledRung).toContain("2026-09-28T14:53:47Z");
  });

  it("shows every recorded step, with each step's own time and actor", () => {
    render(
      <DocumentStatusTimeline
        {...doc("CONFIRMED")}
        approval={null}
        statusHistory={[
          {
            status: "DRAFT",
            changed_at: "2026-09-26T16:25:00Z",
            changed_by_name: "QA Many User",
          },
          {
            status: "PENDING_APPROVAL",
            changed_at: "2026-09-26T16:25:00Z",
            changed_by_name: "QA Many User",
          },
          {
            status: "CONFIRMED",
            changed_at: "2026-09-26T16:29:00Z",
            changed_by_name: "QA Many Admin",
          },
          {
            status: "REJECTED",
            changed_at: "2026-09-26T16:31:00Z",
            changed_by_name: "QA Many Admin",
          },
          {
            status: "PENDING_APPROVAL",
            changed_at: "2026-09-26T16:33:00Z",
            changed_by_name: "QA Many User",
          },
          {
            status: "CONFIRMED",
            changed_at: "2026-09-26T16:34:00Z",
            changed_by_name: "QA Many Admin",
          },
        ]}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const labels = rungs();
    expect(labels).toHaveLength(7);
    expect(labels[0]).toContain("status.DRAFT");
    expect(labels[1]).toContain("status.PENDING_APPROVAL");
    expect(labels[2]).toContain("status.CONFIRMED");
    expect(labels[3]).toContain("status.REJECTED");
    expect(labels[4]).toContain("status.PENDING_APPROVAL");
    expect(labels[5]).toContain("status.CONFIRMED");
    expect(labels[6]).toContain("status.COMPLETED");
    expect(labels[1]).toContain("2026-09-26T16:25:00Z");
    expect(labels[1]).toContain("QA Many User");
    expect(labels[2]).toContain("2026-09-26T16:29:00Z");
    expect(labels[2]).toContain("QA Many Admin");
    expect(labels[3]).toContain("2026-09-26T16:31:00Z");
    expect(labels[4]).toContain("2026-09-26T16:33:00Z");
    expect(currentRung()).toContain("status.CONFIRMED");
  });

  it("dates no rung the document has not reached (pending, rejected)", () => {
    const { unmount } = render(
      <DocumentStatusTimeline
        {...doc("PENDING_APPROVAL")}
        approval={trace("PENDING")}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const confirmed = rungs().find((l) => l.includes("status.CONFIRMED"));
    expect(confirmed).not.toContain("2026-09-26T16:50:00Z");
    unmount();

    render(
      <DocumentStatusTimeline
        {...doc("DRAFT", { confirmedAt: null })}
        approval={trace("REJECTED")}
        formatDate={(d) => d ?? "—"}
      />,
    );
    const confirmedUpcoming = rungs().find((l) =>
      l.includes("status.CONFIRMED"),
    );
    expect(confirmedUpcoming).toBeUndefined();
  });

  it.each([
    {
      moved: "cancelled",
      from: "CONFIRMED",
      to: "CANCELLED",
      approval: null,
      ladder: ["DRAFT", "CONFIRMED", "CANCELLED"],
    },
    {
      moved: "completed",
      from: "CONFIRMED",
      to: "COMPLETED",
      approval: null,
      ladder: ["DRAFT", "CONFIRMED", "COMPLETED"],
    },
    {
      moved: "approved",
      from: "PENDING_APPROVAL",
      to: "CONFIRMED",
      approval: trace("APPROVED"),
      ladder: ["DRAFT", "PENDING_APPROVAL", "CONFIRMED", "COMPLETED"],
    },
    {
      moved: "held",
      from: "CONFIRMED",
      to: "PENDING_APPROVAL",
      approval: trace("PENDING"),
      ladder: [
        "DRAFT",
        "CONFIRMED",
        "PENDING_APPROVAL",
        "CONFIRMED",
        "COMPLETED",
      ],
    },
  ])(
    "keeps the earlier rungs of an unrecorded document that is $moved",
    ({ from, to, approval, ladder }) => {
      render(
        <DocumentStatusTimeline
          {...doc(to as DocumentStatus)}
          approval={approval}
          statusHistory={[
            {
              status: to,
              old_status: from,
              changed_at: "2026-09-28T09:00:00Z",
              changed_by_name: "QA Many Admin",
            },
          ]}
          formatDate={(d) => d ?? "—"}
        />,
      );
      const labels = rungs();
      expect(labels).toHaveLength(ladder.length);
      ladder.forEach((status, index) =>
        expect(labels[index]).toContain(`status.${status}`),
      );
    },
  );
});
