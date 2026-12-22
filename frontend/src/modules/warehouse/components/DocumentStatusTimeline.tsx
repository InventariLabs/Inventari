import { useTranslation } from "react-i18next";
import {
  StatusTimeline,
  type StatusTimelineStep,
} from "@/components/ui/StatusTimeline";
import {
  documentApprover,
  type DocumentApprovalTrace,
  type DocumentConfirmation,
} from "@/modules/warehouse/components/documentConfirmation";

interface DocumentStatusHistoryEntry {
  id?: string | null;
  status: string;
  old_status?: string | null;
  changed_at: string | null;
  changed_by?: string | null;
  changed_by_name?: string | null;
}

interface DocumentStatusTimelineProps {
  status: string;
  createdAt: string | null;
  confirmedAt: string | null;
  completedAt: string | null;
  cancelledAt?: string | null;
  /** The document's approval request, whatever became of it, or null. */
  approval?: DocumentApprovalTrace | null;
  /** The recorded steps, each with its own moment and actor. */
  statusHistory?: DocumentStatusHistoryEntry[] | null;
  createdByName?: string | null;
  confirmedByName?: string | null;
  completedByName?: string | null;
  cancelledByName?: string | null;
  formatDate: (dateStr: string | null) => string;
  isCorrection?: boolean;
}

interface TimelineMoment {
  key: string;
  status: string;
  date: string | null;
  actor: string | null;
}

interface TimelineNames {
  createdByName?: string | null;
  confirmedByName?: string | null;
  completedByName?: string | null;
  cancelledByName?: string | null;
}

interface TimelineFallbackContext extends TimelineNames {
  status: string;
  createdAt: string | null;
  confirmedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  approval: DocumentApprovalTrace | null | undefined;
  isCorrection?: boolean;
}

function lastRejection(
  approval: DocumentApprovalTrace | null | undefined,
): DocumentConfirmation | null {
  const rejected = (approval?.decisions ?? [])
    .filter((decision) => decision.status === "REJECTED" && decision.decided_at)
    .sort((a, b) =>
      (a.decided_at as string) < (b.decided_at as string) ? -1 : 1,
    );
  const last = rejected[rejected.length - 1];
  if (!last) return null;
  return {
    at: last.decided_at ?? null,
    by: last.decided_by ?? null,
    byName: last.decided_by_name ?? null,
  };
}

function confirmationMoment(
  context: TimelineFallbackContext,
): TimelineMoment | null {
  const approver = documentApprover({ approval: context.approval });
  if (approver && (approver.at || approver.byName)) {
    return {
      key: "confirmed",
      status: "CONFIRMED",
      date: approver.at ?? context.confirmedAt,
      actor: approver.byName ?? context.confirmedByName ?? null,
    };
  }
  if (context.confirmedAt || context.confirmedByName) {
    return {
      key: "confirmed",
      status: "CONFIRMED",
      date: context.confirmedAt,
      actor: context.confirmedByName ?? null,
    };
  }
  return null;
}

function draftMoment(context: TimelineFallbackContext): TimelineMoment {
  return {
    key: "draft",
    status: "DRAFT",
    date: context.createdAt,
    actor: context.createdByName ?? null,
  };
}

function pendingMoment(
  context: TimelineFallbackContext,
): TimelineMoment | null {
  const wentThroughApproval =
    context.status === "PENDING_APPROVAL" ||
    (context.approval != null && context.approval.status !== "CANCELLED");
  if (!wentThroughApproval) return null;
  return {
    key: "pending",
    status: "PENDING_APPROVAL",
    date: context.approval?.created_at ?? context.confirmedAt ?? null,
    actor: context.confirmedByName ?? context.approval?.created_by_name ?? null,
  };
}

function rejectedMoment(
  approval: DocumentApprovalTrace | null | undefined,
): TimelineMoment {
  const rejection = lastRejection(approval);
  return {
    key: "rejected",
    status: "REJECTED",
    date: rejection?.at ?? null,
    actor: rejection?.byName ?? null,
  };
}

function completedMoment(context: TimelineFallbackContext): TimelineMoment {
  return {
    key: "completed",
    status: "COMPLETED",
    date: context.completedAt,
    actor: context.completedByName ?? null,
  };
}

function cancelledMoment(context: TimelineFallbackContext): TimelineMoment {
  return {
    key: "cancelled",
    status: "CANCELLED",
    date: context.cancelledAt,
    actor: context.cancelledByName ?? null,
  };
}

function actorForStatus(
  status: string,
  names: TimelineNames,
  approver: DocumentConfirmation | null,
  rejection: DocumentConfirmation | null,
  approval: DocumentApprovalTrace | null | undefined,
): string | null {
  switch (status) {
    case "DRAFT":
      return names.createdByName ?? null;
    case "PENDING_APPROVAL":
      return names.confirmedByName ?? approval?.created_by_name ?? null;
    case "CONFIRMED":
      return approver?.byName ?? names.confirmedByName ?? null;
    case "COMPLETED":
      return names.completedByName ?? null;
    case "CANCELLED":
      return names.cancelledByName ?? null;
    case "REJECTED":
      return rejection?.byName ?? null;
    default:
      return null;
  }
}

function fallbackMoments(context: TimelineFallbackContext): TimelineMoment[] {
  const moments = [draftMoment(context)];

  if (context.isCorrection) {
    if (context.status === "COMPLETED" || context.completedAt) {
      moments.push(completedMoment(context));
    }
    return moments;
  }

  const pending = pendingMoment(context);
  if (context.status === "DRAFT" && context.approval?.status === "REJECTED") {
    if (pending) moments.push(pending);
    moments.push(rejectedMoment(context.approval));
    return moments;
  }
  if (pending) moments.push(pending);
  if (context.approval?.status === "REJECTED") {
    moments.push(rejectedMoment(context.approval));
  }

  if (context.status === "CANCELLED") {
    const confirmed = confirmationMoment(context);
    if (confirmed) moments.push(confirmed);
    moments.push(cancelledMoment(context));
    return moments;
  }

  if (context.status === "CONFIRMED" || context.status === "COMPLETED") {
    const confirmed = confirmationMoment(context);
    if (confirmed) moments.push(confirmed);
  }
  if (context.status === "COMPLETED") moments.push(completedMoment(context));
  return moments;
}

function historyMoments(
  history: DocumentStatusHistoryEntry[],
  context: TimelineFallbackContext,
): TimelineMoment[] {
  const approver = documentApprover({ approval: context.approval });
  const rejection = lastRejection(context.approval);
  const sorted = [...history].sort((a, b) =>
    (a.changed_at ?? "") < (b.changed_at ?? "") ? -1 : 1,
  );
  const recorded: TimelineMoment[] = sorted.map((entry, index) => ({
    key: entry.id ?? `${entry.status}-${index}`,
    status: entry.status,
    date: entry.changed_at,
    actor:
      entry.changed_by_name ??
      actorForStatus(
        entry.status,
        context,
        approver,
        rejection,
        context.approval,
      ),
  }));
  // A document older than the record starts it part way up: the rungs below
  // its first recorded step are read from the stamps the document carries.
  const first = sorted[0];
  const earlier = first?.old_status
    ? fallbackMoments({ ...context, status: first.old_status }).filter(
        (moment) => moment.status !== first.status,
      )
    : [];
  const moments = [...earlier, ...recorded];
  if (!moments.some((moment) => moment.status === "DRAFT")) {
    moments.unshift(draftMoment(context));
  }
  return moments;
}

function upcomingStatuses(
  status: string,
  isCorrection: boolean | undefined,
  lastStatus: string,
): string[] {
  if (isCorrection) return status === "DRAFT" ? ["COMPLETED"] : [];
  if (status === "DRAFT") {
    return lastStatus === "REJECTED" ? [] : ["CONFIRMED", "COMPLETED"];
  }
  if (status === "PENDING_APPROVAL") return ["CONFIRMED", "COMPLETED"];
  if (status === "CONFIRMED") return ["COMPLETED"];
  return [];
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  DRAFT: "status.DRAFT",
  PENDING_APPROVAL: "status.PENDING_APPROVAL",
  CONFIRMED: "status.CONFIRMED",
  COMPLETED: "status.COMPLETED",
  CANCELLED: "status.CANCELLED",
  REJECTED: "status.REJECTED",
};

/** The recorded steps in order, then the rungs still ahead of the document. */
function buildTimelineSteps(
  context: TimelineFallbackContext,
  history: DocumentStatusHistoryEntry[] | null | undefined,
): (Omit<StatusTimelineStep, "label"> & { status: string })[] {
  const moments =
    history && history.length > 0
      ? historyMoments(history, context)
      : fallbackMoments(context);
  const actual = moments.map((moment, index) => ({
    key: moment.key,
    status: moment.status,
    date: moment.date,
    actor: moment.actor,
    state:
      index === moments.length - 1
        ? ("current" as const)
        : ("complete" as const),
  }));
  const lastStatus = moments[moments.length - 1]?.status ?? context.status;
  return [
    ...actual,
    ...upcomingStatuses(context.status, context.isCorrection, lastStatus).map(
      (status, index) => ({
        key: `upcoming-${status}-${index}`,
        status,
        date: null,
        actor: null,
        state: "upcoming" as const,
      }),
    ),
  ];
}

export function DocumentStatusTimeline({
  status,
  createdAt,
  confirmedAt,
  completedAt,
  cancelledAt,
  approval,
  statusHistory,
  createdByName,
  confirmedByName,
  completedByName,
  cancelledByName,
  formatDate,
  isCorrection,
}: DocumentStatusTimelineProps) {
  const { t } = useTranslation("warehouse");
  const context: TimelineFallbackContext = {
    status,
    createdAt,
    confirmedAt,
    completedAt,
    cancelledAt: cancelledAt ?? null,
    approval,
    isCorrection,
    createdByName,
    confirmedByName,
    completedByName,
    cancelledByName,
  };
  const steps = buildTimelineSteps(context, statusHistory).map((step) => ({
    key: step.key,
    date: step.date,
    actor: step.actor,
    state: step.state,
    label: t(STATUS_LABEL_KEYS[step.status] ?? step.status),
  }));
  return (
    <StatusTimeline
      title={t("detail.statusProgress")}
      steps={steps}
      formatDate={formatDate}
    />
  );
}
