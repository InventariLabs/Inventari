import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useConfirm } from "@/hooks/useConfirm";
import { useUnassignLabel } from "@/modules/shared/hooks/useLabels";

/**
 * Takes a label off its product after asking, the same question on the product page and
 * in the label pool. The screen renders `confirmDialogProps` in a `ConfirmDialog`.
 */
export function useFreeLabel(onFreed?: () => void) {
  const { t } = useTranslation(["labels", "inventory"]);
  const { confirm, confirmDialogProps } = useConfirm();
  const unassign = useUnassignLabel();

  const freeLabel = useCallback(
    async (code: string, productName?: string | null) => {
      const agreed = await confirm({
        title: t("labels:actions.freeLabelNamed", { code }),
        message: t("labels:actions.freeLabelConfirm", {
          code,
          name: productName || "—",
        }),
        confirmLabel: t("labels:actions.freeLabel"),
      });
      if (!agreed) return;
      unassign.mutate(code, {
        onSuccess: () => {
          toast.success(t("inventory:toasts.archivedLabelFreed"));
          onFreed?.();
        },
      });
    },
    [confirm, t, unassign, onFreed],
  );

  return { freeLabel, isFreeing: unassign.isPending, confirmDialogProps };
}
