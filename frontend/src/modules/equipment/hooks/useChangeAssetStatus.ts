import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { extractApiError } from "@/lib/errors";
import type { EquipmentStatus } from "@/modules/equipment/components/AssetStatusBadge";
import { useBulkEditAssets } from "@/modules/equipment/hooks/useEquipment";

/** Changes one asset's status, showing the backend's reason on refusal. */
export function useChangeAssetStatus(id: string | undefined) {
  const { t } = useTranslation("equipment");
  const { mutate: bulkEditAssets, isPending } = useBulkEditAssets();

  const changeStatus = useCallback(
    (newStatus: EquipmentStatus) => {
      if (!id) return;
      bulkEditAssets(
        {
          item_ids: [id],
          action: "change_status",
          data: { status: newStatus },
        },
        {
          onSuccess: (result) => {
            if (result.errors.length > 0) {
              // The backend's reason is the part the reader can act on.
              toast.error(
                result.errors[0]?.error ??
                  t("detail.status_change_failed", "Status change failed"),
              );
            } else {
              toast.success(
                t("detail.status_changed", {
                  status: t(`status.${newStatus.toLowerCase()}`, newStatus),
                }),
              );
            }
          },
          onError: (err) => {
            toast.error(
              extractApiError(
                err,
                t("detail.status_change_failed", "Status change failed"),
              ),
            );
          },
        },
      );
    },
    [id, bulkEditAssets, t],
  );

  return { changeStatus, isPending };
}
