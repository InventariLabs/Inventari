import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { ChevronDown, ChevronRight, Clock } from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils";
import type {
  ApprovalWorkflow,
  StageDefinition,
} from "@/modules/approvals/api/approvals";
import { outcomeLabel } from "@/modules/approvals/components/queue/queueModel";
import { roleLabel } from "@/modules/approvals/roleLabels";

export interface FlowPeople {
  /** Names of the people a stage names; empty while members are unloaded. */
  namesOf: (ids: readonly string[]) => string;
  /** How many may decide an open stage; undefined when the reader is not told. */
  openCount?: number;
  /** Requests waiting at each stage of this workflow, by stage order. */
  waiting: ReadonlyMap<number, number>;
}

/** Whose submissions enter the flow. */
function requesterNames(t: TFunction, wf: ApprovalWorkflow): string {
  if (wf.requester_scope.everyone)
    return t("approvals:workflows.flow.everyone");
  return (wf.requesters ?? [])
    .map((r) =>
      r.kind === "role" && r.is_system ? roleLabel(t, r.name) : r.name,
    )
    .join(", ");
}

function stageWords(
  t: TFunction,
  stage: StageDefinition,
  { namesOf, openCount }: FlowPeople,
) {
  const ids = stage.approver_user_ids ?? [];
  if (ids.length === 0) {
    return {
      who: t("approvals:workflows.decidersOpen"),
      how:
        openCount === undefined
          ? undefined
          : t("approvals:workflows.flow.mayApprove", { count: openCount }),
    };
  }
  return {
    who:
      namesOf(ids) ||
      t("approvals:dashboard.stepper.approversAssigned", { count: ids.length }),
    how: t("approvals:workflows.flow.named", { count: ids.length }),
  };
}

/** What submits a target of this kind, and what a rejection does to it. */
function flowWords(t: TFunction, kind: string) {
  switch (kind) {
    case "document":
      return {
        on: t("approvals:workflows.flow.on_document"),
        rejected: t("approvals:workflows.flow.rejected_document"),
      };
    case "purchase_order":
      return {
        on: t("approvals:workflows.flow.on_purchase_order"),
        rejected: t("approvals:workflows.flow.rejected_purchase_order"),
      };
    case "equipment_checkout":
      return {
        on: t("approvals:workflows.flow.on_equipment_checkout"),
        rejected: t("approvals:workflows.flow.rejected_equipment_checkout"),
      };
    default:
      return {
        on: t("approvals:workflows.flow.on_other"),
        rejected: t("approvals:workflows.flow.rejected_other"),
      };
  }
}

/** The path a submission takes: who submits, each stage, what follows. */
export function WorkflowFlow({
  workflow: wf,
  people,
}: {
  workflow: ApprovalWorkflow;
  people: FlowPeople;
}) {
  const { t } = useTranslation("approvals");
  const words = flowWords(t, wf.target_type);
  return (
    <ol className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-stretch">
      <li className="md:min-w-40 md:max-w-60 md:flex-1">
        <Box
          heading={t("workflows.flow.submits")}
          testId={`workflow-requesters-${wf.id}`}
          who={requesterNames(t, wf)}
          how={words.on}
        />
      </li>
      {wf.stages.map((stage) => {
        const { who, how } = stageWords(t, stage, people);
        const waiting = people.waiting.get(stage.order) ?? 0;
        const label = stage.label?.trim();
        return (
          <Step key={stage.order}>
            <Box
              heading={[
                t("workflows.flow.stage", { order: stage.order }),
                label,
              ]
                .filter(Boolean)
                .join(" · ")}
              who={who}
              how={how}
            >
              {waiting > 0 && (
                <Badge variant="warning" className="mt-2 gap-1">
                  <Clock size={12} aria-hidden="true" />
                  {t("workflows.flow.waiting", { count: waiting })}
                </Badge>
              )}
            </Box>
          </Step>
        );
      })}
      <Step>
        <Box
          ending
          heading={t("workflows.flow.end")}
          who={outcomeLabel(t, wf.target_type)}
          how={words.rejected}
        />
      </Step>
    </ol>
  );
}

/** A box after the first, with the arrow that leads to it. */
function Step({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex flex-col items-center gap-2 md:min-w-48 md:max-w-[17rem] md:flex-1 md:flex-row">
      <ChevronDown size={16} aria-hidden="true" className="md:hidden" />
      <ChevronRight
        size={16}
        aria-hidden="true"
        className="hidden shrink-0 text-on-muted md:block"
      />
      {children}
    </li>
  );
}

function Box({
  heading,
  who,
  how,
  ending,
  testId,
  children,
}: {
  heading: string;
  who: string;
  how?: string;
  ending?: boolean;
  testId?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className={cn(
        "h-full w-full min-w-0 break-words rounded-lg border p-3 md:flex-1",
        ending ? "border-transparent bg-surface-inset" : "border-border",
      )}
    >
      <p
        className={cn(
          "text-[10px] font-medium uppercase tracking-widest",
          // Muted text on the inset tint is below AA.
          ending ? "text-on-secondary" : "text-on-muted",
        )}
      >
        {heading}
      </p>
      <p className="mt-1 text-sm font-semibold text-on">{who}</p>
      {how && <p className="text-xs text-on-secondary">{how}</p>}
      {children}
    </div>
  );
}
