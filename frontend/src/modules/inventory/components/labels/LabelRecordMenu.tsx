import { useTranslation } from "react-i18next";
import { Tag, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ActionMenu } from "@/module-sdk";
import { useFreeLabel } from "@/modules/inventory/hooks/useFreeLabel";
import type { LabelPool } from "@/types";

/**
 * What can be done with one label, in the header of its print preview on a
 * phone: a label in use is freed, any other is deleted.
 */
export function LabelRecordMenu({
  label,
  onDelete,
  onFreed,
}: {
  label: LabelPool;
  onDelete: () => void;
  onFreed: () => void;
}) {
  const { t } = useTranslation(["labels", "common"]);
  const { freeLabel, isFreeing, confirmDialogProps } = useFreeLabel(onFreed);
  return (
    <>
      <ActionMenu
        label={t("common:a11y.actionsNamed", { name: label.short_code })}
        layer="modal"
        actions={[
          label.is_assigned
            ? {
                id: "free",
                label: t("labels:actions.freeLabel"),
                icon: <Tag size={16} />,
                disabled: isFreeing,
                onSelect: () =>
                  void freeLabel(label.short_code, label.assigned_item_name),
              }
            : {
                id: "delete",
                label: t("common:actions.delete"),
                icon: <Trash2 size={16} />,
                destructive: true,
                onSelect: onDelete,
              },
        ]}
      />
      <ConfirmDialog {...confirmDialogProps} />
    </>
  );
}
