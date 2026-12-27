import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useWorkflowWaiting } from "@/modules/approvals/hooks/useApprovalWorkflows";
import { targetTypeLabel } from "@/modules/approvals/targetTypes";
import type { ApprovalWorkflow } from "@/modules/approvals/api/approvals";

export type SwitchOffMode = "deactivate" | "delete";

interface WorkflowSwitchOffDialogProps {
  /** The workflow about to be switched off; `null` keeps the dialog closed. */
  workflow: ApprovalWorkflow | null;
  mode: SwitchOffMode;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}

/**
 * Before deactivating or deleting: how many waiting items proceed without
 * approval, and which setting still demands one.
 */
export function WorkflowSwitchOffDialog({
  workflow,
  mode,
  onConfirm,
  onCancel,
}: WorkflowSwitchOffDialogProps) {
  const { t } = useTranslation(["approvals", "common"]);
  const {
    data: waiting,
    isLoading,
    isError,
  } = useWorkflowWaiting(workflow?.id ?? null);

  const parts: string[] = [
    mode === "delete"
      ? t("deleteWorkflowConfirm")
      : t("workflows.deactivateConfirm"),
  ];
  if (waiting && waiting.total > 0) {
    const list = waiting.waiting
      .map((w) =>
        t("workflows.waitingItem", {
          target: targetTypeLabel(t, w.target_type),
          number: w.count,
        }),
      )
      .join(", ");
    parts.push(t("workflows.waitingRelease", { list }));
  }
  // A released document stops at completion while the setting stands; a released
  // order is confirmed and the setting only refuses new ones.
  const demanding = waiting?.settings_requiring_approval ?? [];
  // By target type, not setting name: an order's threshold is still an order
  // setting.
  const forOrders = workflow?.target_type === "purchase_order";
  const orderSettings = forOrders ? demanding : [];
  const documentSettings = forOrders ? [] : demanding;
  const settingNames: Record<string, string> = {
    approval_required: t("workflows.demandSetting_approval_required"),
    approval_required_for_types: t(
      "workflows.demandSetting_approval_required_for_types",
    ),
    approval_threshold: t("workflows.demandSetting_approval_threshold"),
  };
  const named = (names: string[]) =>
    names.map((name) => settingNames[name] ?? name).join(", ");
  if (documentSettings.length > 0) {
    parts.push(
      t("workflows.demandWarningDocuments", {
        settings: named(documentSettings),
      }),
    );
  }
  if (orderSettings.length > 0) {
    parts.push(
      t("workflows.demandWarningOrders", { settings: named(orderSettings) }),
    );
  }

  return (
    <ConfirmDialog
      open={workflow !== null}
      title={
        mode === "delete"
          ? t("deleteWorkflow")
          : t("workflows.deactivateTitle", { name: workflow?.name ?? "" })
      }
      message={
        isLoading
          ? t("common:messages.loading")
          : isError
            ? t("workflows.waitingUnavailable")
            : parts.join(" ")
      }
      variant="danger"
      confirmLabel={
        mode === "delete"
          ? t("common:actions.delete")
          : t("workflows.deactivate")
      }
      confirmDisabled={isLoading || isError}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
