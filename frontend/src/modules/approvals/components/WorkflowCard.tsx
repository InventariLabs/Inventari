import { useTranslation } from "react-i18next";
import { Pencil, Power, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { cn } from "@/lib/utils";
import type { ApprovalWorkflow } from "@/modules/approvals/api/approvals";
import { ApprovalDeadEndNotice } from "@/modules/approvals/components/ApprovalDeadEndNotice";
import {
  WorkflowFlow,
  type FlowPeople,
} from "@/modules/approvals/components/WorkflowFlow";
import { WorkflowScopeLine } from "@/modules/approvals/components/WorkflowScopeLine";
import { targetTypeLabel } from "@/modules/approvals/targetTypes";

interface WorkflowCardProps {
  workflow: ApprovalWorkflow;
  people: FlowPeople;
  canConfigure: boolean;
  onToggleActive: (wf: ApprovalWorkflow) => void;
  onEdit: (wf: ApprovalWorkflow) => void;
  onDelete: (wf: ApprovalWorkflow) => void;
}

export function WorkflowCard({
  workflow: wf,
  people,
  canConfigure,
  onToggleActive,
  onEdit,
  onDelete,
}: WorkflowCardProps) {
  const { t } = useTranslation(["approvals", "common"]);
  return (
    /* No hover lift: the card is not clickable. */
    <Card>
      <CardContent className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 break-words text-base font-semibold text-on">
                {wf.name}
              </h2>
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
                  wf.is_active
                    ? "bg-success-50 text-success-700"
                    : "bg-surface-inset text-on-secondary",
                )}
              >
                {wf.is_active ? t("workflows.active") : t("workflows.inactive")}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-2 text-xs text-on-secondary">
              <p>{targetTypeLabel(t, wf.target_type)}</p>
              <WorkflowScopeLine workflow={wf} />
            </div>
          </div>
          {canConfigure && (
            /* Same weight for every action; colour marks switching off and
            removing (§2.13a, Deactivate only while on), and the divider fences
            off the irreversible one. */
            <div
              data-testid={`workflow-actions-${wf.id}`}
              className="flex flex-wrap items-center justify-end gap-1 self-end sm:shrink-0 sm:self-auto"
            >
              <Button
                variant="ghost"
                size="sm"
                leftIcon={<Pencil size={14} />}
                onClick={() => onEdit(wf)}
                aria-label={t("workflows.editNamed", { name: wf.name })}
              >
                {t("common:actions.edit")}
              </Button>
              <Button
                variant={wf.is_active ? "ghostDanger" : "ghost"}
                size="sm"
                leftIcon={<Power size={14} />}
                onClick={() => onToggleActive(wf)}
                aria-label={
                  wf.is_active
                    ? t("workflows.deactivateNamed", { name: wf.name })
                    : t("workflows.activateNamed", { name: wf.name })
                }
              >
                {wf.is_active
                  ? t("workflows.deactivate")
                  : t("workflows.activate")}
              </Button>
              {/* One item: a narrow phone wraps the divider with what it fences. */}
              <span className="flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="w-px h-5 shrink-0 bg-border mx-1"
                />
                <Button
                  variant="ghostDanger"
                  size="sm"
                  leftIcon={<Trash2 size={14} />}
                  onClick={() => onDelete(wf)}
                  aria-label={t("workflows.deleteNamed", { name: wf.name })}
                >
                  {t("common:actions.delete")}
                </Button>
              </span>
            </div>
          )}
        </div>
        <WorkflowFlow workflow={wf} people={people} />
        {/* Under the stages it judges. */}
        <ApprovalDeadEndNotice
          subject={wf}
          waiting={wf.waiting_requests}
          title={t("workflows.deadEndTitle")}
        />
      </CardContent>
    </Card>
  );
}
